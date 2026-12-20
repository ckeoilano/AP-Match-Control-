import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyOutboxToTournamentRows,
  clearMatchTimerPauses,
  deduplicateMatchGames,
  enqueueLiveSyncOutboxItem,
  executeLiveSyncOutboxItem,
  isOutboxItemSuperseded,
  LIVE_SYNC_OUTBOX_KEY,
  loadMatchTimerPauses,
  loadTournamentBackupSnapshot,
  pickAuthoritativeActiveAssignment,
  readLiveSyncOutbox,
  removeOutboxItemById,
  saveMatchTimerPauseState,
  saveTournamentBackupSnapshot,
  type LiveSyncOutboxInput,
  type LiveSyncOutboxItem,
  type MatchTimerPauseState,
} from '../lib/liveSyncBackup';
import { normalizeStageKind } from '../lib/playoffAdvancement';
import { clearOfflineScoreQueueForMatches } from '../lib/resetMatchProgress';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  calculatePoolStandings,
  readScheduleConstraintConfig,
  resolveEventColorMap,
} from '../lib/tournamentEngine';
import type {
  ActivityLog,
  AgeBracket,
  Category,
  CheckIn,
  Court,
  Division,
  Entry,
  EntryPlayer,
  EventAward,
  HydratedEntry,
  HydratedEvent,
  HydratedMatch,
  Match,
  MatchChallenge,
  MatchFormat,
  MatchGame,
  MatchParticipant,
  MatchStatus,
  MatchUmpire,
  Player,
  PlayerCall,
  Pool,
  PoolEntry,
  ScheduleBlock,
  ScheduleItem,
  ScheduleVersion,
  ScoreEvent,
  ScoreVerification,
  Standing,
  Tournament,
  TournamentEvent,
  TournamentSettings,
  Umpire,
  UmpireStatus,
} from '../types/database';

function timestampsMatch(dbIso: string | null | undefined, patchIso: string | null | undefined): boolean {
  if (patchIso === undefined) return true;
  if (patchIso === null) return !dbIso;
  if (!dbIso) return false;
  const a = Date.parse(dbIso);
  const b = Date.parse(patchIso);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    return Math.abs(a - b) < 1000;
  }
  return dbIso === patchIso;
}

export interface LiveScorePatchPayload {
  matchId: string;
  gameNumber?: number;
  scoreA?: number;
  scoreB?: number;
  servingSide?: 'A' | 'B';
  serverNumber?: 1 | 2;
  isFinal?: boolean;
  onlyIfMissing?: boolean;
  matchStatus?: MatchStatus;
  courtId?: string | null;
  actualStartAt?: string;
  actualEndAt?: string | null;
  courtReleasedAt?: string | null;
  winnerEntryId?: string | null;
  timerPaused?: boolean;
  timerPausedAt?: string | null;
  timerFrozenMs?: number | null;
  timerPauseReason?: string | null;
}

export interface LiveUmpirePatchPayload {
  umpireId: string;
  displayName?: string;
  status?: UmpireStatus;
}

export interface LiveMatchUmpirePatchPayload {
  tournamentId: string;
  matchId: string;
  umpireId: string | null;
  courtId?: string;
  action: 'assign' | 'release';
  at: string;
}

export interface LiveCallAlertPayload {
  nonce: string;
  matchId: string;
  matchNumber: number;
  courtId: string;
  courtName: string;
  courtNumberLabel: string;
  categoryName: string;
  divisionName: string;
  eventLabel: string;
  eventColor: string;
  sideANames: string[];
  sideBNames: string[];
  callNumber: number;
  calledAt: string;
}

interface QueuedScoreEvent {
  payload: Omit<ScoreEvent, 'id' | 'created_at' | 'updated_at'>;
  queuedAt: string;
}

const OFFLINE_QUEUE_KEY = 'rallypoint_offline_score_queue_v1';
const TOURNAMENTS_DIR_CACHE_KEY = 'rallypoint_tournaments_dir_v1';
const TOURNAMENTS_DIR_TTL_MS = 30_000;

interface TournamentContextValue {
  tournaments: Tournament[];
  tournamentsLoading: boolean;
  dbError: { code?: string; message: string } | null;
  activeTournament: Tournament | null;
  settings: TournamentSettings | null;
  categories: Category[];
  divisions: Division[];
  ageBrackets: AgeBracket[];
  matchFormats: MatchFormat[];
  events: HydratedEvent[];
  courts: Court[];
  players: Player[];
  entries: HydratedEntry[];
  pools: Pool[];
  poolEntries: PoolEntry[];
  matches: HydratedMatch[];
  scheduleVersions: ScheduleVersion[];
  activeScheduleVersion: ScheduleVersion | null;
  scheduleItems: ScheduleItem[];
  scheduleBlocks: ScheduleBlock[];
  umpires: Umpire[];
  matchUmpires: MatchUmpire[];
  playerCalls: PlayerCall[];
  checkIns: CheckIn[];
  standings: Standing[];
  awards: EventAward[];
  activityLogs: ActivityLog[];
  realtimeConnected: boolean;
  offlineQueueCount: number;
  latestCallAlert: LiveCallAlertPayload | null;
  pausedMatchTimers: Record<string, MatchTimerPauseState>;
  resetSequence: number;
  loadingTournamentData: boolean;
  loadTournaments: (force?: boolean) => Promise<void>;
  loadTournamentBySlug: (slug: string) => Promise<void>;
  refreshActiveTournament: () => Promise<void>;
  selectScheduleVersion: (versionId: string | null) => Promise<void>;
  publishLiveScorePatch: (patch: LiveScorePatchPayload) => void;
  publishUmpirePatch: (patch: LiveUmpirePatchPayload) => void;
  publishMatchUmpirePatch: (patch: LiveMatchUmpirePatchPayload) => void;
  publishCallAlert: (alert: LiveCallAlertPayload) => void;
  notifyTournamentReset: () => void;
  notifyRosterUpdated: () => void;
  enqueueOrSendScoreEvent: (
    event: Omit<ScoreEvent, 'id' | 'created_at' | 'updated_at'>
  ) => Promise<boolean>;
  syncWithBackup: (
    item: LiveSyncOutboxInput
  ) => Promise<{ ok: boolean; error: string | null }>;
  flushOfflineQueue: () => Promise<void>;
  logActivity: (params: {
    tournamentId?: string | null;
    actorUserId?: string | null;
    actorUmpireId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    previousData?: Record<string, unknown> | null;
    newData?: Record<string, unknown> | null;
  }) => Promise<void>;
}

const TournamentContext = createContext<TournamentContextValue | null>(null);

