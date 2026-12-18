import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DoorOpen,
  Gavel,
  Lock,
  RotateCcw,
  Wifi,
  WifiOff,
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
    loadTournamentBySlug,
    refreshActiveTournament,
    publishLiveScorePatch,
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
  const [nextQueuedPrompt, setNextQueuedPrompt] = useState<{
    courtId: string;
    courtName: string;
    match: HydratedMatch;
  } | null>(null);
  const seqRef = useRef<number>(1);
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
    if (!activeMatch) {
      if (activeTournament && !loadingTournamentData && activeMatchId) {
        setActiveMatchId('');
        setActiveGameNumber(1);
        seqRef.current = 1;
        setSeqCounter(1);
        setNextQueuedPrompt(null);
      }
      return;
    }
    if (activeMatch.status === 'Upcoming' && activeMatch.games.length === 0) {
      setActiveGameNumber((prev) => (prev === 1 ? prev : 1));
      seqRef.current = 1;
      setSeqCounter((prev) => (prev === 1 ? prev : 1));
      setNextQueuedPrompt(null);
      if (
        activeMatchId &&
        !activeMatch.court_id &&
        !activeMatch.schedule_item &&
        !activeMatch.active_umpire
      ) {
        setActiveMatchId('');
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

  const handleUmpireStatusChange = async (newStatus: UmpireStatus) => {
    if (!activeUmpire) return;
    const { error } = await supabase.from('umpires').update({ status: newStatus }).eq('id', activeUmpire.id);
    if (error) {
      setStatusFeedback(`Sync error updating status: ${error.message}`);
      return;
    }
    await refreshActiveTournament();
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
      await supabase.from('umpires').update({ status: 'Assigned' }).eq('id', activeUmpire.id);
    }

    if (queuedMatch) {
      setActiveMatchId(queuedMatch.id);
      const latestGameNum =
        queuedMatch.games[queuedMatch.games.length - 1]?.game_number ?? 1;
      setActiveGameNumber(latestGameNum);
      const calledAt = new Date().toISOString();

      if (activeUmpire) {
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
      }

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

    setPendingSyncCount((c) => c + 1);
    writeQueueRef.current = writeQueueRef.current
      .then(async () => {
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

  const handleSideOut = () => {
    const gNum = currentGame?.game_number ?? activeGameNumber ?? 1;
    const curSide =
      liveGameRef.current?.gameNumber === gNum
        ? liveGameRef.current.servingSide
        : (currentGame?.serving_side ?? 'A');
    const curServer =
      liveGameRef.current?.gameNumber === gNum
        ? liveGameRef.current.serverNumber
        : (currentGame?.server_number ?? 2);

    if (scoringType === 'Side-out' && curServer === 1) {
      recordRallyAction('Side-out', 0, 0, curSide, 2);
    } else {
      const nextSide = curSide === 'A' ? 'B' : 'A';
      recordRallyAction('Side-out', 0, 0, nextSide, 1);
    }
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

    if (activeUmpire) {
      await supabase
        .from('match_umpires')
        .update({ released_at: nowIso })
        .eq('match_id', activeMatch.id)
        .eq('umpire_id', activeUmpire.id);
      await supabase.from('umpires').update({ status: 'Available' }).eq('id', activeUmpire.id);
    }

    const finishedId = activeMatch.id;
    manualCourtBrowseRef.current = false;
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
                <span className="font-display text-xl font-semibold tracking-[-0.02em] text-white">
                  {activeUmpire.display_name}
                </span>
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
                  return (
                    <div
                      key={court.id}
                      className={`rounded-[20px] bg-[#272838] p-4 border flex flex-col justify-between gap-3.5 ${
                        isAssignedToMe ? 'border-[#E4FF1A] ring-1 ring-[#E4FF1A]/40' : 'border-[#3B3C55]'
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
                        onClick={() => handleEnterCourt(court.id, nextMatch ?? undefined)}
                        className="h-10 w-full rounded-full bg-[#E4FF1A] text-xs font-semibold text-[#272838] cursor-pointer"
                      >
                        {nextMatch
                          ? nextMatch.status === 'In Progress'
                            ? 'Resume Live Match'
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
              <div className="flex flex-wrap gap-2">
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

            {bestOf > 1 && activeMatch.games.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeMatch.games.map((g) => {
                  const isActive = (currentGame?.game_number ?? 1) === g.game_number;
                  return (
                    <button
                      key={g.game_number}
                      type="button"
                      onClick={() => setActiveGameNumber(g.game_number)}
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
              <div className="rounded-[18px] bg-[#1B1C28] p-4 border border-[#3B3C55] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="label-caps text-[#B1E4E3]">Side A</span>
                  {currentGame?.serving_side === 'A' && (
                    <span className="label-caps text-[#E4FF1A]">
                      Serving ({currentGame.server_number})
                    </span>
                  )}
                </div>
                <div className="text-lg font-semibold text-white">
                  <EntryPlayers
                    entry={activeMatch.participantA?.entry}
                    fallback="Side A"
                    layout="stacked"
                    tone="dark"
                  />
                </div>
                <div className="stat-num text-[72px] leading-none text-[#E4FF1A] text-center py-1">
                  {currentGame?.score_a ?? 0}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      recordRallyAction('Point', 1, 0, 'A', currentGame?.server_number ?? 1)
                    }
                    className="col-span-2 h-13 rounded-full bg-[#E4FF1A] text-base font-semibold text-[#272838] cursor-pointer"
                  >
                    +1 Point
                  </button>
                  <button
                    type="button"
                    onClick={() => recordRallyAction('Correction', -1, 0)}
                    className="h-13 rounded-full bg-[#272838] border border-[#3B3C55] text-sm font-semibold text-white cursor-pointer"
                  >
                    -1
                  </button>
                </div>
              </div>

              <div className="rounded-[18px] bg-[#1B1C28] p-4 border border-[#3B3C55] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="label-caps text-[#B1E4E3]">Side B</span>
                  {currentGame?.serving_side === 'B' && (
                    <span className="label-caps text-[#E4FF1A]">
                      Serving ({currentGame.server_number})
                    </span>
                  )}
                </div>
                <div className="text-lg font-semibold text-white">
                  <EntryPlayers
                    entry={activeMatch.participantB?.entry}
                    fallback="Side B"
                    layout="stacked"
                    tone="dark"
                  />
                </div>
                <div className="stat-num text-[72px] leading-none text-white text-center py-1">
                  {currentGame?.score_b ?? 0}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      recordRallyAction('Point', 0, 1, 'B', currentGame?.server_number ?? 1)
                    }
                    className="col-span-2 h-14 rounded-full bg-[#127475] text-base font-semibold text-white cursor-pointer"
                  >
                    +1 Point
                  </button>
                  <button
                    type="button"
                    onClick={() => recordRallyAction('Correction', 0, -1)}
                    className="h-14 rounded-full bg-[#272838] border border-[#3B3C55] text-sm font-semibold text-white cursor-pointer"
                  >
                    -1
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#3B3C55]">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSideOut}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#1B1C28] border border-[#3B3C55] px-5 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4 text-[#E4FF1A]" />
                  Side-Out / Switch Server
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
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
