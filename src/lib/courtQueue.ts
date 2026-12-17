import type { HydratedMatch } from '../types/database';

export interface CourtMatchQueue {
  activeMatch: HydratedMatch | null;
  queuedMatches: HydratedMatch[];
  spotlightMatch: HydratedMatch | null;
  nextQueuedMatch: HydratedMatch | null;
  completedCount: number;
}

const ACTIVE_STATUS_PRIORITY: Record<string, number> = {
  'In Progress': 0,
  Called: 1,
  Disputed: 2,
  'Pending Signature': 3,
};

function getMatchChronoMs(match: HydratedMatch): number {
  const iso =
    match.schedule_item?.estimated_start_at ??
    match.schedule_item?.planned_start_at ??
    match.actual_start_at;
  if (!iso) return Number.MAX_SAFE_INTEGER;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

export function getCourtMatchQueue(
  courtId: string,
  matches: HydratedMatch[]
): CourtMatchQueue {
  const courtMatches = matches.filter(
    (m) => (m.court_id || m.schedule_item?.court_id) === courtId
  );

  const completedCount = courtMatches.filter((m) => m.status === 'Completed').length;

  const activeCandidates = courtMatches
    .filter((m) => {
      if (!(m.status in ACTIVE_STATUS_PRIORITY)) return false;
      if (m.status === 'Pending Signature' && m.court_released_at) return false;
      return true;
    })
    .sort((a, b) => {
      const pDiff =
        (ACTIVE_STATUS_PRIORITY[a.status] ?? 99) -
        (ACTIVE_STATUS_PRIORITY[b.status] ?? 99);
      if (pDiff !== 0) return pDiff;
      const tDiff = getMatchChronoMs(a) - getMatchChronoMs(b);
      if (tDiff !== 0) return tDiff;
      return a.match_number - b.match_number;
    });

  const queuedMatches = courtMatches
    .filter((m) => m.status === 'Upcoming' || m.status === 'Delayed')
    .sort((a, b) => {
      const tDiff = getMatchChronoMs(a) - getMatchChronoMs(b);
      if (tDiff !== 0) return tDiff;
      return a.match_number - b.match_number;
    });

  const activeMatch = activeCandidates[0] ?? null;
  const spotlightMatch = activeMatch ?? queuedMatches[0] ?? null;
  const nextQueuedMatch = activeMatch
    ? (queuedMatches[0] ?? null)
    : (queuedMatches[1] ?? null);

  return {
    activeMatch,
    queuedMatches,
    spotlightMatch,
    nextQueuedMatch,
    completedCount,
  };
}
