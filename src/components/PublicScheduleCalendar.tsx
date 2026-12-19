import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Award, Calendar, Check, Clock, RotateCcw, X } from 'lucide-react';
import { getEventSurfaceColors } from '../lib/tournamentEngine';
import type {
  Court,
  HydratedMatch,
  Pool,
  ScheduleBlock,
  ScheduleItem,
  Tournament,
  TournamentSettings,
} from '../types/database';
import { EntryPlayers, resolveMatchSide } from './MatchupDisplay';
import {
  PlayoffScheduleBanner,
  getPlayoffMilestoneLines,
  getPlayoffStageMeta,
  summarizeDayPlayoffs,
} from './PlayoffScheduleBanner';

interface PublicScheduleCalendarProps {
  tournament: Tournament;
  settings: TournamentSettings | null;
  courts: Court[];
  pools: Pool[];
  matches: HydratedMatch[];
  filteredMatches: HydratedMatch[];
  scheduleItems: ScheduleItem[];
  scheduleBlocks: ScheduleBlock[];
  seriesEventIds: Set<string>;
  courtFilter: string;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

const PX_PER_MIN = 2.55;
const SNAP_MINUTES = 5;
const MIN_DURATION_MINUTES = 10;

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function computeOverlapLanes(
  items: Array<{ id: string; startMs: number; endMs: number }>
): Map<string, { lane: number; laneCount: number }> {
  const result = new Map<string, { lane: number; laneCount: number }>();
  if (items.length === 0) return result;

  const sorted = [...items].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let cluster: typeof sorted = [];
  let clusterMaxEnd = -Infinity;

  const flushCluster = (group: typeof sorted) => {
    if (group.length === 0) return;
    const laneEnds: number[] = [];
    const assigned: Array<{ id: string; lane: number }> = [];

    for (const item of group) {
      let placedLane = laneEnds.findIndex((endMs) => endMs <= item.startMs);
      if (placedLane === -1) {
        placedLane = laneEnds.length;
        laneEnds.push(item.endMs);
      } else {
        laneEnds[placedLane] = item.endMs;
      }
      assigned.push({ id: item.id, lane: placedLane });
    }

    const totalLanes = Math.max(1, laneEnds.length);
    for (const a of assigned) {
      result.set(a.id, { lane: a.lane, laneCount: totalLanes });
    }
  };

  for (const item of sorted) {
    if (cluster.length === 0 || item.startMs < clusterMaxEnd) {
      cluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.endMs);
    } else {
      flushCluster(cluster);
      cluster = [item];
      clusterMaxEnd = item.endMs;
    }
  }
  flushCluster(cluster);

  return result;
}

