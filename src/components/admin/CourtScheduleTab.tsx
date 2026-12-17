import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarPlus,
  ChevronDown,
  Clock,
  Edit3,
  Lock,
  Printer,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  detectScheduleFlags,
  generateAutomatedSchedule,
  parseTimeOnDate,
  readAwardingTimeConfig,
  saveAwardingTimeConfig,
  scheduleBlocksToAwardingSlots,
} from '../../lib/tournamentEngine';
import { supabase } from '../../lib/supabase';
import type { HydratedMatch, ScheduleBlock, ScheduleItem } from '../../types/database';
import { EntryPlayers, resolveMatchSide } from '../MatchupDisplay';

export const CourtScheduleTab: React.FC = () => {
  const { profile } = useAuth();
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
    logActivity,
  } = useTournament();

  const [catFilter, setCatFilter] = useState<string>('all');
  const [divFilter, setDivFilter] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>('');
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

  const activeCourts = useMemo(
    () => courts.filter((c) => c.is_active).sort((a, b) => a.display_order - b.display_order),
    [courts]
  );

  const matchMap = useMemo(
    () => new Map<string, HydratedMatch>(matches.map((m) => [m.id, m])),
    [matches]
  );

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
    scheduleItems.forEach((it) => {
      const k = toLocalDateKey(it.planned_start_at);
      if (k) dateSet.add(k);
    });
    return Array.from(dateSet).sort();
  }, [activeTournament, scheduleItems]);

  const activeDate =
    selectedDate && scheduleDates.includes(selectedDate)
      ? selectedDate
      : scheduleDates[0] || activeTournament?.start_date || new Date().toISOString().slice(0, 10);

  const timeSlots = useMemo(() => {
    const startHour = parseInt((settings?.day_start_time ?? '08:00').slice(0, 2), 10);
    const endHour = parseInt((settings?.day_end_time ?? '19:00').slice(0, 2), 10);
    const slots: Date[] = [];
    for (let h = startHour; h <= endHour; h++) {
      for (const m of [0, 30]) {
        if (h === endHour && m > 0) continue;
        const d = new Date(`${activeDate}T00:00:00`);
        d.setHours(h, m, 0, 0);
        slots.push(d);
      }
    }
    return slots;
  }, [settings, activeDate]);

  const filteredScheduleItems = useMemo(() => {
    return scheduleItems.filter((it) => {
      const m = matchMap.get(it.match_id);
      if (!m) return false;
      if (catFilter !== 'all' && m.event?.category_id !== catFilter) return false;
      if (divFilter !== 'all' && m.event?.division_id !== divFilter) return false;
      return true;
    });
  }, [scheduleItems, matchMap, catFilter, divFilter]);

  const visibleSlots = useMemo(() => {
    const hasFilter = catFilter !== 'all' || divFilter !== 'all';
    if (!hasFilter) return timeSlots;
    const matchedTimes = filteredScheduleItems
      .filter((it) => toLocalDateKey(it.planned_start_at) === activeDate)
      .map((it) => new Date(it.planned_start_at).getTime());
    if (matchedTimes.length === 0) return timeSlots;
    const minSlot = Math.min(...matchedTimes) - 30 * 60_000;
    const maxSlot = Math.max(...matchedTimes) + 30 * 60_000;
    const narrowed = timeSlots.filter((slot) => {
      const ts = slot.getTime();
      return ts >= minSlot && ts <= maxSlot;
    });
    return narrowed.length > 0 ? narrowed : timeSlots;
  }, [timeSlots, filteredScheduleItems, catFilter, divFilter, activeDate]);

  if (!activeTournament) return null;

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

    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: svRow, error: svErr } = await supabase
        .from('schedule_versions')
        .insert({
          tournament_id: activeTournament.id,
          version_number: candidateVer,
          status: 'Draft',
          generation_settings: generationSettings,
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

    const { row: svRow, error: svErrMsg } = await createDraftScheduleVersion({
      max_wait_minutes: settings.max_wait_minutes,
      min_rest_minutes: settings.min_rest_minutes,
      court_transfer_minutes: settings.court_transfer_minutes,
      awarding_use_specific_time: awardCfg.useSpecificTime,
      awarding_date: awardCfg.awardingDate,
      awarding_time: awardCfg.awardingTime,
      awarding_slots: awardCfg.slots,
    });

    if (svErrMsg || !svRow) {
      setNotice(`Unable to create schedule version: ${svErrMsg ?? 'Unknown error'}`);
      setBusy(false);
      return;
    }
    const nextVerNum = svRow.version_number;

    const { items, blocks, flaggedCount } = generateAutomatedSchedule({
      tournament: activeTournament,
      settings,
      courts: activeCourts,
      events,
      entries,
      matches,
      scheduleVersionId: svRow.id,
      awardingSpecificTime: awardCfg.useSpecificTime ? awardCfg.awardingTime : null,
      awardingDate: awardCfg.awardingDate,
      awardingSlots: awardCfg.useSpecificTime ? awardCfg.slots : null,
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
      for (const it of items) {
        await supabase.from('matches').update({ court_id: it.court_id }).eq('id', it.match_id);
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
    const [hh, mm] = editStartTime.split(':').map((n) => parseInt(n, 10));
    const startD = new Date(`${activeDate}T00:00:00`);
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

  const hasFilters = catFilter !== 'all' || divFilter !== 'all';

  return (
    <div className="space-y-3.5">
      {notice && (
        <div className="no-print rounded-[14px] bg-[#127475] px-4 py-2 text-xs font-semibold text-white flex justify-between items-center gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <section className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-3.5">
        {/* Header & Primary Action Hierarchy */}
        <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
              Court Schedule
            </h2>
            <span className="text-xs text-[#565A70] tabular-nums">
              {activeScheduleVersion
                ? `v${activeScheduleVersion.version_number} · ${activeScheduleVersion.status}`
                : 'No schedule version yet'}
              {scheduleItems.length > 0 && (
                <>
                  {' '}
                  ·{' '}
                  {hasFilters
                    ? `${filteredScheduleItems.length} of ${scheduleItems.length} matches`
                    : `${scheduleItems.length} matches`}
                </>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAutoSchedule}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Schedule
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
              onClick={() => window.print()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-[#127475] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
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
                {scheduleDates.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDate(d)}
                    className={`h-7 rounded-[7px] px-2.5 text-[11px] font-semibold font-mono-num whitespace-nowrap cursor-pointer transition-colors ${
                      activeDate === d
                        ? 'bg-[#272838] text-[#E4FF1A]'
                        : 'text-[#272838] hover:bg-white/80'
                    }`}
                  >
                    {new Date(`${d}T00:00:00`).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Compact Event Color Key */}
          {events.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#565A70]">
              {events
                .filter(
                  (ev) =>
                    (catFilter === 'all' || ev.category_id === catFilter) &&
                    (divFilter === 'all' || ev.division_id === divFilter)
                )
                .map((ev) => (
                  <span key={ev.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: ev.calendar_color || '#127475' }}
                    />
                    <span className="font-medium text-[#272838]">
                      {[ev.category?.name, ev.division?.name].filter(Boolean).join(' · ') ||
                        ev.label}
                    </span>
                  </span>
                ))}
            </div>
          )}
        </div>

        {/* Awarding & Schedule Blocks */}
        {scheduleBlocks.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {scheduleBlocks
              .slice()
              .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
              .map((b) => (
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
                  <Edit3 className="h-3 w-3 text-[#565A70]" />
                </button>
              ))}
          </div>
        )}

        {/* Sleek & Compact Court × Time Calendar Grid */}
        {activeCourts.length === 0 || scheduleItems.length === 0 ? (
          <div className="rounded-[14px] bg-[#E4FFE6]/55 p-6 text-center text-xs text-[#565A70] border border-[#CBE9D3]">
            Generate pools and matches in <strong>Draws &amp; Lineups</strong>, then click{' '}
            <strong>Auto-Schedule</strong>.
          </div>
        ) : filteredScheduleItems.length === 0 ? (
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
          <div className="overflow-x-auto border border-[#CBE9D3] rounded-[14px] bg-white">
            <table className="w-full min-w-[740px] border-collapse text-xs table-fixed">
              <thead>
                <tr className="bg-[#272838] text-white">
                  <th className="w-[72px] px-2.5 py-2 text-left font-mono-num text-[11px] font-semibold text-[#B1E4E3]">
                    Time
                  </th>
                  {activeCourts.map((c) => {
                    const courtCount = filteredScheduleItems.filter(
                      (it) =>
                        it.court_id === c.id &&
                        (scheduleDates.length <= 1 || toLocalDateKey(it.planned_start_at) === activeDate)
                    ).length;
                    return (
                      <th
                        key={c.id}
                        className="px-2.5 py-2 text-left border-l border-[#3B3C55]"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold text-xs text-white truncate">
                            {c.name}
                          </span>
                          <span className="font-mono-num text-[10px] font-medium text-[#B1E4E3] shrink-0">
                            {courtCount}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleSlots.map((slot, rowIdx) => {
                  const slotTs = slot.getTime();
                  const slotEndTs = slotTs + 30 * 60_000;
                  const slotLabel = slot.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <tr
                      key={slotTs}
                      className={`border-t border-[#CBE9D3]/80 ${
                        rowIdx % 2 === 1 ? 'bg-[#F8FDF9]/60' : 'bg-white'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 font-mono-num text-[11px] font-semibold text-[#565A70] align-top bg-[#E4FFE6]/35 tabular-nums whitespace-nowrap">
                        {slotLabel}
                      </td>
                      {activeCourts.map((court) => {
                        const cellItems = filteredScheduleItems
                          .filter((it) => {
                            if (it.court_id !== court.id) return false;
                            const st = new Date(it.planned_start_at).getTime();
                            return st >= slotTs && st < slotEndTs;
                          })
                          .sort(
                            (a, b) =>
                              new Date(a.planned_start_at).getTime() -
                              new Date(b.planned_start_at).getTime()
                          );

                        const cellBlocks = scheduleBlocks.filter((b) => {
                          if (b.court_id !== court.id) return false;
                          const st = new Date(b.starts_at).getTime();
                          return st >= slotTs && st < slotEndTs;
                        });

                        return (
                          <td
                            key={court.id}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => handleDropMatchOnSlot(court.id, slot)}
                            className="p-1 border-l border-[#CBE9D3]/80 align-top min-h-[38px] hover:bg-[#E4FFE6]/35 transition-colors"
                          >
                            <div className="space-y-1">
                              {cellItems.map((it) => {
                                const m = matchMap.get(it.match_id);
                                if (!m) return null;
                                const hasFlags = it.rule_flags && it.rule_flags.length > 0;
                                const eventColor = m.event?.calendar_color || '#127475';
                                const catName = m.event?.category?.name;
                                const divName = m.event?.division?.name;
                                const catDivLabel =
                                  [catName, divName].filter(Boolean).join(' · ') ||
                                  m.event?.label ||
                                  'Event';
                                const stagePool = [
                                  m.pool?.name,
                                  m.stage === 'Round Robin' ? 'RR' : m.stage,
                                ]
                                  .filter(Boolean)
                                  .join(' · ');
                                const startStr = new Date(it.planned_start_at).toLocaleTimeString(
                                  [],
                                  { hour: '2-digit', minute: '2-digit' }
                                );
                                const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
                                const sB = resolveMatchSide(m.participantB, poolMap, matchMap);

                                return (
                                  <div
                                    key={it.id}
                                    draggable
                                    onDragStart={() => setDragMatchId(m.id)}
                                    onClick={() => openScheduleEdit(it)}
                                    title={`${catDivLabel} · Match #${m.match_number} (${stagePool})`}
                                    className="group rounded-[9px] border border-[#CBE9D3] bg-white px-2 py-1.5 cursor-grab active:cursor-grabbing hover:border-[#127475] transition-colors print-break-inside-avoid"
                                  >
                                    {/* Top strip: Color dot + Category & Division + Match # / Time */}
                                    <div className="flex items-center justify-between gap-1.5">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          className="h-2 w-2 rounded-full shrink-0"
                                          style={{ backgroundColor: eventColor }}
                                        />
                                        <span className="text-[10px] font-bold text-[#272838] truncate">
                                          {catDivLabel}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0 font-mono-num text-[10px] text-[#565A70]">
                                        {it.is_locked && (
                                          <Lock className="h-2.5 w-2.5 text-[#127475]" />
                                        )}
                                        <span className="font-semibold text-[#127475]">
                                          {startStr}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Sub-line: Match #, Pool/Stage, Status */}
                                    <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[#565A70] font-mono-num">
                                      <span className="truncate">
                                        #{m.match_number}
                                        {stagePool ? ` · ${stagePool}` : ''}
                                      </span>
                                      {m.status !== 'Upcoming' && (
                                        <span className="shrink-0 font-semibold text-[#127475]">
                                          {m.status}
                                        </span>
                                      )}
                                    </div>

                                    {/* Compact Matchup Lines */}
                                    <div className="mt-1 pt-1 border-t border-[#CBE9D3]/60 space-y-0.5 text-[10.5px] font-semibold text-[#272838] leading-tight">
                                      <div className="truncate">
                                        <EntryPlayers
                                          names={sA.names}
                                          isPlaceholder={sA.isPlaceholder}
                                          layout="inline"
                                          tone="light"
                                        />
                                      </div>
                                      <div className="truncate text-[#565A70] font-medium">
                                        <EntryPlayers
                                          names={sB.names}
                                          isPlaceholder={sB.isPlaceholder}
                                          layout="inline"
                                          tone="light"
                                        />
                                      </div>
                                    </div>

                                    {hasFlags && (
                                      <div className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                                        <AlertTriangle className="h-3 w-3 shrink-0" />
                                        <span className="truncate">{it.rule_flags.join(', ')}</span>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}

                              {cellBlocks.map((b) => (
                                <button
                                  key={b.id}
                                  type="button"
                                  onClick={() => openEditAwardModal(b)}
                                  className="w-full text-left rounded-[9px] border border-[#127475]/35 bg-[#E4FFE6] px-2 py-1 text-[10px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer flex items-center justify-between gap-1.5"
                                >
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <Award className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{b.label || b.block_type}</span>
                                  </span>
                                  <span className="font-mono-num shrink-0">
                                    {new Date(b.starts_at).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </button>
                              ))}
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
          <div className="w-full max-w-md rounded-[20px] bg-white p-5 space-y-4 border border-[#CBE9D3]">
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Edit match #{matchMap.get(editingItem.match_id)?.match_number} slot
            </h3>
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
              <div>
                <label className="block font-semibold text-[#565A70] mb-1">Start Time</label>
                <input
                  type="time"
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                  className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3"
                />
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
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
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
    </div>
  );
};
