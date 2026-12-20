import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  DoorOpen,
  Edit2,
  Gavel,
  Lock,
  Pause,
  Play,
  Undo2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { EntryPlayers, MatchupCard, resolveMatchSide } from '../components/MatchupDisplay';
import { useTournament } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { formatStageTag, persistPlayoffAdvancement } from '../lib/playoffAdvancement';
import { navigate, tournamentBasePath } from '../lib/routing';
import {
  hasPendingGameOutboxItem,
  hasPendingMatchOutboxItem,
  loadUmpireSessionBackup,
  saveUmpireSessionBackup,
} from '../lib/liveSyncBackup';
import {
  cascadeCourtEstimates,
  evaluateBestOf5SeriesMatches,
  type BestOf5SeriesEvaluation,
} from '../lib/tournamentEngine';
import { clearUnneededBestOf5ScheduleMatches } from '../lib/seriesCleanup';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { verifyUmpireAccessToken } from '../lib/umpireLinks';
import type { HydratedMatch, UmpireStatus } from '../types/database';

interface UmpireScoringPageProps {
  slug: string;
  token?: string;
  umpireId?: string;
}

function formatElapsedMs(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface RallySnapshot {
  matchId: string;
  gameNumber: number;
  scoreA: number;
  scoreB: number;
  servingSide: 'A' | 'B';
  serverNumber: 1 | 2;
  sidesSwapped: boolean;
  playerSwappedA: boolean;
  playerSwappedB: boolean;
  courtChangeAlertVisible: boolean;
  label: string;
}

export const UmpireScoringPage: React.FC<UmpireScoringPageProps> = ({
  slug,
  token,
  umpireId: initialUmpireId,
}) => {
  const {
    activeTournament,
    loadingTournamentData,
    courts,
    umpires,
    pools,
    matches,
    matchUmpires,
    scheduleVersions,
    scheduleItems,
    realtimeConnected,
    offlineQueueCount,
    pausedMatchTimers,
    resetSequence,
    loadTournamentBySlug,
    refreshActiveTournament,
    publishLiveScorePatch,
    publishUmpirePatch,
    publishMatchUmpirePatch,
    enqueueOrSendScoreEvent,
    syncWithBackup,
    flushOfflineQueue,
  } = useTournament();

  const [linkStatus, setLinkStatus] = useState<'checking' | 'valid' | 'missing' | 'invalid'>(
    'checking'
  );
  const [selectedCourtId, setSelectedCourtId] = useState<string>('');
  const [activeMatchId, setActiveMatchId] = useState<string>('');
  const [activeGameNumber, setActiveGameNumber] = useState<number>(1);
  const [seqCounter, setSeqCounter] = useState<number>(1);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [endingMatch, setEndingMatch] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [editingOwnName, setEditingOwnName] = useState(false);
  const [ownNameDraft, setOwnNameDraft] = useState('');
  const [savingOwnName, setSavingOwnName] = useState(false);
  const [acceptingCallMatchId, setAcceptingCallMatchId] = useState<string | null>(null);
  const [dismissedCallMatchIds, setDismissedCallMatchIds] = useState<string[]>([]);
  const [sidesSwapped, setSidesSwapped] = useState(false);
  const [playerSwappedA, setPlayerSwappedA] = useState(false);
  const [playerSwappedB, setPlayerSwappedB] = useState(false);
  const [firstServeSide, setFirstServeSide] = useState<'A' | 'B'>('A');
  const [undoStack, setUndoStack] = useState<RallySnapshot[]>([]);
  const [courtChangeAlertVisible, setCourtChangeAlertVisible] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [nextQueuedPrompt, setNextQueuedPrompt] = useState<{
    courtId: string;
    courtName: string;
    matchId: string;
  } | null>(null);
  const seqRef = useRef<number>(1);
  const undoStackRef = useRef<RallySnapshot[]>([]);
  const firstServeChosenRef = useRef<boolean>(false);
  const resetEpochRef = useRef<number>(0);
  const prevResetSeqRef = useRef<number>(resetSequence);
  const openedMatchHadProgressRef = useRef<boolean>(false);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const manualCourtBrowseRef = useRef<boolean>(false);
  const lastLocalTapRef = useRef<{ matchId: string; gameNumber: number; at: number } | null>(null);
  const liveGameRef = useRef<{
    matchId: string;
    gameNumber: number;
    scoreA: number;
    scoreB: number;
    servingSide: 'A' | 'B';
    serverNumber: 1 | 2;
  } | null>(null);

  const poolLookup = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);
  const matchLookup = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const seriesByEventId = useMemo(() => {
    const grouped = new Map<string, HydratedMatch[]>();
    matches.forEach((m) => {
      const arr = grouped.get(m.event_id) ?? [];
      arr.push(m);
      grouped.set(m.event_id, arr);
    });
    const out = new Map<string, BestOf5SeriesEvaluation>();
    grouped.forEach((evMatches, evId) => {
      const evalRes = evaluateBestOf5SeriesMatches(evMatches);
      if (evalRes.isSeries) out.set(evId, evalRes);
    });
    return out;
  }, [matches]);

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  useEffect(() => {
    let active = true;
    const verify = async () => {
      if (loadingTournamentData && !activeTournament) {
        if (active) setLinkStatus('checking');
        return;
      }
      if (!activeTournament) {
        return;
      }
      const uid = initialUmpireId?.trim();
      const rawTok = token?.trim();
      if (!uid) {
        if (active) setLinkStatus('missing');
        return;
      }
      const matched = umpires.some((u) => u.id === uid);
      if (!matched) {
        if (active) setLinkStatus('invalid');
        return;
      }
      const result = await verifyUmpireAccessToken({
        umpireId: uid,
        token: rawTok,
        scheduleVersions,
      });
      if (active) {
        setLinkStatus(result);
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [activeTournament, loadingTournamentData, initialUmpireId, token, umpires, scheduleVersions]);

  const activeUmpire =
    linkStatus === 'valid' && initialUmpireId
      ? umpires.find((u) => u.id === initialUmpireId.trim()) ?? null
      : null;

  useEffect(() => {
    if (activeUmpire) {
      void flushOfflineQueue();
    }
  }, [activeUmpire?.id, flushOfflineQueue]);

  const sessionRestoredRef = useRef<boolean>(false);

  // Restore saved local session or auto-open the match currently assigned to this umpire
  useEffect(() => {
    if (!activeTournament || !activeUmpire || manualCourtBrowseRef.current) return;
    if (activeMatchId || selectedCourtId) return;

    const assignedActive =
      matches.find(
        (m) => m.active_umpire?.id === activeUmpire.id && m.status === 'In Progress'
      ) ??
      matches.find(
        (m) => m.active_umpire?.id === activeUmpire.id && m.status === 'Called'
      );

    if (assignedActive) {
      const courtId =
        assignedActive.court_id || assignedActive.schedule_item?.court_id || '';
      if (courtId) setSelectedCourtId(courtId);
      setActiveMatchId(assignedActive.id);
      const latestGame = assignedActive.games[assignedActive.games.length - 1];
      setActiveGameNumber(latestGame?.game_number ?? 1);
      sessionRestoredRef.current = true;
      return;
    }

    if (!sessionRestoredRef.current) {
      const savedSession = loadUmpireSessionBackup(activeTournament.id, activeUmpire.id);
      sessionRestoredRef.current = true;
      if (savedSession?.matchId) {
        const savedMatch = matches.find((m) => m.id === savedSession.matchId);
        if (
          savedMatch &&
          !['Completed', 'Cancelled', 'Forfeited'].includes(savedMatch.status) &&
          (!savedMatch.active_umpire || savedMatch.active_umpire.id === activeUmpire.id)
        ) {
          const cid =
            savedMatch.court_id ||
            savedMatch.schedule_item?.court_id ||
            savedSession.courtId ||
            '';
          if (cid) setSelectedCourtId(cid);
          setActiveMatchId(savedMatch.id);
          setActiveGameNumber(
            savedSession.gameNumber ||
              savedMatch.games[savedMatch.games.length - 1]?.game_number ||
              1
          );
          setSidesSwapped(Boolean(savedSession.sidesSwapped));
          if (savedSession.seqCounter > seqRef.current) {
            seqRef.current = savedSession.seqCounter;
            setSeqCounter(savedSession.seqCounter);
          }
        }
      }
    }
  }, [activeTournament, activeUmpire, matches, activeMatchId, selectedCourtId]);

  const activeMatch = useMemo(() => {
    if (activeMatchId) return matches.find((m) => m.id === activeMatchId) ?? null;
    if (!selectedCourtId) return null;
    return getCourtMatchQueue(selectedCourtId, matches).activeMatch;
  }, [matches, activeMatchId, selectedCourtId]);

  // Keep selectedCourtId aligned if Match Control moves the active match to another court
  useEffect(() => {
    if (!activeMatch) return;
    const authoritativeCourtId =
      activeMatch.court_id || activeMatch.schedule_item?.court_id || '';
    if (authoritativeCourtId && authoritativeCourtId !== selectedCourtId) {
      setSelectedCourtId(authoritativeCourtId);
    }
  }, [activeMatch, selectedCourtId]);

  // Persist local umpire session backup whenever active match/game state updates
  useEffect(() => {
    if (!activeTournament || !activeUmpire) return;
    if (!activeMatchId) return;
    saveUmpireSessionBackup(activeTournament.id, activeUmpire.id, {
      courtId: selectedCourtId,
      matchId: activeMatchId,
      gameNumber: activeGameNumber,
      sidesSwapped,
      seqCounter,
      updatedAt: new Date().toISOString(),
    });
  }, [
    activeTournament,
    activeUmpire,
    activeMatchId,
    selectedCourtId,
    activeGameNumber,
    sidesSwapped,
    seqCounter,
  ]);

  const currentGame = useMemo(() => {
    if (!activeMatch) return null;
    return (
      activeMatch.games.find((g) => g.game_number === activeGameNumber) ??
      activeMatch.games[activeMatch.games.length - 1] ??
      null
    );
  }, [activeMatch, activeGameNumber]);

  useEffect(() => {
    if (resetSequence === prevResetSeqRef.current) return;
    prevResetSeqRef.current = resetSequence;
    resetEpochRef.current += 1;
    openedMatchHadProgressRef.current = false;
    manualCourtBrowseRef.current = false;
    lastLocalTapRef.current = null;
    liveGameRef.current = null;
    seqRef.current = 1;
    setSeqCounter(1);
    setActiveGameNumber(1);
    setActiveMatchId('');
    setSelectedCourtId('');
    setNextQueuedPrompt(null);
    setDismissedCallMatchIds([]);
    setAcceptingCallMatchId(null);
    setEndingMatch(false);
    setResolutionNotes({});
    setSidesSwapped(false);
    setPlayerSwappedA(false);
    setPlayerSwappedB(false);
    firstServeChosenRef.current = false;
    setFirstServeSide('A');
    undoStackRef.current = [];
    setUndoStack([]);
    setCourtChangeAlertVisible(false);
    setStatusFeedback('Tournament progress was reset to zero. Ready for the next court call.');
  }, [resetSequence]);

  useEffect(() => {
    if (!activeMatch) {
      openedMatchHadProgressRef.current = false;
      if (activeTournament && !loadingTournamentData && pendingSyncCount === 0 && activeMatchId) {
        if (hasPendingMatchOutboxItem(activeTournament.id, activeMatchId)) {
          return;
        }
        setActiveMatchId('');
        setActiveGameNumber(1);
        seqRef.current = 1;
        setSeqCounter(1);
        setNextQueuedPrompt(null);
      }
      return;
    }

    const matchCurrentlyHasProgress =
      activeMatch.status !== 'Upcoming' ||
      activeMatch.games.length > 0 ||
      Boolean(activeMatch.active_umpire) ||
      Boolean(activeMatch.active_call) ||
      Boolean(activeMatch.actual_start_at);

    if (matchCurrentlyHasProgress) {
      openedMatchHadProgressRef.current = true;
      return;
    }

    // Never treat a transient refresh/load or a match with pending local outbox items as a reset
    if (
      loadingTournamentData ||
      pendingSyncCount > 0 ||
      (activeTournament && hasPendingMatchOutboxItem(activeTournament.id, activeMatch.id))
    ) {
      return;
    }

    // Match returned to clean Upcoming 0-0 state (e.g. reset via DB refresh/polling)
    if (activeMatch.status === 'Upcoming' && activeMatch.games.length === 0) {
      setActiveGameNumber((prev) => (prev === 1 ? prev : 1));
      seqRef.current = 1;
      setSeqCounter((prev) => (prev === 1 ? prev : 1));
      setNextQueuedPrompt(null);
      liveGameRef.current = null;
      lastLocalTapRef.current = null;

      if (
        openedMatchHadProgressRef.current ||
        (activeMatchId &&
          !activeMatch.court_id &&
          !activeMatch.schedule_item &&
          !activeMatch.active_umpire)
      ) {
        resetEpochRef.current += 1;
        openedMatchHadProgressRef.current = false;
        manualCourtBrowseRef.current = false;
        setActiveMatchId('');
        setSelectedCourtId('');
        setDismissedCallMatchIds([]);
        setStatusFeedback('Tournament progress was reset to zero. Ready for the next court call.');
      }
    }
  }, [activeMatch, activeMatchId, activeTournament, loadingTournamentData, pendingSyncCount]);

  useEffect(() => {
    if (!activeMatch) {
      liveGameRef.current = null;
      return;
    }
    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const recentTap = lastLocalTapRef.current;
    const isWithinLocalTapWindow =
      recentTap &&
      recentTap.matchId === activeMatch.id &&
      recentTap.gameNumber === gNum &&
      Date.now() - recentTap.at < 15000 &&
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current?.gameNumber === gNum;

    if (
      isWithinLocalTapWindow ||
      pendingSyncCount > 0 ||
      (activeTournament && hasPendingGameOutboxItem(activeTournament.id, activeMatch.id, gNum))
    ) {
      return;
    }

    liveGameRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: currentGame?.score_a ?? 0,
      scoreB: currentGame?.score_b ?? 0,
      servingSide: currentGame?.serving_side ?? 'A',
      serverNumber:
        currentGame?.server_number ??
        (activeMatch.event?.category?.play_type === 'Singles' ||
        (activeMatch.participantA?.entry?.players?.length === 1 &&
          activeMatch.participantB?.entry?.players?.length === 1)
          ? 1
          : 2),
    };
  }, [activeMatch, currentGame, activeGameNumber, activeTournament, pendingSyncCount]);

  const matchFormat = activeMatch?.match_format ?? activeMatch?.event?.match_format;
  const bestOf = matchFormat?.best_of ?? 1;
  const targetScore = matchFormat?.target_score ?? 11;
  const winBy = matchFormat?.win_by ?? 2;
  const scoringType = matchFormat?.scoring_type ?? 'Side-out';
  const isSingles = Boolean(
    activeMatch?.event?.category?.play_type === 'Singles' ||
      (activeMatch?.participantA?.entry?.players?.length === 1 &&
        activeMatch?.participantB?.entry?.players?.length === 1)
  );
  const isDoubles = !isSingles;
  const initialServerNumber: 1 | 2 = isDoubles ? 2 : 1;
  const isMatchStarted = activeMatch?.status === 'In Progress';

  useEffect(() => {
    undoStackRef.current = [];
    setUndoStack([]);
    setPlayerSwappedA(false);
    setPlayerSwappedB(false);
    firstServeChosenRef.current = false;
    setFirstServeSide(activeGameNumber % 2 === 1 ? 'A' : 'B');
  }, [activeMatchId, activeGameNumber]);

  useEffect(() => {
    if (!firstServeChosenRef.current && currentGame) {
      setFirstServeSide(currentGame.serving_side);
    }
  }, [currentGame?.id, currentGame?.serving_side]);

  const effectiveServingSide: 'A' | 'B' =
    !currentGame ||
    (!isMatchStarted &&
      firstServeChosenRef.current &&
      currentGame.score_a === 0 &&
      currentGame.score_b === 0)
      ? firstServeSide
      : currentGame.serving_side;

  const isZeroZeroStart =
    Boolean(activeMatch) &&
    activeMatch?.status !== 'Completed' &&
    (!currentGame || (currentGame.score_a === 0 && currentGame.score_b === 0));

  const getSideLabel = (side: 'A' | 'B'): string => {
    const part = side === 'A' ? activeMatch?.participantA : activeMatch?.participantB;
    const entry = part?.entry;
    if (entry?.team_name?.trim()) return entry.team_name.trim();
    const names = (entry?.players ?? [])
      .map((p) => p.display_name || `${p.first_name} ${p.last_name}`.trim())
      .filter(Boolean);
    if (names.length > 0) return names.join(' / ');
    if (part) {
      const resolved = resolveMatchSide(part, poolLookup, matchLookup);
      if (resolved.names.length > 0) return resolved.names.join(' / ');
    }
    return `Side ${side}`;
  };

  const handleSelectFirstServe = (side: 'A' | 'B') => {
    if (!activeMatch || !activeTournament) return;
    if (!isZeroZeroStart) return;
    firstServeChosenRef.current = true;
    setFirstServeSide(side);

    if (!isMatchStarted) {
      setStatusFeedback(
        `First serve (${isDoubles ? '0–0–2' : '0–0'}) set to Side ${side} (${getSideLabel(side)}). Tap Start Match to begin.`
      );
      return;
    }

    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    liveGameRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: 0,
      scoreB: 0,
      servingSide: side,
      serverNumber: initialServerNumber,
    };
    lastLocalTapRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      at: Date.now(),
    };
    publishLiveScorePatch({
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: 0,
      scoreB: 0,
      servingSide: side,
      serverNumber: initialServerNumber,
      isFinal: false,
    });
    const tournamentId = activeTournament.id;
    const matchId = activeMatch.id;
    const tapEpoch = resetEpochRef.current;
    setPendingSyncCount((c) => c + 1);
    writeQueueRef.current = writeQueueRef.current
      .then(async () => {
        if (resetEpochRef.current !== tapEpoch) return;
        const res = await syncWithBackup({
          kind: 'match_game_upsert',
          tournamentId,
          matchId,
          gameNumber: gNum,
          scoreA: 0,
          scoreB: 0,
          servingSide: side,
          serverNumber: initialServerNumber,
          isFinal: false,
        });
        if (!res.ok) {
          setStatusFeedback(`First serve saved locally (${res.error ?? 'retrying sync'}).`);
        } else {
          setStatusFeedback(
            `First serve (${isDoubles ? '0–0–2' : '0–0'}) switched to Side ${side} (${getSideLabel(side)}).`
          );
        }
      })
      .finally(() => {
        setPendingSyncCount((c) => Math.max(0, c - 1));
      });
  };

  const gamesWonA = activeMatch
    ? activeMatch.games.filter((g) => g.is_final && g.score_a > g.score_b).length
    : 0;
  const gamesWonB = activeMatch
    ? activeMatch.games.filter((g) => g.is_final && g.score_b > g.score_a).length
    : 0;
  const gamesNeededToWin = Math.ceil(bestOf / 2);

  const openChallenges = useMemo(
    () =>
      matches
        .flatMap((m) => m.challenges.map((c) => ({ match: m, challenge: c })))
        .filter((x) => x.challenge.status === 'Open' || x.challenge.status === 'Under Review'),
    [matches]
  );

  const calledUnassignedMatches = useMemo(
    () =>
      matches
        .filter(
          (m) =>
            m.status === 'Called' &&
            !m.active_umpire &&
            !dismissedCallMatchIds.includes(m.id)
        )
        .sort((a, b) => {
          const ta = Date.parse(a.active_call?.called_at ?? a.updated_at ?? '') || 0;
          const tb = Date.parse(b.active_call?.called_at ?? b.updated_at ?? '') || 0;
          return tb - ta;
        }),
    [matches, dismissedCallMatchIds]
  );

  const activePauseState =
    activeMatch && activeMatch.status === 'In Progress'
      ? (pausedMatchTimers[activeMatch.id] ?? null)
      : null;
  const isTimerPaused = Boolean(activePauseState);

  const hasTimerNeed =
    Boolean(activeMatch && (activeMatch.status === 'In Progress' || activeMatch.status === 'Called')) ||
    calledUnassignedMatches.length > 0;

  useEffect(() => {
    if (!hasTimerNeed) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [hasTimerNeed]);

  const handlePauseTimer = (reason = 'Timeout') => {
    if (!activeMatch || !activeTournament) return;
    if (activeMatch.status !== 'In Progress' || !activeMatch.actual_start_at) return;
    if (activePauseState) return;
    const startMs = Date.parse(activeMatch.actual_start_at);
    const now = Date.now();
    const frozenMs = Number.isFinite(startMs) ? Math.max(0, now - startMs) : 0;
    const pausedAtIso = new Date(now).toISOString();

    publishLiveScorePatch({
      matchId: activeMatch.id,
      timerPaused: true,
      timerPausedAt: pausedAtIso,
      timerFrozenMs: frozenMs,
      timerPauseReason: reason,
    });

    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const curA =
      liveGameRef.current?.matchId === activeMatch.id && liveGameRef.current.gameNumber === gNum
        ? liveGameRef.current.scoreA
        : (currentGame?.score_a ?? 0);
    const curB =
      liveGameRef.current?.matchId === activeMatch.id && liveGameRef.current.gameNumber === gNum
        ? liveGameRef.current.scoreB
        : (currentGame?.score_b ?? 0);
    const nextSeq = Math.max(seqCounter, seqRef.current) + 1;
    seqRef.current = nextSeq;
    setSeqCounter(nextSeq);

    void enqueueOrSendScoreEvent({
      tournament_id: activeTournament.id,
      match_id: activeMatch.id,
      game_number: gNum,
      sequence_number: nextSeq,
      event_type: 'Timeout',
      score_a_after: curA,
      score_b_after: curB,
      recorded_by_umpire_id: activeUmpire?.id ?? null,
      client_event_id: crypto.randomUUID(),
      recorded_at: pausedAtIso,
    });

    setStatusFeedback(`Match timer paused (${reason}) at ${formatElapsedMs(frozenMs)}.`);
  };

  const handleSetPauseReason = (reason: string) => {
    if (!activeMatch || !activePauseState) return;
    publishLiveScorePatch({
      matchId: activeMatch.id,
      timerPaused: true,
      timerPausedAt: activePauseState.pausedAt,
      timerFrozenMs: activePauseState.frozenMs,
      timerPauseReason: reason,
    });
  };

  const handleResumeTimer = async () => {
    if (!activeMatch || !activeTournament || !activePauseState) return;
    const now = Date.now();
    const pausedAtMs = Date.parse(activePauseState.pausedAt);
    const startMs = activeMatch.actual_start_at ? Date.parse(activeMatch.actual_start_at) : NaN;
    const pauseDurationMs = Number.isFinite(pausedAtMs) ? Math.max(0, now - pausedAtMs) : 0;
    const shiftedStartIso = Number.isFinite(startMs)
      ? new Date(startMs + pauseDurationMs).toISOString()
      : activeMatch.actual_start_at ?? new Date(now - activePauseState.frozenMs).toISOString();

    publishLiveScorePatch({
      matchId: activeMatch.id,
      actualStartAt: shiftedStartIso,
      timerPaused: false,
      timerPausedAt: null,
      timerFrozenMs: null,
      timerPauseReason: null,
    });

    const res = await syncWithBackup({
      kind: 'match_patch',
      tournamentId: activeTournament.id,
      matchId: activeMatch.id,
      patch: {
        actual_start_at: shiftedStartIso,
      },
    });

    if (!res.ok) {
      setStatusFeedback(
        `Timer resumed locally (${formatElapsedMs(pauseDurationMs)} paused; syncing...).`
      );
    } else {
      setStatusFeedback(`Match timer resumed (paused ${formatElapsedMs(pauseDurationMs)}).`);
    }
  };

  const handleUmpireStatusChange = async (newStatus: UmpireStatus) => {
    if (!activeUmpire || !activeTournament) return;
    publishUmpirePatch({ umpireId: activeUmpire.id, status: newStatus });
    const res = await syncWithBackup({
      kind: 'umpire_patch',
      tournamentId: activeTournament.id,
      umpireId: activeUmpire.id,
      status: newStatus,
    });
    if (!res.ok) {
      setStatusFeedback(`Status saved to local backup (${res.error ?? 'retrying sync'}).`);
      return;
    }
    await refreshActiveTournament();
  };

  const handleSaveOwnName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUmpire || !activeTournament) return;
    const trimmed = ownNameDraft.trim();
    if (!trimmed) return;
    setSavingOwnName(true);
    try {
      publishUmpirePatch({ umpireId: activeUmpire.id, displayName: trimmed });
      const res = await syncWithBackup({
        kind: 'umpire_patch',
        tournamentId: activeTournament.id,
        umpireId: activeUmpire.id,
        displayName: trimmed,
      });
      setEditingOwnName(false);
      if (!res.ok) {
        setStatusFeedback(
          `Name updated locally and queued for backup sync (${res.error ?? 'retrying'}).`
        );
        return;
      }
      setStatusFeedback(`Name updated to "${trimmed}".`);
      await refreshActiveTournament();
    } finally {
      setSavingOwnName(false);
    }
  };

  const handleAcceptCourtCall = async (match: HydratedMatch) => {
    if (!activeTournament || !activeUmpire || acceptingCallMatchId) return;
    setAcceptingCallMatchId(match.id);
    setStatusFeedback(null);
    try {
      // Prevent two available umpires from double-claiming the same court call when online
      try {
        const { data: existingRows } = await supabase
          .from('match_umpires')
          .select('id, umpire_id')
          .eq('match_id', match.id)
          .is('released_at', null);

        const claimedByOther = (existingRows ?? []).find(
          (r: { umpire_id?: string | null }) => r.umpire_id && r.umpire_id !== activeUmpire.id
        );
        if (claimedByOther) {
          setStatusFeedback('This court call was already accepted by another umpire.');
          await refreshActiveTournament();
          return;
        }
      } catch {
        // Offline / unreachable: proceed with local backup + outbox
      }

      const effectiveCourtId =
        match.court_id ||
        match.schedule_item?.court_id ||
        courts.find((c) => c.is_active)?.id ||
        courts[0]?.id ||
        '';
      const nowIso = new Date().toISOString();

      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: match.id,
        umpireId: activeUmpire.id,
        courtId: effectiveCourtId,
        action: 'assign',
        at: nowIso,
      });
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });

      manualCourtBrowseRef.current = false;
      if (effectiveCourtId) setSelectedCourtId(effectiveCourtId);
      setActiveMatchId(match.id);
      const latestGameNum = match.games[match.games.length - 1]?.game_number ?? 1;
      setActiveGameNumber(latestGameNum);
      setSidesSwapped(false);
      setCourtChangeAlertVisible(false);

      const res = await syncWithBackup({
        kind: 'match_umpire_assign',
        tournamentId: activeTournament.id,
        matchId: match.id,
        umpireId: activeUmpire.id,
        courtId: effectiveCourtId,
        assignedAt: nowIso,
      });

      if (!res.ok) {
        setStatusFeedback(
          `Accepted Match #${match.match_number} (saved to backup, retrying cloud sync).`
        );
      } else {
        setStatusFeedback(
          `Accepted Match #${match.match_number}. Tap Start Match when players are ready on court.`
        );
        await refreshActiveTournament();
      }
    } finally {
      setAcceptingCallMatchId(null);
    }
  };

  const handleEnterCourt = async (courtId: string, queuedMatch?: HydratedMatch) => {
    if (!activeTournament) return;
    manualCourtBrowseRef.current = false;
    setSelectedCourtId(courtId);
    setStatusFeedback(null);

    if (queuedMatch) {
      try {
        const { data: existingRows } = await supabase
          .from('match_umpires')
          .select('id, umpire_id')
          .eq('match_id', queuedMatch.id)
          .is('released_at', null);

        const claimedByOther =
          activeUmpire &&
          (existingRows ?? []).find(
            (r: { umpire_id?: string | null }) => r.umpire_id && r.umpire_id !== activeUmpire.id
          );
        if (claimedByOther) {
          setStatusFeedback('This court already has an active umpire assigned.');
          await refreshActiveTournament();
          return;
        }
      } catch {
        // Offline fallback allowed
      }

      setActiveMatchId(queuedMatch.id);
      const latestGameNum =
        queuedMatch.games[queuedMatch.games.length - 1]?.game_number ?? 1;
      setActiveGameNumber(latestGameNum);
      setSidesSwapped(false);
      setCourtChangeAlertVisible(false);
      const calledAt = new Date().toISOString();

      let syncHadWarning = false;
      if (activeUmpire) {
        publishMatchUmpirePatch({
          tournamentId: activeTournament.id,
          matchId: queuedMatch.id,
          umpireId: activeUmpire.id,
          courtId,
          action: 'assign',
          at: calledAt,
        });
        publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });
        const muRes = await syncWithBackup({
          kind: 'match_umpire_assign',
          tournamentId: activeTournament.id,
          matchId: queuedMatch.id,
          umpireId: activeUmpire.id,
          courtId,
          assignedAt: calledAt,
        });
        if (!muRes.ok) syncHadWarning = true;
      }

      if (queuedMatch.court_id !== courtId) {
        publishLiveScorePatch({
          matchId: queuedMatch.id,
          courtId,
        });
        const mRes = await syncWithBackup({
          kind: 'match_patch',
          tournamentId: activeTournament.id,
          matchId: queuedMatch.id,
          patch: { court_id: courtId },
        });
        if (!mRes.ok) syncHadWarning = true;
      }

      setStatusFeedback(
        syncHadWarning
          ? `Loaded Match #${queuedMatch.match_number} (saved to backup, retrying cloud sync).`
          : queuedMatch.status === 'In Progress'
            ? `Resumed live Match #${queuedMatch.match_number}. Score taps sync directly to the live board.`
            : `Loaded Match #${queuedMatch.match_number} on court. Tap Start Match when players are ready.`
      );
      if (!syncHadWarning) {
        await refreshActiveTournament();
      }
      return;
    }

    if (activeUmpire) {
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });
      await syncWithBackup({
        kind: 'umpire_patch',
        tournamentId: activeTournament.id,
        umpireId: activeUmpire.id,
        status: 'Assigned',
      });
    }
    await refreshActiveTournament();
  };

  const handleStartMatch = async () => {
    if (!activeMatch || !activeTournament) return;
    await writeQueueRef.current;
    const effectiveCourtId =
      selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';
    if (effectiveCourtId && effectiveCourtId !== selectedCourtId) {
      setSelectedCourtId(effectiveCourtId);
    }
    const prevStartMs = activeMatch.actual_start_at
      ? Date.parse(activeMatch.actual_start_at)
      : 0;
    const prevReleasedMs = activeMatch.court_released_at
      ? Date.parse(activeMatch.court_released_at)
      : 0;
    const shouldResetStartIso =
      !activeMatch.actual_start_at ||
      (prevReleasedMs > 0 && prevStartMs <= prevReleasedMs) ||
      Boolean(activeMatch.actual_end_at);
    const startIso = shouldResetStartIso
      ? new Date().toISOString()
      : activeMatch.actual_start_at!;
    const targetGameNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const overrideExistingZeroGame =
      Boolean(currentGame) &&
      currentGame!.score_a === 0 &&
      currentGame!.score_b === 0 &&
      firstServeChosenRef.current &&
      currentGame!.serving_side !== firstServeSide;

    publishLiveScorePatch({
      matchId: activeMatch.id,
      ...(!currentGame
        ? {
            gameNumber: targetGameNum,
            scoreA: 0,
            scoreB: 0,
            servingSide: firstServeSide,
            serverNumber: initialServerNumber,
            isFinal: false,
            onlyIfMissing: true,
          }
        : overrideExistingZeroGame
          ? {
              gameNumber: targetGameNum,
              scoreA: 0,
              scoreB: 0,
              servingSide: firstServeSide,
              serverNumber: initialServerNumber,
              isFinal: false,
            }
          : {}),
      matchStatus: 'In Progress',
      ...(effectiveCourtId ? { courtId: effectiveCourtId } : {}),
      actualStartAt: startIso,
      courtReleasedAt: null,
      actualEndAt: null,
      winnerEntryId: null,
    });

    if (activeUmpire && (!activeMatch.active_umpire || activeMatch.active_umpire.id !== activeUmpire.id)) {
      const assignIso = new Date().toISOString();
      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        umpireId: activeUmpire.id,
        courtId: effectiveCourtId,
        action: 'assign',
        at: assignIso,
      });
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });
      await syncWithBackup({
        kind: 'match_umpire_assign',
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        umpireId: activeUmpire.id,
        courtId: effectiveCourtId,
        assignedAt: assignIso,
      });
    }

    const matchRes = await syncWithBackup({
      kind: 'match_patch',
      tournamentId: activeTournament.id,
      matchId: activeMatch.id,
      patch: {
        status: 'In Progress',
        ...(effectiveCourtId ? { court_id: effectiveCourtId } : {}),
        actual_start_at: startIso,
        court_released_at: null,
        actual_end_at: null,
        winner_entry_id: null,
      },
    });

    if (!matchRes.ok) {
      setStatusFeedback(`Match started locally & backed up (retrying sync: ${matchRes.error}).`);
    } else {
      setStatusFeedback(
        `Match started! First serve (${isDoubles ? '0–0–2' : '0–0'}): Side ${firstServeSide} (${getSideLabel(firstServeSide)}).`
      );
    }

    if (activeMatch.games.length === 0 || overrideExistingZeroGame) {
      const gameRes = await syncWithBackup({
        kind: 'match_game_upsert',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: targetGameNum,
        scoreA: 0,
        scoreB: 0,
        servingSide: firstServeSide,
        serverNumber: initialServerNumber,
        isFinal: false,
        onlyIfMissing: activeMatch.games.length === 0,
      });
      if (!gameRes.ok) {
        setStatusFeedback(`Game initialized locally & backed up (retrying sync: ${gameRes.error}).`);
      }
      setActiveGameNumber(targetGameNum);
    }
    undoStackRef.current = [];
    setUndoStack([]);
    setPlayerSwappedA(false);
    setPlayerSwappedB(false);
    if (matchRes.ok) {
      await refreshActiveTournament();
    }
  };

  const handleNextGame = async () => {
    if (!activeMatch || bestOf <= 1) return;
    await writeQueueRef.current;
    const curNum = currentGame?.game_number ?? activeMatch.games.length;
    if (curNum >= bestOf) return;

    if (currentGame && !currentGame.is_final) {
      const curScoreA =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === currentGame.game_number
          ? liveGameRef.current.scoreA
          : currentGame.score_a;
      const curScoreB =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === currentGame.game_number
          ? liveGameRef.current.scoreB
          : currentGame.score_b;
      publishLiveScorePatch({
        matchId: activeMatch.id,
        gameNumber: currentGame.game_number,
        scoreA: curScoreA,
        scoreB: curScoreB,
        servingSide: currentGame.serving_side,
        serverNumber: currentGame.server_number,
        isFinal: true,
      });
      const finalizeRes = await syncWithBackup({
        kind: 'match_game_upsert',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: currentGame.game_number,
        scoreA: curScoreA,
        scoreB: curScoreB,
        servingSide: currentGame.serving_side,
        serverNumber: currentGame.server_number,
        isFinal: true,
      });
      if (!finalizeRes.ok) {
        setStatusFeedback(`Game ${currentGame.game_number} saved to backup (retrying sync).`);
      }
    }

    const nextNum = curNum + 1;
    const nextServSide = nextNum % 2 === 1 ? 'A' : 'B';
    const existingNext = activeMatch.games.find((g) => g.game_number === nextNum);
    if (!existingNext) {
      publishLiveScorePatch({
        matchId: activeMatch.id,
        gameNumber: nextNum,
        scoreA: 0,
        scoreB: 0,
        servingSide: nextServSide,
        serverNumber: initialServerNumber,
        isFinal: false,
        onlyIfMissing: true,
      });
      const nextRes = await syncWithBackup({
        kind: 'match_game_upsert',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: nextNum,
        scoreA: 0,
        scoreB: 0,
        servingSide: nextServSide,
        serverNumber: initialServerNumber,
        isFinal: false,
        onlyIfMissing: true,
      });
      if (!nextRes.ok) {
        setStatusFeedback(`Game ${nextNum} started in backup (retrying sync).`);
      }
    }
    undoStackRef.current = [];
    setUndoStack([]);
    setPlayerSwappedA(false);
    setPlayerSwappedB(false);
    setSidesSwapped(false);
    setCourtChangeAlertVisible(false);
    setActiveGameNumber(nextNum);
    await refreshActiveTournament();
  };

  const pushUndoSnapshot = (label: string) => {
    if (!activeMatch) return;
    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const live = liveGameRef.current;
    const useLive = Boolean(live && live.matchId === activeMatch.id && live.gameNumber === gNum);
    const snap: RallySnapshot = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: useLive && live ? live.scoreA : (currentGame?.score_a ?? 0),
      scoreB: useLive && live ? live.scoreB : (currentGame?.score_b ?? 0),
      servingSide: useLive && live ? live.servingSide : (currentGame?.serving_side ?? 'A'),
      serverNumber: useLive && live ? live.serverNumber : (currentGame?.server_number ?? initialServerNumber),
      sidesSwapped,
      playerSwappedA,
      playerSwappedB,
      courtChangeAlertVisible,
      label,
    };
    const next = [...undoStackRef.current.slice(-49), snap];
    undoStackRef.current = next;
    setUndoStack(next);
  };

  const handleToggleSwapEnds = (options?: { dismissAlert?: boolean }) => {
    if (isMatchStarted && activeMatch) {
      pushUndoSnapshot('Swap Ends');
    }
    setSidesSwapped((v) => !v);
    if (options?.dismissAlert) {
      setCourtChangeAlertVisible(false);
    }
    setStatusFeedback('Court ends swapped.');
  };

  const recordRallyAction = (
    type: 'Point' | 'Side-out' | 'Undo' | 'Timeout' | 'Correction',
    deltaA: number,
    deltaB: number,
    nextServingSide?: 'A' | 'B',
    nextServerNumber?: 1 | 2,
    options?: {
      skipStartGuard?: boolean;
      skipUndoPush?: boolean;
      undoLabel?: string;
      togglePlayerBoxesFor?: 'A' | 'B';
      forceState?: {
        scoreA: number;
        scoreB: number;
        servingSide: 'A' | 'B';
        serverNumber: 1 | 2;
      };
    }
  ) => {
    if (!activeTournament || !activeMatch) return;
    if (!options?.skipStartGuard && !isMatchStarted) {
      setStatusFeedback('Tap "Start Match" first before changing scores.');
      return;
    }

    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const prev =
      liveGameRef.current &&
      liveGameRef.current.matchId === activeMatch.id &&
      liveGameRef.current.gameNumber === gNum
        ? liveGameRef.current
        : {
            matchId: activeMatch.id,
            gameNumber: gNum,
            scoreA: currentGame?.score_a ?? 0,
            scoreB: currentGame?.score_b ?? 0,
            servingSide: effectiveServingSide,
            serverNumber: currentGame?.server_number ?? initialServerNumber,
          };

    if (!options?.skipUndoPush) {
      pushUndoSnapshot(options?.undoLabel ?? type);
    }

    const newA = options?.forceState ? options.forceState.scoreA : Math.max(0, prev.scoreA + deltaA);
    const newB = options?.forceState ? options.forceState.scoreB : Math.max(0, prev.scoreB + deltaB);
    const servSide = options?.forceState ? options.forceState.servingSide : (nextServingSide ?? prev.servingSide);
    const servNum = options?.forceState ? options.forceState.serverNumber : (nextServerNumber ?? prev.serverNumber);

    if (options?.togglePlayerBoxesFor === 'A' && isDoubles) {
      setPlayerSwappedA((v) => !v);
    } else if (options?.togglePlayerBoxesFor === 'B' && isDoubles) {
      setPlayerSwappedB((v) => !v);
    }

    // Official pickleball court-end change at 6 points
    if (
      type === 'Point' &&
      Math.max(newA, newB) === 6 &&
      Math.max(prev.scoreA, prev.scoreB) < 6
    ) {
      setCourtChangeAlertVisible(true);
    }

    liveGameRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: newA,
      scoreB: newB,
      servingSide: servSide,
      serverNumber: servNum,
    };
    lastLocalTapRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      at: Date.now(),
    };

    publishLiveScorePatch({
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: newA,
      scoreB: newB,
      servingSide: servSide,
      serverNumber: servNum,
      isFinal: false,
    });

    const nextSeq = Math.max(seqCounter, seqRef.current) + 1;
    seqRef.current = nextSeq;
    setSeqCounter(nextSeq);

    const tournamentId = activeTournament.id;
    const matchId = activeMatch.id;
    const umpireId = activeUmpire?.id ?? null;
    const tapEpoch = resetEpochRef.current;

    setPendingSyncCount((c) => c + 1);
    writeQueueRef.current = writeQueueRef.current
      .then(async () => {
        if (resetEpochRef.current !== tapEpoch) return;
        const gameRes = await syncWithBackup({
          kind: 'match_game_upsert',
          tournamentId,
          matchId,
          gameNumber: gNum,
          scoreA: newA,
          scoreB: newB,
          servingSide: servSide,
          serverNumber: servNum,
          isFinal: false,
        });

        if (!gameRes.ok) {
          setStatusFeedback(
            `Score saved to local backup (${gameRes.error ?? 'auto-retrying'}).`
          );
        } else {
          setStatusFeedback((prevMsg) =>
            prevMsg &&
            (prevMsg.toLowerCase().includes('sync') || prevMsg.toLowerCase().includes('backup'))
              ? null
              : prevMsg
          );
        }

        await enqueueOrSendScoreEvent({
          tournament_id: tournamentId,
          match_id: matchId,
          game_number: gNum,
          sequence_number: nextSeq,
          event_type: type,
          score_a_after: newA,
          score_b_after: newB,
          recorded_by_umpire_id: umpireId,
          client_event_id: crypto.randomUUID(),
          recorded_at: new Date().toISOString(),
        });
      })
      .catch((err) => {
        setStatusFeedback(
          `Score backed up locally: ${err instanceof Error ? err.message : 'Network error'}`
        );
      })
      .finally(() => {
        setPendingSyncCount((c) => Math.max(0, c - 1));
      });
  };

  const handleUndo = () => {
    if (!activeMatch) return;
    if (!isMatchStarted) {
      setStatusFeedback('Tap "Start Match" first before changing scores.');
      return;
    }
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const snap = stack[stack.length - 1];
    const remaining = stack.slice(0, -1);
    undoStackRef.current = remaining;
    setUndoStack(remaining);

    setSidesSwapped(snap.sidesSwapped);
    setPlayerSwappedA(snap.playerSwappedA);
    setPlayerSwappedB(snap.playerSwappedB);
    setCourtChangeAlertVisible(snap.courtChangeAlertVisible);

    const live = liveGameRef.current;
    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const curA = live?.matchId === activeMatch.id && live.gameNumber === gNum ? live.scoreA : (currentGame?.score_a ?? 0);
    const curB = live?.matchId === activeMatch.id && live.gameNumber === gNum ? live.scoreB : (currentGame?.score_b ?? 0);
    const curServ = live?.matchId === activeMatch.id && live.gameNumber === gNum ? live.servingSide : (currentGame?.serving_side ?? 'A');
    const curNum = live?.matchId === activeMatch.id && live.gameNumber === gNum ? live.serverNumber : (currentGame?.server_number ?? initialServerNumber);

    const stateChanged =
      curA !== snap.scoreA ||
      curB !== snap.scoreB ||
      curServ !== snap.servingSide ||
      curNum !== snap.serverNumber;

    if (stateChanged) {
      recordRallyAction('Undo', 0, 0, snap.servingSide, snap.serverNumber, {
        skipUndoPush: true,
        forceState: {
          scoreA: snap.scoreA,
          scoreB: snap.scoreB,
          servingSide: snap.servingSide,
          serverNumber: snap.serverNumber,
        },
      });
    }
    setStatusFeedback(`Undid: ${snap.label}`);
  };

  const handlePointForSide = (winningSide: 'A' | 'B') => {
    if (!isMatchStarted) {
      setStatusFeedback('Tap "Start Match" first before changing scores.');
      return;
    }
    if (isTimerPaused) {
      setStatusFeedback('Match timer is paused. Tap "Resume Timer" to continue scoring.');
      return;
    }

    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const live = liveGameRef.current;
    const useLive = Boolean(live && activeMatch && live.matchId === activeMatch.id && live.gameNumber === gNum);
    const curServingSide = useLive && live ? live.servingSide : (currentGame?.serving_side ?? 'A');
    const curServerNumber = useLive && live ? live.serverNumber : (currentGame?.server_number ?? initialServerNumber);

    if (scoringType === 'Side-out') {
      // Official pickleball side-out scoring:
      // - Only the SERVING side earns +1 point (and swaps Left/Right service court boxes in doubles).
      // - If the RECEIVING side wins the rally, NO score increases:
      //     - Doubles, Server 1 -> rotate to Server 2 on same serving side.
      //     - Doubles, Server 2 (including 0-0-2 start) -> side-out to winning side as Server 1.
      //     - Singles -> immediate side-out to winning side.
      if (curServingSide === winningSide) {
        recordRallyAction(
          'Point',
          winningSide === 'A' ? 1 : 0,
          winningSide === 'B' ? 1 : 0,
          curServingSide,
          curServerNumber,
          {
            undoLabel: `Point Side ${winningSide}`,
            togglePlayerBoxesFor: winningSide,
          }
        );
        setStatusFeedback(
          isDoubles
            ? `Point Side ${winningSide}! Players on Side ${winningSide} switch service boxes.`
            : `Point Side ${winningSide}!`
        );
        return;
      }

      if (isDoubles && curServerNumber === 1) {
        recordRallyAction('Side-out', 0, 0, curServingSide, 2, {
          undoLabel: `Server 2 (Side ${curServingSide})`,
        });
        setStatusFeedback(`Fault — Side ${curServingSide} moves to Server 2 (no point scored).`);
        return;
      }

      recordRallyAction('Side-out', 0, 0, winningSide, 1, {
        undoLabel: `Side-Out → Side ${winningSide}`,
      });
      setStatusFeedback(`Side-Out! Side ${winningSide} now serves (no point scored).`);
      return;
    }

    // Rally scoring fallback: winning side scores +1 and rotates serve
    let nextServingSide: 'A' | 'B' = curServingSide;
    let nextServerNumber: 1 | 2 = curServerNumber;
    if (curServingSide !== winningSide) {
      if (isDoubles && curServerNumber === 1) {
        nextServingSide = curServingSide;
        nextServerNumber = 2;
      } else {
        nextServingSide = winningSide;
        nextServerNumber = 1;
      }
    }

    recordRallyAction(
      'Point',
      winningSide === 'A' ? 1 : 0,
      winningSide === 'B' ? 1 : 0,
      nextServingSide,
      nextServerNumber,
      {
        undoLabel: `Point Side ${winningSide}`,
        togglePlayerBoxesFor: curServingSide === winningSide ? winningSide : undefined,
      }
    );
  };

  const handleEndMatch = async () => {
    if (!activeMatch || endingMatch) return;
    setEndingMatch(true);
    try {
      await writeQueueRef.current;

      const activeGNum = currentGame?.game_number ?? activeGameNumber ?? 1;
      const finalScoreA =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === activeGNum
          ? liveGameRef.current.scoreA
          : (currentGame?.score_a ?? 0);
      const finalScoreB =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === activeGNum
          ? liveGameRef.current.scoreB
          : (currentGame?.score_b ?? 0);
      const finalServSide =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === activeGNum
          ? liveGameRef.current.servingSide
          : (currentGame?.serving_side ?? 'A');
      const finalServNum =
        liveGameRef.current?.matchId === activeMatch.id &&
        liveGameRef.current.gameNumber === activeGNum
          ? liveGameRef.current.serverNumber
          : (currentGame?.server_number ?? initialServerNumber);

      const finalGamesList = activeMatch.games.some((g) => g.game_number === activeGNum)
        ? activeMatch.games.map((g) =>
            g.game_number === activeGNum
              ? { ...g, score_a: finalScoreA, score_b: finalScoreB, is_final: true }
              : g
          )
        : [
            ...activeMatch.games,
            {
              game_number: activeGNum,
              score_a: finalScoreA,
              score_b: finalScoreB,
              is_final: true,
            },
          ];

      const totalA = finalGamesList.reduce((acc, g) => acc + (g.score_a > g.score_b ? 1 : 0), 0);
      const totalB = finalGamesList.reduce((acc, g) => acc + (g.score_b > g.score_a ? 1 : 0), 0);
      const ptsA = finalGamesList.reduce((acc, g) => acc + g.score_a, 0);
      const ptsB = finalGamesList.reduce((acc, g) => acc + g.score_b, 0);

      const winnerEntryId =
        totalA > totalB
          ? activeMatch.participantA?.entry_id
          : totalB > totalA
            ? activeMatch.participantB?.entry_id
            : ptsA > ptsB
              ? activeMatch.participantA?.entry_id
              : ptsB > ptsA
                ? activeMatch.participantB?.entry_id
                : finalScoreA > finalScoreB
                  ? activeMatch.participantA?.entry_id
                  : finalScoreB > finalScoreA
                    ? activeMatch.participantB?.entry_id
                    : null;

      const nextStatus = 'Completed';
      const endMs = Date.now();
      const actualEnd = new Date(endMs).toISOString();
      let adjustedStartIso: string | undefined;
      if (activePauseState && activeMatch.actual_start_at) {
        const startMs = Date.parse(activeMatch.actual_start_at);
        const pausedAtMs = Date.parse(activePauseState.pausedAt);
        if (Number.isFinite(startMs) && Number.isFinite(pausedAtMs)) {
          adjustedStartIso = new Date(startMs + Math.max(0, endMs - pausedAtMs)).toISOString();
        }
      }

      publishLiveScorePatch({
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: finalScoreA,
        scoreB: finalScoreB,
        servingSide: finalServSide,
        serverNumber: finalServNum,
        isFinal: true,
        matchStatus: nextStatus,
        actualEndAt: actualEnd,
        winnerEntryId: winnerEntryId ?? null,
        ...(adjustedStartIso ? { actualStartAt: adjustedStartIso } : {}),
        timerPaused: false,
        timerPausedAt: null,
        timerFrozenMs: null,
        timerPauseReason: null,
      });

      const gameRes = await syncWithBackup({
        kind: 'match_game_upsert',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: finalScoreA,
        scoreB: finalScoreB,
        servingSide: finalServSide,
        serverNumber: finalServNum,
        isFinal: true,
      });

      const matchUpdateRes = await syncWithBackup({
        kind: 'match_patch',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        patch: {
          status: nextStatus,
          winner_entry_id: winnerEntryId ?? null,
          actual_end_at: actualEnd,
          ...(adjustedStartIso ? { actual_start_at: adjustedStartIso } : {}),
        },
      });

      if (!gameRes.ok || !matchUpdateRes.ok) {
        setStatusFeedback(
          `Match result saved to local backup (${gameRes.error ?? matchUpdateRes.error ?? 'auto-retrying sync'}).`
        );
      }

      const effectiveCourtId =
        selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';
      if (effectiveCourtId && scheduleItems.length > 0 && matchUpdateRes.ok) {
        const updatedItems = cascadeCourtEstimates(
          effectiveCourtId,
          actualEnd,
          scheduleItems,
          matches
        );
        for (const it of updatedItems) {
          await supabase
            .from('schedule_items')
            .update({
              estimated_start_at: it.estimated_start_at,
              estimated_end_at: it.estimated_end_at,
            })
            .eq('id', it.id);
        }
      }

      let clearedMatchNumbers: number[] = [];
      let seriesWinsA = 0;
      let seriesWinsB = 0;
      if (matchUpdateRes.ok) {
        const aId = activeMatch.participantA?.entry_id ?? null;
        const bId = activeMatch.participantB?.entry_id ?? null;
        const loserEntryId =
          winnerEntryId && aId && winnerEntryId === aId
            ? bId
            : winnerEntryId && bId && winnerEntryId === bId
              ? aId
              : null;
        await persistPlayoffAdvancement({
          tournamentId: activeMatch.tournament_id,
          matchId: activeMatch.id,
          eventId: activeMatch.event_id,
          matchStage: activeMatch.stage,
          winnerEntryId: winnerEntryId ?? null,
          loserEntryId,
          allMatches: matches,
        });
        try {
          const cleanup = await clearUnneededBestOf5ScheduleMatches(activeMatch.event_id);
          clearedMatchNumbers = cleanup.clearedMatchNumbers;
          seriesWinsA = cleanup.winsA;
          seriesWinsB = cleanup.winsB;
        } catch {
          // non-blocking cleanup
        }
      }

      if (!gameRes.ok || !matchUpdateRes.ok) {
        // feedback already set above
      } else if (clearedMatchNumbers.length > 0) {
        setStatusFeedback(
          `Series clinched (${seriesWinsA}–${seriesWinsB})! Cleared unneeded scheduled match${clearedMatchNumbers.length > 1 ? 'es' : ''} #${clearedMatchNumbers.join(', #')} from the court schedule.`
        );
      } else {
        setStatusFeedback('Match completed and saved.');
      }
      if (matchUpdateRes.ok) {
        await refreshActiveTournament();
      }

      if (nextStatus === 'Completed' && effectiveCourtId) {
        const clearedSet = new Set(clearedMatchNumbers);
        const remainingMatches = matches.filter(
          (m) => m.id !== activeMatch.id && !clearedSet.has(m.match_number)
        );
        const nextQueue = getCourtMatchQueue(effectiveCourtId, remainingMatches);
        const nextUp = nextQueue.queuedMatches[0] ?? null;
        if (nextUp) {
          const cObj = courts.find((c) => c.id === effectiveCourtId);
          setNextQueuedPrompt({
            courtId: effectiveCourtId,
            courtName: cObj?.name ?? 'Court',
            matchId: nextUp.id,
          });
        }
      }
    } catch (err) {
      setStatusFeedback(
        `Unable to end match: ${err instanceof Error ? err.message : 'Unexpected error'}`
      );
    } finally {
      setEndingMatch(false);
    }
  };

  const handleReleaseCourt = async (options?: { skipNextPrompt?: boolean }) => {
    if (!activeMatch || !activeTournament) return;
    await writeQueueRef.current;
    const endMs = Date.now();
    const nowIso = new Date(endMs).toISOString();
    const releasedCourtId =
      selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';

    // If the umpire releases a match that is still In Progress with a recorded score, finalize it automatically
    // so pool standings and semifinal brackets never get stuck waiting on an un-ended match.
    const activeGNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const liveA =
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current.gameNumber === activeGNum
        ? liveGameRef.current.scoreA
        : (currentGame?.score_a ?? 0);
    const liveB =
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current.gameNumber === activeGNum
        ? liveGameRef.current.scoreB
        : (currentGame?.score_b ?? 0);
    const liveServSide =
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current.gameNumber === activeGNum
        ? liveGameRef.current.servingSide
        : (currentGame?.serving_side ?? 'A');
    const liveServNum =
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current.gameNumber === activeGNum
        ? liveGameRef.current.serverNumber
        : (currentGame?.server_number ?? initialServerNumber);
    const hasRecordedScore =
      activeMatch.games.some((g) => g.score_a > 0 || g.score_b > 0) || liveA > 0 || liveB > 0;
    const shouldAutoComplete = activeMatch.status === 'In Progress' && hasRecordedScore;

    let autoWinnerId: string | null | undefined;
    let adjustedStartIso: string | undefined;
    if (shouldAutoComplete) {
      const mergedGames = activeMatch.games.some((g) => g.game_number === activeGNum)
        ? activeMatch.games.map((g) =>
            g.game_number === activeGNum
              ? { ...g, score_a: liveA, score_b: liveB, is_final: true }
              : g
          )
        : [
            ...activeMatch.games,
            { game_number: activeGNum, score_a: liveA, score_b: liveB, is_final: true },
          ];
      const gamesA = mergedGames.reduce((acc, g) => acc + (g.score_a > g.score_b ? 1 : 0), 0);
      const gamesB = mergedGames.reduce((acc, g) => acc + (g.score_b > g.score_a ? 1 : 0), 0);
      const ptsA = mergedGames.reduce((acc, g) => acc + g.score_a, 0);
      const ptsB = mergedGames.reduce((acc, g) => acc + g.score_b, 0);
      autoWinnerId =
        gamesA > gamesB
          ? (activeMatch.participantA?.entry_id ?? null)
          : gamesB > gamesA
            ? (activeMatch.participantB?.entry_id ?? null)
            : ptsA > ptsB
              ? (activeMatch.participantA?.entry_id ?? null)
              : ptsB > ptsA
                ? (activeMatch.participantB?.entry_id ?? null)
                : null;

      if (activePauseState && activeMatch.actual_start_at) {
        const startMs = Date.parse(activeMatch.actual_start_at);
        const pausedAtMs = Date.parse(activePauseState.pausedAt);
        if (Number.isFinite(startMs) && Number.isFinite(pausedAtMs)) {
          adjustedStartIso = new Date(startMs + Math.max(0, endMs - pausedAtMs)).toISOString();
        }
      }

      publishLiveScorePatch({
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: liveA,
        scoreB: liveB,
        servingSide: liveServSide,
        serverNumber: liveServNum,
        isFinal: true,
        matchStatus: 'Completed',
        actualEndAt: nowIso,
        courtReleasedAt: nowIso,
        winnerEntryId: autoWinnerId,
        ...(adjustedStartIso ? { actualStartAt: adjustedStartIso } : {}),
        timerPaused: false,
        timerPausedAt: null,
        timerFrozenMs: null,
        timerPauseReason: null,
      });

      await syncWithBackup({
        kind: 'match_game_upsert',
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: liveA,
        scoreB: liveB,
        servingSide: liveServSide,
        serverNumber: liveServNum,
        isFinal: true,
      });
    } else {
      publishLiveScorePatch({
        matchId: activeMatch.id,
        courtReleasedAt: nowIso,
        timerPaused: false,
        timerPausedAt: null,
        timerFrozenMs: null,
        timerPauseReason: null,
      });
    }

    await syncWithBackup({
      kind: 'match_patch',
      tournamentId: activeTournament.id,
      matchId: activeMatch.id,
      patch: {
        court_released_at: nowIso,
        ...(shouldAutoComplete
          ? {
              status: 'Completed' as const,
              actual_end_at: nowIso,
              winner_entry_id: autoWinnerId ?? null,
              ...(adjustedStartIso ? { actual_start_at: adjustedStartIso } : {}),
            }
          : {}),
      },
    });

    if (shouldAutoComplete) {
      const aId = activeMatch.participantA?.entry_id ?? null;
      const bId = activeMatch.participantB?.entry_id ?? null;
      const loserEntryId =
        autoWinnerId && aId && autoWinnerId === aId
          ? bId
          : autoWinnerId && bId && autoWinnerId === bId
            ? aId
            : null;
      await persistPlayoffAdvancement({
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        eventId: activeMatch.event_id,
        matchStage: activeMatch.stage,
        winnerEntryId: autoWinnerId ?? null,
        loserEntryId,
        allMatches: matches,
      });
    }

    if (activeUmpire) {
      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        umpireId: activeUmpire.id,
        action: 'release',
        at: nowIso,
      });
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Available' });
      await syncWithBackup({
        kind: 'match_umpire_release',
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        umpireId: activeUmpire.id,
        releasedAt: nowIso,
        setUmpireAvailable: true,
      });
      saveUmpireSessionBackup(activeTournament.id, activeUmpire.id, null);
    }

    const finishedId = activeMatch.id;
    manualCourtBrowseRef.current = false;
    setSidesSwapped(false);
    setCourtChangeAlertVisible(false);
    setActiveMatchId('');
    setSelectedCourtId('');
    setStatusFeedback(
      shouldAutoComplete
        ? 'Match completed, saved, and court released. Standings and playoffs updated.'
        : 'Court released. Tournament Handler notified for next match call.'
    );
    await refreshActiveTournament();

    if (!options?.skipNextPrompt && releasedCourtId) {
      const remaining = matches.filter((m) => m.id !== finishedId);
      const nextQueue = getCourtMatchQueue(releasedCourtId, remaining);
      const nextUp = nextQueue.queuedMatches[0] ?? null;
      if (nextUp) {
        const cObj = courts.find((c) => c.id === releasedCourtId);
        setNextQueuedPrompt({
          courtId: releasedCourtId,
          courtName: cObj?.name ?? 'Court',
          matchId: nextUp.id,
        });
      }
    }
  };

  const handleResolveChallenge = async (
    challengeId: string,
    matchId: string,
    decision: 'Upheld' | 'Rejected'
  ) => {
    await supabase
      .from('match_challenges')
      .update({
        status: decision,
        resolved_by: activeUmpire?.id ?? null,
        resolved_at: new Date().toISOString(),
        resolution_notes: resolutionNotes[challengeId] || `Resolved as ${decision}`,
      })
      .eq('id', challengeId);

    await supabase.from('matches').update({ status: 'Completed' }).eq('id', matchId);
    await refreshActiveTournament();
  };

  if (loadingTournamentData && !activeTournament) {
    return (
      <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB]">
        <Navbar dark activeSection="umpire" />
        <div className="mx-auto max-w-[1180px] px-4 py-12">
          <div className="h-44 rounded-[24px] bg-[#272838] border border-[#3B3C55] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!activeTournament) {
    return (
      <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB]">
        <Navbar dark activeSection="umpire" />
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
          <Lock className="h-12 w-12 text-[#E4FF1A] mx-auto" />
          <h1 className="font-display text-3xl font-semibold tracking-[-0.04em]">
            Tournament unavailable
          </h1>
          <p className="text-sm text-[#A9ABC2] leading-relaxed">
            This umpire link could not load tournament <span className="font-mono-num text-white">{slug}</span>.
            Ask the organizer to verify the tournament status is set to Published or Ongoing (Draft
            tournaments are hidden from umpire devices).
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => loadTournamentBySlug(slug)}
              className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="h-11 rounded-full border border-[#3B3C55] px-6 text-sm font-semibold text-white cursor-pointer"
            >
              Back to Directory
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (linkStatus === 'checking') {
    return (
      <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB]">
        <Navbar tournament={activeTournament} dark activeSection="umpire" />
        <div className="mx-auto max-w-[1180px] px-4 py-12">
          <div className="h-44 rounded-[24px] bg-[#272838] border border-[#3B3C55] animate-pulse" />
        </div>
      </div>
    );
  }

  if (linkStatus !== 'valid' || !activeUmpire) {
    const base = tournamentBasePath(activeTournament.slug);
    const isMissing = linkStatus === 'missing';
    return (
      <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB]">
        <Navbar tournament={activeTournament} dark activeSection="umpire" />
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-5">
          <Lock className="h-12 w-12 text-[#E4FF1A] mx-auto" />
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.04em]">
            {isMissing ? (
              <>
                Personal Umpire <span className="font-serif-accent">link</span> required
              </>
            ) : (
              <>
                Invalid or <span className="font-serif-accent">expired</span> umpire link
              </>
            )}
          </h1>
          <p className="text-sm text-[#A9ABC2] leading-relaxed">
            {isMissing
              ? 'The Umpire Board is only accessible through your unique personal umpire link or QR code. Ask Match Control or the tournament organizer for your assigned link.'
              : 'This umpire link does not match an active umpire profile or has been rotated/removed. Ask Match Control for your updated personal link.'}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate(`${base}/board`)}
              className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              Live TV Board
            </button>
            <button
              type="button"
              onClick={() => navigate(base || '/')}
              className="h-11 rounded-full border border-[#3B3C55] px-6 text-sm font-semibold text-white cursor-pointer"
            >
              Tournament Portal
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB]">
      <Navbar tournament={activeTournament} dark activeSection="umpire" />

      <main className="mx-auto max-w-[1180px] px-4 md:px-5 py-5 space-y-4">
        <div className="rounded-[22px] bg-[#272838] p-4 sm:p-5 border border-[#3B3C55] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="label-caps text-[#B1E4E3]">Official Umpire Console</div>
                <span className="rounded-full bg-[#E4FF1A]/15 border border-[#E4FF1A]/40 px-2 py-0.5 text-[10px] font-semibold text-[#E4FF1A]">
                  Personal Link
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {editingOwnName ? (
                  <form onSubmit={handleSaveOwnName} className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      required
                      autoFocus
                      value={ownNameDraft}
                      onChange={(e) => setOwnNameDraft(e.target.value)}
                      placeholder="Your display name"
                      className="h-8 w-44 rounded-[8px] bg-[#1B1C28] border border-[#E4FF1A]/60 px-2.5 text-sm font-semibold text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingOwnName}
                      className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#E4FF1A] px-2.5 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {savingOwnName ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingOwnName(false)}
                      className="inline-flex h-8 items-center rounded-[8px] border border-[#3B3C55] px-2 text-xs text-[#A9ABC2] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="font-display text-xl font-semibold tracking-[-0.02em] text-white">
                      {activeUmpire.display_name}
                    </span>
                    <button
                      type="button"
                      title="Edit your display name"
                      onClick={() => {
                        setOwnNameDraft(activeUmpire.display_name);
                        setEditingOwnName(true);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-[#3B3C55] bg-[#1B1C28] px-2.5 text-[11px] font-medium text-[#B1E4E3] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
                    >
                      <Edit2 className="h-3 w-3" />
                      Edit Name
                    </button>
                  </>
                )}
                {activeUmpire.is_head_umpire && (
                  <span className="rounded-full bg-[#E4FF1A] px-2.5 py-0.5 text-[11px] font-bold text-[#272838]">
                    Head Umpire
                  </span>
                )}
              </div>
            </div>

            {activeUmpire && (
              <div className="flex flex-wrap gap-1.5">
                {(['Available', 'Assigned', 'On Break', 'Off Duty'] as UmpireStatus[]).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleUmpireStatusChange(st)}
                      className={`h-9 rounded-full px-4 text-xs font-semibold cursor-pointer ${
                        activeUmpire.status === st
                          ? 'bg-[#E4FF1A] text-[#272838]'
                          : 'bg-[#1B1C28] text-[#A9ABC2] border border-[#3B3C55] hover:text-white'
                      }`}
                    >
                      {st}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs font-semibold">
            {pendingSyncCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-[#E4FF1A]">
                <Wifi className="h-4 w-4 animate-pulse" />
                <span>Syncing Score…</span>
              </span>
            ) : offlineQueueCount > 0 ? (
              <button
                type="button"
                onClick={() => flushOfflineQueue()}
                className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-4 py-2 text-[#272838] cursor-pointer"
              >
                <WifiOff className="h-4 w-4" />
                <span>{offlineQueueCount} Saved to Backup — Sync Now</span>
              </button>
            ) : !isSupabaseConfigured ? (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <WifiOff className="h-4 w-4" />
                <span>Local Backup Mode</span>
              </span>
            ) : realtimeConnected ? (
              <span className="inline-flex items-center gap-1.5 text-[#B1E4E3]">
                <Wifi className="h-4 w-4 text-[#E4FF1A]" />
                <span>Live Sync + Backup Ready</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#B1E4E3]">
                <Wifi className="h-4 w-4 text-amber-300" />
                <span>Backup Sync Active</span>
              </span>
            )}
          </div>
        </div>

        {statusFeedback && (
          <div className="rounded-[24px] bg-[#127475] px-6 py-3.5 text-sm font-medium text-white flex items-center justify-between">
            <span>{statusFeedback}</span>
            <button
              type="button"
              onClick={() => setStatusFeedback(null)}
              className="text-xs underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {(activeUmpire.status === 'Available' ||
          (activeUmpire.status === 'Assigned' && !activeMatch)) &&
          calledUnassignedMatches.length > 0 && (
            <section className="rounded-[22px] bg-[#272838] p-4 sm:p-5 border-2 border-[#E4FF1A] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#E4FF1A] text-[#272838]">
                    <Bell className="h-4 w-4 animate-bounce" />
                  </span>
                  <div>
                    <div className="label-caps text-[#E4FF1A]">Incoming Court Call</div>
                    <p className="text-xs text-[#B1E4E3]">
                      Match Control called players for the court below. Accept to officiate.
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {calledUnassignedMatches.map((cm) => {
                  const cmCourtId = cm.court_id || cm.schedule_item?.court_id;
                  const cmCourt = courts.find((c) => c.id === cmCourtId);
                  const callMs = cm.active_call?.called_at
                    ? Date.parse(cm.active_call.called_at)
                    : NaN;
                  const waitLabel = Number.isFinite(callMs)
                    ? formatElapsedMs(nowMs - callMs)
                    : '00:00';
                  return (
                    <div
                      key={cm.id}
                      className="rounded-[16px] bg-[#1B1C28] border border-[#3B3C55] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-[#E4FF1A]">
                          {cmCourt?.name ?? 'Court'} · Match #{cm.match_number}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#272838] px-2 py-0.5 text-[10.5px] font-mono-num text-[#B1E4E3]">
                          <Clock className="h-3 w-3 text-[#E4FF1A]" />
                          Called {waitLabel} ago
                        </span>
                      </div>
                      <div className="text-[11px] font-semibold text-[#B1E4E3]">
                        {cm.event?.label}
                      </div>
                      <MatchupCard
                        match={cm}
                        poolLookup={poolLookup}
                        matchLookup={matchLookup}
                        variant="dark"
                      />
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={acceptingCallMatchId === cm.id}
                          onClick={() => handleAcceptCourtCall(cm)}
                          className="flex-1 h-10 rounded-full bg-[#E4FF1A] px-4 text-xs font-bold text-[#272838] hover:brightness-95 cursor-pointer disabled:opacity-60"
                        >
                          {acceptingCallMatchId === cm.id
                            ? 'Accepting…'
                            : 'Accept Court Call'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDismissedCallMatchIds((prev) =>
                              prev.includes(cm.id) ? prev : [...prev, cm.id]
                            )
                          }
                          className="h-10 rounded-full border border-[#3B3C55] px-3 text-xs font-medium text-[#A9ABC2] hover:text-white cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

        {!activeMatch ? (
          <section className="space-y-4">
            <h2 className="font-display text-3xl md:text-4xl font-semibold tracking-[-0.04em]">
              Select a <span className="font-serif-accent">court</span> to officiate
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {courts
                .filter((c) => c.is_active)
                .sort((a, b) => a.display_order - b.display_order)
                .map((court) => {
                  const nextMatch = getCourtMatchQueue(court.id, matches).spotlightMatch;
                  const isAssignedToMe =
                    Boolean(nextMatch && activeUmpire && nextMatch.active_umpire?.id === activeUmpire.id);
                  const otherUmpireOnCourt =
                    nextMatch?.active_umpire && nextMatch.active_umpire.id !== activeUmpire.id
                      ? nextMatch.active_umpire.display_name
                      : null;
                  const isWaitingAccept =
                    Boolean(nextMatch && nextMatch.status === 'Called' && !nextMatch.active_umpire);
                  return (
                    <div
                      key={court.id}
                      className={`rounded-[20px] bg-[#272838] p-4 border flex flex-col justify-between gap-3.5 ${
                        isAssignedToMe
                          ? 'border-[#E4FF1A] ring-1 ring-[#E4FF1A]/40'
                          : isWaitingAccept
                            ? 'border-amber-400/70'
                            : 'border-[#3B3C55]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-xl font-semibold tracking-[-0.03em]">
                            {court.name}
                          </h3>
                          <div className="flex items-center gap-1.5">
                            {isAssignedToMe && (
                              <span className="rounded-full bg-[#E4FF1A] px-2 py-0.5 text-[10px] font-bold text-[#272838]">
                                Assigned to You
                              </span>
                            )}
                            {otherUmpireOnCourt && (
                              <span className="rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                                On Court: {otherUmpireOnCourt}
                              </span>
                            )}
                            <span className="label-caps text-[#B1E4E3]">
                              {nextMatch ? nextMatch.status : 'Idle'}
                            </span>
                          </div>
                        </div>
                        {nextMatch ? (
                          <div className="mt-2.5 space-y-1.5 text-sm">
                            <div className="label-caps text-[#E4FF1A]">
                              Match #{nextMatch.match_number} · {nextMatch.event?.label}
                              {formatStageTag(nextMatch.stage) ? ` · ${formatStageTag(nextMatch.stage)}` : ''}
                            </div>
                            {(() => {
                              const seriesEval = seriesByEventId.get(nextMatch.event_id);
                              if (!seriesEval) return null;
                              return (
                                <div className="text-[11px] font-semibold text-[#B1E4E3]">
                                  Best-of-5 Series · Game {nextMatch.round_number} of 5
                                  {nextMatch.round_number >= 4 ? ' (If Needed)' : ''} · Series{' '}
                                  {seriesEval.winsA}–{seriesEval.winsB}
                                </div>
                              );
                            })()}
                            <MatchupCard
                              match={nextMatch}
                              poolLookup={poolLookup}
                              matchLookup={matchLookup}
                              variant="dark"
                            />
                          </div>
                        ) : (
                          <p className="mt-2.5 text-xs text-[#A9ABC2]">No match queued.</p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(otherUmpireOnCourt) || acceptingCallMatchId === nextMatch?.id}
                        onClick={() =>
                          isWaitingAccept && nextMatch
                            ? handleAcceptCourtCall(nextMatch)
                            : handleEnterCourt(court.id, nextMatch ?? undefined)
                        }
                        className="h-10 w-full rounded-full bg-[#E4FF1A] text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
                      >
                        {otherUmpireOnCourt
                          ? `Umpire On Court (${otherUmpireOnCourt})`
                          : nextMatch
                            ? nextMatch.status === 'In Progress'
                              ? 'Resume Live Match'
                              : isWaitingAccept
                                ? acceptingCallMatchId === nextMatch.id
                                  ? 'Accepting…'
                                  : 'Accept Court Call'
                                : nextMatch.status === 'Called'
                                  ? 'Open Match Scoring'
                                  : 'Load Next Match'
                            : 'Claim Court'}
                      </button>
                    </div>
                  );
                })}
            </div>
          </section>
        ) : (
          <section className="rounded-[22px] bg-[#272838] p-4 sm:p-5 border border-[#3B3C55] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3B3C55] pb-3.5">
              <div>
                <div className="label-caps text-[#E4FF1A]">
                  {courts.find((c) => c.id === selectedCourtId)?.name ?? 'Court'} · Match #
                  {activeMatch.match_number} · {activeMatch.event?.label}
                  {formatStageTag(activeMatch.stage) ? ` · ${formatStageTag(activeMatch.stage)}` : ''}
                </div>
                <div className="text-xs text-[#A9ABC2] mt-1">
                  {scoringType} to {targetScore} (Win by {winBy}) · Best of {bestOf} · Status:{' '}
                  {activeMatch.status}
                  {bestOf > 1 && ` · Games: ${gamesWonA} – ${gamesWonB}`}
                  {(() => {
                    const seriesEval = seriesByEventId.get(activeMatch.event_id);
                    if (!seriesEval) return null;
                    return ` · Series Game ${activeMatch.round_number}/5${activeMatch.round_number >= 4 ? ' (If Needed)' : ''} (Series ${seriesEval.winsA}–${seriesEval.winsB})`;
                  })()}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const startMs = activeMatch.actual_start_at
                    ? Date.parse(activeMatch.actual_start_at)
                    : NaN;
                  const endMs = activeMatch.actual_end_at
                    ? Date.parse(activeMatch.actual_end_at)
                    : NaN;
                  const callMs = activeMatch.active_call?.called_at
                    ? Date.parse(activeMatch.active_call.called_at)
                    : NaN;

                  let timerText = '00:00';
                  let timerPrefix = 'READY';
                  if (activeMatch.status === 'In Progress' && activePauseState) {
                    timerText = formatElapsedMs(activePauseState.frozenMs);
                    timerPrefix = 'PAUSED';
                  } else if (activeMatch.status === 'In Progress' && Number.isFinite(startMs)) {
                    timerText = formatElapsedMs(nowMs - startMs);
                    timerPrefix = 'MATCH TIME';
                  } else if (
                    activeMatch.status === 'Completed' &&
                    Number.isFinite(startMs) &&
                    Number.isFinite(endMs)
                  ) {
                    timerText = formatElapsedMs(endMs - startMs);
                    timerPrefix = 'DURATION';
                  } else if (activeMatch.status === 'Called' && Number.isFinite(callMs)) {
                    timerText = formatElapsedMs(nowMs - callMs);
                    timerPrefix = 'WAIT';
                  }

                  return (
                    <span
                      className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-mono-num font-bold border ${
                        activePauseState
                          ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                          : 'bg-[#1B1C28] border-[#3B3C55] text-[#E4FF1A]'
                      }`}
                    >
                      {activePauseState ? (
                        <Pause className="h-3.5 w-3.5 text-amber-300" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 text-[#B1E4E3]" />
                      )}
                      <span
                        className={`text-[10px] tracking-wider ${
                          activePauseState ? 'text-amber-300' : 'text-[#B1E4E3]'
                        }`}
                      >
                        {timerPrefix}
                      </span>
                      <span>{timerText}</span>
                    </span>
                  );
                })()}
                {activeMatch.status === 'In Progress' && activeMatch.actual_start_at && (
                  <button
                    type="button"
                    onClick={() => (isTimerPaused ? void handleResumeTimer() : handlePauseTimer())}
                    className={`inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold cursor-pointer transition ${
                      isTimerPaused
                        ? 'bg-[#E4FF1A] text-[#272838] hover:brightness-95'
                        : 'bg-amber-400/20 border border-amber-400/60 text-amber-200 hover:bg-amber-400/30'
                    }`}
                  >
                    {isTimerPaused ? (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Resume Timer
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause Time
                      </>
                    )}
                  </button>
                )}
                {activeMatch.status !== 'In Progress' && (
                  <button
                    type="button"
                    onClick={handleStartMatch}
                    className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
                  >
                    Start Match
                  </button>
                )}
                {bestOf > 1 &&
                  activeMatch.status === 'In Progress' &&
                  gamesWonA < gamesNeededToWin &&
                  gamesWonB < gamesNeededToWin &&
                  (currentGame?.game_number ?? 1) < bestOf && (
                    <button
                      type="button"
                      onClick={handleNextGame}
                      className="h-10 rounded-full bg-[#127475] px-4 text-xs font-semibold text-white cursor-pointer"
                    >
                      Start Game {(currentGame?.game_number ?? 1) + 1}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => {
                    manualCourtBrowseRef.current = true;
                    setActiveMatchId('');
                    setSelectedCourtId('');
                  }}
                  className="h-10 rounded-full border border-[#3B3C55] px-4 text-xs font-medium cursor-pointer"
                >
                  Switch Court
                </button>
              </div>
            </div>

            {!isMatchStarted && activeMatch.status !== 'Completed' && (
              <div className="rounded-[16px] bg-[#E4FF1A]/15 border-2 border-[#E4FF1A] p-3.5 sm:px-4 sm:py-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm">
                    <Lock className="h-4 w-4 text-[#E4FF1A] shrink-0" />
                    <div>
                      <div className="font-semibold text-white">
                        Choose first serve & start the match
                      </div>
                      <div className="text-xs text-[#B1E4E3]">
                        Select who serves first ({isDoubles ? '0–0–2' : '0–0'}), then tap{' '}
                        <span className="font-semibold text-[#E4FF1A]">Start Match</span>.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleStartMatch}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#E4FF1A] px-5 text-xs font-bold text-[#272838] hover:brightness-95 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Start Match
                  </button>
                </div>

                {isZeroZeroStart && (
                  <div className="space-y-1.5 pt-2 border-t border-[#E4FF1A]/30">
                    <div className="text-[10.5px] uppercase tracking-wider font-bold text-[#E4FF1A]">
                      First Serve ({isDoubles ? '0–0–2' : '0–0'})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(['A', 'B'] as const).map((side) => {
                        const selected = effectiveServingSide === side;
                        return (
                          <button
                            key={side}
                            type="button"
                            onClick={() => handleSelectFirstServe(side)}
                            className={`flex items-center justify-between gap-2 rounded-[12px] px-3 py-2.5 text-left border transition cursor-pointer ${
                              selected
                                ? 'bg-[#E4FF1A] text-[#272838] border-[#E4FF1A] font-bold'
                                : 'bg-[#1B1C28] text-white border-[#3B3C55] hover:border-[#E4FF1A]/70'
                            }`}
                          >
                            <div className="min-w-0">
                              <div
                                className={`text-[10px] uppercase tracking-wider font-bold ${
                                  selected ? 'text-[#272838]/75' : 'text-[#B1E4E3]'
                                }`}
                              >
                                Side {side}
                              </div>
                              <div className="text-xs sm:text-sm font-semibold truncate">
                                {getSideLabel(side)}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-mono-num font-bold ${
                                selected
                                  ? 'bg-[#272838] text-[#E4FF1A]'
                                  : 'bg-[#272838] text-[#8B8FA8] border border-[#3B3C55]'
                              }`}
                            >
                              {selected ? (isDoubles ? '0–0–2' : '0–0') : 'Receive'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(() => {
              const sSide = effectiveServingSide;
              const sNum = currentGame?.server_number ?? initialServerNumber;
              const sA = currentGame?.score_a ?? 0;
              const sB = currentGame?.score_b ?? 0;
              const callA = sSide === 'A' ? sA : sB;
              const callB = sSide === 'A' ? sB : sA;
              return (
                <div className="rounded-[14px] bg-[#1B1C28] border border-[#3B3C55] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="label-caps text-[#B1E4E3]">Pickleball Call</span>
                    <span className="font-mono-num text-base font-bold text-[#E4FF1A]">
                      {isDoubles ? `${callA} – ${callB} – ${sNum}` : `${callA} – ${callB}`}
                    </span>
                  </div>
                  <div className="text-[#B1E4E3] font-medium flex flex-wrap items-center gap-2">
                    <span>
                      Serving:{' '}
                      <span className="font-bold text-white">
                        Side {sSide}
                        {isDoubles ? ` · Server ${sNum}` : ''}
                      </span>
                    </span>
                    {isMatchStarted && isZeroZeroStart && (
                      <div className="inline-flex items-center rounded-full bg-[#272838] border border-[#3B3C55] p-0.5">
                        <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#B1E4E3]">
                          1st Serve
                        </span>
                        {(['A', 'B'] as const).map((side) => {
                          const selected = effectiveServingSide === side;
                          return (
                            <button
                              key={side}
                              type="button"
                              onClick={() => handleSelectFirstServe(side)}
                              className={`h-7 rounded-full px-2.5 text-[11px] font-bold cursor-pointer transition ${
                                selected
                                  ? 'bg-[#E4FF1A] text-[#272838]'
                                  : 'text-[#A9ABC2] hover:text-white'
                              }`}
                            >
                              {side}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={!isMatchStarted || undoStack.length === 0}
                      onClick={handleUndo}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#3B3C55] bg-[#272838] px-3 text-[11px] font-semibold text-white hover:border-[#E4FF1A] hover:text-[#E4FF1A] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      Undo{undoStack.length > 0 ? ` (${undoStack.length})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSwapEnds()}
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[#3B3C55] bg-[#272838] px-3 text-[11px] font-semibold text-[#B1E4E3] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3 w-3 text-[#E4FF1A]" />
                      {sidesSwapped ? 'Ends Swapped' : 'Swap Ends'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {isTimerPaused && activePauseState && (
              <div className="rounded-[16px] bg-amber-400/15 border-2 border-amber-400 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400 text-[#272838]">
                    <Pause className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-amber-200">
                        Match Timer Paused at {formatElapsedMs(activePauseState.frozenMs)}
                      </span>
                      <span className="rounded-full bg-[#1B1C28] border border-amber-400/50 px-2 py-0.5 text-[10.5px] font-mono-num font-bold text-amber-300">
                        Paused{' '}
                        {formatElapsedMs(
                          Math.max(0, nowMs - (Date.parse(activePauseState.pausedAt) || nowMs))
                        )}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {(['Timeout', 'Medical', 'Court Issue', 'Break'] as const).map((reason) => {
                        const selected = (activePauseState.reason ?? 'Timeout') === reason;
                        return (
                          <button
                            key={reason}
                            type="button"
                            onClick={() => handleSetPauseReason(reason)}
                            className={`h-6 rounded-full px-2.5 text-[10.5px] font-semibold cursor-pointer transition ${
                              selected
                                ? 'bg-amber-400 text-[#272838]'
                                : 'bg-[#1B1C28] text-amber-100 border border-amber-400/40 hover:border-amber-300'
                            }`}
                          >
                            {reason}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleResumeTimer()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#E4FF1A] px-5 text-xs font-bold text-[#272838] hover:brightness-95 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Resume Match
                </button>
              </div>
            )}

            {courtChangeAlertVisible && (
              <div
                role="button"
                tabIndex={0}
                onClick={() => handleToggleSwapEnds({ dismissAlert: true })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleToggleSwapEnds({ dismissAlert: true });
                  }
                }}
                className="rounded-[16px] bg-[#E4FF1A] text-[#272838] px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-2 border-white cursor-pointer hover:brightness-95 transition"
              >
                <div className="flex items-center gap-2.5">
                  <ArrowLeftRight className="h-5 w-5 shrink-0" />
                  <div>
                    <div className="font-display text-sm font-bold">
                      6 Points Reached — Tap to Change Court Sides!
                    </div>
                    <div className="text-xs font-medium text-[#272838]/80">
                      Players switch court ends at 6 points. Click anywhere on this box to swap ends.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleSwapEnds({ dismissAlert: true });
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-bold text-[#E4FF1A] cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Swap Side Boxes
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCourtChangeAlertVisible(false);
                    }}
                    className="h-9 rounded-full border border-[#272838]/30 px-3 text-xs font-semibold text-[#272838] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {bestOf > 1 && activeMatch.games.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeMatch.games.map((g) => {
                  const isActive = (currentGame?.game_number ?? 1) === g.game_number;
                  return (
                    <button
                      key={g.game_number}
                      type="button"
                      onClick={() => {
                        setActiveGameNumber(g.game_number);
                        setSidesSwapped(false);
                        setPlayerSwappedA(false);
                        setPlayerSwappedB(false);
                        setCourtChangeAlertVisible(false);
                      }}
                      className={`px-3 py-1 rounded-[8px] text-xs font-semibold font-mono-num cursor-pointer ${
                        isActive
                          ? 'bg-[#E4FF1A] text-[#272838]'
                          : 'bg-[#1B1C28] text-[#B1E4E3] border border-[#3B3C55]'
                      }`}
                    >
                      G{g.game_number}: {g.score_a}–{g.score_b}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {(sidesSwapped ? (['B', 'A'] as const) : (['A', 'B'] as const)).map((side) => {
                const isSideA = side === 'A';
                const isServing = effectiveServingSide === side;
                const sNum = currentGame?.server_number ?? initialServerNumber;
                const scoreValue = isSideA
                  ? (currentGame?.score_a ?? 0)
                  : (currentGame?.score_b ?? 0);
                const entry = isSideA
                  ? activeMatch.participantA?.entry
                  : activeMatch.participantB?.entry;
                const deltaA = isSideA ? -1 : 0;
                const deltaB = isSideA ? 0 : -1;
                const playersSwapped = isSideA ? playerSwappedA : playerSwappedB;
                const rawPlayers = entry?.players ?? [];
                const fallbackNames =
                  rawPlayers.length === 0
                    ? resolveMatchSide(
                        isSideA ? activeMatch.participantA : activeMatch.participantB,
                        poolLookup,
                        matchLookup
                      ).names
                    : [];
                const orderedNames =
                  rawPlayers.length >= 2
                    ? playersSwapped
                      ? [
                          rawPlayers[1].display_name || `${rawPlayers[1].first_name} ${rawPlayers[1].last_name}`.trim(),
                          rawPlayers[0].display_name || `${rawPlayers[0].first_name} ${rawPlayers[0].last_name}`.trim(),
                        ]
                      : [
                          rawPlayers[0].display_name || `${rawPlayers[0].first_name} ${rawPlayers[0].last_name}`.trim(),
                          rawPlayers[1].display_name || `${rawPlayers[1].first_name} ${rawPlayers[1].last_name}`.trim(),
                        ]
                    : rawPlayers.length === 1
                      ? [rawPlayers[0].display_name || `${rawPlayers[0].first_name} ${rawPlayers[0].last_name}`.trim()]
                      : fallbackNames;
                // Even score serves from Right (Deuce) court, odd score from Left (Ad) court
                const activeServerBox: 'right' | 'left' = scoreValue % 2 === 0 ? 'right' : 'left';

                let actionLabel = 'Tap Box · Won Rally (+1)';
                if (!isMatchStarted) {
                  actionLabel = 'Start Match to Score';
                } else if (isTimerPaused) {
                  actionLabel = 'Timer Paused · Resume to Score';
                } else if (scoringType === 'Side-out') {
                  if (isServing) {
                    actionLabel = 'Tap · Point (+1)';
                  } else if (isDoubles && sNum === 1) {
                    actionLabel = `Tap · Fault → Server 2`;
                  } else {
                    actionLabel = 'Tap · Side-Out (No Point)';
                  }
                }

                return (
                  <div
                    key={side}
                    role="button"
                    aria-disabled={!isMatchStarted || isTimerPaused}
                    tabIndex={isMatchStarted && !isTimerPaused ? 0 : -1}
                    onClick={() => handlePointForSide(side)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handlePointForSide(side);
                      }
                    }}
                    className={`rounded-[18px] bg-[#1B1C28] p-4 border space-y-3 select-none transition-all ${
                      !isMatchStarted || isTimerPaused
                        ? 'opacity-60 cursor-not-allowed border-[#3B3C55]'
                        : isServing
                          ? 'cursor-pointer active:scale-[0.99] border-[#E4FF1A]/80 ring-1 ring-[#E4FF1A]/30 hover:border-[#E4FF1A]'
                          : 'cursor-pointer active:scale-[0.99] border-[#3B3C55] hover:border-[#B1E4E3]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="label-caps text-[#B1E4E3]">Side {side}</span>
                      {isServing ? (
                        <span className="label-caps text-[#E4FF1A]">
                          {isDoubles ? `Serving (Server ${sNum})` : 'Serving'}
                        </span>
                      ) : (
                        <span className="label-caps text-[#8B8FA8]">Receiving</span>
                      )}
                    </div>

                    {isDoubles && orderedNames.length >= 2 ? (
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { box: 'left' as const, label: 'Left (Odd)', name: orderedNames[1] },
                            { box: 'right' as const, label: 'Right (Even)', name: orderedNames[0] },
                          ] as const
                        ).map(({ box, label, name }) => {
                          const isBoxServing = isServing && activeServerBox === box;
                          return (
                            <div
                              key={box}
                              className={`rounded-[12px] px-2.5 py-2 border text-center ${
                                isBoxServing
                                  ? 'bg-[#E4FF1A]/15 border-[#E4FF1A]'
                                  : 'bg-[#272838]/70 border-[#3B3C55]'
                              }`}
                            >
                              <div className="text-[9.5px] uppercase tracking-wider font-semibold text-[#B1E4E3]">
                                {label}
                                {isBoxServing ? ' · SRV' : ''}
                              </div>
                              <div className="text-sm font-semibold text-white truncate mt-0.5">
                                {name}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-lg font-semibold text-white">
                        <EntryPlayers
                          entry={entry}
                          fallback={`Side ${side}`}
                          layout="stacked"
                          tone="dark"
                        />
                      </div>
                    )}

                    <div
                      className={`stat-num text-[76px] leading-none text-center py-1 ${
                        isSideA ? 'text-[#E4FF1A]' : 'text-white'
                      }`}
                    >
                      {scoreValue}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span
                        className={`flex-1 inline-flex h-11 items-center justify-center rounded-full text-xs font-bold ${
                          !isMatchStarted || isTimerPaused
                            ? 'bg-[#272838] text-[#8B8FA8] border border-[#3B3C55]'
                            : scoringType === 'Side-out' && !isServing
                              ? 'bg-[#127475] text-white'
                              : isSideA
                                ? 'bg-[#E4FF1A] text-[#272838]'
                                : 'bg-[#127475] text-white'
                        }`}
                      >
                        {actionLabel}
                      </span>
                      <button
                        type="button"
                        disabled={!isMatchStarted || isTimerPaused}
                        onClick={(e) => {
                          e.stopPropagation();
                          recordRallyAction('Correction', deltaA, deltaB, undefined, undefined, {
                            undoLabel: `-1 Side ${side}`,
                          });
                        }}
                        className="h-11 px-4 rounded-full bg-[#272838] border border-[#3B3C55] text-sm font-semibold text-white hover:border-[#E4FF1A] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        -1
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#3B3C55]">
              <button
                type="button"
                disabled={!isMatchStarted || undoStack.length === 0}
                onClick={handleUndo}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-[#3B3C55] bg-[#1B1C28] px-5 text-xs font-semibold text-white hover:border-[#E4FF1A] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Undo2 className="h-4 w-4 text-[#E4FF1A]" />
                Undo Last Action{undoStack.length > 0 ? ` (${undoStack.length})` : ''}
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={endingMatch}
                  onClick={handleEndMatch}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {endingMatch ? 'Saving…' : 'End Match & Save'}
                </button>
                <button
                  type="button"
                  onClick={() => handleReleaseCourt()}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#127475] px-5 text-xs font-semibold text-white cursor-pointer"
                >
                  <DoorOpen className="h-4 w-4" />
                  Players Left · Release Court
                </button>
              </div>
            </div>
          </section>
        )}

        {openChallenges.length > 0 && (
          <section className="rounded-[22px] bg-[#272838] p-4 sm:p-5 border border-[#E4FF1A]/40 space-y-3">
            <div className="flex items-center gap-2 label-caps text-[#E4FF1A]">
              <Gavel className="h-4 w-4" />
              <span>Head Umpire Dispute Resolution ({openChallenges.length})</span>
            </div>
            <div className="space-y-3">
              {openChallenges.map(({ match, challenge }) => (
                <div
                  key={challenge.id}
                  className="rounded-[16px] bg-[#1B1C28] p-4 border border-[#3B3C55] space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A9ABC2]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num text-white">Match #{match.match_number}</span>
                      {(() => {
                        const dA = resolveMatchSide(match.participantA, poolLookup, matchLookup);
                        const dB = resolveMatchSide(match.participantB, poolLookup, matchLookup);
                        return (
                          <>
                            <EntryPlayers
                              names={dA.names}
                              isPlaceholder={dA.isPlaceholder}
                              layout="inline"
                              tone="dark"
                            />
                            <span className="text-[#565A70]">•</span>
                            <EntryPlayers
                              names={dB.names}
                              isPlaceholder={dB.isPlaceholder}
                              layout="inline"
                              tone="dark"
                            />
                          </>
                        );
                      })()}
                    </div>
                    <span className="font-semibold text-amber-300">{challenge.status}</span>
                  </div>
                  <p className="text-sm text-white flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                    <span>{challenge.reason}</span>
                  </p>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={resolutionNotes[challenge.id] ?? ''}
                      onChange={(e) =>
                        setResolutionNotes((prev) => ({
                          ...prev,
                          [challenge.id]: e.target.value,
                        }))
                      }
                      placeholder="Head umpire ruling / score correction note..."
                      className="flex-1 h-10 rounded-full bg-[#272838] border border-[#3B3C55] px-4 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleResolveChallenge(challenge.id, match.id, 'Upheld')}
                      className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
                    >
                      Uphold Dispute
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolveChallenge(challenge.id, match.id, 'Rejected')}
                      className="h-10 rounded-full border border-[#3B3C55] px-5 text-xs font-semibold text-white cursor-pointer"
                    >
                      Reject Dispute
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {nextQueuedPrompt && (() => {
        const liveNextMatch = matches.find((m) => m.id === nextQueuedPrompt.matchId);
        if (!liveNextMatch) return null;
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/80 p-4 backdrop-blur-sm">
          <div className="animate-call-overlay w-full max-w-md rounded-[26px] border-2 border-[#E4FF1A] bg-[#272838] p-6 text-white space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#E4FF1A] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#272838]">
                Next Up · {nextQueuedPrompt.courtName}
              </span>
              <span className="font-mono-num text-xs font-semibold text-[#B1E4E3]">
                Match #{liveNextMatch.match_number}
              </span>
            </div>

            <div>
              <div className="label-caps text-[#B1E4E3]">
                {[
                  liveNextMatch.event?.category?.name,
                  liveNextMatch.event?.division?.name,
                  formatStageTag(liveNextMatch.stage),
                ]
                  .filter(Boolean)
                  .join(' · ') || liveNextMatch.event?.label}
              </div>
              <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] mt-1">
                Ready for next queued match
              </h3>
            </div>

            <MatchupCard
              match={liveNextMatch}
              poolLookup={poolLookup}
              matchLookup={matchLookup}
              variant="dark"
              accentHighlight
            />

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const target = nextQueuedPrompt;
                  setNextQueuedPrompt(null);
                  await handleEnterCourt(target.courtId, liveNextMatch);
                }}
                className="flex-1 h-11 rounded-full bg-[#E4FF1A] px-5 text-xs font-bold text-[#272838] cursor-pointer"
              >
                Load Next Match
              </button>
              <button
                type="button"
                onClick={async () => {
                  setNextQueuedPrompt(null);
                  await handleReleaseCourt({ skipNextPrompt: true });
                }}
                className="h-11 rounded-full border border-[#3B3C55] px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Back to Courts
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
