import { supabase } from './supabase';
import { clearLiveSyncOutboxForMatches } from './liveSyncBackup';
import type { HydratedMatch } from '../types/database';

export const OFFLINE_SCORE_QUEUE_KEY = 'rallypoint_offline_score_queue_v1';

const CHUNK_SIZE = 80;

export function hasMatchProgress(
  m: Pick<
    HydratedMatch,
    | 'status'
    | 'games'
    | 'winner_entry_id'
    | 'actual_start_at'
    | 'actual_end_at'
    | 'active_umpire'
    | 'active_call'
  >
): boolean {
  return (
    m.status !== 'Upcoming' ||
    m.games.length > 0 ||
    Boolean(m.winner_entry_id) ||
    Boolean(m.actual_start_at) ||
    Boolean(m.actual_end_at) ||
    Boolean(m.active_umpire) ||
    Boolean(m.active_call)
  );
}

export function clearOfflineScoreQueueForMatches(
  tournamentId: string,
  matchIds?: string[]
): number {
  const outboxRemaining = clearLiveSyncOutboxForMatches(tournamentId, matchIds);
  try {
    const raw = localStorage.getItem(OFFLINE_SCORE_QUEUE_KEY);
    if (!raw) return outboxRemaining;
    const queue = JSON.parse(raw) as Array<{
      payload?: { tournament_id?: string; match_id?: string };
      queuedAt?: string;
    }>;
    if (!Array.isArray(queue) || queue.length === 0) return outboxRemaining;

    const matchIdSet = matchIds ? new Set(matchIds) : null;
    const remaining = queue.filter((item) => {
      const p = item?.payload;
      if (!p) return false;
      if (matchIdSet) {
        return !(p.match_id && matchIdSet.has(p.match_id));
      }
      return p.tournament_id !== tournamentId;
    });

    if (remaining.length === 0) {
      localStorage.removeItem(OFFLINE_SCORE_QUEUE_KEY);
    } else {
      localStorage.setItem(OFFLINE_SCORE_QUEUE_KEY, JSON.stringify(remaining));
    }
    return remaining.length + outboxRemaining;
  } catch {
    return outboxRemaining;
  }
}

export async function releaseIdleUmpires(
  tournamentId: string,
  candidateUmpireIds?: string[]
): Promise<string | null> {
  if (!candidateUmpireIds) {
    const { error } = await supabase
      .from('umpires')
      .update({ status: 'Available' })
      .eq('tournament_id', tournamentId);
    return error?.message ?? null;
  }

  const uniqueIds = Array.from(new Set(candidateUmpireIds.filter(Boolean)));
  if (uniqueIds.length === 0) return null;

  const busyIds = new Set<string>();
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const slice = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { data } = await supabase
      .from('match_umpires')
      .select('umpire_id')
      .in('umpire_id', slice)
      .is('released_at', null);
    for (const row of (data as Array<{ umpire_id: string }>) ?? []) {
      if (row.umpire_id) busyIds.add(row.umpire_id);
    }
  }

  const toRelease = uniqueIds.filter((id) => !busyIds.has(id));
  if (toRelease.length === 0) return null;

  const { error } = await supabase
    .from('umpires')
    .update({ status: 'Available' })
    .eq('tournament_id', tournamentId)
    .in('id', toRelease)
    .eq('status', 'Assigned');
  return error?.message ?? null;
}

