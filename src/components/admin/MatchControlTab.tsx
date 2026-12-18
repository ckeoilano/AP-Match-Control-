import React, { useEffect, useState } from 'react';
import {
  Award,
  Bell,
  Check,
  Clock,
  Copy,
  Edit2,
  Link2,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import { copyTextToClipboard, getRecommendedShareOrigin } from '../../lib/clipboard';
import { getCourtMatchQueue } from '../../lib/courtQueue';
import { hasMatchProgress, resetTournamentMatchProgress } from '../../lib/resetMatchProgress';
import { clearUnneededBestOf5ScheduleMatches } from '../../lib/seriesCleanup';
import { supabase } from '../../lib/supabase';
import { buildUmpirePersonalUrl, revokeUmpireToken } from '../../lib/umpireLinks';
import type {
  HydratedMatch,
  MatchStatus,
  MedalType,
  Umpire,
  UmpireStatus,
} from '../../types/database';
import { EntryPlayers, resolveMatchSide } from '../MatchupDisplay';
import { getUmpireStatusBadgeClasses, UmpireSelectDropdown } from './UmpireSelectDropdown';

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

export const MatchControlTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    courts,
    pools,
    matches,
    scheduleVersions,
    umpires,
    matchUmpires,
    events,
    entries,
    awards,
    activityLogs,
    offlineQueueCount,
    refreshActiveTournament,
    publishLiveScorePatch,
    publishUmpirePatch,
    publishMatchUmpirePatch,
    publishCallAlert,
    syncWithBackup,
    flushOfflineQueue,
    notifyTournamentReset,
    logActivity,
  } = useTournament();

  const [viewMode, setViewMode] = useState<'courts' | 'all'>('courts');
  const [filterEventId, setFilterEventId] = useState<string>('all');
  const [callingMatchId, setCallingMatchId] = useState<string | null>(null);
  const [assigningMatchId, setAssigningMatchId] = useState<string | null>(null);
  const [syncingBackup, setSyncingBackup] = useState(false);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [confirmResetProgress, setConfirmResetProgress] = useState(false);
  const [resettingProgress, setResettingProgress] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [umpName, setUmpName] = useState('');
  const [umpPhone, setUmpPhone] = useState('');
  const [umpHead, setUmpHead] = useState(false);
  const [umpError, setUmpError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [qrCopied, setQrCopied] = useState(false);
  const [qrUmpireId, setQrUmpireId] = useState<string | null>(null);
  const [usePublicShareUrl, setUsePublicShareUrl] = useState(false);

  const [editingUmpireId, setEditingUmpireId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editHead, setEditHead] = useState(false);
  const [editStatus, setEditStatus] = useState<UmpireStatus>('Available');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [awardEventId, setAwardEventId] = useState(events[0]?.id ?? '');
  const [goldEntryId, setGoldEntryId] = useState('');
  const [silverEntryId, setSilverEntryId] = useState('');
  const [bronzeEntryId, setBronzeEntryId] = useState('');

  const hasActiveTimers = matches.some(
    (m) => m.status === 'In Progress' || m.status === 'Called'
  );

  useEffect(() => {
    if (!hasActiveTimers) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveTimers]);

  if (!activeTournament) return null;

  const { origin: vercelOrigin, currentOrigin, isPrivateDevPreview } =
    getRecommendedShareOrigin();
  const shareOrigin =
    isPrivateDevPreview && usePublicShareUrl ? currentOrigin : vercelOrigin;

  const handleCallPlayers = async (match: HydratedMatch, overrideCourtId?: string) => {
    const courtId =
      overrideCourtId ?? match.court_id ?? match.schedule_item?.court_id ?? courts[0]?.id;
    if (!courtId) return;

    setCallingMatchId(match.id);
    try {
      const existingCall = match.active_call;
      const nextCallNum = existingCall ? existingCall.call_number + 1 : 1;
      const calledAt = new Date().toISOString();

      const courtObj = courts.find((c) => c.id === courtId);
      const courtName = courtObj?.name ?? 'Court';
      const numMatch = courtName.match(/\d+/);
      const courtNumberLabel = numMatch
        ? numMatch[0].padStart(2, '0')
        : String((courtObj?.display_order ?? 0) + 1).padStart(2, '0');

      const localPoolMap = new Map(pools.map((p) => [p.id, p]));
      const localMatchMap = new Map(matches.map((m) => [m.id, m]));
      const sA = resolveMatchSide(match.participantA, localPoolMap, localMatchMap);
      const sB = resolveMatchSide(match.participantB, localPoolMap, localMatchMap);

      const categoryName = match.event?.category?.name ?? '';
      const divisionName = match.event?.division?.name ?? '';
      const eventLabel =
        [categoryName, divisionName].filter(Boolean).join(' · ') ||
        match.event?.label ||
        'Tournament Match';

      publishCallAlert({
        nonce: crypto.randomUUID(),
        matchId: match.id,
        matchNumber: match.match_number,
        courtId,
        courtName,
        courtNumberLabel,
        categoryName: categoryName || eventLabel,
        divisionName: divisionName || match.stage,
        eventLabel,
        eventColor: match.event?.calendar_color || '#E4FF1A',
        sideANames: sA.names,
        sideBNames: sB.names,
        callNumber: nextCallNum,
        calledAt,
      });

      const callRes = await syncWithBackup({
        kind: 'player_call_insert',
        tournamentId: activeTournament.id,
        matchId: match.id,
        courtId,
        calledBy: profile?.id ?? null,
        calledAt,
        callNumber: nextCallNum,
      });

      const matchRes = await syncWithBackup({
        kind: 'match_patch',
        tournamentId: activeTournament.id,
        matchId: match.id,
        patch: { status: 'Called', court_id: courtId },
      });

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'CALL_PLAYERS',
        entityType: 'matches',
        entityId: match.id,
        newData: { call_number: nextCallNum, court_id: courtId },
      });

      if (callRes.ok && matchRes.ok) {
        await refreshActiveTournament();
      } else {
        setAssignmentError(
          `Call broadcast live and saved to backup (${callRes.error || matchRes.error}). Will sync automatically.`
        );
      }
    } finally {
      setCallingMatchId(null);
    }
  };

  const handleAcknowledgeCall = async (callId: string) => {
    const res = await syncWithBackup({
      kind: 'player_call_ack',
      tournamentId: activeTournament.id,
      callId,
      acknowledgedAt: new Date().toISOString(),
    });
    if (res.ok) {
      await refreshActiveTournament();
    }
  };

  const handleAssignUmpire = async (match: HydratedMatch, umpireId: string) => {
    setAssigningMatchId(match.id);
    setAssignmentError(null);
    const nowIso = new Date().toISOString();
    const prevUmpire = match.active_umpire ?? null;
    const resolvedCourtId = match.court_id ?? match.schedule_item?.court_id ?? '';

    try {
      if (!umpireId) {
        if (!prevUmpire) return;
        publishMatchUmpirePatch({
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: prevUmpire.id,
          action: 'release',
          at: nowIso,
        });
        publishUmpirePatch({
          umpireId: prevUmpire.id,
          status: 'Available',
        });

        const releaseRes = await syncWithBackup({
          kind: 'match_umpire_release',
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: prevUmpire.id,
          releasedAt: nowIso,
          setUmpireAvailable: true,
        });

        await logActivity({
          tournamentId: activeTournament.id,
          actorUserId: profile?.id,
          action: 'UMPIRE_UNASSIGNED',
          entityType: 'match_umpires',
          entityId: match.id,
          previousData: { umpire_id: prevUmpire.id },
        });

        if (releaseRes.ok) {
          await refreshActiveTournament();
        } else {
          setAssignmentError(
            `Umpire unassigned locally & queued in backup (${releaseRes.error}).`
          );
        }
        return;
      }

      if (prevUmpire?.id === umpireId) return;

      if (prevUmpire) {
        publishMatchUmpirePatch({
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: prevUmpire.id,
          action: 'release',
          at: nowIso,
        });
        publishUmpirePatch({
          umpireId: prevUmpire.id,
          status: 'Available',
        });
        await syncWithBackup({
          kind: 'match_umpire_release',
          tournamentId: activeTournament.id,
          matchId: match.id,
          umpireId: prevUmpire.id,
          releasedAt: nowIso,
          setUmpireAvailable: true,
        });
      }

      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId: match.id,
        umpireId,
        courtId: resolvedCourtId,
        action: 'assign',
        at: nowIso,
      });
      publishUmpirePatch({
        umpireId,
        status: 'Assigned',
      });

      const assignRes = await syncWithBackup({
        kind: 'match_umpire_assign',
        tournamentId: activeTournament.id,
        matchId: match.id,
        umpireId,
        courtId: resolvedCourtId,
        assignedAt: nowIso,
      });

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'UMPIRE_ASSIGNED',
        entityType: 'match_umpires',
        entityId: match.id,
        newData: { umpire_id: umpireId, court_id: resolvedCourtId || null },
      });

      if (assignRes.ok) {
        await refreshActiveTournament();
      } else {
        setAssignmentError(
          `Umpire saved to backup & queued to sync (${assignRes.error}).`
        );
      }
    } finally {
      setAssigningMatchId(null);
    }
  };

  const handleMatchMoveOrStatus = async (
    matchId: string,
    updates: { court_id?: string; status?: MatchStatus }
  ) => {
    const targetMatch = matches.find((m) => m.id === matchId);
    const nowIso = new Date().toISOString();
    const latestGame =
      targetMatch && targetMatch.games.length > 0
        ? targetMatch.games[targetMatch.games.length - 1]
        : null;
    const isFinalStatus = Boolean(
      updates.status && ['Completed', 'Cancelled', 'Forfeited'].includes(updates.status)
    );

    const patch: {
      court_id?: string | null;
      status?: MatchStatus;
      actual_start_at?: string | null;
      actual_end_at?: string | null;
      court_released_at?: string | null;
    } = {};

    if (updates.court_id !== undefined) {
      patch.court_id = updates.court_id ? updates.court_id : null;
    }
    if (updates.status !== undefined) {
      patch.status = updates.status;
      if (updates.status === 'In Progress' && !targetMatch?.actual_start_at) {
        patch.actual_start_at = nowIso;
      }
      if (isFinalStatus) {
        if (!targetMatch?.actual_end_at) patch.actual_end_at = nowIso;
        if (!targetMatch?.court_released_at) patch.court_released_at = nowIso;
      }
    }

    publishLiveScorePatch({
      matchId,
      gameNumber: latestGame?.game_number ?? 1,
      scoreA: latestGame?.score_a ?? 0,
      scoreB: latestGame?.score_b ?? 0,
      servingSide: latestGame?.serving_side ?? 'A',
      serverNumber: latestGame?.server_number ?? 1,
      isFinal: latestGame?.is_final ?? isFinalStatus,
      matchStatus: updates.status ?? targetMatch?.status,
      courtId:
        updates.court_id !== undefined
          ? updates.court_id || undefined
          : targetMatch?.court_id ?? undefined,
      actualStartAt: patch.actual_start_at ?? undefined,
    });

    const res = await syncWithBackup({
      kind: 'match_patch',
      tournamentId: activeTournament.id,
      matchId,
      patch,
    });

    if (updates.court_id !== undefined && targetMatch?.active_umpire && !isFinalStatus) {
      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId,
        umpireId: targetMatch.active_umpire.id,
        courtId: updates.court_id,
        action: 'assign',
        at: nowIso,
      });
      await syncWithBackup({
        kind: 'match_umpire_assign',
        tournamentId: activeTournament.id,
        matchId,
        umpireId: targetMatch.active_umpire.id,
        courtId: updates.court_id,
        assignedAt: nowIso,
      });
    }

    if (isFinalStatus && targetMatch?.active_umpire) {
      publishMatchUmpirePatch({
        tournamentId: activeTournament.id,
        matchId,
        umpireId: targetMatch.active_umpire.id,
        action: 'release',
        at: nowIso,
      });
      publishUmpirePatch({
        umpireId: targetMatch.active_umpire.id,
        status: 'Available',
      });
      await syncWithBackup({
        kind: 'match_umpire_release',
        tournamentId: activeTournament.id,
        matchId,
        umpireId: targetMatch.active_umpire.id,
        releasedAt: nowIso,
        setUmpireAvailable: true,
      });
    }

    if (
      targetMatch &&
      updates.status &&
      ['Completed', 'Pending Signature', 'Forfeited'].includes(updates.status)
    ) {
      await clearUnneededBestOf5ScheduleMatches(targetMatch.event_id);
    }

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'MATCH_CONTROL_UPDATE',
      entityType: 'matches',
      entityId: matchId,
      newData: updates,
    });

    if (res.ok) {
      await refreshActiveTournament();
    } else {
      setAssignmentError(
        `Match update saved to local backup (${res.error}). Will auto-sync.`
      );
    }
  };

  const handleAddUmpire = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!umpName.trim()) return;
    setUmpError(null);
    const { data: ump, error } = await supabase
      .from('umpires')
      .insert({
        tournament_id: activeTournament.id,
        display_name: umpName.trim(),
        contact_number: umpPhone.trim() || null,
        is_head_umpire: umpHead,
        status: 'Available',
      })
      .select('id')
      .single();

    if (error || !ump?.id) {
      setUmpError(error?.message || 'Unable to add umpire. Check your permissions or database connection.');
      return;
    }

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'UMPIRE_ADDED',
      entityType: 'umpires',
      entityId: ump.id,
      newData: { display_name: umpName.trim(), is_head_umpire: umpHead },
    });

    setUmpName('');
    setUmpPhone('');
    setUmpHead(false);
    await refreshActiveTournament();
  };

  const getUmpirePersonalUrl = (umpireId: string): string => {
    return buildUmpirePersonalUrl({
      origin: shareOrigin,
      basePath: `/t/${activeTournament.slug}`,
      umpireId,
    });
  };

  const copyUmpireLink = async (umpireId: string) => {
    const url = getUmpirePersonalUrl(umpireId);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedId(umpireId);
      setTimeout(() => setCopiedId((prev) => (prev === umpireId ? null : prev)), 2000);
    }
  };

  const startEditUmpire = (u: Umpire) => {
    setConfirmDeleteId(null);
    setEditingUmpireId(u.id);
    setEditName(u.display_name);
    setEditPhone(u.contact_number ?? '');
    setEditHead(u.is_head_umpire);
    setEditStatus(u.status);
    setUmpError(null);
  };

  const handleSaveUmpireEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUmpireId || !editName.trim()) return;
    setSavingEdit(true);
    setUmpError(null);
    try {
      const { error } = await supabase
        .from('umpires')
        .update({
          display_name: editName.trim(),
          contact_number: editPhone.trim() || null,
          is_head_umpire: editHead,
          status: editStatus,
        })
        .eq('id', editingUmpireId);

      if (error) {
        setUmpError(`Unable to update umpire: ${error.message}`);
        return;
      }

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'UMPIRE_UPDATED',
        entityType: 'umpires',
        entityId: editingUmpireId,
        newData: {
          display_name: editName.trim(),
          status: editStatus,
          is_head_umpire: editHead,
        },
      });

      publishUmpirePatch({
        umpireId: editingUmpireId,
        displayName: editName.trim(),
        status: editStatus,
      });

      setEditingUmpireId(null);
      await refreshActiveTournament();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteUmpire = async (umpireId: string) => {
    setDeletingId(umpireId);
    setUmpError(null);
    try {
      await supabase.from('match_umpires').delete().eq('umpire_id', umpireId);
      try {
        await supabase.from('match_challenges').update({ resolved_by: null }).eq('resolved_by', umpireId);
      } catch {
        // non-blocking
      }
      try {
        await supabase
          .from('score_events')
          .update({ recorded_by_umpire_id: null })
          .eq('recorded_by_umpire_id', umpireId);
      } catch {
        // non-blocking
      }
      try {
        await supabase
          .from('activity_logs')
          .update({ actor_umpire_id: null })
          .eq('actor_umpire_id', umpireId);
      } catch {
        // non-blocking
      }

      await revokeUmpireToken({
        tournamentId: activeTournament.id,
        umpireId,
        scheduleVersions,
      });

      const { error } = await supabase.from('umpires').delete().eq('id', umpireId);
      if (error) {
        setUmpError(`Unable to remove umpire: ${error.message}`);
        return;
      }

      if (editingUmpireId === umpireId) setEditingUmpireId(null);
      if (qrUmpireId === umpireId) setQrUmpireId(null);
      setConfirmDeleteId(null);

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'UMPIRE_REMOVED',
        entityType: 'umpires',
        entityId: umpireId,
      });

      await refreshActiveTournament();
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveAwards = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEvId = awardEventId || events[0]?.id;
    if (!targetEvId) return;

    await supabase.from('event_awards').delete().eq('event_id', targetEvId);
    const rows: Array<{
      tournament_id: string;
      event_id: string;
      entry_id: string;
      medal: MedalType;
      confirmed_by: string | null;
      awarded_at: string;
    }> = [];
    const nowIso = new Date().toISOString();

    if (goldEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: goldEntryId,
        medal: 'Gold',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (silverEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: silverEntryId,
        medal: 'Silver',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (bronzeEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: bronzeEntryId,
        medal: 'Bronze',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (rows.length > 0) {
      await supabase.from('event_awards').insert(rows);
      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'CONFIRM_EVENT_AWARDS',
        entityType: 'event_awards',
        entityId: targetEvId,
        newData: { count: rows.length },
      });
    }
    await refreshActiveTournament();
  };

  const qrUmpire = umpires.find((u) => u.id === qrUmpireId) ?? null;
  const poolMap = new Map(pools.map((p) => [p.id, p]));
  const matchMap = new Map(matches.map((m) => [m.id, m]));

  const visibleMatches =
    filterEventId === 'all' ? matches : matches.filter((m) => m.event_id === filterEventId);

  const orderedCourts = [...courts]
    .filter((c) => c.is_active)
    .sort((a, b) => a.display_order - b.display_order);

  const courtSummaries = orderedCourts.map((court, idx) => ({
    court,
    courtNumber: idx + 1,
    queue: getCourtMatchQueue(court.id, matches),
  }));

  const liveNowCount = courtSummaries.filter(
    (c) => c.queue.spotlightMatch?.status === 'In Progress'
  ).length;
  const calledNowCount = courtSummaries.filter(
    (c) => c.queue.spotlightMatch?.status === 'Called'
  ).length;
  const queuedMatchesCount = courtSummaries.reduce(
    (sum, c) => sum + c.queue.queuedMatches.length,
    0
  );

  const matchesWithProgressCount = matches.reduce(
    (sum, m) => sum + (hasMatchProgress(m) ? 1 : 0),
    0
  );

  const handleResetAllMatchProgress = async () => {
    setResettingProgress(true);
    setAssignmentError(null);
    try {
      const res = await resetTournamentMatchProgress({
        tournamentId: activeTournament.id,
        clearCourtAssignment: false,
        resetEventsStatus: true,
      });
      notifyTournamentReset();
      if (res.error) {
        setAssignmentError(`Could not reset all match progress: ${res.error}`);
      } else {
        setConfirmResetProgress(false);
        await logActivity({
          tournamentId: activeTournament.id,
          actorUserId: profile?.id,
          action: 'MATCH_CONTROL_RESET_ALL_PROGRESS',
          entityType: 'matches',
          newData: { resetMatches: res.resetMatchCount },
        });
      }
      await refreshActiveTournament();
    } finally {
      setResettingProgress(false);
    }
  };

  const formatScheduledTime = (m: HydratedMatch | null) => {
    if (!m) return null;
    const iso = m.schedule_item?.estimated_start_at ?? m.schedule_item?.planned_start_at;
    if (!iso) return null;
    return new Date(iso).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: activeTournament.time_zone || undefined,
    });
  };

  const getMatchTimerInfo = (m: HydratedMatch | null): { label: string; tone: 'live' | 'called' | 'final' } | null => {
    if (!m) return null;
    if (m.status === 'In Progress' && m.actual_start_at) {
      const startMs = Date.parse(m.actual_start_at);
      if (Number.isFinite(startMs)) {
        return { label: formatElapsedMs(nowMs - startMs), tone: 'live' };
      }
    }
    if (m.status === 'Called' && m.active_call?.called_at) {
      const callMs = Date.parse(m.active_call.called_at);
      if (Number.isFinite(callMs)) {
        return { label: `Wait ${formatElapsedMs(nowMs - callMs)}`, tone: 'called' };
      }
    }
    if (m.status === 'Completed' && m.actual_start_at && m.actual_end_at) {
      const sMs = Date.parse(m.actual_start_at);
      const eMs = Date.parse(m.actual_end_at);
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs >= sMs) {
        return { label: formatElapsedMs(eMs - sMs), tone: 'final' };
      }
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {/* Courts 1–6 Overview & Live Match Control */}
      <section className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
              Court Control <span className="font-serif-accent text-[#127475]">overview</span>
            </h2>
            <p className="text-xs text-[#565A70] mt-0.5">
              {liveNowCount} Live · {calledNowCount} Called · {queuedMatchesCount} Queued across{' '}
              {orderedCourts.length} active courts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {offlineQueueCount > 0 && (
              <button
                type="button"
                disabled={syncingBackup}
                onClick={async () => {
                  setSyncingBackup(true);
                  try {
                    await flushOfflineQueue();
                    await refreshActiveTournament();
                  } finally {
                    setSyncingBackup(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingBackup ? 'animate-spin' : ''}`} />
                {syncingBackup ? 'Syncing…' : `${offlineQueueCount} Backup Pending · Sync Now`}
              </button>
            )}

            {matchesWithProgressCount > 0 &&
              (confirmResetProgress ? (
                <div className="inline-flex items-center gap-1.5 rounded-[10px] border border-red-200 bg-red-50 px-2.5 py-1 text-xs">
                  <span className="font-semibold text-red-700">
                    Reset {matchesWithProgressCount} match
                    {matchesWithProgressCount === 1 ? '' : 'es'}?
                  </span>
                  <button
                    type="button"
                    disabled={resettingProgress}
                    onClick={handleResetAllMatchProgress}
                    className="h-7 rounded-[7px] bg-red-600 px-2.5 font-semibold text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
                  >
                    {resettingProgress ? 'Resetting…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    disabled={resettingProgress}
                    onClick={() => setConfirmResetProgress(false)}
                    className="h-7 rounded-[7px] border border-[#CBE9D3] bg-white px-2 font-semibold text-[#272838] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetProgress(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Progress ({matchesWithProgressCount})
                </button>
              ))}

            <div className="inline-flex rounded-[10px] border border-[#CBE9D3] bg-[#F8FDF9] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('courts')}
                className={`h-8 rounded-[8px] px-3 font-semibold cursor-pointer transition-colors ${
                  viewMode === 'courts'
                    ? 'bg-[#272838] text-[#E4FF1A]'
                    : 'text-[#565A70] hover:text-[#272838]'
                }`}
              >
                Courts 1–{Math.max(orderedCourts.length, 6)}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`h-8 rounded-[8px] px-3 font-semibold cursor-pointer transition-colors ${
                  viewMode === 'all'
                    ? 'bg-[#272838] text-[#E4FF1A]'
                    : 'text-[#565A70] hover:text-[#272838]'
                }`}
              >
                All Matches ({matches.length})
              </button>
            </div>

            {viewMode === 'all' && events.length > 0 && (
              <select
                aria-label="Filter matches by division"
                value={filterEventId}
                onChange={(e) => setFilterEventId(e.target.value)}
                className="h-9 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] cursor-pointer"
              >
                <option value="all">All Divisions ({matches.length})</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.label} ({matches.filter((m) => m.event_id === ev.id).length})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {assignmentError && (
          <div className="rounded-[12px] bg-red-50 border border-red-200 px-3.5 py-2 text-xs font-medium text-red-700 flex items-center justify-between gap-2">
            <span>{assignmentError}</span>
            <button
              type="button"
              onClick={() => setAssignmentError(null)}
              className="text-[11px] font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {viewMode === 'courts' ? (
          orderedCourts.length === 0 ? (
            <div className="rounded-[18px] border border-[#CBE9D3] bg-[#F8FDF9] py-10 text-center text-sm text-[#565A70]">
              No active courts configured. Add Courts 1–6 in Tournament Setup to manage live play.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {courtSummaries.map(({ court, courtNumber, queue }) => {
                const m = queue.spotlightMatch;
                const nextM = queue.nextQueuedMatch;
                const sideA = m ? resolveMatchSide(m.participantA, poolMap, matchMap) : null;
                const sideB = m ? resolveMatchSide(m.participantB, poolMap, matchMap) : null;
                const latestGame = m && m.games.length > 0 ? m.games[m.games.length - 1] : null;
                const isLive = m?.status === 'In Progress';
                const isCalled = m?.status === 'Called';
                const catDiv = m
                  ? [m.event?.category?.name, m.event?.division?.name].filter(Boolean).join(' · ') ||
                    m.event?.label ||
                    'Match'
                  : '';
                const accentColor = m?.event?.calendar_color || '#127475';
                const schedTime = formatScheduledTime(m);
                const nextTime = formatScheduledTime(nextM);
                const timerInfo = getMatchTimerInfo(m);

                return (
                  <div
                    key={court.id}
                    className={`rounded-[22px] border overflow-hidden flex flex-col justify-between bg-white transition-shadow ${
                      isLive
                        ? 'border-[#127475] ring-2 ring-[#127475]/20'
                        : isCalled
                          ? 'border-[#272838] ring-2 ring-[#E4FF1A]'
                          : 'border-[#CBE9D3]'
                    }`}
                  >
                    {/* Sporty Court Header */}
                    <div>
                      <div className="bg-[#272838] text-white px-4 py-3 flex items-center justify-between gap-2 relative overflow-hidden">
                        <div
                          className="absolute left-0 top-0 bottom-0 w-1.5"
                          style={{
                            backgroundColor: isLive || isCalled ? '#E4FF1A' : accentColor,
                          }}
                        />
                        <div className="flex items-center gap-2.5 pl-1.5">
                          <span
                            className={`stat-num inline-flex h-8 w-8 items-center justify-center rounded-[10px] text-sm font-bold ${
                              isLive || isCalled
                                ? 'bg-[#E4FF1A] text-[#272838]'
                                : 'bg-[#1B1C28] text-[#E4FF1A] border border-[#3B3C55]'
                            }`}
                          >
                            {String(courtNumber).padStart(2, '0')}
                          </span>
                          <div>
                            <div className="font-display text-base font-semibold tracking-[-0.02em] leading-tight">
                              {court.name}
                            </div>
                            <div className="text-[10.5px] text-[#B1E4E3] font-mono-num">
                              {m?.active_umpire
                                ? `On Court: ${m.active_umpire.display_name}`
                                : isCalled
                                  ? 'Waiting for umpire…'
                                  : queue.completedCount > 0
                                    ? `${queue.completedCount} Completed`
                                    : 'Court Ready'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {timerInfo && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                                timerInfo.tone === 'live'
                                  ? 'bg-[#127475] text-white'
                                  : timerInfo.tone === 'called'
                                    ? 'bg-[#1B1C28] border border-[#E4FF1A]/50 text-[#E4FF1A]'
                                    : 'bg-[#1B1C28] text-[#B1E4E3]'
                              }`}
                            >
                              <Clock className="h-2.5 w-2.5" />
                              {timerInfo.label}
                            </span>
                          )}
                          {isLive && (
                            <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#E4FF1A] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#272838]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#127475] animate-pulse" />
                              Live
                            </span>
                          )}
                          {isCalled && (
                            <span className="rounded-[7px] bg-[#127475] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#E4FF1A]">
                              Called{m?.active_call ? ` #${m.active_call.call_number}` : ''}
                            </span>
                          )}
                          {!isLive && !isCalled && (
                            <span className="rounded-[7px] bg-[#1B1C28] border border-[#3B3C55] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#B1E4E3]">
                              {m ? 'Next Up' : 'Open'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Spotlight Match & Live Scoreboard */}
                      {m && sideA && sideB ? (
                        <div className="p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: accentColor }}
                              />
                              <span className="font-bold text-[#272838] truncate">{catDiv}</span>
                            </div>
                            <span className="font-mono-num text-[#565A70] shrink-0 font-semibold">
                              #{m.match_number}
                              {schedTime ? ` · ${schedTime}` : ''}
                            </span>
                          </div>

                          {/* Live Score Rows */}
                          <div className="rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] divide-y divide-[#CBE9D3]">
                            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                              <div className="min-w-0 flex items-center gap-2">
                                {isLive && latestGame?.serving_side === 'A' && (
                                  <span
                                    title="Serving"
                                    className="h-2 w-2 rounded-full bg-[#127475] shrink-0"
                                  />
                                )}
                                <div className="text-xs font-semibold text-[#272838] truncate">
                                  <EntryPlayers
                                    names={sideA.names}
                                    isPlaceholder={sideA.isPlaceholder}
                                    layout="inline"
                                  />
                                </div>
                              </div>
                              <span
                                className={`stat-num text-2xl font-bold leading-none shrink-0 ${
                                  isLive ? 'text-[#127475]' : 'text-[#272838]'
                                }`}
                              >
                                {latestGame?.score_a ?? 0}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                              <div className="min-w-0 flex items-center gap-2">
                                {isLive && latestGame?.serving_side === 'B' && (
                                  <span
                                    title="Serving"
                                    className="h-2 w-2 rounded-full bg-[#127475] shrink-0"
                                  />
                                )}
                                <div className="text-xs font-semibold text-[#272838] truncate">
                                  <EntryPlayers
                                    names={sideB.names}
                                    isPlaceholder={sideB.isPlaceholder}
                                    layout="inline"
                                  />
                                </div>
                              </div>
                              <span
                                className={`stat-num text-2xl font-bold leading-none shrink-0 ${
                                  isLive ? 'text-[#127475]' : 'text-[#272838]'
                                }`}
                              >
                                {latestGame?.score_b ?? 0}
                              </span>
                            </div>
                          </div>

                          {m.games.length > 1 && (
                            <div className="text-[11px] font-mono-num text-[#127475] font-semibold">
                              Sets:{' '}
                              {m.games
                                .map((g) => `G${g.game_number} (${g.score_a}–${g.score_b})`)
                                .join(' · ')}
                            </div>
                          )}

                          {/* Next Queued Preview */}
                          {nextM && (
                            <div className="rounded-[10px] bg-[#E4FFE6]/65 border border-[#CBE9D3] px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                              <div className="min-w-0 truncate text-[#272838]">
                                <span className="font-bold text-[#127475]">On Deck:</span>{' '}
                                <span className="font-mono-num font-semibold">
                                  #{nextM.match_number}
                                </span>{' '}
                                {nextM.event?.division?.name || nextM.event?.label}
                              </div>
                              {nextTime && (
                                <span className="font-mono-num text-[#565A70] shrink-0">
                                  {nextTime}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="p-6 text-center space-y-1">
                          <div className="text-sm font-semibold text-[#272838]">
                            No matches queued
                          </div>
                          <p className="text-xs text-[#565A70]">
                            Assign or schedule matches to {court.name}.
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Bottom Control Bar with Sporty Call Players Button */}
                    {m && (
                      <div className="border-t border-[#CBE9D3] bg-[#F8FDF9] px-3.5 py-2.5 space-y-2">
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            aria-label={`Court for match #${m.match_number}`}
                            value={m.court_id ?? m.schedule_item?.court_id ?? ''}
                            onChange={(e) =>
                              handleMatchMoveOrStatus(m.id, { court_id: e.target.value })
                            }
                            className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-medium cursor-pointer"
                          >
                            <option value="">Unassigned</option>
                            {courts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Status for match #${m.match_number}`}
                            value={m.status}
                            onChange={(e) =>
                              handleMatchMoveOrStatus(m.id, {
                                status: e.target.value as MatchStatus,
                              })
                            }
                            className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-semibold cursor-pointer"
                          >
                            {[
                              'Upcoming',
                              'Called',
                              'In Progress',
                              'Completed',
                              'Delayed',
                              'Cancelled',
                              'Forfeited',
                              'Disputed',
                            ].map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="rounded-[9px] border border-[#CBE9D3] bg-white px-2.5 py-2 space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#565A70]">Umpire on Court</span>
                            {m.active_umpire ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                On Court
                              </span>
                            ) : m.status === 'Called' ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                                Waiting for accept…
                              </span>
                            ) : (
                              <span className="font-medium text-[#565A70]">Not assigned</span>
                            )}
                          </div>
                          <UmpireSelectDropdown
                            umpires={umpires}
                            matches={matches}
                            courts={courts}
                            currentMatch={m}
                            disabled={assigningMatchId === m.id}
                            onAssign={(umpId) => handleAssignUmpire(m, umpId)}
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={callingMatchId === m.id}
                            onClick={() => handleCallPlayers(m, court.id)}
                            className="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3 text-xs font-bold text-[#272838] hover:brightness-95 cursor-pointer disabled:opacity-60"
                          >
                            <Bell className="h-3.5 w-3.5" />
                            {callingMatchId === m.id
                              ? 'Calling…'
                              : m.active_call
                                ? `Call Again (#${m.active_call.call_number + 1})`
                                : 'Call Players'}
                          </button>
                          {m.active_call && (
                            <button
                              type="button"
                              onClick={() => handleAcknowledgeCall(m.active_call!.id)}
                              className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5 text-[#127475]" />
                              Arrived
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="overflow-x-auto rounded-[18px] border border-[#CBE9D3]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#E4FFE6]/60 border-b border-[#CBE9D3] label-caps text-[#565A70]">
                <tr>
                  <th className="py-3 px-4">Match</th>
                  <th className="py-3 px-3">Event</th>
                  <th className="py-3 px-3">Matchup</th>
                  <th className="py-3 px-3">Score</th>
                  <th className="py-3 px-3">Court</th>
                  <th className="py-3 px-3">Umpire</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Call Players</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBE9D3]">
                {visibleMatches.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#565A70]">
                      No matches generated yet for this selection.
                    </td>
                  </tr>
                ) : (
                  visibleMatches.map((m) => {
                    const sideA = resolveMatchSide(m.participantA, poolMap, matchMap);
                    const sideB = resolveMatchSide(m.participantB, poolMap, matchMap);
                    const scoreText =
                      m.games.length > 0
                        ? m.games.map((g) => `${g.score_a}–${g.score_b}`).join(' · ')
                        : m.status === 'In Progress'
                          ? '0–0'
                          : '—';
                    const rowTimer = getMatchTimerInfo(m);
                    return (
                      <tr key={m.id}>
                        <td className="py-2 px-3 font-mono-num font-semibold">#{m.match_number}</td>
                        <td className="py-2 px-3">
                          <div className="font-semibold">{m.event?.label ?? 'Unlinked Event'}</div>
                          <div className="text-[#565A70]">{m.stage}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="space-y-1">
                            <EntryPlayers
                              names={sideA.names}
                              isPlaceholder={sideA.isPlaceholder}
                              layout="inline"
                              className="font-semibold text-[#272838]"
                            />
                            <div className="border-t border-[#CBE9D3]/70 pt-1">
                              <EntryPlayers
                                names={sideB.names}
                                isPlaceholder={sideB.isPlaceholder}
                                layout="inline"
                                className="font-semibold text-[#272838]"
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono-num font-bold whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{scoreText}</span>
                            {m.status === 'In Progress' && (
                              <span className="rounded bg-[#127475] px-1.5 py-0.5 text-[9px] font-bold text-[#E4FF1A]">
                                LIVE
                              </span>
                            )}
                            {rowTimer && (
                              <span className="inline-flex items-center gap-1 rounded bg-[#F8FDF9] border border-[#CBE9D3] px-1.5 py-0.5 text-[10px] font-semibold text-[#272838]">
                                <Clock className="h-2.5 w-2.5 text-[#127475]" />
                                {rowTimer.label}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            aria-label={`Court for match #${m.match_number}`}
                            value={m.court_id ?? m.schedule_item?.court_id ?? ''}
                            onChange={(e) =>
                              handleMatchMoveOrStatus(m.id, { court_id: e.target.value })
                            }
                            className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-xs cursor-pointer"
                          >
                            <option value="">Unassigned</option>
                            {courts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 min-w-[165px]">
                          <UmpireSelectDropdown
                            umpires={umpires}
                            matches={matches}
                            courts={courts}
                            currentMatch={m}
                            disabled={assigningMatchId === m.id}
                            onAssign={(umpId) => handleAssignUmpire(m, umpId)}
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            aria-label={`Status for match #${m.match_number}`}
                            value={m.status}
                            onChange={(e) =>
                              handleMatchMoveOrStatus(m.id, {
                                status: e.target.value as MatchStatus,
                              })
                            }
                            className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-xs font-semibold cursor-pointer"
                          >
                            {[
                              'Upcoming',
                              'Called',
                              'In Progress',
                              'Completed',
                              'Delayed',
                              'Cancelled',
                              'Forfeited',
                              'Disputed',
                            ].map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCallPlayers(m)}
                            className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#E4FF1A] px-3 text-[11px] font-semibold text-[#272838] cursor-pointer"
                          >
                            <Bell className="h-3 w-3" />
                            {m.active_call ? `Call #${m.active_call.call_number + 1}` : 'Call'}
                          </button>
                          {m.active_call && (
                            <button
                              type="button"
                              onClick={() => handleAcknowledgeCall(m.active_call!.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#CBE9D3] px-2.5 text-[11px] font-semibold cursor-pointer"
                            >
                              Arrived
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Umpire Registry & Personal Links */}
      <section className="rounded-[20px] bg-[#272838] text-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">Umpires</h3>
            {isPrivateDevPreview && (
              <p className="text-[11px] text-[#B1E4E3] mt-0.5">
                {usePublicShareUrl
                  ? 'Target: Current Preview URL (for local browser testing).'
                  : `Target: Vercel Production URL (${vercelOrigin}).`}
              </p>
            )}
          </div>
          {isPrivateDevPreview && (
            <button
              type="button"
              onClick={() => setUsePublicShareUrl((v) => !v)}
              className="h-8 rounded-[9px] border border-[#3B3C55] px-3 text-[11px] font-semibold text-[#E4FF1A] hover:border-[#E4FF1A] cursor-pointer"
            >
              {usePublicShareUrl ? 'Use Vercel URL' : 'Use Preview URL'}
            </button>
          )}
        </div>

        <form onSubmit={handleAddUmpire} className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            required
            value={umpName}
            onChange={(e) => setUmpName(e.target.value)}
            placeholder="Umpire full name"
            className="h-9 w-52 rounded-[10px] bg-[#1B1C28] border border-[#3B3C55] px-3 text-xs text-white placeholder:text-[#A9ABC2]"
          />
          <input
            type="text"
            value={umpPhone}
            onChange={(e) => setUmpPhone(e.target.value)}
            placeholder="Contact number"
            className="h-9 w-40 rounded-[10px] bg-[#1B1C28] border border-[#3B3C55] px-3 text-xs text-white placeholder:text-[#A9ABC2]"
          />
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer text-[#E4FFE6]">
            <input
              type="checkbox"
              checked={umpHead}
              onChange={(e) => setUmpHead(e.target.checked)}
              className="h-4 w-4 accent-[#E4FF1A]"
            />
            Head Umpire
          </label>
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Umpire
          </button>
        </form>

        {umpError && (
          <div className="rounded-[12px] bg-red-500/15 border border-red-400/40 px-3.5 py-2 text-xs text-red-200">
            {umpError}
          </div>
        )}

        <div className="divide-y divide-[#3B3C55] text-xs">
          {umpires.length === 0 && (
            <div className="py-4 text-[#A9ABC2]">
              No umpires registered yet. Add an umpire above to generate their unique personal link.
            </div>
          )}
          {umpires.map((u) => {
            const personalUrl = getUmpirePersonalUrl(u.id);
            const activeAssignment = matchUmpires.find((mu) => {
              if (mu.umpire_id !== u.id || mu.released_at) return false;
              const linkedMatch = matchMap.get(mu.match_id);
              if (!linkedMatch) return false;
              return (
                !['Completed', 'Cancelled', 'Forfeited'].includes(linkedMatch.status) ||
                !linkedMatch.court_released_at
              );
            });
            const assignedMatch = activeAssignment
              ? matchMap.get(activeAssignment.match_id)
              : undefined;
            const assignedCourtId =
              assignedMatch?.court_id ||
              assignedMatch?.schedule_item?.court_id ||
              activeAssignment?.court_id;
            const assignedCourt = assignedCourtId
              ? courts.find((c) => c.id === assignedCourtId)
              : undefined;
            const isPhysicallyOnCourt = Boolean(activeAssignment && assignedMatch);
            const effectiveStatus: UmpireStatus = isPhysicallyOnCourt ? 'Assigned' : u.status;
            const badgeStyle = getUmpireStatusBadgeClasses(effectiveStatus);
            const isEditing = editingUmpireId === u.id;
            const isConfirmingDelete = confirmDeleteId === u.id;

            if (isEditing) {
              return (
                <form
                  key={u.id}
                  onSubmit={handleSaveUmpireEdit}
                  className="py-3 flex flex-wrap items-center gap-2 bg-[#1B1C28]/70 px-3 rounded-[12px] my-1.5 border border-[#3B3C55]"
                >
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Umpire name"
                    className="h-8 w-44 rounded-[8px] bg-[#272838] border border-[#3B3C55] px-2.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="Contact number"
                    className="h-8 w-36 rounded-[8px] bg-[#272838] border border-[#3B3C55] px-2.5 text-xs text-white"
                  />
                  <select
                    aria-label={`Status for ${u.display_name}`}
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as UmpireStatus)}
                    className="h-8 rounded-[8px] bg-[#272838] border border-[#3B3C55] px-2.5 text-xs text-white font-semibold cursor-pointer"
                  >
                    {(['Available', 'Assigned', 'On Break', 'Off Duty'] as UmpireStatus[]).map(
                      (st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      )
                    )}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer text-[#E4FFE6] px-1">
                    <input
                      type="checkbox"
                      checked={editHead}
                      onChange={(e) => setEditHead(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#E4FF1A]"
                    />
                    Head Umpire
                  </label>
                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#E4FF1A] px-3 font-semibold text-[#272838] cursor-pointer disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {savingEdit ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingUmpireId(null)}
                      className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#3B3C55] px-2.5 text-[#A9ABC2] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div key={u.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-white">{u.display_name}</span>
                    {u.is_head_umpire && (
                      <span className="rounded bg-[#E4FF1A]/15 border border-[#E4FF1A]/40 px-1.5 py-0.5 text-[10px] font-semibold text-[#E4FF1A]">
                        Head Umpire
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeStyle.pill}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${badgeStyle.dot}`} />
                      {effectiveStatus}
                    </span>
                    {isPhysicallyOnCourt && assignedMatch ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        On {assignedCourt?.name ?? 'Court'} · #{assignedMatch.match_number}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-[#3B3C55] bg-[#1B1C28] px-2 py-0.5 text-[10px] font-medium text-[#A9ABC2]">
                        Off Court
                      </span>
                    )}
                    {u.contact_number && (
                      <span className="text-[11px] text-[#A9ABC2] font-mono-num">
                        {u.contact_number}
                      </span>
                    )}
                  </div>
                  <div className="font-mono-num text-[10.5px] text-[#B1E4E3]/80 truncate max-w-xl mt-0.5">
                    {personalUrl}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => copyUmpireLink(u.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 font-semibold text-white hover:border-[#E4FF1A] cursor-pointer"
                  >
                    {copiedId === u.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#E4FF1A]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Link
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQrCopied(false);
                      setQrUmpireId(u.id);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[#B1E4E3] px-3 font-semibold text-[#272838] cursor-pointer"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    QR
                  </button>

                  <button
                    type="button"
                    title="Edit umpire"
                    onClick={() => startEditUmpire(u)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[#3B3C55] text-[#A9ABC2] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>

                  {isConfirmingDelete ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingId === u.id}
                        onClick={() => handleDeleteUmpire(u.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-[9px] bg-rose-500 px-2.5 font-semibold text-white hover:bg-rose-600 cursor-pointer disabled:opacity-60"
                      >
                        {deletingId === u.id ? 'Removing…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="inline-flex h-8 items-center rounded-[9px] border border-[#3B3C55] px-2 text-[#A9ABC2] hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title="Remove umpire"
                      onClick={() => {
                        setEditingUmpireId(null);
                        setConfirmDeleteId(u.id);
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[#3B3C55] text-rose-300 hover:border-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Winners Podium & Activity Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSaveAwards}
          className="rounded-[20px] bg-[#E4FFE6] p-4 sm:p-5 border border-[#CBE9D3] space-y-3"
        >
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#127475]" />
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Medal Winners
            </h3>
          </div>
          <div className="space-y-2.5 text-xs">
            <select
              value={awardEventId || events[0]?.id || ''}
              onChange={(e) => setAwardEventId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white font-semibold"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.label}
                </option>
              ))}
            </select>
            <select
              value={goldEntryId}
              onChange={(e) => setGoldEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Gold Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
            <select
              value={silverEntryId}
              onChange={(e) => setSilverEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Silver Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
            <select
              value={bronzeEntryId}
              onChange={(e) => setBronzeEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Bronze Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Awards ({awards.length})
          </button>
        </form>

        <div className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-4">
          <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
            Audit <span className="font-serif-accent">activity</span> log
          </h3>
          <div className="max-h-72 overflow-y-auto divide-y divide-[#CBE9D3] text-xs">
            {activityLogs.length === 0 ? (
              <p className="text-[#565A70] py-4">No administrative actions logged yet.</p>
            ) : (
              activityLogs.map((log) => (
                <div key={log.id} className="py-2.5 flex justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[#272838]">{log.action}</div>
                    <div className="text-[#565A70]">{log.entity_type}</div>
                  </div>
                  <div className="font-mono-num text-[#565A70] shrink-0">
                    {new Date(log.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {qrUmpire && (() => {
        const qrUrl = getUmpirePersonalUrl(qrUmpire.id);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm"
            onClick={() => setQrUmpireId(null)}
          >
            <div
              className="rounded-[28px] bg-white p-7 text-center space-y-4 max-w-sm w-full border border-[#CBE9D3]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="label-caps text-[#127475]">Personal Umpire Access</div>
              <h4 className="font-display text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
                {qrUmpire.display_name}
              </h4>
              <div className="mx-auto inline-block p-4 rounded-[18px] border border-[#CBE9D3] bg-white">
                <QRCodeSVG
                  value={qrUrl}
                  size={200}
                  marginSize={4}
                  level="M"
                  bgColor="#FFFFFF"
                  fgColor="#272838"
                />
              </div>
              <div className="text-[11px] font-mono-num break-all text-[#565A70] flex items-center gap-1.5 justify-center">
                <Link2 className="h-3 w-3 shrink-0" />
                <span>{qrUrl}</span>
              </div>
              {isPrivateDevPreview && (
                <button
                  type="button"
                  onClick={() => setUsePublicShareUrl((v) => !v)}
                  className="w-full h-8 rounded-full border border-[#CBE9D3] bg-[#E4FFE6]/60 text-[11px] font-semibold text-[#127475] cursor-pointer"
                >
                  {usePublicShareUrl
                    ? 'Target: Preview URL (switch to Vercel)'
                    : 'Target: Vercel App URL'}
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(qrUrl);
                  if (ok) {
                    setQrCopied(true);
                    setTimeout(() => setQrCopied(false), 2000);
                  }
                }}
                className="w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#E4FF1A] text-xs font-semibold text-[#272838] cursor-pointer"
              >
                {qrCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {qrCopied ? 'Copied!' : 'Copy Unique Link'}
              </button>
              <button
                type="button"
                onClick={() => setQrUmpireId(null)}
                className="w-full h-10 rounded-full bg-[#272838] text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
