import { supabase } from './supabase';
import { evaluateBestOf5SeriesMatches } from './tournamentEngine';
import type { HydratedMatch, Match, MatchGame, MatchParticipant } from '../types/database';

export interface SeriesCleanupResult {
  isSeries: boolean;
  isClinched: boolean;
  winsA: number;
  winsB: number;
  seriesWinnerEntryId: string | null;
  clearedMatchNumbers: number[];
  clearedMatchIds: string[];
}

/**
 * Checks whether a 2-entry Best-of-5 series (Games 1–3 core + Games 4–5 extra if needed)
 * has been clinched (first to 3 wins: 3–0 or 3–1). If clinched, cancels the unneeded extra
 * matches and removes them from schedule_items so courts are freed automatically.
 */
export async function clearUnneededBestOf5ScheduleMatches(
  eventId: string
): Promise<SeriesCleanupResult> {
  const empty: SeriesCleanupResult = {
    isSeries: false,
    isClinched: false,
    winsA: 0,
    winsB: 0,
    seriesWinnerEntryId: null,
    clearedMatchNumbers: [],
    clearedMatchIds: [],
  };

  if (!eventId) return empty;

  const { data: matchRows, error: mErr } = await supabase
    .from('matches')
    .select('*')
    .eq('event_id', eventId);

  if (mErr || !matchRows || matchRows.length === 0) return empty;

  const rawMatches = matchRows as Match[];
  const matchIds = rawMatches.map((m) => m.id);

  const [{ data: partRows }, { data: gameRows }] = await Promise.all([
    supabase.from('match_participants').select('*').in('match_id', matchIds),
    supabase.from('match_games').select('*').in('match_id', matchIds),
  ]);

  const partsByMatch = new Map<string, MatchParticipant[]>();
  ((partRows as MatchParticipant[] | null) ?? []).forEach((p) => {
    const arr = partsByMatch.get(p.match_id) ?? [];
    arr.push(p);
    partsByMatch.set(p.match_id, arr);
  });

  const gamesByMatch = new Map<string, MatchGame[]>();
  ((gameRows as MatchGame[] | null) ?? []).forEach((g) => {
    const arr = gamesByMatch.get(g.match_id) ?? [];
    arr.push(g);
    gamesByMatch.set(g.match_id, arr);
  });

  const hydrated: HydratedMatch[] = rawMatches.map((m) => {
    const parts = partsByMatch.get(m.id) ?? [];
    return {
      ...m,
      participantA: parts.find((p) => p.side === 'A'),
      participantB: parts.find((p) => p.side === 'B'),
      games: (gamesByMatch.get(m.id) ?? []).sort((a, b) => a.game_number - b.game_number),
      verifications: [],
      challenges: [],
    };
  });

  const evalRes = evaluateBestOf5SeriesMatches(hydrated);
  if (!evalRes.isSeries || evalRes.unneededExtraMatchIds.length === 0) {
    return {
      isSeries: evalRes.isSeries,
      isClinched: evalRes.isClinched,
      winsA: evalRes.winsA,
      winsB: evalRes.winsB,
      seriesWinnerEntryId: evalRes.seriesWinnerEntryId,
      clearedMatchNumbers: [],
      clearedMatchIds: [],
    };
  }

  const idsToClear = evalRes.unneededExtraMatchIds;

  await Promise.all([
    supabase.from('matches').update({ status: 'Cancelled' }).in('id', idsToClear),
    supabase.from('schedule_items').delete().in('match_id', idsToClear),
  ]);

  return {
    isSeries: true,
    isClinched: evalRes.isClinched,
    winsA: evalRes.winsA,
    winsB: evalRes.winsB,
    seriesWinnerEntryId: evalRes.seriesWinnerEntryId,
    clearedMatchNumbers: evalRes.matchNumbersToClear,
    clearedMatchIds: idsToClear,
  };
}