export async function resetTournamentMatchProgress(params: {
  tournamentId: string;
  matchIds?: string[];
  clearCourtAssignment?: boolean;
  resetEventsStatus?: boolean;
}): Promise<{ resetMatchCount: number; error: string | null }> {
  const {
    tournamentId,
    matchIds,
    clearCourtAssignment = false,
    resetEventsStatus = false,
  } = params;

  const isFullTournament = !matchIds;
  let targetMatchIds: string[] = [];
  const affectedEventIds = new Set<string>();

  if (isFullTournament) {
    const { data: matchRows, error: fetchErr } = await supabase
      .from('matches')
      .select('id, event_id')
      .eq('tournament_id', tournamentId);
    if (fetchErr) {
      return { resetMatchCount: 0, error: fetchErr.message };
    }
    for (const row of (matchRows as Array<{ id: string; event_id: string }>) ?? []) {
      targetMatchIds.push(row.id);
      if (row.event_id) affectedEventIds.add(row.event_id);
    }
  } else {
    targetMatchIds = Array.from(new Set(matchIds.filter(Boolean)));
    if (targetMatchIds.length > 0) {
      for (let i = 0; i < targetMatchIds.length; i += CHUNK_SIZE) {
        const slice = targetMatchIds.slice(i, i + CHUNK_SIZE);
        const { data: matchRows } = await supabase
          .from('matches')
          .select('id, event_id')
          .in('id', slice);
        for (const row of (matchRows as Array<{ id: string; event_id: string }>) ?? []) {
          if (row.event_id) affectedEventIds.add(row.event_id);
        }
      }
    }
  }

  let firstError: string | null = null;
  const recordErr = (msg?: string | null) => {
    if (!firstError && msg) firstError = msg;
  };

  const assignedUmpireIds: string[] = [];
  if (!isFullTournament && targetMatchIds.length > 0) {
    for (let i = 0; i < targetMatchIds.length; i += CHUNK_SIZE) {
      const slice = targetMatchIds.slice(i, i + CHUNK_SIZE);
      const { data } = await supabase
        .from('match_umpires')
        .select('umpire_id')
        .in('match_id', slice);
      for (const row of (data as Array<{ umpire_id: string }>) ?? []) {
        if (row.umpire_id) assignedUmpireIds.push(row.umpire_id);
      }
    }
  }

  for (let i = 0; i < targetMatchIds.length; i += CHUNK_SIZE) {
    const slice = targetMatchIds.slice(i, i + CHUNK_SIZE);

    const depResults = await Promise.all([
      supabase.from('match_games').delete().in('match_id', slice),
      supabase.from('score_events').delete().in('match_id', slice),
      supabase.from('score_verifications').delete().in('match_id', slice),
      supabase.from('match_challenges').delete().in('match_id', slice),
      supabase.from('player_calls').delete().in('match_id', slice),
      supabase.from('match_umpires').delete().in('match_id', slice),
    ]);
    for (const res of depResults) recordErr(res.error?.message);

    // Clear dynamically resolved playoff entrants while keeping Direct Entry pool assignments
    const { error: mpErr } = await supabase
      .from('match_participants')
      .update({ entry_id: null })
      .in('match_id', slice)
      .neq('source_type', 'Direct Entry');
    recordErr(mpErr?.message);

    if (!isFullTournament) {
      // Also clear downstream bracket slots directly fed by the reset match(es)
      const { error: downstreamErr } = await supabase
        .from('match_participants')
        .update({ entry_id: null })
        .in('source_match_id', slice)
        .neq('source_type', 'Direct Entry');
      recordErr(downstreamErr?.message);
    }

    const matchPatch: Record<string, unknown> = {
      status: 'Upcoming',
      actual_start_at: null,
      actual_end_at: null,
      court_released_at: null,
      winner_entry_id: null,
    };
    if (clearCourtAssignment) {
      matchPatch.court_id = null;
    }

    const { error: mErr } = await supabase
      .from('matches')
      .update(matchPatch)
      .in('id', slice);
    recordErr(mErr?.message);
  }

  if (isFullTournament) {
    // Also clean up any tournament-scoped progress rows (even if orphaned)
    const [seRes, pcRes, stRes, evRes] = await Promise.all([
      supabase.from('score_events').delete().eq('tournament_id', tournamentId),
      supabase.from('player_calls').delete().eq('tournament_id', tournamentId),
      supabase.from('standings').delete().eq('tournament_id', tournamentId),
      supabase.from('events').select('id, status').eq('tournament_id', tournamentId),
    ]);
    recordErr(seRes.error?.message);
    recordErr(pcRes.error?.message);
    recordErr(stRes.error?.message);

    const allEvents = (evRes.data as Array<{ id: string; status: string }>) ?? [];
    const allEventIds = allEvents.map((e) => e.id);
    for (let i = 0; i < allEventIds.length; i += CHUNK_SIZE) {
      const slice = allEventIds.slice(i, i + CHUNK_SIZE);
      const { error: awErr } = await supabase
        .from('event_awards')
        .delete()
        .in('event_id', slice);
      recordErr(awErr?.message);
    }

    if (resetEventsStatus) {
      const activeOrDoneIds = allEvents
        .filter((e) => e.status === 'Ongoing' || e.status === 'Completed')
        .map((e) => e.id);
      if (activeOrDoneIds.length > 0) {
        for (let i = 0; i < activeOrDoneIds.length; i += CHUNK_SIZE) {
          const slice = activeOrDoneIds.slice(i, i + CHUNK_SIZE);
          const { error: evUpdErr } = await supabase
            .from('events')
            .update({ status: 'Draw Ready' })
            .in('id', slice);
          recordErr(evUpdErr?.message);
        }
      }
    }

    recordErr(await releaseIdleUmpires(tournamentId));
    clearOfflineScoreQueueForMatches(tournamentId);
  } else {
    const evIds = Array.from(affectedEventIds);
    for (let i = 0; i < evIds.length; i += CHUNK_SIZE) {
      const slice = evIds.slice(i, i + CHUNK_SIZE);
      const [awRes, stRes] = await Promise.all([
        supabase.from('event_awards').delete().in('event_id', slice),
        supabase.from('standings').delete().in('event_id', slice),
      ]);
      recordErr(awRes.error?.message);
      recordErr(stRes.error?.message);
    }
    recordErr(await releaseIdleUmpires(tournamentId, assignedUmpireIds));
    clearOfflineScoreQueueForMatches(tournamentId, targetMatchIds);
  }

  return { resetMatchCount: targetMatchIds.length, error: firstError };
}

