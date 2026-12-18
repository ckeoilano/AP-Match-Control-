import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  ChevronsUp,
  GripVertical,
  Layers,
  ListOrdered,
  Lock,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PrescheduleConfig, PreschedulePin } from '../../lib/tournamentEngine';
import type {
  Category,
  Court,
  HydratedEvent,
  HydratedMatch,
  Pool,
  ScheduleItem,
  Tournament,
} from '../../types/database';
import { EntryPlayers, resolveMatchSide } from '../MatchupDisplay';

interface PrescheduleModalProps {
  open: boolean;
  onClose: () => void;
  tournament: Tournament;
  events: HydratedEvent[];
  categories: Category[];
  courts: Court[];
  pools: Pool[];
  matches: HydratedMatch[];
  existingScheduleItems: ScheduleItem[];
  initialConfig: PrescheduleConfig;
  busy: boolean;
  onSaveConfig: (config: PrescheduleConfig, andAutoSchedule: boolean) => Promise<void>;
}

const STAGE_WEIGHT: Record<HydratedMatch['stage'], number> = {
  'Round Robin': 1,
  Semifinal: 2,
  Bronze: 3,
  Gold: 4,
};

function toLocalDateStr(iso: string, fallback: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function toLocalTimeHHMM(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const PrescheduleModal: React.FC<PrescheduleModalProps> = ({
  open,
  onClose,
  tournament,
  events,
  categories,
  courts,
  pools,
  matches,
  existingScheduleItems,
  initialConfig,
  busy,
  onSaveConfig,
}) => {
  const [activeTab, setActiveTab] = useState<'events' | 'matches'>('events');
  const [draftEventOrder, setDraftEventOrder] = useState<string[]>([]);
  const [draftEnforceOrder, setDraftEnforceOrder] = useState<boolean>(true);
  const [draftMatchOrder, setDraftMatchOrder] = useState<string[]>([]);
  const [draftPins, setDraftPins] = useState<Record<string, PreschedulePin>>({});
  const [dragEventId, setDragEventId] = useState<string | null>(null);
  const [dragMatchId, setDragMatchId] = useState<string | null>(null);
  const [matchSearch, setMatchSearch] = useState('');
  const [matchEventFilter, setMatchEventFilter] = useState('all');
  const [matchStageFilter, setMatchStageFilter] = useState('all');

  const activeCourts = useMemo(
    () => courts.filter((c) => c.is_active).sort((a, b) => a.display_order - b.display_order),
    [courts]
  );

  const activeMatches = useMemo(
    () => matches.filter((m) => m.status !== 'Cancelled'),
    [matches]
  );

  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const matchMap = useMemo(() => new Map(activeMatches.map((m) => [m.id, m])), [activeMatches]);
  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);

  const matchCountByEvent = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of activeMatches) {
      map.set(m.event_id, (map.get(m.event_id) ?? 0) + 1);
    }
    return map;
  }, [activeMatches]);

  const buildSortedMatchOrder = (
    eventOrder: string[],
    currentMatchOrder: string[] = []
  ): string[] => {
    const evRank = new Map(eventOrder.map((id, idx) => [id, idx]));
    const existingRank = new Map(currentMatchOrder.map((id, idx) => [id, idx]));
    return [...activeMatches]
      .sort((a, b) => {
        const erA = evRank.get(a.event_id) ?? 9999;
        const erB = evRank.get(b.event_id) ?? 9999;
        if (erA !== erB) return erA - erB;
        if (STAGE_WEIGHT[a.stage] !== STAGE_WEIGHT[b.stage]) {
          return STAGE_WEIGHT[a.stage] - STAGE_WEIGHT[b.stage];
        }
        const mrA = existingRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const mrB = existingRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        if (mrA !== mrB && existingRank.size > 0) return mrA - mrB;
        if (a.round_number !== b.round_number) return a.round_number - b.round_number;
        return a.match_number - b.match_number;
      })
      .map((m) => m.id);
  };

  useEffect(() => {
    if (!open) return;

    const allEventIds = events.map((e) => e.id);
    const seenEv = new Set<string>();
    const resolvedEvents: string[] = [];
    for (const id of initialConfig.eventOrder) {
      if (eventMap.has(id) && !seenEv.has(id)) {
        seenEv.add(id);
        resolvedEvents.push(id);
      }
    }
    for (const id of allEventIds) {
      if (!seenEv.has(id)) {
        seenEv.add(id);
        resolvedEvents.push(id);
      }
    }
    setDraftEventOrder(resolvedEvents);
    setDraftEnforceOrder(
      initialConfig.eventOrder.length > 0 ? initialConfig.enforceEventOrder : true
    );

    const seenMatches = new Set<string>();
    const resolvedMatches: string[] = [];
    for (const mid of initialConfig.matchOrder) {
      if (matchMap.has(mid) && !seenMatches.has(mid)) {
        seenMatches.add(mid);
        resolvedMatches.push(mid);
      }
    }
    if (resolvedMatches.length === 0) {
      setDraftMatchOrder(buildSortedMatchOrder(resolvedEvents));
    } else {
      const remaining = activeMatches
        .filter((m) => !seenMatches.has(m.id))
        .sort((a, b) => a.match_number - b.match_number)
        .map((m) => m.id);
      setDraftMatchOrder([...resolvedMatches, ...remaining]);
    }

    const pinRecord: Record<string, PreschedulePin> = {};
    for (const p of initialConfig.pinnedMatches) {
      if (matchMap.has(p.matchId)) {
        pinRecord[p.matchId] = p;
      }
    }
    setDraftPins(pinRecord);
    setMatchSearch('');
    setMatchEventFilter('all');
    setMatchStageFilter('all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Distinct categories in current priority order for 1-click Category block reordering
  const orderedCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; count: number }> = [];
    for (const evId of draftEventOrder) {
      const ev = eventMap.get(evId);
      if (!ev) continue;
      const catId = ev.category_id;
      if (!seen.has(catId)) {
        seen.add(catId);
        const catName =
          ev.category?.name ?? categoryMap.get(catId)?.name ?? ev.label ?? 'Category';
        const count = draftEventOrder.filter((id) => eventMap.get(id)?.category_id === catId).length;
        list.push({ id: catId, name: catName, count });
      }
    }
    return list;
  }, [draftEventOrder, eventMap, categoryMap]);

  const visibleMatchIds = useMemo(() => {
    const q = matchSearch.toLowerCase().trim();
    return draftMatchOrder.filter((mid) => {
      const m = matchMap.get(mid);
      if (!m) return false;
      if (matchEventFilter !== 'all' && m.event_id !== matchEventFilter) return false;
      if (matchStageFilter !== 'all' && m.stage !== matchStageFilter) return false;
      if (q) {
        const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
        const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
        const text = `#${m.match_number} ${m.event?.label ?? ''} ${m.pool?.name ?? ''} ${sA.names.join(' ')} ${sB.names.join(' ')}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [draftMatchOrder, matchMap, matchEventFilter, matchStageFilter, matchSearch, poolMap]);

  if (!open) return null;

  const moveEvent = (eventId: string, direction: 'top' | 'up' | 'down' | 'bottom') => {
    setDraftEventOrder((prev) => {
      const idx = prev.indexOf(eventId);
      if (idx === -1) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      if (direction === 'top') next.unshift(item);
      else if (direction === 'bottom') next.push(item);
      else if (direction === 'up') next.splice(Math.max(0, idx - 1), 0, item);
      else next.splice(Math.min(next.length, idx + 1), 0, item);
      return next;
    });
    setDraftEnforceOrder(true);
  };

  const reorderEventDrag = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setDraftEventOrder((prev) => {
      const from = prev.indexOf(sourceId);
      const to = prev.indexOf(targetId);
      if (from === -1 || to === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDraftEnforceOrder(true);
  };

  const moveCategoryGroup = (categoryId: string, dir: 'up' | 'down') => {
    const catOrder = orderedCategories.map((c) => c.id);
    const idx = catOrder.indexOf(categoryId);
    if (idx === -1) return;
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= catOrder.length) return;
    const [moved] = catOrder.splice(idx, 1);
    catOrder.splice(swapIdx, 0, moved);

    setDraftEventOrder((prev) => {
      const grouped: string[] = [];
      for (const cId of catOrder) {
        grouped.push(...prev.filter((evId) => eventMap.get(evId)?.category_id === cId));
      }
      return grouped;
    });
    setDraftEnforceOrder(true);
  };

  const applyEventPreset = (preset: 'group-category' | 'smallest-first' | 'largest-first') => {
    let nextOrder = [...draftEventOrder];
    if (preset === 'group-category') {
      nextOrder.sort((a, b) => {
        const ea = eventMap.get(a);
        const eb = eventMap.get(b);
        const ca = ea?.category?.name ?? '';
        const cb = eb?.category?.name ?? '';
        if (ca !== cb) return ca.localeCompare(cb);
        return (ea?.label ?? '').localeCompare(eb?.label ?? '');
      });
    } else if (preset === 'smallest-first') {
      nextOrder.sort(
        (a, b) => (matchCountByEvent.get(a) ?? 9999) - (matchCountByEvent.get(b) ?? 9999)
      );
    } else {
      nextOrder.sort(
        (a, b) => (matchCountByEvent.get(b) ?? 0) - (matchCountByEvent.get(a) ?? 0)
      );
    }
    setDraftEventOrder(nextOrder);
    setDraftMatchOrder(buildSortedMatchOrder(nextOrder));
    setDraftEnforceOrder(true);
  };

  const syncMatchQueueToEventOrder = () => {
    setDraftMatchOrder(buildSortedMatchOrder(draftEventOrder));
  };

  const moveMatch = (matchId: string, direction: 'top' | 'up' | 'down', visibleIds: string[]) => {
    setDraftMatchOrder((prev) => {
      const next = [...prev];
      const idx = next.indexOf(matchId);
      if (idx === -1) return prev;
      if (direction === 'top') {
        const [item] = next.splice(idx, 1);
        next.unshift(item);
        return next;
      }
      const visIdx = visibleIds.indexOf(matchId);
      if (visIdx === -1) return prev;
      const targetVisIdx = direction === 'up' ? visIdx - 1 : visIdx + 1;
      if (targetVisIdx < 0 || targetVisIdx >= visibleIds.length) return prev;
      const neighborId = visibleIds[targetVisIdx];
      const neighborIdx = next.indexOf(neighborId);
      if (neighborIdx === -1) return prev;
      const [moved] = next.splice(idx, 1);
      next.splice(neighborIdx, 0, moved);
      return next;
    });
  };

  const reorderMatchDrag = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setDraftMatchOrder((prev) => {
      const from = prev.indexOf(sourceId);
      const to = prev.indexOf(targetId);
      if (from === -1 || to === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const updateMatchPin = (matchId: string, patch: Partial<PreschedulePin>) => {
    setDraftPins((prev) => {
      const existing = prev[matchId] ?? {
        matchId,
        courtId: '',
        date: tournament.start_date || new Date().toISOString().slice(0, 10),
        startTime: '',
      };
      const merged: PreschedulePin = { ...existing, ...patch };
      if (!merged.courtId && !merged.startTime) {
        const next = { ...prev };
        delete next[matchId];
        return next;
      }
      // If user picks a startTime without picking a court yet, default to first active court
      if (merged.startTime && !merged.courtId && activeCourts[0]) {
        merged.courtId = activeCourts[0].id;
      }
      return { ...prev, [matchId]: merged };
    });
  };

  const clearMatchPin = (matchId: string) => {
    setDraftPins((prev) => {
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
  };

  const importFromExistingSchedule = (lockedOnly: boolean) => {
    const defaultDate = tournament.start_date || new Date().toISOString().slice(0, 10);
    const sortedItems = [...existingScheduleItems]
      .filter((it) => !lockedOnly || it.is_locked)
      .sort(
        (a, b) =>
          new Date(a.planned_start_at).getTime() - new Date(b.planned_start_at).getTime()
      );
    if (sortedItems.length === 0) return;

    const nextPins: Record<string, PreschedulePin> = {};
    const orderedImportedIds: string[] = [];
    for (const it of sortedItems) {
      if (!matchMap.has(it.match_id)) continue;
      orderedImportedIds.push(it.match_id);
      const startMs = new Date(it.planned_start_at).getTime();
      const endMs = new Date(it.planned_end_at).getTime();
      const durMin =
        Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
          ? Math.round((endMs - startMs) / 60_000)
          : undefined;
      nextPins[it.match_id] = {
        matchId: it.match_id,
        courtId: it.court_id,
        date: toLocalDateStr(it.planned_start_at, defaultDate),
        startTime: toLocalTimeHHMM(it.planned_start_at),
        durationMin: durMin,
      };
    }

    setDraftPins((prev) => (lockedOnly ? { ...prev, ...nextPins } : nextPins));
    if (!lockedOnly && orderedImportedIds.length > 0) {
      const seen = new Set(orderedImportedIds);
      const rest = draftMatchOrder.filter((id) => !seen.has(id));
      setDraftMatchOrder([...orderedImportedIds, ...rest]);
    }
  };

  const activePinnedList = Object.values(draftPins).filter(
    (p) => Boolean(p.courtId || p.startTime)
  );
  const fullLockedPinCount = activePinnedList.filter(
    (p) => Boolean(p.courtId && /^\d{2}:\d{2}/.test(p.startTime))
  ).length;

  const buildPayload = (): PrescheduleConfig => ({
    eventOrder: draftEventOrder,
    enforceEventOrder: draftEnforceOrder,
    matchOrder: draftMatchOrder,
    pinnedMatches: activePinnedList,
  });

  const tournamentStartDate = tournament.start_date || new Date().toISOString().slice(0, 10);
  const tournamentEndDate =
    tournament.end_date && tournament.end_date >= tournamentStartDate
      ? tournament.end_date
      : tournamentStartDate;

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-3 sm:p-5 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-[22px] bg-white border border-[#CBE9D3] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#CBE9D3] flex items-start justify-between gap-3 bg-[#F8FDF9]">
          <div>
            <div className="label-caps text-[#127475]">Manual Preschedule &amp; Priority</div>
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
              Arrange Categories / Divisions &amp; Preschedule
            </h3>
            <p className="text-xs text-[#565A70] mt-0.5">
              Put the categories or divisions you want scheduled first, reorder the match queue, or pin specific courts &amp; times before running Auto-Schedule.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preschedule dialog"
            className="h-8 w-8 rounded-full border border-[#CBE9D3] bg-white flex items-center justify-center text-[#565A70] hover:text-[#272838] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-[#CBE9D3]/70 flex flex-wrap items-center justify-between gap-2 bg-white">
          <div className="inline-flex items-center gap-1 rounded-full bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
            <button
              type="button"
              onClick={() => setActiveTab('events')}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'events'
                  ? 'bg-[#272838] text-[#E4FF1A]'
                  : 'text-[#272838] hover:bg-white/70'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              1. Categories &amp; Divisions First ({draftEventOrder.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('matches')}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'matches'
                  ? 'bg-[#272838] text-[#E4FF1A]'
                  : 'text-[#272838] hover:bg-white/70'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              2. Manual Preschedule Queue ({activeMatches.length})
              {activePinnedList.length > 0 && (
                <span className="ml-0.5 rounded-full bg-[#127475] text-white px-1.5 py-0.2 text-[10px] font-mono-num">
                  {activePinnedList.length} pinned
                </span>
              )}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#272838] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draftEnforceOrder}
              onChange={(e) => setDraftEnforceOrder(e.target.checked)}
              className="h-4 w-4 accent-[#127475]"
            />
            <span>Run arranged categories/divisions first</span>
          </label>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'events' ? (
            <div className="space-y-4">
              {/* Quick Category Block Ordering */}
              {orderedCategories.length > 1 && (
                <div className="rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#272838]">
                      Quick Category Priority (moves all divisions of a category together)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyEventPreset('group-category')}
                        className="h-7 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                      >
                        Group by Category
                      </button>
                      <button
                        type="button"
                        onClick={() => applyEventPreset('smallest-first')}
                        className="h-7 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                      >
                        Smallest First
                      </button>
                      <button
                        type="button"
                        onClick={() => applyEventPreset('largest-first')}
                        className="h-7 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                      >
                        Largest First
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {orderedCategories.map((cat, idx) => (
                      <div
                        key={cat.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#CBE9D3] bg-white pl-3 pr-1.5 py-1 text-xs font-semibold text-[#272838]"
                      >
                        <span className="font-mono-num text-[10px] text-[#127475]">#{idx + 1}</span>
                        <span>{cat.name}</span>
                        <span className="text-[10px] text-[#565A70]">({cat.count})</span>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveCategoryGroup(cat.id, 'up')}
                          title="Move category earlier"
                          className="h-5 w-5 rounded-full hover:bg-[#E4FFE6] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedCategories.length - 1}
                          onClick={() => moveCategoryGroup(cat.id, 'down')}
                          title="Move category later"
                          className="h-5 w-5 rounded-full hover:bg-[#E4FFE6] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Drag & Drop / Arrow Ordered Divisions */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#565A70]">
                    Drag rows or use arrows to arrange exact division order (#1 goes first):
                  </span>
                  <button
                    type="button"
                    onClick={syncMatchQueueToEventOrder}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[#CBE9D3] bg-[#E4FFE6] px-3 text-[11px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Sync Match Queue to This Order
                  </button>
                </div>

                {draftEventOrder.length === 0 ? (
                  <div className="rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] p-6 text-center text-xs text-[#565A70]">
                    No events created yet. Add categories and divisions in Setup first.
                  </div>
                ) : (
                  <div className="divide-y divide-[#CBE9D3] rounded-[14px] border border-[#CBE9D3] bg-white overflow-hidden">
                    {draftEventOrder.map((evId, idx) => {
                      const ev = eventMap.get(evId);
                      if (!ev) return null;
                      const mCount = matchCountByEvent.get(ev.id) ?? 0;
                      return (
                        <div
                          key={ev.id}
                          draggable
                          onDragStart={() => setDragEventId(ev.id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragEventId) reorderEventDrag(dragEventId, ev.id);
                            setDragEventId(null);
                          }}
                          className={`flex items-center justify-between gap-3 px-3 py-2.5 text-xs transition-colors ${
                            dragEventId === ev.id ? 'bg-[#E4FFE6]/70' : 'hover:bg-[#F8FDF9]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GripVertical className="h-4 w-4 text-[#A9ABC2] cursor-grab shrink-0" />
                            <span className="font-mono-num font-bold text-[#127475] w-6 shrink-0">
                              #{idx + 1}
                            </span>
                            <span
                              className="h-3 w-3 rounded-full shrink-0"
                              style={{ backgroundColor: ev.calendar_color || '#0EA5E9' }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#272838] truncate">
                                {ev.label}
                              </div>
                              <div className="text-[11px] text-[#565A70]">
                                {mCount} {mCount === 1 ? 'match' : 'matches'} · Est.{' '}
                                {ev.estimated_match_minutes}m/match
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveEvent(ev.id, 'top')}
                              title="Move to #1 (First)"
                              className="h-7 px-2 rounded-[8px] border border-[#CBE9D3] text-[11px] font-semibold text-[#272838] hover:border-[#127475] disabled:opacity-30 cursor-pointer inline-flex items-center gap-0.5"
                            >
                              <ChevronsUp className="h-3 w-3" />
                              First
                            </button>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveEvent(ev.id, 'up')}
                              title="Move up"
                              className="h-7 w-7 rounded-[8px] border border-[#CBE9D3] flex items-center justify-center hover:border-[#127475] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === draftEventOrder.length - 1}
                              onClick={() => moveEvent(ev.id, 'down')}
                              title="Move down"
                              className="h-7 w-7 rounded-[8px] border border-[#CBE9D3] flex items-center justify-center hover:border-[#127475] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Manual Preschedule Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] p-2.5">
                <div className="flex flex-wrap items-center gap-1.5 flex-1">
                  <div className="relative min-w-[170px] flex-1 max-w-xs">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
                    <input
                      type="text"
                      value={matchSearch}
                      onChange={(e) => setMatchSearch(e.target.value)}
                      placeholder="Match #, player, pool..."
                      className="h-8 w-full rounded-full border border-[#CBE9D3] bg-white pl-8 pr-3 text-xs"
                    />
                  </div>
                  <select
                    value={matchEventFilter}
                    onChange={(e) => setMatchEventFilter(e.target.value)}
                    className="h-8 rounded-full border border-[#CBE9D3] bg-white px-3 text-xs font-medium"
                  >
                    <option value="all">All Events</option>
                    {draftEventOrder.map((evId) => {
                      const ev = eventMap.get(evId);
                      if (!ev) return null;
                      return (
                        <option key={ev.id} value={ev.id}>
                          {ev.label}
                        </option>
                      );
                    })}
                  </select>
                  <select
                    value={matchStageFilter}
                    onChange={(e) => setMatchStageFilter(e.target.value)}
                    className="h-8 rounded-full border border-[#CBE9D3] bg-white px-3 text-xs font-medium"
                  >
                    <option value="all">All Stages</option>
                    <option value="Round Robin">Round Robin</option>
                    <option value="Semifinal">Semifinal</option>
                    <option value="Bronze">Bronze</option>
                    <option value="Gold">Gold</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={syncMatchQueueToEventOrder}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[#CBE9D3] bg-white px-3 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Sort by Category Order
                  </button>
                  {existingScheduleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => importFromExistingSchedule(false)}
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[#CBE9D3] bg-white px-3 text-[11px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer"
                    >
                      <CalendarClock className="h-3 w-3" />
                      Import Current Slots
                    </button>
                  )}
                  {activePinnedList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDraftPins({})}
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[#FCA5A5] bg-white px-3 text-[11px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear Pins ({activePinnedList.length})
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-[#565A70]">
                Drag rows or use arrows to arrange match priority. Set a <strong>Court + Time</strong> to lock a match at an exact slot before Auto-Schedule, or set <strong>Court only</strong> to reserve a preferred court.
              </p>

              {/* Preschedule Match List */}
              {visibleMatchIds.length === 0 ? (
                <div className="rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] p-6 text-center text-xs text-[#565A70]">
                  No matches match the current filter.
                </div>
              ) : (
                <div className="divide-y divide-[#CBE9D3] rounded-[14px] border border-[#CBE9D3] bg-white overflow-hidden">
                  {visibleMatchIds.map((mid, visIdx) => {
                    const m = matchMap.get(mid);
                    if (!m) return null;
                    const queueIdx = draftMatchOrder.indexOf(mid);
                    const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                    const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                    const pin = draftPins[mid];
                    const hasFullPin = Boolean(
                      pin?.courtId && pin?.startTime && /^\d{2}:\d{2}/.test(pin.startTime)
                    );
                    const hasCourtPref = Boolean(pin?.courtId && !hasFullPin);

                    return (
                      <div
                        key={mid}
                        draggable
                        onDragStart={() => setDragMatchId(mid)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragMatchId) reorderMatchDrag(dragMatchId, mid);
                          setDragMatchId(null);
                        }}
                        className={`flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 px-3 py-2 text-xs transition-colors ${
                          hasFullPin
                            ? 'bg-[#E4FFE6]/65'
                            : hasCourtPref
                              ? 'bg-[#F8FDF9]'
                              : 'hover:bg-[#F8FDF9]'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <GripVertical className="h-4 w-4 text-[#A9ABC2] cursor-grab shrink-0 mt-0.5" />
                          <div className="flex items-center gap-1 shrink-0 mt-0.5">
                            <span className="font-mono-num text-[11px] font-bold text-[#565A70] w-7">
                              {queueIdx + 1}.
                            </span>
                            <button
                              type="button"
                              disabled={visIdx === 0}
                              onClick={() => moveMatch(mid, 'top', visibleMatchIds)}
                              title="Move to top of queue"
                              className="h-6 w-6 rounded border border-[#CBE9D3] bg-white flex items-center justify-center hover:border-[#127475] disabled:opacity-30 cursor-pointer"
                            >
                              <ChevronsUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={visIdx === 0}
                              onClick={() => moveMatch(mid, 'up', visibleMatchIds)}
                              title="Move earlier"
                              className="h-6 w-6 rounded border border-[#CBE9D3] bg-white flex items-center justify-center hover:border-[#127475] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={visIdx === visibleMatchIds.length - 1}
                              onClick={() => moveMatch(mid, 'down', visibleMatchIds)}
                              title="Move later"
                              className="h-6 w-6 rounded border border-[#CBE9D3] bg-white flex items-center justify-center hover:border-[#127475] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: m.event?.calendar_color || '#0EA5E9' }}
                              />
                              <span className="font-mono-num font-bold text-[#272838]">
                                #{m.match_number}
                              </span>
                              <span className="font-semibold text-[#127475] truncate">
                                {m.event?.label}
                              </span>
                              <span className="text-[11px] text-[#565A70]">
                                · {m.stage}
                                {m.pool ? ` · ${m.pool.name}` : ''}
                              </span>
                              {hasFullPin && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#272838] text-[#E4FF1A] px-2 py-0.5 text-[10px] font-semibold">
                                  <Lock className="h-2.5 w-2.5" />
                                  Pinned
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#272838] flex flex-wrap items-center gap-1.5">
                              <EntryPlayers
                                names={sA.names}
                                isPlaceholder={sA.isPlaceholder}
                                layout="inline"
                                className="font-semibold"
                              />
                              <span className="text-[#127475] font-semibold">vs</span>
                              <EntryPlayers
                                names={sB.names}
                                isPlaceholder={sB.isPlaceholder}
                                layout="inline"
                                className="font-semibold"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Manual Court / Date / Time Pin Controls */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 lg:pl-0">
                          <select
                            aria-label={`Preschedule court for match ${m.match_number}`}
                            value={pin?.courtId ?? ''}
                            onChange={(e) => updateMatchPin(mid, { courtId: e.target.value })}
                            className="h-7 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-medium"
                          >
                            <option value="">Auto Court</option>
                            {activeCourts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>

                          {tournamentEndDate > tournamentStartDate && (
                            <input
                              type="date"
                              aria-label={`Preschedule date for match ${m.match_number}`}
                              min={tournamentStartDate}
                              max={tournamentEndDate}
                              value={pin?.date || tournamentStartDate}
                              onChange={(e) => updateMatchPin(mid, { date: e.target.value })}
                              className="h-7 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-mono-num"
                            />
                          )}

                          <input
                            type="time"
                            aria-label={`Preschedule start time for match ${m.match_number}`}
                            value={pin?.startTime ?? ''}
                            onChange={(e) => updateMatchPin(mid, { startTime: e.target.value })}
                            className="h-7 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-mono-num"
                          />

                          {(pin?.courtId || pin?.startTime) && (
                            <button
                              type="button"
                              onClick={() => clearMatchPin(mid)}
                              title="Reset match slot to Auto"
                              className="h-7 w-7 rounded-[8px] border border-[#CBE9D3] bg-white flex items-center justify-center text-[#565A70] hover:text-[#B91C1C] hover:border-[#FCA5A5] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#CBE9D3] bg-[#F8FDF9] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#565A70] tabular-nums">
            <strong className="text-[#272838]">{draftEventOrder.length}</strong> divisions ordered ·{' '}
            <strong className="text-[#272838]">{fullLockedPinCount}</strong> locked slot(s) ·{' '}
            {draftEnforceOrder ? 'Following arranged order first' : 'Optimizer auto-orders divisions'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[10px] border border-[#CBE9D3] bg-white px-4 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSaveConfig(buildPayload(), false)}
              className="h-9 rounded-[10px] border border-[#127475] bg-white px-4 text-xs font-semibold text-[#127475] hover:bg-[#E4FFE6] cursor-pointer disabled:opacity-50"
            >
              Save Preschedule
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSaveConfig(buildPayload(), true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Save &amp; Auto-Schedule
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
