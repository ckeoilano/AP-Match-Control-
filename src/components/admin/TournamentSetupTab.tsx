import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import { supabase } from '../../lib/supabase';
import {
  DEFAULT_MAX_WAIT_MINUTES,
  FUN_EVENT_COLORS,
  parseTimeOnDate,
  readAwardingTimeConfig,
  readScheduleConstraintConfig,
  saveAwardingTimeConfig,
  saveScheduleConstraintConfig,
  SCHEDULE_RULE_HIERARCHY,
  scheduleBlocksToAwardingSlots,
  type AwardingSlotConfig,
} from '../../lib/tournamentEngine';
import type {
  AwardingMode,
  GenderRule,
  PlayType,
  ScoringType,
  TournamentStatus,
} from '../../types/database';

export const TournamentSetupTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    settings,
    courts,
    categories,
    divisions,
    ageBrackets,
    matchFormats,
    events,
    activeScheduleVersion,
    scheduleBlocks,
    refreshActiveTournament,
    loadTournaments,
    logActivity,
  } = useTournament();

  const [tName, setTName] = useState('');
  const [tSubdomain, setTSubdomain] = useState('');
  const [tVenue, setTVenue] = useState('');
  const [tStart, setTStart] = useState('');
  const [tEnd, setTEnd] = useState('');
  const [tStatus, setTStatus] = useState<TournamentStatus>('Published');

  const [dayStart, setDayStart] = useState('08:00');
  const [dayEnd, setDayEnd] = useState('19:00');
  const [maxWait, setMaxWait] = useState(DEFAULT_MAX_WAIT_MINUTES);
  const [transferMin, setTransferMin] = useState(5);
  const [restMin, setRestMin] = useState(10);
  const [preventSimultaneous, setPreventSimultaneous] = useState(true);
  const [preventThreeConsecutive, setPreventThreeConsecutive] = useState(true);
  const [awardMode, setAwardMode] = useState<'Per Event' | 'End of Tournament' | 'Specific Time'>(
    'Per Event'
  );
  const [awardSlots, setAwardSlots] = useState<AwardingSlotConfig[]>([]);
  const [awardMin, setAwardMin] = useState(15);
  const [allowMulti, setAllowMulti] = useState(true);

  const [newCourtName, setNewCourtName] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [newCatPlay, setNewCatPlay] = useState<PlayType>('Doubles');
  const [newCatGender, setNewCatGender] = useState<GenderRule>('Mixed');
  const [newDivName, setNewDivName] = useState('');
  const [newDivNotes, setNewDivNotes] = useState('');
  const [newBracketName, setNewBracketName] = useState('');
  const [newBracketMin, setNewBracketMin] = useState('');
  const [newBracketMax, setNewBracketMax] = useState('');

  const [fmtName, setFmtName] = useState('Standard Side-Out 11');
  const [fmtType, setFmtType] = useState<ScoringType>('Side-out');
  const [fmtTarget, setFmtTarget] = useState(11);
  const [fmtWinBy, setFmtWinBy] = useState(2);
  const [fmtBestOf, setFmtBestOf] = useState(1);

  const [evCatId, setEvCatId] = useState('');
  const [evDivId, setEvDivId] = useState('');
  const [evAgeId, setEvAgeId] = useState('');
  const [evFmtId, setEvFmtId] = useState('');
  const [evMaxEntries, setEvMaxEntries] = useState(16);
  const [evMinutes, setEvMinutes] = useState(25);
  const [evBronze, setEvBronze] = useState(true);

  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (activeTournament) {
      setTName(activeTournament.name);
      setTSubdomain(activeTournament.subdomain);
      setTVenue(activeTournament.venue_name ?? '');
      setTStart(activeTournament.start_date);
      setTEnd(activeTournament.end_date);
      setTStatus(activeTournament.status);
    }
  }, [activeTournament]);

  useEffect(() => {
    if (settings && activeTournament) {
      setDayStart(settings.day_start_time.slice(0, 5));
      setDayEnd(settings.day_end_time.slice(0, 5));
      setMaxWait(settings.max_wait_minutes);
      setTransferMin(settings.court_transfer_minutes);
      setRestMin(settings.min_rest_minutes);
      const constraintCfg = readScheduleConstraintConfig(
        activeTournament.id,
        activeScheduleVersion?.generation_settings,
        settings
      );
      setPreventSimultaneous(constraintCfg.preventSimultaneousMatches);
      setPreventThreeConsecutive(constraintCfg.preventThreeConsecutiveGames);
      const defaultDate = activeTournament.end_date || activeTournament.start_date;
      const cfg = readAwardingTimeConfig(
        activeTournament.id,
        defaultDate,
        activeScheduleVersion?.generation_settings,
        settings.awarding_minutes
      );
      const liveAwardBlocks = scheduleBlocks.filter((b) => b.block_type === 'Awarding');
      const hydratedSlots =
        cfg.useSpecificTime && liveAwardBlocks.length > 0
          ? scheduleBlocksToAwardingSlots(
              liveAwardBlocks,
              defaultDate,
              settings.awarding_minutes,
              cfg.slots
            )
          : cfg.slots;
      setAwardMode(cfg.useSpecificTime ? 'Specific Time' : settings.awarding_mode);
      setAwardSlots(hydratedSlots);
      setAwardMin(settings.awarding_minutes);
      setAllowMulti(settings.allow_multiple_events);
    }
  }, [settings, activeTournament, activeScheduleVersion, scheduleBlocks]);

  useEffect(() => {
    if (!evCatId && categories[0]) setEvCatId(categories[0].id);
    if (!evDivId && divisions[0]) setEvDivId(divisions[0].id);
    if (!evAgeId && ageBrackets[0]) setEvAgeId(ageBrackets[0].id);
    if (!evFmtId && matchFormats[0]) setEvFmtId(matchFormats[0].id);
  }, [categories, divisions, ageBrackets, matchFormats, evCatId, evDivId, evAgeId, evFmtId]);

  if (!activeTournament) return null;

  const addAwardSlot = () => {
    const defaultDate = tEnd || tStart || activeTournament.end_date || activeTournament.start_date;
    setAwardSlots((prev) => [
      ...prev,
      {
        id: `slot-${Date.now()}-${prev.length + 1}`,
        label:
          prev.length === 0
            ? 'Tournament Grand Awarding Ceremony'
            : `Awarding Ceremony ${prev.length + 1}`,
        date: defaultDate,
        time: '17:00',
        durationMin: awardMin || 15,
        eventId: null,
        courtId: null,
      },
    ]);
  };

  const updateAwardSlot = (idx: number, patch: Partial<AwardingSlotConfig>) => {
    setAwardSlots((prev) => prev.map((slot, i) => (i === idx ? { ...slot, ...patch } : slot)));
  };

  const removeAwardSlot = (idx: number) => {
    setAwardSlots((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveTournamentAndSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSub = tSubdomain.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    if (['www', 'admin', 'app', 'api'].includes(cleanSub)) {
      setFeedback('Subdomain cannot use reserved names (www, admin, app, api).');
      return;
    }

    await supabase
      .from('tournaments')
      .update({
        name: tName.trim(),
        subdomain: cleanSub,
        venue_name: tVenue.trim() || null,
        start_date: tStart,
        end_date: tEnd,
        status: tStatus,
      })
      .eq('id', activeTournament.id);

    const dbAwardMode: AwardingMode =
      awardMode === 'Per Event' ? 'Per Event' : 'End of Tournament';
    const useSpecificTime = awardMode === 'Specific Time';
    const fallbackDate = tEnd || tStart;
    const normalizedSlots: AwardingSlotConfig[] =
      awardSlots.length > 0
        ? awardSlots.map((slot, idx) => ({
            ...slot,
            label: slot.label.trim() || `Awarding Ceremony ${idx + 1}`,
            date: slot.date || fallbackDate,
            time: slot.time || '17:00',
            durationMin: Math.max(5, slot.durationMin || awardMin || 15),
            eventId: slot.eventId || null,
            courtId: slot.courtId || null,
          }))
        : [
            {
              id: 'slot-1',
              label: 'Tournament Grand Awarding Ceremony',
              date: fallbackDate,
              time: '17:00',
              durationMin: Math.max(5, awardMin || 15),
              eventId: null,
              courtId: null,
            },
          ];

    const safeMaxWait = Math.max(
      0,
      Math.round(Number.isFinite(maxWait) ? maxWait : DEFAULT_MAX_WAIT_MINUTES)
    );
    const safeTransferMin = Math.max(0, Math.round(Number.isFinite(transferMin) ? transferMin : 5));
    const safeRestMin = Math.max(0, Math.round(Number.isFinite(restMin) ? restMin : 10));

    await supabase.from('tournament_settings').upsert(
      {
        tournament_id: activeTournament.id,
        day_start_time: dayStart,
        day_end_time: dayEnd,
        max_wait_minutes: safeMaxWait,
        court_transfer_minutes: safeTransferMin,
        min_rest_minutes: safeRestMin,
        awarding_mode: dbAwardMode,
        awarding_minutes: awardMin,
        allow_multiple_events: allowMulti,
        require_score_signature: false,
      },
      { onConflict: 'tournament_id' }
    );

    saveScheduleConstraintConfig(activeTournament.id, {
      preventSimultaneousMatches: preventSimultaneous,
      preventThreeConsecutiveGames: preventThreeConsecutive,
    });

    saveAwardingTimeConfig(activeTournament.id, {
      useSpecificTime,
      awardingDate: normalizedSlots[0].date,
      awardingTime: normalizedSlots[0].time,
      slots: normalizedSlots,
    });

    if (activeScheduleVersion) {
      await supabase
        .from('schedule_versions')
        .update({
          generation_settings: {
            ...(activeScheduleVersion.generation_settings || {}),
            prevent_simultaneous_matches: preventSimultaneous,
            prevent_three_consecutive_games: preventThreeConsecutive,
            min_rest_minutes: safeRestMin,
            court_transfer_minutes: safeTransferMin,
            max_wait_minutes: safeMaxWait,
            awarding_use_specific_time: useSpecificTime,
            awarding_date: normalizedSlots[0].date,
            awarding_time: normalizedSlots[0].time,
            awarding_slots: normalizedSlots,
          },
        })
        .eq('id', activeScheduleVersion.id);

      if (useSpecificTime) {
        await supabase
          .from('schedule_blocks')
          .delete()
          .eq('schedule_version_id', activeScheduleVersion.id)
          .eq('block_type', 'Awarding');

        const blockRows = normalizedSlots.map((slot) => {
          const ceremonyStart = parseTimeOnDate(slot.date, slot.time);
          const ceremonyEnd = new Date(
            ceremonyStart.getTime() + (slot.durationMin || awardMin || 15) * 60_000
          );
          return {
            schedule_version_id: activeScheduleVersion.id,
            block_type: 'Awarding' as const,
            court_id: slot.courtId || null,
            event_id: slot.eventId || null,
            starts_at: ceremonyStart.toISOString(),
            ends_at: ceremonyEnd.toISOString(),
          };
        });
        if (blockRows.length > 0) {
          const { error: sbErr } = await supabase.from('schedule_blocks').insert(blockRows);
          if (sbErr?.message?.includes('tournament_id')) {
            await supabase
              .from('schedule_blocks')
              .insert(blockRows.map((row) => ({ ...row, tournament_id: activeTournament.id })));
          }
        }
      }
    }

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'UPDATE_TOURNAMENT_SETTINGS',
      entityType: 'tournament',
      entityId: activeTournament.id,
      newData: {
        name: tName,
        status: tStatus,
        max_wait_minutes: maxWait,
        awarding_mode: awardMode,
        awarding_slots: useSpecificTime
          ? normalizedSlots.map((s) => {
              const courtName = s.courtId
                ? (courts.find((c) => c.id === s.courtId)?.name ?? 'Court')
                : 'All Courts';
              return `${s.label} (${s.date} ${s.time} · ${courtName})`;
            })
          : null,
      },
    });

    await Promise.all([loadTournaments(), refreshActiveTournament()]);
    setFeedback('Tournament configuration and awarding time(s) saved.');
  };

  const addCourt = async () => {
    if (!newCourtName.trim()) return;
    await supabase.from('courts').insert({
      tournament_id: activeTournament.id,
      name: newCourtName.trim(),
      display_order: courts.length + 1,
      is_active: true,
    });
    setNewCourtName('');
    await refreshActiveTournament();
  };

  const toggleCourt = async (id: string, isActive: boolean) => {
    await supabase.from('courts').update({ is_active: !isActive }).eq('id', id);
    await refreshActiveTournament();
  };

  const addCategory = async () => {
    if (!newCatName.trim()) return;
    await supabase.from('categories').insert({
      tournament_id: activeTournament.id,
      name: newCatName.trim(),
      play_type: newCatPlay,
      gender_rule: newCatGender,
      display_order: categories.length + 1,
    });
    setNewCatName('');
    await refreshActiveTournament();
  };

  const deleteCategory = async (id: string) => {
    if (events.some((ev) => ev.category_id === id)) {
      setFeedback('Cannot delete category while linked to an existing event. Remove the event first.');
      return;
    }
    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) {
      setFeedback(error.message);
      return;
    }
    setFeedback('Category deleted.');
    await refreshActiveTournament();
  };

  const addDivision = async () => {
    if (!newDivName.trim()) return;
    await supabase.from('divisions').insert({
      tournament_id: activeTournament.id,
      name: newDivName.trim(),
      eligibility_notes: newDivNotes.trim() || null,
      display_order: divisions.length + 1,
    });
    setNewDivName('');
    setNewDivNotes('');
    await refreshActiveTournament();
  };

  const deleteDivision = async (id: string) => {
    if (events.some((ev) => ev.division_id === id)) {
      setFeedback('Cannot delete division while linked to an existing event. Remove the event first.');
      return;
    }
    const { error } = await supabase.from('divisions').delete().eq('id', id);
    if (error) {
      setFeedback(error.message);
      return;
    }
    setFeedback('Division deleted.');
    await refreshActiveTournament();
  };

  const addAgeBracket = async () => {
    if (!newBracketName.trim()) return;
    await supabase.from('age_brackets').insert({
      tournament_id: activeTournament.id,
      name: newBracketName.trim(),
      min_age: newBracketMin ? parseInt(newBracketMin, 10) : null,
      max_age: newBracketMax ? parseInt(newBracketMax, 10) : null,
      age_reference_date: activeTournament.start_date,
    });
    setNewBracketName('');
    setNewBracketMin('');
    setNewBracketMax('');
    await refreshActiveTournament();
  };

  const deleteAgeBracket = async (id: string) => {
    if (events.some((ev) => ev.age_bracket_id === id)) {
      setFeedback('Cannot delete age bracket while linked to an existing event. Remove the event first.');
      return;
    }
    const { error } = await supabase.from('age_brackets').delete().eq('id', id);
    if (error) {
      setFeedback(error.message);
      return;
    }
    setFeedback('Age bracket deleted.');
    await refreshActiveTournament();
  };

  const addMatchFormat = async () => {
    if (!fmtName.trim()) return;
    await supabase.from('match_formats').insert({
      tournament_id: activeTournament.id,
      name: fmtName.trim(),
      scoring_type: fmtType,
      target_score: fmtTarget,
      win_by: fmtWinBy,
      best_of: fmtBestOf,
    });
    await refreshActiveTournament();
  };

  const getAutoMatchMinutes = (fmtId?: string) => {
    const fmt = matchFormats.find((f) => f.id === fmtId);
    if (!fmt) return 25;
    const perGame =
      fmt.scoring_type === 'Rally'
        ? fmt.target_score <= 15
          ? 20
          : 25
        : fmt.target_score <= 11
          ? 25
          : fmt.target_score <= 15
            ? 30
            : 35;
    const multiplier = fmt.best_of === 5 ? 3 : fmt.best_of === 3 ? 2 : Math.max(1, fmt.best_of || 1);
    return perGame * multiplier;
  };

  const getNextAutoColor = () => {
    const used = new Set(events.map((e) => e.calendar_color.toUpperCase()));
    return (
      FUN_EVENT_COLORS.find((hex) => !used.has(hex.toUpperCase())) ??
      FUN_EVENT_COLORS[events.length % FUN_EVENT_COLORS.length]
    );
  };

  const addEvent = async () => {
    if (!evCatId || !evDivId || !evAgeId) return;
    await supabase.from('events').insert({
      tournament_id: activeTournament.id,
      category_id: evCatId,
      division_id: evDivId,
      age_bracket_id: evAgeId,
      match_format_id: evFmtId || null,
      max_entries: evMaxEntries,
      min_entries: 2,
      max_pool_size: 7,
      qualifiers_per_pool: 2,
      has_bronze_match: evBronze,
      estimated_match_minutes: Math.max(5, evMinutes || 25),
      calendar_color: getNextAutoColor(),
      status: 'Setup',
    });
    await refreshActiveTournament();
  };

  const cycleEventColor = async (id: string, currentColor: string) => {
    const curIdx = FUN_EVENT_COLORS.findIndex(
      (hex) => hex.toUpperCase() === currentColor.toUpperCase()
    );
    const nextColor = FUN_EVENT_COLORS[(curIdx + 1) % FUN_EVENT_COLORS.length];
    await supabase.from('events').update({ calendar_color: nextColor }).eq('id', id);
    await refreshActiveTournament();
  };

  const updateEventMinutes = async (id: string, minutes: number) => {
    const safeMin = Math.max(5, Math.round(minutes || 25));
    await supabase
      .from('events')
      .update({ estimated_match_minutes: safeMin })
      .eq('id', id);
    await refreshActiveTournament();
  };

  const deleteEvent = async (id: string) => {
    await supabase.from('events').delete().eq('id', id);
    await refreshActiveTournament();
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="rounded-[18px] bg-[#127475] px-5 py-3.5 text-sm font-semibold text-white">
          {feedback}
        </div>
      )}

      {/* General & Operational Rules */}
      <form
        onSubmit={handleSaveTournamentAndSettings}
        className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#CBE9D3] pb-5">
          <div>
            <div className="label-caps text-[#127475]">Operations</div>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] mt-1">
              Tournament <span className="font-serif-accent">profile</span> &amp; rules
            </h2>
          </div>
          <button
            type="submit"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-[#E4FF1A] px-6 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            <Save className="h-4 w-4" />
            Save Settings
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Tournament Name</label>
            <input
              type="text"
              value={tName}
              onChange={(e) => setTName(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm bg-white"
            />
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Subdomain Slug</label>
            <input
              type="text"
              value={tSubdomain}
              onChange={(e) => setTSubdomain(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm font-mono-num bg-white"
            />
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Lifecycle Status</label>
            <select
              value={tStatus}
              onChange={(e) => setTStatus(e.target.value as TournamentStatus)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm bg-white"
            >
              {[
                'Draft',
                'Published',
                'Registration Open',
                'Registration Closed',
                'Ongoing',
                'Completed',
                'Cancelled',
                'Archived',
              ].map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Venue Name</label>
            <input
              type="text"
              value={tVenue}
              onChange={(e) => setTVenue(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm bg-white"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block label-caps text-[#565A70]">Start Date</label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#127475] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(tStart && tStart === tEnd)}
                  onChange={(e) => {
                    if (e.target.checked) setTEnd(tStart);
                  }}
                  className="h-3.5 w-3.5 accent-[#127475]"
                />
                One-day
              </label>
            </div>
            <input
              type="date"
              value={tStart}
              onChange={(e) => {
                const nextStart = e.target.value;
                const wasOneDay = tStart === tEnd;
                setTStart(nextStart);
                if (wasOneDay || tEnd < nextStart) setTEnd(nextStart);
              }}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm bg-white"
            />
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">End Date</label>
            <input
              type="date"
              min={tStart}
              value={tEnd}
              onChange={(e) => setTEnd(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm bg-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-[#CBE9D3]">
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Start Time</label>
            <input
              type="time"
              value={dayStart}
              onChange={(e) => setDayStart(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-sm bg-white"
            />
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">End Time</label>
            <input
              type="time"
              value={dayEnd}
              onChange={(e) => setDayEnd(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-sm bg-white"
            />
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Awarding</label>
            <select
              value={awardMode}
              onChange={(e) =>
                setAwardMode(
                  e.target.value as 'Per Event' | 'End of Tournament' | 'Specific Time'
                )
              }
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
            >
              <option value="Per Event">Per Event (Auto)</option>
              <option value="End of Tournament">End of Day (Auto)</option>
              <option value="Specific Time">Specific Time</option>
            </select>
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Award Min</label>
            <input
              type="number"
              min={5}
              value={awardMin}
              onChange={(e) => setAwardMin(Number(e.target.value))}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-sm font-mono-num bg-white"
            />
          </div>
        </div>

        {/* Player Conflict & Rest Constraints */}
        <div className="rounded-[20px] bg-[#F8FDF9] p-5 border border-[#CBE9D3] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="label-caps text-[#127475]">Player Conflict &amp; Rest Constraints</div>
              <p className="text-xs text-[#565A70] mt-0.5">
                Configure rest gaps, court transfers, wait warnings, simultaneous match protection, and consecutive game limits for Auto-Schedule &amp; conflict checks.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2.5 rounded-full bg-white border border-[#CBE9D3] px-4 py-2 text-xs font-semibold text-[#272838] cursor-pointer">
                <input
                  type="checkbox"
                  checked={preventSimultaneous}
                  onChange={(e) => setPreventSimultaneous(e.target.checked)}
                  className="h-4 w-4 accent-[#127475]"
                />
                No simultaneous matches
              </label>
              <label className="inline-flex items-center gap-2.5 rounded-full bg-white border border-[#CBE9D3] px-4 py-2 text-xs font-semibold text-[#272838] cursor-pointer">
                <input
                  type="checkbox"
                  checked={preventThreeConsecutive}
                  onChange={(e) => setPreventThreeConsecutive(e.target.checked)}
                  className="h-4 w-4 accent-[#127475]"
                />
                No 3 consecutive games per pair
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-[14px] bg-white p-3.5 border border-[#CBE9D3] space-y-1.5">
              <label className="block label-caps text-[#565A70]">Minimum Rest Time (min)</label>
              <input
                type="number"
                min={0}
                value={restMin}
                onChange={(e) => setRestMin(Number(e.target.value))}
                className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-sm font-mono-num bg-white"
              />
              <p className="text-[11px] text-[#565A70]">
                Minimum gap between consecutive matches on the same court.
              </p>
            </div>
            <div className="rounded-[14px] bg-white p-3.5 border border-[#CBE9D3] space-y-1.5">
              <label className="block label-caps text-[#565A70]">Court Transfer Buffer (min)</label>
              <input
                type="number"
                min={0}
                value={transferMin}
                onChange={(e) => setTransferMin(Number(e.target.value))}
                className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-sm font-mono-num bg-white"
              />
              <p className="text-[11px] text-[#565A70]">
                Added when changing courts (cross-court gap:{' '}
                <strong className="font-mono-num text-[#272838]">
                  {Math.max(0, restMin) + Math.max(0, transferMin)} min
                </strong>
                ).
              </p>
            </div>
            <div className="rounded-[14px] bg-white p-3.5 border border-[#CBE9D3] space-y-1.5">
              <label className="block label-caps text-[#565A70]">Maximum Wait Warning (min)</label>
              <input
                type="number"
                min={0}
                value={maxWait}
                onChange={(e) => setMaxWait(Number(e.target.value))}
                className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-sm font-mono-num bg-white"
              />
              <p className="text-[11px] text-[#565A70]">
                Total gap until a player&apos;s next game, including other matches and transfer/gap
                time (default 30 min). Longer gaps are flagged{' '}
                <strong className="text-amber-700">Long wait</strong>.
              </p>
            </div>
          </div>

          <div className="rounded-[14px] bg-white px-4 py-3 border border-[#CBE9D3] space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#127475]">
              Auto-Schedule Rule Priority (Highest → Lowest)
            </div>
            <ol className="list-decimal list-inside grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-[#565A70]">
              {SCHEDULE_RULE_HIERARCHY.map((rule) => (
                <li key={rule} className="leading-snug">
                  {rule}
                </li>
              ))}
            </ol>
          </div>
        </div>

        {awardMode === 'Specific Time' && (
          <div className="rounded-[20px] bg-[#E4FFE6] p-5 border border-[#CBE9D3] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="label-caps text-[#127475]">Custom Awarding Ceremonies</div>
                <p className="text-xs text-[#565A70] mt-0.5">
                  Configure one or multiple awarding times. You can edit or add ceremonies anytime,
                  even after publishing.
                </p>
              </div>
              <button
                type="button"
                onClick={addAwardSlot}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Awarding Time
              </button>
            </div>

            <div className="space-y-3">
              {awardSlots.map((slot, idx) => (
                <div
                  key={slot.id}
                  className="rounded-[18px] bg-white p-3.5 border border-[#CBE9D3] space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-5">
                      <label className="block label-caps text-[#565A70] mb-1">Ceremony Title</label>
                      <input
                        type="text"
                        value={slot.label}
                        onChange={(e) => updateAwardSlot(idx, { label: e.target.value })}
                        placeholder="Awarding Ceremony"
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3.5 text-xs bg-white"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block label-caps text-[#565A70] mb-1">Court / Area</label>
                      <select
                        value={slot.courtId ?? ''}
                        onChange={(e) => updateAwardSlot(idx, { courtId: e.target.value || null })}
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
                      >
                        <option value="">All Courts</option>
                        {courts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block label-caps text-[#565A70] mb-1">Event Scope</label>
                      <select
                        value={slot.eventId ?? ''}
                        onChange={(e) => updateAwardSlot(idx, { eventId: e.target.value || null })}
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
                      >
                        <option value="">All Events</option>
                        {events.map((ev) => (
                          <option key={ev.id} value={ev.id}>
                            {ev.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        disabled={awardSlots.length <= 1}
                        onClick={() => removeAwardSlot(idx)}
                        title="Remove awarding slot"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-35 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div>
                      <label className="block label-caps text-[#565A70] mb-1">Date</label>
                      <input
                        type="date"
                        min={tStart}
                        max={tEnd}
                        value={slot.date || tEnd || tStart}
                        onChange={(e) => updateAwardSlot(idx, { date: e.target.value })}
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block label-caps text-[#565A70] mb-1">Time</label>
                      <input
                        type="time"
                        value={slot.time}
                        onChange={(e) => updateAwardSlot(idx, { time: e.target.value })}
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-xs font-mono-num bg-white"
                      />
                    </div>
                    <div>
                      <label className="block label-caps text-[#565A70] mb-1">Minutes</label>
                      <input
                        type="number"
                        min={5}
                        value={slot.durationMin}
                        onChange={(e) =>
                          updateAwardSlot(idx, { durationMin: Number(e.target.value) })
                        }
                        className="h-9 w-full rounded-full border border-[#CBE9D3] px-3 text-xs font-mono-num bg-white"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-6 text-sm font-medium pt-1">
          <label className="inline-flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={allowMulti}
              onChange={(e) => setAllowMulti(e.target.checked)}
              className="h-4 w-4 accent-[#127475]"
            />
            Allow players in multiple categories
          </label>
        </div>
      </form>

      {/* Courts & Scoring Formats */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-[28px] bg-[#272838] text-white p-7 space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Courts <span className="font-serif-accent text-[#E4FF1A]">({courts.length})</span>
            </h3>
            <span className="label-caps text-[#B1E4E3]">Venue Map</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newCourtName}
              onChange={(e) => setNewCourtName(e.target.value)}
              placeholder="Court 1"
              className="flex-1 h-10 rounded-full bg-[#1B1C28] border border-[#3B3C55] px-4 text-sm text-white placeholder:text-[#A9ABC2]"
            />
            <button
              type="button"
              onClick={addCourt}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Court
            </button>
          </div>
          <div className="divide-y divide-[#3B3C55]">
            {courts.map((c) => (
              <div key={c.id} className="py-3 flex items-center justify-between text-sm">
                <span className="font-semibold">{c.name}</span>
                <button
                  type="button"
                  onClick={() => toggleCourt(c.id, c.is_active)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold cursor-pointer ${
                    c.is_active
                      ? 'bg-[#B1E4E3] text-[#272838]'
                      : 'bg-red-500/20 text-red-300 border border-red-400/30'
                  }`}
                >
                  {c.is_active ? 'Active' : 'Closed'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[28px] bg-[#E4FFE6] p-7 border border-[#CBE9D3] space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Scoring <span className="font-serif-accent">formats</span>
            </h3>
            <span className="label-caps text-[#127475]">Rulesets</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <input
              type="text"
              value={fmtName}
              onChange={(e) => setFmtName(e.target.value)}
              placeholder="Format Name"
              className="col-span-2 h-10 rounded-full border border-[#CBE9D3] bg-white px-4 text-xs"
            />
            <select
              value={fmtType}
              onChange={(e) => setFmtType(e.target.value as ScoringType)}
              className="h-10 rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
            >
              <option value="Side-out">Side-out</option>
              <option value="Rally">Rally</option>
            </select>
            <input
              type="number"
              value={fmtTarget}
              onChange={(e) => setFmtTarget(Number(e.target.value))}
              title="Target Score"
              className="h-10 rounded-full border border-[#CBE9D3] bg-white px-3 text-xs font-mono-num"
            />
            <button
              type="button"
              onClick={addMatchFormat}
              className="h-10 rounded-full bg-[#272838] text-xs font-semibold text-[#E4FF1A] cursor-pointer"
            >
              Add
            </button>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-medium">
            <label className="flex items-center gap-2">
              <span className="label-caps text-[#565A70]">Win By</span>
              <input
                type="number"
                value={fmtWinBy}
                onChange={(e) => setFmtWinBy(Number(e.target.value))}
                className="w-16 h-8 rounded-full border border-[#CBE9D3] bg-white px-3 font-mono-num"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="label-caps text-[#565A70]">Best Of</span>
              <select
                value={fmtBestOf}
                onChange={(e) => setFmtBestOf(Number(e.target.value))}
                className="h-8 rounded-full border border-[#CBE9D3] px-3 bg-white"
              >
                <option value={1}>1 Game</option>
                <option value={3}>3 Games</option>
                <option value={5}>5 Games</option>
              </select>
            </label>
          </div>
          <div className="divide-y divide-[#CBE9D3] text-xs">
            {matchFormats.map((f) => (
              <div key={f.id} className="py-2.5 flex justify-between items-center gap-3">
                <span className="font-semibold text-[#272838]">{f.name}</span>
                <span className="font-mono-num text-[#127475] font-medium">
                  {f.scoring_type} to {f.target_score} · Win by {f.win_by} · Bo{f.best_of}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Categories, Divisions, Age Brackets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-[24px] bg-white p-6 border border-[#CBE9D3] space-y-4">
          <h3 className="font-display text-xl font-semibold tracking-[-0.03em]">Categories</h3>
          <div className="space-y-2">
            <input
              type="text"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="e.g. Mixed Doubles"
              className="h-9 w-full rounded-full border border-[#CBE9D3] px-4 text-xs"
            />
            <div className="flex gap-2">
              <select
                value={newCatPlay}
                onChange={(e) => setNewCatPlay(e.target.value as PlayType)}
                className="flex-1 h-9 rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
              >
                <option value="Doubles">Doubles</option>
                <option value="Singles">Singles</option>
              </select>
              <select
                value={newCatGender}
                onChange={(e) => setNewCatGender(e.target.value as GenderRule)}
                className="flex-1 h-9 rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
              >
                <option value="Mixed">Mixed</option>
                <option value="Men">Men</option>
                <option value="Women">Women</option>
                <option value="Open">Open</option>
              </select>
              <button
                type="button"
                onClick={addCategory}
                className="h-9 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                Add
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#CBE9D3] text-xs">
            {categories.map((c) => (
              <div key={c.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{c.name}</div>
                  <div className="text-[11px] text-[#565A70]">
                    {c.play_type} · {c.gender_rule}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => deleteCategory(c.id)}
                  title="Delete category"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[24px] bg-white p-6 border border-[#CBE9D3] space-y-4">
          <h3 className="font-display text-xl font-semibold tracking-[-0.03em]">Skill Divisions</h3>
          <div className="space-y-2">
            <input
              type="text"
              value={newDivName}
              onChange={(e) => setNewDivName(e.target.value)}
              placeholder="e.g. Intermediate 3.5"
              className="h-9 w-full rounded-full border border-[#CBE9D3] px-4 text-xs"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={newDivNotes}
                onChange={(e) => setNewDivNotes(e.target.value)}
                placeholder="Eligibility notes"
                className="flex-1 h-9 rounded-full border border-[#CBE9D3] px-4 text-xs"
              />
              <button
                type="button"
                onClick={addDivision}
                className="h-9 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                Add
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#CBE9D3] text-xs">
            {divisions.map((d) => (
              <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{d.name}</div>
                  <div className="text-[11px] text-[#565A70] truncate">
                    {d.eligibility_notes || 'Open'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => deleteDivision(d.id)}
                  title="Delete division"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[24px] bg-white p-6 border border-[#CBE9D3] space-y-4">
          <h3 className="font-display text-xl font-semibold tracking-[-0.03em]">Age Brackets</h3>
          <div className="space-y-2">
            <input
              type="text"
              value={newBracketName}
              onChange={(e) => setNewBracketName(e.target.value)}
              placeholder="e.g. 18+ or Open"
              className="h-9 w-full rounded-full border border-[#CBE9D3] px-4 text-xs"
            />
            <div className="flex gap-2">
              <input
                type="number"
                value={newBracketMin}
                onChange={(e) => setNewBracketMin(e.target.value)}
                placeholder="Min age"
                className="w-20 h-9 rounded-full border border-[#CBE9D3] px-3 text-xs"
              />
              <input
                type="number"
                value={newBracketMax}
                onChange={(e) => setNewBracketMax(e.target.value)}
                placeholder="Max age"
                className="w-20 h-9 rounded-full border border-[#CBE9D3] px-3 text-xs"
              />
              <button
                type="button"
                onClick={addAgeBracket}
                className="flex-1 h-9 rounded-full bg-[#272838] px-3 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                Add
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#CBE9D3] text-xs">
            {ageBrackets.map((a) => (
              <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold">{a.name}</span>{' '}
                  <span className="font-mono-num text-[#565A70]">
                    ({a.min_age ?? '0'}–{a.max_age ?? '99'})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteAgeBracket(a.id)}
                  title="Delete age bracket"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Playable Events Builder */}
      <div className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-6">
        <div>
          <div className="label-caps text-[#127475]">Competitions</div>
          <h3 className="font-display text-3xl font-semibold tracking-[-0.04em] mt-1">
            Playable <span className="font-serif-accent">events</span> matrix
          </h3>
          <p className="text-xs text-[#565A70] mt-1">
            Combine Category + Division + Age Bracket into playable competitions. Pools and
            qualifiers are balanced automatically based on entry count, and calendar colors assign
            automatically.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Category</label>
            <select
              value={evCatId}
              onChange={(e) => setEvCatId(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Division</label>
            <select
              value={evDivId}
              onChange={(e) => setEvDivId(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block label-caps text-[#565A70] mb-1.5">Bracket</label>
            <select
              value={evAgeId}
              onChange={(e) => setEvAgeId(e.target.value)}
              className="h-10 w-full rounded-full border border-[#CBE9D3] px-3 text-xs bg-white"
            >
              {ageBrackets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={addEvent}
            className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            Create Event
          </button>
        </div>

        <div className="flex flex-wrap gap-5 text-xs font-medium items-center">
          <label className="flex items-center gap-2">
            <span className="label-caps text-[#565A70]">Scoring Format</span>
            <select
              value={evFmtId}
              onChange={(e) => {
                const nextId = e.target.value;
                setEvFmtId(nextId);
                setEvMinutes(getAutoMatchMinutes(nextId));
              }}
              className="h-9 rounded-full border border-[#CBE9D3] px-3 bg-white"
            >
              {matchFormats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="label-caps text-[#565A70]">Max Entries</span>
            <input
              type="number"
              min={2}
              value={evMaxEntries}
              onChange={(e) => setEvMaxEntries(Number(e.target.value))}
              className="w-16 h-9 rounded-full border border-[#CBE9D3] px-3 font-mono-num"
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="label-caps text-[#565A70]">Min / Game</span>
            <input
              type="number"
              min={5}
              value={evMinutes}
              onChange={(e) => setEvMinutes(Number(e.target.value))}
              className="w-16 h-9 rounded-full border border-[#CBE9D3] px-3 font-mono-num"
            />
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={evBronze}
              onChange={(e) => setEvBronze(e.target.checked)}
              className="h-4 w-4 accent-[#127475]"
            />
            Include Bronze Match
          </label>
          <span className="inline-flex items-center gap-2 rounded-full bg-[#E4FFE6] px-3.5 py-1.5 border border-[#CBE9D3] text-[11px] font-semibold text-[#127475]">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: getNextAutoColor() }}
            />
            Auto pools &amp; color
          </span>
        </div>

        <div className="overflow-x-auto rounded-[18px] border border-[#CBE9D3]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#E4FFE6]/60 border-b border-[#CBE9D3] label-caps text-[#565A70]">
              <tr>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-3">Format</th>
                <th className="py-3 px-3">Max Entries</th>
                <th className="py-3 px-3">Min / Match</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBE9D3]">
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-3 px-4 font-semibold flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => cycleEventColor(ev.id, ev.calendar_color)}
                      title="Click to switch event color"
                      className="inline-block h-3.5 w-3.5 rounded-full shrink-0 ring-2 ring-white shadow-sm cursor-pointer transition-transform hover:scale-110"
                      style={{ backgroundColor: ev.calendar_color }}
                    />
                    <span>{ev.label}</span>
                  </td>
                  <td className="py-3 px-3">{ev.match_format?.name ?? 'Default 11'}</td>
                  <td className="py-3 px-3 font-mono-num">{ev.max_entries}</td>
                  <td className="py-3 px-3">
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="number"
                        min={5}
                        defaultValue={ev.estimated_match_minutes}
                        onBlur={(e) => {
                          const next = Number(e.target.value);
                          if (next >= 5 && next !== ev.estimated_match_minutes) {
                            updateEventMinutes(ev.id, next);
                          }
                        }}
                        className="w-16 h-8 rounded-full border border-[#CBE9D3] px-2.5 text-xs font-mono-num bg-white"
                      />
                      <span className="text-[#565A70]">min</span>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => deleteEvent(ev.id)}
                      className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer font-medium"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
