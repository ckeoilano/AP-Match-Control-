import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  LayoutList,
  MapPin,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { EntryPlayers, resolveMatchSide } from '../components/MatchupDisplay';
import { PublicScheduleCalendar } from '../components/PublicScheduleCalendar';
import { useTournament } from '../contexts/TournamentContext';
import { evaluateBestOf5SeriesMatches } from '../lib/tournamentEngine';
import type { HydratedMatch } from '../types/database';

interface PublicSchedulePageProps {
  slug: string;
}

export const PublicSchedulePage: React.FC<PublicSchedulePageProps> = ({ slug }) => {
  const {
    activeTournament,
    loadingTournamentData,
    settings,
    events,
    categories,
    divisions,
    ageBrackets,
    courts,
    pools,
    matches,
    scheduleItems,
    scheduleBlocks,
    loadTournamentBySlug,
  } = useTournament();

  const [playerQuery, setPlayerQuery] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [divFilter, setDivFilter] = useState('all');
  const [ageFilter, setAgeFilter] = useState('all');
  const [courtFilter, setCourtFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [eventFilter, setEventFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);
  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);
  const courtMap = useMemo(() => new Map(courts.map((c) => [c.id, c])), [courts]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const scheduleItemByMatchId = useMemo(
    () => new Map(scheduleItems.map((si) => [si.match_id, si])),
    [scheduleItems]
  );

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

  // Narrow division options to divisions present in the chosen category
  const availableDivisions = useMemo(() => {
    if (catFilter === 'all') return divisions;
    const allowedDivIds = new Set(
      events.filter((ev) => ev.category_id === catFilter).map((ev) => ev.division_id)
    );
    return divisions.filter((d) => allowedDivIds.has(d.id));
  }, [catFilter, divisions, events]);

  const filteredMatches = useMemo(() => {
    const q = playerQuery.toLowerCase().trim();
    return matches.filter((m) => {
      if (m.status === 'Cancelled') return false;
      if (eventFilter !== 'all' && m.event_id !== eventFilter) return false;
      if (catFilter !== 'all' && m.event?.category_id !== catFilter) return false;
      if (divFilter !== 'all' && m.event?.division_id !== divFilter) return false;
      if (ageFilter !== 'all' && m.event?.age_bracket_id !== ageFilter) return false;
      if (courtFilter !== 'all') {
        const si = m.schedule_item ?? scheduleItemByMatchId.get(m.id);
        const resolvedCourtId = si?.court_id ?? m.court_id;
        if (resolvedCourtId !== courtFilter) return false;
      }
      if (statusFilter !== 'all') {
        if (statusFilter === 'Upcoming') {
          if (m.status !== 'Upcoming' && m.status !== 'Called' && m.status !== 'Delayed') {
            return false;
          }
        } else if (m.status !== statusFilter) {
          return false;
        }
      }
      if (q) {
        const aLabel = (m.participantA?.entry?.label ?? '').toLowerCase();
        const bLabel = (m.participantB?.entry?.label ?? '').toLowerCase();
        const aPlayers = (m.participantA?.entry?.players ?? [])
          .map((p) => `${p.first_name} ${p.last_name} ${p.display_name}`.toLowerCase())
          .join(' ');
        const bPlayers = (m.participantB?.entry?.players ?? [])
          .map((p) => `${p.first_name} ${p.last_name} ${p.display_name}`.toLowerCase())
          .join(' ');
        if (
          !aLabel.includes(q) &&
          !bLabel.includes(q) &&
          !aPlayers.includes(q) &&
          !bPlayers.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    matches,
    scheduleItemByMatchId,
    eventFilter,
    catFilter,
    divFilter,
    ageFilter,
    courtFilter,
    statusFilter,
    playerQuery,
  ]);

  const getMatchStartIso = (m: HydratedMatch) => {
    const si = m.schedule_item ?? scheduleItemByMatchId.get(m.id);
    return si?.planned_start_at || si?.estimated_start_at || null;
  };

  const sortedListMatches = useMemo(() => {
    return [...filteredMatches].sort((a, b) => {
      const aIso = getMatchStartIso(a);
      const bIso = getMatchStartIso(b);
      const aTime = aIso ? new Date(aIso).getTime() : Infinity;
      const bTime = bIso ? new Date(bIso).getTime() : Infinity;
      if (aTime !== bTime) return aTime - bTime;
      return a.match_number - b.match_number;
    });
  }, [filteredMatches, scheduleItemByMatchId]);

  const visibleAwardingBlocks = useMemo(() => {
    return scheduleBlocks
      .filter((b) => b.block_type === 'Awarding')
      .filter((b) => {
        if (!b.event_id) return true;
        const ev = eventMap.get(b.event_id);
        if (!ev) return true;
        if (eventFilter !== 'all' && b.event_id !== eventFilter) return false;
        if (catFilter !== 'all' && ev.category_id !== catFilter) return false;
        if (divFilter !== 'all' && ev.division_id !== divFilter) return false;
        if (ageFilter !== 'all' && ev.age_bracket_id !== ageFilter) return false;
        return true;
      })
      .slice()
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  }, [scheduleBlocks, eventMap, eventFilter, catFilter, divFilter, ageFilter]);

  const hasActiveFilters =
    Boolean(playerQuery.trim()) ||
    catFilter !== 'all' ||
    divFilter !== 'all' ||
    ageFilter !== 'all' ||
    courtFilter !== 'all' ||
    statusFilter !== 'all' ||
    eventFilter !== 'all';

  const clearFilters = () => {
    setPlayerQuery('');
    setCatFilter('all');
    setDivFilter('all');
    setAgeFilter('all');
    setCourtFilter('all');
    setStatusFilter('all');
    setEventFilter('all');
  };

  if (loadingTournamentData && !activeTournament) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838] p-4 sm:p-6">
        <div className="mx-auto max-w-[1180px] space-y-4">
          <div className="h-24 rounded-[20px] bg-[#E4FFE6]/60 border border-[#CBE9D3] animate-pulse" />
          <div className="h-96 rounded-[20px] bg-[#E4FFE6]/40 border border-[#CBE9D3] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!activeTournament) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838] flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-2">
          <h1 className="font-display text-3xl font-semibold tracking-[-0.03em]">
            Schedule not found
          </h1>
          <p className="text-sm text-[#565A70]">
            No active tournament matches{' '}
            <span className="font-mono-num font-semibold text-[#272838]">{slug}</span>.
          </p>
        </div>
      </div>
    );
  }

  const formatTime = (iso?: string | null) => {
    if (!iso) return 'TBD';
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: activeTournament.time_zone || undefined,
    });
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      timeZone: activeTournament.time_zone || undefined,
    });
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      {/* Minimal Schedule-Only Header — No admin/standings/bracket chrome */}
      <header className="mx-auto max-w-[1180px] px-4 pt-4">
        <div className="rounded-[20px] bg-[#272838] text-white px-5 py-4 border border-[#272838] flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
          <div className="space-y-1 min-w-0">
            <div className="label-caps text-[#E4FF1A]">Court Schedule</div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] truncate">
              {activeTournament.name}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#B1E4E3] shrink-0">
            {(activeTournament.venue_name || activeTournament.venue_address) && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                {activeTournament.venue_name || activeTournament.venue_address}
              </span>
            )}
            <span className="inline-flex items-center gap-1 font-mono-num">
              <Calendar className="h-3.5 w-3.5 shrink-0" />
              {activeTournament.start_date}
              {activeTournament.end_date && activeTournament.end_date !== activeTournament.start_date
                ? ` – ${activeTournament.end_date}`
                : ''}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-4 py-4 pb-12 space-y-3">
        {/* Compact Filter Bar */}
        <div className="rounded-[18px] bg-[#E4FFE6]/55 p-2.5 border border-[#CBE9D3] space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
              <input
                type="text"
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder="Find player or pair..."
                className="h-8 w-full rounded-full bg-white border border-[#CBE9D3] pl-8 pr-7 text-xs font-medium"
              />
              {playerQuery && (
                <button
                  type="button"
                  onClick={() => setPlayerQuery('')}
                  aria-label="Clear player search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#565A70] hover:text-[#272838] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {categories.length > 0 && (
              <select
                aria-label="Filter by category"
                value={catFilter}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCatFilter(nextCat);
                  setEventFilter('all');
                  if (nextCat !== 'all' && divFilter !== 'all') {
                    const stillValid = events.some(
                      (ev) => ev.category_id === nextCat && ev.division_id === divFilter
                    );
                    if (!stillValid) setDivFilter('all');
                  }
                }}
                className="h-8 rounded-full border border-[#CBE9D3] px-3 text-xs font-medium bg-white cursor-pointer"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            {availableDivisions.length > 0 && (
              <select
                aria-label="Filter by division"
                value={divFilter}
                onChange={(e) => {
                  setDivFilter(e.target.value);
                  setEventFilter('all');
                }}
                className="h-8 rounded-full border border-[#CBE9D3] px-3 text-xs font-medium bg-white cursor-pointer"
              >
                <option value="all">All Divisions</option>
                {availableDivisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}

            {ageBrackets.length > 0 && (
              <select
                aria-label="Filter by age bracket"
                value={ageFilter}
                onChange={(e) => {
                  setAgeFilter(e.target.value);
                  setEventFilter('all');
                }}
                className="h-8 rounded-full border border-[#CBE9D3] px-3 text-xs font-medium bg-white cursor-pointer"
              >
                <option value="all">All Ages</option>
                {ageBrackets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by court"
              value={courtFilter}
              onChange={(e) => setCourtFilter(e.target.value)}
              className="h-8 rounded-full border border-[#CBE9D3] px-3 text-xs font-medium bg-white cursor-pointer"
            >
              <option value="all">All Courts</option>
              {courts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by match status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-full border border-[#CBE9D3] px-3 text-xs font-medium bg-white cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="Upcoming">Upcoming</option>
              <option value="In Progress">Live</option>
              <option value="Completed">Completed</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}

            <div className="ml-auto inline-flex items-center gap-0.5 rounded-full bg-white p-0.5 border border-[#CBE9D3]">
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  viewMode === 'calendar'
                    ? 'bg-[#272838] text-[#E4FF1A]'
                    : 'text-[#565A70] hover:text-[#272838]'
                }`}
              >
                <Calendar className="h-3 w-3" />
                Calendar
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  viewMode === 'list'
                    ? 'bg-[#272838] text-[#E4FF1A]'
                    : 'text-[#565A70] hover:text-[#272838]'
                }`}
              >
                <LayoutList className="h-3 w-3" />
                List
              </button>
            </div>
          </div>

          {events.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1">
                {events
                  .filter(
                    (ev) =>
                      (catFilter === 'all' || ev.category_id === catFilter) &&
                      (divFilter === 'all' || ev.division_id === divFilter) &&
                      (ageFilter === 'all' || ev.age_bracket_id === ageFilter)
                  )
                  .map((ev) => {
                    const selected = eventFilter === ev.id;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => setEventFilter((prev) => (prev === ev.id ? 'all' : ev.id))}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#272838] text-[#E4FF1A] border-[#272838]'
                            : 'bg-white/90 text-[#272838] border-[#CBE9D3] hover:border-[#127475]'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: ev.calendar_color || '#0EA5E9' }}
                        />
                        <span>{ev.label}</span>
                      </button>
                    );
                  })}
              </div>
              <span className="font-mono-num text-[11px] text-[#565A70] shrink-0">
                {filteredMatches.length} {filteredMatches.length === 1 ? 'match' : 'matches'}
              </span>
            </div>
          )}
        </div>

        {/* Schedule View */}
        {viewMode === 'calendar' ? (
          <PublicScheduleCalendar
            tournament={activeTournament}
            settings={settings}
            courts={courts}
            pools={pools}
            matches={matches}
            filteredMatches={filteredMatches}
            scheduleItems={scheduleItems}
            scheduleBlocks={scheduleBlocks}
            seriesEventIds={seriesEventIds}
            courtFilter={courtFilter}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={clearFilters}
          />
        ) : sortedListMatches.length === 0 ? (
          <div className="rounded-[20px] bg-[#E4FFE6]/50 p-8 text-center border border-[#CBE9D3] space-y-2">
            <p className="text-sm font-semibold text-[#272838]">
              No matches match your selected filters.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[20px] border border-[#CBE9D3] bg-white">
            <table className="w-full text-left border-collapse text-xs min-w-[640px]">
              <thead>
                <tr className="bg-[#272838] text-white">
                  <th className="py-2.5 px-3 font-semibold">Time</th>
                  <th className="py-2.5 px-3 font-semibold">Court</th>
                  <th className="py-2.5 px-3 font-semibold">Event</th>
                  <th className="py-2.5 px-3 font-semibold">Matchup</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Status / Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBE9D3]/70">
                {sortedListMatches.map((m) => {
                  const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
                  const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
                  const si = m.schedule_item ?? scheduleItemByMatchId.get(m.id);
                  const startIso = si?.planned_start_at || si?.estimated_start_at || null;
                  const resolvedCourtId = si?.court_id ?? m.court_id ?? null;
                  const courtName = resolvedCourtId
                    ? (courtMap.get(resolvedCourtId)?.name ?? 'TBD')
                    : 'TBD';
                  const isLive = m.status === 'In Progress';
                  const isDone = m.status === 'Completed' || m.status === 'Forfeited';
                  return (
                    <tr
                      key={m.id}
                      className={isLive ? 'bg-[#E4FF1A]/20' : isDone ? 'bg-[#F8FDF9]' : ''}
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono-num">
                        {startIso ? (
                          <div>
                            <div className="font-semibold text-[#272838]">
                              {formatTime(startIso)}
                            </div>
                            <div className="text-[10.5px] text-[#565A70]">
                              {formatDate(startIso)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#565A70]">TBD</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-[#127475]">
                        {courtName}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 font-semibold text-[#272838]">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: m.event?.calendar_color || '#0EA5E9' }}
                          />
                          <span>{m.event?.label || 'Event'}</span>
                        </div>
                        <div className="text-[10.5px] text-[#565A70]">
                          #{m.match_number}
                          {m.pool?.name ? ` · ${m.pool.name}` : ''} · {m.stage}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#272838]">
                          <EntryPlayers names={sA.names} isPlaceholder={sA.isPlaceholder} layout="inline" tone="light" />
                        </div>
                        <div className="text-[#565A70]">
                          vs{' '}
                          <EntryPlayers names={sB.names} isPlaceholder={sB.isPlaceholder} layout="inline" tone="light" />
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            isLive ? 'text-[#127475]' : isDone ? 'text-[#272838]' : 'text-[#565A70]'
                          }`}
                        >
                          {isLive ? 'Live' : m.status}
                        </div>
                        {m.games.length > 0 && (
                          <div className="font-mono-num text-[11px] font-bold text-[#127475]">
                            {m.games.map((g) => `${g.score_a}–${g.score_b}`).join(' · ')}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Awarding Ceremonies */}
        {visibleAwardingBlocks.length > 0 && (
          <div className="rounded-[20px] bg-[#E4FFE6] p-4 border border-[#CBE9D3] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-[#127475] shrink-0" />
              <div>
                <div className="label-caps text-[#127475]">Awarding Schedule</div>
                <div className="text-xs font-semibold text-[#272838]">Podium ceremonies</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {visibleAwardingBlocks.map((b) => {
                const courtName = b.court_id
                  ? courts.find((c) => c.id === b.court_id)?.name
                  : 'All Courts';
                return (
                  <div
                    key={b.id}
                    className="rounded-full bg-white px-3.5 py-1 border border-[#CBE9D3] text-xs font-semibold text-[#272838]"
                  >
                    {b.label || 'Awarding Ceremony'} ·{' '}
                    <span className="font-mono-num text-[#127475]">
                      {formatDate(b.starts_at)} · {formatTime(b.starts_at)}–{formatTime(b.ends_at)}
                    </span>
                    {courtName ? ` · ${courtName}` : ''}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
