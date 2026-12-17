import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Edit3,
  Printer,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  buildAutoPoolsForEntries,
  buildDrawMatches,
  computeAutoPoolPlan,
  detectScheduleFlags,
  generateAutomatedSchedule,
  parseTimeOnDate,
  readAwardingTimeConfig,
  saveAwardingTimeConfig,
  scheduleBlocksToAwardingSlots,
} from '../../lib/tournamentEngine';
import { supabase } from '../../lib/supabase';
import type { HydratedMatch, ScheduleBlock, ScheduleItem } from '../../types/database';

export const DrawsAndScheduleTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    settings,
    events,
    entries,
    pools,
    poolEntries,
    matches,
    courts,
    activeScheduleVersion,
    scheduleItems,
    scheduleBlocks,
    refreshActiveTournament,
    logActivity,
  } = useTournament();

  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [doubleRoundRobin, setDoubleRoundRobin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragMatchId, setDragMatchId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null);
  const [editCourtId, setEditCourtId] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editOverrideReason, setEditOverrideReason] = useState('');
  const [editLocked, setEditLocked] = useState(false);

  const [awardModal, setAwardModal] = useState<{
    id?: string;
    label: string;
    date: string;
    time: string;
    durationMin: number;
    courtId: string;
    eventId: string;
  } | null>(null);

  const effectiveEventId =
    selectedEventId || (events.length > 1 ? 'all' : events[0]?.id ?? '');
  const isAllEvents = effectiveEventId === 'all';
  const activeEvent = isAllEvents
    ? null
    : (events.find((e) => e.id === effectiveEventId) ?? events[0] ?? null);

  const displayedEvents = useMemo(
    () => (isAllEvents ? events : activeEvent ? [activeEvent] : []),
    [isAllEvents, events, activeEvent]
  );

  const eventEntries = useMemo(
    () =>
      activeEvent
        ? entries.filter((e) => e.event_id === activeEvent.id && e.status === 'Approved')
        : [],
    [entries, activeEvent]
  );

  const activeCourts = useMemo(
    () => courts.filter((c) => c.is_active).sort((a, b) => a.display_order - b.display_order),
    [courts]
  );

  // Build 30-minute time slots for the visual calendar grid
  const timeSlots = useMemo(() => {
    const startHour = parseInt((settings?.day_start_time ?? '08:00').slice(0, 2), 10);
    const endHour = parseInt((settings?.day_end_time ?? '19:00').slice(0, 2), 10);
    const baseDate = activeTournament?.start_date || new Date().toISOString().slice(0, 10);
    const slots: Date[] = [];
    for (let h = startHour; h <= endHour; h++) {
      for (const m of [0, 30]) {
        if (h === endHour && m > 0) continue;
        const d = new Date(`${baseDate}T00:00:00`);
        d.setHours(h, m, 0, 0);
        slots.push(d);
      }
    }
    return slots;
  }, [settings, activeTournament]);

  if (!activeTournament) return null;

  const deleteMatchDependents = async (matchIdsToClear: string[]) => {
    const chunkSize = 80;
    for (let i = 0; i < matchIdsToClear.length; i += chunkSize) {
      const slice = matchIdsToClear.slice(i, i + chunkSize);
      await supabase.from('schedule_items').delete().in('match_id', slice);
      await supabase.from('match_participants').delete().in('match_id', slice);
      await supabase.from('match_participants').delete().in('source_match_id', slice);
      await supabase.from('match_games').delete().in('match_id', slice);
      await supabase.from('score_events').delete().in('match_id', slice);
      await supabase.from('match_umpires').delete().in('match_id', slice);
      await supabase.from('player_calls').delete().in('match_id', slice);
      await supabase.from('score_verifications').delete().in('match_id', slice);
      await supabase.from('match_challenges').delete().in('match_id', slice);
    }
  };

  const clearDrawsForEventIds = async (
    targetIds: string[]
  ): Promise<{ ok: true; clearedPools: number; clearedMatches: number } | { ok: false; error: string }> => {
    const [{ data: dbMatches }, { data: dbPools }] = await Promise.all([
      supabase.from('matches').select('id').in('event_id', targetIds),
      supabase.from('pools').select('id').in('event_id', targetIds),
    ]);
    const oldMatchIds = ((dbMatches as Array<{ id: string }>) ?? []).map((m) => m.id);
    const oldPoolIds = ((dbPools as Array<{ id: string }>) ?? []).map((p) => p.id);

    if (oldMatchIds.length > 0) {
      await deleteMatchDependents(oldMatchIds);
    }

    const { error: delMatchesErr } = await supabase
      .from('matches')
      .delete()
      .in('event_id', targetIds);
    if (delMatchesErr) {
      return { ok: false, error: `Unable to clear previous matches: ${delMatchesErr.message}` };
    }

    for (let i = 0; i < oldPoolIds.length; i += 80) {
      const slice = oldPoolIds.slice(i, i + 80);
      await supabase.from('pool_entries').delete().in('pool_id', slice);
    }

    const { error: delPoolsErr } = await supabase
      .from('pools')
      .delete()
      .in('event_id', targetIds);
    if (delPoolsErr) {
      return { ok: false, error: `Unable to clear previous pools: ${delPoolsErr.message}` };
    }

    return { ok: true, clearedPools: oldPoolIds.length, clearedMatches: oldMatchIds.length };
  };

  const clearAllTournamentDraws = async (): Promise<
    { ok: true; clearedPools: number; clearedMatches: number } | { ok: false; error: string }
  > => {
    const [{ data: dbMatches }, { data: dbPools }] = await Promise.all([
      supabase.from('matches').select('id').eq('tournament_id', activeTournament.id),
      supabase.from('pools').select('id').eq('tournament_id', activeTournament.id),
    ]);
    const oldMatchIds = ((dbMatches as Array<{ id: string }>) ?? []).map((m) => m.id);
    const oldPoolIds = ((dbPools as Array<{ id: string }>) ?? []).map((p) => p.id);

    if (oldMatchIds.length > 0) {
      await deleteMatchDependents(oldMatchIds);
    }

    const { error: delMatchesErr } = await supabase
      .from('matches')
      .delete()
      .eq('tournament_id', activeTournament.id);
    if (delMatchesErr) {
      return { ok: false, error: `Unable to clear tournament matches: ${delMatchesErr.message}` };
    }

    for (let i = 0; i < oldPoolIds.length; i += 80) {
      const slice = oldPoolIds.slice(i, i + 80);
      await supabase.from('pool_entries').delete().in('pool_id', slice);
    }

    const { error: delPoolsErr } = await supabase
      .from('pools')
      .delete()
      .eq('tournament_id', activeTournament.id);
    if (delPoolsErr) {
      return { ok: false, error: `Unable to clear tournament pools: ${delPoolsErr.message}` };
    }

    return { ok: true, clearedPools: oldPoolIds.length, clearedMatches: oldMatchIds.length };
  };

  const generateDrawsForTargetEvents = async (
    targetEvents: typeof events,
    switchToAllView = false
  ) => {
    if (targetEvents.length === 0) return;

    const readyEvents = targetEvents.filter(
      (ev) => entries.filter((e) => e.event_id === ev.id && e.status === 'Approved').length >= 2
    );
    const skippedCount = targetEvents.length - readyEvents.length;

    if (readyEvents.length === 0) {
      setNotice(
        'Need at least 2 approved entries in an event to generate pools and brackets.'
      );
      return;
    }

    setBusy(true);
    setNotice(null);

    try {
      const targetIds = readyEvents.map((e) => e.id);
      const cleared = await clearDrawsForEventIds(targetIds);
      if (!cleared.ok) {
        setNotice(cleared.error);
        setBusy(false);
        return;
      }

      let nextMatchNum =
        matches
          .filter((m) => !targetIds.includes(m.event_id))
          .reduce((max, m) => Math.max(max, m.match_number), 0) + 1;

      let totalPoolsCreated = 0;
      let totalMatchesCreated = 0;

      for (const ev of readyEvents) {
        const evEntries = entries.filter(
          (e) => e.event_id === ev.id && e.status === 'Approved'
        );
        const autoPlan = computeAutoPoolPlan(evEntries.length);
        const poolPlan = buildAutoPoolsForEntries(evEntries);
        const createdPools: string[] = [];

        for (const p of poolPlan) {
          const { data: poolRow, error: poolErr } = await supabase
            .from('pools')
            .insert({
              tournament_id: activeTournament.id,
              event_id: ev.id,
              name: p.poolName,
              display_order: p.displayOrder,
            })
            .select('id')
            .single();

          if (poolErr || !poolRow?.id) {
            await clearDrawsForEventIds(targetIds);
            setNotice(`Failed to create ${p.poolName} for ${ev.label}: ${poolErr?.message ?? 'Unknown error'}`);
            setBusy(false);
            return;
          }

          createdPools.push(poolRow.id);
          totalPoolsCreated++;

          const peRows = p.entries.map((ent, idx) => ({
            tournament_id: activeTournament.id,
            pool_id: poolRow.id,
            entry_id: ent.id,
            position: idx + 1,
          }));
          if (peRows.length > 0) {
            const { error: peErr } = await supabase.from('pool_entries').insert(peRows);
            if (peErr) {
              await clearDrawsForEventIds(targetIds);
              setNotice(`Failed to assign entries to ${p.poolName}: ${peErr.message}`);
              setBusy(false);
              return;
            }
          }
        }

        const specs = buildDrawMatches(
          poolPlan,
          autoPlan.qualifiersPerPool,
          ev.has_bronze_match,
          nextMatchNum,
          doubleRoundRobin ? 2 : 1
        );
        nextMatchNum += specs.length;

        const tempToRealMatchId = new Map<string, string>();
        for (const spec of specs) {
          const { data: matchRow, error: matchErr } = await supabase
            .from('matches')
            .insert({
              tournament_id: activeTournament.id,
              event_id: ev.id,
              pool_id: spec.poolIndex !== null ? createdPools[spec.poolIndex] ?? null : null,
              stage: spec.stage,
              round_number: spec.roundNumber,
              match_number: spec.matchNumber,
              match_format_id: ev.match_format_id ?? null,
              status: 'Upcoming',
              version: 1,
            })
            .select('id')
            .single();

          if (matchErr || !matchRow?.id) {
            await clearDrawsForEventIds(targetIds);
            setNotice(`Failed to create match #${spec.matchNumber}: ${matchErr?.message ?? 'Unknown error'}`);
            setBusy(false);
            return;
          }

          tempToRealMatchId.set(spec.tempId, matchRow.id);
          totalMatchesCreated++;

          const sides: Array<{ side: 'A' | 'B'; s: typeof spec.sideA }> = [
            { side: 'A', s: spec.sideA },
            { side: 'B', s: spec.sideB },
          ];

          const partRows = sides.map((item) => ({
            tournament_id: activeTournament.id,
            match_id: matchRow.id,
            side: item.side,
            entry_id: item.s.entryId ?? null,
            source_type: item.s.sourceType,
            source_pool_id:
              item.s.sourcePoolIndex !== undefined
                ? createdPools[item.s.sourcePoolIndex] ?? null
                : null,
            source_rank: item.s.sourceRank ?? null,
            source_match_id: item.s.sourceMatchTempId
              ? tempToRealMatchId.get(item.s.sourceMatchTempId) ?? null
              : null,
          }));

          const { error: mpErr } = await supabase.from('match_participants').insert(partRows);
          if (mpErr) {
            await clearDrawsForEventIds(targetIds);
            setNotice(`Failed to link participants for match #${spec.matchNumber}: ${mpErr.message}`);
            setBusy(false);
            return;
          }
        }

        await supabase.from('events').update({ status: 'Draw Ready' }).eq('id', ev.id);
      }

      if (switchToAllView) {
        setSelectedEventId('all');
      }

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: readyEvents.length > 1 ? 'GENERATE_ALL_DRAWS' : 'GENERATE_DRAW',
        entityType: 'events',
        entityId: readyEvents.length === 1 ? readyEvents[0].id : activeTournament.id,
        newData: {
          events: readyEvents.map((e) => e.label),
          pools: totalPoolsCreated,
          matches: totalMatchesCreated,
          round_robin_mode: doubleRoundRobin ? 'Double Round Robin (2x)' : 'Single Round Robin (1x)',
        },
      });

      const rrLabel = doubleRoundRobin
        ? 'Double RR — 2× per opponent'
        : 'Single RR — 1× per opponent';
      const skipText =
        skippedCount > 0 ? ` Skipped ${skippedCount} event(s) with fewer than 2 entries.` : '';
      setNotice(
        readyEvents.length === 1
          ? `Generated ${computeAutoPoolPlan(
              entries.filter((e) => e.event_id === readyEvents[0].id && e.status === 'Approved')
                .length
            ).description} — ${totalMatchesCreated} matches (${rrLabel}) for ${readyEvents[0].label}.`
          : `Generated ${totalPoolsCreated} pool(s) and ${totalMatchesCreated} matches across ${readyEvents.length} category/division event(s) (${rrLabel}).${skipText}`
      );
      await refreshActiveTournament();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to generate pools and brackets.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateDraws = async () => {
    if (isAllEvents) {
      await generateDrawsForTargetEvents(events, true);
    } else if (activeEvent) {
      await generateDrawsForTargetEvents([activeEvent], false);
    }
  };

  const handleGenerateAllEvents = async () => {
    await generateDrawsForTargetEvents(events, true);
  };

  const handleMoveEntryPool = async (poolEntryId: string, newPoolId: string) => {
    await supabase.from('pool_entries').update({ pool_id: newPoolId }).eq('id', poolEntryId);
    await refreshActiveTournament();
  };

  const handleVerifyEventDraw = async (eventId: string, label: string) => {
    await supabase
      .from('pools')
      .update({ verified_by: profile?.id ?? null, verified_at: new Date().toISOString() })
      .eq('event_id', eventId);
    await supabase.from('events').update({ status: 'Verified' }).eq('id', eventId);
    setNotice(`Lineup verified for ${label}.`);
    await refreshActiveTournament();
  };

  const handleVerifyAllDraws = async () => {
    const readyIds = events
      .filter((ev) => pools.some((p) => p.event_id === ev.id))
      .map((ev) => ev.id);
    if (readyIds.length === 0) return;
    await supabase
      .from('pools')
      .update({ verified_by: profile?.id ?? null, verified_at: new Date().toISOString() })
      .in('event_id', readyIds);
    await supabase.from('events').update({ status: 'Verified' }).in('id', readyIds);
    setNotice(`Verified lineups for ${readyIds.length} event(s).`);
    await refreshActiveTournament();
  };

  const handleClearLineups = async (targetEvents: typeof events, includeOrphans = false) => {
    const eventsWithDraws = targetEvents.filter(
      (ev) =>
        pools.some((p) => p.event_id === ev.id) || matches.some((m) => m.event_id === ev.id)
    );
    const shouldClearAllTournament = includeOrphans;

    if (!shouldClearAllTournament && eventsWithDraws.length === 0) {
      setNotice('There are no pools or brackets to clear for the selected scope.');
      return;
    }
    if (shouldClearAllTournament && pools.length === 0 && matches.length === 0) {
      setNotice('There are no pools or matches to clear in this tournament.');
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const targetIds = (shouldClearAllTournament ? events : eventsWithDraws).map((ev) => ev.id);
      const cleared = shouldClearAllTournament
        ? await clearAllTournamentDraws()
        : await clearDrawsForEventIds(targetIds);

      if (!cleared.ok) {
        setNotice(cleared.error);
        setBusy(false);
        return;
      }

      if (targetIds.length > 0) {
        await supabase.from('events').update({ status: 'Setup' }).in('id', targetIds);
      }

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: shouldClearAllTournament || eventsWithDraws.length > 1 ? 'CLEAR_ALL_DRAWS' : 'CLEAR_DRAW',
        entityType: 'events',
        entityId:
          !shouldClearAllTournament && eventsWithDraws.length === 1
            ? eventsWithDraws[0].id
            : activeTournament.id,
        newData: {
          events: (shouldClearAllTournament ? events : eventsWithDraws).map((e) => e.label),
          cleared_pools: cleared.clearedPools,
          cleared_matches: cleared.clearedMatches,
        },
      });

      setNotice(
        !shouldClearAllTournament && eventsWithDraws.length === 1
          ? `Cleared lineup (${cleared.clearedPools} pool(s), ${cleared.clearedMatches} matches) for ${eventsWithDraws[0].label}.`
          : `Cleared ${cleared.clearedPools} pool(s) and ${cleared.clearedMatches} match(es) across the tournament.`
      );
      await refreshActiveTournament();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to clear lineup.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoSchedule = async () => {
    if (!settings) {
      setNotice('Save tournament operating hours in Setup before generating a schedule.');
      return;
    }
    if (activeCourts.length === 0 || matches.length === 0) {
      setNotice('Ensure at least one active court and generated matches exist.');
      return;
    }
    setBusy(true);

    const awardCfg = readAwardingTimeConfig(
      activeTournament.id,
      activeTournament.end_date || activeTournament.start_date,
      activeScheduleVersion?.generation_settings,
      settings.awarding_minutes
    );

    const nextVerNum = (activeScheduleVersion?.version_number ?? 0) + 1;
    const { data: svRow, error: svErr } = await supabase
      .from('schedule_versions')
      .insert({
        tournament_id: activeTournament.id,
        version_number: nextVerNum,
        status: 'Draft',
        generation_settings: {
          max_wait_minutes: settings.max_wait_minutes,
          min_rest_minutes: settings.min_rest_minutes,
          court_transfer_minutes: settings.court_transfer_minutes,
          awarding_use_specific_time: awardCfg.useSpecificTime,
          awarding_date: awardCfg.awardingDate,
          awarding_time: awardCfg.awardingTime,
          awarding_slots: awardCfg.slots,
        },
      })
      .select('*')
      .single();

    if (svErr || !svRow) {
      setNotice(`Unable to create schedule version: ${svErr?.message ?? 'Unknown error'}`);
      setBusy(false);
      return;
    }

    const { items, blocks, flaggedCount } = generateAutomatedSchedule({
      tournament: activeTournament,
      settings,
      courts: activeCourts,
      events,
      matches,
      scheduleVersionId: svRow.id,
      awardingSpecificTime: awardCfg.useSpecificTime ? awardCfg.awardingTime : null,
      awardingDate: awardCfg.awardingDate,
      awardingSlots: awardCfg.useSpecificTime ? awardCfg.slots : null,
    });

    if (items.length > 0) {
      const { error: siErr } = await supabase
        .from('schedule_items')
        .insert(items.map((it) => ({ ...it, tournament_id: activeTournament.id })));
      if (siErr) {
        setNotice(`Failed to save schedule items: ${siErr.message}`);
        setBusy(false);
        return;
      }
      for (const it of items) {
        await supabase.from('matches').update({ court_id: it.court_id }).eq('id', it.match_id);
      }
    }
    if (blocks.length > 0) {
      const { error: sbErr } = await supabase
        .from('schedule_blocks')
        .insert(blocks.map((b) => ({ ...b, tournament_id: activeTournament.id })));
      if (sbErr) {
        setNotice(`Failed to save schedule blocks: ${sbErr.message}`);
        setBusy(false);
        return;
      }
    }

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'AUTO_SCHEDULE_GENERATED',
      entityType: 'schedule_versions',
      entityId: svRow.id,
      newData: { version: nextVerNum, items: items.length, flagged: flaggedCount },
    });

    setNotice(
      `Generated Schedule v${nextVerNum} (${items.length} matches). ${flaggedCount} match(es) flagged for wait/hour review.`
    );
    setBusy(false);
    await refreshActiveTournament();
  };

  const handlePublishSchedule = async () => {
    if (!activeScheduleVersion) return;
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

    setNotice(`Schedule v${activeScheduleVersion.version_number} verified and published!`);
    await refreshActiveTournament();
  };

  const handleDropMatchOnSlot = async (courtId: string, slotStart: Date) => {
    if (!dragMatchId || !settings) return;
    const item = scheduleItems.find((i) => i.match_id === dragMatchId);
    if (!item) return;

    const durMs =
      new Date(item.planned_end_at).getTime() - new Date(item.planned_start_at).getTime();
    const newStart = slotStart.toISOString();
    const newEnd = new Date(slotStart.getTime() + durMs).toISOString();

    const candidate: ScheduleItem = {
      ...item,
      court_id: courtId,
      planned_start_at: newStart,
      planned_end_at: newEnd,
      estimated_start_at: newStart,
      estimated_end_at: newEnd,
    };

    const flags = detectScheduleFlags(
      candidate,
      scheduleItems,
      matches,
      activeTournament,
      settings
    );

    await supabase
      .from('schedule_items')
      .update({
        court_id: courtId,
        planned_start_at: newStart,
        planned_end_at: newEnd,
        estimated_start_at: newStart,
        estimated_end_at: newEnd,
        rule_flags: flags,
      })
      .eq('id', item.id);

    await supabase.from('matches').update({ court_id: courtId }).eq('id', item.match_id);
    setDragMatchId(null);
    if (flags.length > 0) {
      setNotice(`Moved match with rule warnings: ${flags.join(', ')}`);
    }
    await refreshActiveTournament();
  };

  const openScheduleEdit = (item: ScheduleItem) => {
    setEditingItem(item);
    setEditCourtId(item.court_id);
    setEditStartTime(new Date(item.planned_start_at).toTimeString().slice(0, 5));
    setEditOverrideReason(item.override_reason ?? '');
    setEditLocked(item.is_locked);
  };

  const saveScheduleEdit = async () => {
    if (!editingItem || !settings) return;
    const baseDate = activeTournament.start_date || new Date().toISOString().slice(0, 10);
    const [hh, mm] = editStartTime.split(':').map((n) => parseInt(n, 10));
    const startD = new Date(`${baseDate}T00:00:00`);
    startD.setHours(hh || 8, mm || 0, 0, 0);
    const durMs =
      new Date(editingItem.planned_end_at).getTime() -
      new Date(editingItem.planned_start_at).getTime();
    const endD = new Date(startD.getTime() + durMs);

    const candidate: ScheduleItem = {
      ...editingItem,
      court_id: editCourtId,
      planned_start_at: startD.toISOString(),
      planned_end_at: endD.toISOString(),
    };
    const flags = detectScheduleFlags(
      candidate,
      scheduleItems,
      matches,
      activeTournament,
      settings
    );

    await supabase
      .from('schedule_items')
      .update({
        court_id: editCourtId,
        planned_start_at: startD.toISOString(),
        planned_end_at: endD.toISOString(),
        estimated_start_at: startD.toISOString(),
        estimated_end_at: endD.toISOString(),
        is_locked: editLocked,
        rule_flags: flags,
        override_reason: editOverrideReason.trim() || null,
        overridden_by: editOverrideReason.trim() ? profile?.id ?? null : null,
      })
      .eq('id', editingItem.id);

    await supabase.from('matches').update({ court_id: editCourtId }).eq('id', editingItem.match_id);
    setEditingItem(null);
    await refreshActiveTournament();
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
      courtId: activeCourts[0]?.id ?? courts[0]?.id ?? '',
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
      courtId: block.court_id ?? activeCourts[0]?.id ?? '',
      eventId: block.event_id ?? '',
    });
  };

  const syncAwardSlotsFromVersion = async (versionId: string) => {
    const { data: latestBlocks } = await supabase
      .from('schedule_blocks')
      .select('*')
      .eq('schedule_version_id', versionId)
      .eq('block_type', 'Awarding');
    const typedBlocks = (latestBlocks as ScheduleBlock[]) ?? [];
    const fallbackDate = activeTournament.end_date || activeTournament.start_date;
    const slots = scheduleBlocksToAwardingSlots(
      typedBlocks,
      fallbackDate,
      settings?.awarding_minutes ?? 15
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
      const { data: svRow } = await supabase
        .from('schedule_versions')
        .insert({
          tournament_id: activeTournament.id,
          version_number: 1,
          status: 'Draft',
          generation_settings: {
            awarding_use_specific_time: true,
            awarding_date: awardModal.date,
            awarding_time: awardModal.time,
          },
        })
        .select('id')
        .single();
      versionId = svRow?.id;
    }
    if (!versionId) return;

    const startsAt = parseTimeOnDate(awardModal.date, awardModal.time);
    const endsAt = new Date(startsAt.getTime() + (awardModal.durationMin || 15) * 60_000);

    if (awardModal.id) {
      await supabase
        .from('schedule_blocks')
        .update({
          label: awardModal.label.trim() || 'Awarding Ceremony',
          court_id: awardModal.courtId || null,
          event_id: awardModal.eventId || null,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
        })
        .eq('id', awardModal.id);
    } else {
      await supabase.from('schedule_blocks').insert({
        tournament_id: activeTournament.id,
        schedule_version_id: versionId,
        block_type: 'Awarding',
        label: awardModal.label.trim() || 'Awarding Ceremony',
        court_id: awardModal.courtId || null,
        event_id: awardModal.eventId || null,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
      });
    }

    await syncAwardSlotsFromVersion(versionId);
    setNotice(`Awarding saved for ${awardModal.date} at ${awardModal.time}.`);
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

  const matchMap = new Map<string, HydratedMatch>(matches.map((m) => [m.id, m]));

  return (
    <div className="space-y-6">
      {notice && (
        <div className="no-print rounded-[18px] bg-[#127475] px-5 py-3.5 text-sm font-semibold text-white flex justify-between items-center">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Section 1: Lineup & Pool Generation */}
      <section className="no-print rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="label-caps text-[#127475]">Bracket Engine</div>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] mt-1">
              Lineups, <span className="font-serif-accent">pools</span> &amp; playoff brackets
            </h2>
            <p className="text-xs text-[#565A70] mt-1">
              {isAllEvents
                ? `Showing all ${events.length} category/division events. Pools and qualifiers balance automatically per event.`
                : activeEvent && eventEntries.length >= 2
                  ? `Auto-plan for ${eventEntries.length} entries: ${
                      computeAutoPoolPlan(eventEntries.length).description
                    }.`
                  : 'Pools and qualifiers automatically balance fairly based on approved entries.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={isAllEvents ? 'all' : activeEvent?.id ?? ''}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs font-semibold bg-white"
            >
              {events.length > 1 && (
                <option value="all">
                  All Categories &amp; Divisions ({events.length} events)
                </option>
              )}
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.label} ({entries.filter((x) => x.event_id === ev.id).length} entries)
                </option>
              ))}
            </select>
            <div className="inline-flex h-10 items-center rounded-full bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
              <button
                type="button"
                onClick={() => setDoubleRoundRobin(false)}
                className={`h-8 rounded-full px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                  !doubleRoundRobin ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#272838]'
                }`}
              >
                Single RR (1×)
              </button>
              <button
                type="button"
                onClick={() => setDoubleRoundRobin(true)}
                className={`h-8 rounded-full px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                  doubleRoundRobin ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#272838]'
                }`}
              >
                Double RR (2×)
              </button>
            </div>
            <button
              type="button"
              disabled={busy || (!activeEvent && !isAllEvents)}
              onClick={handleGenerateDraws}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
            >
              <Shuffle className="h-4 w-4" />
              {isAllEvents ? 'Generate Pools & Brackets' : 'Generate Pools & Bracket'}
            </button>
            {events.length > 1 && !isAllEvents && (
              <button
                type="button"
                disabled={busy}
                onClick={handleGenerateAllEvents}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#272838] bg-white px-5 text-xs font-semibold text-[#272838] hover:bg-[#E4FFE6] cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4 text-[#127475]" />
                Generate All Categories &amp; Divisions
              </button>
            )}
            {displayedEvents.some(
              (ev) =>
                pools.some((p) => p.event_id === ev.id) ||
                matches.some((m) => m.event_id === ev.id)
            ) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    isAllEvents || !activeEvent
                      ? handleVerifyAllDraws()
                      : handleVerifyEventDraw(activeEvent.id, activeEvent.label)
                  }
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#272838] px-5 text-xs font-semibold text-[#E4FFE6] cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4 text-[#E4FF1A]" />
                  {isAllEvents ? 'Verify All Lineups' : 'Verify Lineup'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleClearLineups(displayedEvents, isAllEvents)}
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-[#FCA5A5] bg-white px-5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  {isAllEvents ? 'Clear All Lineups' : 'Clear Lineup'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Rendered Pools & Playoff Brackets per displayed event */}
        {(() => {
          const entryMap = new Map(entries.map((e) => [e.id, e]));
          const poolLookup = new Map(pools.map((p) => [p.id, p]));
          const formatSideLabel = (part?: HydratedMatch['participantA']) => {
            if (!part) return 'TBD';
            if (part.entry?.label) return part.entry.label;
            if (part.source_type === 'Pool Rank') {
              const pName = part.source_pool_id
                ? poolLookup.get(part.source_pool_id)?.name ?? 'Pool'
                : 'Pool';
              return `${pName} #${part.source_rank ?? '?'}`;
            }
            if (part.source_type === 'Winner of Match' && part.source_match_id) {
              const sm = matchMap.get(part.source_match_id);
              return sm ? `Winner #${sm.match_number}` : 'Match Winner';
            }
            if (part.source_type === 'Loser of Match' && part.source_match_id) {
              const sm = matchMap.get(part.source_match_id);
              return sm ? `Loser #${sm.match_number}` : 'Match Loser';
            }
            return 'TBD';
          };

          const eventsWithDraws = displayedEvents.filter(
            (ev) =>
              pools.some((p) => p.event_id === ev.id) ||
              matches.some((m) => m.event_id === ev.id)
          );

          if (eventsWithDraws.length === 0) {
            const otherEventsWithDraws = events.filter(
              (ev) =>
                !displayedEvents.some((d) => d.id === ev.id) &&
                (pools.some((p) => p.event_id === ev.id) ||
                  matches.some((m) => m.event_id === ev.id))
            );
            const hasAnyTournamentDraws = pools.length > 0 || matches.length > 0;

            return (
              <div className="rounded-[24px] bg-[#E4FFE6]/55 p-8 text-center text-xs text-[#565A70] border border-[#CBE9D3] space-y-3">
                {hasAnyTournamentDraws ? (
                  <>
                    <p>
                      No pools or brackets for the selected scope yet,{' '}
                      <strong className="text-[#272838]">
                        but {matches.length} match(es) and {pools.length} pool(s) currently exist in
                        this tournament
                      </strong>{' '}
                      {otherEventsWithDraws.length > 0
                        ? `across ${otherEventsWithDraws.length} other category/division event(s).`
                        : '(unlinked or leftover matches from earlier draws).'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                      {!isAllEvents && otherEventsWithDraws.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedEventId('all')}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
                        >
                          Show All Categories &amp; Divisions
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleClearLineups(events, true)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#FCA5A5] bg-white px-4 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Clear All Tournament Matches &amp; Lineups
                      </button>
                    </div>
                  </>
                ) : (
                  <p>
                    No pools or brackets generated yet for the selected scope. Ensure your events
                    have at least 2 approved entries, then click{' '}
                    <strong>Generate Pools &amp; Bracket</strong> or{' '}
                    <strong>Generate All Categories &amp; Divisions</strong>.
                  </p>
                )}
              </div>
            );
          }

          return (
            <div className="space-y-6">
              {eventsWithDraws.map((ev) => {
                const evPools = pools.filter((p) => p.event_id === ev.id);
                const evMatches = matches
                  .filter((m) => m.event_id === ev.id)
                  .sort((a, b) => a.match_number - b.match_number);
                const rrMatches = evMatches.filter((m) => m.stage === 'Round Robin');
                const playoffMatches = evMatches.filter((m) => m.stage !== 'Round Robin');

                return (
                  <div
                    key={ev.id}
                    className="rounded-[24px] border border-[#CBE9D3] p-5 bg-[#FFFFFF] space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#CBE9D3] pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="inline-block h-3 w-3 rounded-full shrink-0"
                          style={{ backgroundColor: ev.calendar_color }}
                        />
                        <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
                          {ev.label}
                        </h3>
                        <span className="rounded-full bg-[#E4FFE6] px-3 py-0.5 text-[11px] font-semibold text-[#127475] border border-[#CBE9D3]">
                          {evPools.length} pool(s) · {evMatches.length} matches
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleVerifyEventDraw(ev.id, ev.label)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-[11px] font-semibold text-[#E4FF1A] cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {ev.status === 'Verified' ? 'Verified' : 'Verify Lineup'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleClearLineups([ev])}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#FCA5A5] bg-white px-3.5 text-[11px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Clear
                        </button>
                      </div>
                    </div>

                    {/* Pools */}
                    {evPools.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {evPools.map((pool) => {
                          const items = poolEntries.filter((pe) => pe.pool_id === pool.id);
                          return (
                            <div
                              key={pool.id}
                              className="rounded-[20px] border border-[#CBE9D3] p-4 bg-[#E4FFE6] space-y-2.5"
                            >
                              <div className="flex items-center justify-between">
                                <h4 className="font-display text-base font-semibold tracking-[-0.02em]">
                                  {pool.name}
                                </h4>
                                <span className="rounded-full bg-white px-3 py-0.5 text-[11px] font-semibold text-[#127475] border border-[#CBE9D3]">
                                  {pool.verified_at ? 'Verified' : 'Draft'}
                                </span>
                              </div>
                              <div className="divide-y divide-[#CBE9D3] text-xs">
                                {items.map((pe) => {
                                  const ent = entryMap.get(pe.entry_id);
                                  return (
                                    <div
                                      key={pe.id}
                                      className="py-2 flex items-center justify-between gap-2"
                                    >
                                      <span className="font-semibold">
                                        {ent?.label ?? pe.entry_id}
                                      </span>
                                      {evPools.length > 1 && (
                                        <select
                                          value={pool.id}
                                          onChange={(e) =>
                                            handleMoveEntryPool(pe.id, e.target.value)
                                          }
                                          className="h-7 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px]"
                                        >
                                          {evPools.map((targetPool) => (
                                            <option key={targetPool.id} value={targetPool.id}>
                                              {targetPool.name}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Round Robin & Playoff Bracket */}
                    {evMatches.length > 0 && (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
                        <div className="lg:col-span-2 rounded-[20px] border border-[#CBE9D3] p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="label-caps text-[#127475]">
                              Pool Round Robin Matchups ({rrMatches.length})
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            {rrMatches.map((m) => (
                              <div
                                key={m.id}
                                className="rounded-[14px] border border-[#CBE9D3] bg-[#FFFFFF] px-3.5 py-2.5 space-y-1"
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#565A70]">
                                  <span>
                                    #{m.match_number} · {m.pool?.name ?? 'Pool'}
                                  </span>
                                  <span>Round {m.round_number}</span>
                                </div>
                                <div className="font-semibold text-[#272838] truncate">
                                  {formatSideLabel(m.participantA)} vs{' '}
                                  {formatSideLabel(m.participantB)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-[20px] bg-[#272838] text-white p-4 space-y-3">
                          <span className="label-caps text-[#E4FF1A]">
                            Playoff Bracket ({playoffMatches.length})
                          </span>
                          <div className="space-y-2.5 text-xs">
                            {playoffMatches.map((m) => (
                              <div
                                key={m.id}
                                className="rounded-[14px] bg-[#1B1C28] border border-[#3B3C55] px-3.5 py-2.5 space-y-1"
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#B1E4E3]">
                                  <span>#{m.match_number}</span>
                                  <span className="text-[#E4FF1A] font-semibold">{m.stage}</span>
                                </div>
                                <div className="font-semibold text-white">
                                  {formatSideLabel(m.participantA)} vs{' '}
                                  {formatSideLabel(m.participantB)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </section>

      {/* Section 2: Calendar Schedule Editor */}
      <section className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-6">
        <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="label-caps text-[#127475]">Timeline</div>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] mt-1">
              Interactive <span className="font-serif-accent">court</span> calendar{' '}
              {activeScheduleVersion
                ? `· v${activeScheduleVersion.version_number} (${activeScheduleVersion.status})`
                : ''}
            </h2>
            <p className="text-xs text-[#565A70] mt-1">
              Drag and drop matches between courts and 30-minute slots. Click any match card to
              edit details or log a rule override.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAutoSchedule}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              Auto-Generate Schedule
            </button>
            {activeScheduleVersion && activeScheduleVersion.status !== 'Published' && (
              <button
                type="button"
                onClick={handlePublishSchedule}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#127475] px-5 text-xs font-semibold text-white cursor-pointer"
              >
                <CalendarPlus className="h-4 w-4" />
                Verify &amp; Publish
              </button>
            )}
            <button
              type="button"
              onClick={openNewAwardModal}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#272838] px-5 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
            >
              <Clock className="h-4 w-4" />
              + Add Awarding Time
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-[#CBE9D3] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              Print Schedule
            </button>
          </div>
        </div>

        {/* Awarding & Schedule Blocks Summary (editable anytime) */}
        {scheduleBlocks.length > 0 && (
          <div className="space-y-2">
            <div className="label-caps text-[#565A70]">
              Awarding Ceremonies ({scheduleBlocks.filter((b) => b.block_type === 'Awarding').length}) · Click any block to edit or remove
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              {scheduleBlocks
                .slice()
                .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
                .map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openEditAwardModal(b)}
                    title="Click to edit or remove ceremony time"
                    className="inline-flex items-center gap-2 rounded-full bg-[#E4FFE6] px-4 py-1.5 border border-[#CBE9D3] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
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
                    <Edit3 className="h-3 w-3 text-[#565A70]" />
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Court × Time Calendar Grid */}
        {activeCourts.length === 0 || scheduleItems.length === 0 ? (
          <div className="rounded-[24px] bg-[#E4FFE6] p-10 text-center text-sm text-[#565A70] border border-[#CBE9D3]">
            Generate draws first, then click <strong>Auto-Generate Schedule</strong> to populate
            the court timeline.
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#CBE9D3] rounded-[18px]">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#272838] text-[#E4FFE6]">
                  <th className="w-24 p-3.5 text-left font-mono-num">Time</th>
                  {activeCourts.map((c) => (
                    <th key={c.id} className="p-3.5 text-left font-semibold border-l border-[#3B3C55]">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timeSlots.map((slot) => {
                  const slotTs = slot.getTime();
                  const slotEndTs = slotTs + 30 * 60_000;
                  const slotLabel = slot.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <tr key={slotTs} className="border-t border-[#CBE9D3]">
                      <td className="p-3 font-mono-num font-semibold text-[#565A70] align-top bg-[#E4FFE6]/50">
                        {slotLabel}
                      </td>
                      {activeCourts.map((court) => {
                        const cellItems = scheduleItems.filter((it) => {
                          if (it.court_id !== court.id) return false;
                          const st = new Date(it.planned_start_at).getTime();
                          return st >= slotTs && st < slotEndTs;
                        });

                        return (
                          <td
                            key={court.id}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => handleDropMatchOnSlot(court.id, slot)}
                            className="p-2 border-l border-[#CBE9D3] align-top min-h-[56px] hover:bg-[#E4FFE6]/35"
                          >
                            <div className="space-y-1.5">
                              {cellItems.map((it) => {
                                const m = matchMap.get(it.match_id);
                                if (!m) return null;
                                const hasFlags = it.rule_flags && it.rule_flags.length > 0;
                                return (
                                  <div
                                    key={it.id}
                                    draggable
                                    onDragStart={() => setDragMatchId(m.id)}
                                    onDoubleClick={() => openScheduleEdit(it)}
                                    onClick={() => openScheduleEdit(it)}
                                    style={{
                                      backgroundColor: m.event?.calendar_color || '#127475',
                                    }}
                                    className="rounded-[14px] p-2.5 text-white cursor-grab active:cursor-grabbing print-break-inside-avoid"
                                  >
                                    <div className="flex items-center justify-between gap-1 font-mono-num text-[10px] opacity-90">
                                      <span>
                                        #{m.match_number} · {m.stage}
                                      </span>
                                      <span>
                                        {new Date(it.planned_start_at).toLocaleTimeString([], {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    </div>
                                    <div className="font-semibold text-[11px] leading-tight mt-0.5 truncate">
                                      {m.participantA?.entry?.label ?? 'TBD'} vs{' '}
                                      {m.participantB?.entry?.label ?? 'TBD'}
                                    </div>
                                    {hasFlags && (
                                      <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#E4FF1A] px-2 py-0.5 text-[10px] font-semibold text-[#272838]">
                                        <AlertTriangle className="h-3 w-3" />
                                        <span>{it.rule_flags.join(', ')}</span>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Edit Schedule Item Modal */}
      {editingItem && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[28px] bg-white p-7 space-y-4 border border-[#CBE9D3]">
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Edit match #{matchMap.get(editingItem.match_id)?.match_number}{' '}
              <span className="font-serif-accent">slot</span>
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Court</label>
                <select
                  value={editCourtId}
                  onChange={(e) => setEditCourtId(e.target.value)}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 bg-white"
                >
                  {activeCourts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">
                  Planned Start Time
                </label>
                <input
                  type="time"
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                />
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">
                  Rule Override Reason
                </label>
                <input
                  type="text"
                  value={editOverrideReason}
                  onChange={(e) => setEditOverrideReason(e.target.value)}
                  placeholder="e.g. Player agreed to 25-min wait between events"
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                />
              </div>
              <label className="inline-flex items-center gap-2 font-medium cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editLocked}
                  onChange={(e) => setEditLocked(e.target.checked)}
                  className="h-4 w-4 accent-[#127475]"
                />
                Lock slot (exclude from automatic cascade rescheduling)
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="h-10 rounded-full border border-[#CBE9D3] px-5 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveScheduleEdit}
                className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
              >
                Save Slot
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Set / Edit Awarding Ceremony Time Modal */}
      {awardModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveAwardBlock}
            className="w-full max-w-md rounded-[28px] bg-white p-7 space-y-4 border border-[#CBE9D3]"
          >
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Configure <span className="font-serif-accent">awarding</span> time
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Ceremony Title</label>
                <input
                  type="text"
                  required
                  value={awardModal.label}
                  onChange={(e) => setAwardModal({ ...awardModal, label: e.target.value })}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Date</label>
                  <input
                    type="date"
                    required
                    value={awardModal.date}
                    onChange={(e) => setAwardModal({ ...awardModal, date: e.target.value })}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                  />
                </div>
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Start Time</label>
                  <input
                    type="time"
                    required
                    value={awardModal.time}
                    onChange={(e) => setAwardModal({ ...awardModal, time: e.target.value })}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Duration (min)</label>
                  <input
                    type="number"
                    min={5}
                    value={awardModal.durationMin}
                    onChange={(e) =>
                      setAwardModal({ ...awardModal, durationMin: Number(e.target.value) })
                    }
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Court / Area</label>
                  <select
                    value={awardModal.courtId}
                    onChange={(e) => setAwardModal({ ...awardModal, courtId: e.target.value })}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 bg-white"
                  >
                    <option value="">Main Podium</option>
                    {courts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Event Scope</label>
                <select
                  value={awardModal.eventId}
                  onChange={(e) => setAwardModal({ ...awardModal, eventId: e.target.value })}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 bg-white"
                >
                  <option value="">All Events (Grand Awarding)</option>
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
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-red-200 px-4 text-xs font-semibold text-red-600 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAwardModal(null)}
                  className="h-10 rounded-full border border-[#CBE9D3] px-5 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
                >
                  Save Awarding Time
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
