import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Award,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit3,
  Eraser,
  GripHorizontal,
  GripVertical,
  History,
  ListOrdered,
  Lock,
  Printer,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  StopCircle,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  DEFAULT_MAX_WAIT_MINUTES,
  detectScheduleFlagDetails,
  detectScheduleFlags,
  evaluateBestOf5SeriesMatches,
  generateAutomatedSchedule,
  getConsecutiveBreakMs,
  getEventSurfaceColors,
  isValidatedFlagOverride,
  parseTimeOnDate,
  readAwardingTimeConfig,
  readPrescheduleConfig,
  recalculateAllScheduleFlags,
  saveAwardingTimeConfig,
  savePrescheduleConfig,
  saveScheduleConstraintConfig,
  SCHEDULE_RULE_HIERARCHY,
  scheduleBlocksToAwardingSlots,
  VALIDATED_OVERRIDE_REASON,
  type PrescheduleConfig,
  type PreschedulePin,
} from '../../lib/tournamentEngine';
import { hasMatchProgress, resetTournamentMatchProgress } from '../../lib/resetMatchProgress';
import { persistPlayoffAdvancement } from '../../lib/playoffAdvancement';
import { clearUnneededBestOf5ScheduleMatches } from '../../lib/seriesCleanup';
import { supabase } from '../../lib/supabase';
import { copyTextToClipboard, getRecommendedShareOrigin } from '../../lib/clipboard';
import { tournamentBasePath } from '../../lib/routing';
import { extractUmpireTokenHashes } from '../../lib/umpireLinks';
import type {
  HydratedMatch,
  ScheduleBlock,
  ScheduleItem,
  ScheduleVersion,
  TournamentSettings,
} from '../../types/database';
import { EntryPlayers, resolveMatchSide } from '../MatchupDisplay';
import {
  PlayoffScheduleBanner,
  getPlayoffMilestoneLines,
  getPlayoffStageMeta,
  summarizeDayPlayoffs,
} from '../PlayoffScheduleBanner';
import { FlagValidationModal } from './FlagValidationModal';
import { PrescheduleModal } from './PrescheduleModal';

const PX_PER_MIN = 3.1;
const SNAP_MINUTES = 5;
const MIN_DURATION_MINUTES = 10;