export const PublicScheduleCalendar: React.FC<PublicScheduleCalendarProps> = ({
  tournament,
  settings,
  courts,
  pools,
  matches,
  filteredMatches,
  scheduleItems,
  scheduleBlocks,
  seriesEventIds,
  courtFilter,
  hasActiveFilters,
  onClearFilters,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [measuredCardHeights, setMeasuredCardHeights] = useState<Record<string, number>>({});
  const [selectedMatch, setSelectedMatch] = useState<{
    match: HydratedMatch;
    startMs: number;
    endMs: number;
    courtName: string;
  } | null>(null);

  const cardContentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const handleJumpToPlayoffItem = useCallback((itemId: string) => {
    const el = cardContentRefs.current[itemId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    setHighlightedItemId(itemId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedItemId((prev) => (prev === itemId ? null : prev));
    }, 1800);
  }, []);

  const formatDisplayTime = useCallback(
    (ms: number) =>
      new Date(ms).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: tournament.time_zone || undefined,
      }),
    [tournament.time_zone]
  );

  const activeCourts = useMemo(
    () => courts.filter((c) => c.is_active).sort((a, b) => a.display_order - b.display_order),
    [courts]
  );

  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);
  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);
  const filteredMatchIdSet = useMemo(
    () => new Set(filteredMatches.map((m) => m.id)),
    [filteredMatches]
  );

  const filteredScheduleItems = useMemo(() => {
    return scheduleItems.filter((it) => {
      if (!filteredMatchIdSet.has(it.match_id)) return false;
      const m = matchMap.get(it.match_id);
      if (!m || m.status === 'Cancelled') return false;
      return true;
    });
  }, [scheduleItems, filteredMatchIdSet, matchMap]);

  const scheduleDates = useMemo(() => {
    const dateSet = new Set<string>();
    filteredScheduleItems.forEach((it) => {
      const k = toLocalDateKey(it.planned_start_at || it.estimated_start_at);
      if (k) dateSet.add(k);
    });
    if (dateSet.size === 0) {
      scheduleItems.forEach((it) => {
        const k = toLocalDateKey(it.planned_start_at || it.estimated_start_at);
        if (k) dateSet.add(k);
      });
    }
    scheduleBlocks.forEach((b) => {
      const k = toLocalDateKey(b.starts_at);
      if (k) dateSet.add(k);
    });
    if (dateSet.size === 0 && tournament.start_date) {
      dateSet.add(tournament.start_date);
    }
    return Array.from(dateSet).sort();
  }, [filteredScheduleItems, scheduleItems, scheduleBlocks, tournament.start_date]);

  const activeDate =
    selectedDate && scheduleDates.includes(selectedDate)
      ? selectedDate
      : scheduleDates[0] || tournament.start_date || new Date().toISOString().slice(0, 10);

  const dayScheduleItems = useMemo(() => {
    return filteredScheduleItems.filter((it) => {
      if (scheduleDates.length <= 1) return true;
      return toLocalDateKey(it.planned_start_at || it.estimated_start_at) === activeDate;
    });
  }, [filteredScheduleItems, scheduleDates.length, activeDate]);

  const dayScheduleBlocks = useMemo(() => {
    return scheduleBlocks.filter((b) => {
      if (courtFilter !== 'all' && b.court_id && b.court_id !== courtFilter) return false;
      if (scheduleDates.length <= 1) return true;
      return toLocalDateKey(b.starts_at) === activeDate;
    });
  }, [scheduleBlocks, courtFilter, scheduleDates.length, activeDate]);

  const dayPlayoffSummaries = useMemo(() => {
    const list: Array<{ id: string; startMs: number; endMs: number; match: HydratedMatch }> = [];
    for (const it of dayScheduleItems) {
      const m = matchMap.get(it.match_id);
      if (!m || m.stage === 'Round Robin') continue;
      const startMs = new Date(it.planned_start_at || it.estimated_start_at).getTime();
      const rawEnd = new Date(it.planned_end_at || it.estimated_end_at).getTime();
      const endMs =
        Number.isFinite(rawEnd) && rawEnd > startMs
          ? rawEnd
          : startMs + MIN_DURATION_MINUTES * 60_000;
      list.push({ id: it.id, startMs, endMs, match: m });
    }
    return summarizeDayPlayoffs(list);
  }, [dayScheduleItems, matchMap]);

  const playoffMilestoneLines = useMemo(
    () => getPlayoffMilestoneLines(dayPlayoffSummaries),
    [dayPlayoffSummaries]
  );

  const datePlayoffFlags = useMemo(() => {
    const map = new Map<string, { hasSf: boolean; hasFinal: boolean }>();
    for (const it of filteredScheduleItems) {
      const m = matchMap.get(it.match_id);
      if (!m || m.stage === 'Round Robin') continue;
      const key = toLocalDateKey(it.planned_start_at || it.estimated_start_at);
      if (!key) continue;
      const prev = map.get(key) ?? { hasSf: false, hasFinal: false };
      if (m.stage === 'Semifinal') prev.hasSf = true;
      if (m.stage === 'Bronze' || m.stage === 'Gold') prev.hasFinal = true;
      map.set(key, prev);
    }
    return map;
  }, [filteredScheduleItems, matchMap]);

  const displayedCourts = useMemo(() => {
    let list = activeCourts;
    if (courtFilter !== 'all') {
      list = list.filter((c) => c.id === courtFilter);
      return list;
    }
    if (hasActiveFilters) {
      const usedCourtIds = new Set(dayScheduleItems.map((it) => it.court_id));
      const matched = list.filter((c) => usedCourtIds.has(c.id));
      if (matched.length > 0) return matched;
    }
    return list;
  }, [activeCourts, courtFilter, hasActiveFilters, dayScheduleItems]);

  const getItemTimes = (it: ScheduleItem) => {
    const startMs = new Date(it.planned_start_at || it.estimated_start_at).getTime();
    const rawEnd = new Date(it.planned_end_at || it.estimated_end_at).getTime();
    const endMs =
      Number.isFinite(rawEnd) && rawEnd > startMs
        ? rawEnd
        : startMs + MIN_DURATION_MINUTES * 60_000;
    return { startMs, endMs };
  };

  // Compact time bounds that tighten around actual scheduled matches when filtering
  const { gridStartMs, gridEndMs, timeTicks } = useMemo(() => {
    const startParts = (settings?.day_start_time ?? '08:00').split(':').map((n) => parseInt(n, 10));
    const endParts = (settings?.day_end_time ?? '19:00').split(':').map((n) => parseInt(n, 10));
    const baseStartMin = (Number.isFinite(startParts[0]) ? startParts[0] : 8) * 60;
    const baseEndMin =
      (Number.isFinite(endParts[0]) ? endParts[0] : 19) * 60 +
      ((Number.isFinite(endParts[1]) ? endParts[1] : 0) > 0 ? 30 : 0);

    const dayBase = new Date(`${activeDate}T00:00:00`).getTime();
    let minMs = dayBase + baseStartMin * 60_000;
    let maxMs = dayBase + Math.max(baseStartMin + 60, baseEndMin) * 60_000;

    const allStartTimes: number[] = [];
    const allEndTimes: number[] = [];

    for (const it of dayScheduleItems) {
      const { startMs, endMs } = getItemTimes(it);
      if (Number.isFinite(startMs)) allStartTimes.push(startMs);
      if (Number.isFinite(endMs)) allEndTimes.push(endMs);
    }

    for (const b of dayScheduleBlocks) {
      const s = new Date(b.starts_at).getTime();
      const e = new Date(b.ends_at).getTime();
      if (Number.isFinite(s)) allStartTimes.push(s);
      if (Number.isFinite(e)) allEndTimes.push(e);
    }

    if (allStartTimes.length > 0 && allEndTimes.length > 0) {
      const earliest = Math.min(...allStartTimes);
      const latest = Math.max(...allEndTimes);
      if (hasActiveFilters) {
        // When filtered, snap tightly around matching matches so the view stays compact
        minMs = Math.floor(earliest / (30 * 60_000)) * (30 * 60_000);
        maxMs = Math.max(minMs + 60 * 60_000, Math.ceil(latest / (30 * 60_000)) * (30 * 60_000));
      } else {
        minMs = Math.min(minMs, Math.floor(earliest / (30 * 60_000)) * (30 * 60_000));
        maxMs = Math.max(maxMs, Math.ceil(latest / (30 * 60_000)) * (30 * 60_000));
      }
    }

    const ticks: number[] = [];
    for (let ts = minMs; ts <= maxMs; ts += 30 * 60_000) {
      ticks.push(ts);
    }

    return { gridStartMs: minMs, gridEndMs: maxMs, timeTicks: ticks };
  }, [settings, activeDate, dayScheduleItems, dayScheduleBlocks, hasActiveFilters]);

  const { bucketHeights, bucketY, totalGridHeight, numBuckets } = useMemo(() => {
    const stepMs = SNAP_MINUTES * 60_000;
    const count = Math.max(1, Math.round((gridEndMs - gridStartMs) / stepMs));
    const heights = new Array<number>(count).fill(SNAP_MINUTES * PX_PER_MIN);

    for (const it of dayScheduleItems) {
      const m = matchMap.get(it.match_id);
      if (!m) continue;
      const { startMs, endMs } = getItemTimes(it);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

      let requiredPx = measuredCardHeights[it.id];
      if (!requiredPx) {
        const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
        const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
        const linesA = Math.max(1, Math.ceil(sA.names.join(' & ').length / 22));
        const linesB = Math.max(1, Math.ceil(sB.names.join(' & ').length / 22));
        requiredPx = 42 + (linesA + linesB) * 13 + (m.stage !== 'Round Robin' ? 18 : 0);
      }

      const startIdx = Math.max(0, Math.floor((startMs - gridStartMs) / stepMs));
      const endIdx = Math.min(count, Math.ceil((endMs - gridStartMs) / stepMs));
      const span = Math.max(1, endIdx - startIdx);
      let currentSpanPx = 0;
      for (let i = startIdx; i < startIdx + span && i < count; i++) {
        currentSpanPx += heights[i];
      }
      const targetSlotPx = requiredPx + 4;
      if (currentSpanPx < targetSlotPx) {
        const extraPerBucket = (targetSlotPx - currentSpanPx) / span;
        for (let i = startIdx; i < startIdx + span && i < count; i++) {
          heights[i] += extraPerBucket;
        }
      }
    }

    for (const b of dayScheduleBlocks) {
      const bStartMs = new Date(b.starts_at).getTime();
      const bEndMs = new Date(b.ends_at).getTime();
      if (!Number.isFinite(bStartMs) || !Number.isFinite(bEndMs)) continue;
      const startIdx = Math.max(0, Math.floor((bStartMs - gridStartMs) / stepMs));
      const endIdx = Math.min(count, Math.ceil((bEndMs - gridStartMs) / stepMs));
      const span = Math.max(1, endIdx - startIdx);
      let currentSpanPx = 0;
      for (let i = startIdx; i < startIdx + span && i < count; i++) {
        currentSpanPx += heights[i];
      }
      const targetBlockPx = 32;
      if (currentSpanPx < targetBlockPx) {
        const extraPerBucket = (targetBlockPx - currentSpanPx) / span;
        for (let i = startIdx; i < startIdx + span && i < count; i++) {
          heights[i] += extraPerBucket;
        }
      }
    }

    const prefix = new Array<number>(count + 1);
    prefix[0] = 0;
    for (let i = 0; i < count; i++) {
      prefix[i + 1] = prefix[i] + heights[i];
    }

    return {
      bucketHeights: heights,
      bucketY: prefix,
      totalGridHeight: prefix[count],
      numBuckets: count,
    };
  }, [
    gridStartMs,
    gridEndMs,
    dayScheduleItems,
    dayScheduleBlocks,
    measuredCardHeights,
    matchMap,
    poolMap,
  ]);

  const timeToY = useCallback(
    (ms: number): number => {
      const stepMs = SNAP_MINUTES * 60_000;
      const totalMs = Math.max(stepMs, gridEndMs - gridStartMs);
      const relMs = Math.max(0, Math.min(totalMs, ms - gridStartMs));
      const exactIdx = relMs / stepMs;
      const idx = Math.min(numBuckets - 1, Math.floor(exactIdx));
      const frac = exactIdx - idx;
      return bucketY[idx] + frac * bucketHeights[idx];
    },
    [gridStartMs, gridEndMs, numBuckets, bucketY, bucketHeights]
  );

  const measureCardContents = useCallback(() => {
    setMeasuredCardHeights((prev) => {
      const next: Record<string, number> = {};
      let changed = false;
      const currentIds = new Set<string>();
      for (const it of dayScheduleItems) {
        currentIds.add(it.id);
        const el = cardContentRefs.current[it.id];
        if (el) {
          const needed = Math.max(42, Math.ceil(el.offsetHeight) + 8);
          next[it.id] = needed;
          if (Math.abs((prev[it.id] ?? 0) - needed) > 1) {
            changed = true;
          }
        } else if (prev[it.id]) {
          next[it.id] = prev[it.id];
        }
      }
      for (const prevKey of Object.keys(prev)) {
        if (!currentIds.has(prevKey)) {
          changed = true;
          break;
        }
      }
      return changed ? next : prev;
    });
  }, [dayScheduleItems]);

  useLayoutEffect(() => {
    measureCardContents();
  }, [measureCardContents, displayedCourts.length, activeDate]);

  useEffect(() => {
    window.addEventListener('resize', measureCardContents);
    return () => window.removeEventListener('resize', measureCardContents);
  }, [measureCardContents]);

  const laneLayoutById = useMemo(() => {
    const combined = new Map<string, { lane: number; laneCount: number }>();
    for (const court of displayedCourts) {
      const courtEvents = dayScheduleItems
        .filter((it) => it.court_id === court.id)
        .map((it) => {
          const { startMs, endMs } = getItemTimes(it);
          return { id: it.id, startMs, endMs };
        });
      const lanes = computeOverlapLanes(courtEvents);
      lanes.forEach((val, key) => combined.set(key, val));
    }
    return combined;
  }, [displayedCourts, dayScheduleItems]);

  const scheduledMatchIdSet = useMemo(
    () => new Set(scheduleItems.map((it) => it.match_id)),
    [scheduleItems]
  );

  const unscheduledFilteredMatches = useMemo(
    () => filteredMatches.filter((m) => !scheduledMatchIdSet.has(m.id)),
    [filteredMatches, scheduledMatchIdSet]
  );

  if (scheduleItems.length === 0) {
    return (
      <div className="rounded-[20px] bg-[#E4FFE6]/50 p-6 text-center border border-[#CBE9D3] space-y-2">
        <Calendar className="h-6 w-6 text-[#127475] mx-auto" />
        <p className="text-sm font-semibold text-[#272838]">
          No court calendar timeslots published yet
        </p>
        <p className="text-xs text-[#565A70]">
          Switch to List view or check back once the organizer generates the court schedule.
        </p>
      </div>
    );
  }

  if (filteredMatches.length === 0 || (dayScheduleItems.length === 0 && unscheduledFilteredMatches.length === 0)) {
    return (
      <div className="rounded-[20px] bg-[#E4FFE6]/50 p-8 text-center border border-[#CBE9D3] space-y-2.5">
        <p className="text-sm font-semibold text-[#272838]">
          No scheduled matches match your current filters
        </p>
        <p className="text-xs text-[#565A70]">
          Try clearing a category, court, or player search filter.
        </p>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Filters
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Day Switcher & Court Scope Info */}
      {(scheduleDates.length > 1 || (hasActiveFilters && displayedCourts.length < activeCourts.length)) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {scheduleDates.length > 1 ? (
            <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
              {scheduleDates.map((d) => {
                const pf = datePlayoffFlags.get(d);
                const pfTag = pf?.hasFinal ? (pf.hasSf ? 'SF/F' : 'FINALS') : pf?.hasSf ? 'SF' : null;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDate(d)}
                    className={`inline-flex items-center gap-1.5 h-7 rounded-full px-3 text-[11px] font-semibold font-mono-num whitespace-nowrap cursor-pointer transition-colors ${
                      activeDate === d
                        ? 'bg-[#272838] text-[#E4FF1A]'
                        : 'text-[#272838] hover:bg-white/80'
                    }`}
                  >
                    <span>
                      {new Date(`${d}T00:00:00`).toLocaleDateString([], {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                    {pfTag && (
                      <span
                        className={`rounded-full px-1.5 py-[1px] text-[8.5px] font-bold uppercase tracking-wider leading-none ${
                          activeDate === d
                            ? 'bg-white/15 text-[#E4FF1A]'
                            : 'bg-white/90 text-[#127475] border border-[#CBE9D3]'
                        }`}
                      >
                        {pfTag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div />
          )}

          {hasActiveFilters && displayedCourts.length < activeCourts.length && (
            <span className="text-[11px] font-medium text-[#127475]">
              Showing {displayedCourts.length} of {activeCourts.length} courts matching filters
            </span>
          )}
        </div>
      )}

      {/* Semifinals & Finals Banner */}
      {dayScheduleItems.length > 0 && displayedCourts.length > 0 && (
        <PlayoffScheduleBanner
          key={activeDate}
          summaries={dayPlayoffSummaries}
          formatTime={formatDisplayTime}
          onJumpToItem={handleJumpToPlayoffItem}
        />
      )}

      {/* Court × Time Calendar Grid */}
      {dayScheduleItems.length > 0 && displayedCourts.length > 0 && (
        <div className="overflow-x-auto rounded-[16px] border border-[#CBE9D3] bg-white">
          <div
            style={{
              minWidth:
                displayedCourts.length <= 2
                  ? '100%'
                  : `${Math.max(640, 64 + displayedCourts.length * 168)}px`,
            }}
          >
            {/* Sticky Court Column Header */}
            <div
              className="grid bg-[#272838] text-white sticky top-0 z-20"
              style={{
                gridTemplateColumns: `64px repeat(${displayedCourts.length}, minmax(150px, 1fr))`,
              }}
            >
              <div className="px-2 py-2 font-mono-num text-[10.5px] font-semibold text-[#B1E4E3] flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                <span>Time</span>
              </div>
              {displayedCourts.map((c) => {
                const count = dayScheduleItems.filter((it) => it.court_id === c.id).length;
                return (
                  <div
                    key={c.id}
                    className="px-2.5 py-2 border-l border-[#3B3C55] flex items-baseline justify-between gap-2"
                  >
                    <span className="font-semibold text-xs text-white truncate">{c.name}</span>
                    <span className="font-mono-num text-[10px] font-medium text-[#B1E4E3] shrink-0">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Proportional Time Axis Body */}
            <div
              className="relative grid"
              style={{
                gridTemplateColumns: `64px repeat(${displayedCourts.length}, minmax(150px, 1fr))`,
                height: `${totalGridHeight}px`,
              }}
            >
              {/* Left Time Gutter */}
              <div className="relative bg-[#E4FFE6]/35 border-r border-[#CBE9D3]/90">
                {timeTicks.map((tickMs, idx) => {
                  const topPx = timeToY(tickMs);
                  const isLast = idx === timeTicks.length - 1;
                  return (
                    <div
                      key={tickMs}
                      style={{ top: `${topPx}px` }}
                      className={`absolute left-0 right-0 px-1.5 flex items-start pointer-events-none ${
                        isLast ? '-translate-y-4' : 'pt-0.5'
                      }`}
                    >
                      <span className="font-mono-num text-[10px] font-semibold text-[#565A70] tabular-nums">
                        {formatDisplayTime(tickMs)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Court Columns */}
              {displayedCourts.map((court) => {
                const courtItems = dayScheduleItems.filter((it) => it.court_id === court.id);
                const courtBlocks = dayScheduleBlocks.filter((b) => b.court_id === court.id);

                return (
                  <div
                    key={court.id}
                    className="relative border-l border-[#CBE9D3]/80 bg-white"
                  >
                    {/* Grid Lines */}
                    {timeTicks.map((tickMs, idx) => {
                      const topPx = timeToY(tickMs);
                      const subTopPx = timeToY(tickMs + 15 * 60_000);
                      const isHour = new Date(tickMs).getMinutes() === 0;
                      return (
                        <React.Fragment key={tickMs}>
                          <div
                            style={{ top: `${topPx}px` }}
                            className={`absolute left-0 right-0 pointer-events-none ${
                              isHour
                                ? 'border-t border-[#CBE9D3]'
                                : 'border-t border-dashed border-[#CBE9D3]/60'
                            }`}
                          />
                          {idx < timeTicks.length - 1 && (
                            <div
                              style={{ top: `${subTopPx}px` }}
                              className="absolute left-0 right-0 border-t border-dotted border-[#CBE9D3]/35 pointer-events-none"
                            />
                          )}
                        </React.Fragment>
                      );
                    })}

                    {/* Subtle horizontal milestone markers where Semifinals / Finals begin */}
                    {playoffMilestoneLines.map((line) => (
                      <div
                        key={`${line.label}-${line.startMs}`}
                        style={{
                          top: `${timeToY(line.startMs)}px`,
                        }}
                        className="absolute left-0 right-0 z-[5] border-t-2 border-dashed border-[#272838]/25 pointer-events-none"
                      />
                    ))}

                    {/* Awarding / Ceremony Blocks */}
                    {courtBlocks.map((b) => {
                      const bStartMs = new Date(b.starts_at).getTime();
                      const bEndMs = new Date(b.ends_at).getTime();
                      const topPx = timeToY(bStartMs);
                      const heightPx = Math.max(28, timeToY(bEndMs) - topPx);
                      return (
                        <div
                          key={b.id}
                          style={{
                            top: `${topPx + 1}px`,
                            height: `${heightPx - 2}px`,
                          }}
                          className="absolute inset-x-1 z-10 border border-[#127475]/30 border-l-4 border-l-[#127475] bg-[#E4FFE6] px-2 py-1 text-[10px] font-semibold text-[#127475] flex items-center justify-between gap-1 overflow-hidden"
                        >
                          <span className="inline-flex items-center gap-1 truncate">
                            <Award className="h-3 w-3 shrink-0" />
                            <span className="truncate">{b.label || b.block_type}</span>
                          </span>
                          <span className="font-mono-num text-[9.5px] shrink-0">
                            {formatDisplayTime(bStartMs)}
                          </span>
                        </div>
                      );
                    })}

                    {/* Scheduled Match Cards */}
                    {courtItems.map((it) => {
                      const m = matchMap.get(it.match_id);
                      if (!m) return null;

                      const { startMs, endMs } = getItemTimes(it);
                      const topPx = timeToY(startMs);
                      const heightPx = Math.max(42, timeToY(endMs) - topPx);

                      const laneInfo = laneLayoutById.get(it.id) ?? { lane: 0, laneCount: 1 };
                      const widthPct = 100 / laneInfo.laneCount;
                      const leftPct = laneInfo.lane * widthPct;

                      const isLive = m.status === 'In Progress';
                      const isDone = m.status === 'Completed' || m.status === 'Forfeited';
                      const eventColor = m.event?.calendar_color || '#0EA5E9';
                      const cardColors = getEventSurfaceColors(eventColor, false, isDone);

                      const catName = m.event?.category?.name;
                      const divName = m.event?.division?.name;
                      const catDivLabel =
                        [catName, divName].filter(Boolean).join(' · ') ||
                        m.event?.label ||
                        'Event';

                      const matchFmt = m.match_format ?? m.event?.match_format;
                      const bestOf = matchFmt?.best_of ?? 1;
                      const isSeriesGame = seriesEventIds.has(m.event_id) && m.stage === 'Gold';
                      const seriesGameLabel = isSeriesGame
                        ? `Game ${m.round_number}/5${m.round_number >= 4 ? ' (If Needed)' : ''}`
                        : null;
                      const playoffMeta = getPlayoffStageMeta(m.stage, {
                        isSeriesGame,
                        roundNumber: m.round_number,
                      });
                      const isHighlighted = highlightedItemId === it.id;
                      const stagePool = [
                        m.pool?.name,
                        playoffMeta
                          ? isSeriesGame && m.round_number >= 4
                            ? 'If Needed'
                            : null
                          : isSeriesGame
                            ? seriesGameLabel
                            : m.stage === 'Round Robin'
                              ? 'RR'
                              : m.stage,
                        !isSeriesGame && bestOf > 1 ? `Bo${bestOf}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                      const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                      const wonA = Boolean(m.winner_entry_id && m.winner_entry_id === sA.entryId);
                      const wonB = Boolean(m.winner_entry_id && m.winner_entry_id === sB.entryId);

                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() =>
                            setSelectedMatch({
                              match: m,
                              startMs,
                              endMs,
                              courtName: court.name,
                            })
                          }
                          style={{
                            top: `${topPx + 1}px`,
                            height: `${heightPx - 2}px`,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            backgroundColor: cardColors.backgroundColor,
                            borderColor: isLive ? '#272838' : cardColors.borderColor,
                          }}
                          className={`group absolute text-left border pl-2 pr-1.5 py-1 overflow-hidden transition-shadow hover:z-20 hover:shadow-sm cursor-pointer ${
                            isHighlighted
                              ? 'z-20 shadow-md ring-2 ring-offset-1 ring-[#272838]'
                              : isLive
                                ? 'z-10 ring-1 ring-[#E4FF1A]'
                                : 'z-10'
                          }`}
                        >
                          <div
                            className="absolute left-0 top-0 bottom-0 w-[3.5px] z-[1]"
                            style={{ backgroundColor: cardColors.bandColor }}
                          />

                          <div
                            ref={(el) => {
                              cardContentRefs.current[it.id] = el;
                            }}
                            className="flex flex-col gap-0.5"
                          >
                            {playoffMeta && (
                              <div
                                style={{
                                  borderBottomColor: cardColors.borderColor,
                                  color: cardColors.accentTextColor,
                                }}
                                className="mb-0.5 border-b pb-[2px] flex items-center gap-1 text-[8.5px] font-extrabold uppercase tracking-[0.06em] leading-tight"
                              >
                                <span className="text-[10.5px] leading-none shrink-0" aria-hidden="true">
                                  {playoffMeta.emoji}
                                </span>
                                <span className="truncate">{playoffMeta.label}</span>
                              </div>
                            )}
                            {/* Time & Status Badge */}
                            <div className="flex items-center justify-between gap-1 leading-tight">
                              <span
                                className="font-mono-num text-[9.5px] font-semibold whitespace-nowrap"
                                style={{ color: cardColors.accentTextColor }}
                              >
                                {formatDisplayTime(startMs)}–{formatDisplayTime(endMs)}
                              </span>
                              {isLive ? (
                                <span className="rounded-full bg-[#272838] text-[#E4FF1A] px-1.5 py-[1px] text-[8.5px] font-bold uppercase tracking-wider shrink-0">
                                  Live
                                </span>
                              ) : isDone ? (
                                <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-[#373D4F] shrink-0">
                                  <Check className="h-2.5 w-2.5 shrink-0" />
                                  {m.status === 'Forfeited' ? 'Forfeited' : 'Final'}
                                </span>
                              ) : null}
                            </div>

                            {/* Category / Division + Match # */}
                            <div className="flex items-baseline justify-between gap-1 leading-tight">
                              <span
                                className={`text-[10px] font-bold truncate ${
                                  isDone ? 'text-[#3F4557]' : 'text-[#272838]'
                                }`}
                              >
                                {catDivLabel}
                              </span>
                              <span className="font-mono-num text-[9px] text-[#565A70] shrink-0">
                                #{m.match_number}
                                {stagePool ? ` · ${stagePool}` : ''}
                              </span>
                            </div>

                            {/* Matchup Names */}
                            <div className="pt-0.5 flex flex-col text-[10px] leading-[1.2] space-y-0.5">
                              <div
                                className={`flex items-center gap-1 break-words ${
                                  wonA
                                    ? 'font-bold text-[#0B4F50]'
                                    : isDone
                                      ? 'font-medium text-[#464C5E]'
                                      : 'font-semibold text-[#272838]'
                                }`}
                              >
                                {wonA && <Check className="h-2.5 w-2.5 shrink-0 text-[#0B4F50]" />}
                                <EntryPlayers
                                  names={sA.names}
                                  isPlaceholder={sA.isPlaceholder}
                                  layout="inline"
                                  tone="light"
                                />
                              </div>
                              <div
                                className={`flex items-center gap-1 break-words ${
                                  wonB
                                    ? 'font-bold text-[#0B4F50]'
                                    : isDone
                                      ? 'font-medium text-[#464C5E]'
                                      : 'font-medium text-[#565A70]'
                                }`}
                              >
                                {wonB && <Check className="h-2.5 w-2.5 shrink-0 text-[#0B4F50]" />}
                                <EntryPlayers
                                  names={sB.names}
                                  isPlaceholder={sB.isPlaceholder}
                                  layout="inline"
                                  tone="light"
                                />
                              </div>
                            </div>

                            {/* Score Line */}
                            {(m.games.length > 0 || isLive) && (
                              <div
                                className="text-[9.5px] font-bold font-mono-num leading-tight"
                                style={{ color: cardColors.accentTextColor }}
                              >
                                {m.games.length > 0
                                  ? m.games.map((g) => `${g.score_a}–${g.score_b}`).join(' · ')
                                  : 'Score: 0–0'}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              {/* All-Courts Awarding / Ceremony Spanning Banners */}
              {dayScheduleBlocks
                .filter((b) => !b.court_id)
                .map((b) => {
                  const bStartMs = new Date(b.starts_at).getTime();
                  const bEndMs = new Date(b.ends_at).getTime();
                  const topPx = timeToY(bStartMs);
                  const heightPx = Math.max(28, timeToY(bEndMs) - topPx);
                  return (
                    <div
                      key={b.id}
                      style={{
                        top: `${topPx + 1}px`,
                        height: `${heightPx - 2}px`,
                        left: '68px',
                        right: '4px',
                      }}
                      className="absolute z-[12] border border-[#127475]/45 border-l-4 border-l-[#127475] bg-[#E4FFE6]/95 px-2.5 py-1 text-[10.5px] font-semibold text-[#127475] flex items-center justify-between gap-2 overflow-hidden"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                        <Award className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{b.label || b.block_type}</span>
                        <span className="text-[9.5px] font-bold uppercase tracking-wider border-l border-[#127475]/30 pl-2 shrink-0">
                          All Courts
                        </span>
                      </span>
                      <span className="font-mono-num text-[9.5px] shrink-0">
                        {formatDisplayTime(bStartMs)}–{formatDisplayTime(bEndMs)}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Compact Unscheduled Filtered Matches Strip (e.g. TBD playoff slots not yet placed on calendar) */}
      {unscheduledFilteredMatches.length > 0 && (
        <div className="rounded-[16px] border border-[#CBE9D3] bg-[#F8FDF9] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#272838]">
            <span>Unscheduled Matches ({unscheduledFilteredMatches.length})</span>
            <span className="text-[11px] font-normal text-[#565A70]">
              Time &amp; court TBD
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {unscheduledFilteredMatches.map((m) => {
              const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
              const sB = resolveMatchSide(m.participantB, poolMap, matchMap);
              const isSeries = seriesEventIds.has(m.event_id) && m.stage === 'Gold';
              const unschedPlayoff = getPlayoffStageMeta(m.stage, {
                isSeriesGame: isSeries,
                roundNumber: m.round_number,
              });
              return (
                <div
                  key={m.id}
                  className="rounded-[12px] border border-[#CBE9D3] bg-white px-3 py-2 text-xs space-y-1 overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="font-mono-num font-bold text-[#127475] truncate">
                      #{m.match_number} · {m.event?.label ?? 'Event'}
                    </span>
                    {unschedPlayoff ? (
                      <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#CBE9D3] bg-[#F8FDF9] px-1.5 py-[1.5px] text-[9px] font-bold uppercase tracking-wider text-[#272838] shrink-0">
                        <span className="text-[10px] leading-none" aria-hidden="true">
                          {unschedPlayoff.emoji}
                        </span>
                        {unschedPlayoff.label}
                      </span>
                    ) : (
                      <span className="text-[#565A70] shrink-0">
                        {m.stage}
                        {m.pool ? ` · ${m.pool.name}` : ''}
                      </span>
                    )}
                  </div>
                  <div className="font-semibold text-[#272838]">
                    <EntryPlayers names={sA.names} isPlaceholder={sA.isPlaceholder} layout="inline" />
                  </div>
                  <div className="text-[#565A70]">
                    <EntryPlayers names={sB.names} isPlaceholder={sB.isPlaceholder} layout="inline" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Match Quick-View Modal */}
      {selectedMatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/70 p-4 backdrop-blur-sm"
          onClick={() => setSelectedMatch(null)}
        >
          <div
            className="w-full max-w-md rounded-[22px] bg-white p-5 border border-[#CBE9D3] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const { match: m, startMs, endMs, courtName } = selectedMatch;
              const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
              const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
              const bestOf =
                m.match_format?.best_of ?? m.event?.match_format?.best_of ?? 1;
              const targetScore =
                m.match_format?.target_score ?? m.event?.match_format?.target_score ?? 11;
              const modalPlayoff = getPlayoffStageMeta(m.stage, {
                isSeriesGame: seriesEventIds.has(m.event_id) && m.stage === 'Gold',
                roundNumber: m.round_number,
              });
              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="label-caps text-[#127475]">
                          Match #{m.match_number} · {courtName}
                        </div>
                        {modalPlayoff && (
                          <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#CBE9D3] bg-[#F8FDF9] px-1.5 py-[2px] text-[9.5px] font-bold uppercase tracking-wider text-[#272838]">
                            <span className="text-[11px] leading-none" aria-hidden="true">
                              {modalPlayoff.emoji}
                            </span>
                            {modalPlayoff.label}
                          </span>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-semibold text-[#272838] mt-0.5">
                        {m.event?.label ?? 'Match Details'}
                      </h3>
                      <p className="text-xs text-[#565A70] font-mono-num mt-0.5">
                        {formatDisplayTime(startMs)} – {formatDisplayTime(endMs)} · {m.stage}
                        {m.pool ? ` · ${m.pool.name}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedMatch(null)}
                      className="h-8 w-8 rounded-full border border-[#CBE9D3] flex items-center justify-center text-[#565A70] hover:text-[#272838] cursor-pointer"
                      aria-label="Close match details"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="rounded-[16px] bg-[#E4FFE6]/55 border border-[#CBE9D3] p-3.5 space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono-num uppercase text-[#565A70]">
                        Side A
                      </span>
                      <span className="text-xs font-semibold text-[#127475]">{m.status}</span>
                    </div>
                    <div className="font-semibold text-[#272838]">
                      <EntryPlayers names={sA.names} isPlaceholder={sA.isPlaceholder} layout="inline" />
                    </div>
                    <div className="border-t border-[#CBE9D3] pt-2">
                      <span className="text-[10px] font-mono-num uppercase text-[#565A70] block mb-1">
                        Side B
                      </span>
                      <div className="font-semibold text-[#272838]">
                        <EntryPlayers names={sB.names} isPlaceholder={sB.isPlaceholder} layout="inline" />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-[#565A70]">
                    <span>
                      Format: Best of {bestOf} (to {targetScore})
                    </span>
                    {m.games.length > 0 && (
                      <span className="font-mono-num font-bold text-[#272838]">
                        Score: {m.games.map((g) => `${g.score_a}–${g.score_b}`).join(' · ')}
                      </span>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
