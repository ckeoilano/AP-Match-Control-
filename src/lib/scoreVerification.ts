import { supabase } from './supabase';
import type { HydratedEntry, HydratedMatch } from '../types/database';

interface SubmitScoreVerificationParams {
  match: HydratedMatch;
  entry?: HydratedEntry | null;
  entryId: string;
  playerId: string | null;
  signatureDataUrl: string;
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseCandidateNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/\s*(?:\/|&|,|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function splitFirstLastName(fullName: string, fallbackRef?: string): {
  firstName: string;
  lastName: string;
  displayName: string;
} {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    const label = fallbackRef?.trim() || 'Player';
    return {
      firstName: label,
      lastName: 'Player',
      displayName: label,
    };
  }
  const parts = cleaned.split(' ');
  if (parts.length === 1) {
    return {
      firstName: parts[0],
      lastName: 'Player',
      displayName: parts[0],
    };
  }
  const firstName = parts[0];
  const lastName = parts.slice(1).join(' ');
  return {
    firstName,
    lastName,
    displayName: cleaned,
  };
}

async function linkEntryPlayerBestEffort(params: {
  tournamentId: string;
  entryId: string;
  playerId: string;
}): Promise<void> {
  try {
    const basePayload = {
      entry_id: params.entryId,
      player_id: params.playerId,
      position: 1,
      is_primary_contact: true,
    };
    const { error } = await supabase.from('entry_players').insert(basePayload);
    if (error && error.code === '23502') {
      await supabase.from('entry_players').insert({
        ...basePayload,
        tournament_id: params.tournamentId,
      });
    }
  } catch {
    // Non-blocking best-effort backfill
  }
}

async function resolveSigningPlayerId(params: {
  tournamentId: string;
  entry?: HydratedEntry | null;
  entryId: string;
  playerId: string | null;
}): Promise<string | null> {
  if (params.playerId && params.playerId.trim()) {
    return params.playerId.trim();
  }

  const hydratedFirst = params.entry?.players?.[0]?.id;
  if (hydratedFirst) {
    return hydratedFirst;
  }

  // 1. Check entry_players directly in case client state hadn't hydrated it
  try {
    const { data: epRows } = await supabase
      .from('entry_players')
      .select('player_id')
      .eq('entry_id', params.entryId)
      .order('position', { ascending: true })
      .limit(1);
    const dbPlayerId = (epRows?.[0] as { player_id?: string } | undefined)?.player_id;
    if (dbPlayerId) {
      return dbPlayerId;
    }
  } catch {
    // continue fallback chain
  }

  // 2. Check player_import_rows for matched_player_id or parsed player names
  const candidateNames: string[] = [];
  try {
    const { data: importRow } = await supabase
      .from('player_import_rows')
      .select('matched_player_id, parsed_data')
      .eq('resulting_entry_id', params.entryId)
      .limit(1)
      .maybeSingle();

    const typedRow = importRow as {
      matched_player_id?: string | null;
      parsed_data?: { player1?: string | null; player2?: string | null } | null;
    } | null;

    if (typedRow?.matched_player_id) {
      await linkEntryPlayerBestEffort({
        tournamentId: params.tournamentId,
        entryId: params.entryId,
        playerId: typedRow.matched_player_id,
      });
      return typedRow.matched_player_id;
    }

    if (typedRow?.parsed_data?.player1) {
      candidateNames.push(typedRow.parsed_data.player1.trim());
    }
    if (typedRow?.parsed_data?.player2) {
      candidateNames.push(typedRow.parsed_data.player2.trim());
    }
  } catch {
    // Anon users cannot read player_import_rows
  }

  // 3. Collect candidate names from entry team_name / label (excluding reference_code)
  candidateNames.push(...parseCandidateNames(params.entry?.team_name));
  if (
    params.entry?.label &&
    params.entry.label !== params.entry.reference_code &&
    params.entry.label !== params.entry.team_name
  ) {
    candidateNames.push(...parseCandidateNames(params.entry.label));
  }

  const normalizedCandidates = Array.from(
    new Set(candidateNames.map((n) => normalizeName(n)).filter(Boolean))
  );

  // 4. Match against existing players in public.players
  if (normalizedCandidates.length > 0) {
    try {
      const { data: playerRows } = await supabase
        .from('players')
        .select('id, first_name, last_name, display_name')
        .limit(1000);

      const typedPlayers =
        (playerRows as Array<{
          id: string;
          first_name: string;
          last_name: string;
          display_name: string;
        }>) ?? [];

      const matched = typedPlayers.find((p) => {
        const full = normalizeName(`${p.first_name} ${p.last_name}`);
        const disp = normalizeName(p.display_name);
        const abbrev = normalizeName(
          p.first_name ? `${p.first_name[0]}. ${p.last_name}` : p.last_name
        );
        return normalizedCandidates.some(
          (cand) => cand === full || cand === disp || cand === abbrev
        );
      });

      if (matched?.id) {
        await linkEntryPlayerBestEffort({
          tournamentId: params.tournamentId,
          entryId: params.entryId,
          playerId: matched.id,
        });
        return matched.id;
      }
    } catch {
      // continue to creation fallback
    }
  }

  // 5. Create a player record for this entry if permissions allow (e.g. authenticated staff)
  try {
    const { firstName, lastName, displayName } = splitFirstLastName(
      candidateNames[0] ?? params.entry?.team_name ?? params.entry?.label ?? '',
      params.entry?.reference_code
    );
    const { data: createdPlayer, error: createErr } = await supabase
      .from('players')
      .insert({
        first_name: firstName,
        last_name: lastName,
        display_name: displayName,
        status: 'Active',
      })
      .select('id')
      .single();

    if (!createErr && createdPlayer && typeof (createdPlayer as { id?: string }).id === 'string') {
      const newPlayerId = (createdPlayer as { id: string }).id;
      await linkEntryPlayerBestEffort({
        tournamentId: params.tournamentId,
        entryId: params.entryId,
        playerId: newPlayerId,
      });
      return newPlayerId;
    }
  } catch {
    // Anon users may not have insert permission on players
  }

  return null;
}

export async function submitScoreVerification({
  match,
  entry,
  entryId,
  playerId,
  signatureDataUrl,
}: SubmitScoreVerificationParams): Promise<void> {
  const resolvedPlayerId = await resolveSigningPlayerId({
    tournamentId: match.tournament_id,
    entry,
    entryId,
    playerId,
  });

  const baseVerification = {
    match_id: match.id,
    entry_id: entryId,
    signed_by_player_id: resolvedPlayerId,
    signature_path: signatureDataUrl,
    signed_score: {
      games: match.games.map((g) => ({
        game_number: g.game_number,
        score_a: g.score_a,
        score_b: g.score_b,
      })),
    },
    signed_at: new Date().toISOString(),
  };

  let { error } = await supabase.from('score_verifications').insert(baseVerification);

  if (error && error.code === '23502' && !error.message.includes('signed_by_player_id')) {
    const retryRes = await supabase.from('score_verifications').insert({
      ...baseVerification,
      tournament_id: match.tournament_id,
    });
    error = retryRes.error;
  }

  if (error) {
    if (error.code === '23502' && error.message.includes('signed_by_player_id')) {
      throw new Error(
        `No player record is linked to "${entry?.label || entryId}" to record signed_by_player_id. Link a player in Players & Entries or run the latest supabase/schema.sql script.`
      );
    }
    throw new Error(error.message);
  }
}
