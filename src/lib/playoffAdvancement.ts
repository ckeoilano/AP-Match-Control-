import type { HydratedMatch } from '../types/database';
import { supabase } from './supabase';

export type NormalizedStageKind = 'round_robin' | 'semifinal' | 'gold' | 'bronze' | 'other';

export function normalizeStageKind(stage?: string | null): NormalizedStageKind {
  const s = String(stage ?? '').trim().toLowerCase().replace(/[-_]+/g, ' ');
  if (!s || s === 'round robin' || s === 'pool play' || s === 'rr') return 'round_robin';
  if (s.startsWith('semi')) return 'semifinal';
  if (s.includes('bronze') || s.includes('3rd') || s.includes('third')) return 'bronze';
  if (s.includes('gold') || s === 'final' || s === 'finals' || s.includes('championship')) {
    return 'gold';
  }
  return 'other';
}

export function formatStageTag(stage?: string | null): string | null {
  const kind = normalizeStageKind(stage);
  if (kind === 'round_robin') return null;
  if (kind === 'gold') return 'Gold Final';
  if (kind === 'bronze') return 'Bronze';
  if (kind === 'semifinal') return 'Semifinal';
  const raw = String(stage ?? '').trim();
  return raw || null;
}

export async function persistPlayoffAdvancement(params: {
  tournamentId: string;
  matchId: string;
  eventId?: string | null;
  matchStage?: string | null;
  winnerEntryId: string | null;
  loserEntryId: string | null;
  allMatches?: HydratedMatch[];
}): Promise<number> {
  const {
    tournamentId,
    matchId,
    eventId,
    matchStage,
    winnerEntryId,
    loserEntryId,
    allMatches,
  } = params;

  if (!winnerEntryId && !loserEntryId) return 0;

  try {
    const updatedMatchIds = new Set<string>();
    const updates: Array<{ id: string; match_id: string; entry_id: string }> = [];

    // 1. Explicit Winner of Match / Loser of Match links pointing at this match
    const { data: linkedRows } = await supabase
      .from('match_participants')
      .select('id, match_id, side, entry_id, source_type, source_match_id')
      .eq('source_match_id', matchId);

    const seenPartIds = new Set<string>();
    for (const row of (linkedRows ?? []) as Array<{
      id: string;
      match_id: string;
      entry_id: string | null;
      source_type: string;
    }>) {
      seenPartIds.add(row.id);
      if (row.entry_id) continue;
      const src = String(row.source_type ?? '').trim().toLowerCase();
      const targetEntryId =
        src === 'winner of match'
          ? winnerEntryId
          : src === 'loser of match'
            ? loserEntryId
            : null;
      if (targetEntryId) {
        updates.push({ id: row.id, match_id: row.match_id, entry_id: targetEntryId });
      }
    }

    // 2. Fallback for legacy/edited Gold & Bronze matches in an event with 2 Semifinals
    if (eventId && normalizeStageKind(matchStage) === 'semifinal' && allMatches && allMatches.length > 0) {
      const eventSemis = allMatches
        .filter((m) => m.event_id === eventId && normalizeStageKind(m.stage) === 'semifinal')
        .sort((a, b) => a.match_number - b.match_number);

      if (eventSemis.length === 2) {
        const sfIndex = eventSemis.findIndex((sf) => sf.id === matchId);
        if (sfIndex === 0 || sfIndex === 1) {
          const targetSide: 'A' | 'B' = sfIndex === 0 ? 'A' : 'B';
          const finals = allMatches.filter((m) => {
            if (m.event_id !== eventId) return false;
            const kind = normalizeStageKind(m.stage);
            return kind === 'gold' || kind === 'bronze';
          });

          for (const fm of finals) {
            const fmKind = normalizeStageKind(fm.stage);
            const targetEntryId = fmKind === 'gold' ? winnerEntryId : loserEntryId;
            if (!targetEntryId) continue;
            const part = targetSide === 'A' ? fm.participantA : fm.participantB;
            if (part?.entry_id) continue;
            if (part?.source_type === 'Pool Rank') continue;
            if (part?.source_match_id && part.source_match_id !== matchId) continue;

            if (part?.id && !part.id.startsWith('auto-')) {
              if (!seenPartIds.has(part.id)) {
                seenPartIds.add(part.id);
                updates.push({ id: part.id, match_id: fm.id, entry_id: targetEntryId });
              }
            } else if (!part) {
              const { error: insErr } = await supabase.from('match_participants').insert({
                tournament_id: tournamentId,
                match_id: fm.id,
                side: targetSide,
                entry_id: targetEntryId,
                source_type: fmKind === 'gold' ? 'Winner of Match' : 'Loser of Match',
                source_match_id: matchId,
              });
              if (!insErr) updatedMatchIds.add(fm.id);
            }
          }
        }
      }
    }

    for (const u of updates) {
      const { error } = await supabase
        .from('match_participants')
        .update({ entry_id: u.entry_id })
        .eq('id', u.id)
        .is('entry_id', null);
      if (!error) {
        updatedMatchIds.add(u.match_id);
      }
    }

    if (updatedMatchIds.size > 0) {
      const nowIso = new Date().toISOString();
      await supabase
        .from('matches')
        .update({ updated_at: nowIso })
        .in('id', Array.from(updatedMatchIds));
    }

    return updatedMatchIds.size;
  } catch {
    // Non-blocking: anon umpire links may lack UPDATE permission on match_participants;
    // client-side auto-resolution in TournamentContext still displays finalists everywhere.
    return 0;
  }
}
