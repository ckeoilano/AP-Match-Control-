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
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { DatabaseSetupNotice } from '../components/DatabaseSetupNotice';
import { Navbar } from '../components/Navbar';
import { EntryPlayers, MatchupCard, resolveMatchSide } from '../components/MatchupDisplay';
import { useTournament } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { navigate, tournamentBasePath } from '../lib/routing';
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

export const UmpireScoringPage: React.FC<UmpireScoringPageProps> = ({
  slug,
  token,
  umpireId: initialUmpireId,
}) => {
  const {
    activeTournament,
    loadingTournamentData,
    dbError,
    courts,
    umpires,
    pools,
    matches,
    matchUmpires,
    scheduleVersions,
    scheduleItems,
    realtimeConnected,
    offlineQueueCount,
    resetSequence,
    loadTournamentBySlug,
    refreshActiveTournament,
    publishLiveScorePatch,
    publishUmpirePatch,
    publishMatchUmpirePatch,
    publishCallAlert,
    enqueueOrSendScoreEvent,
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
  const [courtChangeAlertVisible, setCourtChangeAlertVisible] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [nextQueuedPrompt, setNextQueuedPrompt] = useState<{
    courtId: string;
    courtName: string;
    match: HydratedMatch;
  } | null>(null);
  const seqRef = useRef<number>(1);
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

  // Auto-open the match currently assigned to this umpire if it is Called or In Progress
  useEffect(() => {
    if (!activeUmpire || manualCourtBrowseRef.current) return;
    if (activeMatchId || selectedCourtId) return;

    const assignedActive =
      matches.find(
        (m) => m.active_umpire?.id === activeUmpire.id && m.status === 'In Progress'
      ) ??
      matches.find(
        (m) => m.active_umpire?.id === activeUmpire.id && m.status === 'Called'
      );

    if (!assignedActive) return;

    const courtId =
      assignedActive.court_id || assignedActive.schedule_item?.court_id || '';
    if (courtId) setSelectedCourtId(courtId);
    setActiveMatchId(assignedActive.id);
    const latestGame = assignedActive.games[assignedActive.games.length - 1];
    setActiveGameNumber(latestGame?.game_number ?? 1);
  }, [activeUmpire, matches, activeMatchId, selectedCourtId]);

  const activeMatch = useMemo(() => {
    if (activeMatchId) return matches.find((m) => m.id === activeMatchId) ?? null;
    if (!selectedCourtId) return null;
    return (
      matches.find(
        (m) =>
          (m.court_id === selectedCourtId || m.schedule_item?.court_id === selectedCourtId) &&
          ['In Progress', 'Called', 'Pending Signature'].includes(m.status)
      ) ?? null
    );
  }, [matches, activeMatchId, selectedCourtId]);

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
    setCourtChangeAlertVisible(false);
    setStatusFeedback('Tournament progress was reset to zero. Ready for the next court call.');
  }, [resetSequence]);

  useEffect(() => {
    if (!activeMatch) {
      openedMatchHadProgressRef.current = false;
      if (activeTournament && !loadingTournamentData && activeMatchId) {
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
  }, [activeMatch, activeMatchId, activeTournament, loadingTournamentData]);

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
      Date.now() - recentTap.at < 3500 &&
      liveGameRef.current?.matchId === activeMatch.id &&
      liveGameRef.current?.gameNumber === gNum;

    if (isWithinLocalTapWindow) {
      return;
    }

    liveGameRef.current = {
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: currentGame?.score_a ?? 0,
      scoreB: currentGame?.score_b ?? 0,
      servingSide: currentGame?.serving_side ?? 'A',
      serverNumber: currentGame?.server_number ?? 2,
    };
  }, [activeMatch, currentGame, activeGameNumber]);

  const matchFormat = activeMatch?.match_format ?? activeMatch?.event?.match_format;
  const bestOf = matchFormat?.best_of ?? 1;
  const targetScore = matchFormat?.target_score ?? 11;
  const winBy = matchFormat?.win_by ?? 2;
  const scoringType = matchFormat?.scoring_type ?? 'Side-out';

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

  const handleUmpireStatusChange = async (newStatus: UmpireStatus) => {
    if (!activeUmpire) return;
    publishUmpirePatch({ umpireId: activeUmpire.id, status: newStatus });
    const { data, error } = await supabase
      .from('umpires')
      .update({ status: newStatus })
      .eq('id', activeUmpire.id)
      .select('id, status')
      .maybeSingle();
    if (error) {
      setStatusFeedback(`Sync error updating status: ${error.message}`);
      await refreshActiveTournament();
      return;
    }
    if (!data) {
      setStatusFeedback(
        'Database permission prevented updating status. Re-run the latest Supabase schema SQL.'
      );
      await refreshActiveTournament();
      return;
    }
    await refreshActiveTournament();
  };

  const handleSaveOwnName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUmpire) return;
    const trimmed = ownNameDraft.trim();
    if (!trimmed) return;
    setSavingOwnName(true);
    try {
      const { data, error } = await supabase
        .from('umpires')
        .update({ display_name: trimmed })
        .eq('id', activeUmpire.id)
        .select('id, display_name')
        .maybeSingle();
      if (error) {
        setStatusFeedback(`Unable to update umpire name: ${error.message}`);
        return;
      }
      if (!data) {
        setStatusFeedback(
          'Could not save name change due to database permissions. Re-run schema.sql in Supabase to enable public umpire profile updates.'
        );
        return;
      }
      publishUmpirePatch({ umpireId: activeUmpire.id, displayName: data.display_name || trimmed });
      setEditingOwnName(false);
      setStatusFeedback(`Name updated to "${data.display_name || trimmed}".`);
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
      // Prevent two available umpires from double-claiming the same court call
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

      const effectiveCourtId =
        match.court_id ||
        match.schedule_item?.court_id ||
        courts.find((c) => c.is_active)?.id ||
        courts[0]?.id ||
        '';
      const nowIso = new Date().toISOString();

      // Release any previous un-released match assignments for this umpire so they are only on one court
      await supabase
        .from('match_umpires')
        .update({ released_at: nowIso })
        .eq('umpire_id', activeUmpire.id)
        .neq('match_id', match.id)
        .is('released_at', null);

      const alreadyMe = (existingRows ?? []).some(
        (r: { umpire_id?: string | null }) => r.umpire_id === activeUmpire.id
      );
      if (!alreadyMe) {
        const muPayload = {
          tournament_id: activeTournament.id,
          match_id: match.id,
          umpire_id: activeUmpire.id,
          court_id: effectiveCourtId,
          assigned_at: nowIso,
        };
        const { error: muErr } = await supabase.from('match_umpires').insert(muPayload);
        if (muErr && muErr.code === '42703') {
          await supabase.from('match_umpires').insert({
            match_id: match.id,
            umpire_id: activeUmpire.id,
            court_id: effectiveCourtId,
            assigned_at: nowIso,
          });
        } else if (muErr) {
          setStatusFeedback(`Unable to accept court call: ${muErr.message}`);
          return;
        }
      }

      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: match.id,
        umpireId: activeUmpire.id,
        courtId: effectiveCourtId,
        action: 'assign',
        at: nowIso,
      });
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });
      await supabase.from('umpires').update({ status: 'Assigned' }).eq('id', activeUmpire.id);

      manualCourtBrowseRef.current = false;
      if (effectiveCourtId) setSelectedCourtId(effectiveCourtId);
      setActiveMatchId(match.id);
      const latestGameNum = match.games[match.games.length - 1]?.game_number ?? 1;
      setActiveGameNumber(latestGameNum);
      setSidesSwapped(false);
      setCourtChangeAlertVisible(false);
      setStatusFeedback(
        `Accepted Match #${match.match_number}. Tap Start Match when players are ready on court.`
      );
      await refreshActiveTournament();
    } finally {
      setAcceptingCallMatchId(null);
    }
  };

  const persistMatchGameRow = async (params: {
    tournamentId: string;
    matchId: string;
    gameNumber: number;
    scoreA: number;
    scoreB: number;
    servingSide: 'A' | 'B';
    serverNumber: 1 | 2;
    isFinal: boolean;
  }) => {
    const basePayload = {
      match_id: params.matchId,
      game_number: params.gameNumber,
      score_a: params.scoreA,
      score_b: params.scoreB,
      serving_side: params.servingSide,
      server_number: params.serverNumber,
      is_final: params.isFinal,
    };

    const { data: existingRows, error: lookupErr } = await supabase
      .from('match_games')
      .select('id')
      .eq('match_id', params.matchId)
      .eq('game_number', params.gameNumber)
      .order('created_at', { ascending: true })
      .limit(1);

    if (lookupErr) return lookupErr;

    const existingId = Array.isArray(existingRows)
      ? (existingRows[0] as { id?: string } | undefined)?.id
      : undefined;

    if (existingId) {
      const { error } = await supabase
        .from('match_games')
        .update(basePayload)
        .eq('id', existingId);
      return error;
    }

    const { error: insertErr } = await supabase.from('match_games').insert({
      ...basePayload,
      tournament_id: params.tournamentId,
    });
    if (insertErr && insertErr.code === '42703') {
      const { error: retryErr } = await supabase.from('match_games').insert(basePayload);
      return retryErr;
    }
    return insertErr;
  };

  const handleEnterCourt = async (courtId: string, queuedMatch?: HydratedMatch) => {
    if (!activeTournament) return;
    manualCourtBrowseRef.current = false;
    setSelectedCourtId(courtId);
    setStatusFeedback(null);

    if (activeUmpire) {
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Assigned' });
      await supabase.from('umpires').update({ status: 'Assigned' }).eq('id', activeUmpire.id);
    }

    if (queuedMatch) {
      setActiveMatchId(queuedMatch.id);
      const latestGameNum =
        queuedMatch.games[queuedMatch.games.length - 1]?.game_number ?? 1;
      setActiveGameNumber(latestGameNum);
      const calledAt = new Date().toISOString();

      if (activeUmpire) {
        await supabase
          .from('match_umpires')
          .update({ released_at: calledAt })
          .eq('umpire_id', activeUmpire.id)
          .neq('match_id', queuedMatch.id)
          .is('released_at', null);

        const alreadyAssigned = matchUmpires.some(
          (mu) =>
            mu.match_id === queuedMatch.id &&
            mu.umpire_id === activeUmpire.id &&
            !mu.released_at
        );
        if (!alreadyAssigned) {
          const muPayload = {
            tournament_id: activeTournament.id,
            match_id: queuedMatch.id,
            umpire_id: activeUmpire.id,
            court_id: courtId,
            assigned_at: calledAt,
          };
          const { error: muErr } = await supabase.from('match_umpires').insert(muPayload);
          if (muErr && muErr.code === '42703') {
            await supabase.from('match_umpires').insert({
              match_id: queuedMatch.id,
              umpire_id: activeUmpire.id,
              court_id: courtId,
              assigned_at: calledAt,
            });
          }
        }
        publishMatchUmpirePatch({
          tournamentId: activeTournament.id,
          matchId: queuedMatch.id,
          umpireId: activeUmpire.id,
          courtId,
          action: 'assign',
          at: calledAt,
        });
      }
      setSidesSwapped(false);
      setCourtChangeAlertVisible(false);

      if (queuedMatch.status === 'In Progress') {
        if (queuedMatch.court_id !== courtId) {
          await supabase
            .from('matches')
            .update({ court_id: courtId })
            .eq('id', queuedMatch.id);
        }
        setStatusFeedback(
          `Resumed live Match #${queuedMatch.match_number}. Score taps sync directly to the live board.`
        );
        await refreshActiveTournament();
        return;
      }

      const needsInitialCall =
        queuedMatch.status === 'Upcoming' ||
        queuedMatch.status === 'Delayed' ||
        !queuedMatch.active_call;

      if (needsInitialCall) {
        const courtObj = courts.find((c) => c.id === courtId);
        const courtName = courtObj?.name ?? 'Court';
        const numMatch = courtName.match(/\d+/);
        const courtNumberLabel = numMatch
          ? numMatch[0].padStart(2, '0')
          : String((courtObj?.display_order ?? 0) + 1).padStart(2, '0');
        const sA = resolveMatchSide(queuedMatch.participantA, poolLookup, matchLookup);
        const sB = resolveMatchSide(queuedMatch.participantB, poolLookup, matchLookup);
        const categoryName = queuedMatch.event?.category?.name ?? '';
        const divisionName = queuedMatch.event?.division?.name ?? '';
        const eventLabel =
          [categoryName, divisionName].filter(Boolean).join(' · ') ||
          queuedMatch.event?.label ||
          'Tournament Match';

        publishCallAlert({
          nonce: crypto.randomUUID(),
          matchId: queuedMatch.id,
          matchNumber: queuedMatch.match_number,
          courtId,
          courtName,
          courtNumberLabel,
          categoryName: categoryName || eventLabel,
          divisionName: divisionName || queuedMatch.stage,
          eventLabel,
          eventColor: queuedMatch.event?.calendar_color || '#E4FF1A',
          sideANames: sA.names,
          sideBNames: sB.names,
          callNumber: 1,
          calledAt,
        });

        await supabase.from('player_calls').insert({
          tournament_id: activeTournament.id,
          match_id: queuedMatch.id,
          court_id: courtId,
          call_number: 1,
          called_at: calledAt,
        });
      }

      const { error: matchErr } = await supabase
        .from('matches')
        .update({ court_id: courtId, status: 'Called' })
        .eq('id', queuedMatch.id);
      if (matchErr) {
        setStatusFeedback(`Sync error claiming court: ${matchErr.message}`);
      } else {
        setStatusFeedback(
          `Entered court and signaled Live Board for Match #${queuedMatch.match_number}.`
        );
      }
    }
    await refreshActiveTournament();
  };

  const handleStartMatch = async () => {
    if (!activeMatch) return;
    await writeQueueRef.current;
    const effectiveCourtId =
      selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';
    if (effectiveCourtId && effectiveCourtId !== selectedCourtId) {
      setSelectedCourtId(effectiveCourtId);
    }
    const startIso = activeMatch.actual_start_at ?? new Date().toISOString();
    publishLiveScorePatch({
      matchId: activeMatch.id,
      gameNumber: 1,
      scoreA: currentGame?.score_a ?? 0,
      scoreB: currentGame?.score_b ?? 0,
      servingSide: currentGame?.serving_side ?? 'A',
      serverNumber: currentGame?.server_number ?? 2,
      isFinal: false,
      matchStatus: 'In Progress',
      ...(effectiveCourtId ? { courtId: effectiveCourtId } : {}),
      actualStartAt: startIso,
    });

    const { error: matchErr } = await supabase
      .from('matches')
      .update({
        status: 'In Progress',
        ...(effectiveCourtId ? { court_id: effectiveCourtId } : {}),
        actual_start_at: startIso,
      })
      .eq('id', activeMatch.id);

    if (matchErr) {
      setStatusFeedback(`Sync error starting match: ${matchErr.message}`);
    }

    if (activeMatch.games.length === 0) {
      const gameErr = await persistMatchGameRow({
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: 1,
        scoreA: 0,
        scoreB: 0,
        servingSide: 'A',
        serverNumber: 2,
        isFinal: false,
      });
      if (gameErr) {
        setStatusFeedback(`Sync error initializing game score: ${gameErr.message}`);
      }
      setActiveGameNumber(1);
    }
    await refreshActiveTournament();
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
      const finalizeErr = await persistMatchGameRow({
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: currentGame.game_number,
        scoreA: curScoreA,
        scoreB: curScoreB,
        servingSide: currentGame.serving_side,
        serverNumber: currentGame.server_number,
        isFinal: true,
      });
      if (finalizeErr) {
        setStatusFeedback(`Sync error finalizing game ${currentGame.game_number}: ${finalizeErr.message}`);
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
        serverNumber: 2,
        isFinal: false,
      });
      const nextErr = await persistMatchGameRow({
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: nextNum,
        scoreA: 0,
        scoreB: 0,
        servingSide: nextServSide,
        serverNumber: 2,
        isFinal: false,
      });
      if (nextErr) {
        setStatusFeedback(`Sync error creating game ${nextNum}: ${nextErr.message}`);
      }
    }
    setActiveGameNumber(nextNum);
    await refreshActiveTournament();
  };

  const recordRallyAction = (
    type: 'Point' | 'Side-out' | 'Undo' | 'Timeout' | 'Correction',
    deltaA: number,
    deltaB: number,
    nextServingSide?: 'A' | 'B',
    nextServerNumber?: 1 | 2
  ) => {
    if (!activeTournament || !activeMatch) return;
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
            servingSide: currentGame?.serving_side ?? ('A' as const),
            serverNumber: currentGame?.server_number ?? (2 as const),
          };

    const newA = Math.max(0, prev.scoreA + deltaA);
    const newB = Math.max(0, prev.scoreB + deltaB);
    const servSide = nextServingSide ?? prev.servingSide;
    const servNum = nextServerNumber ?? prev.serverNumber;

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

    const shouldPromoteToLive =
      activeMatch.status === 'Upcoming' || activeMatch.status === 'Called';
    const effectiveCourtId =
      selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || undefined;
    const startIso = activeMatch.actual_start_at ?? new Date().toISOString();

    publishLiveScorePatch({
      matchId: activeMatch.id,
      gameNumber: gNum,
      scoreA: newA,
      scoreB: newB,
      servingSide: servSide,
      serverNumber: servNum,
      isFinal: false,
      ...(shouldPromoteToLive
        ? {
            matchStatus: 'In Progress',
            courtId: effectiveCourtId,
            actualStartAt: startIso,
          }
        : {}),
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
        let hadError = false;
        if (shouldPromoteToLive) {
          const { error: startErr } = await supabase
            .from('matches')
            .update({
              status: 'In Progress',
              ...(effectiveCourtId ? { court_id: effectiveCourtId } : {}),
              actual_start_at: startIso,
            })
            .eq('id', matchId);
          if (startErr) {
            hadError = true;
            setStatusFeedback(`Match status sync error: ${startErr.message}`);
          }
        }

        const gameErr = await persistMatchGameRow({
          tournamentId,
          matchId,
          gameNumber: gNum,
          scoreA: newA,
          scoreB: newB,
          servingSide: servSide,
          serverNumber: servNum,
          isFinal: false,
        });

        if (gameErr) {
          hadError = true;
          setStatusFeedback(`Score sync error: ${gameErr.message}`);
        } else if (!hadError) {
          setStatusFeedback((prevMsg) =>
            prevMsg && prevMsg.toLowerCase().includes('sync') ? null : prevMsg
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
          `Score sync interrupted: ${err instanceof Error ? err.message : 'Network error'}`
        );
      })
      .finally(() => {
        setPendingSyncCount((c) => Math.max(0, c - 1));
      });
  };

  const handlePointForSide = (scoringSide: 'A' | 'B') => {
    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const live = liveGameRef.current;
    const useLive = Boolean(live && activeMatch && live.matchId === activeMatch.id && live.gameNumber === gNum);
    const curServingSide = useLive && live ? live.servingSide : (currentGame?.serving_side ?? 'A');
    const curServerNumber = useLive && live ? live.serverNumber : (currentGame?.server_number ?? 2);

    // Pickleball doubles 0-0-2 rally-point rotation when touching the winning side's box:
    // - Serving side wins round -> +1 point, same server keeps serve.
    // - Receiving (other) side wins round -> +1 point, and:
    //     - If currently Server 1 -> change server to Server 2 on same serving side.
    //     - If currently Server 2 (including 0-0-2 start) -> side-out to winning side as Server 1.
    let nextServingSide: 'A' | 'B' = curServingSide;
    let nextServerNumber: 1 | 2 = curServerNumber;
    if (curServingSide !== scoringSide) {
      if (curServerNumber === 1) {
        nextServingSide = curServingSide;
        nextServerNumber = 2;
      } else {
        nextServingSide = scoringSide;
        nextServerNumber = 1;
      }
    }

    recordRallyAction(
      'Point',
      scoringSide === 'A' ? 1 : 0,
      scoringSide === 'B' ? 1 : 0,
      nextServingSide,
      nextServerNumber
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
          : (currentGame?.server_number ?? 2);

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

      const winnerEntryId =
        totalA > totalB
          ? activeMatch.participantA?.entry_id
          : totalB > totalA
            ? activeMatch.participantB?.entry_id
            : finalScoreA >= finalScoreB
              ? activeMatch.participantA?.entry_id
              : activeMatch.participantB?.entry_id;

      const nextStatus = 'Completed';
      const actualEnd = new Date().toISOString();

      publishLiveScorePatch({
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: finalScoreA,
        scoreB: finalScoreB,
        servingSide: finalServSide,
        serverNumber: finalServNum,
        isFinal: true,
        matchStatus: nextStatus,
      });

      const gameErr = await persistMatchGameRow({
        tournamentId: activeMatch.tournament_id,
        matchId: activeMatch.id,
        gameNumber: activeGNum,
        scoreA: finalScoreA,
        scoreB: finalScoreB,
        servingSide: finalServSide,
        serverNumber: finalServNum,
        isFinal: true,
      });
      if (gameErr) {
        setStatusFeedback(`Unable to finalize game score: ${gameErr.message}`);
        return;
      }

      const { error: matchUpdateErr } = await supabase
        .from('matches')
        .update({
          status: nextStatus,
          winner_entry_id: winnerEntryId ?? null,
          actual_end_at: actualEnd,
        })
        .eq('id', activeMatch.id);

      if (matchUpdateErr) {
        setStatusFeedback(`Unable to save match result: ${matchUpdateErr.message}`);
        return;
      }

      const effectiveCourtId =
        selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';
      if (effectiveCourtId && scheduleItems.length > 0) {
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
      try {
        const cleanup = await clearUnneededBestOf5ScheduleMatches(activeMatch.event_id);
        clearedMatchNumbers = cleanup.clearedMatchNumbers;
        seriesWinsA = cleanup.winsA;
        seriesWinsB = cleanup.winsB;
      } catch {
        // non-blocking cleanup
      }

      if (clearedMatchNumbers.length > 0) {
        setStatusFeedback(
          `Series clinched (${seriesWinsA}–${seriesWinsB})! Cleared unneeded scheduled match${clearedMatchNumbers.length > 1 ? 'es' : ''} #${clearedMatchNumbers.join(', #')} from the court schedule.`
        );
      } else {
        setStatusFeedback('Match completed and saved.');
      }
      await refreshActiveTournament();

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
            match: nextUp,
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

  const handleReleaseCourt = async () => {
    if (!activeMatch) return;
    await writeQueueRef.current;
    const nowIso = new Date().toISOString();
    const releasedCourtId =
      selectedCourtId || activeMatch.court_id || activeMatch.schedule_item?.court_id || '';

    await supabase
      .from('matches')
      .update({ court_released_at: nowIso })
      .eq('id', activeMatch.id);

    if (activeUmpire && activeTournament) {
      await supabase
        .from('match_umpires')
        .update({ released_at: nowIso })
        .eq('match_id', activeMatch.id)
        .eq('umpire_id', activeUmpire.id);
      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: activeMatch.id,
        umpireId: activeUmpire.id,
        action: 'release',
        at: nowIso,
      });
      publishUmpirePatch({ umpireId: activeUmpire.id, status: 'Available' });
      await supabase.from('umpires').update({ status: 'Available' }).eq('id', activeUmpire.id);
    }

    const finishedId = activeMatch.id;
    manualCourtBrowseRef.current = false;
    setSidesSwapped(false);
    setCourtChangeAlertVisible(false);
    setActiveMatchId('');
    setSelectedCourtId('');
    setStatusFeedback('Court released. Tournament Handler notified for next match call.');
    await refreshActiveTournament();

    if (releasedCourtId) {
      const remaining = matches.filter((m) => m.id !== finishedId);
      const nextQueue = getCourtMatchQueue(releasedCourtId, remaining);
      const nextUp = nextQueue.queuedMatches[0] ?? null;
      if (nextUp) {
        const cObj = courts.find((c) => c.id === releasedCourtId);
        setNextQueuedPrompt({
          courtId: releasedCourtId,
          courtName: cObj?.name ?? 'Court',
          match: nextUp,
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
        {dbError && <DatabaseSetupNotice error={dbError} onRetry={() => loadTournamentBySlug(slug)} />}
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
                <span>{offlineQueueCount} Queued — Retry Sync</span>
              </button>
            ) : !isSupabaseConfigured ? (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <WifiOff className="h-4 w-4" />
                <span>Local Mode (No Cloud Sync)</span>
              </span>
            ) : realtimeConnected ? (
              <span className="inline-flex items-center gap-1.5 text-[#B1E4E3]">
                <Wifi className="h-4 w-4 text-[#E4FF1A]" />
                <span>Live Sync Active</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#B1E4E3]">
                <Wifi className="h-4 w-4 text-amber-300" />
                <span>Auto-Syncing (Cloud Poll)</span>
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
                                  : 'Enter Court & Call Players'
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
                  if (activeMatch.status === 'In Progress' && Number.isFinite(startMs)) {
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
                    <span className="inline-flex h-10 items-center gap-2 rounded-full bg-[#1B1C28] border border-[#3B3C55] px-4 text-xs font-mono-num font-bold text-[#E4FF1A]">
                      <Clock className="h-3.5 w-3.5 text-[#B1E4E3]" />
                      <span className="text-[10px] tracking-wider text-[#B1E4E3]">
                        {timerPrefix}
                      </span>
                      <span>{timerText}</span>
                    </span>
                  );
                })()}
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

            {(() => {
              const sSide = currentGame?.serving_side ?? 'A';
              const sNum = currentGame?.server_number ?? 2;
              const sA = currentGame?.score_a ?? 0;
              const sB = currentGame?.score_b ?? 0;
              const callA = sSide === 'A' ? sA : sB;
              const callB = sSide === 'A' ? sB : sA;
              return (
                <div className="rounded-[14px] bg-[#1B1C28] border border-[#3B3C55] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="label-caps text-[#B1E4E3]">Pickleball Call</span>
                    <span className="font-mono-num text-base font-bold text-[#E4FF1A]">
                      {callA} – {callB} – {sNum}
                    </span>
                  </div>
                  <div className="text-[#B1E4E3] font-medium flex items-center gap-2.5">
                    <span>
                      Serving:{' '}
                      <span className="font-bold text-white">
                        Side {sSide} · Server {sNum}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSidesSwapped((v) => !v)}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-[#3B3C55] bg-[#272838] px-2.5 text-[11px] font-semibold text-[#B1E4E3] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3 w-3 text-[#E4FF1A]" />
                      {sidesSwapped ? 'Ends Swapped' : 'Swap Ends'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {courtChangeAlertVisible && (
              <div className="rounded-[16px] bg-[#E4FF1A] text-[#272838] px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-2 border-white">
                <div className="flex items-center gap-2.5">
                  <ArrowLeftRight className="h-5 w-5 shrink-0" />
                  <div>
                    <div className="font-display text-sm font-bold">
                      6 Points Reached — Change Court Sides!
                    </div>
                    <div className="text-xs font-medium text-[#272838]/80">
                      Players switch court ends at 6 points. Swap the scoring boxes to match their new sides.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSidesSwapped((v) => !v);
                      setCourtChangeAlertVisible(false);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-bold text-[#E4FF1A] cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Swap Side Boxes
                  </button>
                  <button
                    type="button"
                    onClick={() => setCourtChangeAlertVisible(false)}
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
                const isServing = (currentGame?.serving_side ?? 'A') === side;
                const scoreValue = isSideA
                  ? (currentGame?.score_a ?? 0)
                  : (currentGame?.score_b ?? 0);
                const entry = isSideA
                  ? activeMatch.participantA?.entry
                  : activeMatch.participantB?.entry;
                const deltaA = isSideA ? -1 : 0;
                const deltaB = isSideA ? 0 : -1;

                return (
                  <div
                    key={side}
                    role="button"
                    tabIndex={0}
                    onClick={() => handlePointForSide(side)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handlePointForSide(side);
                      }
                    }}
                    className={`rounded-[18px] bg-[#1B1C28] p-4 border space-y-3 cursor-pointer select-none transition-transform active:scale-[0.99] hover:border-[#E4FF1A] ${
                      isServing ? 'border-[#E4FF1A]/80 ring-1 ring-[#E4FF1A]/30' : 'border-[#3B3C55]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="label-caps text-[#B1E4E3]">Side {side}</span>
                      {isServing && (
                        <span className="label-caps text-[#E4FF1A]">
                          Serving (Server {currentGame?.server_number ?? 2})
                        </span>
                      )}
                    </div>
                    <div className="text-lg font-semibold text-white">
                      <EntryPlayers
                        entry={entry}
                        fallback={`Side ${side}`}
                        layout="stacked"
                        tone="dark"
                      />
                    </div>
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
                          isSideA
                            ? 'bg-[#E4FF1A] text-[#272838]'
                            : 'bg-[#127475] text-white'
                        }`}
                      >
                        Tap Box · Won Rally (+1)
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          recordRallyAction('Correction', deltaA, deltaB);
                        }}
                        className="h-11 px-4 rounded-full bg-[#272838] border border-[#3B3C55] text-sm font-semibold text-white hover:border-[#E4FF1A] cursor-pointer"
                      >
                        -1
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#3B3C55]">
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
                onClick={handleReleaseCourt}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#127475] px-5 text-xs font-semibold text-white cursor-pointer"
              >
                <DoorOpen className="h-4 w-4" />
                Players Left · Release Court
              </button>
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
                      <EntryPlayers
                        entry={match.participantA?.entry}
                        fallback="Side A"
                        layout="inline"
                        tone="dark"
                      />
                      <span className="text-[#565A70]">•</span>
                      <EntryPlayers
                        entry={match.participantB?.entry}
                        fallback="Side B"
                        layout="inline"
                        tone="dark"
                      />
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

      {nextQueuedPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/80 p-4 backdrop-blur-sm">
          <div className="animate-call-overlay w-full max-w-md rounded-[26px] border-2 border-[#E4FF1A] bg-[#272838] p-6 text-white space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#E4FF1A] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#272838]">
                Next Up · {nextQueuedPrompt.courtName}
              </span>
              <span className="font-mono-num text-xs font-semibold text-[#B1E4E3]">
                Match #{nextQueuedPrompt.match.match_number}
              </span>
            </div>

            <div>
              <div className="label-caps text-[#B1E4E3]">
                {[
                  nextQueuedPrompt.match.event?.category?.name,
                  nextQueuedPrompt.match.event?.division?.name,
                ]
                  .filter(Boolean)
                  .join(' · ') || nextQueuedPrompt.match.event?.label}
              </div>
              <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] mt-1">
                Ready for next queued match
              </h3>
            </div>

            <MatchupCard
              match={nextQueuedPrompt.match}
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
                  await handleEnterCourt(target.courtId, target.match);
                }}
                className="flex-1 h-11 rounded-full bg-[#E4FF1A] px-5 text-xs font-bold text-[#272838] cursor-pointer"
              >
                Load &amp; Call Next Match
              </button>
              <button
                type="button"
                onClick={() => {
                  setNextQueuedPrompt(null);
                  setActiveMatchId('');
                  setSelectedCourtId('');
                }}
                className="h-11 rounded-full border border-[#3B3C55] px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Back to Courts
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
