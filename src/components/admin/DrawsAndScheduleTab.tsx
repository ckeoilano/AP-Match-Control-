import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Play,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  buildAutoPoolsForEntries,
  buildDrawMatches,
  buildPoolsForEntries,
  computeAutoPoolPlan,
  resolveDefaultPoolRrLegs,
} from '../../lib/tournamentEngine';
import { clearEventProgressArtifacts } from '../../lib/resetMatchProgress';
import { supabase } from '../../lib/supabase';
import type { HydratedEntry } from '../../types/database';
import { EntryPlayers } from '../MatchupDisplay';
import { PlayoffBracketTree } from '../PlayoffBracketTree';
import { RoundRobinPoolMatchups } from '../RoundRobinPoolMatchups';

export const DrawsAndScheduleTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    events,
    matchFormats,
    entries,
    pools,
    poolEntries,
    matches,
    refreshActiveTournament,
    notifyTournamentReset,
    logActivity,
  } = useTournament();

  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [poolRrLegs, setPoolRrLegs] = useState<Record<string, 1 | 2>>({});
  const [openMoveMenuId, setOpenMoveMenuId] = useState<string | null>(null);
  const [movingEntryId, setMovingEntryId] = useState<string | null>(null);
  const [dirtyMatchEventIds, setDirtyMatchEventIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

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

  const rrStorageKey = activeTournament ? `arenapro_pool_rr_${activeTournament.id}` : '';

  useEffect(() => {
    if (!rrStorageKey) return;
    try {
      const saved = localStorage.getItem(rrStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, 1 | 2>;
        setPoolRrLegs(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [rrStorageKey]);

  const inferredPoolLegs = useMemo(() => {
    const map: Record<string, 1 | 2> = {};
    for (const p of pools) {
      const pMatches = matches.filter((m) => m.pool_id === p.id && m.stage === 'Round Robin');
      if (pMatches.length === 0) continue;
      const pairCounts = new Map<string, number>();
      let hasDouble = false;
      for (const m of pMatches) {
        const a = m.participantA?.entry_id;
        const b = m.participantB?.entry_id;
        if (!a || !b) continue;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        const next = (pairCounts.get(key) ?? 0) + 1;
        pairCounts.set(key, next);
        if (next >= 2) {
          hasDouble = true;
          break;
        }
      }
      if (hasDouble) map[p.id] = 2;
    }
    return map;
  }, [pools, matches]);

  const defaultRrLegsByPoolId = useMemo(() => {
    const map: Record<string, 1 | 2> = {};
    for (const ev of events) {
      const evPools = pools
        .filter((p) => p.event_id === ev.id)
        .sort((a, b) => a.display_order - b.display_order);
      if (evPools.length === 0) continue;
      const sizes = evPools.map(
        (p) => poolEntries.filter((pe) => pe.pool_id === p.id).length
      );
      const defaults = resolveDefaultPoolRrLegs(sizes);
      evPools.forEach((p, idx) => {
        map[p.id] = defaults[idx] ?? 1;
      });
    }
    return map;
  }, [events, pools, poolEntries]);

  const getPoolRrLegs = (poolId: string): 1 | 2 =>
    poolRrLegs[poolId] ?? inferredPoolLegs[poolId] ?? defaultRrLegsByPoolId[poolId] ?? 1;

  const setSinglePoolRrLegs = (poolId: string, eventId: string, legs: 1 | 2) => {
    setPoolRrLegs((prev) => {
      const next = { ...prev, [poolId]: legs };
      if (rrStorageKey) {
        try {
          localStorage.setItem(rrStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
    if (matches.some((m) => m.event_id === eventId)) {
      setDirtyMatchEventIds((prev) => ({ ...prev, [eventId]: true }));
    }
  };

  if (!activeTournament) return null;

  const deleteMatchDependents = async (matchIdsToClear: string[]): Promise<string[]> => {
    const chunkSize = 80;
    const assignedUmpireIds: string[] = [];
    for (let i = 0; i < matchIdsToClear.length; i += chunkSize) {
      const slice = matchIdsToClear.slice(i, i + chunkSize);
      const { data: umpireRows } = await supabase
        .from('match_umpires')
        .select('umpire_id')
        .in('match_id', slice);
      for (const row of (umpireRows as Array<{ umpire_id: string }>) ?? []) {
        if (row.umpire_id) assignedUmpireIds.push(row.umpire_id);
      }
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
    return assignedUmpireIds;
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

    let assignedUmpireIds: string[] = [];
    if (oldMatchIds.length > 0) {
      assignedUmpireIds = await deleteMatchDependents(oldMatchIds);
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

    await clearEventProgressArtifacts({
      tournamentId: activeTournament.id,
      eventIds: targetIds,
      matchIds: oldMatchIds,
      assignedUmpireIds,
    });
    notifyTournamentReset();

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

    await clearEventProgressArtifacts({
      tournamentId: activeTournament.id,
      matchIds: oldMatchIds,
    });
    notifyTournamentReset();

    return { ok: true, clearedPools: oldPoolIds.length, clearedMatches: oldMatchIds.length };
  };

  const clearMatchesOnlyForEventIds = async (
    targetIds: string[]
  ): Promise<{ ok: true; clearedMatches: number } | { ok: false; error: string }> => {
    const { data: dbMatches } = await supabase
      .from('matches')
      .select('id')
      .in('event_id', targetIds);
    const oldMatchIds = ((dbMatches as Array<{ id: string }>) ?? []).map((m) => m.id);

    let assignedUmpireIds: string[] = [];
    if (oldMatchIds.length > 0) {
      assignedUmpireIds = await deleteMatchDependents(oldMatchIds);
    }

    const { error: delMatchesErr } = await supabase
      .from('matches')
      .delete()
      .in('event_id', targetIds);
    if (delMatchesErr) {
      return { ok: false, error: `Unable to clear previous matches: ${delMatchesErr.message}` };
    }

    await clearEventProgressArtifacts({
      tournamentId: activeTournament.id,
      eventIds: targetIds,
      matchIds: oldMatchIds,
      assignedUmpireIds,
    });
    notifyTournamentReset();

    return { ok: true, clearedMatches: oldMatchIds.length };
  };

  // Step 1: Generate pools & assign entries ONLY (matches are generated separately in Step 2)
  const handleGeneratePools = async (
    targetEvents: typeof events = displayedEvents,
    poolCountOverrideByEvent?: Record<string, number>
  ) => {
    if (targetEvents.length === 0) return;

    const readyEvents = targetEvents.filter(
      (ev) => entries.filter((e) => e.event_id === ev.id && e.status === 'Approved').length >= 2
    );
    const skippedCount = targetEvents.length - readyEvents.length;

    if (readyEvents.length === 0) {
      setNotice('Need at least 2 approved entries in an event to generate pools.');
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

      let totalPoolsCreated = 0;
      const nextPoolRrDefaults: Record<string, 1 | 2> = {};

      for (const ev of readyEvents) {
        const evEntries = entries.filter(
          (e) => e.event_id === ev.id && e.status === 'Approved'
        );
        const requestedCount = poolCountOverrideByEvent?.[ev.id];
        const poolPlan =
          typeof requestedCount === 'number' && requestedCount >= 1
            ? buildPoolsForEntries(evEntries, undefined, requestedCount)
            : buildAutoPoolsForEntries(evEntries);
        const defaultLegsForPlan = resolveDefaultPoolRrLegs(
          poolPlan.map((plan) => plan.entries.length)
        );

        for (let pIdx = 0; pIdx < poolPlan.length; pIdx++) {
          const p = poolPlan[pIdx];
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
            setNotice(
              `Failed to create ${p.poolName} for ${ev.label}: ${poolErr?.message ?? 'Unknown error'}`
            );
            setBusy(false);
            return;
          }

          totalPoolsCreated++;
          nextPoolRrDefaults[poolRow.id] = defaultLegsForPlan[pIdx] ?? 1;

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

        await supabase.from('events').update({ status: 'Setup' }).eq('id', ev.id);
      }

      const removedPoolIds = new Set(
        pools.filter((p) => targetIds.includes(p.event_id)).map((p) => p.id)
      );
      setPoolRrLegs((prev) => {
        const next: Record<string, 1 | 2> = {};
        Object.entries(prev).forEach(([k, v]) => {
          if (!removedPoolIds.has(k)) next[k] = v;
        });
        Object.assign(next, nextPoolRrDefaults);
        if (rrStorageKey) {
          try {
            localStorage.setItem(rrStorageKey, JSON.stringify(next));
          } catch {
            // ignore storage errors
          }
        }
        return next;
      });

      setDirtyMatchEventIds((prev) => {
        const next = { ...prev };
        for (const id of targetIds) delete next[id];
        return next;
      });

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'GENERATE_POOLS',
        entityType: 'events',
        entityId: readyEvents.length === 1 ? readyEvents[0].id : activeTournament.id,
        newData: {
          events: readyEvents.map((e) => e.label),
          pools: totalPoolsCreated,
        },
      });

      const skipText =
        skippedCount > 0 ? ` (${skippedCount} event with <2 entries skipped)` : '';
      setNotice(
        `Generated ${totalPoolsCreated} pool(s) across ${readyEvents.length} event(s). Adjust pool assignments or Single/Double RR, then generate matches.${skipText}`
      );
      await refreshActiveTournament();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to generate pools.');
    } finally {
      setBusy(false);
    }
  };

  // Step 2: Generate matches from existing pools using each pool's Single RR (1x) or Double RR (2x) setting
  const handleGenerateMatches = async (targetEvents: typeof events = displayedEvents) => {
    const eventsWithPools = targetEvents.filter((ev) =>
      pools.some((p) => p.event_id === ev.id)
    );
    if (eventsWithPools.length === 0) {
      setNotice('Generate pools first before generating matches.');
      return;
    }

    setBusy(true);
    setNotice(null);

    try {
      const targetIds = eventsWithPools.map((e) => e.id);
      const cleared = await clearMatchesOnlyForEventIds(targetIds);
      if (!cleared.ok) {
        setNotice(cleared.error);
        setBusy(false);
        return;
      }

      const entryById = new Map<string, HydratedEntry>(entries.map((e) => [e.id, e]));

      let nextMatchNum =
        matches
          .filter((m) => !targetIds.includes(m.event_id))
          .reduce((max, m) => Math.max(max, m.match_number), 0) + 1;

      let totalMatchesCreated = 0;
      const bo5Cache = new Map<string, string>();
      const singleGameCache = new Map<string, string>();

      const resolveBestOf5FormatId = async (ev: (typeof eventsWithPools)[number]): Promise<string | null> => {
        if (ev.match_format?.best_of === 5) return ev.match_format.id;
        const baseType = ev.match_format?.scoring_type ?? 'Side-out';
        const baseTarget = ev.match_format?.target_score ?? 11;
        const baseWinBy = ev.match_format?.win_by ?? 2;
        const baseCap = ev.match_format?.score_cap ?? 15;
        const key = `${baseType}|${baseTarget}|${baseWinBy}|${baseCap}`;
        if (bo5Cache.has(key)) return bo5Cache.get(key)!;

        const existingExact = matchFormats.find(
          (f) =>
            f.best_of === 5 &&
            f.scoring_type === baseType &&
            f.target_score === baseTarget &&
            f.win_by === baseWinBy
        );
        if (existingExact) {
          bo5Cache.set(key, existingExact.id);
          return existingExact.id;
        }

        const { data: createdFmt } = await supabase
          .from('match_formats')
          .insert({
            tournament_id: activeTournament.id,
            name: `${baseType} to ${baseTarget} (Best of 5)`,
            scoring_type: baseType,
            target_score: baseTarget,
            win_by: baseWinBy,
            score_cap: baseCap,
            best_of: 5,
          })
          .select('id')
          .single();

        if (createdFmt?.id) {
          bo5Cache.set(key, createdFmt.id);
          return createdFmt.id;
        }
        return ev.match_format_id ?? null;
      };

      const resolveSingleGameFormatId = async (
        ev: (typeof eventsWithPools)[number]
      ): Promise<string | null> => {
        if ((ev.match_format?.best_of ?? 1) === 1) return ev.match_format_id ?? null;
        const baseType = ev.match_format?.scoring_type ?? 'Side-out';
        const baseTarget = ev.match_format?.target_score ?? 11;
        const baseWinBy = ev.match_format?.win_by ?? 2;
        const baseCap = ev.match_format?.score_cap ?? 15;
        const key = `${baseType}|${baseTarget}|${baseWinBy}|${baseCap}`;
        if (singleGameCache.has(key)) return singleGameCache.get(key)!;

        const existingExact = matchFormats.find(
          (f) =>
            f.best_of === 1 &&
            f.scoring_type === baseType &&
            f.target_score === baseTarget &&
            f.win_by === baseWinBy
        );
        if (existingExact) {
          singleGameCache.set(key, existingExact.id);
          return existingExact.id;
        }

        const { data: createdFmt } = await supabase
          .from('match_formats')
          .insert({
            tournament_id: activeTournament.id,
            name: `${baseType} to ${baseTarget} (Single Game)`,
            scoring_type: baseType,
            target_score: baseTarget,
            win_by: baseWinBy,
            score_cap: baseCap,
            best_of: 1,
          })
          .select('id')
          .single();

        if (createdFmt?.id) {
          singleGameCache.set(key, createdFmt.id);
          return createdFmt.id;
        }
        return ev.match_format_id ?? null;
      };

      for (const ev of eventsWithPools) {
        const evPools = pools
          .filter((p) => p.event_id === ev.id)
          .sort((a, b) => a.display_order - b.display_order);

        const poolPlans = evPools.map((p) => {
          const peList = poolEntries
            .filter((pe) => pe.pool_id === p.id)
            .sort((a, b) => a.position - b.position)
            .map((pe) => entryById.get(pe.entry_id))
            .filter((ent): ent is HydratedEntry => Boolean(ent));
          return {
            poolName: p.name,
            displayOrder: p.display_order,
            entries: peList,
          };
        });

        const totalPoolEntries = poolPlans.reduce((sum, p) => sum + p.entries.length, 0);
        if (totalPoolEntries < 2) continue;

        const qualifiersPerPool =
          evPools.length === 1
            ? Math.min(totalPoolEntries, totalPoolEntries >= 4 ? 4 : 2)
            : Math.max(1, Math.ceil(Math.min(4, totalPoolEntries) / evPools.length));
        const legsPerPool = evPools.map((p) => getPoolRrLegs(p.id));

        const specs = buildDrawMatches(
          poolPlans,
          qualifiersPerPool,
          ev.has_bronze_match,
          nextMatchNum,
          legsPerPool
        );
        nextMatchNum += specs.length;

        const tempToRealMatchId = new Map<string, string>();
        for (const spec of specs) {
          const realPoolId = spec.poolIndex !== null ? evPools[spec.poolIndex]?.id ?? null : null;
          const matchFormatId =
            spec.recommendedBestOf === 5
              ? await resolveBestOf5FormatId(ev)
              : spec.recommendedBestOf === 1
                ? await resolveSingleGameFormatId(ev)
                : (ev.match_format_id ?? null);
          const { data: matchRow, error: matchErr } = await supabase
            .from('matches')
            .insert({
              tournament_id: activeTournament.id,
              event_id: ev.id,
              pool_id: realPoolId,
              stage: spec.stage,
              round_number: spec.roundNumber,
              match_number: spec.matchNumber,
              match_format_id: matchFormatId,
              status: 'Upcoming',
              version: 1,
            })
            .select('id')
            .single();

          if (matchErr || !matchRow?.id) {
            await clearMatchesOnlyForEventIds(targetIds);
            setNotice(
              `Failed to create match #${spec.matchNumber}: ${matchErr?.message ?? 'Unknown error'}`
            );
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
                ? evPools[item.s.sourcePoolIndex]?.id ?? null
                : null,
            source_rank: item.s.sourceRank ?? null,
            source_match_id: item.s.sourceMatchTempId
              ? tempToRealMatchId.get(item.s.sourceMatchTempId) ?? null
              : null,
          }));

          const { error: mpErr } = await supabase.from('match_participants').insert(partRows);
          if (mpErr) {
            await clearMatchesOnlyForEventIds(targetIds);
            setNotice(`Failed to link participants for match #${spec.matchNumber}: ${mpErr.message}`);
            setBusy(false);
            return;
          }
        }

        await supabase.from('events').update({ status: 'Draw Ready' }).eq('id', ev.id);
      }

      setDirtyMatchEventIds((prev) => {
        const next = { ...prev };
        targetIds.forEach((id) => delete next[id]);
        return next;
      });

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: eventsWithPools.length > 1 ? 'GENERATE_ALL_MATCHES' : 'GENERATE_MATCHES',
        entityType: 'events',
        entityId: eventsWithPools.length === 1 ? eventsWithPools[0].id : activeTournament.id,
        newData: {
          events: eventsWithPools.map((e) => e.label),
          matches: totalMatchesCreated,
        },
      });

      setNotice(
        `Generated ${totalMatchesCreated} match(es) across ${eventsWithPools.length} event(s) using each pool's RR setting.`
      );
      await refreshActiveTournament();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to generate matches.');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveEntryPool = async (
    poolEntryId: string,
    newPoolId: string,
    eventId: string,
    currentPoolId: string
  ) => {
    setOpenMoveMenuId(null);
    if (newPoolId === currentPoolId || movingEntryId) return;

    const sourcePool = pools.find((p) => p.id === currentPoolId);
    const targetPool = pools.find((p) => p.id === newPoolId);
    const sourcePoolName = sourcePool?.name ?? 'current pool';
    const targetPoolName = targetPool?.name ?? 'target pool';
    const localMovingRow = poolEntries.find((pe) => pe.id === poolEntryId);
    const movingEntryObj = localMovingRow
      ? entries.find((e) => e.id === localMovingRow.entry_id)
      : undefined;
    const entryLabel = movingEntryObj?.label || 'Entry';

    setMovingEntryId(poolEntryId);
    setNotice(null);

    try {
      // Fetch fresh rows for both pools so rapid transfers never collide on stale state.
      const { data: latestRows, error: fetchErr } = await supabase
        .from('pool_entries')
        .select('id, pool_id, entry_id, position')
        .in('pool_id', [newPoolId, currentPoolId]);

      if (fetchErr) {
        setNotice(`Could not load pools to move ${entryLabel}: ${fetchErr.message}`);
        return;
      }

      const rows = (latestRows ?? []) as Array<{
        id: string;
        pool_id: string;
        entry_id: string;
        position: number;
      }>;
      const sourceRows = rows.filter((row) => row.pool_id === currentPoolId);
      const targetRows = rows.filter((row) => row.pool_id === newPoolId);
      const movingRow = sourceRows.find((row) => row.id === poolEntryId) ?? localMovingRow;

      if (!movingRow) {
        setNotice(`${entryLabel} is no longer in ${sourcePoolName}. Refreshing draws.`);
        await refreshActiveTournament();
        return;
      }

      if (targetRows.some((row) => row.entry_id === movingRow.entry_id && row.id !== poolEntryId)) {
        setNotice(`${entryLabel} is already in ${targetPoolName}.`);
        return;
      }

      const maxTargetPos = targetRows.reduce(
        (max, row) => Math.max(max, Number(row.position) || 0),
        0
      );
      const nextPos = maxTargetPos + 1;

      let { error: updateErr } = await supabase
        .from('pool_entries')
        .update({ pool_id: newPoolId, position: nextPos })
        .eq('id', poolEntryId);

      // Retry once with a fresh higher position if a concurrent update hit a position unique key.
      if (
        updateErr &&
        (updateErr.code === '23505' || /position|unique|duplicate/i.test(updateErr.message)) &&
        !/entry_id/i.test(updateErr.message)
      ) {
        const { data: refreshedTarget } = await supabase
          .from('pool_entries')
          .select('position')
          .eq('pool_id', newPoolId);
        const refreshedMax = ((refreshedTarget ?? []) as Array<{ position: number }>).reduce(
          (max, row) => Math.max(max, Number(row.position) || 0),
          nextPos
        );
        const retryResult = await supabase
          .from('pool_entries')
          .update({ pool_id: newPoolId, position: refreshedMax + 1 })
          .eq('id', poolEntryId);
        updateErr = retryResult.error;
      }

      if (updateErr) {
        setNotice(`Could not move ${entryLabel} to ${targetPoolName}: ${updateErr.message}`);
        return;
      }

      // Compact remaining source pool positions sequentially (1..N) to eliminate gaps.
      const remainingSource = sourceRows
        .filter((row) => row.id !== poolEntryId)
        .sort(
          (a, b) => (Number(a.position) || 0) - (Number(b.position) || 0) || a.id.localeCompare(b.id)
        );

      const seenSourcePositions = new Set<number>();
      const hasDuplicates = remainingSource.some((row) => {
        const pos = Number(row.position);
        if (seenSourcePositions.has(pos)) return true;
        seenSourcePositions.add(pos);
        return false;
      });
      const needsTempBump =
        hasDuplicates || remainingSource.some((row, idx) => Number(row.position) < idx + 1);

      if (needsTempBump) {
        const bumpBase =
          remainingSource.reduce((max, row) => Math.max(max, Number(row.position) || 0), 0) + 100;
        for (let i = 0; i < remainingSource.length; i++) {
          await supabase
            .from('pool_entries')
            .update({ position: bumpBase + i + 1 })
            .eq('id', remainingSource[i].id);
        }
        for (let i = 0; i < remainingSource.length; i++) {
          await supabase
            .from('pool_entries')
            .update({ position: i + 1 })
            .eq('id', remainingSource[i].id);
        }
      } else {
        for (let i = 0; i < remainingSource.length; i++) {
          const expectedPos = i + 1;
          if (Number(remainingSource[i].position) !== expectedPos) {
            await supabase
              .from('pool_entries')
              .update({ position: expectedPos })
              .eq('id', remainingSource[i].id);
          }
        }
      }

      const hasMatches = matches.some((m) => m.event_id === eventId);
      if (hasMatches) {
        setDirtyMatchEventIds((prev) => ({ ...prev, [eventId]: true }));
      }
      setNotice(
        `Moved ${entryLabel} from ${sourcePoolName} to ${targetPoolName}.${
          hasMatches ? ' Click Update Matches to refresh fixtures.' : ''
        }`
      );
      await refreshActiveTournament();
    } catch (err) {
      setNotice(
        `Could not move ${entryLabel} to ${targetPoolName}: ${
          err instanceof Error ? err.message : 'Unexpected error'
        }`
      );
    } finally {
      setMovingEntryId(null);
    }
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

  return (
    <div className="space-y-4">
      {notice && (
        <div className="no-print rounded-[16px] bg-[#127475] px-4 py-2.5 text-xs font-semibold text-white flex justify-between items-center">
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

      {/* Section 1: Pools & Matches */}
      <section className="no-print rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-4">
        {(() => {
          const hasPoolsInScope = displayedEvents.some((ev) =>
            pools.some((p) => p.event_id === ev.id)
          );
          const hasMatchesInScope = displayedEvents.some((ev) =>
            matches.some((m) => m.event_id === ev.id)
          );
          const approvedInScope = isAllEvents
            ? entries.filter((e) => e.status === 'Approved').length
            : eventEntries.length;

          return (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
                  Pools &amp; Brackets
                </h2>
                <span className="text-xs text-[#565A70] tabular-nums">
                  {isAllEvents
                    ? `${events.length} divisions · ${approvedInScope} entries`
                    : activeEvent && approvedInScope >= 2
                      ? `${approvedInScope} entries · ${computeAutoPoolPlan(approvedInScope).description}`
                      : `${approvedInScope} entries`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Scope selector (form dropdown silhouette) */}
                <div className="relative">
                  <select
                    aria-label="Filter division"
                    value={isAllEvents ? 'all' : activeEvent?.id ?? ''}
                    onChange={(e) => setSelectedEventId(e.target.value)}
                    className="h-9 appearance-none rounded-[10px] border border-[#CBE9D3] bg-white pl-3 pr-8 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                  >
                    {events.length > 1 && (
                      <option value="all">All Divisions ({events.length})</option>
                    )}
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.label} ({entries.filter((x) => x.event_id === ev.id).length})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
                </div>

                {/* Step 1: Generate Pools */}
                <button
                  type="button"
                  disabled={busy || (!activeEvent && !isAllEvents)}
                  onClick={() => handleGeneratePools(displayedEvents)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 ${
                    !hasPoolsInScope
                      ? 'bg-[#E4FF1A] text-[#272838]'
                      : 'border border-[#272838] bg-white text-[#272838] hover:bg-[#E4FFE6]'
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  1. Generate Pools
                </button>

                {/* Step 2: Generate Matches */}
                <button
                  type="button"
                  disabled={busy || !hasPoolsInScope}
                  onClick={() => handleGenerateMatches(displayedEvents)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 ${
                    hasPoolsInScope
                      ? 'bg-[#E4FF1A] text-[#272838]'
                      : 'border border-[#CBE9D3] bg-[#F8FDF9] text-[#565A70]'
                  }`}
                >
                  <Play className="h-3.5 w-3.5" />
                  2. Generate Matches
                </button>

                {/* Secondary: Verify */}
                {(hasPoolsInScope || hasMatchesInScope) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      isAllEvents || !activeEvent
                        ? handleVerifyAllDraws()
                        : handleVerifyEventDraw(activeEvent.id, activeEvent.label)
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#272838] px-3.5 text-xs font-semibold text-[#E4FFE6] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#E4FF1A]" />
                    Verify
                  </button>
                )}

                {/* Tertiary Destructive: Clear */}
                {(hasPoolsInScope || hasMatchesInScope) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleClearLineups(displayedEvents, isAllEvents)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* Rendered Pools & Playoff Brackets per displayed event */}
        {(() => {
          const entryMap = new Map(entries.map((e) => [e.id, e]));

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
              <div className="rounded-[16px] bg-[#E4FFE6]/55 p-5 text-center text-xs text-[#565A70] border border-[#CBE9D3] space-y-2.5">
                {hasAnyTournamentDraws ? (
                  <>
                    <p>
                      {matches.length} match(es) and {pools.length} pool(s) exist in{' '}
                      {otherEventsWithDraws.length > 0
                        ? `${otherEventsWithDraws.length} other division(s).`
                        : 'other events.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {!isAllEvents && otherEventsWithDraws.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedEventId('all')}
                          className="inline-flex h-8 items-center rounded-[10px] bg-[#272838] px-3.5 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
                        >
                          Show All Divisions
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleClearLineups(events, true)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[#FCA5A5] bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Clear Tournament
                      </button>
                    </div>
                  </>
                ) : (
                  <p>
                    Run <strong>1. Generate Pools</strong> to balance teams into pools, then{' '}
                    <strong>2. Generate Matches</strong>.
                  </p>
                )}
              </div>
            );
          }

          return (
            <div className="space-y-3.5">
              {eventsWithDraws.map((ev) => {
                const evPools = pools
                  .filter((p) => p.event_id === ev.id)
                  .sort((a, b) => a.display_order - b.display_order || a.name.localeCompare(b.name));
                const evMatches = matches
                  .filter((m) => m.event_id === ev.id)
                  .sort((a, b) => a.match_number - b.match_number);
                const rrMatches = evMatches.filter((m) => m.stage === 'Round Robin');
                const playoffMatches = evMatches.filter((m) => m.stage !== 'Round Robin');
                const isDirty = Boolean(dirtyMatchEventIds[ev.id]);
                const approvedCount = entries.filter(
                  (e) => e.event_id === ev.id && e.status === 'Approved'
                ).length;
                const maxPoolCount = Math.max(1, Math.min(8, approvedCount));
                const poolCountOptions = Array.from(
                  { length: maxPoolCount },
                  (_, idx) => idx + 1
                );

                return (
                  <div
                    key={ev.id}
                    className="rounded-[18px] border border-[#CBE9D3] p-3.5 sm:p-4 bg-[#FFFFFF] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#CBE9D3] pb-2.5">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full shrink-0 self-center"
                          style={{ backgroundColor: ev.calendar_color }}
                        />
                        <h3 className="font-display text-base sm:text-lg font-semibold tracking-[-0.02em] text-[#272838]">
                          {ev.label}
                        </h3>
                        <span className="text-xs text-[#565A70] tabular-nums">
                          {evPools.length} {evPools.length === 1 ? 'pool' : 'pools'} ·{' '}
                          {evMatches.length} matches · {ev.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {approvedCount >= 2 && (
                          <div className="relative">
                            <select
                              aria-label={`Pool count for ${ev.label}`}
                              disabled={busy}
                              value={evPools.length || 1}
                              onChange={(e) => {
                                const nextCount = Number(e.target.value);
                                if (nextCount >= 1 && nextCount !== evPools.length) {
                                  handleGeneratePools([ev], { [ev.id]: nextCount });
                                }
                              }}
                              className="h-8 appearance-none rounded-[10px] border border-[#CBE9D3] bg-white pl-2.5 pr-7 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer disabled:opacity-50"
                            >
                              {poolCountOptions.map((n) => (
                                <option key={n} value={n}>
                                  {n} {n === 1 ? 'Pool' : 'Pools'}
                                </option>
                              ))}
                            </select>
                            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-[#565A70]" />
                          </div>
                        )}
                        {evPools.length > 0 && (evMatches.length === 0 || isDirty) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleGenerateMatches([ev])}
                            className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3 text-xs font-semibold text-[#272838] whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            {evMatches.length === 0 ? 'Generate Matches' : 'Update Matches'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleVerifyEventDraw(ev.id, ev.label)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[#272838] px-3 text-xs font-semibold text-[#E4FF1A] whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {ev.status === 'Verified' ? 'Verified' : 'Verify'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleClearLineups([ev])}
                          className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[#FCA5A5] bg-white px-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Clear
                        </button>
                      </div>
                    </div>

                    {/* Pools with per-pool Single/Double RR toggle & interactive Move dropdown */}
                    {evPools.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {evPools.map((pool) => {
                          const items = poolEntries
                            .filter((pe) => pe.pool_id === pool.id)
                            .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
                          const rrLegs = getPoolRrLegs(pool.id);
                          return (
                            <div
                              key={pool.id}
                              className="rounded-[14px] border border-[#CBE9D3] p-3 bg-[#E4FFE6]/60 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <h4 className="font-display text-sm font-semibold tracking-[-0.02em] text-[#272838]">
                                    {pool.name}
                                  </h4>
                                  <span className="text-[11px] text-[#565A70] tabular-nums">
                                    {items.length} · {pool.verified_at ? 'Verified' : 'Draft'}
                                  </span>
                                </div>
                                {evPools.length === 1 && items.length === 2 ? (
                                  <span className="text-[11px] font-semibold text-[#127475] shrink-0">
                                    Best of 5 (3–5 games)
                                  </span>
                                ) : (
                                  <div
                                    role="group"
                                    aria-label={`${pool.name} round robin format`}
                                    className="inline-flex items-center rounded-[8px] border border-[#CBE9D3] bg-white p-0.5 shrink-0"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setSinglePoolRrLegs(pool.id, ev.id, 1)}
                                      className={`px-2 py-0.5 rounded-[6px] text-[10px] font-semibold cursor-pointer transition-colors ${
                                        rrLegs === 1
                                          ? 'bg-[#272838] text-[#E4FF1A]'
                                          : 'text-[#565A70] hover:text-[#272838]'
                                      }`}
                                    >
                                      1× Single
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setSinglePoolRrLegs(pool.id, ev.id, 2)}
                                      className={`px-2 py-0.5 rounded-[6px] text-[10px] font-semibold cursor-pointer transition-colors ${
                                        rrLegs === 2
                                          ? 'bg-[#272838] text-[#E4FF1A]'
                                          : 'text-[#565A70] hover:text-[#272838]'
                                      }`}
                                    >
                                      2× Double
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="divide-y divide-[#CBE9D3] text-xs">
                                {items.map((pe, peIdx) => {
                                  const ent = entryMap.get(pe.entry_id);
                                  const isMenuOpen = openMoveMenuId === pe.id;
                                  const isMoving = movingEntryId === pe.id;
                                  return (
                                    <div
                                      key={pe.id}
                                      className="py-1.5 flex items-center justify-between gap-2"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="font-mono-num text-[10px] text-[#565A70] w-4 shrink-0">
                                          {peIdx + 1}.
                                        </span>
                                        <EntryPlayers
                                          entry={ent}
                                          fallback={pe.entry_id}
                                          layout="stacked"
                                          className="text-xs font-semibold min-w-0"
                                        />
                                      </div>
                                      {evPools.length > 1 && (
                                        <div className="relative shrink-0">
                                          <button
                                            type="button"
                                            disabled={Boolean(movingEntryId)}
                                            onClick={() =>
                                              setOpenMoveMenuId((prev) =>
                                                prev === pe.id ? null : pe.id
                                              )
                                            }
                                            aria-expanded={isMenuOpen}
                                            className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-[#CBE9D3] bg-white px-2 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer disabled:opacity-50"
                                          >
                                            <span>{isMoving ? 'Moving…' : pool.name}</span>
                                            <ChevronDown className="h-3 w-3 text-[#565A70]" />
                                          </button>
                                          {isMenuOpen && (
                                            <>
                                              <div
                                                className="fixed inset-0 z-20"
                                                onClick={() => setOpenMoveMenuId(null)}
                                              />
                                              <div className="absolute right-0 top-full mt-1 z-30 min-w-[128px] rounded-[10px] border border-[#CBE9D3] bg-white p-1 shadow-lg">
                                                {evPools.map((targetPool) => {
                                                  const isCurrent = targetPool.id === pool.id;
                                                  return (
                                                    <button
                                                      key={targetPool.id}
                                                      type="button"
                                                      onClick={() =>
                                                        handleMoveEntryPool(
                                                          pe.id,
                                                          targetPool.id,
                                                          ev.id,
                                                          pool.id
                                                        )
                                                      }
                                                      className={`flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[11px] font-semibold cursor-pointer ${
                                                        isCurrent
                                                          ? 'bg-[#E4FFE6] text-[#127475]'
                                                          : 'text-[#272838] hover:bg-[#F4FAF5]'
                                                      }`}
                                                    >
                                                      <span>{targetPool.name}</span>
                                                      {isCurrent && (
                                                        <Check className="h-3 w-3 shrink-0" />
                                                      )}
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            </>
                                          )}
                                        </div>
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

                    {/* Pool Round Robin Matchups (separated per pool, displayed before Semifinals tree) */}
                    {rrMatches.length > 0 && (
                      <RoundRobinPoolMatchups
                        pools={evPools}
                        matches={rrMatches}
                        allMatches={evMatches}
                      />
                    )}

                    {/* Playoff Bracket Tree (Semifinals -> Gold & Bronze) */}
                    {playoffMatches.length > 0 && (
                      <PlayoffBracketTree
                        matches={playoffMatches}
                        pools={evPools}
                        allMatches={evMatches}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </section>
    </div>
  );
};