export const TournamentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [tournaments, setTournaments] = useState<Tournament[]>(() => {
    try {
      const raw = localStorage.getItem(TOURNAMENTS_DIR_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { items?: Tournament[] };
      return Array.isArray(parsed?.items) ? parsed.items : [];
    } catch {
      return [];
    }
  });
  const [tournamentsLoading, setTournamentsLoading] = useState(() => {
    try {
      return !localStorage.getItem(TOURNAMENTS_DIR_CACHE_KEY);
    } catch {
      return true;
    }
  });
  const [dbError, setDbError] = useState<{ code?: string; message: string } | null>(null);

  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [activeTournament, setActiveTournament] = useState<Tournament | null>(null);
  const [loadingTournamentData, setLoadingTournamentData] = useState(false);

  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [ageBrackets, setAgeBrackets] = useState<AgeBracket[]>([]);
  const [matchFormats, setMatchFormats] = useState<MatchFormat[]>([]);
  const [rawEvents, setRawEvents] = useState<TournamentEvent[]>([]);
  const [courts, setCourts] = useState<Court[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [rawEntries, setRawEntries] = useState<Entry[]>([]);
  const [entryPlayers, setEntryPlayers] = useState<EntryPlayer[]>([]);
  const [importEntryNames, setImportEntryNames] = useState<Record<string, string>>({});
  const [pools, setPools] = useState<Pool[]>([]);
  const [poolEntries, setPoolEntries] = useState<PoolEntry[]>([]);
  const [rawMatches, setRawMatches] = useState<Match[]>([]);
  const [matchParticipants, setMatchParticipants] = useState<MatchParticipant[]>([]);
  const [matchGames, setMatchGames] = useState<MatchGame[]>([]);
  const [scheduleVersions, setScheduleVersions] = useState<ScheduleVersion[]>([]);
  const [selectedScheduleVersionId, setSelectedScheduleVersionId] = useState<string | null>(null);
  const selectedScheduleVersionIdRef = useRef<string | null>(null);
  const activeSlugRef = useRef<string | null>(null);
  const [scheduleItems, setScheduleItems] = useState<ScheduleItem[]>([]);
  const [scheduleBlocks, setScheduleBlocks] = useState<ScheduleBlock[]>([]);
  const [umpires, setUmpires] = useState<Umpire[]>([]);
  const [matchUmpires, setMatchUmpires] = useState<MatchUmpire[]>([]);
  const [playerCalls, setPlayerCalls] = useState<PlayerCall[]>([]);
  const [scoreVerifications, setScoreVerifications] = useState<ScoreVerification[]>([]);
  const [matchChallenges, setMatchChallenges] = useState<MatchChallenge[]>([]);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [awards, setAwards] = useState<EventAward[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);

  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [realtimeReconnectSeq, setRealtimeReconnectSeq] = useState(0);
  const [latestCallAlert, setLatestCallAlert] = useState<LiveCallAlertPayload | null>(null);
  const [pausedMatchTimers, setPausedMatchTimers] = useState<Record<string, MatchTimerPauseState>>({});
  const [resetSequence, setResetSequence] = useState(0);
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      const scoreCount = raw ? (JSON.parse(raw) as QueuedScoreEvent[]).length : 0;
      return scoreCount + readLiveSyncOutbox().length;
    } catch {
      return readLiveSyncOutbox().length;
    }
  });

  const fetchSeqRef = useRef(0);
  const activeTournamentIdRef = useRef<string | null>(null);
  const hasAuthSessionRef = useRef(false);

  useEffect(() => {
    const tid = activeTournament?.id ?? null;
    activeTournamentIdRef.current = tid;
    setPausedMatchTimers(tid ? loadMatchTimerPauses(tid) : {});
  }, [activeTournament?.id]);
  const lastTournamentsFetchAtRef = useRef(0);
  const inFlightTournamentsRef = useRef<Promise<void> | null>(null);
  const lastFullFetchAtRef = useRef(0);
  const lastLiveFetchAtRef = useRef(0);
  const lastBroadcastAppliedAtRef = useRef(0);
  const inFlightFullFetchRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const inFlightLiveFetchRef = useRef<{ tid: string; promise: Promise<void> } | null>(null);
  const knownMatchIdsRef = useRef<Set<string>>(new Set());
  const knownEntryIdsRef = useRef<Set<string>>(new Set());
  const knownPlayerIdsRef = useRef<Set<string>>(new Set());
  const knownEventIdsRef = useRef<Set<string>>(new Set());
  const knownScheduleVersionIdsRef = useRef<Set<string>>(new Set());
  const resolvedMissingEntryIdsRef = useRef<Set<string>>(new Set());
  const latestStructuralSnapshotRef = useRef<{
    slug: string;
    tournament: Tournament;
    settings: TournamentSettings | null;
    categories: Category[];
    divisions: Division[];
    ageBrackets: AgeBracket[];
    matchFormats: MatchFormat[];
    rawEvents: TournamentEvent[];
    courts: Court[];
    pools: Pool[];
    poolEntries: PoolEntry[];
    scheduleVersions: ScheduleVersion[];
    scheduleItems: ScheduleItem[];
    scheduleBlocks: ScheduleBlock[];
  } | null>(null);

  const recentPatchesRef = useRef<
    Map<
      string,
      {
        patch: {
          matchId: string;
          gameNumber: number;
          scoreA: number;
          scoreB: number;
          servingSide: 'A' | 'B';
          serverNumber: 1 | 2;
          isFinal?: boolean;
          onlyIfMissing?: boolean;
        };
        expiresAt: number;
      }
    >
  >(new Map());
  const recentMatchMetaPatchesRef = useRef<
    Map<
      string,
      {
        matchId: string;
        matchStatus?: MatchStatus;
        courtId?: string | null;
        actualStartAt?: string;
        actualEndAt?: string | null;
        courtReleasedAt?: string | null;
        winnerEntryId?: string | null;
        expiresAt: number;
      }
    >
  >(new Map());
  const recentUmpirePatchesRef = useRef<
    Map<string, { patch: LiveUmpirePatchPayload; expiresAt: number }>
  >(new Map());
  const recentMatchUmpirePatchesRef = useRef<
    Map<string, { patch: LiveMatchUmpirePatchPayload; expiresAt: number }>
  >(new Map());

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) hasAuthSessionRef.current = Boolean(data.session?.user);
    });
    const { data: authSub } = supabase.auth.onAuthStateChange((_ev, session) => {
      hasAuthSessionRef.current = Boolean(session?.user);
    });
    return () => {
      mounted = false;
      authSub.subscription.unsubscribe();
    };
  }, []);

  const loadTournaments = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && lastTournamentsFetchAtRef.current > 0 && now - lastTournamentsFetchAtRef.current < TOURNAMENTS_DIR_TTL_MS) {
      return;
    }
    if (inFlightTournamentsRef.current) {
      return inFlightTournamentsRef.current;
    }

    const run = async () => {
      if (tournaments.length === 0) {
        setTournamentsLoading(true);
      }
      const { data, error } = await supabase
        .from('tournaments')
        .select('*')
        .is('deleted_at', null)
        .order('start_date', { ascending: true });

      if (error) {
        setDbError({ code: error.code, message: error.message });
      } else {
        const rows = (data as Tournament[]) ?? [];
        setDbError(null);
        setTournaments(rows);
        lastTournamentsFetchAtRef.current = Date.now();
        try {
          localStorage.setItem(
            TOURNAMENTS_DIR_CACHE_KEY,
            JSON.stringify({ items: rows, cachedAt: Date.now() })
          );
        } catch {
          // ignore storage quota errors
        }
      }
      setTournamentsLoading(false);
    };

    const p = run().finally(() => {
      inFlightTournamentsRef.current = null;
    });
    inFlightTournamentsRef.current = p;
    return p;
  }, [tournaments.length]);

  useEffect(() => {
    void loadTournaments();
  }, [loadTournaments]);

  const fetchTournamentData = useCallback(
    async (slug: string, preferredVersionId?: string | null) => {
      const requestKey = `${slug}:${preferredVersionId ?? selectedScheduleVersionIdRef.current ?? ''}`;
      if (inFlightFullFetchRef.current?.key === requestKey) {
        return inFlightFullFetchRef.current.promise;
      }

      const execute = async () => {
      const mySeq = ++fetchSeqRef.current;
      const isInitialSlugLoad = activeSlugRef.current !== slug;
      setLoadingTournamentData((prev) => (isInitialSlugLoad ? true : prev));

      if (isInitialSlugLoad) {
        resolvedMissingEntryIdsRef.current.clear();
        const cached = loadTournamentBackupSnapshot(slug);
        if (cached) {
          const withOutbox = applyOutboxToTournamentRows({
            tournamentId: cached.tournament.id,
            rawMatches: cached.rawMatches,
            matchGames: cached.matchGames,
            umpires: cached.umpires,
            matchUmpires: cached.matchUmpires,
          });
          setActiveTournament(cached.tournament);
          if (cached.settings) setSettings(cached.settings);
          setCategories(cached.categories);
          setDivisions(cached.divisions);
          setAgeBrackets(cached.ageBrackets);
          setMatchFormats(cached.matchFormats);
          setRawEvents(cached.rawEvents);
          setCourts(cached.courts);
          setPools(cached.pools);
          setPoolEntries(cached.poolEntries);
          setRawMatches(withOutbox.rawMatches);
          setMatchGames(deduplicateMatchGames(withOutbox.matchGames));
          setUmpires(withOutbox.umpires);
          setMatchUmpires(withOutbox.matchUmpires);
          setPlayerCalls(cached.playerCalls);
          setScheduleVersions(cached.scheduleVersions);
          setScheduleItems(cached.scheduleItems);
          setScheduleBlocks(cached.scheduleBlocks);
        }
      }

      const { data: tData, error: tErr } = await supabase
        .from('tournaments')
        .select('*')
        .or(`slug.eq.${slug},subdomain.eq.${slug}`)
        .is('deleted_at', null)
        .maybeSingle();

      if (mySeq !== fetchSeqRef.current) return;

      if (tErr) {
        const backup = loadTournamentBackupSnapshot(slug);
        if (backup) {
          const withOutbox = applyOutboxToTournamentRows({
            tournamentId: backup.tournament.id,
            rawMatches: backup.rawMatches,
            matchGames: backup.matchGames,
            umpires: backup.umpires,
            matchUmpires: backup.matchUmpires,
          });
          setActiveTournament(backup.tournament);
          if (backup.settings) setSettings(backup.settings);
          setCategories(backup.categories);
          setDivisions(backup.divisions);
          setAgeBrackets(backup.ageBrackets);
          setMatchFormats(backup.matchFormats);
          setRawEvents(backup.rawEvents);
          setCourts(backup.courts);
          setPools(backup.pools);
          setPoolEntries(backup.poolEntries);
          setRawMatches(withOutbox.rawMatches);
          setMatchGames(deduplicateMatchGames(withOutbox.matchGames));
          setUmpires(withOutbox.umpires);
          setMatchUmpires(withOutbox.matchUmpires);
          setPlayerCalls(backup.playerCalls);
          setScheduleVersions(backup.scheduleVersions);
          setScheduleItems(backup.scheduleItems);
          setScheduleBlocks(backup.scheduleBlocks);
          setDbError({ code: tErr.code, message: `${tErr.message} (Using local backup)` });
        } else {
          setDbError({ code: tErr.code, message: tErr.message });
          setActiveTournament(null);
        }
        setLoadingTournamentData(false);
        return;
      }

      if (!tData) {
        setActiveTournament(null);
        setLoadingTournamentData(false);
        return;
      }

    const t = tData as Tournament;
    setActiveTournament(t);
    setDbError(null);

    const tid = t.id;

    const [
      settingsRes,
      catRes,
      divRes,
      ageRes,
      fmtRes,
      evRes,
      courtRes,
      entryRes,
      poolRes,
      matchRes,
      svRes,
      umpRes,
      callRes,
      checkInRes,
      logRes,
    ] = await Promise.all([
      supabase.from('tournament_settings').select('*').eq('tournament_id', tid).maybeSingle(),
      supabase.from('categories').select('*').eq('tournament_id', tid).order('display_order'),
      supabase.from('divisions').select('*').eq('tournament_id', tid).order('display_order'),
      supabase.from('age_brackets').select('*').eq('tournament_id', tid),
      supabase.from('match_formats').select('*').eq('tournament_id', tid),
      supabase.from('events').select('*').eq('tournament_id', tid),
      supabase.from('courts').select('*').eq('tournament_id', tid).order('display_order'),
      supabase.from('entries').select('*').eq('tournament_id', tid),
      supabase.from('pools').select('*').eq('tournament_id', tid).order('display_order'),
      supabase.from('matches').select('*').eq('tournament_id', tid).order('match_number'),
      supabase.from('schedule_versions').select('*').eq('tournament_id', tid).order('version_number', { ascending: false }),
      supabase.from('umpires').select('*').eq('tournament_id', tid),
      supabase
        .from('player_calls')
        .select('*')
        .eq('tournament_id', tid)
        .is('acknowledged_at', null)
        .order('called_at', { ascending: false }),
      supabase.from('check_ins').select('*').eq('tournament_id', tid).order('checked_in_at', { ascending: false }),
      hasAuthSessionRef.current
        ? supabase
            .from('activity_logs')
            .select('id,tournament_id,actor_user_id,actor_umpire_id,action,entity_type,entity_id,new_data,created_at')
            .eq('tournament_id', tid)
            .order('created_at', { ascending: false })
            .limit(25)
        : Promise.resolve({ data: [] }),
    ]);

    if (mySeq !== fetchSeqRef.current) return;

    setCategories((catRes.data as Category[]) ?? []);
    setDivisions((divRes.data as Division[]) ?? []);
    setAgeBrackets((ageRes.data as AgeBracket[]) ?? []);
    setMatchFormats((fmtRes.data as MatchFormat[]) ?? []);
    const evRows = (evRes.data as TournamentEvent[]) ?? [];
    setRawEvents(evRows);
    setCourts((courtRes.data as Court[]) ?? []);
    const entRows = (entryRes.data as Entry[]) ?? [];
    setRawEntries(entRows);
    const poolRows = (poolRes.data as Pool[]) ?? [];
    setPools(poolRows);
    const hasMatchError = Boolean(matchRes.error);
    const rawMatchRows = hasMatchError ? [] : ((matchRes.data as Match[]) ?? []);
    const nowMsForMatches = Date.now();
    const matchRows = rawMatchRows.map((m) => {
      const meta = recentMatchMetaPatchesRef.current.get(m.id);
      if (!meta) return m;
      if (meta.expiresAt <= nowMsForMatches) {
        recentMatchMetaPatchesRef.current.delete(m.id);
        return m;
      }
      const dbMatchesMeta =
        (meta.matchStatus === undefined || m.status === meta.matchStatus) &&
        (meta.courtId === undefined || m.court_id === meta.courtId) &&
        timestampsMatch(m.actual_start_at, meta.actualStartAt) &&
        timestampsMatch(m.actual_end_at, meta.actualEndAt) &&
        timestampsMatch(m.court_released_at, meta.courtReleasedAt) &&
        (meta.winnerEntryId === undefined || m.winner_entry_id === meta.winnerEntryId);
      if (dbMatchesMeta) {
        recentMatchMetaPatchesRef.current.delete(m.id);
        return m;
      }
      return {
        ...m,
        status: meta.matchStatus ?? m.status,
        court_id: meta.courtId !== undefined ? meta.courtId : m.court_id,
        actual_start_at: meta.actualStartAt ?? m.actual_start_at,
        actual_end_at: meta.actualEndAt !== undefined ? meta.actualEndAt : m.actual_end_at,
        court_released_at:
          meta.courtReleasedAt !== undefined ? meta.courtReleasedAt : m.court_released_at,
        winner_entry_id: meta.winnerEntryId !== undefined ? meta.winnerEntryId : m.winner_entry_id,
      };
    });
    if (!hasMatchError) {
      setRawMatches(matchRows);
    }
    const svRows = (svRes.data as ScheduleVersion[]) ?? [];
    setScheduleVersions(svRows);
    const desiredVersionId =
      preferredVersionId !== undefined
        ? preferredVersionId
        : selectedScheduleVersionIdRef.current;
    const publishedSv = svRows.find((sv) => sv.status === 'Published');
    const activeSv =
      (desiredVersionId ? svRows.find((sv) => sv.id === desiredVersionId) : undefined) ??
      publishedSv ??
      svRows[0];
    if (desiredVersionId && !svRows.some((sv) => sv.id === desiredVersionId)) {
      selectedScheduleVersionIdRef.current = null;
      setSelectedScheduleVersionId(null);
    } else if (preferredVersionId !== undefined) {
      const nextId = activeSv?.id ?? null;
      selectedScheduleVersionIdRef.current = nextId;
      setSelectedScheduleVersionId(nextId);
    }
    const rawSettings = (settingsRes.data as TournamentSettings) ?? null;
    if (rawSettings) {
      const constraintCfg = readScheduleConstraintConfig(
        tid,
        activeSv?.generation_settings,
        rawSettings
      );
      setSettings({
        ...rawSettings,
        prevent_simultaneous_matches: constraintCfg.preventSimultaneousMatches,
        prevent_three_consecutive_games: constraintCfg.preventThreeConsecutiveGames,
      });
    } else {
      setSettings(null);
    }
    const nowMsForUmpires = Date.now();
    const rawUmpireRows = (umpRes.data as Umpire[]) ?? [];
    const mergedUmpires = rawUmpireRows.map((u) => {
      const entry = recentUmpirePatchesRef.current.get(u.id);
      if (!entry) return u;
      if (entry.expiresAt <= nowMsForUmpires) {
        recentUmpirePatchesRef.current.delete(u.id);
        return u;
      }
      const { patch } = entry;
      const matchesDb =
        (patch.displayName === undefined || u.display_name === patch.displayName) &&
        (patch.status === undefined || u.status === patch.status);
      if (matchesDb) {
        recentUmpirePatchesRef.current.delete(u.id);
        return u;
      }
      return {
        ...u,
        display_name: patch.displayName ?? u.display_name,
        status: patch.status ?? u.status,
      };
    });
    setUmpires(mergedUmpires);
    setPlayerCalls((callRes.data as PlayerCall[]) ?? []);
    setCheckIns((checkInRes.data as CheckIn[]) ?? []);
    setActivityLogs((logRes.data as ActivityLog[]) ?? []);

    // Dependent lookups scoped to parent IDs
    const entryIds = entRows.map((e) => e.id);
    const poolIds = poolRows.map((p) => p.id);
    const matchIds = matchRows.map((m) => m.id);
    const eventIds = evRows.map((e) => e.id);

    const fetchInChunks = async <T,>(
      table: string,
      column: string,
      ids: string[],
      orderCol?: string,
      columns = '*'
    ): Promise<{ rows: T[]; hadError: boolean }> => {
      if (ids.length === 0) return { rows: [], hadError: false };
      const out: T[] = [];
      let hadError = false;
      const chunkSize = 80;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const slice = ids.slice(i, i + chunkSize);
        let q = supabase.from(table).select(columns).in(column, slice);
        if (orderCol) q = q.order(orderCol);
        let { data, error } = await q;
        if (error?.code === '42703' && columns !== '*') {
          let fallbackQ = supabase.from(table).select('*').in(column, slice);
          if (orderCol) fallbackQ = fallbackQ.order(orderCol);
          const fallbackRes = await fallbackQ;
          data = fallbackRes.data;
          error = fallbackRes.error;
        }
        if (error) {
          hadError = true;
          continue;
        }
        if (data) out.push(...(data as T[]));
      }
      return { rows: out, hadError };
    };

    const [
      epRes,
      peRes,
      mpRes,
      mgRes,
      muRes,
      svfRes,
      chRes,
      awRes,
      siRes,
      sbRes,
    ] = await Promise.all([
      fetchInChunks<EntryPlayer>('entry_players', 'entry_id', entryIds),
      fetchInChunks<PoolEntry>('pool_entries', 'pool_id', poolIds, 'position'),
      fetchInChunks<MatchParticipant>('match_participants', 'match_id', matchIds),
      hasMatchError
        ? Promise.resolve({ rows: [] as MatchGame[], hadError: true })
        : fetchInChunks<MatchGame>('match_games', 'match_id', matchIds, 'game_number'),
      hasMatchError
        ? Promise.resolve({ rows: [] as MatchUmpire[], hadError: true })
        : fetchInChunks<MatchUmpire>('match_umpires', 'match_id', matchIds),
      hasMatchError
        ? Promise.resolve({ rows: [] as ScoreVerification[], hadError: true })
        : fetchInChunks<ScoreVerification>(
            'score_verifications',
            'match_id',
            matchIds,
            undefined,
            'id,match_id,entry_id,signed_by_player_id,signed_score,signed_at,voided_at'
          ),
      hasMatchError
        ? Promise.resolve({ rows: [] as MatchChallenge[], hadError: true })
        : fetchInChunks<MatchChallenge>('match_challenges', 'match_id', matchIds),
      fetchInChunks<EventAward>('event_awards', 'event_id', eventIds),
      activeSv
        ? supabase.from('schedule_items').select('*').eq('schedule_version_id', activeSv.id)
        : Promise.resolve({ data: [] }),
      activeSv
        ? supabase.from('schedule_blocks').select('*').eq('schedule_version_id', activeSv.id)
        : Promise.resolve({ data: [] }),
    ]);

    if (mySeq !== fetchSeqRef.current) return;

    const epRows = epRes.rows;
    const peRows = peRes.rows;
    const mpRows = mpRes.rows;
    const mgRows = mgRes.rows;
    const muRows = muRes.rows;
    const svfRows = svfRes.rows;
    const chRows = chRes.rows;
    const awRows = awRes.rows;

    const nowMsForGames = Date.now();
    const mergedGames = [...mgRows];
    recentPatchesRef.current.forEach((entry, key) => {
      if (entry.expiresAt <= nowMsForGames) {
        recentPatchesRef.current.delete(key);
        return;
      }
      const { patch } = entry;
      const idx = mergedGames.findIndex(
        (g) => g.match_id === patch.matchId && g.game_number === patch.gameNumber
      );
      if (idx >= 0) {
        if (patch.onlyIfMissing) {
          // Real DB row already exists — drop the initialization-only patch
          recentPatchesRef.current.delete(key);
          return;
        }
        const dbRow = mergedGames[idx];
        const dbMatchesPatch =
          dbRow.score_a === patch.scoreA &&
          dbRow.score_b === patch.scoreB &&
          dbRow.serving_side === patch.servingSide &&
          dbRow.server_number === patch.serverNumber &&
          (patch.isFinal === undefined || dbRow.is_final === patch.isFinal);
        if (dbMatchesPatch) {
          recentPatchesRef.current.delete(key);
        } else {
          mergedGames[idx] = {
            ...dbRow,
            score_a: patch.scoreA,
            score_b: patch.scoreB,
            serving_side: patch.servingSide,
            server_number: patch.serverNumber,
            is_final: patch.isFinal ?? dbRow.is_final,
          };
        }
      } else {
        const nowIso = new Date().toISOString();
        mergedGames.push({
          id: `live-${patch.matchId}-g${patch.gameNumber}`,
          match_id: patch.matchId,
          game_number: patch.gameNumber,
          score_a: patch.scoreA,
          score_b: patch.scoreB,
          serving_side: patch.servingSide,
          server_number: patch.serverNumber,
          is_final: patch.isFinal ?? false,
          created_at: nowIso,
          updated_at: nowIso,
        });
      }
    });

    const nowMsForMatchUmpires = Date.now();
    let mergedMatchUmpires = [...muRows];
    recentMatchUmpirePatchesRef.current.forEach((entry, key) => {
      if (entry.expiresAt <= nowMsForMatchUmpires) {
        recentMatchUmpirePatchesRef.current.delete(key);
        return;
      }
      const { patch } = entry;
      if (patch.action === 'release') {
        mergedMatchUmpires = mergedMatchUmpires.map((mu) =>
          mu.match_id === patch.matchId &&
          (!patch.umpireId || mu.umpire_id === patch.umpireId) &&
          !mu.released_at
            ? { ...mu, released_at: patch.at }
            : mu
        );
      } else if (patch.action === 'assign' && patch.umpireId) {
        mergedMatchUmpires = mergedMatchUmpires.map((mu) =>
          mu.umpire_id === patch.umpireId && mu.match_id !== patch.matchId && !mu.released_at
            ? { ...mu, released_at: patch.at }
            : mu
        );
        const already = mergedMatchUmpires.some(
          (mu) =>
            mu.match_id === patch.matchId &&
            mu.umpire_id === patch.umpireId &&
            !mu.released_at
        );
        if (!already) {
          mergedMatchUmpires.push({
            id: `live-mu-${patch.matchId}-${patch.umpireId}`,
            match_id: patch.matchId,
            umpire_id: patch.umpireId,
            court_id: patch.courtId ?? '',
            assigned_at: patch.at,
            released_at: null,
            created_at: patch.at,
            updated_at: patch.at,
          });
        }
      }
    });

    const outboxSynced = applyOutboxToTournamentRows({
      tournamentId: tid,
      rawMatches: matchRows,
      matchGames: deduplicateMatchGames(mergedGames),
      umpires: mergedUmpires,
      matchUmpires: mergedMatchUmpires,
    });

    if (!epRes.hadError) setEntryPlayers(epRows);
    if (!peRes.hadError) setPoolEntries(peRows);
    if (!mpRes.hadError) setMatchParticipants(mpRows);
    if (!hasMatchError) setRawMatches(outboxSynced.rawMatches);
    if (!mgRes.hadError) setMatchGames(deduplicateMatchGames(outboxSynced.matchGames));
    if (!umpRes.error) setUmpires(outboxSynced.umpires);
    if (!muRes.hadError) setMatchUmpires(outboxSynced.matchUmpires);
    if (!svfRes.hadError) setScoreVerifications(svfRows);
    if (!chRes.hadError) setMatchChallenges(chRows);
    if (!awRes.hadError) setAwards(awRows);
    const siRows = (siRes.data as ScheduleItem[]) ?? [];
    setScheduleItems(siRows);
    const rawBlocks = (sbRes.data as ScheduleBlock[]) ?? [];
    const savedAwardSlots = Array.isArray(activeSv?.generation_settings?.awarding_slots)
      ? (activeSv.generation_settings.awarding_slots as Array<{
          id?: string;
          label?: string;
          date?: string;
          time?: string;
          eventId?: string | null;
        }>)
      : [];
    const catMap = new Map(((catRes.data as Category[]) ?? []).map((c) => [c.id, c.name]));
    const divMap = new Map(((divRes.data as Division[]) ?? []).map((d) => [d.id, d.name]));
    const ageMap = new Map(((ageRes.data as AgeBracket[]) ?? []).map((a) => [a.id, a.name]));
    const evLabelMap = new Map(
      evRows.map((ev) => [
        ev.id,
        [catMap.get(ev.category_id), divMap.get(ev.division_id), ageMap.get(ev.age_bracket_id)]
          .filter(Boolean)
          .join(' · '),
      ])
    );
    const enrichedBlocks = rawBlocks
      .slice()
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
      .map((b, idx) => {
        if (b.label) return b;
        const st = new Date(b.starts_at);
        const localDate = Number.isNaN(st.getTime())
          ? ''
          : [
              st.getFullYear(),
              String(st.getMonth() + 1).padStart(2, '0'),
              String(st.getDate()).padStart(2, '0'),
            ].join('-');
        const localTime = Number.isNaN(st.getTime()) ? '' : st.toTimeString().slice(0, 5);
        const matchedSlot =
          savedAwardSlots.find((s) => s.id === b.id) ??
          savedAwardSlots.find(
            (s) =>
              s.date === localDate &&
              s.time === localTime &&
              (s.eventId ?? null) === (b.event_id ?? null)
          ) ??
          savedAwardSlots[idx];
        const eventLabel = b.event_id ? evLabelMap.get(b.event_id) : undefined;
        return {
          ...b,
          label:
            matchedSlot?.label ||
            (eventLabel ? `Awarding: ${eventLabel}` : 'Awarding Ceremony'),
        };
      });
    setScheduleBlocks(enrichedBlocks);

    const normalizedSettings = rawSettings
      ? {
          ...rawSettings,
          prevent_simultaneous_matches: readScheduleConstraintConfig(
            tid,
            activeSv?.generation_settings,
            rawSettings
          ).preventSimultaneousMatches,
          prevent_three_consecutive_games: readScheduleConstraintConfig(
            tid,
            activeSv?.generation_settings,
            rawSettings
          ).preventThreeConsecutiveGames,
        }
      : null;

    if (!hasMatchError) {
      knownMatchIdsRef.current = new Set(matchIds);
    }
    knownEntryIdsRef.current = new Set(entRows.map((e) => e.id));
    knownEventIdsRef.current = new Set(eventIds);
    knownScheduleVersionIdsRef.current = new Set(svRows.map((sv) => sv.id));
    lastFullFetchAtRef.current = Date.now();
    lastLiveFetchAtRef.current = Date.now();

    latestStructuralSnapshotRef.current = {
      slug,
      tournament: t,
      settings: normalizedSettings,
      categories: (catRes.data as Category[]) ?? [],
      divisions: (divRes.data as Division[]) ?? [],
      ageBrackets: (ageRes.data as AgeBracket[]) ?? [],
      matchFormats: (fmtRes.data as MatchFormat[]) ?? [],
      rawEvents: evRows,
      courts: (courtRes.data as Court[]) ?? [],
      pools: poolRows,
      poolEntries: peRows,
      scheduleVersions: svRows,
      scheduleItems: siRows,
      scheduleBlocks: enrichedBlocks,
    };

    if (!hasMatchError && !mgRes.hadError && !muRes.hadError && !umpRes.error) {
      saveTournamentBackupSnapshot({
        slug,
        tournament: t,
        settings: normalizedSettings,
        categories: (catRes.data as Category[]) ?? [],
        divisions: (divRes.data as Division[]) ?? [],
        ageBrackets: (ageRes.data as AgeBracket[]) ?? [],
        matchFormats: (fmtRes.data as MatchFormat[]) ?? [],
        rawEvents: evRows,
        courts: (courtRes.data as Court[]) ?? [],
        pools: poolRows,
        poolEntries: peRows,
        rawMatches: outboxSynced.rawMatches,
        matchGames: deduplicateMatchGames(outboxSynced.matchGames),
        umpires: outboxSynced.umpires,
        matchUmpires: outboxSynced.matchUmpires,
        playerCalls: (callRes.data as PlayerCall[]) ?? [],
        scheduleVersions: svRows,
        scheduleItems: siRows,
        scheduleBlocks: enrichedBlocks,
        savedAt: new Date().toISOString(),
      });
    }

    const playerIds = Array.from(new Set(epRows.map((ep) => ep.player_id)));
    const plRes = await fetchInChunks<Player>('players', 'id', playerIds);
    if (!plRes.hadError) {
      knownPlayerIdsRef.current = new Set(plRes.rows.map((p) => p.id));
      setPlayers(plRes.rows);
    }

    // Recover display names from player_import_rows once per session for authenticated staff
    const epEntrySet = new Set(epRows.map((ep) => ep.entry_id));
    const missingEpIds = hasAuthSessionRef.current
      ? entRows
          .filter(
            (e) =>
              !e.team_name?.trim() &&
              !epEntrySet.has(e.id) &&
              !resolvedMissingEntryIdsRef.current.has(e.id)
          )
          .map((e) => e.id)
      : [];
    const recoveredNameMap: Record<string, string> = {};
    if (missingEpIds.length > 0) {
      missingEpIds.forEach((id) => resolvedMissingEntryIdsRef.current.add(id));
      try {
        const importRes = await fetchInChunks<{
          resulting_entry_id: string | null;
          parsed_data: { player1?: string | null; player2?: string | null } | null;
        }>('player_import_rows', 'resulting_entry_id', missingEpIds, undefined, 'resulting_entry_id,parsed_data');
        for (const ir of importRes.rows) {
          if (!ir.resulting_entry_id || !ir.parsed_data) continue;
          const p1 = (ir.parsed_data.player1 ?? '').trim();
          const p2 = (ir.parsed_data.player2 ?? '').trim();
          const combined = [p1, p2].filter(Boolean).join(' / ');
          if (combined) {
            recoveredNameMap[ir.resulting_entry_id] = combined;
          }
        }
        const entriesToBackfill = Object.entries(recoveredNameMap);
        if (entriesToBackfill.length > 0) {
          await Promise.all(
            entriesToBackfill.map(([entryId, labelName]) =>
              supabase.from('entries').update({ team_name: labelName }).eq('id', entryId)
            )
          );
        }
      } catch {
        // Anon users cannot read player_import_rows; safe to ignore
      }
    }
    if (Object.keys(recoveredNameMap).length > 0) {
      setImportEntryNames((prev) => ({ ...prev, ...recoveredNameMap }));
    }

    setLoadingTournamentData(false);
      };

      const p = execute().finally(() => {
        if (inFlightFullFetchRef.current?.key === requestKey) {
          inFlightFullFetchRef.current = null;
        }
      });
      inFlightFullFetchRef.current = { key: requestKey, promise: p };
      return p;
    },
    []
  );

  // Lightweight delta fetch: pulls ONLY dynamic live-play tables instead of 26 full tables
  const fetchLiveTournamentDelta = useCallback(
    async (tid: string) => {
      if (inFlightLiveFetchRef.current?.tid === tid) {
        return inFlightLiveFetchRef.current.promise;
      }

      const executeDelta = async () => {
        const fetchChunks = async <T,>(
          table: string,
          column: string,
          ids: string[],
          orderCol?: string,
          columns = '*'
        ): Promise<{ rows: T[]; hadError: boolean }> => {
          if (ids.length === 0) return { rows: [], hadError: false };
          const out: T[] = [];
          let hadError = false;
          const chunkSize = 80;
          for (let i = 0; i < ids.length; i += chunkSize) {
            const slice = ids.slice(i, i + chunkSize);
            let q = supabase.from(table).select(columns).in(column, slice);
            if (orderCol) q = q.order(orderCol);
            let { data, error } = await q;
            if (error?.code === '42703' && columns !== '*') {
              let fallbackQ = supabase.from(table).select('*').in(column, slice);
              if (orderCol) fallbackQ = fallbackQ.order(orderCol);
              const fallbackRes = await fallbackQ;
              data = fallbackRes.data;
              error = fallbackRes.error;
            }
            if (error) {
              hadError = true;
              continue;
            }
            if (data) out.push(...(data as T[]));
          }
          return { rows: out, hadError };
        };

        const [matchRes, umpRes, callRes] = await Promise.all([
          supabase.from('matches').select('*').eq('tournament_id', tid).order('match_number'),
          supabase.from('umpires').select('*').eq('tournament_id', tid),
          supabase
            .from('player_calls')
            .select('*')
            .eq('tournament_id', tid)
            .is('acknowledged_at', null)
            .order('called_at', { ascending: false }),
        ]);

        if (matchRes.error) return;

        const rawMatchRows = (matchRes.data as Match[]) ?? [];
        const matchIds = rawMatchRows.map((m) => m.id);

        if (rawMatchRows.length === 0 && knownMatchIdsRef.current.size > 0) {
          return;
        }

        // If new matches were created (e.g. draw regenerated), escalate to full sync once
        const prevIds = knownMatchIdsRef.current;
        if (
          prevIds.size > 0 &&
          (matchIds.length !== prevIds.size || matchIds.some((id) => !prevIds.has(id))) &&
          activeSlugRef.current
        ) {
          await fetchTournamentData(activeSlugRef.current);
          return;
        }
        knownMatchIdsRef.current = new Set(matchIds);

        const [mgRes, mpRes, muRes, svfRes, chRes] = await Promise.all([
          fetchChunks<MatchGame>('match_games', 'match_id', matchIds, 'game_number'),
          fetchChunks<MatchParticipant>('match_participants', 'match_id', matchIds),
          fetchChunks<MatchUmpire>('match_umpires', 'match_id', matchIds),
          fetchChunks<ScoreVerification>(
            'score_verifications',
            'match_id',
            matchIds,
            undefined,
            'id,match_id,entry_id,signed_by_player_id,signed_score,signed_at,voided_at'
          ),
          fetchChunks<MatchChallenge>('match_challenges', 'match_id', matchIds),
        ]);

        const mgRows = mgRes.rows;
        const mpRows = mpRes.rows;
        const muRows = muRes.rows;
        const svfRows = svfRes.rows;
        const chRows = chRes.rows;

        // If participants reference a newly created custom entry not yet loaded in memory, do a full sync
        if (!mpRes.hadError && mpRows.length > 0 && knownEntryIdsRef.current.size > 0 && activeSlugRef.current) {
          const hasUnknownEntry = mpRows.some(
            (mp) => Boolean(mp.entry_id) && !knownEntryIdsRef.current.has(mp.entry_id!)
          );
          if (hasUnknownEntry) {
            await fetchTournamentData(activeSlugRef.current);
            return;
          }
        }

        const nowMsForMatches = Date.now();
        const matchRows = rawMatchRows.map((m) => {
          const meta = recentMatchMetaPatchesRef.current.get(m.id);
          if (!meta) return m;
          if (meta.expiresAt <= nowMsForMatches) {
            recentMatchMetaPatchesRef.current.delete(m.id);
            return m;
          }
          const dbMatchesMeta =
            (meta.matchStatus === undefined || m.status === meta.matchStatus) &&
            (meta.courtId === undefined || m.court_id === meta.courtId) &&
            timestampsMatch(m.actual_start_at, meta.actualStartAt) &&
            timestampsMatch(m.actual_end_at, meta.actualEndAt) &&
            timestampsMatch(m.court_released_at, meta.courtReleasedAt) &&
            (meta.winnerEntryId === undefined || m.winner_entry_id === meta.winnerEntryId);
          if (dbMatchesMeta) {
            recentMatchMetaPatchesRef.current.delete(m.id);
            return m;
          }
          return {
            ...m,
            status: meta.matchStatus ?? m.status,
            court_id: meta.courtId !== undefined ? meta.courtId : m.court_id,
            actual_start_at: meta.actualStartAt ?? m.actual_start_at,
            actual_end_at: meta.actualEndAt !== undefined ? meta.actualEndAt : m.actual_end_at,
            court_released_at:
              meta.courtReleasedAt !== undefined ? meta.courtReleasedAt : m.court_released_at,
            winner_entry_id:
              meta.winnerEntryId !== undefined ? meta.winnerEntryId : m.winner_entry_id,
          };
        });

        const nowMsForUmpires = Date.now();
        const rawUmpireRows = (umpRes.data as Umpire[]) ?? [];
        const mergedUmpires = rawUmpireRows.map((u) => {
          const entry = recentUmpirePatchesRef.current.get(u.id);
          if (!entry) return u;
          if (entry.expiresAt <= nowMsForUmpires) {
            recentUmpirePatchesRef.current.delete(u.id);
            return u;
          }
          const { patch } = entry;
          const matchesDb =
            (patch.displayName === undefined || u.display_name === patch.displayName) &&
            (patch.status === undefined || u.status === patch.status);
          if (matchesDb) {
            recentUmpirePatchesRef.current.delete(u.id);
            return u;
          }
          return {
            ...u,
            display_name: patch.displayName ?? u.display_name,
            status: patch.status ?? u.status,
          };
        });

        const nowMsForGames = Date.now();
        const mergedGames = [...mgRows];
        recentPatchesRef.current.forEach((entry, key) => {
          if (entry.expiresAt <= nowMsForGames) {
            recentPatchesRef.current.delete(key);
            return;
          }
          const { patch } = entry;
          const idx = mergedGames.findIndex(
            (g) => g.match_id === patch.matchId && g.game_number === patch.gameNumber
          );
          if (idx >= 0) {
            if (patch.onlyIfMissing) {
              recentPatchesRef.current.delete(key);
              return;
            }
            const dbRow = mergedGames[idx];
            const dbMatchesPatch =
              dbRow.score_a === patch.scoreA &&
              dbRow.score_b === patch.scoreB &&
              dbRow.serving_side === patch.servingSide &&
              dbRow.server_number === patch.serverNumber &&
              (patch.isFinal === undefined || dbRow.is_final === patch.isFinal);
            if (dbMatchesPatch) {
              recentPatchesRef.current.delete(key);
            } else {
              mergedGames[idx] = {
                ...dbRow,
                score_a: patch.scoreA,
                score_b: patch.scoreB,
                serving_side: patch.servingSide,
                server_number: patch.serverNumber,
                is_final: patch.isFinal ?? dbRow.is_final,
              };
            }
          } else {
            const nowIso = new Date().toISOString();
            mergedGames.push({
              id: `live-${patch.matchId}-g${patch.gameNumber}`,
              match_id: patch.matchId,
              game_number: patch.gameNumber,
              score_a: patch.scoreA,
              score_b: patch.scoreB,
              serving_side: patch.servingSide,
              server_number: patch.serverNumber,
              is_final: patch.isFinal ?? false,
              created_at: nowIso,
              updated_at: nowIso,
            });
          }
        });

        const nowMsForMatchUmpires = Date.now();
        let mergedMatchUmpires = [...muRows];
        recentMatchUmpirePatchesRef.current.forEach((entry, key) => {
          if (entry.expiresAt <= nowMsForMatchUmpires) {
            recentMatchUmpirePatchesRef.current.delete(key);
            return;
          }
          const { patch } = entry;
          if (patch.action === 'release') {
            mergedMatchUmpires = mergedMatchUmpires.map((mu) =>
              mu.match_id === patch.matchId &&
              (!patch.umpireId || mu.umpire_id === patch.umpireId) &&
              !mu.released_at
                ? { ...mu, released_at: patch.at }
                : mu
            );
          } else if (patch.action === 'assign' && patch.umpireId) {
            mergedMatchUmpires = mergedMatchUmpires.map((mu) =>
              mu.umpire_id === patch.umpireId && mu.match_id !== patch.matchId && !mu.released_at
                ? { ...mu, released_at: patch.at }
                : mu
            );
            const already = mergedMatchUmpires.some(
              (mu) =>
                mu.match_id === patch.matchId &&
                mu.umpire_id === patch.umpireId &&
                !mu.released_at
            );
            if (!already) {
              mergedMatchUmpires.push({
                id: `live-mu-${patch.matchId}-${patch.umpireId}`,
                match_id: patch.matchId,
                umpire_id: patch.umpireId,
                court_id: patch.courtId ?? '',
                assigned_at: patch.at,
                released_at: null,
                created_at: patch.at,
                updated_at: patch.at,
              });
            }
          }
        });

        const outboxSynced = applyOutboxToTournamentRows({
          tournamentId: tid,
          rawMatches: matchRows,
          matchGames: deduplicateMatchGames(mergedGames),
          umpires: mergedUmpires,
          matchUmpires: mergedMatchUmpires,
        });

        const dedupedGames = deduplicateMatchGames(outboxSynced.matchGames);
        const callRows = (callRes.data as PlayerCall[]) ?? [];

        setRawMatches(outboxSynced.rawMatches);
        if (!mpRes.hadError && mpRows.length > 0) setMatchParticipants(mpRows);
        if (!mgRes.hadError) setMatchGames(dedupedGames);
        if (!umpRes.error) setUmpires(outboxSynced.umpires);
        if (!muRes.hadError) setMatchUmpires(outboxSynced.matchUmpires);
        if (!callRes.error) setPlayerCalls(callRows);
        if (!svfRes.hadError) setScoreVerifications(svfRows);
        if (!chRes.hadError) setMatchChallenges(chRows);
        lastLiveFetchAtRef.current = Date.now();

        const snap = latestStructuralSnapshotRef.current;
        if (
          snap &&
          snap.tournament.id === tid &&
          !mgRes.hadError &&
          !muRes.hadError &&
          !umpRes.error
        ) {
          saveTournamentBackupSnapshot({
            ...snap,
            rawMatches: outboxSynced.rawMatches,
            matchGames: dedupedGames,
            umpires: outboxSynced.umpires,
            matchUmpires: outboxSynced.matchUmpires,
            playerCalls: callRows,
            savedAt: new Date().toISOString(),
          });
        }
      };

      const p = executeDelta().finally(() => {
        if (inFlightLiveFetchRef.current?.tid === tid) {
          inFlightLiveFetchRef.current = null;
        }
      });
      inFlightLiveFetchRef.current = { tid, promise: p };
      return p;
    },
    [fetchTournamentData]
  );

  const loadTournamentBySlug = useCallback(
    async (slug: string) => {
      const sameSlug = activeSlugRef.current === slug;
      if (!sameSlug) {
        selectedScheduleVersionIdRef.current = null;
        setSelectedScheduleVersionId(null);
      }
      activeSlugRef.current = slug;
      setActiveSlug(slug);

      if (
        sameSlug &&
        latestStructuralSnapshotRef.current?.slug === slug &&
        Date.now() - lastFullFetchAtRef.current < 15_000
      ) {
        await fetchLiveTournamentDelta(latestStructuralSnapshotRef.current.tournament.id);
        return;
      }

      await fetchTournamentData(slug);
    },
    [fetchTournamentData, fetchLiveTournamentDelta]
  );

  const refreshActiveTournament = useCallback(async () => {
    if (activeSlug) {
      await fetchTournamentData(activeSlug);
    }
  }, [activeSlug, fetchTournamentData]);

  const selectScheduleVersion = useCallback(
    async (versionId: string | null) => {
      selectedScheduleVersionIdRef.current = versionId;
      setSelectedScheduleVersionId(versionId);
      if (activeSlug) {
        await fetchTournamentData(activeSlug, versionId);
      }
    },
    [activeSlug, fetchTournamentData]
  );

  const realtimeRefreshTimerRef = useRef<number | null>(null);
  const realtimeLiveDeltaTimerRef = useRef<number | null>(null);
  const realtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const broadcastTabChannelRef = useRef<BroadcastChannel | null>(null);

  const applyLiveScorePatch = useCallback((patch: LiveScorePatchPayload) => {
    const nowIso = new Date().toISOString();
    const expiresAt = Date.now() + 20000;

    const hasScoreFields =
      patch.gameNumber !== undefined &&
      patch.scoreA !== undefined &&
      patch.scoreB !== undefined &&
      patch.servingSide !== undefined &&
      patch.serverNumber !== undefined;

    if (hasScoreFields) {
      const scorePatch = {
        matchId: patch.matchId,
        gameNumber: patch.gameNumber!,
        scoreA: patch.scoreA!,
        scoreB: patch.scoreB!,
        servingSide: patch.servingSide!,
        serverNumber: patch.serverNumber!,
        isFinal: patch.isFinal,
        onlyIfMissing: patch.onlyIfMissing,
      };
      const key = `${scorePatch.matchId}:${scorePatch.gameNumber}`;
      const existingPatch = recentPatchesRef.current.get(key);
      // Never let a 0-0 onlyIfMissing broadcast overwrite a real recent score patch
      if (!scorePatch.onlyIfMissing || !existingPatch || existingPatch.expiresAt <= Date.now()) {
        recentPatchesRef.current.set(key, {
          patch: scorePatch,
          expiresAt,
        });
      }

      setMatchGames((prev) => {
        const idx = prev.findIndex(
          (g) => g.match_id === scorePatch.matchId && g.game_number === scorePatch.gameNumber
        );
        if (idx >= 0) {
          if (scorePatch.onlyIfMissing) {
            return prev;
          }
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            score_a: scorePatch.scoreA,
            score_b: scorePatch.scoreB,
            serving_side: scorePatch.servingSide,
            server_number: scorePatch.serverNumber,
            is_final: scorePatch.isFinal ?? next[idx].is_final,
            updated_at: nowIso,
          };
          return next;
        }
        const created: MatchGame = {
          id: `live-${scorePatch.matchId}-g${scorePatch.gameNumber}`,
          match_id: scorePatch.matchId,
          game_number: scorePatch.gameNumber,
          score_a: scorePatch.scoreA,
          score_b: scorePatch.scoreB,
          serving_side: scorePatch.servingSide,
          server_number: scorePatch.serverNumber,
          is_final: scorePatch.isFinal ?? false,
          created_at: nowIso,
          updated_at: nowIso,
        };
        return [...prev, created];
      });
    }

    if (
      patch.matchStatus ||
      patch.courtId !== undefined ||
      patch.actualStartAt ||
      patch.actualEndAt !== undefined ||
      patch.courtReleasedAt !== undefined ||
      patch.winnerEntryId !== undefined
    ) {
      const prevMeta = recentMatchMetaPatchesRef.current.get(patch.matchId);
      recentMatchMetaPatchesRef.current.set(patch.matchId, {
        matchId: patch.matchId,
        matchStatus: patch.matchStatus ?? prevMeta?.matchStatus,
        courtId: patch.courtId !== undefined ? patch.courtId : prevMeta?.courtId,
        actualStartAt: patch.actualStartAt ?? prevMeta?.actualStartAt,
        actualEndAt:
          patch.actualEndAt !== undefined ? patch.actualEndAt : prevMeta?.actualEndAt,
        courtReleasedAt:
          patch.courtReleasedAt !== undefined
            ? patch.courtReleasedAt
            : prevMeta?.courtReleasedAt,
        winnerEntryId:
          patch.winnerEntryId !== undefined ? patch.winnerEntryId : prevMeta?.winnerEntryId,
        expiresAt,
      });
      setRawMatches((prev) =>
        prev.map((m) =>
          m.id === patch.matchId
            ? {
                ...m,
                status: patch.matchStatus ?? m.status,
                court_id: patch.courtId !== undefined ? patch.courtId : m.court_id,
                actual_start_at: patch.actualStartAt ?? m.actual_start_at,
                actual_end_at:
                  patch.actualEndAt !== undefined ? patch.actualEndAt : m.actual_end_at,
                court_released_at:
                  patch.courtReleasedAt !== undefined
                    ? patch.courtReleasedAt
                    : m.court_released_at,
                winner_entry_id:
                  patch.winnerEntryId !== undefined ? patch.winnerEntryId : m.winner_entry_id,
                updated_at: nowIso,
              }
            : m
        )
      );
    }

    if (patch.timerPaused !== undefined) {
      const activeTid = activeTournamentIdRef.current;
      if (patch.timerPaused && patch.timerPausedAt) {
        const nextPause: MatchTimerPauseState = {
          pausedAt: patch.timerPausedAt,
          frozenMs: Math.max(0, patch.timerFrozenMs ?? 0),
          ...(patch.timerPauseReason ? { reason: patch.timerPauseReason } : {}),
        };
        if (activeTid) {
          saveMatchTimerPauseState(activeTid, patch.matchId, nextPause);
        }
        setPausedMatchTimers((prev) => ({ ...prev, [patch.matchId]: nextPause }));
      } else {
        if (activeTid) {
          saveMatchTimerPauseState(activeTid, patch.matchId, null);
        }
        setPausedMatchTimers((prev) => {
          if (!(patch.matchId in prev)) return prev;
          const next = { ...prev };
          delete next[patch.matchId];
          return next;
        });
      }
    }
  }, []);

  const publishLiveScorePatch = useCallback(
    (patch: LiveScorePatchPayload) => {
      applyLiveScorePatch(patch);
      const ch = realtimeChannelRef.current as
        | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
        | null;
      if (ch && typeof ch.send === 'function') {
        void ch.send({
          type: 'broadcast',
          event: 'live_score_patch',
          payload: patch,
        });
      }
      try {
        broadcastTabChannelRef.current?.postMessage({ kind: 'score', data: patch });
      } catch {
        // ignore BroadcastChannel errors in unsupported contexts
      }
    },
    [applyLiveScorePatch]
  );

  const applyLiveCallAlert = useCallback((alert: LiveCallAlertPayload) => {
    setLatestCallAlert(alert);
    setRawMatches((prev) =>
      prev.map((m) =>
        m.id === alert.matchId
          ? {
              ...m,
              status: m.status === 'In Progress' ? m.status : 'Called',
              court_id: alert.courtId || m.court_id,
              court_released_at: null,
              updated_at: alert.calledAt,
            }
          : m
      )
    );
  }, []);

  const publishCallAlert = useCallback(
    (alert: LiveCallAlertPayload) => {
      applyLiveCallAlert(alert);
      const ch = realtimeChannelRef.current as
        | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
        | null;
      if (ch && typeof ch.send === 'function') {
        void ch.send({
          type: 'broadcast',
          event: 'player_call_alert',
          payload: alert,
        });
      }
      try {
        broadcastTabChannelRef.current?.postMessage({ kind: 'call', data: alert });
      } catch {
        // ignore BroadcastChannel errors in unsupported contexts
      }
    },
    [applyLiveCallAlert]
  );

  const syncOfflineQueueCount = useCallback(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      const scoreCount = Array.isArray(parsed) ? parsed.length : 0;
      const outboxCount = readLiveSyncOutbox().length;
      setOfflineQueueCount(scoreCount + outboxCount);
    } catch {
      setOfflineQueueCount(readLiveSyncOutbox().length);
    }
  }, []);

  const applyLiveUmpirePatch = useCallback((patch: LiveUmpirePatchPayload) => {
    const nowIso = new Date().toISOString();
    recentUmpirePatchesRef.current.set(patch.umpireId, {
      patch,
      expiresAt: Date.now() + 20000,
    });
    setUmpires((prev) =>
      prev.map((u) =>
        u.id === patch.umpireId
          ? {
              ...u,
              display_name: patch.displayName ?? u.display_name,
              status: patch.status ?? u.status,
              updated_at: nowIso,
            }
          : u
      )
    );
  }, []);

  const publishUmpirePatch = useCallback(
    (patch: LiveUmpirePatchPayload) => {
      applyLiveUmpirePatch(patch);
      const ch = realtimeChannelRef.current as
        | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
        | null;
      if (ch && typeof ch.send === 'function') {
        void ch.send({
          type: 'broadcast',
          event: 'umpire_profile_patch',
          payload: patch,
        });
      }
      try {
        broadcastTabChannelRef.current?.postMessage({ kind: 'umpire', data: patch });
      } catch {
        // ignore BroadcastChannel errors in unsupported contexts
      }
    },
    [applyLiveUmpirePatch]
  );

  const applyLiveMatchUmpirePatch = useCallback((patch: LiveMatchUmpirePatchPayload) => {
    recentMatchUmpirePatchesRef.current.set(`${patch.matchId}:${patch.umpireId ?? 'all'}`, {
      patch,
      expiresAt: Date.now() + 20000,
    });
    setMatchUmpires((prev) => {
      if (patch.action === 'release') {
        return prev.map((mu) =>
          mu.match_id === patch.matchId &&
          (!patch.umpireId || mu.umpire_id === patch.umpireId) &&
          !mu.released_at
            ? { ...mu, released_at: patch.at }
            : mu
        );
      }
      if (!patch.umpireId) return prev;
      const releasedOthers = prev.map((mu) =>
        (mu.umpire_id === patch.umpireId && mu.match_id !== patch.matchId && !mu.released_at) ||
        (mu.match_id === patch.matchId && mu.umpire_id !== patch.umpireId && !mu.released_at)
          ? { ...mu, released_at: patch.at }
          : mu
      );
      const exists = releasedOthers.some(
        (mu) =>
          mu.match_id === patch.matchId &&
          mu.umpire_id === patch.umpireId &&
          !mu.released_at
      );
      if (exists) return releasedOthers;
      return [
        ...releasedOthers,
        {
          id: `live-mu-${patch.matchId}-${patch.umpireId}`,
          match_id: patch.matchId,
          umpire_id: patch.umpireId,
          court_id: patch.courtId ?? '',
          assigned_at: patch.at,
          released_at: null,
          created_at: patch.at,
          updated_at: patch.at,
        },
      ];
    });
  }, []);

  const publishMatchUmpirePatch = useCallback(
    (patch: LiveMatchUmpirePatchPayload) => {
      applyLiveMatchUmpirePatch(patch);
      const ch = realtimeChannelRef.current as
        | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
        | null;
      if (ch && typeof ch.send === 'function') {
        void ch.send({
          type: 'broadcast',
          event: 'match_umpire_assignment',
          payload: patch,
        });
      }
      try {
        broadcastTabChannelRef.current?.postMessage({ kind: 'match_umpire', data: patch });
      } catch {
        // ignore BroadcastChannel errors
      }
    },
    [applyLiveMatchUmpirePatch]
  );

  const applyLocalTournamentReset = useCallback(
    (tid?: string | null) => {
      recentPatchesRef.current.clear();
      recentMatchMetaPatchesRef.current.clear();
      recentUmpirePatchesRef.current.clear();
      recentMatchUmpirePatchesRef.current.clear();
      if (tid) {
        clearOfflineScoreQueueForMatches(tid);
        clearMatchTimerPauses(tid);
      }
      setPausedMatchTimers({});
      setLatestCallAlert(null);
      syncOfflineQueueCount();
      setMatchGames([]);
      setPlayerCalls([]);
      setMatchUmpires([]);
      setScoreVerifications([]);
      setMatchChallenges([]);
      setAwards([]);
      setRawMatches((prev) =>
        prev.map((m) => ({
          ...m,
          status: 'Upcoming',
          actual_start_at: null,
          actual_end_at: null,
          court_released_at: null,
          winner_entry_id: null,
        }))
      );
      setUmpires((prev) =>
        prev.map((u) => ({
          ...u,
          status: 'Available',
        }))
      );
      setResetSequence((s) => s + 1);
    },
    [syncOfflineQueueCount]
  );

  const notifyTournamentReset = useCallback(() => {
    applyLocalTournamentReset(activeTournament?.id);
    const ch = realtimeChannelRef.current as
      | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
      | null;
    if (ch && typeof ch.send === 'function') {
      void ch.send({
        type: 'broadcast',
        event: 'tournament_reset',
        payload: { at: new Date().toISOString() },
      });
    }
    try {
      broadcastTabChannelRef.current?.postMessage({ kind: 'reset' });
    } catch {
      // ignore BroadcastChannel errors in unsupported contexts
    }
  }, [activeTournament?.id, applyLocalTournamentReset]);

  const scheduleRealtimeRefresh = useCallback(() => {
    if (realtimeRefreshTimerRef.current !== null) {
      window.clearTimeout(realtimeRefreshTimerRef.current);
    }
    realtimeRefreshTimerRef.current = window.setTimeout(() => {
      realtimeRefreshTimerRef.current = null;
      void refreshActiveTournament();
    }, 350);
  }, [refreshActiveTournament]);

  const notifyRosterUpdated = useCallback(() => {
    const ch = realtimeChannelRef.current as
      | { send?: (msg: { type: 'broadcast'; event: string; payload: unknown }) => Promise<unknown> | void }
      | null;
    if (ch && typeof ch.send === 'function') {
      void ch.send({
        type: 'broadcast',
        event: 'roster_updated',
        payload: { at: new Date().toISOString() },
      });
    }
    try {
      broadcastTabChannelRef.current?.postMessage({ kind: 'roster_updated' });
    } catch {
      // ignore BroadcastChannel errors in unsupported contexts
    }
  }, []);

  const scheduleLiveDeltaRefresh = useCallback(
    (tid: string) => {
      if (realtimeLiveDeltaTimerRef.current !== null) {
        window.clearTimeout(realtimeLiveDeltaTimerRef.current);
      }
      const recentlyBroadcasted = Date.now() - lastBroadcastAppliedAtRef.current < 1500;
      const delayMs = recentlyBroadcasted ? 1300 : 500;
      realtimeLiveDeltaTimerRef.current = window.setTimeout(() => {
        realtimeLiveDeltaTimerRef.current = null;
        void fetchLiveTournamentDelta(tid);
      }, delayMs);
    },
    [fetchLiveTournamentDelta]
  );

  const sendScoreEventRow = useCallback(
    async (eventPayload: Omit<ScoreEvent, 'id' | 'created_at' | 'updated_at'>) => {
      const { error } = await supabase.from('score_events').upsert(eventPayload, {
        onConflict: 'client_event_id',
      });
      if (!error) return null;
      if (error.code === '42P10') {
        const { error: insertErr } = await supabase.from('score_events').insert(eventPayload);
        return insertErr;
      }
      return error;
    },
    []
  );

  const flushInFlightRef = useRef<Promise<void> | null>(null);
  const outboxExecQueueRef = useRef<Promise<void>>(Promise.resolve());

  const runOutboxItemSerialized = useCallback(
    (item: LiveSyncOutboxItem): Promise<string | null> => {
      return new Promise<string | null>((resolve) => {
        outboxExecQueueRef.current = outboxExecQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            if (isOutboxItemSuperseded(item)) {
              resolve(null);
              return;
            }
            const err = await executeLiveSyncOutboxItem(item);
            if (!err) {
              removeOutboxItemById(item.id);
            }
            resolve(err);
          });
      });
    },
    []
  );

  const flushOfflineQueue = useCallback(async () => {
    if (flushInFlightRef.current) return flushInFlightRef.current;

    const run = async () => {
      try {
        // 1. Replay unified live sync outbox sequentially through shared FIFO queue
        const outbox = readLiveSyncOutbox();
        if (outbox.length > 0) {
          for (const item of outbox) {
            await runOutboxItemSerialized(item);
          }
        }

        // 2. Replay audit score_events queue
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
        if (raw) {
          const queue = JSON.parse(raw) as QueuedScoreEvent[];
          if (Array.isArray(queue) && queue.length > 0) {
            const remaining: QueuedScoreEvent[] = [];
            for (const item of queue) {
              const error = await sendScoreEventRow(item.payload);
              if (error) remaining.push(item);
            }
            if (remaining.length === 0) {
              localStorage.removeItem(OFFLINE_QUEUE_KEY);
            } else {
              localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
            }
          }
        }
      } catch {
        // keep queued backup intact if still offline
      } finally {
        syncOfflineQueueCount();
      }
    };

    const p = run().finally(() => {
      flushInFlightRef.current = null;
    });
    flushInFlightRef.current = p;
    return p;
  }, [runOutboxItemSerialized, sendScoreEventRow, syncOfflineQueueCount]);

  const syncWithBackup = useCallback(
    async (
      item: LiveSyncOutboxInput
    ): Promise<{ ok: boolean; error: string | null }> => {
      const fullItem = {
        ...item,
        id: crypto.randomUUID(),
        updatedAt: new Date().toISOString(),
      } as LiveSyncOutboxItem;

      enqueueLiveSyncOutboxItem(fullItem);
      syncOfflineQueueCount();

      // If an initialization-only 0-0 item didn't replace an existing queued score, report ok
      if (fullItem.kind === 'match_game_upsert' && fullItem.onlyIfMissing) {
        const queued = readLiveSyncOutbox().some((it) => it.id === fullItem.id);
        if (!queued) {
          return { ok: true, error: null };
        }
      }

      const err = await runOutboxItemSerialized(fullItem);
      syncOfflineQueueCount();
      if (!err) {
        return { ok: true, error: null };
      }
      return { ok: false, error: err };
    },
    [runOutboxItemSerialized, syncOfflineQueueCount]
  );

  const activeTournamentId = activeTournament?.id ?? null;

  // Realtime channel scoped per tournament (Postgres Changes + instant Broadcast)
  useEffect(() => {
    if (!activeTournamentId) {
      realtimeChannelRef.current = null;
      setRealtimeConnected(false);
      return;
    }

    const tid = activeTournamentId;
    let reconnectTimer: number | null = null;
    let wasDisconnected = false;

    let tabCh: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        tabCh = new BroadcastChannel(`rallypoint-live:${tid}`);
        tabCh.onmessage = (ev) => {
          const msg = ev.data as
            | {
                kind?: string;
                data?:
                  | LiveScorePatchPayload
                  | LiveCallAlertPayload
                  | LiveUmpirePatchPayload
                  | LiveMatchUmpirePatchPayload;
              }
            | LiveScorePatchPayload
            | null;
          if (!msg || typeof msg !== 'object') return;
          if ('kind' in msg && msg.kind === 'reset') {
            applyLocalTournamentReset(tid);
            scheduleRealtimeRefresh();
          } else if ('kind' in msg && msg.kind === 'roster_updated') {
            scheduleRealtimeRefresh();
          } else if ('kind' in msg && msg.kind === 'match_umpire' && msg.data) {
            applyLiveMatchUmpirePatch(msg.data as LiveMatchUmpirePatchPayload);
          } else if ('kind' in msg && msg.kind === 'umpire' && msg.data) {
            applyLiveUmpirePatch(msg.data as LiveUmpirePatchPayload);
          } else if ('kind' in msg && msg.kind === 'call' && msg.data) {
            applyLiveCallAlert(msg.data as LiveCallAlertPayload);
          } else if ('kind' in msg && msg.kind === 'score' && msg.data) {
            applyLiveScorePatch(msg.data as LiveScorePatchPayload);
          } else if ('matchId' in msg) {
            applyLiveScorePatch(msg as LiveScorePatchPayload);
          }
        };
      }
    } catch {
      tabCh = null;
    }
    broadcastTabChannelRef.current = tabCh;

    const belongsToKnownMatch = (payload: { new?: unknown; old?: unknown }) => {
      if (knownMatchIdsRef.current.size === 0) return true;
      const newId = (payload?.new as { match_id?: string } | undefined)?.match_id;
      const oldId = (payload?.old as { match_id?: string } | undefined)?.match_id;
      const mid = newId || oldId;
      return !mid || knownMatchIdsRef.current.has(mid);
    };

    const belongsToKnownScheduleVersion = (payload: { new?: unknown; old?: unknown }) => {
      if (knownScheduleVersionIdsRef.current.size === 0) return true;
      const newId = (payload?.new as { schedule_version_id?: string } | undefined)?.schedule_version_id;
      const oldId = (payload?.old as { schedule_version_id?: string } | undefined)?.schedule_version_id;
      const svId = newId || oldId;
      return !svId || knownScheduleVersionIdsRef.current.has(svId);
    };

    const belongsToKnownEvent = (payload: { new?: unknown; old?: unknown }) => {
      if (knownEventIdsRef.current.size === 0) return true;
      const newId = (payload?.new as { event_id?: string } | undefined)?.event_id;
      const oldId = (payload?.old as { event_id?: string } | undefined)?.event_id;
      const evId = newId || oldId;
      return !evId || knownEventIdsRef.current.has(evId);
    };

    const belongsToKnownEntry = (payload: { new?: unknown; old?: unknown }) => {
      if (knownEntryIdsRef.current.size === 0) return true;
      const newId = (payload?.new as { entry_id?: string } | undefined)?.entry_id;
      const oldId = (payload?.old as { entry_id?: string } | undefined)?.entry_id;
      const entId = newId || oldId;
      return !entId || knownEntryIdsRef.current.has(entId);
    };

    const belongsToKnownPlayer = (payload: { new?: unknown; old?: unknown }) => {
      if (knownPlayerIdsRef.current.size === 0) return true;
      const newId = (payload?.new as { id?: string } | undefined)?.id;
      const oldId = (payload?.old as { id?: string } | undefined)?.id;
      const pid = newId || oldId;
      return !pid || knownPlayerIdsRef.current.has(pid);
    };

    const channel = supabase
      .channel(`tournament:${tid}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'live_score_patch' }, (msg) => {
        const payload = (msg as { payload?: LiveScorePatchPayload })?.payload;
        if (payload?.matchId) {
          lastBroadcastAppliedAtRef.current = Date.now();
          applyLiveScorePatch(payload);
        }
      })
      .on('broadcast', { event: 'umpire_profile_patch' }, (msg) => {
        const payload = (msg as { payload?: LiveUmpirePatchPayload })?.payload;
        if (payload?.umpireId) {
          lastBroadcastAppliedAtRef.current = Date.now();
          applyLiveUmpirePatch(payload);
        }
      })
      .on('broadcast', { event: 'match_umpire_assignment' }, (msg) => {
        const payload = (msg as { payload?: LiveMatchUmpirePatchPayload })?.payload;
        if (payload?.matchId) {
          lastBroadcastAppliedAtRef.current = Date.now();
          applyLiveMatchUmpirePatch(payload);
        }
      })
      .on('broadcast', { event: 'player_call_alert' }, (msg) => {
        const payload = (msg as { payload?: LiveCallAlertPayload })?.payload;
        if (payload?.matchId) {
          lastBroadcastAppliedAtRef.current = Date.now();
          applyLiveCallAlert(payload);
        }
      })
      .on('broadcast', { event: 'tournament_reset' }, () => {
        applyLocalTournamentReset(tid);
        scheduleRealtimeRefresh();
      })
      .on('broadcast', { event: 'roster_updated' }, () => {
        scheduleRealtimeRefresh();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pools', filter: `tournament_id=eq.${tid}` },
        scheduleRealtimeRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches', filter: `tournament_id=eq.${tid}` },
        () => scheduleLiveDeltaRefresh(tid)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_participants' },
        (payload) => {
          if (belongsToKnownMatch(payload)) scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entries', filter: `tournament_id=eq.${tid}` },
        scheduleRealtimeRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entry_players' },
        (payload) => {
          if (belongsToKnownEntry(payload)) scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'players' },
        (payload) => {
          if (belongsToKnownPlayer(payload)) scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_games' },
        (payload) => {
          if (belongsToKnownMatch(payload)) scheduleLiveDeltaRefresh(tid);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'player_calls', filter: `tournament_id=eq.${tid}` },
        () => scheduleLiveDeltaRefresh(tid)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'courts', filter: `tournament_id=eq.${tid}` },
        scheduleRealtimeRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'umpires', filter: `tournament_id=eq.${tid}` },
        () => scheduleLiveDeltaRefresh(tid)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_umpires' },
        (payload) => {
          if (belongsToKnownMatch(payload)) scheduleLiveDeltaRefresh(tid);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'score_verifications' },
        (payload) => {
          if (belongsToKnownMatch(payload)) scheduleLiveDeltaRefresh(tid);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_challenges' },
        (payload) => {
          if (belongsToKnownMatch(payload)) scheduleLiveDeltaRefresh(tid);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'check_ins', filter: `tournament_id=eq.${tid}` },
        scheduleRealtimeRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'schedule_items' },
        (payload) => {
          if (belongsToKnownScheduleVersion(payload)) scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'schedule_blocks' },
        (payload) => {
          if (belongsToKnownScheduleVersion(payload)) scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_awards' },
        (payload) => {
          if (belongsToKnownEvent(payload)) scheduleRealtimeRefresh();
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeConnected(true);
          void flushOfflineQueue();
          if (wasDisconnected) {
            wasDisconnected = false;
            scheduleLiveDeltaRefresh(tid);
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          wasDisconnected = true;
          setRealtimeConnected(false);
          if (reconnectTimer === null && isSupabaseConfigured) {
            reconnectTimer = window.setTimeout(() => {
              reconnectTimer = null;
              setRealtimeReconnectSeq((s) => s + 1);
            }, 5000);
          }
        }
      });

    realtimeChannelRef.current = channel;

    return () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (realtimeRefreshTimerRef.current !== null) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
      }
      if (realtimeLiveDeltaTimerRef.current !== null) {
        window.clearTimeout(realtimeLiveDeltaTimerRef.current);
        realtimeLiveDeltaTimerRef.current = null;
      }
      realtimeChannelRef.current = null;
      broadcastTabChannelRef.current = null;
      try {
        tabCh?.close();
      } catch {
        // ignore close errors
      }
      supabase.removeChannel(channel);
      setRealtimeConnected(false);
    };
  }, [
    activeTournamentId,
    realtimeReconnectSeq,
    applyLiveCallAlert,
    applyLiveScorePatch,
    applyLiveUmpirePatch,
    applyLiveMatchUmpirePatch,
    applyLocalTournamentReset,
    flushOfflineQueue,
    scheduleRealtimeRefresh,
    scheduleLiveDeltaRefresh,
  ]);

  // Fallback sync when phone wakes up, tabs change, or when WebSockets are blocked on venue Wi-Fi
  useEffect(() => {
    if (!activeTournamentId) return;

    const handleWake = () => {
      if (document.visibilityState !== 'visible') return;
      if (offlineQueueCount > 0) {
        void flushOfflineQueue();
      }
      if (Date.now() - lastLiveFetchAtRef.current > 6_000) {
        void fetchLiveTournamentDelta(activeTournamentId);
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === LIVE_SYNC_OUTBOX_KEY || e.key === OFFLINE_QUEUE_KEY) {
        syncOfflineQueueCount();
        void fetchLiveTournamentDelta(activeTournamentId);
      }
    };

    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('focus', handleWake);
    window.addEventListener('storage', handleStorage);

    let pollId: number | null = null;
    if (isSupabaseConfigured) {
      const intervalMs = realtimeConnected ? 8_000 : 5_000;
      pollId = window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (realtimeConnected) {
          if (now - lastLiveFetchAtRef.current > 6_000) {
            void fetchLiveTournamentDelta(activeTournamentId);
          }
        } else {
          if (now - lastFullFetchAtRef.current > 60_000) {
            void refreshActiveTournament();
          } else {
            void fetchLiveTournamentDelta(activeTournamentId);
          }
        }
      }, intervalMs);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('storage', handleStorage);
      if (pollId !== null) window.clearInterval(pollId);
    };
  }, [
    activeTournamentId,
    realtimeConnected,
    offlineQueueCount,
    fetchLiveTournamentDelta,
    refreshActiveTournament,
    flushOfflineQueue,
    syncOfflineQueueCount,
  ]);

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue();
      if (activeTournamentId) {
        void fetchLiveTournamentDelta(activeTournamentId);
      } else {
        void refreshActiveTournament();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [activeTournamentId, flushOfflineQueue, fetchLiveTournamentDelta, refreshActiveTournament]);

  // Auto-retry any backed-up outbox mutations every 3s until synced
  useEffect(() => {
    if (offlineQueueCount === 0 || !isSupabaseConfigured) return;
    const retryTimer = window.setInterval(() => {
      if (navigator.onLine !== false) {
        void flushOfflineQueue();
      }
    }, 3000);
    return () => window.clearInterval(retryTimer);
  }, [offlineQueueCount, flushOfflineQueue]);

  const enqueueOrSendScoreEvent = useCallback(
    async (eventPayload: Omit<ScoreEvent, 'id' | 'created_at' | 'updated_at'>) => {
      try {
        const error = await sendScoreEventRow(eventPayload);
        if (!error) return true;
      } catch {
        // network drop fallback
      }

      try {
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
        const queue = raw ? (JSON.parse(raw) as QueuedScoreEvent[]) : [];
        queue.push({ payload: eventPayload, queuedAt: new Date().toISOString() });
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
        syncOfflineQueueCount();
      } catch {
        // ignore storage quota errors
      }
      return false;
    },
    [sendScoreEventRow, syncOfflineQueueCount]
  );

  const logActivity = useCallback(
    async (params: {
      tournamentId?: string | null;
      actorUserId?: string | null;
      actorUmpireId?: string | null;
      action: string;
      entityType: string;
      entityId?: string | null;
      previousData?: Record<string, unknown> | null;
      newData?: Record<string, unknown> | null;
    }) => {
      await supabase.from('activity_logs').insert({
        tournament_id: params.tournamentId ?? null,
        actor_user_id: params.actorUserId ?? null,
        actor_umpire_id: params.actorUmpireId ?? null,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId ?? null,
        previous_data: params.previousData ?? null,
        new_data: params.newData ?? null,
      });
    },
    []
  );

  // Hydrated memos
  const events = useMemo<HydratedEvent[]>(() => {
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const divMap = new Map(divisions.map((d) => [d.id, d]));
    const ageMap = new Map(ageBrackets.map((a) => [a.id, a]));
    const fmtMap = new Map(matchFormats.map((f) => [f.id, f]));

    const sortedRaw = [...rawEvents].sort((a, b) => {
      const catA = catMap.get(a.category_id);
      const catB = catMap.get(b.category_id);
      const catOrderDiff = (catA?.display_order ?? 999) - (catB?.display_order ?? 999);
      if (catOrderDiff !== 0) return catOrderDiff;
      const divA = divMap.get(a.division_id);
      const divB = divMap.get(b.division_id);
      const divOrderDiff = (divA?.display_order ?? 999) - (divB?.display_order ?? 999);
      if (divOrderDiff !== 0) return divOrderDiff;
      return a.id.localeCompare(b.id);
    });

    const colorById = resolveEventColorMap(sortedRaw);

    return sortedRaw.map((ev) => {
      const cat = catMap.get(ev.category_id);
      const div = divMap.get(ev.division_id);
      const age = ageMap.get(ev.age_bracket_id);
      const fmt = ev.match_format_id ? fmtMap.get(ev.match_format_id) : undefined;
      return {
        ...ev,
        calendar_color: colorById.get(ev.id) ?? ev.calendar_color,
        category: cat,
        division: div,
        age_bracket: age,
        match_format: fmt,
        label: [cat?.name, div?.name, age?.name].filter(Boolean).join(' · '),
      };
    });
  }, [rawEvents, categories, divisions, ageBrackets, matchFormats]);

  const entries = useMemo<HydratedEntry[]>(() => {
    const playerMap = new Map(players.map((p) => [p.id, p]));
    return rawEntries.map((ent) => {
      const eps = entryPlayers
        .filter((ep) => ep.entry_id === ent.id)
        .sort((a, b) => a.position - b.position);
      const entPlayers = eps
        .map((ep) => playerMap.get(ep.player_id))
        .filter((p): p is Player => Boolean(p));
      const label =
        ent.team_name?.trim() ||
        entPlayers.map((p) => p.display_name || `${p.first_name} ${p.last_name}`).join(' / ') ||
        importEntryNames[ent.id] ||
        ent.reference_code;
      return {
        ...ent,
        players: entPlayers,
        label,
      };
    });
  }, [rawEntries, entryPlayers, players, importEntryNames]);

  const activeScheduleVersion = useMemo<ScheduleVersion | null>(() => {
    if (selectedScheduleVersionId) {
      const matched = scheduleVersions.find((sv) => sv.id === selectedScheduleVersionId);
      if (matched) return matched;
    }
    return scheduleVersions.find((sv) => sv.status === 'Published') ?? scheduleVersions[0] ?? null;
  }, [scheduleVersions, selectedScheduleVersionId]);

  const baseMatches = useMemo<HydratedMatch[]>(() => {
    const evMap = new Map(events.map((e) => [e.id, e]));
    const fmtMap = new Map(matchFormats.map((f) => [f.id, f]));
    const poolMap = new Map(pools.map((p) => [p.id, p]));
    const courtMap = new Map(courts.map((c) => [c.id, c]));
    const entryMap = new Map(entries.map((e) => [e.id, e]));
    const umpMap = new Map(umpires.map((u) => [u.id, u]));
    const schedMap = new Map(scheduleItems.map((si) => [si.match_id, si]));

    return rawMatches.map((m) => {
      const parts = matchParticipants.filter((mp) => mp.match_id === m.id);
      const pickBestPart = (side: 'A' | 'B') => {
        const candidates = parts.filter((p) => p.side === side);
        if (candidates.length <= 1) return candidates[0];
        return candidates.sort((a, b) => {
          const aHas = a.entry_id ? 1 : 0;
          const bHas = b.entry_id ? 1 : 0;
          if (aHas !== bHas) return bHas - aHas;
          const ta = Date.parse(a.updated_at || a.created_at || '') || 0;
          const tb = Date.parse(b.updated_at || b.created_at || '') || 0;
          return tb - ta;
        })[0];
      };
      const partA = pickBestPart('A');
      const partB = pickBestPart('B');
      const games = deduplicateMatchGames(
        matchGames.filter((g) => g.match_id === m.id)
      );
      const verifs = scoreVerifications.filter((v) => v.match_id === m.id && !v.voided_at);
      const chals = matchChallenges.filter((c) => c.match_id === m.id);
      const mu = pickAuthoritativeActiveAssignment(m.id, matchUmpires);
      const call = playerCalls.find((c) => c.match_id === m.id && !c.acknowledged_at);
      const sched = schedMap.get(m.id);
      const ev = evMap.get(m.event_id);

      return {
        ...m,
        event: ev,
        match_format: (m.match_format_id ? fmtMap.get(m.match_format_id) : undefined) ?? ev?.match_format,
        pool: m.pool_id ? poolMap.get(m.pool_id) : undefined,
        court: m.court_id
          ? courtMap.get(m.court_id)
          : sched?.court_id
            ? courtMap.get(sched.court_id)
            : undefined,
        participantA: partA
          ? { ...partA, entry: partA.entry_id ? entryMap.get(partA.entry_id) : undefined }
          : undefined,
        participantB: partB
          ? { ...partB, entry: partB.entry_id ? entryMap.get(partB.entry_id) : undefined }
          : undefined,
        games,
        schedule_item: sched,
        verifications: verifs,
        challenges: chals,
        active_umpire: mu ? umpMap.get(mu.umpire_id) : undefined,
        active_call: call,
      };
    });
  }, [
    rawMatches,
    events,
    matchFormats,
    pools,
    courts,
    entries,
    umpires,
    scheduleItems,
    matchParticipants,
    matchGames,
    scoreVerifications,
    matchChallenges,
    matchUmpires,
    playerCalls,
  ]);

  const standings = useMemo<Standing[]>(() => {
    if (!activeTournament) return [];
    const requireSig = false;
    const all: Standing[] = [];
    for (const pool of pools) {
      const rows = calculatePoolStandings(
        activeTournament.id,
        pool.event_id,
        pool,
        poolEntries,
        baseMatches,
        requireSig
      );
      all.push(...rows);
    }
    return all;
  }, [activeTournament, settings, pools, poolEntries, baseMatches]);

  const matches = useMemo<HydratedMatch[]>(() => {
    if (baseMatches.length === 0) return baseMatches;
    const entryMap = new Map(entries.map((e) => [e.id, e]));
    const isFinishedStatus = (status: MatchStatus) =>
      status === 'Completed' || status === 'Pending Signature' || status === 'Forfeited';

    // Determine which pools have completed all of their non-cancelled Round Robin matches
    const completedPoolIds = new Set<string>();
    const standingByPoolRank = new Map<string, string>();
    for (const st of standings) {
      standingByPoolRank.set(`${st.pool_id}:${st.rank}`, st.entry_id);
    }

    for (const pool of pools) {
      const peIds = new Set(
        poolEntries.filter((pe) => pe.pool_id === pool.id).map((pe) => pe.entry_id)
      );
      const relevantRrMatches = baseMatches.filter((m) => {
        const isRr = String(m.stage || '').trim().toLowerCase() === 'round robin';
        if (!isRr || m.status === 'Cancelled') return false;
        const a = m.participantA?.entry_id;
        const b = m.participantB?.entry_id;
        // Skip orphaned placeholder rows that have no participants assigned
        if (!a && !b) return false;
        if (m.pool_id === pool.id) return true;
        if (!m.pool_id && m.event_id === pool.event_id) {
          return Boolean(a && b && peIds.has(a) && peIds.has(b));
        }
        return false;
      });
      if (
        relevantRrMatches.length > 0 &&
        relevantRrMatches.every((m) => isFinishedStatus(m.status))
      ) {
        completedPoolIds.add(pool.id);
      }
    }

    const resolveMatchOutcome = (m: HydratedMatch): { winnerId?: string; loserId?: string } => {
      const hasDecidedFinalGame = m.games.some((g) => g.is_final && g.score_a !== g.score_b);
      const isReleasedWithScore =
        Boolean(m.court_released_at) && m.games.some((g) => g.score_a !== g.score_b);
      const effectivelyFinished =
        isFinishedStatus(m.status) ||
        Boolean(m.winner_entry_id) ||
        Boolean(m.actual_end_at) ||
        hasDecidedFinalGame ||
        isReleasedWithScore;
      if (!effectivelyFinished) return {};
      const aId = m.participantA?.entry_id ?? undefined;
      const bId = m.participantB?.entry_id ?? undefined;
      let winnerId = m.winner_entry_id ?? undefined;
      if (!winnerId && aId && bId && m.games.length > 0) {
        let gamesA = 0;
        let gamesB = 0;
        let ptsA = 0;
        let ptsB = 0;
        for (const g of m.games) {
          ptsA += g.score_a;
          ptsB += g.score_b;
          if (g.score_a > g.score_b) gamesA += 1;
          else if (g.score_b > g.score_a) gamesB += 1;
        }
        if (gamesA > gamesB) winnerId = aId;
        else if (gamesB > gamesA) winnerId = bId;
        else if (ptsA > ptsB) winnerId = aId;
        else if (ptsB > ptsA) winnerId = bId;
      }
      if (!winnerId) return {};
      const loserId =
        aId && winnerId === aId ? bId : bId && winnerId === bId ? aId : undefined;
      return { winnerId, loserId };
    };

    // Pre-index semifinals per event (sorted by match_number) as fallback when Gold/Bronze source_match_id is missing
    const semifinalsByEvent = new Map<string, HydratedMatch[]>();
    for (const m of baseMatches) {
      if (normalizeStageKind(m.stage) === 'semifinal') {
        const list = semifinalsByEvent.get(m.event_id) ?? [];
        list.push(m);
        semifinalsByEvent.set(m.event_id, list);
      }
    }
    semifinalsByEvent.forEach((list) => list.sort((a, b) => a.match_number - b.match_number));

    let working = baseMatches;
    // Multi-pass resolution: pass 1 resolves Pool Rank (Semifinals), passes 2+ propagate Winner/Loser (Gold/Bronze)
    for (let pass = 0; pass < 3; pass += 1) {
      const lookup = new Map(working.map((m) => [m.id, m]));
      let changed = false;

      const next = working.map((m) => {
        const mStageKind = normalizeStageKind(m.stage);
        const eventSemis = semifinalsByEvent.get(m.event_id) ?? [];

        const resolveSide = (
          side: 'A' | 'B',
          part: (MatchParticipant & { entry?: HydratedEntry }) | undefined
        ): (MatchParticipant & { entry?: HydratedEntry }) | undefined => {
          if (part?.entry_id && entryMap.has(part.entry_id)) return part;

          let resolvedEntryId: string | undefined;
          let fallbackSourceType: MatchParticipant['source_type'] | undefined;
          let fallbackSourceMatchId: string | undefined;
          const rankNum = part?.source_rank != null ? Number(part.source_rank) : NaN;
          const srcTypeNorm = String(part?.source_type ?? '').trim().toLowerCase();

          if (
            srcTypeNorm === 'pool rank' &&
            part?.source_pool_id &&
            Number.isFinite(rankNum) &&
            completedPoolIds.has(part.source_pool_id)
          ) {
            resolvedEntryId = standingByPoolRank.get(`${part.source_pool_id}:${rankNum}`);
          } else if (
            (srcTypeNorm === 'winner of match' || srcTypeNorm === 'loser of match') &&
            part?.source_match_id
          ) {
            const srcMatch = lookup.get(part.source_match_id);
            if (srcMatch) {
              const { winnerId, loserId } = resolveMatchOutcome(srcMatch);
              resolvedEntryId = srcTypeNorm === 'winner of match' ? winnerId : loserId;
            }
          } else if (
            (mStageKind === 'gold' || mStageKind === 'bronze') &&
            eventSemis.length === 2 &&
            srcTypeNorm !== 'pool rank' &&
            !part?.source_match_id
          ) {
            // Fallback for legacy or manually edited Gold/Bronze matches missing source_match_id
            const sfIdx = side === 'A' ? 0 : 1;
            const sfBase = eventSemis[sfIdx];
            const sfLive = sfBase ? lookup.get(sfBase.id) : undefined;
            if (sfLive) {
              const { winnerId, loserId } = resolveMatchOutcome(sfLive);
              fallbackSourceType =
                mStageKind === 'gold' ? 'Winner of Match' : 'Loser of Match';
              fallbackSourceMatchId = sfLive.id;
              resolvedEntryId = mStageKind === 'gold' ? winnerId : loserId;
            }
          }

          if (!resolvedEntryId) return part;
          const resolvedEntry = entryMap.get(resolvedEntryId);
          if (!resolvedEntry) return part;
          changed = true;
          if (part) {
            return {
              ...part,
              entry_id: resolvedEntryId,
              entry: resolvedEntry,
            };
          }
          return {
            id: `auto-${m.id}-${side}`,
            match_id: m.id,
            side,
            entry_id: resolvedEntryId,
            entry: resolvedEntry,
            source_type: fallbackSourceType ?? 'Winner of Match',
            source_match_id: fallbackSourceMatchId ?? null,
            created_at: m.created_at,
            updated_at: m.updated_at,
          };
        };

        const nextA = resolveSide('A', m.participantA);
        const nextB = resolveSide('B', m.participantB);
        if (nextA === m.participantA && nextB === m.participantB) return m;
        return {
          ...m,
          participantA: nextA,
          participantB: nextB,
        };
      });

      working = next;
      if (!changed) break;
    }

    return working;
  }, [baseMatches, entries, pools, poolEntries, standings]);

  return (
    <TournamentContext.Provider
      value={{
        tournaments,
        tournamentsLoading,
        dbError,
        activeTournament,
        settings,
        categories,
        divisions,
        ageBrackets,
        matchFormats,
        events,
        courts,
        players,
        entries,
        pools,
        poolEntries,
        matches,
        scheduleVersions,
        activeScheduleVersion,
        scheduleItems,
        scheduleBlocks,
        umpires,
        matchUmpires,
        playerCalls,
        checkIns,
        standings,
        awards,
        activityLogs,
        realtimeConnected,
        offlineQueueCount,
        latestCallAlert,
        pausedMatchTimers,
        resetSequence,
        loadingTournamentData,
        loadTournaments,
        loadTournamentBySlug,
        refreshActiveTournament,
        selectScheduleVersion,
        publishLiveScorePatch,
        publishUmpirePatch,
        publishMatchUmpirePatch,
        publishCallAlert,
        notifyTournamentReset,
        notifyRosterUpdated,
        enqueueOrSendScoreEvent,
        syncWithBackup,
        flushOfflineQueue,
        logActivity,
      }}
    >
      {children}
    </TournamentContext.Provider>
  );
};

export function useTournament(): TournamentContextValue {
  const ctx = useContext(TournamentContext);
  if (!ctx) throw new Error('useTournament must be used inside TournamentProvider');
  return ctx;
}
