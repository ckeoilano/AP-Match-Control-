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

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getMatchActivityMs(match: HydratedMatch): number {
  const startMs = parseIsoMs(match.actual_start_at);
  const callMs = parseIsoMs(match.active_call?.called_at);
  const liveActivityMs = Math.max(startMs, callMs);
  if (liveActivityMs > 0) return liveActivityMs;
  const updatedMs = parseIsoMs(match.updated_at);
  if (updatedMs > 0) return updatedMs;
  return parseIsoMs(
    match.schedule_item?.estimated_start_at ?? match.schedule_item?.planned_start_at
  );
}

function isStaleReleasedMatch(match: HydratedMatch): boolean {
  if (!match.court_released_at) return false;
  if (match.status === 'Pending Signature') return true;
  if (match.active_umpire) return false;
  const releasedMs = parseIsoMs(match.court_released_at);
  const callMs = parseIsoMs(match.active_call?.called_at);
  const startMs = parseIsoMs(match.actual_start_at);
  if (callMs > releasedMs || startMs > releasedMs) return false;
  return true;
}

function getActiveRank(match: HydratedMatch): number {
  const hasUmpire = Boolean(match.active_umpire);
  if (match.status === 'In Progress') return hasUmpire ? 0 : 2;
  if (match.status === 'Called') return hasUmpire ? 1 : 3;
  if (match.status === 'Disputed') return 4;
  if (match.status === 'Pending Signature') return 5;
  return ACTIVE_STATUS_PRIORITY[match.status] ?? 99;
}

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
      if (isStaleReleasedMatch(m)) return false;
      return true;
    })
    .sort((a, b) => {
      const rankDiff = getActiveRank(a) - getActiveRank(b);
      if (rankDiff !== 0) return rankDiff;
      const actDiff = getMatchActivityMs(b) - getMatchActivityMs(a);
      if (actDiff !== 0) return actDiff;
      return b.match_number - a.match_number;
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