function formatTimeHHMM(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '08:00';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDisplayTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

const STAGE_SORT_ORDER: Record<string, number> = {
  'Round Robin': 0,
  Quarterfinal: 1,
  Semifinal: 2,
  Bronze: 3,
  Gold: 4,
};

function estimateMatchDurationMinutes(match: HydratedMatch): number {
  const baseEventMin = match.event?.estimated_match_minutes ?? 25;
  const evBestOf = match.event?.match_format?.best_of ?? 1;
  const matchBestOf = match.match_format?.best_of ?? evBestOf;
  const expectedGamesFor = (bo: number) => (bo >= 5 ? 3 : bo >= 3 ? 2 : 1);
  let scaledMinutes = baseEventMin;
  if (matchBestOf > evBestOf) {
    scaledMinutes = Math.max(
      baseEventMin,
      Math.round(baseEventMin * (expectedGamesFor(matchBestOf) / expectedGamesFor(evBestOf)))
    );
  } else if (matchBestOf < evBestOf) {
    scaledMinutes = Math.max(
      15,
      Math.round(baseEventMin * (expectedGamesFor(matchBestOf) / expectedGamesFor(evBestOf)))
    );
  } else if (matchBestOf > 1 && baseEventMin <= 35) {
    scaledMinutes = baseEventMin * expectedGamesFor(matchBestOf);
  }
  return Math.max(MIN_DURATION_MINUTES, Math.round(scaledMinutes / SNAP_MINUTES) * SNAP_MINUTES);
}

type ActivePointerDrag =
  | {
      mode: 'move' | 'resize';
      item: ScheduleItem;
      startX: number;
      startY: number;
      grabOffsetY: number;
      initialStartMs: number;
      initialEndMs: number;
      initialEndY: number;
      durationMs: number;
      activated: boolean;
    }
  | {
      mode: 'place';
      match: HydratedMatch;
      startX: number;
      startY: number;
      durationMs: number;
      activated: boolean;
    };

interface DragPreviewState {
  mode: 'move' | 'resize' | 'place';
  itemId: string;
  matchId?: string;
  courtId: string;
  startMs: number;
  endMs: number;
  flags: string[];
  overUnscheduledTray?: boolean;
}

interface CardContextMenuState {
  x: number;
  y: number;
  item: ScheduleItem;
  matchNumber: number;
  courtName: string;
  flags: string[];
}

type ScheduleUndoSnapshot =
  | {
      kind: 'clear';
      tournamentId: string;
      createdAt: number;
      createdVersionId: string;
      previousVersionId: string | null;
      previousPreschedule: PrescheduleConfig;
      previousMatchCourts: Array<{ id: string; court_id: string | null }>;
    }
  | {
      kind: 'reset';
      tournamentId: string;
      createdAt: number;
      previousVersionId: string | null;
      previousPreschedule: PrescheduleConfig;
      scheduleVersions: Array<Record<string, unknown>>;
      scheduleItems: Array<Record<string, unknown>>;
      scheduleBlocks: Array<Record<string, unknown>>;
      matches: Array<{
        id: string;
        status: string;
        court_id: string | null;
        actual_start_at: string | null;
        actual_end_at: string | null;
        court_released_at: string | null;
        winner_entry_id: string | null;
      }>;
      matchParticipants: Array<{ id: string; entry_id: string | null }>;
      matchGames: Array<Record<string, unknown>>;
      matchUmpires: Array<Record<string, unknown>>;
      standings: Array<Record<string, unknown>>;
      eventAwards: Array<Record<string, unknown>>;
      events: Array<{ id: string; status: string }>;
      umpires: Array<{ id: string; status: string }>;
    };

function getScheduleUndoStorageKey(tournamentId: string): string {
  return `arenapro_schedule_undo_${tournamentId}`;
}

function readScheduleUndoSnapshot(tournamentId: string): ScheduleUndoSnapshot | null {
  try {
    const raw = sessionStorage.getItem(getScheduleUndoStorageKey(tournamentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScheduleUndoSnapshot;
    if (!parsed || parsed.tournamentId !== tournamentId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveScheduleUndoSnapshot(tournamentId: string, snap: ScheduleUndoSnapshot | null): void {
  try {
    const key = getScheduleUndoStorageKey(tournamentId);
    if (!snap) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, JSON.stringify(snap));
    }
  } catch {
    // ignore storage quota errors
  }
}

function getScheduleDraftName(sv: ScheduleVersion | null | undefined): string {
  const raw = sv?.generation_settings?.draft_name;
  return typeof raw === 'string' ? raw.trim() : '';
}

function formatScheduleVersionShort(sv: ScheduleVersion): string {
  const name = getScheduleDraftName(sv);
  return name ? `v${sv.version_number} · ${name}` : `v${sv.version_number}`;
}

function buildScheduleSettingsFingerprint(
  settings: TournamentSettings,
  preschedule: PrescheduleConfig
): string {
  return JSON.stringify({
    minRest: settings.min_rest_minutes ?? 10,
    transfer: settings.court_transfer_minutes ?? 5,
    maxWait: settings.max_wait_minutes ?? DEFAULT_MAX_WAIT_MINUTES,
    sim: settings.prevent_simultaneous_matches ?? true,
    consec: settings.prevent_three_consecutive_games ?? true,
    start: settings.day_start_time || '08:00',
    end: settings.day_end_time || '20:00',
    evOrder: preschedule.eventOrder,
    enforceOrder: preschedule.enforceEventOrder,
    mOrder: preschedule.matchOrder,
    pins: preschedule.pinnedMatches.map(
      (p) => `${p.matchId}@${p.courtId}@${p.date}@${p.startTime}@${p.durationMin ?? ''}`
    ),
  });
}

function computeItemsOutputSignature(
  items: Array<Pick<ScheduleItem, 'match_id' | 'court_id' | 'planned_start_at' | 'planned_end_at'>>
): string {
  const normTs = (s: string) => {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? String(ms) : s;
  };
  const raw = items
    .map(
      (it) =>
        `${it.match_id}@${it.court_id}@${normTs(it.planned_start_at)}@${normTs(it.planned_end_at)}`
    )
    .sort()
    .join('|');
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${items.length}-${(hash >>> 0).toString(36)}`;
}

export const CourtScheduleTab: React.FC = () => {
  const { profile, isSuperAdmin } = useAuth();
  const {
    activeTournament,
    settings,
    categories,
    divisions,
    events,
    entries,
    pools,
    matches,
    courts,
    scheduleVersions,
    activeScheduleVersion,
    scheduleItems,
    scheduleBlocks,
    refreshActiveTournament,
    selectScheduleVersion,
    publishLiveScorePatch,
    publishUmpirePatch,
    publishMatchUmpirePatch,
    syncWithBackup,
    notifyTournamentReset,
    logActivity,
  } = useTournament();

  const [catFilter, setCatFilter] = useState<string>('all');
  const [divFilter, setDivFilter] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<ScheduleUndoSnapshot | null>(null);
  const [confirmResetMatchId, setConfirmResetMatchId] = useState<string | null>(null);
  const [endMatchModal, setEndMatchModal] = useState<{
    match: HydratedMatch;
    gameNumber: number;
    scoreA: string;
    scoreB: string;
    winnerSide: 'A' | 'B' | '';
    status: 'Completed' | 'Forfeited';
    servingSide: 'A' | 'B';
    serverNumber: 1 | 2;
  } | null>(null);
  const [pendingAutoSchedule, setPendingAutoSchedule] = useState<{
    overrideSettings?: TournamentSettings;
    overridePreschedule?: PrescheduleConfig;
  } | null>(null);
  const [optimisticItems, setOptimisticItems] = useState<Record<string, ScheduleItem>>({});
  const [optimisticAddedItems, setOptimisticAddedItems] = useState<ScheduleItem[]>([]);
  const [optimisticRemovedIds, setOptimisticRemovedIds] = useState<string[]>([]);
  const [unscheduledTrayOpen, setUnscheduledTrayOpen] = useState(true);
  const [unscheduledSearch, setUnscheduledSearch] = useState('');
  const [placingMatchId, setPlacingMatchId] = useState<string | null>(null);
  const [unscheduledGhost, setUnscheduledGhost] = useState<{
    match: HydratedMatch;
    x: number;
    y: number;
    overGrid: boolean;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const [measuredCardHeights, setMeasuredCardHeights] = useState<Record<string, number>>({});

  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null);
  const [editCourtId, setEditCourtId] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editDurationMin, setEditDurationMin] = useState(25);
  const [editOverrideReason, setEditOverrideReason] = useState('');
  const [editLocked, setEditLocked] = useState(false);

  const [constraintsOpen, setConstraintsOpen] = useState(false);
  const [prescheduleOpen, setPrescheduleOpen] = useState(false);
  const [flagAuditOpen, setFlagAuditOpen] = useState(false);
  const [cardContextMenu, setCardContextMenu] = useState<CardContextMenuState | null>(null);
  const [versionsMenuOpen, setVersionsMenuOpen] = useState(false);
  const [saveDraftModalOpen, setSaveDraftModalOpen] = useState(false);
  const [draftNameInput, setDraftNameInput] = useState('');
  const [draftDuplicateCopy, setDraftDuplicateCopy] = useState(false);
  const [renamingVersionId, setRenamingVersionId] = useState<string | null>(null);
  const [renameVersionInput, setRenameVersionInput] = useState('');
  const [confirmDeleteVersionId, setConfirmDeleteVersionId] = useState<string | null>(null);
  const versionsMenuRef = useRef<HTMLDivElement | null>(null);
  const cardContextMenuRef = useRef<HTMLDivElement | null>(null);
  const [prescheduleNonce, setPrescheduleNonce] = useState(0);
  const [draftPreventSimultaneous, setDraftPreventSimultaneous] = useState(true);
  const [draftPreventThreeConsecutive, setDraftPreventThreeConsecutive] = useState(true);
  const [draftMinRest, setDraftMinRest] = useState(10);
  const [draftTransferMin, setDraftTransferMin] = useState(5);
  const [draftMaxWait, setDraftMaxWait] = useState(DEFAULT_MAX_WAIT_MINUTES);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [printBlockedNotice, setPrintBlockedNotice] = useState(false);
  const [printScope, setPrintScope] = useState<'day' | 'all'>('day');
  const [copiedPlayerLink, setCopiedPlayerLink] = useState(false);

  const [awardModal, setAwardModal] = useState<{
    id?: string;
    label: string;
    date: string;
    time: string;
    durationMin: number;
    courtId: string;
    eventId: string;
  } | null>(null);

  const gridBodyRef = useRef<HTMLDivElement | null>(null);
  const unscheduledTrayRef = useRef<HTMLDivElement | null>(null);
  const courtColumnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const cardContentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const activeDragRef = useRef<ActivePointerDrag | null>(null);
  const dragPreviewRef = useRef<DragPreviewState | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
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

  // Merge optimistic updates, additions, and removals seamlessly over fetched scheduleItems
  const effectiveScheduleItems = useMemo(() => {
    const removedSet = new Set(optimisticRemovedIds);
    const base = scheduleItems
      .filter((it) => !removedSet.has(it.id))
      .map((it) => optimisticItems[it.id] ?? it);
    if (optimisticAddedItems.length === 0) return base;
    const seenIds = new Set(base.map((it) => it.id));
    const seenMatches = new Set(base.map((it) => it.match_id));
    const extras = optimisticAddedItems.filter(
      (it) => !removedSet.has(it.id) && !seenIds.has(it.id) && !seenMatches.has(it.match_id)
    );
    return extras.length > 0 ? [...base, ...extras] : base;
  }, [scheduleItems, optimisticItems, optimisticAddedItems, optimisticRemovedIds]);

  const activePrescheduleConfig = useMemo(
    () =>
      activeTournament
        ? readPrescheduleConfig(activeTournament.id, activeScheduleVersion?.generation_settings)
        : { eventOrder: [], enforceEventOrder: false, matchOrder: [], pinnedMatches: [] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTournament?.id, activeScheduleVersion?.generation_settings, prescheduleNonce]
  );

  const activeCourts = useMemo(
    () => courts.filter((c) => c.is_active).sort((a, b) => a.display_order - b.display_order),
    [courts]
  );

  const matchMap = useMemo(
    () => new Map<string, HydratedMatch>(matches.map((m) => [m.id, m])),
    [matches]
  );

  const matchesWithProgressCount = useMemo(
    () => matches.reduce((acc, m) => acc + (hasMatchProgress(m) ? 1 : 0), 0),
    [matches]
  );

  useEffect(() => {
    setConfirmResetMatchId(null);
  }, [editingItem?.id]);

  useEffect(() => {
    if (!activeTournament?.id) {
      setUndoSnapshot(null);
      return;
    }
    setUndoSnapshot(readScheduleUndoSnapshot(activeTournament.id));
  }, [activeTournament?.id]);

  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);

  const toLocalDateKey = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  };

  const scheduleDates = useMemo(() => {
    const dateSet = new Set<string>();
    if (activeTournament?.start_date) dateSet.add(activeTournament.start_date);
    if (activeTournament?.end_date && activeTournament.end_date !== activeTournament.start_date) {
      dateSet.add(activeTournament.end_date);
    }
    effectiveScheduleItems.forEach((it) => {
      const k = toLocalDateKey(it.planned_start_at);
      if (k) dateSet.add(k);
    });
    activePrescheduleConfig.pinnedMatches.forEach((p) => {
      if (p.date) dateSet.add(p.date);
    });
    scheduleBlocks.forEach((b) => {
      const k = toLocalDateKey(b.starts_at);
      if (k) dateSet.add(k);
    });
    return Array.from(dateSet).sort();
  }, [activeTournament, effectiveScheduleItems, activePrescheduleConfig.pinnedMatches, scheduleBlocks]);

  const activeDate =
    selectedDate && scheduleDates.includes(selectedDate)
      ? selectedDate
      : scheduleDates[0] || activeTournament?.start_date || new Date().toISOString().slice(0, 10);

  // Compute live rule flags across ALL schedule items so stale flags never linger in the UI
  const liveFlagsById = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!activeTournament || !settings) return map;
    for (const item of effectiveScheduleItems) {
      map.set(
        item.id,
        detectScheduleFlags(item, effectiveScheduleItems, matches, activeTournament, settings)
      );
    }
    return map;
  }, [effectiveScheduleItems, matches, activeTournament, settings]);

  const seriesEventIds = useMemo(() => {
    const grouped = new Map<string, HydratedMatch[]>();
    for (const m of matches) {
      const arr = grouped.get(m.event_id) ?? [];
      arr.push(m);
      grouped.set(m.event_id, arr);
    }
    const set = new Set<string>();
    grouped.forEach((evMatches, evId) => {
      if (evaluateBestOf5SeriesMatches(evMatches).isSeries) set.add(evId);
    });
    return set;
  }, [matches]);

  const filteredScheduleItems = useMemo(() => {
    return effectiveScheduleItems.filter((it) => {
      const m = matchMap.get(it.match_id);
      if (!m || m.status === 'Cancelled') return false;
      if (catFilter !== 'all' && m.event?.category_id !== catFilter) return false;
      if (divFilter !== 'all' && m.event?.division_id !== divFilter) return false;
      return true;
    });
  }, [effectiveScheduleItems, matchMap, catFilter, divFilter]);

  const nonCancelledMatches = useMemo(
    () => matches.filter((m) => m.status !== 'Cancelled'),
    [matches]
  );

  const scheduledMatchIds = useMemo(
    () => new Set(effectiveScheduleItems.map((it) => it.match_id)),
    [effectiveScheduleItems]
  );

  const allUnscheduledMatches = useMemo(() => {
    const orderIdx = new Map<string, number>();
    activePrescheduleConfig.eventOrder.forEach((id, i) => orderIdx.set(id, i));
    return nonCancelledMatches
      .filter((m) => !scheduledMatchIds.has(m.id))
      .sort((a, b) => {
        const oa = orderIdx.get(a.event_id) ?? 9999;
        const ob = orderIdx.get(b.event_id) ?? 9999;
        if (oa !== ob) return oa - ob;
        const sa = STAGE_SORT_ORDER[a.stage] ?? 99;
        const sb = STAGE_SORT_ORDER[b.stage] ?? 99;
        if (sa !== sb) return sa - sb;
        if (a.round_number !== b.round_number) return a.round_number - b.round_number;
        return a.match_number - b.match_number;
      });
  }, [nonCancelledMatches, scheduledMatchIds, activePrescheduleConfig.eventOrder]);

  const unscheduledMatches = useMemo(() => {
    const q = unscheduledSearch.trim().toLowerCase();
    return allUnscheduledMatches.filter((m) => {
      if (catFilter !== 'all' && m.event?.category_id !== catFilter) return false;
      if (divFilter !== 'all' && m.event?.division_id !== divFilter) return false;
      if (!q) return true;
      const catName = m.event?.category?.name ?? '';
      const divName = m.event?.division?.name ?? '';
      const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true).names.join(' ');
      const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true).names.join(' ');
      const hay = `#${m.match_number} ${catName} ${divName} ${m.stage} ${m.pool?.name ?? ''} ${sA} ${sB}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allUnscheduledMatches, catFilter, divFilter, unscheduledSearch, poolMap, matchMap]);

  const placingMatch = useMemo(
    () => (placingMatchId ? allUnscheduledMatches.find((m) => m.id === placingMatchId) ?? null : null),
    [placingMatchId, allUnscheduledMatches]
  );

  useEffect(() => {
    if (placingMatchId && !placingMatch) {
      setPlacingMatchId(null);
    }
  }, [placingMatchId, placingMatch]);

  useEffect(() => {
    if (!placingMatchId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlacingMatchId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [placingMatchId]);

  const dayScheduleItems = useMemo(() => {
    return filteredScheduleItems.filter((it) => {
      if (scheduleDates.length <= 1) return true;
      return toLocalDateKey(it.planned_start_at) === activeDate;
    });
  }, [filteredScheduleItems, scheduleDates.length, activeDate]);

  const dayScheduleBlocks = useMemo(() => {
    return scheduleBlocks.filter((b) => {
      if (scheduleDates.length <= 1) return true;
      return toLocalDateKey(b.starts_at) === activeDate;
    });
  }, [scheduleBlocks, scheduleDates.length, activeDate]);

  const dayPlayoffSummaries = useMemo(() => {
    const list: Array<{ id: string; startMs: number; endMs: number; match: HydratedMatch }> = [];
    for (const it of dayScheduleItems) {
      const m = matchMap.get(it.match_id);
      if (!m || m.stage === 'Round Robin') continue;
      list.push({
        id: it.id,
        startMs: new Date(it.planned_start_at).getTime(),
        endMs: new Date(it.planned_end_at).getTime(),
        match: m,
      });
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
      const key = toLocalDateKey(it.planned_start_at);
      if (!key) continue;
      const prev = map.get(key) ?? { hasSf: false, hasFinal: false };
      if (m.stage === 'Semifinal') prev.hasSf = true;
      if (m.stage === 'Bronze' || m.stage === 'Gold') prev.hasFinal = true;
      map.set(key, prev);
    }
    return map;
  }, [filteredScheduleItems, matchMap]);

  // Continuous time bounds for the active date (auto-expands if any match extends outside)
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

    for (const it of dayScheduleItems) {
      const s = new Date(it.planned_start_at).getTime();
      const e = new Date(it.planned_end_at).getTime();
      if (Number.isFinite(s) && s < minMs) {
        minMs = Math.floor(s / (30 * 60_000)) * (30 * 60_000);
      }
      if (Number.isFinite(e) && e > maxMs) {
        maxMs = Math.ceil(e / (30 * 60_000)) * (30 * 60_000);
      }
    }

    for (const b of dayScheduleBlocks) {
      const s = new Date(b.starts_at).getTime();
      const e = new Date(b.ends_at).getTime();
      if (Number.isFinite(s) && s < minMs) {
        minMs = Math.floor(s / (30 * 60_000)) * (30 * 60_000);
      }
      if (Number.isFinite(e) && e > maxMs) {
        maxMs = Math.ceil(e / (30 * 60_000)) * (30 * 60_000);
      }
    }

    const ticks: number[] = [];
    for (let ts = minMs; ts <= maxMs; ts += 30 * 60_000) {
      ticks.push(ts);
    }

    return { gridStartMs: minMs, gridEndMs: maxMs, timeTicks: ticks };
  }, [settings, activeDate, dayScheduleItems, dayScheduleBlocks]);

  const totalGridMinutes = Math.max(60, Math.round((gridEndMs - gridStartMs) / 60_000));

  // Piecewise 5-min time-axis bucket layout: extends cards whose details need extra height
  // and expands the shared calendar timeline so adjacent slots never overlap.
  const { bucketHeights, bucketY, totalGridHeight, numBuckets } = useMemo(() => {
    const stepMs = SNAP_MINUTES * 60_000;
    const count = Math.max(1, Math.round((gridEndMs - gridStartMs) / stepMs));
    const heights = new Array<number>(count).fill(SNAP_MINUTES * PX_PER_MIN);

    for (const it of dayScheduleItems) {
      const m = matchMap.get(it.match_id);
      if (!m) continue;
      const startMs = new Date(it.planned_start_at).getTime();
      const endMs = new Date(it.planned_end_at).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

      let requiredPx = measuredCardHeights[it.id];
      if (!requiredPx) {
        const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
        const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
        const hasFlags = (liveFlagsById.get(it.id) ?? []).length > 0;
        const linesA = Math.max(1, Math.ceil(sA.names.join(' & ').length / 20));
        const linesB = Math.max(1, Math.ceil(sB.names.join(' & ').length / 20));
        const isPlayoff = m.stage !== 'Round Robin';
        requiredPx = 46 + (linesA + linesB) * 14 + (hasFlags ? 22 : 0) + (isPlayoff ? 18 : 0);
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
      const targetBlockPx = 36;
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
    liveFlagsById,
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

  const yToTime = useCallback(
    (y: number): number => {
      const stepMs = SNAP_MINUTES * 60_000;
      const cy = Math.max(0, Math.min(totalGridHeight, y));
      let idx = 0;
      while (idx < numBuckets - 1 && bucketY[idx + 1] < cy) {
        idx++;
      }
      const h = bucketHeights[idx] || 1;
      const frac = Math.max(0, Math.min(1, (cy - bucketY[idx]) / h));
      return gridStartMs + (idx + frac) * stepMs;
    },
    [gridStartMs, totalGridHeight, numBuckets, bucketY, bucketHeights]
  );

  // Measure actual rendered card content height so wrapped details/full names never clip
  const measureCardContents = useCallback(() => {
    if (dragPreviewRef.current) return;
    setMeasuredCardHeights((prev) => {
      const next: Record<string, number> = {};
      let changed = false;
      const currentIds = new Set<string>();
      for (const it of dayScheduleItems) {
        currentIds.add(it.id);
        const el = cardContentRefs.current[it.id];
        if (el) {
          const needed = Math.max(44, Math.ceil(el.offsetHeight) + 10);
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
  }, [measureCardContents, activeCourts.length, catFilter, divFilter, activeDate]);

  useEffect(() => {
    window.addEventListener('resize', measureCardContents);
    return () => window.removeEventListener('resize', measureCardContents);
  }, [measureCardContents]);

  // Overlap lane layout per court so conflicting cards render cleanly side-by-side
  const laneLayoutById = useMemo(() => {
    const combined = new Map<string, { lane: number; laneCount: number }>();
    for (const court of activeCourts) {
      const courtEvents = dayScheduleItems
        .filter((it) => {
          const preview = dragPreview?.itemId === it.id ? dragPreview : null;
          const cId = preview ? preview.courtId : it.court_id;
          return cId === court.id;
        })
        .map((it) => {
          const preview = dragPreview?.itemId === it.id ? dragPreview : null;
          return {
            id: it.id,
            startMs: preview ? preview.startMs : new Date(it.planned_start_at).getTime(),
            endMs: preview ? preview.endMs : new Date(it.planned_end_at).getTime(),
          };
        });
      const lanes = computeOverlapLanes(courtEvents);
      lanes.forEach((val, key) => combined.set(key, val));
    }
    return combined;
  }, [activeCourts, dayScheduleItems, dragPreview]);

  const openScheduleEdit = useCallback((item: ScheduleItem) => {
    const startMs = new Date(item.planned_start_at).getTime();
    const endMs = new Date(item.planned_end_at).getTime();
    const durMin = Math.max(MIN_DURATION_MINUTES, Math.round((endMs - startMs) / 60_000));
    setEditingItem(item);
    setEditCourtId(item.court_id);
    setEditStartTime(formatTimeHHMM(startMs));
    setEditEndTime(formatTimeHHMM(endMs));
    setEditDurationMin(durMin);
    setEditOverrideReason(item.override_reason ?? '');
    setEditLocked(item.is_locked);
  }, []);

  /**
   * Commits a schedule item change (move, resize, or modal edit), recalculates rule_flags
   * across ALL items in the schedule version so resolved conflicts clear everywhere,
   * updates UI optimistically, and persists all changed rows to Supabase.
   */
  const persistPinUpdate = useCallback(
    async (
      matchId: string,
      pin: PreschedulePin | null,
      options?: { versionId?: string; baseGenerationSettings?: Record<string, unknown> }
    ): Promise<PrescheduleConfig | null> => {
      if (!activeTournament) return null;
      const current = readPrescheduleConfig(
        activeTournament.id,
        options?.baseGenerationSettings ?? activeScheduleVersion?.generation_settings
      );
      const filteredPins = current.pinnedMatches.filter((p) => p.matchId !== matchId);
      const nextPins = pin ? [...filteredPins, pin] : filteredPins;
      const nextConfig: PrescheduleConfig = {
        ...current,
        pinnedMatches: nextPins,
      };
      savePrescheduleConfig(activeTournament.id, nextConfig);
      setPrescheduleNonce((n) => n + 1);

      const targetVersionId = options?.versionId ?? activeScheduleVersion?.id;
      if (targetVersionId) {
        const baseGs =
          options?.baseGenerationSettings ?? activeScheduleVersion?.generation_settings ?? {};
        await supabase
          .from('schedule_versions')
          .update({
            generation_settings: {
              ...baseGs,
              preschedule_event_order: nextConfig.eventOrder,
              preschedule_enforce_event_order: nextConfig.enforceEventOrder,
              preschedule_match_order: nextConfig.matchOrder,
              preschedule_pins: nextPins,
            },
          })
          .eq('id', targetVersionId);
      }
      return nextConfig;
    },
    [activeTournament, activeScheduleVersion]
  );

  const ensureDraftVersionForManualPlace = useCallback(async (): Promise<{
    id: string;
    generationSettings: Record<string, unknown>;
    isNew: boolean;
  } | null> => {
    if (activeScheduleVersion) {
      return {
        id: activeScheduleVersion.id,
        generationSettings: activeScheduleVersion.generation_settings ?? {},
        isNew: false,
      };
    }
    if (!activeTournament) return null;
    const prescheduleCfg = readPrescheduleConfig(activeTournament.id, null);
    const awardCfg = readAwardingTimeConfig(
      activeTournament.id,
      activeTournament.end_date || activeTournament.start_date,
      null,
      settings?.awarding_minutes
    );
    const baseGs: Record<string, unknown> = {
      prevent_simultaneous_matches: settings?.prevent_simultaneous_matches ?? true,
      prevent_three_consecutive_games: settings?.prevent_three_consecutive_games ?? true,
      max_wait_minutes: settings?.max_wait_minutes ?? DEFAULT_MAX_WAIT_MINUTES,
      min_rest_minutes: settings?.min_rest_minutes ?? 10,
      court_transfer_minutes: settings?.court_transfer_minutes ?? 5,
      awarding_use_specific_time: awardCfg.useSpecificTime,
      awarding_date: awardCfg.awardingDate,
      awarding_time: awardCfg.awardingTime,
      awarding_slots: awardCfg.slots,
      preschedule_event_order: prescheduleCfg.eventOrder,
      preschedule_enforce_event_order: prescheduleCfg.enforceEventOrder,
      preschedule_match_order: prescheduleCfg.matchOrder,
      preschedule_pins: prescheduleCfg.pinnedMatches,
      draft_name: 'Manual Draft',
    };

    const { data: latestSv } = await supabase
      .from('schedule_versions')
      .select('version_number')
      .eq('tournament_id', activeTournament.id)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    const localMax = scheduleVersions.reduce(
      (max, sv) => Math.max(max, sv.version_number ?? 0),
      0
    );
    let candidateVer = Math.max(localMax, latestSv?.version_number ?? 0) + 1;

    const existingHandlerTokenHash = scheduleVersions
      .map((sv) => sv.generation_settings?.handler_token_hash)
      .find((h): h is string => typeof h === 'string' && h.length > 0);
    const existingUmpireTokenHashes = extractUmpireTokenHashes(scheduleVersions);
    const mergedGs: Record<string, unknown> = {
      ...(existingHandlerTokenHash ? { handler_token_hash: existingHandlerTokenHash } : {}),
      ...(Object.keys(existingUmpireTokenHashes).length > 0
        ? { umpire_token_hashes: existingUmpireTokenHashes }
        : {}),
      ...baseGs,
    };

    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: svRow, error: svErr } = await supabase
        .from('schedule_versions')
        .insert({
          tournament_id: activeTournament.id,
          version_number: candidateVer,
          status: 'Draft',
          generation_settings: mergedGs,
        })
        .select('id, version_number')
        .single();

      if (!svErr && svRow) {
        return { id: svRow.id, generationSettings: mergedGs, isNew: true };
      }

      const isDuplicate =
        svErr?.code === '23505' ||
        svErr?.message?.includes('duplicate key') ||
        svErr?.message?.includes('version_number');
      if (!isDuplicate) {
        setNotice(`Unable to create draft schedule: ${svErr?.message ?? 'Unknown error'}`);
        return null;
      }
      candidateVer++;
    }
    setNotice('Could not allocate a unique schedule version number.');
    return null;
  }, [activeScheduleVersion, activeTournament, settings, scheduleVersions]);

  const commitScheduleItemChange = useCallback(
    async (
      targetItemId: string,
      updates: Partial<
        Pick<
          ScheduleItem,
          | 'court_id'
          | 'planned_start_at'
          | 'planned_end_at'
          | 'estimated_start_at'
          | 'estimated_end_at'
          | 'is_locked'
          | 'override_reason'
          | 'overridden_by'
        >
      >
    ) => {
      if (!activeTournament || !settings) return;
      const existing = effectiveScheduleItems.find((i) => i.id === targetItemId);
      if (!existing) return;

      const updatedTarget: ScheduleItem = {
        ...existing,
        ...updates,
      };

      const nextAllItems = effectiveScheduleItems.map((it) =>
        it.id === targetItemId ? updatedTarget : it
      );

      const recalculated = recalculateAllScheduleFlags(
        nextAllItems,
        matches,
        activeTournament,
        settings
      );

      const optimisticPatch: Record<string, ScheduleItem> = {};
      for (const entry of recalculated) {
        if (entry.item.id === targetItemId || entry.changed) {
          optimisticPatch[entry.item.id] = {
            ...entry.item,
            rule_flags: entry.nextFlags,
          };
        }
      }
      setOptimisticItems((prev) => ({ ...prev, ...optimisticPatch }));

      const targetFlags =
        recalculated.find((r) => r.item.id === targetItemId)?.nextFlags ?? [];

      const dbUpdates: PromiseLike<unknown>[] = [
        supabase
          .from('schedule_items')
          .update({
            ...updates,
            rule_flags: targetFlags,
          })
          .eq('id', targetItemId),
      ];

      for (const entry of recalculated) {
        if (entry.item.id !== targetItemId && entry.changed) {
          dbUpdates.push(
            supabase
              .from('schedule_items')
              .update({ rule_flags: entry.nextFlags })
              .eq('id', entry.item.id)
          );
        }
      }

      if (updates.court_id) {
        dbUpdates.push(
          supabase
            .from('matches')
            .update({ court_id: updates.court_id })
            .eq('id', existing.match_id)
        );
      }

      await Promise.all(dbUpdates);

      // Keep Preschedule pins synced when a locked slot is moved/resized, locked, or unlocked
      if (updates.is_locked === false) {
        await persistPinUpdate(updatedTarget.match_id, null);
      } else if (updatedTarget.is_locked) {
        const startMs = new Date(updatedTarget.planned_start_at).getTime();
        const endMs = new Date(updatedTarget.planned_end_at).getTime();
        const durMin = Math.max(MIN_DURATION_MINUTES, Math.round((endMs - startMs) / 60_000));
        await persistPinUpdate(updatedTarget.match_id, {
          matchId: updatedTarget.match_id,
          courtId: updatedTarget.court_id,
          date: toLocalDateKey(updatedTarget.planned_start_at),
          startTime: formatTimeHHMM(startMs),
          durationMin: durMin,
        });
      }

      if (targetFlags.length > 0) {
        setNotice(`Updated slot with rule warnings: ${targetFlags.join(', ')}`);
      } else {
        setNotice(null);
      }

      await refreshActiveTournament();
      setOptimisticItems((prev) => {
        const next = { ...prev };
        for (const id of Object.keys(optimisticPatch)) {
          delete next[id];
        }
        return next;
      });
    },
    [
      activeTournament,
      settings,
      effectiveScheduleItems,
      matches,
      refreshActiveTournament,
      persistPinUpdate,
    ]
  );

  const handlePlaceUnscheduledMatch = useCallback(
    async (match: HydratedMatch, courtId: string, startMs: number, endMs: number) => {
      if (!activeTournament || !settings) return;
      if (effectiveScheduleItems.some((it) => it.match_id === match.id)) return;

      const startIso = new Date(startMs).toISOString();
      const endIso = new Date(endMs).toISOString();
      const durMin = Math.max(MIN_DURATION_MINUTES, Math.round((endMs - startMs) / 60_000));
      const tempId = `temp-manual-${match.id}-${Date.now()}`;

      const tempItem: ScheduleItem = {
        id: tempId,
        schedule_version_id: activeScheduleVersion?.id ?? 'pending',
        match_id: match.id,
        court_id: courtId,
        planned_start_at: startIso,
        planned_end_at: endIso,
        estimated_start_at: startIso,
        estimated_end_at: endIso,
        is_locked: true,
        rule_flags: [],
        override_reason: 'Manual placement',
        overridden_by: profile?.id ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const previewFlags = detectScheduleFlags(
        tempItem,
        effectiveScheduleItems,
        matches,
        activeTournament,
        settings
      );
      tempItem.rule_flags = previewFlags;

      setOptimisticAddedItems((prev) => [...prev, tempItem]);
      setPlacingMatchId(null);

      const versionInfo = await ensureDraftVersionForManualPlace();
      if (!versionInfo) {
        setOptimisticAddedItems((prev) => prev.filter((it) => it.id !== tempId));
        return;
      }

      const baseRow = {
        tournament_id: activeTournament.id,
        schedule_version_id: versionInfo.id,
        match_id: match.id,
        court_id: courtId,
        planned_start_at: startIso,
        planned_end_at: endIso,
        estimated_start_at: startIso,
        estimated_end_at: endIso,
        is_locked: true,
        rule_flags: previewFlags,
        override_reason: profile?.id ? 'Manual placement' : null,
        overridden_by: profile?.id ?? null,
      };

      let insertRes = await supabase.from('schedule_items').insert(baseRow).select('*').single();
      if (insertRes.error?.message?.includes('schedule_items_check2')) {
        const noOverrideRow = { ...baseRow, override_reason: null, overridden_by: null };
        insertRes = await supabase.from('schedule_items').insert(noOverrideRow).select('*').single();
        if (insertRes.error?.message?.includes('schedule_items_check2')) {
          const cleanFlagRow = { ...noOverrideRow, rule_flags: [] as string[] };
          insertRes = await supabase
            .from('schedule_items')
            .insert(cleanFlagRow)
            .select('*')
            .single();
        }
      }

      if (insertRes.error || !insertRes.data) {
        setOptimisticAddedItems((prev) => prev.filter((it) => it.id !== tempId));
        setNotice(`Failed to place match #${match.match_number}: ${insertRes.error?.message ?? 'Unknown error'}`);
        return;
      }

      const insertedItem = insertRes.data as ScheduleItem;
      const nextAllItems = [...effectiveScheduleItems, insertedItem];
      const recalculated = recalculateAllScheduleFlags(
        nextAllItems,
        matches,
        activeTournament,
        settings
      );

      const hasPublishedVersion = scheduleVersions.some((sv) => sv.status === 'Published');
      const followUps: PromiseLike<unknown>[] = [];
      for (const entry of recalculated) {
        if (entry.item.id !== insertedItem.id && entry.changed && !entry.item.id.startsWith('temp-')) {
          followUps.push(
            supabase
              .from('schedule_items')
              .update({ rule_flags: entry.nextFlags })
              .eq('id', entry.item.id)
          );
        }
      }
      if (!hasPublishedVersion) {
        followUps.push(supabase.from('matches').update({ court_id: courtId }).eq('id', match.id));
      }
      await Promise.all(followUps);

      await persistPinUpdate(
        match.id,
        {
          matchId: match.id,
          courtId,
          date: toLocalDateKey(startIso),
          startTime: formatTimeHHMM(startMs),
          durationMin: durMin,
        },
        { versionId: versionInfo.id, baseGenerationSettings: versionInfo.generationSettings }
      );

      const courtName = courts.find((c) => c.id === courtId)?.name ?? 'court';
      setNotice(
        previewFlags.length > 0
          ? `Placed Match #${match.match_number} on ${courtName} (${formatDisplayTime(startMs)}–${formatDisplayTime(endMs)}) with warning: ${previewFlags.join(', ')}. Pinned for Auto-Schedule.`
          : `Placed Match #${match.match_number} on ${courtName} (${formatDisplayTime(startMs)}–${formatDisplayTime(endMs)}). Locked & pinned — Auto-Schedule will build around it.`
      );

      if (versionInfo.isNew) {
        await selectScheduleVersion(versionInfo.id);
      } else {
        await refreshActiveTournament();
      }
      setOptimisticAddedItems((prev) => prev.filter((it) => it.id !== tempId));
    },
    [
      activeTournament,
      settings,
      effectiveScheduleItems,
      activeScheduleVersion,
      profile?.id,
      matches,
      scheduleVersions,
      courts,
      ensureDraftVersionForManualPlace,
      persistPinUpdate,
      selectScheduleVersion,
      refreshActiveTournament,
    ]
  );

  const handleUnscheduleItem = useCallback(
    async (item: ScheduleItem) => {
      if (!activeTournament || !settings) return;
      const m = matchMap.get(item.match_id);
      setCardContextMenu(null);
      setEditingItem(null);
      setOptimisticRemovedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      setOptimisticAddedItems((prev) => prev.filter((it) => it.id !== item.id));

      const remaining = effectiveScheduleItems.filter((it) => it.id !== item.id);
      const recalculated = recalculateAllScheduleFlags(
        remaining,
        matches,
        activeTournament,
        settings
      );

      const hasPublishedVersion = scheduleVersions.some((sv) => sv.status === 'Published');
      const ops: PromiseLike<unknown>[] = [
        supabase.from('schedule_items').delete().eq('id', item.id),
      ];
      for (const entry of recalculated) {
        if (entry.changed && !entry.item.id.startsWith('temp-')) {
          ops.push(
            supabase
              .from('schedule_items')
              .update({ rule_flags: entry.nextFlags })
              .eq('id', entry.item.id)
          );
        }
      }
      if (!hasPublishedVersion) {
        ops.push(supabase.from('matches').update({ court_id: null }).eq('id', item.match_id));
      }
      await Promise.all(ops);
      await persistPinUpdate(item.match_id, null);

      setNotice(
        `Returned Match #${m?.match_number ?? ''} to Unscheduled and removed its pin.`
      );
      await refreshActiveTournament();
      setOptimisticRemovedIds((prev) => prev.filter((id) => id !== item.id));
    },
    [
      activeTournament,
      settings,
      matchMap,
      effectiveScheduleItems,
      matches,
      scheduleVersions,
      persistPinUpdate,
      refreshActiveTournament,
    ]
  );

  // Global pointer move/up handlers for smooth drag-and-drop, unscheduled placement & bottom-edge duration resizing
  useEffect(() => {
    const resolveTargetCourt = (clientX: number, fallbackCourtId: string): string => {
      let targetCourtId = fallbackCourtId;
      let bestDist = Infinity;
      for (const court of activeCourts) {
        const el = courtColumnRefs.current[court.id];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientX >= rect.left && clientX <= rect.right) {
          return court.id;
        }
        const centerDist = Math.abs(clientX - (rect.left + rect.width / 2));
        if (centerDist < bestDist) {
          bestDist = centerDist;
          targetCourtId = court.id;
        }
      }
      return targetCourtId;
    };

    const isInsideGrid = (clientX: number, clientY: number): boolean => {
      const rect = gridBodyRef.current?.getBoundingClientRect();
      if (!rect) return false;
      return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top - 36 &&
        clientY <= rect.bottom
      );
    };

    const isInsideTray = (clientX: number, clientY: number): boolean => {
      const rect = unscheduledTrayRef.current?.getBoundingClientRect();
      if (!rect) return false;
      return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      );
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag || !activeTournament || !settings) return;

      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.activated) {
        if (Math.hypot(dx, dy) < 5) return;
        drag.activated = true;
      }

      if (drag.mode === 'place') {
        const overGrid = isInsideGrid(e.clientX, e.clientY);
        setUnscheduledGhost({
          match: drag.match,
          x: e.clientX,
          y: e.clientY,
          overGrid,
        });

        if (!overGrid || activeCourts.length === 0) {
          dragPreviewRef.current = null;
          setDragPreview(null);
          return;
        }

        const targetCourtId = resolveTargetCourt(e.clientX, activeCourts[0].id);
        const gridRect = gridBodyRef.current?.getBoundingClientRect();
        let nextStartMs = gridStartMs;
        if (gridRect) {
          const relY = e.clientY - gridRect.top - 16;
          const rawStartMs = yToTime(relY);
          const rawMin = (rawStartMs - gridStartMs) / 60_000;
          const snappedMin = Math.round(rawMin / SNAP_MINUTES) * SNAP_MINUTES;
          const durMin = Math.round(drag.durationMs / 60_000);
          const clampedMin = Math.max(0, Math.min(Math.max(0, totalGridMinutes - durMin), snappedMin));
          nextStartMs = gridStartMs + clampedMin * 60_000;
        }
        const nextEndMs = nextStartMs + drag.durationMs;

        const candidate: ScheduleItem = {
          id: `preview-${drag.match.id}`,
          schedule_version_id: activeScheduleVersion?.id ?? 'preview',
          match_id: drag.match.id,
          court_id: targetCourtId,
          planned_start_at: new Date(nextStartMs).toISOString(),
          planned_end_at: new Date(nextEndMs).toISOString(),
          estimated_start_at: new Date(nextStartMs).toISOString(),
          estimated_end_at: new Date(nextEndMs).toISOString(),
          is_locked: true,
          rule_flags: [],
          override_reason: null,
          overridden_by: null,
          created_at: '',
          updated_at: '',
        };
        const flags = detectScheduleFlags(
          candidate,
          effectiveScheduleItems,
          matches,
          activeTournament,
          settings
        );

        const nextPreview: DragPreviewState = {
          mode: 'place',
          itemId: candidate.id,
          matchId: drag.match.id,
          courtId: targetCourtId,
          startMs: nextStartMs,
          endMs: nextEndMs,
          flags,
        };
        dragPreviewRef.current = nextPreview;
        setDragPreview(nextPreview);
        return;
      }

      let nextPreview: DragPreviewState | null = null;

      if (drag.mode === 'move') {
        const overTray = isInsideTray(e.clientX, e.clientY);
        const targetCourtId = resolveTargetCourt(e.clientX, drag.item.court_id);

        const gridRect = gridBodyRef.current?.getBoundingClientRect();
        let nextStartMs = drag.initialStartMs;
        if (gridRect) {
          const relY = e.clientY - gridRect.top - drag.grabOffsetY;
          const rawStartMs = yToTime(relY);
          const rawMin = (rawStartMs - gridStartMs) / 60_000;
          const snappedMin = Math.round(rawMin / SNAP_MINUTES) * SNAP_MINUTES;
          const durMin = Math.round(drag.durationMs / 60_000);
          const clampedMin = Math.max(0, Math.min(totalGridMinutes - durMin, snappedMin));
          nextStartMs = gridStartMs + clampedMin * 60_000;
        }
        const nextEndMs = nextStartMs + drag.durationMs;

        const candidate: ScheduleItem = {
          ...drag.item,
          court_id: targetCourtId,
          planned_start_at: new Date(nextStartMs).toISOString(),
          planned_end_at: new Date(nextEndMs).toISOString(),
        };
        const flags = overTray
          ? []
          : detectScheduleFlags(
              candidate,
              effectiveScheduleItems,
              matches,
              activeTournament,
              settings
            );

        nextPreview = {
          mode: 'move',
          itemId: drag.item.id,
          matchId: drag.item.match_id,
          courtId: targetCourtId,
          startMs: nextStartMs,
          endMs: nextEndMs,
          flags,
          overUnscheduledTray: overTray,
        };
      } else {
        // Resize bottom edge to extend or shorten duration in 5-min increments
        const targetEndY = drag.initialEndY + dy;
        const rawEndMs = yToTime(targetEndY);
        const rawDurMin = (rawEndMs - drag.initialStartMs) / 60_000;
        const snappedDurMin = Math.max(
          MIN_DURATION_MINUTES,
          Math.round(rawDurMin / SNAP_MINUTES) * SNAP_MINUTES
        );
        const nextEndMs = Math.min(gridEndMs, drag.initialStartMs + snappedDurMin * 60_000);

        const candidate: ScheduleItem = {
          ...drag.item,
          planned_end_at: new Date(nextEndMs).toISOString(),
        };
        const flags = detectScheduleFlags(
          candidate,
          effectiveScheduleItems,
          matches,
          activeTournament,
          settings
        );

        nextPreview = {
          mode: 'resize',
          itemId: drag.item.id,
          courtId: drag.item.court_id,
          startMs: drag.initialStartMs,
          endMs: nextEndMs,
          flags,
        };
      }

      dragPreviewRef.current = nextPreview;
      setDragPreview(nextPreview);
    };

    const handlePointerUp = async () => {
      const drag = activeDragRef.current;
      if (!drag) return;
      const preview = dragPreviewRef.current;
      activeDragRef.current = null;
      dragPreviewRef.current = null;
      setDragPreview(null);
      setUnscheduledGhost(null);

      if (drag.mode === 'place') {
        if (!drag.activated) {
          setPlacingMatchId((prev) => (prev === drag.match.id ? null : drag.match.id));
          return;
        }
        if (preview && preview.mode === 'place') {
          await handlePlaceUnscheduledMatch(
            drag.match,
            preview.courtId,
            preview.startMs,
            preview.endMs
          );
        }
        return;
      }

      if (!drag.activated) {
        if (drag.mode === 'move') {
          openScheduleEdit(drag.item);
        }
        return;
      }

      if (!preview) return;
      if (drag.mode === 'move' && preview.overUnscheduledTray) {
        await handleUnscheduleItem(drag.item);
        return;
      }

      const changed =
        preview.courtId !== drag.item.court_id ||
        preview.startMs !== drag.initialStartMs ||
        preview.endMs !== drag.initialEndMs;

      if (!changed) return;

      const startIso = new Date(preview.startMs).toISOString();
      const endIso = new Date(preview.endMs).toISOString();

      await commitScheduleItemChange(drag.item.id, {
        court_id: preview.courtId,
        planned_start_at: startIso,
        planned_end_at: endIso,
        estimated_start_at: startIso,
        estimated_end_at: endIso,
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    activeCourts,
    activeTournament,
    activeScheduleVersion?.id,
    settings,
    gridStartMs,
    gridEndMs,
    totalGridMinutes,
    yToTime,
    effectiveScheduleItems,
    matches,
    commitScheduleItemChange,
    handlePlaceUnscheduledMatch,
    handleUnscheduleItem,
    openScheduleEdit,
  ]);

  useEffect(() => {
    if (!cardContextMenu && !versionsMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (cardContextMenu && cardContextMenuRef.current && target && !cardContextMenuRef.current.contains(target)) {
        setCardContextMenu(null);
      }
      if (versionsMenuOpen && versionsMenuRef.current && target && !versionsMenuRef.current.contains(target)) {
        setVersionsMenuOpen(false);
        setRenamingVersionId(null);
        setConfirmDeleteVersionId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCardContextMenu(null);
        setVersionsMenuOpen(false);
        setRenamingVersionId(null);
        setConfirmDeleteVersionId(null);
      }
    };
    const handleDismissContext = () => {
      if (cardContextMenu) setCardContextMenu(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleDismissContext, true);
    window.addEventListener('resize', handleDismissContext);
    window.addEventListener('blur', handleDismissContext);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleDismissContext, true);
      window.removeEventListener('resize', handleDismissContext);
      window.removeEventListener('blur', handleDismissContext);
    };
  }, [cardContextMenu, versionsMenuOpen]);

  if (!activeTournament) return null;

  const startPointerMove = (e: React.PointerEvent<HTMLDivElement>, item: ScheduleItem) => {
    lastPointerTypeRef.current = e.pointerType || 'mouse';
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if ((e.target as HTMLElement).closest('[data-resize-handle="true"]')) return;
    e.preventDefault();

    const startMs = new Date(item.planned_start_at).getTime();
    const endMs = new Date(item.planned_end_at).getTime();
    const cardRect = e.currentTarget.getBoundingClientRect();

    activeDragRef.current = {
      mode: 'move',
      item,
      startX: e.clientX,
      startY: e.clientY,
      grabOffsetY: e.clientY - cardRect.top,
      initialStartMs: startMs,
      initialEndMs: endMs,
      initialEndY: timeToY(endMs),
      durationMs: Math.max(MIN_DURATION_MINUTES * 60_000, endMs - startMs),
      activated: false,
    };
  };

  const startPointerResize = (e: React.PointerEvent<HTMLDivElement>, item: ScheduleItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const startMs = new Date(item.planned_start_at).getTime();
    const endMs = new Date(item.planned_end_at).getTime();

    activeDragRef.current = {
      mode: 'resize',
      item,
      startX: e.clientX,
      startY: e.clientY,
      grabOffsetY: 0,
      initialStartMs: startMs,
      initialEndMs: endMs,
      initialEndY: timeToY(endMs),
      durationMs: Math.max(MIN_DURATION_MINUTES * 60_000, endMs - startMs),
      activated: true,
    };
  };

  const startPointerPlace = (e: React.PointerEvent<HTMLDivElement>, match: HydratedMatch) => {
    lastPointerTypeRef.current = e.pointerType || 'mouse';
    if (e.button !== 0 || e.pointerType === 'touch') return;
    e.preventDefault();
    const durMin = estimateMatchDurationMinutes(match);
    activeDragRef.current = {
      mode: 'place',
      match,
      startX: e.clientX,
      startY: e.clientY,
      durationMs: durMin * 60_000,
      activated: false,
    };
  };

  const handleCourtSlotClick = (e: React.MouseEvent<HTMLDivElement>, courtId: string) => {
    if (!placingMatch) return;
    const gridRect = gridBodyRef.current?.getBoundingClientRect();
    if (!gridRect) return;
    const relY = e.clientY - gridRect.top;
    const rawStartMs = yToTime(relY);
    const durMin = estimateMatchDurationMinutes(placingMatch);
    const rawMin = (rawStartMs - gridStartMs) / 60_000;
    const snappedMin = Math.round(rawMin / SNAP_MINUTES) * SNAP_MINUTES;
    const clampedMin = Math.max(0, Math.min(Math.max(0, totalGridMinutes - durMin), snappedMin));
    const startMs = gridStartMs + clampedMin * 60_000;
    const endMs = startMs + durMin * 60_000;
    void handlePlaceUnscheduledMatch(placingMatch, courtId, startMs, endMs);
  };

  const createDraftScheduleVersion = async (
    generationSettings: Record<string, unknown>
  ): Promise<{ row: { id: string; version_number: number } | null; error: string | null }> => {
    const { data: latestSv } = await supabase
      .from('schedule_versions')
      .select('version_number')
      .eq('tournament_id', activeTournament.id)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    const localMax = scheduleVersions.reduce(
      (max, sv) => Math.max(max, sv.version_number ?? 0),
      0
    );
    let candidateVer = Math.max(localMax, latestSv?.version_number ?? 0) + 1;

    const existingHandlerTokenHash = scheduleVersions
      .map((sv) => sv.generation_settings?.handler_token_hash)
      .find((h): h is string => typeof h === 'string' && h.length > 0);
    const existingUmpireTokenHashes = extractUmpireTokenHashes(scheduleVersions);
    const mergedGenerationSettings: Record<string, unknown> = {
      ...(existingHandlerTokenHash && !generationSettings.handler_token_hash
        ? { handler_token_hash: existingHandlerTokenHash }
        : {}),
      ...(Object.keys(existingUmpireTokenHashes).length > 0 && !generationSettings.umpire_token_hashes
        ? { umpire_token_hashes: existingUmpireTokenHashes }
        : {}),
      ...generationSettings,
    };

    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: svRow, error: svErr } = await supabase
        .from('schedule_versions')
        .insert({
          tournament_id: activeTournament.id,
          version_number: candidateVer,
          status: 'Draft',
          generation_settings: mergedGenerationSettings,
        })
        .select('id, version_number')
        .single();

      if (!svErr && svRow) {
        return { row: svRow, error: null };
      }

      const isDuplicate =
        svErr?.code === '23505' ||
        svErr?.message?.includes('duplicate key') ||
        svErr?.message?.includes('version_number');
      if (!isDuplicate) {
        return { row: null, error: svErr?.message ?? 'Unknown error' };
      }
      candidateVer++;
    }

    return { row: null, error: 'Could not allocate a unique schedule version number.' };
  };

  const openConstraintsModal = () => {
    setDraftPreventSimultaneous(settings?.prevent_simultaneous_matches ?? true);
    setDraftPreventThreeConsecutive(settings?.prevent_three_consecutive_games ?? true);
    setDraftMinRest(settings?.min_rest_minutes ?? 10);
    setDraftTransferMin(settings?.court_transfer_minutes ?? 5);
    setDraftMaxWait(settings?.max_wait_minutes ?? DEFAULT_MAX_WAIT_MINUTES);
    setConstraintsOpen(true);
  };

  const handleSaveConstraints = async (andAutoSchedule: boolean) => {
    if (!activeTournament) return;
    setBusy(true);
    const safeMinRest = Math.max(0, Math.round(Number.isFinite(draftMinRest) ? draftMinRest : 10));
    const safeTransfer = Math.max(
      0,
      Math.round(Number.isFinite(draftTransferMin) ? draftTransferMin : 5)
    );
    const safeMaxWait = Math.max(
      0,
      Math.round(Number.isFinite(draftMaxWait) ? draftMaxWait : DEFAULT_MAX_WAIT_MINUTES)
    );

    await supabase.from('tournament_settings').upsert(
      {
        tournament_id: activeTournament.id,
        day_start_time: settings?.day_start_time ?? '08:00',
        day_end_time: settings?.day_end_time ?? '19:00',
        min_rest_minutes: safeMinRest,
        court_transfer_minutes: safeTransfer,
        max_wait_minutes: safeMaxWait,
        awarding_mode: settings?.awarding_mode ?? 'Per Event',
        awarding_minutes: settings?.awarding_minutes ?? 15,
        allow_multiple_events: settings?.allow_multiple_events ?? true,
        require_score_signature: false,
      },
      { onConflict: 'tournament_id' }
    );

    saveScheduleConstraintConfig(activeTournament.id, {
      preventSimultaneousMatches: draftPreventSimultaneous,
      preventThreeConsecutiveGames: draftPreventThreeConsecutive,
    });

    const nextSettings: TournamentSettings = {
      id: settings?.id ?? activeTournament.id,
      created_at: settings?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
      tournament_id: activeTournament.id,
      day_start_time: settings?.day_start_time ?? '08:00',
      day_end_time: settings?.day_end_time ?? '19:00',
      min_rest_minutes: safeMinRest,
      court_transfer_minutes: safeTransfer,
      max_wait_minutes: safeMaxWait,
      awarding_mode: settings?.awarding_mode ?? 'Per Event',
      awarding_minutes: settings?.awarding_minutes ?? 15,
      allow_multiple_events: settings?.allow_multiple_events ?? true,
      require_score_signature: false,
      prevent_simultaneous_matches: draftPreventSimultaneous,
      prevent_three_consecutive_games: draftPreventThreeConsecutive,
    };

    if (activeScheduleVersion) {
      await supabase
        .from('schedule_versions')
        .update({
          generation_settings: {
            ...(activeScheduleVersion.generation_settings || {}),
            prevent_simultaneous_matches: draftPreventSimultaneous,
            prevent_three_consecutive_games: draftPreventThreeConsecutive,
            min_rest_minutes: safeMinRest,
            court_transfer_minutes: safeTransfer,
            max_wait_minutes: safeMaxWait,
          },
        })
        .eq('id', activeScheduleVersion.id);
    }

    setConstraintsOpen(false);
    if (andAutoSchedule) {
      await handleAutoSchedule(nextSettings);
      return;
    }

    if (effectiveScheduleItems.length > 0) {
      const recalculated = recalculateAllScheduleFlags(
        effectiveScheduleItems,
        matches,
        activeTournament,
        nextSettings,
        {
          preventSimultaneousMatches: draftPreventSimultaneous,
          preventThreeConsecutiveGames: draftPreventThreeConsecutive,
        }
      );
      await Promise.all(
        recalculated
          .filter((entry) => entry.changed)
          .map((entry) =>
            supabase
              .from('schedule_items')
              .update({ rule_flags: entry.nextFlags })
              .eq('id', entry.item.id)
          )
      );
    }

    await refreshActiveTournament();
    setBusy(false);
    setNotice(
      `Saved constraints: ${draftPreventSimultaneous ? 'No simultaneous matches' : 'Simultaneous matches allowed'} · ${draftPreventThreeConsecutive ? 'No 3 consecutive games per pair' : '3+ consecutive games per pair allowed'} · Rest ${safeMinRest}m · Transfer +${safeTransfer}m · Max wait ${safeMaxWait}m.`
    );
  };

  const handleSavePreschedule = async (
    config: PrescheduleConfig,
    andAutoSchedule: boolean
  ) => {
    if (!activeTournament) return;
    setBusy(true);
    savePrescheduleConfig(activeTournament.id, config);
    setPrescheduleNonce((n) => n + 1);

    if (activeScheduleVersion) {
      await supabase
        .from('schedule_versions')
        .update({
          generation_settings: {
            ...(activeScheduleVersion.generation_settings || {}),
            preschedule_event_order: config.eventOrder,
            preschedule_enforce_event_order: config.enforceEventOrder,
            preschedule_match_order: config.matchOrder,
            preschedule_pins: config.pinnedMatches,
          },
        })
        .eq('id', activeScheduleVersion.id);
    }

    setPrescheduleOpen(false);
    if (andAutoSchedule) {
      await handleAutoSchedule(undefined, config);
      return;
    }

    await refreshActiveTournament();
    setBusy(false);
    const pinCount = config.pinnedMatches.filter(
      (p) => Boolean(p.courtId && /^\d{2}:\d{2}/.test(p.startTime))
    ).length;
    setNotice(
      `Saved preschedule (${config.eventOrder.length} divisions ordered, ${pinCount} pinned slot(s)). Click Auto-Schedule whenever ready to generate.`
    );
  };

  const handleAutoSchedule = async (
    overrideSettings?: TournamentSettings,
    overridePreschedule?: PrescheduleConfig,
    options?: {
      generateAlternative?: boolean;
      savedDraftLabel?: string;
      extraAvoidSignatures?: string[];
      progressMode?: 'keep' | 'reset';
    }
  ) => {
    const activeSettings = overrideSettings ?? settings;
    if (!activeSettings) {
      setNotice('Save tournament operating hours in Setup before generating a schedule.');
      setBusy(false);
      return;
    }
    if (activeCourts.length === 0 || matches.length === 0) {
      setNotice('Ensure at least one active court and generated matches exist.');
      setBusy(false);
      return;
    }
    if (!options?.generateAlternative && !options?.progressMode && matchesWithProgressCount > 0) {
      setCardContextMenu(null);
      setVersionsMenuOpen(false);
      setPendingAutoSchedule({ overrideSettings, overridePreschedule });
      setBusy(false);
      return;
    }
    setBusy(true);
    setCardContextMenu(null);
    setVersionsMenuOpen(false);

    const awardCfg = readAwardingTimeConfig(
      activeTournament.id,
      activeTournament.end_date || activeTournament.start_date,
      activeScheduleVersion?.generation_settings,
      activeSettings.awarding_minutes
    );
    const prescheduleCfg =
      overridePreschedule ??
      readPrescheduleConfig(activeTournament.id, activeScheduleVersion?.generation_settings);
    const preventSim = activeSettings.prevent_simultaneous_matches ?? true;
    const preventThreeConsecutive = activeSettings.prevent_three_consecutive_games ?? true;
    const settingsFingerprint = buildScheduleSettingsFingerprint(activeSettings, prescheduleCfg);

    const avoidStrategyNames: string[] = [];
    const avoidOutputSignatures: string[] = [...(options?.extraAvoidSignatures ?? [])];
    if (options?.generateAlternative) {
      for (const sv of scheduleVersions) {
        const gs = sv.generation_settings ?? {};
        const fp = typeof gs.settings_fingerprint === 'string' ? gs.settings_fingerprint : null;
        if (fp && fp !== settingsFingerprint) continue;
        if (typeof gs.strategy_name === 'string' && gs.strategy_name) {
          avoidStrategyNames.push(gs.strategy_name);
        }
        if (typeof gs.output_signature === 'string' && gs.output_signature) {
          avoidOutputSignatures.push(gs.output_signature);
        }
      }
      if (effectiveScheduleItems.length > 0) {
        avoidOutputSignatures.push(computeItemsOutputSignature(effectiveScheduleItems));
      }
    }

    const baseGenerationSettings: Record<string, unknown> = {
      prevent_simultaneous_matches: preventSim,
      prevent_three_consecutive_games: preventThreeConsecutive,
      max_wait_minutes: activeSettings.max_wait_minutes,
      min_rest_minutes: activeSettings.min_rest_minutes,
      court_transfer_minutes: activeSettings.court_transfer_minutes,
      awarding_use_specific_time: awardCfg.useSpecificTime,
      awarding_date: awardCfg.awardingDate,
      awarding_time: awardCfg.awardingTime,
      awarding_slots: awardCfg.slots,
      preschedule_event_order: prescheduleCfg.eventOrder,
      preschedule_enforce_event_order: prescheduleCfg.enforceEventOrder,
      preschedule_match_order: prescheduleCfg.matchOrder,
      preschedule_pins: prescheduleCfg.pinnedMatches,
      settings_fingerprint: settingsFingerprint,
    };

    const { row: svRow, error: svErrMsg } = await createDraftScheduleVersion(baseGenerationSettings);

    if (svErrMsg || !svRow) {
      setNotice(`Unable to create schedule version: ${svErrMsg ?? 'Unknown error'}`);
      setBusy(false);
      return;
    }
    const nextVerNum = svRow.version_number;
    const hasPublishedVersion = scheduleVersions.some((sv) => sv.status === 'Published');

    let matchesForGen = matches;
    let didResetProgress = false;
    if (options?.progressMode === 'reset') {
      const resetRes = await resetTournamentMatchProgress({
        tournamentId: activeTournament.id,
        clearCourtAssignment: !hasPublishedVersion,
        resetEventsStatus: true,
      });
      if (resetRes.error) {
        await supabase.from('schedule_versions').delete().eq('id', svRow.id);
        setNotice(`Could not reset existing match progress: ${resetRes.error}`);
        setBusy(false);
        return;
      }
      notifyTournamentReset();
      didResetProgress = true;
      matchesForGen = matches.map((m) => ({
        ...m,
        status: 'Upcoming' as const,
        actual_start_at: null,
        actual_end_at: null,
        court_released_at: null,
        winner_entry_id: null,
        court_id: hasPublishedVersion ? m.court_id : null,
        court: hasPublishedVersion ? m.court : undefined,
        games: [],
        active_umpire: undefined,
        active_call: undefined,
        verifications: [],
        challenges: [],
        participantA:
          m.participantA && m.participantA.source_type !== 'Direct Entry'
            ? { ...m.participantA, entry_id: null, entry: undefined }
            : m.participantA,
        participantB:
          m.participantB && m.participantB.source_type !== 'Direct Entry'
            ? { ...m.participantB, entry_id: null, entry: undefined }
            : m.participantB,
      }));
    }

    const {
      items,
      blocks,
      flaggedCount,
      generationsEvaluated,
      strategyName,
      outputSignature,
      isAlternative,
    } = generateAutomatedSchedule({
      tournament: activeTournament,
      settings: activeSettings,
      courts: activeCourts,
      events,
      entries,
      matches: matchesForGen,
      scheduleVersionId: svRow.id,
      preventSimultaneousMatches: preventSim,
      preventThreeConsecutiveGames: preventThreeConsecutive,
      awardingSpecificTime: awardCfg.useSpecificTime ? awardCfg.awardingTime : null,
      awardingDate: awardCfg.awardingDate,
      awardingSlots: awardCfg.useSpecificTime ? awardCfg.slots : null,
      customEventOrder: prescheduleCfg.eventOrder,
      enforceCustomEventOrder: prescheduleCfg.enforceEventOrder,
      customMatchOrder: prescheduleCfg.matchOrder,
      pinnedMatches: prescheduleCfg.pinnedMatches,
      avoidStrategyNames: options?.generateAlternative ? avoidStrategyNames : undefined,
      avoidOutputSignatures: options?.generateAlternative ? avoidOutputSignatures : undefined,
    });

    if (items.length > 0) {
      const baseRows = items.map((it) => ({
        ...it,
        tournament_id: activeTournament.id,
        override_reason: it.override_reason && profile?.id ? it.override_reason : null,
        overridden_by: it.override_reason && profile?.id ? profile.id : null,
      }));

      let { error: siErr } = await supabase.from('schedule_items').insert(baseRows);

      if (siErr?.message?.includes('schedule_items_check2')) {
        const noOverrideRows = baseRows.map((row) => ({
          ...row,
          override_reason: null,
          overridden_by: null,
        }));
        ({ error: siErr } = await supabase.from('schedule_items').insert(noOverrideRows));

        if (siErr?.message?.includes('schedule_items_check2')) {
          const cleanFlagRows = noOverrideRows.map((row) => ({
            ...row,
            rule_flags: [] as string[],
          }));
          ({ error: siErr } = await supabase.from('schedule_items').insert(cleanFlagRows));
        }
      }

      if (siErr) {
        await supabase.from('schedule_versions').delete().eq('id', svRow.id);
        setNotice(`Failed to save schedule items: ${siErr.message}`);
        setBusy(false);
        return;
      }

      if (!hasPublishedVersion) {
        for (const it of items) {
          await supabase.from('matches').update({ court_id: it.court_id }).eq('id', it.match_id);
        }
      }
    }
    if (blocks.length > 0) {
      const baseBlockRows = blocks.map(({ label: _label, ...b }) => b);
      let { error: sbErr } = await supabase
        .from('schedule_blocks')
        .insert(baseBlockRows.map((b) => ({ ...b, tournament_id: activeTournament.id })));
      if (sbErr?.message?.includes('tournament_id')) {
        ({ error: sbErr } = await supabase.from('schedule_blocks').insert(baseBlockRows));
      }
      if (sbErr) {
        await supabase.from('schedule_items').delete().eq('schedule_version_id', svRow.id);
        await supabase.from('schedule_versions').delete().eq('id', svRow.id);
        setNotice(`Failed to save schedule blocks: ${sbErr.message}`);
        setBusy(false);
        return;
      }
    }

    const existingHandlerTokenHash = scheduleVersions
      .map((sv) => sv.generation_settings?.handler_token_hash)
      .find((h): h is string => typeof h === 'string' && h.length > 0);
    const existingUmpireTokenHashes = extractUmpireTokenHashes(scheduleVersions);
    await supabase
      .from('schedule_versions')
      .update({
        generation_settings: {
          ...(existingHandlerTokenHash ? { handler_token_hash: existingHandlerTokenHash } : {}),
          ...(Object.keys(existingUmpireTokenHashes).length > 0
            ? { umpire_token_hashes: existingUmpireTokenHashes }
            : {}),
          ...baseGenerationSettings,
          strategy_name: strategyName ?? null,
          output_signature: outputSignature ?? computeItemsOutputSignature(items),
          flagged_count: flaggedCount,
          match_count: items.length,
        },
      })
      .eq('id', svRow.id);

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'AUTO_SCHEDULE_GENERATED',
      entityType: 'schedule_versions',
      entityId: svRow.id,
      newData: {
        version: nextVerNum,
        items: items.length,
        flagged: flaggedCount,
        strategy: strategyName ?? null,
        isAlternative: Boolean(isAlternative),
      },
    });

    if (options?.generateAlternative) {
      const savedPrefix = options.savedDraftLabel ? `Saved ${options.savedDraftLabel} and ` : '';
      if (isAlternative) {
        setNotice(
          `${savedPrefix}generated alternative draft v${nextVerNum} (${items.length} matches, ${flaggedCount} flagged). Switch between drafts anytime from the version dropdown.`
        );
      } else {
        setNotice(
          `${savedPrefix}created draft v${nextVerNum} (${items.length} matches, ${flaggedCount} flagged). All distinct layouts for the current settings have already been tried — adjust Constraints or Preschedule & Order for a different schedule.`
        );
      }
    } else {
      setNotice(
        `Generated Schedule v${nextVerNum} (${items.length} matches${generationsEvaluated && generationsEvaluated > 1 ? `, best of ${generationsEvaluated} generations` : ''})${didResetProgress ? ' and reset all previous game progress to Upcoming' : ''}. ${flaggedCount} match(es) flagged for wait/hour review.`
      );
    }
    setOptimisticItems({});
    setBusy(false);
    await selectScheduleVersion(svRow.id);
  };

  const handlePublishSchedule = async () => {
    if (!activeScheduleVersion) return;
    setBusy(true);
    try {
      await supabase
        .from('schedule_versions')
        .update({ status: 'Superseded' })
        .eq('tournament_id', activeTournament.id)
        .eq('status', 'Published');

      await supabase
        .from('schedule_versions')
        .update({
          status: 'Published',
          verified_by: profile?.id ?? null,
          verified_at: new Date().toISOString(),
          published_at: new Date().toISOString(),
        })
        .eq('id', activeScheduleVersion.id);

      for (const it of effectiveScheduleItems) {
        await supabase.from('matches').update({ court_id: it.court_id }).eq('id', it.match_id);
      }

      setNotice(
        `Schedule ${formatScheduleVersionShort(activeScheduleVersion)} verified and published!`
      );
      await selectScheduleVersion(activeScheduleVersion.id);
    } finally {
      setBusy(false);
    }
  };

  const openSaveDraftModal = (forceDuplicate = false) => {
    setVersionsMenuOpen(false);
    setCardContextMenu(null);
    const currentName = getScheduleDraftName(activeScheduleVersion);
    const isPublished = activeScheduleVersion?.status === 'Published';
    setDraftDuplicateCopy(forceDuplicate || isPublished);
    setDraftNameInput(
      forceDuplicate || isPublished
        ? currentName
          ? `${currentName} (Copy)`
          : ''
        : currentName
    );
    setSaveDraftModalOpen(true);
  };

  const handleSaveDraft = async (andGenerateAnother: boolean) => {
    if (!activeTournament) return;
    setBusy(true);
    try {
      const trimmedName = draftNameInput.trim();
      const currentIsPublished = activeScheduleVersion?.status === 'Published';
      const shouldClone =
        draftDuplicateCopy || currentIsPublished || !activeScheduleVersion;
      const currentSig = computeItemsOutputSignature(effectiveScheduleItems);
      const currentFingerprint = settings
        ? buildScheduleSettingsFingerprint(settings, activePrescheduleConfig)
        : undefined;
      const nowIso = new Date().toISOString();

      let savedVersionId = activeScheduleVersion?.id ?? null;
      let savedLabel = activeScheduleVersion
        ? formatScheduleVersionShort(activeScheduleVersion)
        : 'draft';

      if (shouldClone) {
        const clonedSettings: Record<string, unknown> = {
          ...(activeScheduleVersion?.generation_settings ?? {}),
          ...(trimmedName ? { draft_name: trimmedName } : {}),
          ...(currentFingerprint ? { settings_fingerprint: currentFingerprint } : {}),
          output_signature: currentSig,
          flagged_count: totalConflictCount,
          match_count: effectiveScheduleItems.length,
          saved_at: nowIso,
          cloned_from_version: activeScheduleVersion?.version_number ?? null,
        };
        if (!trimmedName) {
          delete clonedSettings.draft_name;
        }

        const { row: newSv, error: svErr } = await createDraftScheduleVersion(clonedSettings);
        if (svErr || !newSv) {
          setNotice(`Could not save draft copy: ${svErr ?? 'Unknown error'}`);
          return;
        }

        if (effectiveScheduleItems.length > 0) {
          const cloneRows = effectiveScheduleItems.map((it) => ({
            schedule_version_id: newSv.id,
            tournament_id: activeTournament.id,
            match_id: it.match_id,
            court_id: it.court_id,
            planned_start_at: it.planned_start_at,
            planned_end_at: it.planned_end_at,
            estimated_start_at: it.estimated_start_at,
            estimated_end_at: it.estimated_end_at,
            is_locked: it.is_locked,
            rule_flags: liveFlagsById.get(it.id) ?? it.rule_flags ?? [],
            override_reason: it.override_reason ?? null,
            overridden_by: it.override_reason ? (it.overridden_by ?? profile?.id ?? null) : null,
          }));

          let { error: siErr } = await supabase.from('schedule_items').insert(cloneRows);
          if (siErr?.message?.includes('schedule_items_check2')) {
            const noOverride = cloneRows.map((r) => ({
              ...r,
              override_reason: null,
              overridden_by: null,
            }));
            ({ error: siErr } = await supabase.from('schedule_items').insert(noOverride));
          }
          if (siErr) {
            await supabase.from('schedule_versions').delete().eq('id', newSv.id);
            setNotice(`Could not copy schedule items: ${siErr.message}`);
            return;
          }
        }

        if (scheduleBlocks.length > 0) {
          const blockRows = scheduleBlocks.map((b) => ({
            schedule_version_id: newSv.id,
            block_type: b.block_type,
            court_id: b.court_id ?? null,
            event_id: b.event_id ?? null,
            starts_at: b.starts_at,
            ends_at: b.ends_at,
          }));
          let { error: sbErr } = await supabase
            .from('schedule_blocks')
            .insert(blockRows.map((b) => ({ ...b, tournament_id: activeTournament.id })));
          if (sbErr?.message?.includes('tournament_id')) {
            ({ error: sbErr } = await supabase.from('schedule_blocks').insert(blockRows));
          }
          if (sbErr) {
            await supabase.from('schedule_items').delete().eq('schedule_version_id', newSv.id);
            await supabase.from('schedule_versions').delete().eq('id', newSv.id);
            setNotice(`Could not copy schedule blocks: ${sbErr.message}`);
            return;
          }
        }

        savedVersionId = newSv.id;
        savedLabel = trimmedName
          ? `v${newSv.version_number} (${trimmedName})`
          : `v${newSv.version_number}`;
      } else if (activeScheduleVersion) {
        const nextGenSettings: Record<string, unknown> = {
          ...(activeScheduleVersion.generation_settings ?? {}),
          ...(currentFingerprint ? { settings_fingerprint: currentFingerprint } : {}),
          output_signature: currentSig,
          flagged_count: totalConflictCount,
          match_count: effectiveScheduleItems.length,
          saved_at: nowIso,
        };
        if (trimmedName) {
          nextGenSettings.draft_name = trimmedName;
        } else {
          delete nextGenSettings.draft_name;
        }
        const { error } = await supabase
          .from('schedule_versions')
          .update({ generation_settings: nextGenSettings })
          .eq('id', activeScheduleVersion.id);
        if (error) {
          setNotice(`Could not save draft metadata: ${error.message}`);
          return;
        }
        savedLabel = trimmedName
          ? `v${activeScheduleVersion.version_number} (${trimmedName})`
          : `v${activeScheduleVersion.version_number}`;
      }

      setSaveDraftModalOpen(false);

      if (andGenerateAnother) {
        await handleAutoSchedule(undefined, undefined, {
          generateAlternative: true,
          savedDraftLabel: savedLabel,
          extraAvoidSignatures: [currentSig],
        });
        return;
      }

      setNotice(`Saved draft ${savedLabel}. You can switch between drafts anytime from the version dropdown.`);
      if (savedVersionId) {
        await selectScheduleVersion(savedVersionId);
      } else {
        await refreshActiveTournament();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRenameVersion = async (sv: ScheduleVersion, nextName: string) => {
    const trimmed = nextName.trim();
    const nextGenSettings: Record<string, unknown> = {
      ...(sv.generation_settings ?? {}),
    };
    if (trimmed) {
      nextGenSettings.draft_name = trimmed;
    } else {
      delete nextGenSettings.draft_name;
    }
    const { error } = await supabase
      .from('schedule_versions')
      .update({ generation_settings: nextGenSettings })
      .eq('id', sv.id);
    if (error) {
      setNotice(`Could not rename draft: ${error.message}`);
      return;
    }
    setRenamingVersionId(null);
    setRenameVersionInput('');
    await refreshActiveTournament();
  };

  const handleSwitchVersion = async (sv: ScheduleVersion) => {
    setVersionsMenuOpen(false);
    setRenamingVersionId(null);
    setConfirmDeleteVersionId(null);
    setCardContextMenu(null);
    if (sv.id === activeScheduleVersion?.id) return;
    setOptimisticItems({});
    await selectScheduleVersion(sv.id);
    setNotice(`Switched to ${formatScheduleVersionShort(sv)} (${sv.status}).`);
  };

  const handleDeleteVersion = async (sv: ScheduleVersion) => {
    if (sv.status === 'Published' || scheduleVersions.length <= 1) return;
    setBusy(true);
    try {
      await supabase.from('schedule_items').delete().eq('schedule_version_id', sv.id);
      await supabase.from('schedule_blocks').delete().eq('schedule_version_id', sv.id);
      const { error } = await supabase.from('schedule_versions').delete().eq('id', sv.id);
      if (error) {
        setNotice(`Could not delete draft: ${error.message}`);
        return;
      }
      const deletedLabel = formatScheduleVersionShort(sv);
      setConfirmDeleteVersionId(null);
      setOptimisticItems({});
      const remaining = scheduleVersions.filter((v) => v.id !== sv.id);
      const nextId =
        activeScheduleVersion?.id === sv.id ? (remaining[0]?.id ?? null) : (activeScheduleVersion?.id ?? null);
      await selectScheduleVersion(nextId);
      setNotice(`Deleted draft ${deletedLabel}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleClearScheduleKeepDrafts = async () => {
    if (!activeTournament) return;
    setBusy(true);
    setConfirmClearOpen(false);
    setCardContextMenu(null);
    setVersionsMenuOpen(false);
    setEditingItem(null);
    setConfirmResetMatchId(null);
    setPlacingMatchId(null);

    try {
      const currentCfg = readPrescheduleConfig(
        activeTournament.id,
        activeScheduleVersion?.generation_settings
      );
      const awardCfg = readAwardingTimeConfig(
        activeTournament.id,
        activeTournament.end_date || activeTournament.start_date,
        activeScheduleVersion?.generation_settings,
        settings?.awarding_minutes
      );
      const nextCfg: PrescheduleConfig = {
        ...currentCfg,
        pinnedMatches: [],
      };
      const baseGs: Record<string, unknown> = {
        prevent_simultaneous_matches: settings?.prevent_simultaneous_matches ?? true,
        prevent_three_consecutive_games: settings?.prevent_three_consecutive_games ?? true,
        max_wait_minutes: settings?.max_wait_minutes ?? DEFAULT_MAX_WAIT_MINUTES,
        min_rest_minutes: settings?.min_rest_minutes ?? 10,
        court_transfer_minutes: settings?.court_transfer_minutes ?? 5,
        awarding_use_specific_time: awardCfg.useSpecificTime,
        awarding_date: awardCfg.awardingDate,
        awarding_time: awardCfg.awardingTime,
        awarding_slots: awardCfg.slots,
        preschedule_event_order: nextCfg.eventOrder,
        preschedule_enforce_event_order: nextCfg.enforceEventOrder,
        preschedule_match_order: nextCfg.matchOrder,
        preschedule_pins: [],
        draft_name: 'Cleared Draft',
      };

      const { row: svRow, error: svErrMsg } = await createDraftScheduleVersion(baseGs);
      if (svErrMsg || !svRow) {
        setNotice(`Unable to clear schedule into a new draft: ${svErrMsg ?? 'Unknown error'}`);
        return;
      }

      // Preserve awarding / schedule blocks on the fresh empty draft
      if (scheduleBlocks.length > 0) {
        const blockCopies = scheduleBlocks.map(
          ({ id: _id, created_at: _c, label: _label, ...b }) => ({
            ...b,
            schedule_version_id: svRow.id,
          })
        );
        let { error: sbErr } = await supabase
          .from('schedule_blocks')
          .insert(blockCopies.map((b) => ({ ...b, tournament_id: activeTournament.id })));
        if (sbErr?.message?.includes('tournament_id')) {
          ({ error: sbErr } = await supabase.from('schedule_blocks').insert(blockCopies));
        }
        if (sbErr) {
          console.warn('Could not copy schedule blocks to cleared draft:', sbErr.message);
        }
      }

      // Clear local pins so Auto-Schedule starts clean on the new draft (older drafts keep their own pins in DB)
      savePrescheduleConfig(activeTournament.id, nextCfg);
      setPrescheduleNonce((n) => n + 1);

      const hasPublishedVersion = scheduleVersions.some((sv) => sv.status === 'Published');
      if (!hasPublishedVersion && effectiveScheduleItems.length > 0) {
        const matchIdsToClear = Array.from(new Set(effectiveScheduleItems.map((it) => it.match_id)));
        for (let i = 0; i < matchIdsToClear.length; i += 80) {
          const slice = matchIdsToClear.slice(i, i + 80);
          await supabase.from('matches').update({ court_id: null }).in('id', slice);
        }
      }

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'SCHEDULE_CLEARED_KEEP_DRAFTS',
        entityType: 'schedule_versions',
        entityId: svRow.id,
        newData: {
          previousVersionId: activeScheduleVersion?.id ?? null,
          preservedVersions: scheduleVersions.length,
          clearedSlots: effectiveScheduleItems.length,
        },
      });

      const previousMatchCourts = matches.map((m) => ({
        id: m.id,
        court_id: m.court_id ?? null,
      }));
      const clearSnap: ScheduleUndoSnapshot = {
        kind: 'clear',
        tournamentId: activeTournament.id,
        createdAt: Date.now(),
        createdVersionId: svRow.id,
        previousVersionId: activeScheduleVersion?.id ?? null,
        previousPreschedule: currentCfg,
        previousMatchCourts,
      };
      setUndoSnapshot(clearSnap);
      saveScheduleUndoSnapshot(activeTournament.id, clearSnap);

      setOptimisticItems({});
      setOptimisticAddedItems([]);
      setOptimisticRemovedIds([]);
      setUnscheduledTrayOpen(true);
      setNotice(
        `Schedule grid cleared into a new draft (v${svRow.version_number}). Your ${scheduleVersions.length} saved draft${scheduleVersions.length === 1 ? '' : 's'} remain untouched in Versions.`
      );
      await selectScheduleVersion(svRow.id);
    } finally {
      setBusy(false);
    }
  };

  const handleResetSchedule = async () => {
    setBusy(true);
    setConfirmResetOpen(false);
    setCardContextMenu(null);
    setVersionsMenuOpen(false);
    setEditingItem(null);
    setConfirmResetMatchId(null);
    try {
      const previousPreschedule = readPrescheduleConfig(
        activeTournament.id,
        activeScheduleVersion?.generation_settings
      );

      const [
        { data: dbVersionsFull },
        { data: dbMatchesFull },
        { data: dbEventsFull },
        { data: dbUmpiresFull },
        { data: dbStandingsFull },
      ] = await Promise.all([
        supabase.from('schedule_versions').select('*').eq('tournament_id', activeTournament.id),
        supabase
          .from('matches')
          .select('id, status, court_id, actual_start_at, actual_end_at, court_released_at, winner_entry_id')
          .eq('tournament_id', activeTournament.id),
        supabase.from('events').select('id, status').eq('tournament_id', activeTournament.id),
        supabase.from('umpires').select('id, status').eq('tournament_id', activeTournament.id),
        supabase.from('standings').select('*').eq('tournament_id', activeTournament.id),
      ]);

      const versionRows = (dbVersionsFull as Array<Record<string, unknown>>) ?? [];
      const matchRows = (dbMatchesFull as ScheduleUndoSnapshot extends never
        ? never
        : Array<{
            id: string;
            status: string;
            court_id: string | null;
            actual_start_at: string | null;
            actual_end_at: string | null;
            court_released_at: string | null;
            winner_entry_id: string | null;
          }>) ?? [];
      const eventRows = (dbEventsFull as Array<{ id: string; status: string }>) ?? [];
      const umpireRows = (dbUmpiresFull as Array<{ id: string; status: string }>) ?? [];
      const standingRows = (dbStandingsFull as Array<Record<string, unknown>>) ?? [];

      const versionIds = Array.from(
        new Set([
          ...scheduleVersions.map((sv) => sv.id),
          ...versionRows.map((sv) => String(sv.id ?? '')).filter(Boolean),
        ])
      );
      const allMatchIds = Array.from(
        new Set([...matches.map((m) => m.id), ...matchRows.map((m) => m.id)])
      );
      const allEventIds = eventRows.map((e) => e.id);

      const snapshotItems: Array<Record<string, unknown>> = [];
      const snapshotBlocks: Array<Record<string, unknown>> = [];
      const snapshotParticipants: Array<{ id: string; entry_id: string | null }> = [];
      const snapshotGames: Array<Record<string, unknown>> = [];
      const snapshotUmpires: Array<Record<string, unknown>> = [];
      const snapshotAwards: Array<Record<string, unknown>> = [];

      for (let i = 0; i < versionIds.length; i += 80) {
        const slice = versionIds.slice(i, i + 80);
        const [siRes, sbRes] = await Promise.all([
          supabase.from('schedule_items').select('*').in('schedule_version_id', slice),
          supabase.from('schedule_blocks').select('*').in('schedule_version_id', slice),
        ]);
        if (siRes.data) snapshotItems.push(...(siRes.data as Array<Record<string, unknown>>));
        if (sbRes.data) snapshotBlocks.push(...(sbRes.data as Array<Record<string, unknown>>));
      }

      for (let i = 0; i < allMatchIds.length; i += 80) {
        const slice = allMatchIds.slice(i, i + 80);
        const [mpRes, mgRes, muRes] = await Promise.all([
          supabase.from('match_participants').select('id, entry_id').in('match_id', slice),
          supabase.from('match_games').select('*').in('match_id', slice),
          supabase.from('match_umpires').select('*').in('match_id', slice),
        ]);
        if (mpRes.data) {
          snapshotParticipants.push(
            ...(mpRes.data as Array<{ id: string; entry_id: string | null }>)
          );
        }
        if (mgRes.data) snapshotGames.push(...(mgRes.data as Array<Record<string, unknown>>));
        if (muRes.data) snapshotUmpires.push(...(muRes.data as Array<Record<string, unknown>>));
      }

      for (let i = 0; i < allEventIds.length; i += 80) {
        const slice = allEventIds.slice(i, i + 80);
        const awRes = await supabase.from('event_awards').select('*').in('event_id', slice);
        if (awRes.data) snapshotAwards.push(...(awRes.data as Array<Record<string, unknown>>));
      }

      const resetSnap: ScheduleUndoSnapshot = {
        kind: 'reset',
        tournamentId: activeTournament.id,
        createdAt: Date.now(),
        previousVersionId: activeScheduleVersion?.id ?? null,
        previousPreschedule,
        scheduleVersions: versionRows,
        scheduleItems: snapshotItems,
        scheduleBlocks: snapshotBlocks,
        matches: matchRows,
        matchParticipants: snapshotParticipants,
        matchGames: snapshotGames,
        matchUmpires: snapshotUmpires,
        standings: standingRows,
        eventAwards: snapshotAwards,
        events: eventRows,
        umpires: umpireRows,
      };
      setUndoSnapshot(resetSnap);
      saveScheduleUndoSnapshot(activeTournament.id, resetSnap);

      for (let i = 0; i < versionIds.length; i += 80) {
        const slice = versionIds.slice(i, i + 80);
        await supabase.from('schedule_items').delete().in('schedule_version_id', slice);
        await supabase.from('schedule_blocks').delete().in('schedule_version_id', slice);
      }
      for (let i = 0; i < allMatchIds.length; i += 80) {
        const slice = allMatchIds.slice(i, i + 80);
        await supabase.from('schedule_items').delete().in('match_id', slice);
      }
      await supabase.from('schedule_versions').delete().eq('tournament_id', activeTournament.id);

      const resetRes = await resetTournamentMatchProgress({
        tournamentId: activeTournament.id,
        clearCourtAssignment: true,
        resetEventsStatus: true,
      });
      notifyTournamentReset();

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'SCHEDULE_RESET',
        entityType: 'schedule_versions',
        entityId: activeScheduleVersion?.id ?? null,
        newData: {
          clearedVersions: versionIds.length,
          resetMatches: resetRes.resetMatchCount,
        },
      });

      setOptimisticItems({});
      setOptimisticAddedItems([]);
      setOptimisticRemovedIds([]);
      if (resetRes.error) {
        setNotice(
          `Schedule cleared, but some match progress could not be reset: ${resetRes.error}`
        );
      } else {
        setNotice(
          `Schedule and game progress reset (${resetRes.resetMatchCount} match${resetRes.resetMatchCount === 1 ? '' : 'es'} set to Upcoming). Use Undo Reset to restore everything.`
        );
      }
      await selectScheduleVersion(null);
    } finally {
      setBusy(false);
    }
  };

  const handleUndoScheduleAction = async () => {
    if (!activeTournament || !undoSnapshot) return;
    setBusy(true);
    setCardContextMenu(null);
    setVersionsMenuOpen(false);
    setEditingItem(null);

    try {
      if (undoSnapshot.kind === 'clear') {
        const { data: createdItems } = await supabase
          .from('schedule_items')
          .select('id')
          .eq('schedule_version_id', undoSnapshot.createdVersionId)
          .limit(1);
        if (!createdItems || createdItems.length === 0) {
          await supabase
            .from('schedule_blocks')
            .delete()
            .eq('schedule_version_id', undoSnapshot.createdVersionId);
          await supabase
            .from('schedule_versions')
            .delete()
            .eq('id', undoSnapshot.createdVersionId);
        }

        const hasPublished = scheduleVersions.some((sv) => sv.status === 'Published');
        if (!hasPublished) {
          for (const mc of undoSnapshot.previousMatchCourts) {
            await supabase.from('matches').update({ court_id: mc.court_id }).eq('id', mc.id);
          }
        }

        savePrescheduleConfig(activeTournament.id, undoSnapshot.previousPreschedule);
        setPrescheduleNonce((n) => n + 1);
        const targetVerId = undoSnapshot.previousVersionId;
        setUndoSnapshot(null);
        saveScheduleUndoSnapshot(activeTournament.id, null);
        setNotice('Clear Schedule undone — restored your previous schedule grid.');
        await selectScheduleVersion(targetVerId);
        return;
      }

      // Restore full Reset snapshot
      if (undoSnapshot.scheduleVersions.length > 0) {
        for (let i = 0; i < undoSnapshot.scheduleVersions.length; i += 80) {
          const slice = undoSnapshot.scheduleVersions.slice(i, i + 80);
          const { error: svErr } = await supabase
            .from('schedule_versions')
            .upsert(slice, { onConflict: 'id' });
          if (svErr) {
            setNotice(`Could not restore schedule versions: ${svErr.message}`);
            return;
          }
        }
      }

      if (undoSnapshot.scheduleItems.length > 0) {
        for (let i = 0; i < undoSnapshot.scheduleItems.length; i += 80) {
          const slice = undoSnapshot.scheduleItems.slice(i, i + 80);
          let { error: siErr } = await supabase
            .from('schedule_items')
            .upsert(slice, { onConflict: 'id' });
          if (siErr?.message?.includes('schedule_items_check2')) {
            const noOverride = slice.map((r) => ({
              ...r,
              override_reason: null,
              overridden_by: null,
            }));
            ({ error: siErr } = await supabase
              .from('schedule_items')
              .upsert(noOverride, { onConflict: 'id' }));
            if (siErr?.message?.includes('schedule_items_check2')) {
              const cleanFlags = noOverride.map((r) => ({ ...r, rule_flags: [] as string[] }));
              ({ error: siErr } = await supabase
                .from('schedule_items')
                .upsert(cleanFlags, { onConflict: 'id' }));
            }
          }
          if (siErr) {
            setNotice(`Could not restore scheduled slots: ${siErr.message}`);
            return;
          }
        }
      }

      if (undoSnapshot.scheduleBlocks.length > 0) {
        for (let i = 0; i < undoSnapshot.scheduleBlocks.length; i += 80) {
          const slice = undoSnapshot.scheduleBlocks.slice(i, i + 80);
          let { error: sbErr } = await supabase
            .from('schedule_blocks')
            .upsert(slice, { onConflict: 'id' });
          if (sbErr?.message?.includes('tournament_id')) {
            const stripped = slice.map(({ tournament_id: _tid, ...rest }) => rest);
            ({ error: sbErr } = await supabase
              .from('schedule_blocks')
              .upsert(stripped, { onConflict: 'id' }));
          }
          if (sbErr) {
            console.warn('Could not restore awarding blocks:', sbErr.message);
          }
        }
      }

      for (const m of undoSnapshot.matches) {
        await supabase
          .from('matches')
          .update({
            status: m.status,
            court_id: m.court_id,
            actual_start_at: m.actual_start_at,
            actual_end_at: m.actual_end_at,
            court_released_at: m.court_released_at,
            winner_entry_id: m.winner_entry_id,
          })
          .eq('id', m.id);
      }

      for (const mp of undoSnapshot.matchParticipants) {
        await supabase
          .from('match_participants')
          .update({ entry_id: mp.entry_id })
          .eq('id', mp.id);
      }

      for (const ev of undoSnapshot.events) {
        await supabase.from('events').update({ status: ev.status }).eq('id', ev.id);
      }

      for (const u of undoSnapshot.umpires) {
        await supabase.from('umpires').update({ status: u.status }).eq('id', u.id);
      }

      const secondaryTables: Array<{ name: string; rows: Array<Record<string, unknown>> }> = [
        { name: 'match_games', rows: undoSnapshot.matchGames },
        { name: 'match_umpires', rows: undoSnapshot.matchUmpires },
        { name: 'standings', rows: undoSnapshot.standings },
        { name: 'event_awards', rows: undoSnapshot.eventAwards },
      ];
      for (const tbl of secondaryTables) {
        if (tbl.rows.length === 0) continue;
        for (let i = 0; i < tbl.rows.length; i += 80) {
          const { error } = await supabase
            .from(tbl.name)
            .upsert(tbl.rows.slice(i, i + 80), { onConflict: 'id' });
          if (error) {
            console.warn(`Could not restore ${tbl.name}:`, error.message);
          }
        }
      }

      savePrescheduleConfig(activeTournament.id, undoSnapshot.previousPreschedule);
      setPrescheduleNonce((n) => n + 1);

      const restoredVersions = undoSnapshot.scheduleVersions.length;
      const restoredSlots = undoSnapshot.scheduleItems.length;
      const targetVerId = undoSnapshot.previousVersionId;
      setUndoSnapshot(null);
      saveScheduleUndoSnapshot(activeTournament.id, null);

      setNotice(
        `Reset undone — restored ${restoredVersions} schedule version${restoredVersions === 1 ? '' : 's'}, ${restoredSlots} scheduled slot${restoredSlots === 1 ? '' : 's'}, and match progress.`
      );
      await selectScheduleVersion(targetVerId);
    } finally {
      setBusy(false);
    }
  };

  const handleResetSingleMatch = async (match: HydratedMatch) => {
    setBusy(true);
    setConfirmResetMatchId(null);
    setCardContextMenu(null);
    try {
      const resetRes = await resetTournamentMatchProgress({
        tournamentId: activeTournament.id,
        matchIds: [match.id],
        clearCourtAssignment: false,
      });
      notifyTournamentReset();
      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'MATCH_PROGRESS_RESET',
        entityType: 'matches',
        entityId: match.id,
        newData: { matchNumber: match.match_number, previousStatus: match.status },
      });
      await refreshActiveTournament();
      if (resetRes.error) {
        setNotice(`Match #${match.match_number} reset partially: ${resetRes.error}`);
      } else {
        setNotice(
          `Match #${match.match_number} progress reset to Upcoming (scores, winner, umpire assignment, calls, and downstream bracket slot cleared).`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const inferWinnerSideFromScores = (
    match: HydratedMatch,
    editedGameNumber: number,
    editedScoreA: number,
    editedScoreB: number
  ): 'A' | 'B' | '' => {
    const games = match.games.slice().sort((a, b) => a.game_number - b.game_number);
    let winsA = 0;
    let winsB = 0;
    let ptsA = 0;
    let ptsB = 0;
    let replacedEdited = false;

    for (const g of games) {
      const sa = g.game_number === editedGameNumber ? editedScoreA : g.score_a;
      const sb = g.game_number === editedGameNumber ? editedScoreB : g.score_b;
      if (g.game_number === editedGameNumber) replacedEdited = true;
      ptsA += sa;
      ptsB += sb;
      if (sa > sb) winsA += 1;
      else if (sb > sa) winsB += 1;
    }
    if (!replacedEdited && (editedScoreA > 0 || editedScoreB > 0)) {
      ptsA += editedScoreA;
      ptsB += editedScoreB;
      if (editedScoreA > editedScoreB) winsA += 1;
      else if (editedScoreB > editedScoreA) winsB += 1;
    }
    if (winsA > winsB) return 'A';
    if (winsB > winsA) return 'B';
    if (ptsA > ptsB) return 'A';
    if (ptsB > ptsA) return 'B';
    return '';
  };

  const openEndMatchModal = (match: HydratedMatch) => {
    if (!isSuperAdmin) return;
    if (['Completed', 'Cancelled', 'Forfeited'].includes(match.status)) return;
    const sortedGames = match.games.slice().sort((a, b) => a.game_number - b.game_number);
    const latestGame = sortedGames[sortedGames.length - 1] ?? null;
    const gameNumber = latestGame?.game_number ?? 1;
    const scoreA = latestGame?.score_a ?? 0;
    const scoreB = latestGame?.score_b ?? 0;

    let winnerSide: 'A' | 'B' | '' = '';
    if (match.winner_entry_id && match.winner_entry_id === match.participantA?.entry_id) {
      winnerSide = 'A';
    } else if (match.winner_entry_id && match.winner_entry_id === match.participantB?.entry_id) {
      winnerSide = 'B';
    } else {
      winnerSide = inferWinnerSideFromScores(match, gameNumber, scoreA, scoreB);
    }

    setCardContextMenu(null);
    setConfirmResetMatchId(null);
    setEditingItem(null);
    setEndMatchModal({
      match,
      gameNumber,
      scoreA: String(scoreA),
      scoreB: String(scoreB),
      winnerSide,
      status: 'Completed',
      servingSide: latestGame?.serving_side ?? 'A',
      serverNumber: latestGame?.server_number ?? 2,
    });
  };

  const handleConfirmEndMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !endMatchModal || !activeTournament) return;

    const { match, gameNumber, status, servingSide, serverNumber } = endMatchModal;
    const parsedA = Math.max(0, Math.floor(Number(endMatchModal.scoreA) || 0));
    const parsedB = Math.max(0, Math.floor(Number(endMatchModal.scoreB) || 0));
    const sA = resolveMatchSide(match.participantA, poolMap, matchMap, true);
    const sB = resolveMatchSide(match.participantB, poolMap, matchMap, true);
    const entryA = sA.entryId ?? null;
    const entryB = sB.entryId ?? null;
    const winnerEntryId =
      endMatchModal.winnerSide === 'A'
        ? entryA
        : endMatchModal.winnerSide === 'B'
          ? entryB
          : null;
    const loserEntryId =
      winnerEntryId && entryA && winnerEntryId === entryA
        ? entryB
        : winnerEntryId && entryB && winnerEntryId === entryB
          ? entryA
          : null;

    const nowIso = new Date().toISOString();
    const hasExistingGame = match.games.some((g) => g.game_number === gameNumber);
    const shouldPersistGame = hasExistingGame || parsedA > 0 || parsedB > 0;

    setBusy(true);
    try {
      const patch = {
        status,
        actual_start_at: match.actual_start_at || nowIso,
        actual_end_at: nowIso,
        court_released_at: nowIso,
        winner_entry_id: winnerEntryId,
      };

      publishLiveScorePatch({
        matchId: match.id,
        matchStatus: status,
        actualStartAt: patch.actual_start_at,
        actualEndAt: nowIso,
        courtReleasedAt: nowIso,
        winnerEntryId,
        timerPaused: false,
        timerPausedAt: null,
        timerFrozenMs: null,
        timerPauseReason: null,
      });

      if (shouldPersistGame) {
        publishLiveScorePatch({
          matchId: match.id,
          gameNumber,
          scoreA: parsedA,
          scoreB: parsedB,
          servingSide,
          serverNumber,
          isFinal: true,
        });
        await syncWithBackup({
          kind: 'match_game_upsert',
          tournamentId: activeTournament.id,
          matchId: match.id,
          gameNumber,
          scoreA: parsedA,
          scoreB: parsedB,
          servingSide,
          serverNumber,
          isFinal: true,
        });
      }

      const patchRes = await syncWithBackup({
        kind: 'match_patch',
        tournamentId: activeTournament.id,
        matchId: match.id,
        patch,
      });

      if (match.active_umpire) {
        publishMatchUmpirePatch({
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: match.active_umpire.id,
          action: 'release',
          at: nowIso,
        });
        publishUmpirePatch({
          umpireId: match.active_umpire.id,
          status: 'Available',
        });
        await syncWithBackup({
          kind: 'match_umpire_release',
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: match.active_umpire.id,
          releasedAt: nowIso,
          setUmpireAvailable: true,
        });
      }

      const [advancedCount, seriesRes] = await Promise.all([
        persistPlayoffAdvancement({
          tournamentId: activeTournament.id,
          matchId: match.id,
          eventId: match.event_id,
          matchStage: match.stage,
          winnerEntryId,
          loserEntryId,
          allMatches: matches,
        }),
        clearUnneededBestOf5ScheduleMatches(match.event_id),
      ]);

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'SUPER_ADMIN_END_MATCH',
        entityType: 'matches',
        entityId: match.id,
        newData: {
          matchNumber: match.match_number,
          status,
          gameNumber,
          scoreA: parsedA,
          scoreB: parsedB,
          winnerEntryId,
        },
      });

      setEndMatchModal(null);
      await refreshActiveTournament();

      const winnerSummary =
        endMatchModal.winnerSide === 'A'
          ? ` Winner: ${sA.names.join(' / ')}.`
          : endMatchModal.winnerSide === 'B'
            ? ` Winner: ${sB.names.join(' / ')}.`
            : '';
      const advSummary =
        advancedCount > 0 ? ` Advanced ${advancedCount} bracket slot${advancedCount === 1 ? '' : 's'}.` : '';
      const seriesSummary =
        seriesRes.clearedMatchNumbers.length > 0
          ? ` Cleared unneeded series match${seriesRes.clearedMatchNumbers.length === 1 ? '' : 'es'} #${seriesRes.clearedMatchNumbers.join(', #')}.`
          : '';
      const backupSuffix = patchRes.ok
        ? ''
        : ` Sync queued locally (${patchRes.error ?? 'retrying automatically'}).`;

      setNotice(
        `Match #${match.match_number} ended as ${status}${shouldPersistGame ? ` (${parsedA}–${parsedB})` : ''}.${winnerSummary}${advSummary}${seriesSummary}${backupSuffix}`
      );
    } finally {
      setBusy(false);
    }
  };

  // Sync Start/End/Duration inputs in Edit Modal
  const handleEditStartChange = (newStart: string) => {
    setEditStartTime(newStart);
    const [hh, mm] = newStart.split(':').map((n) => parseInt(n, 10));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    const d = parseTimeOnDate(activeDate, newStart);
    const endD = new Date(d.getTime() + Math.max(MIN_DURATION_MINUTES, editDurationMin) * 60_000);
    setEditEndTime(formatTimeHHMM(endD.getTime()));
  };

  const handleEditEndChange = (newEnd: string) => {
    setEditEndTime(newEnd);
    const startD = parseTimeOnDate(activeDate, editStartTime);
    const endD = parseTimeOnDate(activeDate, newEnd);
    const diffMin = Math.round((endD.getTime() - startD.getTime()) / 60_000);
    if (diffMin >= MIN_DURATION_MINUTES) {
      setEditDurationMin(diffMin);
    }
  };

  const handleEditDurationChange = (nextMinRaw: number) => {
    const safeMin = Math.max(MIN_DURATION_MINUTES, Math.round(nextMinRaw || MIN_DURATION_MINUTES));
    setEditDurationMin(safeMin);
    const startD = parseTimeOnDate(activeDate, editStartTime);
    const endD = new Date(startD.getTime() + safeMin * 60_000);
    setEditEndTime(formatTimeHHMM(endD.getTime()));
  };

  const handleSyncAllFlags = useCallback(async () => {
    if (!activeTournament || !settings || effectiveScheduleItems.length === 0) return;
    setBusy(true);
    try {
      const recalculated = recalculateAllScheduleFlags(
        effectiveScheduleItems,
        matches,
        activeTournament,
        settings
      );
      const changed = recalculated.filter((entry) => entry.changed);
      if (changed.length > 0) {
        const results = await Promise.all(
          changed.map((entry) =>
            supabase
              .from('schedule_items')
              .update({ rule_flags: entry.nextFlags })
              .eq('id', entry.item.id)
          )
        );
        const failed = results.find((r) => r.error);
        if (failed?.error) {
          setNotice(`Could not sync flags: ${failed.error.message}`);
          return;
        }
        await refreshActiveTournament();
      }
      const flagged = recalculated.filter((entry) => entry.nextFlags.length > 0).length;
      setNotice(
        flagged === 0
          ? `Validated ${recalculated.length} match(es): 0 flags found${changed.length > 0 ? ` (${changed.length} updated)` : ''}.`
          : `Validated ${recalculated.length} match(es): ${flagged} flagged${changed.length > 0 ? ` (${changed.length} saved flag${changed.length === 1 ? '' : 's'} synced)` : ' (all up to date)'}.`
      );
    } finally {
      setBusy(false);
    }
  }, [activeTournament, settings, effectiveScheduleItems, matches, refreshActiveTournament]);

  const handleToggleAcceptFlag = useCallback(
    async (item: ScheduleItem, accept: boolean) => {
      const nextReason = accept ? VALIDATED_OVERRIDE_REASON : null;
      const nextBy = accept ? profile?.id ?? null : null;
      setOptimisticItems((prev) => ({
        ...prev,
        [item.id]: {
          ...item,
          override_reason: nextReason,
          overridden_by: nextBy,
        },
      }));
      const { error } = await supabase
        .from('schedule_items')
        .update({
          override_reason: nextReason,
          overridden_by: nextBy,
        })
        .eq('id', item.id);
      if (error) {
        setOptimisticItems((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        setNotice(`Could not update flag status: ${error.message}`);
        return;
      }
      await refreshActiveTournament();
      setOptimisticItems((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    },
    [profile?.id, refreshActiveTournament]
  );

  const openCardContextMenu = (
    e: React.MouseEvent<HTMLDivElement>,
    item: ScheduleItem,
    match: HydratedMatch,
    flags: string[]
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 236;
    const hasProgress = hasMatchProgress(match);
    const canEndMatch =
      isSuperAdmin && !['Completed', 'Cancelled', 'Forfeited'].includes(match.status);
    const menuHeight =
      (flags.length > 0 ? 228 : 168) + (hasProgress ? 46 : 0) + (canEndMatch ? 44 : 0);
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8));
    const courtName = courts.find((c) => c.id === item.court_id)?.name ?? 'Court';
    setConfirmResetMatchId(null);
    setVersionsMenuOpen(false);
    setCardContextMenu({
      x,
      y,
      item,
      matchNumber: match.match_number,
      courtName,
      flags,
    });
  };

  const handleEditFlaggedItem = useCallback(
    (item: ScheduleItem) => {
      const d = new Date(item.planned_start_at);
      if (!Number.isNaN(d.getTime())) {
        const dateKey = [
          d.getFullYear(),
          String(d.getMonth() + 1).padStart(2, '0'),
          String(d.getDate()).padStart(2, '0'),
        ].join('-');
        if (scheduleDates.includes(dateKey) && dateKey !== activeDate) {
          setSelectedDate(dateKey);
        }
      }
      setFlagAuditOpen(false);
      openScheduleEdit(item);
    },
    [scheduleDates, activeDate, openScheduleEdit]
  );

  const modalRulePreview = useMemo(() => {
    if (!editingItem || !settings || !activeTournament) return [];
    const startD = parseTimeOnDate(activeDate, editStartTime);
    let endD = parseTimeOnDate(activeDate, editEndTime);
    if (endD.getTime() <= startD.getTime()) {
      endD = new Date(startD.getTime() + Math.max(MIN_DURATION_MINUTES, editDurationMin) * 60_000);
    }
    const candidate: ScheduleItem = {
      ...editingItem,
      court_id: editCourtId,
      planned_start_at: startD.toISOString(),
      planned_end_at: endD.toISOString(),
    };
    return detectScheduleFlagDetails(
      candidate,
      effectiveScheduleItems,
      matches,
      activeTournament,
      settings,
      { courts }
    );
  }, [
    editingItem,
    settings,
    activeTournament,
    activeDate,
    editStartTime,
    editEndTime,
    editDurationMin,
    editCourtId,
    effectiveScheduleItems,
    matches,
    courts,
  ]);

  const saveScheduleEdit = async () => {
    if (!editingItem || !settings) return;
    const startD = parseTimeOnDate(activeDate, editStartTime);
    let endD = parseTimeOnDate(activeDate, editEndTime);
    if (endD.getTime() < startD.getTime() + MIN_DURATION_MINUTES * 60_000) {
      endD = new Date(startD.getTime() + Math.max(MIN_DURATION_MINUTES, editDurationMin) * 60_000);
    }

    const targetId = editingItem.id;
    setEditingItem(null);

    await commitScheduleItemChange(targetId, {
      court_id: editCourtId,
      planned_start_at: startD.toISOString(),
      planned_end_at: endD.toISOString(),
      estimated_start_at: startD.toISOString(),
      estimated_end_at: endD.toISOString(),
      is_locked: editLocked,
      override_reason: editOverrideReason.trim() || null,
      overridden_by: editOverrideReason.trim() ? profile?.id ?? null : null,
    });
  };

  const openNewAwardModal = () => {
    const awardCount = scheduleBlocks.filter((b) => b.block_type === 'Awarding').length;
    const awardCfg = readAwardingTimeConfig(
      activeTournament.id,
      activeTournament.end_date || activeTournament.start_date,
      activeScheduleVersion?.generation_settings,
      settings?.awarding_minutes ?? 15
    );
    setAwardModal({
      label:
        awardCount === 0
          ? 'Tournament Grand Awarding Ceremony'
          : `Awarding Ceremony ${awardCount + 1}`,
      date: awardCfg.awardingDate || activeTournament.end_date || activeTournament.start_date,
      time: awardCfg.awardingTime || '17:00',
      durationMin: settings?.awarding_minutes ?? 15,
      courtId: '',
      eventId: '',
    });
  };

  const openEditAwardModal = (block: ScheduleBlock) => {
    const st = new Date(block.starts_at);
    const en = new Date(block.ends_at);
    const durMin = Math.max(5, Math.round((en.getTime() - st.getTime()) / 60_000));
    const localDate = [
      st.getFullYear(),
      String(st.getMonth() + 1).padStart(2, '0'),
      String(st.getDate()).padStart(2, '0'),
    ].join('-');
    const localTime = st.toTimeString().slice(0, 5);
    setAwardModal({
      id: block.id,
      label: block.label || 'Awarding Ceremony',
      date: localDate,
      time: localTime,
      durationMin: durMin,
      courtId: block.court_id ?? '',
      eventId: block.event_id ?? '',
    });
  };

  const syncAwardSlotsFromVersion = async (
    versionId: string,
    labelOverrides?: Record<string, string>
  ) => {
    const { data: latestBlocks } = await supabase
      .from('schedule_blocks')
      .select('*')
      .eq('schedule_version_id', versionId)
      .eq('block_type', 'Awarding');
    const typedBlocks = (latestBlocks as ScheduleBlock[]) ?? [];
    const fallbackDate = activeTournament.end_date || activeTournament.start_date;
    const existingCfg = readAwardingTimeConfig(
      activeTournament.id,
      fallbackDate,
      activeScheduleVersion?.generation_settings,
      settings?.awarding_minutes ?? 15
    );
    const slots = scheduleBlocksToAwardingSlots(
      typedBlocks,
      fallbackDate,
      settings?.awarding_minutes ?? 15,
      existingCfg.slots,
      labelOverrides
    );
    const hasSpecific = slots.length > 0;
    if (hasSpecific) {
      await supabase
        .from('schedule_versions')
        .update({
          generation_settings: {
            ...(activeScheduleVersion?.generation_settings || {}),
            awarding_use_specific_time: true,
            awarding_date: slots[0].date,
            awarding_time: slots[0].time,
            awarding_slots: slots,
          },
        })
        .eq('id', versionId);

      saveAwardingTimeConfig(activeTournament.id, {
        useSpecificTime: true,
        awardingDate: slots[0].date,
        awardingTime: slots[0].time,
        slots,
      });
    }
  };

  const saveAwardBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!awardModal) return;

    let versionId = activeScheduleVersion?.id;
    if (!versionId) {
      const { row: svRow, error: svErr } = await createDraftScheduleVersion({
        awarding_use_specific_time: true,
        awarding_date: awardModal.date,
        awarding_time: awardModal.time,
      });
      if (svErr || !svRow) {
        setNotice(`Unable to create schedule version: ${svErr ?? 'Unknown error'}`);
        return;
      }
      versionId = svRow.id;
    }
    if (!versionId) return;

    const startsAt = parseTimeOnDate(awardModal.date, awardModal.time);
    const endsAt = new Date(startsAt.getTime() + (awardModal.durationMin || 15) * 60_000);
    const customLabel = awardModal.label.trim() || 'Awarding Ceremony';
    let savedBlockId = awardModal.id;

    if (awardModal.id) {
      const { error: sbErr } = await supabase
        .from('schedule_blocks')
        .update({
          court_id: awardModal.courtId || null,
          event_id: awardModal.eventId || null,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
        })
        .eq('id', awardModal.id);
      if (sbErr) {
        setNotice(`Failed to update awarding block: ${sbErr.message}`);
        return;
      }
    } else {
      const baseBlock = {
        schedule_version_id: versionId,
        block_type: 'Awarding' as const,
        court_id: awardModal.courtId || null,
        event_id: awardModal.eventId || null,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
      };
      let { data: insertedBlock, error: sbErr } = await supabase
        .from('schedule_blocks')
        .insert({ ...baseBlock, tournament_id: activeTournament.id })
        .select('*')
        .single();
      if (sbErr?.message?.includes('tournament_id')) {
        ({ data: insertedBlock, error: sbErr } = await supabase
          .from('schedule_blocks')
          .insert(baseBlock)
          .select('*')
          .single());
      }
      if (sbErr) {
        setNotice(`Failed to save awarding block: ${sbErr.message}`);
        return;
      }
      savedBlockId = (insertedBlock as ScheduleBlock | null)?.id;
    }

    await syncAwardSlotsFromVersion(
      versionId,
      savedBlockId ? { [savedBlockId]: customLabel } : undefined
    );
    const targetCourtLabel = awardModal.courtId
      ? (courts.find((c) => c.id === awardModal.courtId)?.name ?? 'selected court')
      : 'All Courts';
    setNotice(`Awarding saved for ${awardModal.date} at ${awardModal.time} (${targetCourtLabel}).`);
    setAwardModal(null);
    await refreshActiveTournament();
  };

  const deleteAwardBlock = async (id: string) => {
    await supabase.from('schedule_blocks').delete().eq('id', id);
    if (activeScheduleVersion?.id) {
      await syncAwardSlotsFromVersion(activeScheduleVersion.id);
    }
    setAwardModal(null);
    await refreshActiveTournament();
  };

  const hasFilters = catFilter !== 'all' || divFilter !== 'all';

  const activeConflictCount = useMemo(() => {
    let count = 0;
    for (const it of dayScheduleItems) {
      if ((liveFlagsById.get(it.id) ?? []).length > 0) count++;
    }
    return count;
  }, [dayScheduleItems, liveFlagsById]);

  const totalConflictCount = useMemo(() => {
    let count = 0;
    for (const it of effectiveScheduleItems) {
      if ((liveFlagsById.get(it.id) ?? []).length > 0) count++;
    }
    return count;
  }, [effectiveScheduleItems, liveFlagsById]);

  const printableDates = useMemo(() => {
    if (printScope === 'all' && scheduleDates.length > 0) return scheduleDates;
    return [activeDate];
  }, [printScope, scheduleDates, activeDate]);

  const printableDays = useMemo(() => {
    return printableDates.map((dateStr) => {
      const itemsForDate = filteredScheduleItems
        .filter((it) => scheduleDates.length <= 1 || toLocalDateKey(it.planned_start_at) === dateStr)
        .sort(
          (a, b) =>
            new Date(a.planned_start_at).getTime() - new Date(b.planned_start_at).getTime()
        );

      const blocksForDate = scheduleBlocks
        .filter((b) => scheduleDates.length <= 1 || toLocalDateKey(b.starts_at) === dateStr)
        .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

      const slotMap = new Map<number, Map<string, ScheduleItem[]>>();
      for (const it of itemsForDate) {
        const startMs = new Date(it.planned_start_at).getTime();
        if (!Number.isFinite(startMs)) continue;
        if (!slotMap.has(startMs)) slotMap.set(startMs, new Map());
        const courtMap = slotMap.get(startMs)!;
        const arr = courtMap.get(it.court_id) ?? [];
        arr.push(it);
        courtMap.set(it.court_id, arr);
      }

      const timeRows = Array.from(slotMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([startMs, courtMap]) => ({ startMs, courtMap }));

      const dateLabel = new Date(`${dateStr}T00:00:00`).toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

      return {
        dateStr,
        dateLabel,
        itemsCount: itemsForDate.length,
        blocks: blocksForDate,
        timeRows,
      };
    });
  }, [printableDates, filteredScheduleItems, scheduleDates.length, scheduleBlocks]);

  const visibleLegendEvents = useMemo(
    () =>
      events.filter(
        (ev) =>
          (catFilter === 'all' || ev.category_id === catFilter) &&
          (divFilter === 'all' || ev.division_id === divFilter)
      ),
    [events, catFilter, divFilter]
  );

  const attemptNativePrint = useCallback(() => {
    let beforePrintFired = false;
    const onBeforePrint = () => {
      beforePrintFired = true;
    };
    window.addEventListener('beforeprint', onBeforePrint);
    try {
      window.print();
    } catch {
      beforePrintFired = false;
    } finally {
      window.removeEventListener('beforeprint', onBeforePrint);
    }
    return beforePrintFired;
  }, []);

  const handlePrintSchedule = useCallback(() => {
    const openedNative = attemptNativePrint();
    if (!openedNative) {
      setPrintBlockedNotice(true);
      setPrintModalOpen(true);
    }
  }, [attemptNativePrint]);

  const handleDownloadPrintableHtml = useCallback(() => {
    if (!activeTournament) return;
    const safeTitle = escapeHtml(`${activeTournament.name} — Court Schedule`);
    const versionText = activeScheduleVersion
      ? `v${activeScheduleVersion.version_number} (${activeScheduleVersion.status})`
      : 'Schedule';

    const eventById = new Map(events.map((ev) => [ev.id, ev]));

    // Export all non-cancelled scheduled items for the selected day/all-days scope
    // so recipients can filter by any Category and Division offline inside the HTML.
    const exportDays = printableDates.map((dateStr) => {
      const itemsForDate = effectiveScheduleItems
        .filter((it) => {
          const m = matchMap.get(it.match_id);
          if (!m || m.status === 'Cancelled') return false;
          return scheduleDates.length <= 1 || toLocalDateKey(it.planned_start_at) === dateStr;
        })
        .sort(
          (a, b) =>
            new Date(a.planned_start_at).getTime() - new Date(b.planned_start_at).getTime()
        );

      const blocksForDate = scheduleBlocks
        .filter((b) => scheduleDates.length <= 1 || toLocalDateKey(b.starts_at) === dateStr)
        .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

      const slotMap = new Map<number, Map<string, ScheduleItem[]>>();
      const blockCourtMap = new Map<number, Map<string, ScheduleBlock[]>>();
      const allCourtBlockMap = new Map<number, ScheduleBlock[]>();
      const allStartTimes = new Set<number>();

      for (const it of itemsForDate) {
        const startMs = new Date(it.planned_start_at).getTime();
        if (!Number.isFinite(startMs)) continue;
        allStartTimes.add(startMs);
        if (!slotMap.has(startMs)) slotMap.set(startMs, new Map());
        const courtMap = slotMap.get(startMs)!;
        const arr = courtMap.get(it.court_id) ?? [];
        arr.push(it);
        courtMap.set(it.court_id, arr);
      }

      for (const b of blocksForDate) {
        const bStartMs = new Date(b.starts_at).getTime();
        if (!Number.isFinite(bStartMs)) continue;
        allStartTimes.add(bStartMs);
        if (!b.court_id) {
          const arr = allCourtBlockMap.get(bStartMs) ?? [];
          arr.push(b);
          allCourtBlockMap.set(bStartMs, arr);
        } else {
          if (!blockCourtMap.has(bStartMs)) blockCourtMap.set(bStartMs, new Map());
          const cbMap = blockCourtMap.get(bStartMs)!;
          const arr = cbMap.get(b.court_id) ?? [];
          arr.push(b);
          cbMap.set(b.court_id, arr);
        }
      }

      const timeRows = Array.from(allStartTimes)
        .sort((a, b) => a - b)
        .map((startMs) => ({
          startMs,
          courtMap: slotMap.get(startMs) ?? new Map<string, ScheduleItem[]>(),
          courtBlocks: blockCourtMap.get(startMs) ?? new Map<string, ScheduleBlock[]>(),
          allCourtBlocks: allCourtBlockMap.get(startMs) ?? [],
        }));

      const dateLabel = new Date(`${dateStr}T00:00:00`).toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

      return {
        dateStr,
        dateLabel,
        itemsCount: itemsForDate.length,
        itemsForDate,
        blocks: blocksForDate,
        timeRows,
      };
    });

    // Build Category & Division options from events that appear in the exported schedule
    const scheduledEventIds = new Set<string>();
    exportDays.forEach((day) => {
      day.itemsForDate.forEach((it) => {
        const m = matchMap.get(it.match_id);
        if (m) scheduledEventIds.add(m.event_id);
      });
    });

    const exportEvents =
      scheduledEventIds.size > 0
        ? events.filter((ev) => scheduledEventIds.has(ev.id))
        : events;

    const categoryMap = new Map<string, { id: string; name: string; order: number }>();
    const divisionMap = new Map<string, { id: string; name: string; order: number }>();
    const catDivPairs = new Set<string>();

    exportEvents.forEach((ev) => {
      const catId = ev.category_id;
      const catName = ev.category?.name || 'Uncategorized';
      const catOrder = ev.category?.display_order ?? 999;
      if (catId && !categoryMap.has(catId)) {
        categoryMap.set(catId, { id: catId, name: catName, order: catOrder });
      }
      const divId = ev.division_id;
      const divName = ev.division?.name || 'Open';
      const divOrder = ev.division?.display_order ?? 999;
      if (divId && !divisionMap.has(divId)) {
        divisionMap.set(divId, { id: divId, name: divName, order: divOrder });
      }
      if (catId && divId) {
        catDivPairs.add(`${catId}::${divId}`);
      }
    });

    const filterCategories = Array.from(categoryMap.values())
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      .map(({ id, name }) => ({ id, name }));
    const filterDivisions = Array.from(divisionMap.values())
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      .map(({ id, name }) => ({ id, name }));

    const initialCat =
      catFilter !== 'all' && categoryMap.has(catFilter) ? catFilter : 'all';
    const initialDiv =
      divFilter !== 'all' && divisionMap.has(divFilter) ? divFilter : 'all';

    const safeJson = (val: unknown) =>
      JSON.stringify(val)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026');

    const legendHtml = exportEvents
      .map((ev) => {
        const label =
          [ev.category?.name, ev.division?.name].filter(Boolean).join(' · ') || ev.label;
        const color = ev.calendar_color || '#0EA5E9';
        return `<span class="legend-item" data-category-id="${escapeHtml(ev.category_id || '')}" data-division-id="${escapeHtml(ev.division_id || '')}"><span class="legend-dot" style="background:${escapeHtml(color)}"></span>${escapeHtml(label)}</span>`;
      })
      .join('');

    const categoryOptionsHtml = [
      `<option value="all">All Categories</option>`,
      ...filterCategories.map(
        (c) =>
          `<option value="${escapeHtml(c.id)}"${c.id === initialCat ? ' selected' : ''}>${escapeHtml(c.name)}</option>`
      ),
    ].join('');

    const divisionOptionsHtml = [
      `<option value="all">All Divisions</option>`,
      ...filterDivisions.map(
        (d) =>
          `<option value="${escapeHtml(d.id)}"${d.id === initialDiv ? ' selected' : ''}>${escapeHtml(d.name)}</option>`
      ),
    ].join('');

    const totalMatches = exportDays.reduce((sum, day) => sum + day.itemsCount, 0);

    const daysHtml = exportDays
      .map((day) => {
        const blocksHtml =
          day.blocks.length > 0
            ? `<div class="blocks-row">${day.blocks
                .map((b) => {
                  const courtLabel = b.court_id
                    ? (courts.find((c) => c.id === b.court_id)?.name ?? 'Court')
                    : 'All Courts';
                  const blockEvent = b.event_id ? eventById.get(b.event_id) : undefined;
                  return `<span class="block-pill" data-event-id="${escapeHtml(b.event_id || '')}" data-category-id="${escapeHtml(blockEvent?.category_id || '')}" data-division-id="${escapeHtml(blockEvent?.division_id || '')}"><strong>${escapeHtml(b.label || b.block_type)}</strong> · ${escapeHtml(formatDisplayTime(new Date(b.starts_at).getTime()))}–${escapeHtml(formatDisplayTime(new Date(b.ends_at).getTime()))} · ${escapeHtml(courtLabel)}</span>`;
                })
                .join('')}</div>`
            : '';

        const headerCols = activeCourts
          .map((c) => `<th>${escapeHtml(c.name)}</th>`)
          .join('');

        const emptyFilterRowHtml = `<tr class="filtered-empty-row" style="display:none;"><td colspan="${activeCourts.length + 1}" class="empty-cell">No scheduled matches or awarding blocks match the selected Category / Division filter.</td></tr>`;

        const rowsHtml =
          day.timeRows.length === 0
            ? `<tr><td colspan="${activeCourts.length + 1}" class="empty-cell">No scheduled matches or awarding blocks for ${escapeHtml(day.dateLabel)}.</td></tr>`
            : day.timeRows
                .map(({ startMs, courtMap, courtBlocks, allCourtBlocks }) => {
                  const awardSpanningRowsHtml = allCourtBlocks
                    .map((b) => {
                      const bStartMs = new Date(b.starts_at).getTime();
                      const bEndMs = new Date(b.ends_at).getTime();
                      const blockEvent = b.event_id ? eventById.get(b.event_id) : undefined;
                      const eventTag = blockEvent
                        ? [blockEvent.category?.name, blockEvent.division?.name]
                            .filter(Boolean)
                            .join(' · ') || blockEvent.label
                        : '';
                      return `<tr class="award-row" data-time-row="1" data-award-row="1" data-event-id="${escapeHtml(b.event_id || '')}" data-category-id="${escapeHtml(blockEvent?.category_id || '')}" data-division-id="${escapeHtml(blockEvent?.division_id || '')}">
                        <td class="time-col award-time-col">${escapeHtml(formatDisplayTime(bStartMs))}</td>
                        <td colspan="${activeCourts.length}" class="award-banner-cell">
                          <div class="award-banner">
                            <span class="award-banner-left">
                              <span class="award-icon" aria-hidden="true">🏆</span>
                              <strong>${escapeHtml(b.label || b.block_type)}</strong>
                              <span class="award-scope">All Courts</span>
                              ${eventTag ? `<span class="award-event">${escapeHtml(eventTag)}</span>` : ''}
                            </span>
                            <span class="award-banner-time">${escapeHtml(formatDisplayTime(bStartMs))}–${escapeHtml(formatDisplayTime(bEndMs))}</span>
                          </div>
                        </td>
                      </tr>`;
                    })
                    .join('');

                  const hasMatchesOrCourtBlocks =
                    courtMap.size > 0 || courtBlocks.size > 0;
                  if (!hasMatchesOrCourtBlocks) {
                    return awardSpanningRowsHtml;
                  }

                  const cells = activeCourts
                    .map((court) => {
                      const cellItems = courtMap.get(court.id) ?? [];
                      const cellBlocks = courtBlocks.get(court.id) ?? [];
                      if (cellItems.length === 0 && cellBlocks.length === 0) {
                        return '<td class="cell-empty">—</td>';
                      }
                      const blockCardsHtml = cellBlocks
                        .map((b) => {
                          const bStartMs = new Date(b.starts_at).getTime();
                          const bEndMs = new Date(b.ends_at).getTime();
                          const blockEvent = b.event_id ? eventById.get(b.event_id) : undefined;
                          const eventTag = blockEvent
                            ? [blockEvent.category?.name, blockEvent.division?.name]
                                .filter(Boolean)
                                .join(' · ') || blockEvent.label
                            : '';
                          return `<div class="award-card" data-event-id="${escapeHtml(b.event_id || '')}" data-category-id="${escapeHtml(blockEvent?.category_id || '')}" data-division-id="${escapeHtml(blockEvent?.division_id || '')}">
                            <div class="award-card-time">${escapeHtml(formatDisplayTime(bStartMs))}–${escapeHtml(formatDisplayTime(bEndMs))}</div>
                            <div class="award-card-title">🏆 ${escapeHtml(b.label || b.block_type)}</div>
                            ${eventTag ? `<div class="award-card-meta">${escapeHtml(eventTag)}</div>` : ''}
                          </div>`;
                        })
                        .join('');
                      const cardsHtml = cellItems
                        .map((it) => {
                          const m = matchMap.get(it.match_id);
                          if (!m) return '';
                          const sMs = new Date(it.planned_start_at).getTime();
                          const eMs = new Date(it.planned_end_at).getTime();
                          const isDone = m.status === 'Completed' || m.status === 'Forfeited';
                          const eventColor = m.event?.calendar_color || '#0EA5E9';
                          const cardColors = getEventSurfaceColors(eventColor, false, isDone);
                          const catDiv =
                            [m.event?.category?.name, m.event?.division?.name]
                              .filter(Boolean)
                              .join(' · ') ||
                            m.event?.label ||
                            'Event';
                          const isSeriesGame =
                            seriesEventIds.has(m.event_id) && m.stage === 'Gold';
                          const stageLabel = isSeriesGame
                            ? `Game ${m.round_number}/5`
                            : m.stage === 'Round Robin'
                              ? 'RR'
                              : m.stage;
                          const playoffMeta = getPlayoffStageMeta(m.stage, {
                            isSeriesGame,
                            roundNumber: m.round_number,
                          });
                          const subLabel = [
                            `#${m.match_number}`,
                            m.pool?.name,
                            playoffMeta
                              ? isSeriesGame && m.round_number >= 4
                                ? 'If Needed'
                                : null
                              : stageLabel,
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                          const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                          const stageBannerHtml = playoffMeta
                            ? `<div class="stage-label" style="color:${escapeHtml(cardColors.accentTextColor)};border-bottom-color:${escapeHtml(cardColors.borderColor)};"><span class="stage-emoji">${playoffMeta.emoji}</span>${escapeHtml(playoffMeta.label)}</div>`
                            : '';
                          const doneBadgeHtml = isDone
                            ? `<span class="match-done-badge">✓ ${m.status === 'Forfeited' ? 'Forfeited' : 'Final'}</span>`
                            : '';
                          const cardCatId = m.event?.category_id || '';
                          const cardDivId = m.event?.division_id || '';
                          return `<div class="match-card${isDone ? ' is-done' : ''}" data-category-id="${escapeHtml(cardCatId)}" data-division-id="${escapeHtml(cardDivId)}" data-event-id="${escapeHtml(m.event_id)}" style="background:${escapeHtml(cardColors.backgroundColor)};border-color:${escapeHtml(cardColors.borderColor)};border-left:4px solid ${escapeHtml(cardColors.bandColor)};">
                            ${stageBannerHtml}
                            <div class="match-top">
                              <div class="match-time-row">
                                <div class="match-time" style="color:${escapeHtml(cardColors.accentTextColor)}">${escapeHtml(formatDisplayTime(sMs))}–${escapeHtml(formatDisplayTime(eMs))}</div>
                                ${doneBadgeHtml}
                              </div>
                              <div class="match-ev">${escapeHtml(catDiv)}</div>
                            </div>
                            <div class="match-meta">${escapeHtml(subLabel)}</div>
                            <div class="match-side"><strong>${escapeHtml(sA.names.join(' / '))}</strong></div>
                            <div class="match-side muted">vs ${escapeHtml(sB.names.join(' / '))}</div>
                          </div>`;
                        })
                        .join('');
                      return `<td data-match-cell="1">${blockCardsHtml}${cardsHtml}</td>`;
                    })
                    .join('');
                  return `${awardSpanningRowsHtml}<tr data-time-row="1"><td class="time-col">${escapeHtml(formatDisplayTime(startMs))}</td>${cells}</tr>`;
                })
                .join('') + emptyFilterRowHtml;

        return `<section class="day-section" data-total-matches="${day.itemsCount}">
          <div class="day-header">
            <h2>${escapeHtml(day.dateLabel)}</h2>
            <span class="day-match-count">${day.itemsCount} match${day.itemsCount === 1 ? '' : 'es'}</span>
          </div>
          ${blocksHtml}
          <table>
            <thead>
              <tr>
                <th style="width:76px">Time</th>
                ${headerCols}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </section>`;
      })
      .join('');

    const filterPayload = safeJson({
      categories: filterCategories,
      divisions: filterDivisions,
      pairs: Array.from(catDivPairs),
      initialCat,
      initialDiv,
      totalMatches,
    });

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: landscape; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 20px; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #272838; background: #fff; }
    .toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px 14px; padding: 10px 14px; background: #E4FFE6; border: 1px solid #CBE9D3; border-radius: 10px; margin-bottom: 16px; }
    .toolbar-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .filter-label { font-size: 11px; font-weight: 700; color: #127475; text-transform: uppercase; letter-spacing: 0.05em; }
    .filter-select { height: 32px; border: 1px solid #CBE9D3; border-radius: 8px; background: #fff; color: #272838; font-size: 12px; font-weight: 600; padding: 0 10px; cursor: pointer; }
    .filter-select:focus { outline: 2px solid #127475; outline-offset: 1px; }
    .reset-btn { height: 32px; border: 1px solid #CBE9D3; border-radius: 8px; background: #fff; color: #272838; font-size: 11.5px; font-weight: 600; padding: 0 10px; cursor: pointer; }
    .reset-btn:hover { border-color: #127475; color: #127475; }
    .filter-count { font-size: 11.5px; font-weight: 600; color: #565A70; font-variant-numeric: tabular-nums; margin-left: 2px; }
    .toolbar-actions { display: flex; align-items: center; gap: 10px; }
    .print-hint { font-size: 11.5px; font-weight: 600; color: #565A70; }
    .print-btn { background: #272838; color: #E4FF1A; border: none; border-radius: 8px; padding: 8px 16px; font-weight: 700; font-size: 13px; cursor: pointer; white-space: nowrap; }
    .doc-header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #272838; padding-bottom: 10px; margin-bottom: 14px; }
    .doc-header h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
    .doc-meta { font-size: 12px; color: #565A70; margin-top: 2px; }
    .active-filter-line { font-size: 11.5px; font-weight: 700; color: #127475; margin-top: 4px; }
    .legend { display: flex; flex-wrap: wrap; gap: 10px 14px; margin-bottom: 12px; font-size: 11px; }
    .legend-item { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
    .legend-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; }
    .day-section { margin-bottom: 20px; page-break-after: auto; }
    .day-header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
    .day-header h2 { margin: 0; font-size: 14px; }
    .day-header span { font-size: 11px; color: #565A70; font-weight: 600; }
    .blocks-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .block-pill { font-size: 11px; background: #E4FFE6; border: 1px solid #CBE9D3; border-radius: 6px; padding: 3px 8px; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    thead th { background: #272838; color: #fff; font-size: 11px; text-align: left; padding: 7px 8px; border: 1px solid #3B3C55; }
    tbody tr { break-inside: avoid; page-break-inside: avoid; }
    tbody td { vertical-align: top; border: 1px solid #CBE9D3; padding: 5px; font-size: 11px; }
    td.time-col { font-weight: 700; background: #F8FDF9; font-variant-numeric: tabular-nums; white-space: nowrap; }
    td.cell-empty { color: #A9ABC2; text-align: center; }
    td.cell-filtered-empty { color: #A9ABC2; text-align: center; }
    td.cell-filtered-empty::after { content: "—"; }
    .empty-cell { text-align: center; color: #565A70; padding: 16px; }
    .match-card { border: 1px solid #CBE9D3; padding: 5px 6px; margin-bottom: 4px; break-inside: avoid; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .match-card:last-child { margin-bottom: 0; }
    .match-card.is-done .match-ev { color: #3F4557; }
    .stage-label { font-size: 8.5px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; padding-bottom: 2px; margin-bottom: 3px; border-bottom: 1px solid #CBE9D3; display: flex; align-items: center; gap: 3px; }
    .stage-emoji { font-size: 10px; line-height: 1; }
    .match-top { display: flex; flex-direction: column; gap: 1px; }
    .match-time-row { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
    .match-done-badge { font-size: 8.5px; font-weight: 700; color: #373D4F; white-space: nowrap; }
    .match-ev { font-weight: 700; font-size: 10.5px; line-height: 1.2; }
    .match-time { font-weight: 700; font-size: 9.5px; white-space: nowrap; font-variant-numeric: tabular-nums; line-height: 1.2; }
    .match-meta { font-size: 9.5px; color: #565A70; margin: 1px 0 3px; }
    .match-side { font-size: 10.5px; line-height: 1.25; }
    .match-side.muted { color: #565A70; }
    .award-time-col { background: #E4FFE6; color: #127475; }
    .award-banner-cell { background: #E4FFE6; padding: 6px 8px; }
    .award-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; border-left: 4px solid #127475; padding-left: 8px; color: #127475; font-size: 11px; }
    .award-banner-left { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .award-icon { font-size: 12px; line-height: 1; }
    .award-scope { font-size: 9.5px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; border-left: 1px solid rgba(18, 116, 117, 0.35); padding-left: 6px; }
    .award-event { font-size: 10px; font-weight: 600; color: #272838; background: #fff; border: 1px solid #CBE9D3; border-radius: 4px; padding: 1px 6px; }
    .award-banner-time { font-weight: 700; font-size: 10.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .award-card { background: #E4FFE6; border: 1px solid #CBE9D3; border-left: 4px solid #127475; padding: 5px 6px; margin-bottom: 4px; break-inside: avoid; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .award-card:last-child { margin-bottom: 0; }
    .award-card-time { font-size: 9.5px; font-weight: 700; color: #127475; font-variant-numeric: tabular-nums; }
    .award-card-title { font-size: 10.5px; font-weight: 700; color: #272838; line-height: 1.25; }
    .award-card-meta { font-size: 9.5px; font-weight: 600; color: #127475; margin-top: 1px; }
    @media print { .toolbar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-filters">
      <span class="filter-label">Filter</span>
      <select id="filter-category" class="filter-select" aria-label="Filter by category">${categoryOptionsHtml}</select>
      <select id="filter-division" class="filter-select" aria-label="Filter by division">${divisionOptionsHtml}</select>
      <button type="button" id="filter-reset" class="reset-btn" style="display:none;">Reset</button>
      <span id="filter-count" class="filter-count">${totalMatches} match${totalMatches === 1 ? '' : 'es'}</span>
    </div>
    <div class="toolbar-actions">
      <span class="print-hint">Landscape PDF recommended</span>
      <button type="button" class="print-btn" onclick="window.print()">Print / Save PDF</button>
    </div>
  </div>
  <div class="doc-header">
    <div>
      <h1>${escapeHtml(activeTournament.name)} — Court Schedule</h1>
      <div class="doc-meta">${escapeHtml(activeTournament.venue_name || activeTournament.venue_address || 'Venue TBA')} · ${escapeHtml(versionText)}</div>
      <div id="active-filter-summary" class="active-filter-line" style="display:none;"></div>
    </div>
    <div class="doc-meta">Printed ${escapeHtml(new Date().toLocaleDateString())}</div>
  </div>
  ${legendHtml ? `<div class="legend" id="legend-bar">${legendHtml}</div>` : ''}
  ${daysHtml}
  <script>
    (function() {
      var data = ${filterPayload};
      var catSel = document.getElementById('filter-category');
      var divSel = document.getElementById('filter-division');
      var resetBtn = document.getElementById('filter-reset');
      var countEl = document.getElementById('filter-count');
      var summaryEl = document.getElementById('active-filter-summary');
      var legendBar = document.getElementById('legend-bar');

      function getCatName(id) {
        for (var i = 0; i < data.categories.length; i++) {
          if (data.categories[i].id === id) return data.categories[i].name;
        }
        return '';
      }

      function getDivName(id) {
        for (var i = 0; i < data.divisions.length; i++) {
          if (data.divisions[i].id === id) return data.divisions[i].name;
        }
        return '';
      }

      function rebuildDivisionOptions(catId, preferredDivId) {
        if (!divSel) return 'all';
        var allowed = {};
        var restrict = catId !== 'all' && data.pairs.length > 0;
        if (restrict) {
          for (var i = 0; i < data.pairs.length; i++) {
            var parts = data.pairs[i].split('::');
            if (parts[0] === catId) allowed[parts[1]] = true;
          }
        }
        while (divSel.firstChild) divSel.removeChild(divSel.firstChild);
        var allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'All Divisions';
        divSel.appendChild(allOpt);

        var hasPreferred = preferredDivId === 'all';
        for (var j = 0; j < data.divisions.length; j++) {
          var div = data.divisions[j];
          if (restrict && !allowed[div.id]) continue;
          var opt = document.createElement('option');
          opt.value = div.id;
          opt.textContent = div.name;
          divSel.appendChild(opt);
          if (div.id === preferredDivId) hasPreferred = true;
        }
        var nextDiv = hasPreferred ? preferredDivId : 'all';
        divSel.value = nextDiv;
        return nextDiv;
      }

      function applyFilters() {
        var catId = catSel ? catSel.value : 'all';
        var divId = divSel ? divSel.value : 'all';
        var isFiltered = catId !== 'all' || divId !== 'all';

        // Legend items
        var legendItems = document.querySelectorAll('.legend-item');
        var visibleLegendCount = 0;
        for (var l = 0; l < legendItems.length; l++) {
          var li = legendItems[l];
          var lCat = li.getAttribute('data-category-id') || '';
          var lDiv = li.getAttribute('data-division-id') || '';
          var lShow = (catId === 'all' || lCat === catId) && (divId === 'all' || lDiv === divId);
          li.style.display = lShow ? '' : 'none';
          if (lShow) visibleLegendCount++;
        }
        if (legendBar) {
          legendBar.style.display = visibleLegendCount > 0 ? '' : 'none';
        }

        // Awarding / schedule block pills (always show tournament-wide blocks)
        var blockPills = document.querySelectorAll('.block-pill');
        for (var b = 0; b < blockPills.length; b++) {
          var bp = blockPills[b];
          var bEv = bp.getAttribute('data-event-id') || '';
          if (!bEv) {
            bp.style.display = '';
            continue;
          }
          var bCat = bp.getAttribute('data-category-id') || '';
          var bDiv = bp.getAttribute('data-division-id') || '';
          var bShow = (catId === 'all' || bCat === catId) && (divId === 'all' || bDiv === divId);
          bp.style.display = bShow ? '' : 'none';
        }

        // Days, rows, cells, match cards, and awarding blocks
        var totalVisible = 0;
        var sections = document.querySelectorAll('.day-section');
        for (var s = 0; s < sections.length; s++) {
          var section = sections[s];
          var dayVisible = 0;
          var dayAwardsVisible = 0;
          var rows = section.querySelectorAll('tr[data-time-row="1"]');
          for (var r = 0; r < rows.length; r++) {
            var row = rows[r];
            if (row.getAttribute('data-award-row') === '1') {
              var rEv = row.getAttribute('data-event-id') || '';
              var rCat = row.getAttribute('data-category-id') || '';
              var rDiv = row.getAttribute('data-division-id') || '';
              var rShow = !rEv || ((catId === 'all' || rCat === catId) && (divId === 'all' || rDiv === divId));
              row.style.display = rShow ? '' : 'none';
              if (rShow) dayAwardsVisible++;
              continue;
            }
            var rowVisible = 0;
            var cells = row.querySelectorAll('td[data-match-cell="1"]');
            for (var c = 0; c < cells.length; c++) {
              var cell = cells[c];
              var cellVisible = 0;
              var awardCards = cell.querySelectorAll('.award-card');
              for (var a = 0; a < awardCards.length; a++) {
                var ac = awardCards[a];
                var aEv = ac.getAttribute('data-event-id') || '';
                var aCat = ac.getAttribute('data-category-id') || '';
                var aDiv = ac.getAttribute('data-division-id') || '';
                var aShow = !aEv || ((catId === 'all' || aCat === catId) && (divId === 'all' || aDiv === divId));
                ac.style.display = aShow ? '' : 'none';
                if (aShow) {
                  cellVisible++;
                  rowVisible++;
                  dayAwardsVisible++;
                }
              }
              var cards = cell.querySelectorAll('.match-card');
              for (var k = 0; k < cards.length; k++) {
                var card = cards[k];
                var mCat = card.getAttribute('data-category-id') || '';
                var mDiv = card.getAttribute('data-division-id') || '';
                var show = (catId === 'all' || mCat === catId) && (divId === 'all' || mDiv === divId);
                card.style.display = show ? '' : 'none';
                if (show) {
                  cellVisible++;
                  rowVisible++;
                  dayVisible++;
                  totalVisible++;
                }
              }
              if (cellVisible === 0) {
                cell.classList.add('cell-filtered-empty');
              } else {
                cell.classList.remove('cell-filtered-empty');
              }
            }
            row.style.display = rowVisible > 0 ? '' : 'none';
          }

          var emptyRow = section.querySelector('.filtered-empty-row');
          if (emptyRow) {
            emptyRow.style.display = rows.length > 0 && dayVisible === 0 && dayAwardsVisible === 0 ? '' : 'none';
          }
          var dayCountEl = section.querySelector('.day-match-count');
          if (dayCountEl) {
            dayCountEl.textContent = dayVisible + ' match' + (dayVisible === 1 ? '' : 'es');
          }
        }

        if (resetBtn) resetBtn.style.display = isFiltered ? '' : 'none';
        if (countEl) {
          countEl.textContent = isFiltered
            ? 'Showing ' + totalVisible + ' of ' + data.totalMatches + ' matches'
            : data.totalMatches + ' match' + (data.totalMatches === 1 ? '' : 'es');
        }
        if (summaryEl) {
          if (isFiltered) {
            var parts = [];
            if (catId !== 'all') parts.push(getCatName(catId));
            if (divId !== 'all') parts.push(getDivName(divId));
            summaryEl.textContent = 'Filtered: ' + parts.join(' · ');
            summaryEl.style.display = '';
          } else {
            summaryEl.textContent = '';
            summaryEl.style.display = 'none';
          }
        }
      }

      if (catSel) {
        catSel.addEventListener('change', function() {
          rebuildDivisionOptions(catSel.value, divSel ? divSel.value : 'all');
          applyFilters();
        });
      }
      if (divSel) {
        divSel.addEventListener('change', applyFilters);
      }
      if (resetBtn) {
        resetBtn.addEventListener('click', function() {
          if (catSel) catSel.value = 'all';
          rebuildDivisionOptions('all', 'all');
          applyFilters();
        });
      }

      rebuildDivisionOptions(data.initialCat || 'all', data.initialDiv || 'all');
      if (catSel) catSel.value = data.initialCat || 'all';
      applyFilters();
    })();
  </script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeTournament.slug || 'tournament').replace(/[^a-z0-9-_]/gi, '-')}-court-schedule-${printScope === 'all' ? 'all-days' : activeDate}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [
    activeTournament,
    activeScheduleVersion,
    events,
    printableDates,
    effectiveScheduleItems,
    scheduleDates.length,
    scheduleBlocks,
    courts,
    catFilter,
    divFilter,
    activeCourts,
    matchMap,
    seriesEventIds,
    poolMap,
    printScope,
    activeDate,
  ]);

  return (
    <div className="space-y-3.5">
      {notice && (
        <div className="no-print rounded-[14px] bg-[#127475] px-4 py-2 text-xs font-semibold text-white flex justify-between items-center gap-3">
          <span>{notice}</span>
          <div className="flex items-center gap-3 shrink-0">
            {undoSnapshot && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndoScheduleAction()}
                className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-[#E4FF1A] px-2.5 text-[11px] font-bold text-[#272838] cursor-pointer disabled:opacity-50"
              >
                <Undo2 className="h-3 w-3" />
                {undoSnapshot.kind === 'clear' ? 'Undo Clear' : 'Undo Reset'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <section className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-3.5 print-reset">
        {/* Header & Primary Action Hierarchy */}
        <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
              Court Schedule
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#565A70] tabular-nums">
              {activeScheduleVersion ? (
                <div ref={versionsMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setCardContextMenu(null);
                      setVersionsMenuOpen((prev) => !prev);
                      setRenamingVersionId(null);
                      setConfirmDeleteVersionId(null);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      activeScheduleVersion.status === 'Published'
                        ? 'border-[#127475]/40 bg-[#E4FFE6] text-[#127475] hover:border-[#127475]'
                        : 'border-[#CBE9D3] bg-[#F8FDF9] text-[#272838] hover:border-[#127475]'
                    }`}
                  >
                    <History className="h-3 w-3 shrink-0" />
                    <span className="max-w-[200px] truncate">
                      {formatScheduleVersionShort(activeScheduleVersion)}
                    </span>
                    <span className="text-[10px] opacity-75">· {activeScheduleVersion.status}</span>
                    {scheduleVersions.length > 1 && (
                      <span className="rounded-[5px] bg-white/90 border border-[#CBE9D3] px-1 text-[9.5px] font-mono-num text-[#565A70]">
                        {scheduleVersions.length}
                      </span>
                    )}
                    <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                  </button>

                  {versionsMenuOpen && (
                    <div className="absolute left-0 top-full mt-1.5 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-[14px] border border-[#CBE9D3] bg-white shadow-2xl overflow-hidden text-left">
                      <div className="px-3 py-2 border-b border-[#E4FFE6] bg-[#F8FDF9] flex items-center justify-between">
                        <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#127475]">
                          Saved Schedule Versions ({scheduleVersions.length})
                        </span>
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-[#E4FFE6]/70">
                        {scheduleVersions.map((sv) => {
                          const isActive = sv.id === activeScheduleVersion.id;
                          const draftName = getScheduleDraftName(sv);
                          const savedFlags =
                            isActive
                              ? totalConflictCount
                              : typeof sv.generation_settings?.flagged_count === 'number'
                                ? sv.generation_settings.flagged_count
                                : null;
                          const savedMatches =
                            isActive
                              ? effectiveScheduleItems.length
                              : typeof sv.generation_settings?.match_count === 'number'
                                ? sv.generation_settings.match_count
                                : null;
                          const canDelete = sv.status !== 'Published' && scheduleVersions.length > 1;
                          const isRenaming = renamingVersionId === sv.id;
                          const isConfirmingDelete = confirmDeleteVersionId === sv.id;

                          return (
                            <div
                              key={sv.id}
                              className={`px-3 py-2 transition-colors ${
                                isActive ? 'bg-[#E4FFE6]/65' : 'hover:bg-[#F8FDF9]'
                              }`}
                            >
                              {isRenaming ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void handleRenameVersion(sv, renameVersionInput);
                                  }}
                                  className="flex items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renameVersionInput}
                                    onChange={(e) => setRenameVersionInput(e.target.value)}
                                    placeholder={`v${sv.version_number} name`}
                                    className="h-7 flex-1 min-w-0 rounded-[7px] border border-[#127475] bg-white px-2 text-xs text-[#272838]"
                                  />
                                  <button
                                    type="submit"
                                    className="h-7 px-2 rounded-[7px] bg-[#272838] text-[#E4FF1A] text-[10.5px] font-semibold cursor-pointer"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRenamingVersionId(null)}
                                    className="h-7 px-1.5 rounded-[7px] border border-[#CBE9D3] text-[10.5px] text-[#565A70] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </form>
                              ) : (
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleSwitchVersion(sv)}
                                    className="flex-1 min-w-0 text-left space-y-0.5 cursor-pointer"
                                  >
                                    <div className="flex items-center gap-1.5 text-xs">
                                      <span className="font-mono-num font-bold text-[#272838]">
                                        v{sv.version_number}
                                      </span>
                                      {draftName && (
                                        <span className="font-semibold text-[#272838] truncate">
                                          {draftName}
                                        </span>
                                      )}
                                      <span
                                        className={`rounded-[5px] px-1.5 py-0.2 text-[9.5px] font-semibold shrink-0 ${
                                          sv.status === 'Published'
                                            ? 'bg-[#127475] text-white'
                                            : sv.status === 'Draft'
                                              ? 'bg-[#272838]/10 text-[#272838]'
                                              : 'bg-slate-100 text-slate-500'
                                        }`}
                                      >
                                        {sv.status}
                                      </span>
                                      {isActive && (
                                        <Check className="h-3 w-3 text-[#127475] shrink-0" />
                                      )}
                                    </div>
                                    <div className="text-[10.5px] text-[#565A70] font-mono-num">
                                      {new Date(sv.created_at).toLocaleString([], {
                                        month: 'short',
                                        day: 'numeric',
                                        hour: 'numeric',
                                        minute: '2-digit',
                                      })}
                                      {savedMatches !== null ? ` · ${savedMatches}m` : ''}
                                      {savedFlags !== null ? ` · ${savedFlags} flagged` : ''}
                                    </div>
                                  </button>

                                  <div className="flex items-center gap-1 shrink-0 pt-0.5">
                                    {isConfirmingDelete ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleDeleteVersion(sv)}
                                          className="h-6 px-1.5 rounded-[6px] bg-red-600 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                                        >
                                          Delete
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteVersionId(null)}
                                          className="h-6 px-1.5 rounded-[6px] border border-[#CBE9D3] bg-white text-[10px] text-[#565A70] cursor-pointer"
                                        >
                                          No
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          title="Rename version"
                                          onClick={() => {
                                            setRenamingVersionId(sv.id);
                                            setRenameVersionInput(draftName);
                                            setConfirmDeleteVersionId(null);
                                          }}
                                          className="h-6 w-6 inline-flex items-center justify-center rounded-[6px] text-[#565A70] hover:bg-white hover:text-[#272838] cursor-pointer"
                                        >
                                          <Edit3 className="h-3 w-3" />
                                        </button>
                                        {canDelete && (
                                          <button
                                            type="button"
                                            title="Delete draft"
                                            onClick={() => setConfirmDeleteVersionId(sv.id)}
                                            className="h-6 w-6 inline-flex items-center justify-center rounded-[6px] text-[#565A70] hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <div className="p-2 border-t border-[#CBE9D3] bg-[#F8FDF9] flex flex-col gap-1.5">
                        <button
                          type="button"
                          disabled={busy || effectiveScheduleItems.length === 0}
                          onClick={() => openSaveDraftModal(true)}
                          className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer disabled:opacity-50"
                        >
                          <Copy className="h-3 w-3 text-[#127475]" />
                          Duplicate Current as New Draft
                        </button>
                        <button
                          type="button"
                          disabled={busy || effectiveScheduleItems.length === 0}
                          onClick={() => openSaveDraftModal(false)}
                          className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-[#272838] px-2.5 text-[11px] font-semibold text-[#E4FF1A] cursor-pointer disabled:opacity-50"
                        >
                          <Sparkles className="h-3 w-3" />
                          Save Draft &amp; Generate Another…
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <span>No schedule version yet</span>
              )}
              {effectiveScheduleItems.length > 0 && (
                <span>
                  ·{' '}
                  {hasFilters
                    ? `${filteredScheduleItems.length} of ${effectiveScheduleItems.length} matches`
                    : `${effectiveScheduleItems.length} matches`}
                </span>
              )}
              {effectiveScheduleItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCardContextMenu(null);
                    setVersionsMenuOpen(false);
                    setFlagAuditOpen(true);
                  }}
                  className={`inline-flex items-center gap-1 rounded-[8px] border px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                    totalConflictCount > 0
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-[#CBE9D3] bg-[#E4FFE6]/80 text-[#127475] hover:bg-[#E4FFE6]'
                  }`}
                >
                  {totalConflictCount > 0 ? (
                    <>
                      <AlertTriangle className="h-3 w-3 text-amber-600" />
                      {activeConflictCount} flagged
                      {totalConflictCount > activeConflictCount ? ` (${totalConflictCount} total)` : ''} · Validate
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-3 w-3 text-[#127475]" />
                      0 flags · Validate
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAutoSchedule()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Schedule
            </button>
            {effectiveScheduleItems.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openSaveDraftModal(false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5 text-[#127475]" />
                Save Draft
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setPrescheduleOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <ListOrdered className="h-3.5 w-3.5 text-[#127475]" />
              Preschedule &amp; Order
              {(activePrescheduleConfig.enforceEventOrder &&
                activePrescheduleConfig.eventOrder.length > 0) ||
              activePrescheduleConfig.pinnedMatches.length > 0 ? (
                <span className="rounded-full bg-[#E4FFE6] border border-[#CBE9D3] px-1.5 py-0.2 text-[10px] font-mono-num text-[#127475]">
                  {activePrescheduleConfig.pinnedMatches.length > 0
                    ? `${activePrescheduleConfig.pinnedMatches.length} pin`
                    : 'Custom'}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={openConstraintsModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#127475]" />
              Constraints
            </button>
            {activeScheduleVersion && activeScheduleVersion.status !== 'Published' && (
              <button
                type="button"
                onClick={handlePublishSchedule}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#272838] px-3.5 text-xs font-semibold text-[#E4FF1A] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Publish
              </button>
            )}
            <button
              type="button"
              onClick={openNewAwardModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Clock className="h-3.5 w-3.5 text-[#127475]" />
              + Awarding
            </button>
            <button
              type="button"
              onClick={handlePrintSchedule}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!activeTournament) return;
                const { origin } = getRecommendedShareOrigin();
                const url = `${origin}${tournamentBasePath(activeTournament.slug)}/schedule`;
                const ok = await copyTextToClipboard(url);
                const publishedVersion = scheduleVersions.find((sv) => sv.status === 'Published');
                const draftWarning =
                  publishedVersion &&
                  activeScheduleVersion &&
                  activeScheduleVersion.id !== publishedVersion.id
                    ? ` (Shows Published v${publishedVersion.version_number} — click Publish to update players to v${activeScheduleVersion.version_number}.)`
                    : '';
                if (ok) {
                  setCopiedPlayerLink(true);
                  setNotice(`Copied player schedule link: ${url}${draftWarning}`);
                  window.setTimeout(() => setCopiedPlayerLink(false), 2500);
                } else {
                  setNotice(`Player schedule link: ${url}${draftWarning}`);
                }
              }}
              title="Copy shareable schedule-only link for players"
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedPlayerLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#127475]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#127475]" />
                  Player Link
                </>
              )}
            </button>
            {undoSnapshot && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndoScheduleAction()}
                title={
                  undoSnapshot.kind === 'clear'
                    ? 'Restore the schedule from before Clear Schedule'
                    : 'Restore all schedules and match progress from before Reset'
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3 text-xs font-semibold text-[#272838] hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Undo2 className="h-3.5 w-3.5" />
                {undoSnapshot.kind === 'clear' ? 'Undo Clear' : 'Undo Reset'}
              </button>
            )}
            {effectiveScheduleItems.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmClearOpen(true)}
                title="Clear the current grid into a fresh empty draft while keeping all saved drafts and match progress"
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] hover:text-[#127475] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Eraser className="h-3.5 w-3.5 text-[#127475]" />
                Clear Schedule
              </button>
            )}
            {(scheduleVersions.length > 0 ||
              effectiveScheduleItems.length > 0 ||
              scheduleBlocks.length > 0 ||
              matchesWithProgressCount > 0) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmResetOpen(true)}
                title="Delete all schedule versions (including drafts) and reset all game progress"
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Category & Division Filters + Date Switcher */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5 border-t border-b border-[#CBE9D3]/80 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <select
                aria-label="Filter court schedule by category"
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="h-8 appearance-none rounded-[9px] border border-[#CBE9D3] bg-[#F8FDF9] pl-3 pr-8 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
              >
                <option value="all">All Categories ({categories.length})</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
            </div>

            <div className="relative">
              <select
                aria-label="Filter court schedule by division"
                value={divFilter}
                onChange={(e) => setDivFilter(e.target.value)}
                className="h-8 appearance-none rounded-[9px] border border-[#CBE9D3] bg-[#F8FDF9] pl-3 pr-8 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
              >
                <option value="all">All Divisions ({divisions.length})</option>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setCatFilter('all');
                  setDivFilter('all');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[#CBE9D3] bg-white px-2.5 text-xs font-semibold text-[#127475] hover:border-[#127475] whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}

            {scheduleDates.length > 1 && (
              <div className="inline-flex items-center gap-1 rounded-[9px] bg-[#E4FFE6] p-0.5 border border-[#CBE9D3]">
                {scheduleDates.map((d) => {
                  const pf = datePlayoffFlags.get(d);
                  const pfTag = pf?.hasFinal ? (pf.hasSf ? 'SF/F' : 'FINALS') : pf?.hasSf ? 'SF' : null;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className={`inline-flex items-center gap-1.5 h-7 rounded-[7px] px-2.5 text-[11px] font-semibold font-mono-num whitespace-nowrap cursor-pointer transition-colors ${
                        activeDate === d
                          ? 'bg-[#272838] text-[#E4FF1A]'
                          : 'text-[#272838] hover:bg-white/80'
                      }`}
                    >
                      <span>
                        {new Date(`${d}T00:00:00`).toLocaleDateString([], {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                      {pfTag && (
                        <span
                          className={`rounded-[4px] px-1 py-[1px] text-[8.5px] font-bold uppercase tracking-wider leading-none ${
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
            )}
          </div>

          {/* Compact Event Color Key + Interaction Hint */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#565A70]">
            {events
              .filter(
                (ev) =>
                  (catFilter === 'all' || ev.category_id === catFilter) &&
                  (divFilter === 'all' || ev.division_id === divFilter)
              )
              .map((ev) => (
                <span key={ev.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: ev.calendar_color || '#0EA5E9' }}
                  />
                  <span className="font-medium text-[#272838]">
                    {[ev.category?.name, ev.division?.name].filter(Boolean).join(' · ') ||
                      ev.label}
                  </span>
                </span>
              ))}
            <span className="hidden xl:inline text-[10.5px] text-[#565A70]">
              Drag to move · Drag bottom edge to resize · Click to edit · Right-click card for actions
            </span>
          </div>
        </div>

        {/* Awarding & Schedule Blocks */}
        {scheduleBlocks.length > 0 && (
          <div className="no-print flex flex-wrap items-center gap-2 text-xs">
            {scheduleBlocks
              .slice()
              .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
              .map((b) => {
                const courtLabel = b.court_id
                  ? (courts.find((c) => c.id === b.court_id)?.name ?? 'Court')
                  : 'All Courts';
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openEditAwardModal(b)}
                    className="inline-flex items-center gap-2 rounded-[9px] bg-[#E4FFE6]/80 px-2.5 py-1 border border-[#CBE9D3] text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                  >
                    <Award className="h-3.5 w-3.5 text-[#127475]" />
                    <span>{b.label || b.block_type}</span>
                    <span className="font-mono-num text-[#127475]">
                      {new Date(b.starts_at).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                      })}{' '}
                      ·{' '}
                      {new Date(b.starts_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      –
                      {new Date(b.ends_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span className="text-[10px] font-semibold text-[#127475] border-l border-[#CBE9D3] pl-2">
                      {courtLabel}
                    </span>
                    <Edit3 className="h-3 w-3 text-[#565A70]" />
                  </button>
                );
              })}
          </div>
        )}

        {/* Unscheduled Matches Tray — Drag & Drop directly onto the calendar before or after Auto-Schedule */}
        {activeCourts.length > 0 &&
          nonCancelledMatches.length > 0 &&
          (allUnscheduledMatches.length > 0 || dragPreview?.mode === 'move') && (
            <div
              ref={unscheduledTrayRef}
              className={`no-print rounded-[14px] border transition-colors ${
                dragPreview?.mode === 'move'
                  ? dragPreview.overUnscheduledTray
                    ? 'border-dashed border-2 border-[#127475] bg-[#E4FFE6] p-3'
                    : 'border-dashed border-[#127475]/60 bg-[#F8FDF9] p-3'
                  : 'border-[#CBE9D3] bg-[#F8FDF9] overflow-hidden'
              }`}
            >
              {dragPreview?.mode === 'move' ? (
                <div className="flex items-center justify-center gap-2 py-2 text-xs font-semibold text-[#127475]">
                  <Undo2 className="h-4 w-4" />
                  <span>
                    {dragPreview.overUnscheduledTray
                      ? 'Release to return this match to Unscheduled'
                      : 'Drag a scheduled match here to unschedule it'}
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#CBE9D3]/70 bg-white/80">
                    <button
                      type="button"
                      onClick={() => setUnscheduledTrayOpen((v) => !v)}
                      className="inline-flex items-center gap-2 text-left cursor-pointer"
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-[#565A70] transition-transform ${
                          unscheduledTrayOpen ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                      <span className="text-xs font-bold text-[#272838]">
                        Unscheduled Matches
                      </span>
                      <span className="inline-flex items-center rounded-full bg-[#272838] px-2 py-0.5 font-mono-num text-[10px] font-bold text-[#E4FF1A]">
                        {unscheduledMatches.length}
                        {unscheduledMatches.length !== allUnscheduledMatches.length
                          ? ` / ${allUnscheduledMatches.length}`
                          : ''}
                      </span>
                      <span className="hidden sm:inline text-[11px] text-[#565A70]">
                        {effectiveScheduleItems.length === 0
                          ? 'Drag matches onto court slots to build manually — Auto-Schedule keeps them pinned.'
                          : 'Drag remaining matches onto the grid or click Auto-Schedule.'}
                      </span>
                    </button>

                    <div className="flex items-center gap-2">
                      {allUnscheduledMatches.length > 6 && unscheduledTrayOpen && (
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-[#565A70]" />
                          <input
                            type="text"
                            value={unscheduledSearch}
                            onChange={(e) => setUnscheduledSearch(e.target.value)}
                            placeholder="Search match or player..."
                            className="h-7 w-44 rounded-[8px] border border-[#CBE9D3] bg-white pl-7 pr-2 text-[11px] text-[#272838] placeholder:text-[#565A70]/70 focus:outline-none focus:border-[#127475]"
                          />
                        </div>
                      )}
                      {placingMatch && (
                        <button
                          type="button"
                          onClick={() => setPlacingMatchId(null)}
                          className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-[#272838] px-2.5 text-[11px] font-semibold text-[#E4FF1A] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          Cancel place #{placingMatch.match_number}
                        </button>
                      )}
                    </div>
                  </div>

                  {placingMatch && (
                    <div className="px-3 py-1.5 bg-[#272838] text-[#E4FF1A] text-[11px] font-semibold flex items-center justify-between gap-2">
                      <span>
                        Click any court &amp; time slot on the calendar below to place Match #
                        {placingMatch.match_number} ({estimateMatchDurationMinutes(placingMatch)}m)
                      </span>
                      <span className="text-[10px] text-[#B1E4E3]">Esc to cancel</span>
                    </div>
                  )}

                  {unscheduledTrayOpen && (
                    <div className="p-2.5 max-h-[210px] overflow-y-auto">
                      {unscheduledMatches.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-[#565A70]">
                          No unscheduled matches match the current filter.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-1.5">
                          {unscheduledMatches.map((m) => {
                            const durMin = estimateMatchDurationMinutes(m);
                            const eventColor = m.event?.calendar_color || '#0EA5E9';
                            const cardColors = getEventSurfaceColors(eventColor, false, false);
                            const catDivLabel =
                              [m.event?.category?.name, m.event?.division?.name]
                                .filter(Boolean)
                                .join(' · ') ||
                              m.event?.label ||
                              'Event';
                            const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                            const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                            const isSelected = placingMatchId === m.id;
                            const isDraggingThis =
                              unscheduledGhost?.match.id === m.id;
                            const stageLabel = [
                              m.pool?.name,
                              m.stage === 'Round Robin' ? 'RR' : m.stage,
                            ]
                              .filter(Boolean)
                              .join(' · ');

                            return (
                              <div
                                key={m.id}
                                onPointerDown={(e) => startPointerPlace(e, m)}
                                onClick={(e) => {
                                  if (e.detail === 0 || lastPointerTypeRef.current === 'touch') {
                                    setPlacingMatchId((prev) => (prev === m.id ? null : m.id));
                                  }
                                }}
                                style={{
                                  backgroundColor: cardColors.backgroundColor,
                                  borderColor: isSelected ? '#272838' : cardColors.borderColor,
                                }}
                                className={`relative border pl-2.5 pr-2 py-1.5 cursor-grab active:cursor-grabbing select-none touch-none transition-all ${
                                  isSelected
                                    ? 'ring-2 ring-[#272838] shadow-sm'
                                    : isDraggingThis
                                      ? 'opacity-40'
                                      : 'hover:shadow-sm'
                                }`}
                                title={`Drag onto a court slot, or click to select & tap a slot (Match #${m.match_number}, ~${durMin}m)`}
                              >
                                <div
                                  className="absolute left-0 top-0 bottom-0 w-[4px]"
                                  style={{ backgroundColor: cardColors.bandColor }}
                                />
                                <div className="flex items-start justify-between gap-1.5">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1 text-[9.5px] font-mono-num leading-tight">
                                      <span
                                        className="font-bold"
                                        style={{ color: cardColors.accentTextColor }}
                                      >
                                        #{m.match_number}
                                      </span>
                                      {stageLabel && (
                                        <span className="text-[#464C5E] truncate">
                                          · {stageLabel}
                                        </span>
                                      )}
                                      <span
                                        className="ml-auto font-semibold shrink-0"
                                        style={{ color: cardColors.accentTextColor }}
                                      >
                                        {durMin}m
                                      </span>
                                    </div>
                                    <div className="text-[10.5px] font-bold text-[#272838] truncate leading-tight mt-0.5">
                                      {catDivLabel}
                                    </div>
                                    <div className="text-[9.5px] text-[#464C5E] truncate leading-tight mt-0.5">
                                      {sA.names.join(' / ')} vs {sB.names.join(' / ')}
                                    </div>
                                  </div>
                                  <GripVertical className="h-3.5 w-3.5 text-[#565A70]/60 shrink-0 mt-0.5" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

        {/* Google-Calendar-Style Proportional Court × Time Grid */}
        {activeCourts.length === 0 || nonCancelledMatches.length === 0 ? (
          <div className="rounded-[14px] bg-[#E4FFE6]/55 p-6 text-center text-xs text-[#565A70] border border-[#CBE9D3]">
            Generate pools and matches in <strong>Draws &amp; Lineups</strong>, then drag matches
            onto courts or click <strong>Auto-Schedule</strong>.
          </div>
        ) : effectiveScheduleItems.length > 0 &&
          filteredScheduleItems.length === 0 &&
          unscheduledMatches.length === 0 ? (
          <div className="rounded-[14px] bg-[#F8FDF9] p-6 text-center text-xs text-[#565A70] border border-[#CBE9D3] space-y-2">
            <p>No scheduled matches match the selected Category / Division filter.</p>
            <button
              type="button"
              onClick={() => {
                setCatFilter('all');
                setDivFilter('all');
              }}
              className="inline-flex h-8 items-center rounded-[9px] bg-[#272838] px-3 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
            >
              Show All Matches
            </button>
          </div>
        ) : (
          <>
          <PlayoffScheduleBanner
            key={activeDate}
            summaries={dayPlayoffSummaries}
            formatTime={formatDisplayTime}
            onJumpToItem={handleJumpToPlayoffItem}
          />
          <div className="no-print overflow-x-auto border border-[#CBE9D3] rounded-[14px] bg-white select-none">
            <div className="min-w-[760px]">
              {/* Sticky Header Row */}
              <div
                className="grid bg-[#272838] text-white sticky top-0 z-20"
                style={{
                  gridTemplateColumns: `72px repeat(${activeCourts.length}, minmax(165px, 1fr))`,
                }}
              >
                <div className="px-2.5 py-2.5 font-mono-num text-[11px] font-semibold text-[#B1E4E3]">
                  Time
                </div>
                {activeCourts.map((c) => {
                  const courtCount = dayScheduleItems.filter((it) => it.court_id === c.id).length;
                  return (
                    <div
                      key={c.id}
                      className="px-3 py-2.5 border-l border-[#3B3C55] flex items-baseline justify-between gap-2"
                    >
                      <span className="font-semibold text-xs text-white truncate">{c.name}</span>
                      <span className="font-mono-num text-[10px] font-medium text-[#B1E4E3] shrink-0">
                        {courtCount}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Time-Axis Calendar Body */}
              <div
                ref={gridBodyRef}
                className="relative grid"
                style={{
                  gridTemplateColumns: `72px repeat(${activeCourts.length}, minmax(165px, 1fr))`,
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
                        className={`absolute left-0 right-0 px-2 flex items-start pointer-events-none ${
                          isLast ? '-translate-y-4' : 'pt-1'
                        }`}
                      >
                        <span className="font-mono-num text-[10.5px] font-semibold text-[#565A70] tabular-nums">
                          {formatDisplayTime(tickMs)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Court Columns */}
                {activeCourts.map((court) => {
                  const courtItems = dayScheduleItems.filter((it) => {
                    if (dragPreview?.mode === 'move' && dragPreview.itemId === it.id) {
                      return dragPreview.courtId === court.id;
                    }
                    return it.court_id === court.id;
                  });
                  const courtBlocks = dayScheduleBlocks.filter((b) => b.court_id === court.id);

                  return (
                    <div
                      key={court.id}
                      ref={(el) => {
                        courtColumnRefs.current[court.id] = el;
                      }}
                      onClick={(e) => handleCourtSlotClick(e, court.id)}
                      className={`relative border-l border-[#CBE9D3]/80 bg-white ${
                        placingMatch ? 'cursor-crosshair hover:bg-[#E4FFE6]/20' : ''
                      }`}
                    >
                      {/* Horizontal 30-min & 15-min Grid Lines */}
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
                                  : 'border-t border-dashed border-[#CBE9D3]/65'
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

                      {/* Ghost Drop Preview when moving across courts/times or placing an unscheduled match */}
                      {(dragPreview?.mode === 'move' || dragPreview?.mode === 'place') &&
                        !dragPreview.overUnscheduledTray &&
                        dragPreview.courtId === court.id && (
                        <div
                          style={{
                            top: `${timeToY(dragPreview.startMs)}px`,
                            height: `${Math.max(
                              36,
                              timeToY(dragPreview.endMs) - timeToY(dragPreview.startMs)
                            )}px`,
                          }}
                          className={`absolute inset-x-1 z-30 rounded-none border-2 border-dashed pointer-events-none px-2 py-1 flex flex-col justify-between ${
                            dragPreview.flags.length > 0
                              ? 'border-amber-500 bg-amber-100/75 text-amber-900'
                              : 'border-[#127475] bg-[#B1E4E3]/55 text-[#272838]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono-num text-[10px] font-bold">
                              {formatDisplayTime(dragPreview.startMs)} –{' '}
                              {formatDisplayTime(dragPreview.endMs)}
                            </span>
                            {dragPreview.mode === 'place' && (
                              <span className="text-[9px] font-bold uppercase tracking-wider text-[#127475]">
                                Pin
                              </span>
                            )}
                          </div>
                          {dragPreview.mode === 'place' && dragPreview.matchId && (() => {
                            const pm = matchMap.get(dragPreview.matchId);
                            if (!pm) return null;
                            return (
                              <span className="text-[10px] font-bold truncate">
                                #{pm.match_number} ·{' '}
                                {[pm.event?.category?.name, pm.event?.division?.name]
                                  .filter(Boolean)
                                  .join(' · ') || pm.event?.label}
                              </span>
                            );
                          })()}
                          {dragPreview.flags.length > 0 && (
                            <span className="text-[9.5px] font-semibold truncate">
                              {dragPreview.flags.join(', ')}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Awarding / Schedule Blocks */}
                      {courtBlocks.map((b) => {
                        const bStartMs = new Date(b.starts_at).getTime();
                        const bEndMs = new Date(b.ends_at).getTime();
                        const topPx = timeToY(bStartMs);
                        const heightPx = Math.max(32, timeToY(bEndMs) - topPx);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => openEditAwardModal(b)}
                            style={{
                              top: `${topPx + 1}px`,
                              height: `${heightPx - 2}px`,
                            }}
                            className="absolute inset-x-1 z-10 rounded-none border border-[#127475]/30 border-l-4 border-l-[#127475] bg-[#E4FFE6] px-2.5 py-1 text-left text-[10.5px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer flex items-center justify-between gap-1.5 overflow-hidden"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <Award className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{b.label || b.block_type}</span>
                            </span>
                            <span className="font-mono-num text-[10px] shrink-0">
                              {formatDisplayTime(bStartMs)}–{formatDisplayTime(bEndMs)}
                            </span>
                          </button>
                        );
                      })}

                      {/* Match Cards extending proportionally by duration and auto-expanding when details need more height */}
                      {courtItems.map((it) => {
                        const m = matchMap.get(it.match_id);
                        if (!m) return null;

                        const isActivePreview = dragPreview?.itemId === it.id;
                        const startMs = isActivePreview
                          ? dragPreview.startMs
                          : new Date(it.planned_start_at).getTime();
                        const endMs = isActivePreview
                          ? dragPreview.endMs
                          : new Date(it.planned_end_at).getTime();

                        const durationMin = Math.max(
                          MIN_DURATION_MINUTES,
                          Math.round((endMs - startMs) / 60_000)
                        );
                        const topPx = timeToY(startMs);
                        const spanHeightPx = timeToY(endMs) - topPx;
                        const heightPx = Math.max(44, spanHeightPx);

                        const laneInfo = laneLayoutById.get(it.id) ?? {
                          lane: 0,
                          laneCount: 1,
                        };
                        const widthPct = 100 / laneInfo.laneCount;
                        const leftPct = laneInfo.lane * widthPct;

                        const flags = isActivePreview
                          ? dragPreview.flags
                          : (liveFlagsById.get(it.id) ?? []);
                        const hasFlags = flags.length > 0;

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
                        const targetScore = matchFmt?.target_score ?? 11;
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
                          !isSeriesGame && bestOf > 1 ? `Best of ${bestOf}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');

                        const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                        const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                        const wonA = Boolean(m.winner_entry_id && m.winner_entry_id === sA.entryId);
                        const wonB = Boolean(m.winner_entry_id && m.winner_entry_id === sB.entryId);

                        return (
                          <div
                            key={it.id}
                            onPointerDown={(e) => startPointerMove(e, it)}
                            onContextMenu={(e) => openCardContextMenu(e, it, m, flags)}
                            onClick={(e) => {
                              if (e.detail === 0 || lastPointerTypeRef.current === 'touch') {
                                openScheduleEdit(it);
                              }
                            }}
                            style={{
                              top: `${topPx + 1}px`,
                              height: `${heightPx - 2}px`,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              backgroundColor: cardColors.backgroundColor,
                              borderColor: cardColors.borderColor,
                            }}
                            title={`${playoffMeta ? `${playoffMeta.emoji} ${playoffMeta.label} · ` : ''}${catDivLabel} · Match #${m.match_number}${bestOf > 1 ? ` (Best of ${bestOf}, up to ${bestOf} games to ${targetScore})` : ''} · ${sA.names.join(' / ')} vs ${sB.names.join(' / ')} (${formatDisplayTime(startMs)} – ${formatDisplayTime(endMs)}, ${durationMin}m)`}
                            className={`group absolute rounded-none border pl-2.5 pr-2 py-1 cursor-grab active:cursor-grabbing transition-[box-shadow,border-color] overflow-hidden print-break-inside-avoid ${
                              isActivePreview
                                ? 'z-30 shadow-lg ring-1 ring-[#272838]/30'
                                : isHighlighted
                                  ? 'z-20 shadow-md ring-2 ring-offset-1 ring-[#272838]'
                                  : 'z-10 hover:z-20 hover:shadow-sm'
                            }`}
                          >
                            {/* iOS Calendar-Style Solid Vertical Color Band */}
                            <div
                              className="absolute left-0 top-0 bottom-0 w-[4px] z-[1]"
                              style={{ backgroundColor: cardColors.bandColor }}
                            />

                            {/* Measured content wrapper so cards auto-extend when details wrap */}
                            <div
                              ref={(el) => {
                                cardContentRefs.current[it.id] = el;
                              }}
                              className="flex flex-col gap-0.5 pb-2.5"
                            >
                              {playoffMeta && (
                                <div
                                  style={{
                                    borderBottomColor: cardColors.borderColor,
                                    color: cardColors.accentTextColor,
                                  }}
                                  className="mb-0.5 border-b pb-[2px] flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-[0.06em] leading-tight"
                                >
                                  <span className="text-[11px] leading-none shrink-0" aria-hidden="true">
                                    {playoffMeta.emoji}
                                  </span>
                                  <span className="truncate">{playoffMeta.label}</span>
                                </div>
                              )}
                              {/* Top Stack: Time on top, Category & Division underneath */}
                              <div className="flex flex-col gap-0.5">
                                <div
                                  className="flex items-center gap-1 font-mono-num text-[9.5px] font-semibold whitespace-nowrap leading-tight"
                                  style={{ color: cardColors.accentTextColor }}
                                >
                                  {it.is_locked && <Lock className="h-2.5 w-2.5 shrink-0" />}
                                  <span>
                                    {formatDisplayTime(startMs)}–{formatDisplayTime(endMs)}
                                  </span>
                                </div>
                                <span
                                  className={`text-[10.5px] font-bold break-words leading-tight ${
                                    isDone ? 'text-[#3F4557]' : 'text-[#272838]'
                                  }`}
                                >
                                  {catDivLabel}
                                </span>
                              </div>

                              {/* Sub-line: Match #, Pool/Stage, Best-of-N, Status & Duration */}
                              <div className="flex items-start justify-between gap-1 text-[9.5px] text-[#464C5E] font-mono-num leading-tight">
                                <span className="break-words min-w-0">
                                  #{m.match_number}
                                  {stagePool ? ` · ${stagePool}` : ''}
                                </span>
                                <span
                                  className="inline-flex items-center gap-0.5 shrink-0 font-semibold whitespace-nowrap"
                                  style={{ color: cardColors.accentTextColor }}
                                >
                                  {isDone && <Check className="h-2.5 w-2.5 shrink-0" />}
                                  {m.status !== 'Upcoming' ? `${m.status} · ` : ''}
                                  {durationMin}m
                                </span>
                              </div>

                              {/* Live / Recorded Score & Multi-Game Series Detail */}
                              {(m.games.length > 0 || m.status === 'In Progress' || bestOf > 1) && (
                                <div
                                  className="text-[9.5px] font-semibold font-mono-num leading-tight break-words"
                                  style={{ color: cardColors.accentTextColor }}
                                >
                                  {m.games.length > 0
                                    ? bestOf > 1
                                      ? `Games (${m.games.length}/${bestOf}): ${m.games
                                          .map((g) => `${g.score_a}–${g.score_b}`)
                                          .join(' · ')}`
                                      : `Score: ${m.games
                                          .map((g) => `${g.score_a}–${g.score_b}`)
                                          .join(' · ')}`
                                    : m.status === 'In Progress'
                                      ? 'Score: 0–0'
                                      : `Up to ${bestOf} games · to ${targetScore} (first to ${Math.ceil(bestOf / 2)} wins)`}
                                </div>
                              )}

                              {/* Full Matchup Details (Side A & Side B — Full Names) */}
                              <div className="pt-0.5 flex flex-col text-[10.5px] leading-[1.2] space-y-0.5">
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

                              {/* Conflict Flag Indicator (auto-clears when resolved) */}
                              {hasFlags && (() => {
                                const isAccepted = isValidatedFlagOverride(it.override_reason);
                                return (
                                  <div
                                    title={
                                      isAccepted
                                        ? `${flags.join(', ')} (accepted — right-click card to undo)`
                                        : `${flags.join(', ')} — right-click card to accept, or click to inspect`
                                    }
                                    className={`flex items-start gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-none ${
                                      isAccepted
                                        ? 'text-[#127475] bg-[#E4FFE6] border border-[#127475]/25'
                                        : 'text-amber-900 bg-amber-200/90'
                                    }`}
                                  >
                                    {isAccepted ? (
                                      <CheckCircle2 className="h-2.5 w-2.5 mt-0.5 shrink-0 text-[#127475]" />
                                    ) : (
                                      <AlertTriangle className="h-2.5 w-2.5 mt-0.5 shrink-0 text-amber-700" />
                                    )}
                                    <span className="break-words min-w-0">
                                      {flags.join(', ')}
                                      {isAccepted ? ' · OK' : ''}
                                    </span>
                                  </div>
                                );
                              })()}
                            </div>

                            {/* Bottom Resize Handle to Extend/Shorten Time */}
                            <div
                              data-resize-handle="true"
                              onPointerDown={(e) => startPointerResize(e, it)}
                              title="Drag bottom edge to extend or shorten match duration"
                              className="no-print absolute bottom-0 inset-x-0 h-2.5 cursor-ns-resize flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity touch-none"
                            >
                              <span className="inline-flex items-center justify-center bg-[#272838]/25 px-2 h-1 rounded-none">
                                <GripHorizontal className="h-2.5 w-2.5 text-[#272838]/80" />
                              </span>
                            </div>
                          </div>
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
                    const heightPx = Math.max(32, timeToY(bEndMs) - topPx);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => openEditAwardModal(b)}
                        style={{
                          top: `${topPx + 1}px`,
                          height: `${heightPx - 2}px`,
                          left: '76px',
                          right: '4px',
                        }}
                        className="absolute z-[12] rounded-none border border-[#127475]/45 border-l-4 border-l-[#127475] bg-[#E4FFE6]/95 px-3 py-1 text-left text-[11px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer flex items-center justify-between gap-2 overflow-hidden shadow-xs"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                          <Award className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{b.label || b.block_type}</span>
                          <span className="text-[10px] font-bold uppercase tracking-wider border-l border-[#127475]/30 pl-2 shrink-0">
                            All Courts
                          </span>
                        </span>
                        <span className="font-mono-num text-[10px] shrink-0">
                          {formatDisplayTime(bStartMs)}–{formatDisplayTime(bEndMs)}
                        </span>
                      </button>
                    );
                  })}
                {dayScheduleItems.length === 0 && !dragPreview && (
                  <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center z-[4] px-4">
                    <div className="rounded-[12px] border border-dashed border-[#CBE9D3] bg-white/90 px-4 py-2.5 text-center text-xs text-[#565A70] shadow-xs">
                      Drag an unscheduled match from above onto any court &amp; time slot, or click{' '}
                      <strong>Auto-Schedule</strong>.
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
          </>
        )}
      </section>

      {/* Edit Schedule Item Modal */}
      {editingItem && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]">
            {(() => {
              const editMatch = matchMap.get(editingItem.match_id);
              const editBestOf =
                editMatch?.match_format?.best_of ?? editMatch?.event?.match_format?.best_of ?? 1;
              const editTargetScore =
                editMatch?.match_format?.target_score ??
                editMatch?.event?.match_format?.target_score ??
                11;
              const editSA = editMatch
                ? resolveMatchSide(editMatch.participantA, poolMap, matchMap, true)
                : null;
              const editSB = editMatch
                ? resolveMatchSide(editMatch.participantB, poolMap, matchMap, true)
                : null;
              return (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
                      Edit match #{editMatch?.match_number} slot
                    </h3>
                    <span className="font-mono-num text-xs font-semibold text-[#127475]">
                      {editBestOf > 1 ? `Best of ${editBestOf} · ` : ''}
                      {editDurationMin} min
                    </span>
                  </div>
                  {editBestOf > 1 && (
                    <div className="text-[11px] font-semibold text-[#127475]">
                      Championship Series · Up to {editBestOf} games to {editTargetScore} (first to{' '}
                      {Math.ceil(editBestOf / 2)} wins)
                    </div>
                  )}
                  {editSA && editSB && (
                    <div className="text-xs text-[#565A70] flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[#272838]">
                        <EntryPlayers
                          names={editSA.names}
                          isPlaceholder={editSA.isPlaceholder}
                          layout="inline"
                          tone="light"
                        />
                      </span>
                      <span>vs</span>
                      <span className="font-semibold text-[#272838]">
                        <EntryPlayers
                          names={editSB.names}
                          isPlaceholder={editSB.isPlaceholder}
                          layout="inline"
                          tone="light"
                        />
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#565A70] mb-1">Court</label>
                <select
                  value={editCourtId}
                  onChange={(e) => setEditCourtId(e.target.value)}
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
                >
                  {activeCourts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Start Time</label>
                  <input
                    type="time"
                    value={editStartTime}
                    onChange={(e) => handleEditStartChange(e.target.value)}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-2.5 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">End Time</label>
                  <input
                    type="time"
                    value={editEndTime}
                    onChange={(e) => handleEditEndChange(e.target.value)}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-2.5 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Duration (m)</label>
                  <input
                    type="number"
                    min={MIN_DURATION_MINUTES}
                    step={5}
                    value={editDurationMin}
                    onChange={(e) => handleEditDurationChange(Number(e.target.value))}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-2.5 font-mono-num"
                  />
                </div>
              </div>

              {/* Live Rule-Check Preview */}
              <div
                className={`rounded-[10px] px-3 py-2 text-xs border space-y-1.5 ${
                  modalRulePreview.length > 0
                    ? modalRulePreview.some((d) => d.severity === 'error')
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-[#E4FFE6]/75 border-[#CBE9D3] text-[#127475]'
                }`}
              >
                {modalRulePreview.length > 0 ? (
                  <>
                    <div className="font-semibold flex items-center gap-2">
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 ${
                          modalRulePreview.some((d) => d.severity === 'error')
                            ? 'text-red-600'
                            : 'text-amber-600'
                        }`}
                      />
                      <span>
                        Rule warning: {modalRulePreview.map((d) => d.label).join(', ')}
                      </span>
                    </div>
                    <ul className="pl-6 list-disc space-y-0.5 text-[11px] font-normal leading-snug">
                      {modalRulePreview.flatMap((d) =>
                        d.reasons.map((reason) => (
                          <li key={`${d.kind}-${reason}`}>{reason}</li>
                        ))
                      )}
                    </ul>
                  </>
                ) : (
                  <div className="font-semibold flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#127475]" />
                    <span>Conflict-free slot</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-[#565A70] mb-1">
                  Override Reason
                </label>
                <input
                  type="text"
                  value={editOverrideReason}
                  onChange={(e) => setEditOverrideReason(e.target.value)}
                  placeholder="Optional note"
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3"
                />
              </div>

              <label className="inline-flex items-center gap-2 font-medium cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editLocked}
                  onChange={(e) => setEditLocked(e.target.checked)}
                  className="h-4 w-4 accent-[#127475]"
                />
                Lock slot
              </label>
            </div>

            {(() => {
              const editMatch = matchMap.get(editingItem.match_id);
              const canResetMatch = Boolean(editMatch && hasMatchProgress(editMatch));
              const canEndMatch = Boolean(
                isSuperAdmin &&
                  editMatch &&
                  !['Completed', 'Cancelled', 'Forfeited'].includes(editMatch.status)
              );
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUnscheduleItem(editingItem)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] px-3 text-xs font-semibold text-[#565A70] hover:border-[#127475] hover:text-[#127475] cursor-pointer disabled:opacity-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      Unschedule
                    </button>
                    {canEndMatch && editMatch && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEndMatchModal(editMatch)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#272838] px-3 text-xs font-semibold text-[#E4FF1A] hover:brightness-110 cursor-pointer disabled:opacity-50"
                      >
                        <StopCircle className="h-3.5 w-3.5" />
                        End match
                      </button>
                    )}
                    {canResetMatch && editMatch ? (
                      confirmResetMatchId === editMatch.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-[#B91C1C]">Reset?</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResetSingleMatch(editMatch)}
                            className="h-8 rounded-[8px] bg-[#B91C1C] px-2.5 text-[11px] font-semibold text-white hover:bg-[#991B1B] cursor-pointer disabled:opacity-50"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmResetMatchId(null)}
                            className="h-8 rounded-[8px] border border-[#CBE9D3] px-2.5 text-[11px] font-semibold text-[#272838] cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmResetMatchId(editMatch.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#FCA5A5] px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset game progress
                        </button>
                      )
                    ) : null}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmResetMatchId(null);
                        setEditingItem(null);
                      }}
                      className="h-9 rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={saveScheduleEdit}
                      className="h-9 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
                    >
                      Save Slot
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Set / Edit Awarding Ceremony Time Modal */}
      {awardModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveAwardBlock}
            className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]"
          >
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Awarding time
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#565A70] mb-1">Ceremony Title</label>
                <input
                  type="text"
                  required
                  value={awardModal.label}
                  onChange={(e) => setAwardModal({ ...awardModal, label: e.target.value })}
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={awardModal.date}
                    onChange={(e) => setAwardModal({ ...awardModal, date: e.target.value })}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Start Time</label>
                  <input
                    type="time"
                    required
                    value={awardModal.time}
                    onChange={(e) => setAwardModal({ ...awardModal, time: e.target.value })}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Duration (min)</label>
                  <input
                    type="number"
                    min={5}
                    value={awardModal.durationMin}
                    onChange={(e) =>
                      setAwardModal({ ...awardModal, durationMin: Number(e.target.value) })
                    }
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">Court / Area</label>
                  <select
                    value={awardModal.courtId}
                    onChange={(e) => setAwardModal({ ...awardModal, courtId: e.target.value })}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
                  >
                    <option value="">All Courts</option>
                    {courts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#565A70] mb-1">Division</label>
                <select
                  value={awardModal.eventId}
                  onChange={(e) => setAwardModal({ ...awardModal, eventId: e.target.value })}
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
                >
                  <option value="">All Divisions</option>
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-2">
              {awardModal.id ? (
                <button
                  type="button"
                  onClick={() => deleteAwardBlock(awardModal.id!)}
                  className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#FCA5A5] px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAwardModal(null)}
                  className="h-9 rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      {/* Clear Schedule (Keep Drafts) Confirmation Modal */}
      {confirmClearOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]">
            <div className="space-y-1.5">
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                Clear schedule grid?
              </h3>
              <p className="text-xs text-[#565A70] leading-relaxed">
                This starts a fresh empty grid with all matches returned to{' '}
                <strong>Unscheduled Matches</strong> so you can drag them manually or run{' '}
                <strong>Auto-Schedule</strong> again. All saved drafts (including the current
                version), awarding blocks, draws, and match progress stay safe.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="h-9 rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleClearScheduleKeepDrafts()}
                className="h-9 rounded-[10px] bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                Clear &amp; Keep Drafts
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Schedule Confirmation Modal */}
      {confirmResetOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]">
            <div className="space-y-1.5">
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                Reset schedule?
              </h3>
              <p className="text-xs text-[#565A70] leading-relaxed">
                This clears all scheduled match slots, awarding blocks, and schedule versions, and
                resets all game progress (scores, statuses, winners, umpire assignments, player
                calls, signatures, challenges, resolved playoff slots, standings, and awards) back
                to Upcoming. Your draws, pools, and player entries will remain intact.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="h-9 rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleResetSchedule}
                className="h-9 rounded-[10px] bg-[#B91C1C] px-4 text-xs font-semibold text-white hover:bg-[#991B1B] cursor-pointer disabled:opacity-50"
              >
                Reset Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Schedule With Existing Match Progress Modal */}
      {pendingAutoSchedule && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3] shadow-2xl">
            <div className="space-y-1.5">
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                Matches already in progress
              </h3>
              <p className="text-xs text-[#565A70] leading-relaxed">
                {matchesWithProgressCount} match
                {matchesWithProgressCount === 1 ? ' has' : 'es have'} recorded progress (scores,
                statuses, winners, umpire assignments, or calls). Do you want to reset all game
                progress back to Upcoming when generating the new schedule, or keep existing
                results in a new draft?
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const pending = pendingAutoSchedule;
                  setPendingAutoSchedule(null);
                  void handleAutoSchedule(pending.overrideSettings, pending.overridePreschedule, {
                    progressMode: 'reset',
                  });
                }}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#B91C1C] px-4 text-xs font-semibold text-white hover:bg-[#991B1B] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Progress &amp; Re-Schedule
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const pending = pendingAutoSchedule;
                  setPendingAutoSchedule(null);
                  void handleAutoSchedule(pending.overrideSettings, pending.overridePreschedule, {
                    progressMode: 'keep',
                  });
                }}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] hover:brightness-95 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Keep Progress &amp; New Draft
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingAutoSchedule(null);
                  void refreshActiveTournament();
                }}
                className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold text-[#272838] hover:bg-[#F8FDF9] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Player Conflict & Rest Constraints Modal */}
      {constraintsOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]">
            <div className="space-y-1">
              <div className="label-caps text-[#127475]">Auto-Schedule &amp; Live Checks</div>
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                Player Conflict &amp; Rest Constraints
              </h3>
              <p className="text-xs text-[#565A70]">
                All active courts are filled automatically so no court stays empty. Configure player rest and overlap rules below.
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <label className="flex items-start gap-2.5 rounded-[12px] border border-[#CBE9D3] bg-[#F8FDF9] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftPreventSimultaneous}
                  onChange={(e) => setDraftPreventSimultaneous(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#127475]"
                />
                <span>
                  <strong className="block text-[#272838]">No simultaneous matches</strong>
                  <span className="text-[11px] text-[#565A70]">
                    Prevent any player from being booked on two courts or in different categories at the same time.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-[12px] border border-[#CBE9D3] bg-[#F8FDF9] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftPreventThreeConsecutive}
                  onChange={(e) => setDraftPreventThreeConsecutive(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#127475]"
                />
                <span>
                  <strong className="block text-[#272838]">No 3 consecutive games per pair</strong>
                  <span className="text-[11px] text-[#565A70]">
                    Ensure each pair (or singles player) gets a full rest break after 2 consecutive matches instead of playing 3 or more in a row.
                  </span>
                </span>
              </label>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">
                    Min Rest (min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draftMinRest}
                    onChange={(e) => setDraftMinRest(Number(e.target.value))}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">
                    Transfer (min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draftTransferMin}
                    onChange={(e) => setDraftTransferMin(Number(e.target.value))}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#565A70] mb-1">
                    Max Wait (min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draftMaxWait}
                    onChange={(e) => setDraftMaxWait(Number(e.target.value))}
                    className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 font-mono-num"
                  />
                </div>
              </div>

              <div className="rounded-[10px] bg-[#E4FFE6]/70 border border-[#CBE9D3] px-3 py-2 text-[11px] text-[#272838]">
                Same-court gap: <strong className="font-mono-num">{Math.max(0, draftMinRest)}m</strong> ·
                Cross-court gap:{' '}
                <strong className="font-mono-num">
                  {Math.max(0, draftMinRest) + Math.max(0, draftTransferMin)}m
                </strong>{' '}
                · Max wait (incl. other matches &amp; transfer/gap):{' '}
                <strong className="font-mono-num">{Math.max(0, draftMaxWait)}m</strong>
                {draftPreventThreeConsecutive && (
                  <>
                    {' '}
                    · Break after 2 consecutive (per pair):{' '}
                    <strong className="font-mono-num">
                      {Math.round(
                        getConsecutiveBreakMs(
                          Math.max(0, draftMinRest) * 60_000,
                          Math.max(0, draftTransferMin) * 60_000
                        ) / 60_000
                      )}
                      m
                    </strong>
                  </>
                )}
              </div>

              <div className="rounded-[10px] bg-[#F8FDF9] border border-[#CBE9D3] px-3 py-2.5 space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#127475]">
                  Auto-Schedule Rule Priority (Highest → Lowest)
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-[#565A70]">
                  {SCHEDULE_RULE_HIERARCHY.map((rule) => (
                    <li key={rule} className="leading-snug">
                      {rule}
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConstraintsOpen(false)}
                className="h-9 rounded-[10px] border border-[#CBE9D3] px-3.5 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveConstraints(false)}
                className="h-9 rounded-[10px] border border-[#272838] bg-white px-3.5 text-xs font-semibold text-[#272838] hover:bg-[#F8FDF9] cursor-pointer disabled:opacity-50"
              >
                Save Only
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveConstraints(true)}
                className="h-9 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
              >
                Save &amp; Auto-Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Landscape Print Sheet (rendered during native browser print) */}
      {activeCourts.length > 0 && filteredScheduleItems.length > 0 && (
        <div className="print-only space-y-4 text-[#272838]">
          <div className="flex items-end justify-between gap-4 border-b-2 border-[#272838] pb-2">
            <div>
              <h1 className="font-display text-lg font-bold tracking-tight">
                {activeTournament?.name ?? 'Tournament'} — Court Schedule
              </h1>
              <p className="text-[11px] text-[#565A70]">
                {activeTournament?.venue_name || activeTournament?.venue_address || 'Venue TBA'}
                {activeScheduleVersion
                  ? ` · v${activeScheduleVersion.version_number} (${activeScheduleVersion.status})`
                  : ''}
              </p>
            </div>
            <span className="text-[11px] text-[#565A70]">
              Printed {new Date().toLocaleDateString()}
            </span>
          </div>

          {visibleLegendEvents.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px]">
              {visibleLegendEvents.map((ev) => (
                <span key={ev.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full inline-block"
                    style={{ backgroundColor: ev.calendar_color || '#0EA5E9' }}
                  />
                  <span className="font-semibold">
                    {[ev.category?.name, ev.division?.name].filter(Boolean).join(' · ') ||
                      ev.label}
                  </span>
                </span>
              ))}
            </div>
          )}

          {printableDays.map((day) => (
            <div key={day.dateStr} className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h2 className="text-xs font-bold">{day.dateLabel}</h2>
                <span className="text-[10.5px] text-[#565A70]">
                  {day.itemsCount} match{day.itemsCount === 1 ? '' : 'es'}
                </span>
              </div>
              {day.blocks.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  {day.blocks.map((b) => {
                    const courtLabel = b.court_id
                      ? (courts.find((c) => c.id === b.court_id)?.name ?? 'Court')
                      : 'All Courts';
                    return (
                      <span
                        key={b.id}
                        className="rounded border border-[#CBE9D3] bg-[#E4FFE6] px-2 py-0.5 font-semibold"
                      >
                        {b.label || b.block_type} ·{' '}
                        {formatDisplayTime(new Date(b.starts_at).getTime())}–
                        {formatDisplayTime(new Date(b.ends_at).getTime())} · {courtLabel}
                      </span>
                    );
                  })}
                </div>
              )}
              <table className="w-full border-collapse table-fixed text-[10.5px]">
                <thead>
                  <tr className="bg-[#272838] text-white">
                    <th className="w-[70px] border border-[#3B3C55] px-2 py-1.5 text-left font-mono-num">
                      Time
                    </th>
                    {activeCourts.map((c) => (
                      <th
                        key={c.id}
                        className="border border-[#3B3C55] px-2 py-1.5 text-left"
                      >
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {day.timeRows.map(({ startMs, courtMap }) => (
                    <tr key={startMs} className="print-break-inside-avoid">
                      <td className="border border-[#CBE9D3] bg-[#F8FDF9] px-2 py-1.5 font-mono-num font-bold align-top">
                        {formatDisplayTime(startMs)}
                      </td>
                      {activeCourts.map((court) => {
                        const cellItems = courtMap.get(court.id) ?? [];
                        return (
                          <td
                            key={court.id}
                            className="border border-[#CBE9D3] p-1 align-top"
                          >
                            {cellItems.length === 0 ? (
                              <span className="text-[#A9ABC2]">—</span>
                            ) : (
                              <div className="space-y-1">
                                {cellItems.map((it) => {
                                  const m = matchMap.get(it.match_id);
                                  if (!m) return null;
                                  const sMs = new Date(it.planned_start_at).getTime();
                                  const eMs = new Date(it.planned_end_at).getTime();
                                  const isDone =
                                    m.status === 'Completed' || m.status === 'Forfeited';
                                  const eventColor = m.event?.calendar_color || '#0EA5E9';
                                  const cardColors = getEventSurfaceColors(
                                    eventColor,
                                    false,
                                    isDone
                                  );
                                  const catDiv =
                                    [m.event?.category?.name, m.event?.division?.name]
                                      .filter(Boolean)
                                      .join(' · ') ||
                                    m.event?.label ||
                                    'Event';
                                  const isSeriesGame =
                                    seriesEventIds.has(m.event_id) && m.stage === 'Gold';
                                  const stageLabel = isSeriesGame
                                    ? `Game ${m.round_number}/5`
                                    : m.stage === 'Round Robin'
                                      ? 'RR'
                                      : m.stage;
                                  const sA = resolveMatchSide(
                                    m.participantA,
                                    poolMap,
                                    matchMap,
                                    true
                                  );
                                  const sB = resolveMatchSide(
                                    m.participantB,
                                    poolMap,
                                    matchMap,
                                    true
                                  );
                                  const playoffMeta = getPlayoffStageMeta(m.stage, {
                                    isSeriesGame,
                                    roundNumber: m.round_number,
                                  });
                                  return (
                                    <div
                                      key={it.id}
                                      className="border px-1.5 py-1 print-break-inside-avoid overflow-hidden"
                                      style={{
                                        backgroundColor: cardColors.backgroundColor,
                                        borderColor: cardColors.borderColor,
                                        borderLeftWidth: '4px',
                                        borderLeftColor: cardColors.bandColor,
                                      }}
                                    >
                                      {playoffMeta && (
                                        <div
                                          style={{
                                            borderBottomColor: cardColors.borderColor,
                                            color: cardColors.accentTextColor,
                                          }}
                                          className="mb-0.5 border-b pb-[1.5px] flex items-center gap-1 text-[8px] font-extrabold uppercase tracking-[0.06em] leading-tight"
                                        >
                                          <span className="text-[9.5px] leading-none shrink-0" aria-hidden="true">
                                            {playoffMeta.emoji}
                                          </span>
                                          <span className="truncate">{playoffMeta.label}</span>
                                        </div>
                                      )}
                                      <div className="flex flex-col gap-0.5">
                                        <div className="flex items-center justify-between gap-1">
                                          <span
                                            className="font-mono-num text-[9px] font-semibold leading-tight"
                                            style={{ color: cardColors.accentTextColor }}
                                          >
                                            {formatDisplayTime(sMs)}–{formatDisplayTime(eMs)}
                                          </span>
                                          {isDone && (
                                            <span className="inline-flex items-center gap-0.5 text-[8px] font-bold text-[#373D4F] shrink-0">
                                              <Check className="h-2.5 w-2.5 shrink-0" />
                                              {m.status === 'Forfeited' ? 'Forfeited' : 'Final'}
                                            </span>
                                          )}
                                        </div>
                                        <span
                                          className={`font-bold text-[10px] leading-tight ${
                                            isDone ? 'text-[#3F4557]' : 'text-[#272838]'
                                          }`}
                                        >
                                          {catDiv}
                                        </span>
                                      </div>
                                      <div className="text-[9px] text-[#565A70]">
                                        {[
                                          `#${m.match_number}`,
                                          m.pool?.name,
                                          stageLabel,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </div>
                                      <div className="text-[10px] font-semibold leading-tight mt-0.5">
                                        {sA.names.join(' / ')}
                                      </div>
                                      <div className="text-[10px] text-[#565A70] leading-tight">
                                        vs {sB.names.join(' / ')}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* Print Preview & Download Modal (shown when preview iframe blocks native window.print()) */}
      {printModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-[20px] bg-white border border-[#CBE9D3] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#CBE9D3] bg-[#F8FDF9] px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-bold text-[#272838]">
                  Printable Court Schedule
                </h3>
                <p className="text-xs text-[#565A70]">
                  {printBlockedNotice
                    ? 'This embedded preview blocks browser print popups. Download the printable sheet below or press Print in a standalone tab.'
                    : 'Review your formatted Court × Time sheet before printing or saving as PDF.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {scheduleDates.length > 1 && (
                  <div className="inline-flex rounded-[9px] bg-[#E4FFE6] p-0.5 border border-[#CBE9D3] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPrintScope('day')}
                      className={`h-7 rounded-[7px] px-2.5 font-semibold cursor-pointer ${
                        printScope === 'day'
                          ? 'bg-[#272838] text-[#E4FF1A]'
                          : 'text-[#272838]'
                      }`}
                    >
                      Selected Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintScope('all')}
                      className={`h-7 rounded-[7px] px-2.5 font-semibold cursor-pointer ${
                        printScope === 'all'
                          ? 'bg-[#272838] text-[#E4FF1A]'
                          : 'text-[#272838]'
                      }`}
                    >
                      All Days ({scheduleDates.length})
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleDownloadPrintableHtml}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Printable Sheet (.html)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ok = attemptNativePrint();
                    if (!ok) {
                      setNotice(
                        'Browser print dialog is blocked in this embedded preview frame. Use "Download Printable Sheet (.html)" and open the file to print or save as PDF.'
                      );
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#272838] px-3.5 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPrintModalOpen(false)}
                  aria-label="Close print preview"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#CBE9D3] bg-white text-[#272838] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="overflow-auto p-5 space-y-4">
              {printableDays.map((day) => (
                <div key={day.dateStr} className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <h4 className="text-sm font-bold text-[#272838]">{day.dateLabel}</h4>
                    <span className="text-xs text-[#565A70]">
                      {day.itemsCount} match{day.itemsCount === 1 ? '' : 'es'}
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-[#CBE9D3] rounded-[12px]">
                    <table className="w-full min-w-[680px] border-collapse table-fixed text-xs">
                      <thead>
                        <tr className="bg-[#272838] text-white">
                          <th className="w-[74px] border border-[#3B3C55] px-2.5 py-2 text-left font-mono-num">
                            Time
                          </th>
                          {activeCourts.map((c) => (
                            <th
                              key={c.id}
                              className="border border-[#3B3C55] px-2.5 py-2 text-left"
                            >
                              {c.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {day.timeRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={activeCourts.length + 1}
                              className="px-4 py-6 text-center text-[#565A70]"
                            >
                              No scheduled matches for this date.
                            </td>
                          </tr>
                        ) : (
                          day.timeRows.map(({ startMs, courtMap }) => (
                            <tr key={startMs}>
                              <td className="border border-[#CBE9D3] bg-[#F8FDF9] px-2.5 py-2 font-mono-num font-bold align-top">
                                {formatDisplayTime(startMs)}
                              </td>
                              {activeCourts.map((court) => {
                                const cellItems = courtMap.get(court.id) ?? [];
                                return (
                                  <td
                                    key={court.id}
                                    className="border border-[#CBE9D3] p-1.5 align-top"
                                  >
                                    {cellItems.length === 0 ? (
                                      <span className="text-[#A9ABC2]">—</span>
                                    ) : (
                                      <div className="space-y-1.5">
                                        {cellItems.map((it) => {
                                          const m = matchMap.get(it.match_id);
                                          if (!m) return null;
                                          const sMs = new Date(it.planned_start_at).getTime();
                                          const eMs = new Date(it.planned_end_at).getTime();
                                          const isDone =
                                            m.status === 'Completed' || m.status === 'Forfeited';
                                          const eventColor = m.event?.calendar_color || '#0EA5E9';
                                          const cardColors = getEventSurfaceColors(
                                            eventColor,
                                            false,
                                            isDone
                                          );
                                          const catDiv =
                                            [m.event?.category?.name, m.event?.division?.name]
                                              .filter(Boolean)
                                              .join(' · ') ||
                                            m.event?.label ||
                                            'Event';
                                          const isSeriesGame =
                                            seriesEventIds.has(m.event_id) && m.stage === 'Gold';
                                          const stageLabel = isSeriesGame
                                            ? `Game ${m.round_number}/5`
                                            : m.stage === 'Round Robin'
                                              ? 'RR'
                                              : m.stage;
                                          const sA = resolveMatchSide(
                                            m.participantA,
                                            poolMap,
                                            matchMap,
                                            true
                                          );
                                          const sB = resolveMatchSide(
                                            m.participantB,
                                            poolMap,
                                            matchMap,
                                            true
                                          );
                                          const playoffMeta = getPlayoffStageMeta(m.stage, {
                                            isSeriesGame,
                                            roundNumber: m.round_number,
                                          });
                                          return (
                                            <div
                                              key={it.id}
                                              className="border px-2 py-1 overflow-hidden"
                                              style={{
                                                backgroundColor: cardColors.backgroundColor,
                                                borderColor: cardColors.borderColor,
                                                borderLeftWidth: '4px',
                                                borderLeftColor: cardColors.bandColor,
                                              }}
                                            >
                                              {playoffMeta && (
                                                <div
                                                  style={{
                                                    borderBottomColor: cardColors.borderColor,
                                                    color: cardColors.accentTextColor,
                                                  }}
                                                  className="mb-0.5 border-b pb-[2px] flex items-center gap-1 text-[8.5px] font-extrabold uppercase tracking-[0.06em] leading-tight"
                                                >
                                                  <span className="text-[10px] leading-none shrink-0" aria-hidden="true">
                                                    {playoffMeta.emoji}
                                                  </span>
                                                  <span className="truncate">{playoffMeta.label}</span>
                                                </div>
                                              )}
                                              <div className="flex flex-col gap-0.5">
                                                <div className="flex items-center justify-between gap-1">
                                                  <span
                                                    className="font-mono-num text-[9.5px] font-semibold leading-tight"
                                                    style={{ color: cardColors.accentTextColor }}
                                                  >
                                                    {formatDisplayTime(sMs)}–
                                                    {formatDisplayTime(eMs)}
                                                  </span>
                                                  {isDone && (
                                                    <span className="inline-flex items-center gap-0.5 text-[8.5px] font-bold text-[#373D4F] shrink-0">
                                                      <Check className="h-2.5 w-2.5 shrink-0" />
                                                      {m.status === 'Forfeited'
                                                        ? 'Forfeited'
                                                        : 'Final'}
                                                    </span>
                                                  )}
                                                </div>
                                                <span
                                                  className={`font-bold text-[11px] leading-tight ${
                                                    isDone ? 'text-[#3F4557]' : 'text-[#272838]'
                                                  }`}
                                                >
                                                  {catDiv}
                                                </span>
                                              </div>
                                              <div className="text-[9.5px] text-[#565A70]">
                                                {[
                                                  `#${m.match_number}`,
                                                  m.pool?.name,
                                                  stageLabel,
                                                ]
                                                  .filter(Boolean)
                                                  .join(' · ')}
                                              </div>
                                              <div className="text-[11px] font-semibold leading-tight mt-0.5">
                                                {sA.names.join(' / ')}
                                              </div>
                                              <div className="text-[11px] text-[#565A70] leading-tight">
                                                vs {sB.names.join(' / ')}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <PrescheduleModal
        open={prescheduleOpen}
        onClose={() => setPrescheduleOpen(false)}
        tournament={activeTournament}
        events={events}
        categories={categories}
        courts={courts}
        pools={pools}
        matches={matches}
        existingScheduleItems={effectiveScheduleItems}
        initialConfig={activePrescheduleConfig}
        busy={busy}
        onSaveConfig={handleSavePreschedule}
      />

      {cardContextMenu && (() => {
        const liveItem =
          effectiveScheduleItems.find((it) => it.id === cardContextMenu.item.id) ??
          cardContextMenu.item;
        const liveMatch = matchMap.get(liveItem.match_id);
        const canResetMatch = Boolean(liveMatch && hasMatchProgress(liveMatch));
        const liveFlags = liveFlagsById.get(liveItem.id) ?? cardContextMenu.flags;
        const isAccepted = isValidatedFlagOverride(liveItem.override_reason);
        const startMs = new Date(liveItem.planned_start_at).getTime();
        const endMs = new Date(liveItem.planned_end_at).getTime();
        return (
          <div
            ref={cardContextMenuRef}
            role="menu"
            style={{ left: `${cardContextMenu.x}px`, top: `${cardContextMenu.y}px` }}
            onContextMenu={(e) => e.preventDefault()}
            className="no-print fixed z-50 w-[236px] rounded-[14px] border border-[#CBE9D3] bg-white shadow-2xl overflow-hidden text-xs text-[#272838]"
          >
            <div className="px-3 py-2 border-b border-[#E4FFE6] bg-[#F8FDF9] space-y-0.5">
              <div className="font-mono-num font-bold text-[11px] text-[#272838]">
                Match #{cardContextMenu.matchNumber} · {cardContextMenu.courtName}
              </div>
              <div className="font-mono-num text-[10px] text-[#565A70]">
                {formatDisplayTime(startMs)}–{formatDisplayTime(endMs)}
              </div>
              {liveFlags.length > 0 && (
                <div
                  className={`text-[10px] font-semibold truncate pt-0.5 ${
                    isAccepted ? 'text-[#127475]' : 'text-amber-700'
                  }`}
                >
                  {liveFlags.join(', ')}
                  {isAccepted ? ' · Accepted' : ''}
                </div>
              )}
            </div>
            <div className="p-1.5 space-y-0.5">
              {liveFlags.length > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCardContextMenu(null);
                    void handleToggleAcceptFlag(liveItem, !isAccepted);
                  }}
                  className={`w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-semibold cursor-pointer transition-colors ${
                    isAccepted
                      ? 'text-amber-800 hover:bg-amber-50'
                      : 'text-[#127475] hover:bg-[#E4FFE6]'
                  }`}
                >
                  {isAccepted ? (
                    <>
                      <Undo2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Undo accepted flag{liveFlags.length > 1 ? 's' : ''}</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Accept flag{liveFlags.length > 1 ? 's' : ''}</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCardContextMenu(null);
                  openScheduleEdit(liveItem);
                }}
                className="w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-medium text-[#272838] hover:bg-[#F8FDF9] cursor-pointer transition-colors"
              >
                <Edit3 className="h-3.5 w-3.5 text-[#127475] shrink-0" />
                <span>{liveFlags.length > 0 ? 'Inspect & Edit slot' : 'Edit slot'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCardContextMenu(null);
                  void commitScheduleItemChange(liveItem.id, { is_locked: !liveItem.is_locked });
                }}
                className="w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-medium text-[#272838] hover:bg-[#F8FDF9] cursor-pointer transition-colors"
              >
                {liveItem.is_locked ? (
                  <>
                    <Unlock className="h-3.5 w-3.5 text-[#565A70] shrink-0" />
                    <span>Unlock slot</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5 text-[#565A70] shrink-0" />
                    <span>Lock slot</span>
                  </>
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCardContextMenu(null);
                  void handleUnscheduleItem(liveItem);
                }}
                className="w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-medium text-[#565A70] hover:bg-[#F8FDF9] hover:text-[#127475] cursor-pointer transition-colors"
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" />
                <span>Unschedule match</span>
              </button>
              {isSuperAdmin &&
                liveMatch &&
                !['Completed', 'Cancelled', 'Forfeited'].includes(liveMatch.status) && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    onClick={() => openEndMatchModal(liveMatch)}
                    className="w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-semibold text-[#127475] hover:bg-[#E4FFE6] cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <StopCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>End match</span>
                  </button>
                )}
              {canResetMatch && liveMatch && (
                <div className="mt-1 border-t border-[#E4FFE6] pt-1">
                  {confirmResetMatchId === liveMatch.id ? (
                    <div className="flex items-center justify-between gap-1.5 rounded-[9px] bg-[#FEF2F2] px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-[#B91C1C]">
                        Reset progress?
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResetSingleMatch(liveMatch)}
                          className="rounded-[6px] bg-[#B91C1C] px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-[#991B1B] cursor-pointer disabled:opacity-50"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResetMatchId(null)}
                          className="rounded-[6px] border border-[#FCA5A5] bg-white px-2 py-1 text-[10.5px] font-semibold text-[#272838] cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busy}
                      onClick={() => setConfirmResetMatchId(liveMatch.id)}
                      className="w-full flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      <span>Reset game progress</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {endMatchModal &&
        isSuperAdmin &&
        (() => {
          const m = endMatchModal.match;
          const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
          const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
          const courtName = courts.find((c) => c.id === m.court_id)?.name ?? 'Unassigned Court';
          const catDivLabel =
            [m.event?.category?.name, m.event?.division?.name].filter(Boolean).join(' · ') ||
            m.event?.label ||
            'Event';
          const priorGames = m.games
            .filter((g) => g.game_number !== endMatchModal.gameNumber)
            .sort((a, b) => a.game_number - b.game_number);
          const bestOf = m.match_format?.best_of ?? m.event?.match_format?.best_of ?? 1;

          return (
            <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
              <form
                onSubmit={handleConfirmEndMatch}
                className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3] shadow-2xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                      End match #{m.match_number}
                    </h3>
                    <div className="text-[11px] font-medium text-[#565A70]">
                      {courtName} · {catDivLabel} · {m.status}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setEndMatchModal(null)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#CBE9D3] text-[#565A70] hover:text-[#272838] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {priorGames.length > 0 && (
                  <div className="text-[11px] font-mono-num text-[#127475] bg-[#F8FDF9] border border-[#CBE9D3] rounded-[10px] px-3 py-2">
                    Earlier games:{' '}
                    {priorGames
                      .map((g) => `G${g.game_number} ${g.score_a}–${g.score_b}`)
                      .join(' · ')}
                  </div>
                )}

                <div className="space-y-2.5 text-xs">
                  <div className="font-semibold text-[#565A70]">
                    {bestOf > 1 ? `Game ${endMatchModal.gameNumber} final score` : 'Final score'}
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#272838] mb-1 truncate">
                        {sA.names.join(' / ')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={endMatchModal.scoreA}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          const nextA = Math.max(0, Math.floor(Number(nextVal) || 0));
                          const curB = Math.max(0, Math.floor(Number(endMatchModal.scoreB) || 0));
                          const inferred = inferWinnerSideFromScores(
                            m,
                            endMatchModal.gameNumber,
                            nextA,
                            curB
                          );
                          setEndMatchModal({
                            ...endMatchModal,
                            scoreA: nextVal,
                            winnerSide:
                              endMatchModal.status === 'Completed'
                                ? inferred
                                : endMatchModal.winnerSide,
                          });
                        }}
                        className="h-10 w-full rounded-[10px] border border-[#CBE9D3] px-3 text-center font-mono-num text-base font-bold text-[#272838]"
                      />
                    </div>
                    <span className="pb-2.5 font-mono-num text-sm font-bold text-[#565A70]">–</span>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#272838] mb-1 truncate">
                        {sB.names.join(' / ')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={endMatchModal.scoreB}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          const curA = Math.max(0, Math.floor(Number(endMatchModal.scoreA) || 0));
                          const nextB = Math.max(0, Math.floor(Number(nextVal) || 0));
                          const inferred = inferWinnerSideFromScores(
                            m,
                            endMatchModal.gameNumber,
                            curA,
                            nextB
                          );
                          setEndMatchModal({
                            ...endMatchModal,
                            scoreB: nextVal,
                            winnerSide:
                              endMatchModal.status === 'Completed'
                                ? inferred
                                : endMatchModal.winnerSide,
                          });
                        }}
                        className="h-10 w-full rounded-[10px] border border-[#CBE9D3] px-3 text-center font-mono-num text-base font-bold text-[#272838]"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-[#565A70]">Winner</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!sA.entryId}
                      onClick={() =>
                        setEndMatchModal({
                          ...endMatchModal,
                          winnerSide: endMatchModal.winnerSide === 'A' ? '' : 'A',
                        })
                      }
                      className={`min-h-[40px] rounded-[10px] border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        endMatchModal.winnerSide === 'A'
                          ? 'border-[#127475] bg-[#E4FFE6] text-[#0B4F50]'
                          : 'border-[#CBE9D3] bg-white text-[#272838] hover:bg-[#F8FDF9]'
                      }`}
                    >
                      <EntryPlayers
                        names={sA.names}
                        isPlaceholder={sA.isPlaceholder}
                        layout="inline"
                        tone="light"
                      />
                    </button>
                    <button
                      type="button"
                      disabled={!sB.entryId}
                      onClick={() =>
                        setEndMatchModal({
                          ...endMatchModal,
                          winnerSide: endMatchModal.winnerSide === 'B' ? '' : 'B',
                        })
                      }
                      className={`min-h-[40px] rounded-[10px] border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        endMatchModal.winnerSide === 'B'
                          ? 'border-[#127475] bg-[#E4FFE6] text-[#0B4F50]'
                          : 'border-[#CBE9D3] bg-white text-[#272838] hover:bg-[#F8FDF9]'
                      }`}
                    >
                      <EntryPlayers
                        names={sB.names}
                        isPlaceholder={sB.isPlaceholder}
                        layout="inline"
                        tone="light"
                      />
                    </button>
                  </div>
                  {(!sA.entryId || !sB.entryId) && (
                    <div className="text-[11px] text-[#565A70]">
                      Sides without an assigned entry cannot be marked as winner yet.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-[#565A70]">Final status</div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-[10px] bg-[#F4F7FB] p-1 border border-[#CBE9D3]">
                    {(['Completed', 'Forfeited'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setEndMatchModal({ ...endMatchModal, status: st })}
                        className={`h-8 rounded-[8px] text-xs font-semibold cursor-pointer transition-colors ${
                          endMatchModal.status === st
                            ? 'bg-[#272838] text-[#E4FF1A]'
                            : 'text-[#565A70] hover:text-[#272838]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {m.active_umpire && (
                  <div className="text-[11px] text-[#565A70]">
                    Ending this match releases{' '}
                    <span className="font-semibold text-[#272838]">
                      {m.active_umpire.display_name}
                    </span>{' '}
                    back to Available and updates live boards and brackets.
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEndMatchModal(null)}
                    className="h-9 rounded-[10px] border border-[#CBE9D3] px-4 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] hover:brightness-110 cursor-pointer disabled:opacity-50"
                  >
                    <StopCircle className="h-3.5 w-3.5" />
                    {busy ? 'Ending…' : 'Confirm End Match'}
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {saveDraftModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3] shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                  Save Draft Schedule
                </h3>
                <p className="text-[11.5px] text-[#565A70]">
                  Keep your current timetable (including edits, locks, and accepted flags) so you
                  can switch back or compare later.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSaveDraftModalOpen(false)}
                aria-label="Close save draft modal"
                className="h-8 w-8 inline-flex items-center justify-center rounded-[10px] border border-[#CBE9D3] text-[#565A70] hover:text-[#272838] cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#565A70] mb-1">
                  Draft Name (optional)
                </label>
                <input
                  type="text"
                  autoFocus
                  value={draftNameInput}
                  onChange={(e) => setDraftNameInput(e.target.value)}
                  placeholder="e.g. Option A — Morning 4-Wave"
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 text-xs text-[#272838]"
                />
              </div>

              <label className="flex items-start gap-2 rounded-[10px] border border-[#CBE9D3] bg-[#F8FDF9] px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftDuplicateCopy || activeScheduleVersion?.status === 'Published'}
                  disabled={activeScheduleVersion?.status === 'Published'}
                  onChange={(e) => setDraftDuplicateCopy(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#127475]"
                />
                <span className="text-[11px] text-[#272838] leading-snug">
                  <strong>Save as a separate duplicate copy</strong>
                  <span className="block text-[#565A70]">
                    {activeScheduleVersion?.status === 'Published'
                      ? 'Required because the current version is Published.'
                      : 'Creates a brand-new draft version while keeping the current version untouched.'}
                  </span>
                </span>
              </label>

              <div className="rounded-[10px] bg-[#E4FFE6]/70 border border-[#CBE9D3] px-3 py-2 text-[11px] text-[#272838] font-mono-num">
                Current:{' '}
                <strong>
                  {activeScheduleVersion
                    ? formatScheduleVersionShort(activeScheduleVersion)
                    : 'Unsaved'}
                </strong>{' '}
                · {effectiveScheduleItems.length} matches · {totalConflictCount} flagged
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setSaveDraftModalOpen(false)}
                className="h-9 rounded-[10px] border border-[#CBE9D3] px-3.5 text-xs font-semibold text-[#565A70] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveDraft(false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#127475] bg-white px-3.5 text-xs font-semibold text-[#127475] hover:bg-[#E4FFE6]/60 cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save Draft
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveDraft(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Save &amp; Generate Another
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTournament && settings && (
        <FlagValidationModal
          open={flagAuditOpen}
          onClose={() => setFlagAuditOpen(false)}
          items={effectiveScheduleItems}
          dayItems={dayScheduleItems}
          scheduleDates={scheduleDates}
          activeDate={activeDate}
          matches={matches}
          courts={courts}
          pools={pools}
          tournament={activeTournament}
          settings={settings}
          busy={busy}
          onEditItem={handleEditFlaggedItem}
          onToggleAccept={handleToggleAcceptFlag}
          onSyncFlags={handleSyncAllFlags}
        />
      )}
      {unscheduledGhost && !unscheduledGhost.overGrid && (() => {
        const gm = unscheduledGhost.match;
        const durMin = estimateMatchDurationMinutes(gm);
        const cardColors = getEventSurfaceColors(gm.event?.calendar_color || '#0EA5E9', false, false);
        const catDivLabel =
          [gm.event?.category?.name, gm.event?.division?.name].filter(Boolean).join(' · ') ||
          gm.event?.label ||
          'Event';
        return (
          <div
            style={{
              left: `${unscheduledGhost.x + 12}px`,
              top: `${unscheduledGhost.y + 10}px`,
              backgroundColor: cardColors.backgroundColor,
              borderColor: '#272838',
            }}
            className="no-print pointer-events-none fixed z-[70] w-[210px] border pl-2.5 pr-2 py-1.5 shadow-xl opacity-95"
          >
            <div
              className="absolute left-0 top-0 bottom-0 w-[4px]"
              style={{ backgroundColor: cardColors.bandColor }}
            />
            <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono-num">
              <span className="font-bold" style={{ color: cardColors.accentTextColor }}>
                #{gm.match_number}
              </span>
              <span className="font-semibold" style={{ color: cardColors.accentTextColor }}>
                {durMin}m
              </span>
            </div>
            <div className="text-[10.5px] font-bold text-[#272838] truncate">{catDivLabel}</div>
            <div className="text-[9.5px] text-[#464C5E] truncate">Drop on any court slot</div>
          </div>
        );
      })()}
    </div>
  );
};