export async function clearEventProgressArtifacts(params: {
  tournamentId: string;
  eventIds?: string[];
  matchIds?: string[];
  assignedUmpireIds?: string[];
}): Promise<void> {
  const { tournamentId, eventIds, matchIds, assignedUmpireIds } = params;
  if (!eventIds) {
    await Promise.all([
      supabase.from('score_events').delete().eq('tournament_id', tournamentId),
      supabase.from('player_calls').delete().eq('tournament_id', tournamentId),
      supabase.from('standings').delete().eq('tournament_id', tournamentId),
    ]);
    const { data: evRows } = await supabase
      .from('events')
      .select('id')
      .eq('tournament_id', tournamentId);
    const ids = ((evRows as Array<{ id: string }>) ?? []).map((e) => e.id);
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      await supabase.from('event_awards').delete().in('event_id', ids.slice(i, i + CHUNK_SIZE));
    }
    await releaseIdleUmpires(tournamentId);
    clearOfflineScoreQueueForMatches(tournamentId);
  } else {
    for (let i = 0; i < eventIds.length; i += CHUNK_SIZE) {
      const slice = eventIds.slice(i, i + CHUNK_SIZE);
      await Promise.all([
        supabase.from('event_awards').delete().in('event_id', slice),
        supabase.from('standings').delete().in('event_id', slice),
      ]);
    }
    if (assignedUmpireIds && assignedUmpireIds.length > 0) {
      await releaseIdleUmpires(tournamentId, assignedUmpireIds);
    }
    if (matchIds && matchIds.length > 0) {
      clearOfflineScoreQueueForMatches(tournamentId, matchIds);
    }
  }
}
