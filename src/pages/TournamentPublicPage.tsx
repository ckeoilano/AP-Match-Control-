import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  History,
  LayoutList,
  MapPin,
  RotateCcw,
  Search,
  Tv,
  Trophy,
  X,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { SignaturePadModal } from '../components/SignaturePadModal';
import { PublicScheduleCalendar } from '../components/PublicScheduleCalendar';
import { useTournament } from '../contexts/TournamentContext';
import { navigate, tournamentBasePath } from '../lib/routing';
import { evaluateBestOf5SeriesMatches } from '../lib/tournamentEngine';
import { supabase } from '../lib/supabase';
import type { HydratedEntry, HydratedMatch } from '../types/database';
import { EntryPlayers, resolveMatchSide } from '../components/MatchupDisplay';
import { PlayoffBracketTree } from '../components/PlayoffBracketTree';
import { RoundRobinPoolMatchups } from '../components/RoundRobinPoolMatchups';

interface TournamentPublicPageProps {
  slug: string;
  initialSection?: string;
}

export const TournamentPublicPage: React.FC<TournamentPublicPageProps> = ({
  slug,
  initialSection,
}) => {
  const {
    activeTournament,
    loadingTournamentData,
    settings,
    events,
    categories,
    divisions,
    ageBrackets,
    courts,
    entries,
    pools,
    poolEntries,
    matches,
    scheduleItems,
    scheduleBlocks,
    standings,
    awards,
    loadTournamentBySlug,
    refreshActiveTournament,
  } = useTournament();

  const [tab, setTab] = useState<'schedule' | 'bracket' | 'standings' | 'player' | 'winners'>(
    initialSection === 'standings'
      ? 'standings'
      : initialSection === 'bracket' || initialSection === 'lineups'
        ? 'bracket'
        : initialSection === 'winners'
          ? 'winners'
          : initialSection === 'player'
            ? 'player'
            : 'schedule'
  );

  const [scheduleViewMode, setScheduleViewMode] = useState<'calendar' | 'list'>('calendar');
  const [catFilter, setCatFilter] = useState('all');
  const [divFilter, setDivFilter] = useState('all');
  const [ageFilter, setAgeFilter] = useState('all');
  const [courtFilter, setCourtFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [eventFilter, setEventFilter] = useState('all');
  const [playerQuery, setPlayerQuery] = useState('');
  const [standingsEventId, setStandingsEventId] = useState<string>('all');
  const [selectedEntryId, setSelectedEntryId] = useState<string>('');
  const [modalState, setModalState] = useState<{
    match: HydratedMatch;
    side: 'A' | 'B';
    entry: HydratedEntry;
    mode: 'sign' | 'dispute';
  } | null>(null);

  useEffect(() => {
    if (!initialSection) return;
    if (initialSection === 'standings') setTab('standings');
    else if (initialSection === 'bracket' || initialSection === 'lineups') setTab('bracket');
    else if (initialSection === 'winners') setTab('winners');
    else if (initialSection === 'player') setTab('player');
    else if (initialSection === 'schedule') setTab('schedule');
  }, [initialSection]);

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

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

  const hasActiveScheduleFilters =
    catFilter !== 'all' ||
    divFilter !== 'all' ||
    ageFilter !== 'all' ||
    courtFilter !== 'all' ||
    statusFilter !== 'all' ||
    eventFilter !== 'all' ||
    playerQuery.trim().length > 0;

  const clearScheduleFilters = () => {
    setCatFilter('all');
    setDivFilter('all');
    setAgeFilter('all');
    setCourtFilter('all');
    setStatusFilter('all');
    setEventFilter('all');
    setPlayerQuery('');
  };

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (m.status === 'Cancelled') return false;
      if (eventFilter !== 'all' && m.event_id !== eventFilter) return false;
      if (catFilter !== 'all' && m.event?.category_id !== catFilter) return false;
      if (divFilter !== 'all' && m.event?.division_id !== divFilter) return false;
      if (ageFilter !== 'all' && m.event?.age_bracket_id !== ageFilter) return false;
      if (courtFilter !== 'all' && (m.court_id ?? m.schedule_item?.court_id) !== courtFilter) {
        return false;
      }
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (playerQuery.trim()) {
        const q = playerQuery.toLowerCase().trim();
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
    eventFilter,
    catFilter,
    divFilter,
    ageFilter,
    courtFilter,
    statusFilter,
    playerQuery,
  ]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) ?? null,
    [entries, selectedEntryId]
  );

  const playerMatches = useMemo(() => {
    if (!selectedEntry) return [];
    const playerIds = new Set(selectedEntry.players.map((p) => p.id));
    return matches.filter((m) => {
      const aMatch =
        m.participantA?.entry_id === selectedEntry.id ||
        m.participantA?.entry?.players.some((p) => playerIds.has(p.id));
      const bMatch =
        m.participantB?.entry_id === selectedEntry.id ||
        m.participantB?.entry?.players.some((p) => playerIds.has(p.id));
      return aMatch || bMatch;
    });
  }, [matches, selectedEntry]);

  const handleSubmitDispute = async ({
    entryId,
    reason,
  }: {
    entryId: string;
    reason: string;
  }) => {
    if (!modalState) return;
    const match = modalState.match;
    const { error } = await supabase.from('match_challenges').insert({
      tournament_id: match.tournament_id,
      match_id: match.id,
      raised_by_entry_id: entryId,
      reason,
      status: 'Open',
    });
    if (error) throw new Error(error.message);
    await supabase.from('matches').update({ status: 'Disputed' }).eq('id', match.id);
    await refreshActiveTournament();
  };

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : `/t/${slug}`;

  if (loadingTournamentData && !activeTournament) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <div className="mx-auto max-w-[1180px] px-4 md:px-5 py-14">
          <div className="h-56 rounded-[28px] bg-[#E4FFE6]/60 border border-[#CBE9D3] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!activeTournament) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <div className="mx-auto max-w-[680px] px-4 py-20 text-center space-y-4">
          <h1 className="font-display text-5xl font-semibold tracking-[-0.04em]">
            Tournament <span className="font-serif-accent">not</span> found
          </h1>
          <p className="text-sm text-[#565A70]">
            No active tournament matches slug or subdomain{' '}
            <span className="font-mono-num font-bold text-[#272838]">{slug}</span>.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
          >
            Return to Directory
          </button>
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

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar tournament={activeTournament} activeSection={tab} />

      {/* Framed 22px Tournament Hero */}
      <section className="mx-auto max-w-[1180px] px-4 pt-4">
        <div className="relative overflow-hidden rounded-[22px] bg-[#272838] text-white p-5 sm:p-7 border border-[#272838]">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3 label-caps text-[#B1E4E3]">
                <span>{activeTournament.status}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num text-[#E4FF1A]">
                  {activeTournament.subdomain}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeTournament.time_zone}</span>
              </div>
              <h1 className="font-display text-3xl sm:text-5xl font-semibold leading-[0.98] tracking-[-0.04em] text-white">
                {activeTournament.name}
              </h1>
              <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm text-[#A9ABC2] pt-0.5">
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Calendar className="h-4 w-4 text-[#E4FF1A]" />
                  {activeTournament.start_date === activeTournament.end_date
                    ? activeTournament.start_date
                    : `${activeTournament.start_date} — ${activeTournament.end_date}`}
                </span>
                {activeTournament.venue_name && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#E4FF1A]" />
                    {activeTournament.venue_name}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => navigate(`${base}/board`)}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
              >
                <Tv className="h-4 w-4" />
                TV Live Board
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Pill Navigation Tabs */}
      <div className="mx-auto max-w-[1180px] px-4 pt-4">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
          {[
            { id: 'schedule', label: 'Schedule', icon: Calendar },
            { id: 'bracket', label: 'Lineups & Bracket', icon: Trophy },
            { id: 'standings', label: 'Standings', icon: Trophy },
            { id: 'player', label: 'My Matches & Verify', icon: History },
            { id: 'winners', label: 'Winners Podium', icon: Award },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id as typeof tab);
                  if (item.id === 'schedule') {
                    window.history.replaceState({}, '', `${base || '/'}`);
                  } else {
                    window.history.replaceState({}, '', `${base || '/'}#${item.id}`);
                  }
                }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#272838] text-[#E4FF1A]'
                    : 'text-[#272838] hover:bg-white/70'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <main className="mx-auto max-w-[1180px] px-4 py-4 pb-14">
        {tab === 'schedule' && (
          <div className="space-y-3">
            {/* Compact Filter Bar + Event Chips + View Toggle */}
            <div className="rounded-[18px] bg-[#E4FFE6]/55 p-2.5 border border-[#CBE9D3] space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative flex-1 min-w-[175px]">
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
                      setCatFilter(e.target.value);
                      setEventFilter('all');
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

                {divisions.length > 0 && (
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
                    {divisions.map((d) => (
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

                {hasActiveScheduleFilters && (
                  <button
                    type="button"
                    onClick={clearScheduleFilters}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#127475] hover:border-[#127475] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                )}

                {/* Compact Calendar / List View Switcher */}
                <div className="ml-auto inline-flex items-center gap-0.5 rounded-full bg-white p-0.5 border border-[#CBE9D3]">
                  <button
                    type="button"
                    onClick={() => setScheduleViewMode('calendar')}
                    className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                      scheduleViewMode === 'calendar'
                        ? 'bg-[#272838] text-[#E4FF1A]'
                        : 'text-[#565A70] hover:text-[#272838]'
                    }`}
                  >
                    <Calendar className="h-3 w-3" />
                    Calendar
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleViewMode('list')}
                    className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                      scheduleViewMode === 'list'
                        ? 'bg-[#272838] text-[#E4FF1A]'
                        : 'text-[#565A70] hover:text-[#272838]'
                    }`}
                  >
                    <LayoutList className="h-3 w-3" />
                    List
                  </button>
                </div>
              </div>

              {/* Compact Clickable Event Chips + Match Count */}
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
                            onClick={() =>
                              setEventFilter((prev) => (prev === ev.id ? 'all' : ev.id))
                            }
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
                    {filteredMatches.length}{' '}
                    {filteredMatches.length === 1 ? 'match' : 'matches'}
                  </span>
                </div>
              )}
            </div>

            {scheduleViewMode === 'calendar' ? (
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
                hasActiveFilters={hasActiveScheduleFilters}
                onClearFilters={clearScheduleFilters}
              />
            ) : filteredMatches.length === 0 ? (
              <div className="rounded-[20px] bg-[#E4FFE6]/50 p-8 text-center border border-[#CBE9D3] space-y-2">
                <p className="text-sm font-semibold">No scheduled matches found</p>
                <p className="text-xs text-[#565A70]">
                  Matches appear here once draws and schedules are published.
                </p>
                {hasActiveScheduleFilters && (
                  <button
                    type="button"
                    onClick={clearScheduleFilters}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Filters
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[20px] bg-white border border-[#CBE9D3]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#CBE9D3] bg-[#E4FFE6] label-caps text-[#272838]">
                    <tr>
                      <th className="px-3.5 py-2.5">Match</th>
                      <th className="px-3 py-2.5">Est. Time</th>
                      <th className="px-3 py-2.5">Court</th>
                      <th className="px-3 py-2.5">Event · Stage</th>
                      <th className="px-3 py-2.5">Matchup</th>
                      <th className="px-3 py-2.5">Score</th>
                      <th className="px-3.5 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#CBE9D3]">
                    {(() => {
                      const poolLookup = new Map(pools.map((p) => [p.id, p]));
                      const matchLookup = new Map(matches.map((x) => [x.id, x]));
                      return filteredMatches.map((m) => {
                        const scoreText =
                          m.games.length > 0
                            ? m.games.map((g) => `${g.score_a}-${g.score_b}`).join(', ')
                            : '—';
                        const sideA = resolveMatchSide(m.participantA, poolLookup, matchLookup);
                        const sideB = resolveMatchSide(m.participantB, poolLookup, matchLookup);
                        const isDone = m.status === 'Completed' || m.status === 'Forfeited';
                        return (
                          <tr
                            key={m.id}
                            className={
                              isDone
                                ? 'bg-[#E9EDF2]/85 text-[#464C5E] hover:bg-[#E2E7EE]'
                                : 'hover:bg-[#E4FFE6]/35'
                            }
                          >
                            <td className="px-3.5 py-2.5 font-mono-num font-bold">#{m.match_number}</td>
                            <td className="px-3 py-2.5 font-mono-num">
                              {formatTime(
                                m.schedule_item?.estimated_start_at ??
                                  m.schedule_item?.planned_start_at
                              )}
                            </td>
                            <td className="px-3 py-2.5 font-semibold">
                              {m.court?.name ?? 'Unassigned'}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-1.5 font-semibold">
                                <span
                                  className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: m.event?.calendar_color || '#0EA5E9' }}
                                />
                                <span>{m.event?.label ?? 'Event'}</span>
                              </div>
                              <div className="text-[11px] text-[#565A70]">
                                {seriesEventIds.has(m.event_id) && m.stage === 'Gold'
                                  ? `Gold · Game ${m.round_number}/5${m.round_number >= 4 ? ' (If Needed)' : ''}`
                                  : m.stage}
                                {m.pool ? ` · ${m.pool.name}` : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="space-y-1">
                                <EntryPlayers
                                  names={sideA.names}
                                  isPlaceholder={sideA.isPlaceholder}
                                  layout="inline"
                                  className={`font-semibold ${isDone ? 'text-[#3F4557]' : 'text-[#272838]'}`}
                                />
                                <div className="border-t border-[#CBE9D3]/70 pt-1">
                                  <EntryPlayers
                                    names={sideB.names}
                                    isPlaceholder={sideB.isPlaceholder}
                                    layout="inline"
                                    className={`font-semibold ${isDone ? 'text-[#3F4557]' : 'text-[#272838]'}`}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 font-mono-num font-bold">{scoreText}</td>
                            <td
                              className={`px-3.5 py-2.5 text-xs font-semibold ${
                                isDone ? 'text-[#373D4F]' : 'text-[#127475]'
                              }`}
                            >
                              {m.status}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            )}
            {scheduleBlocks.filter((b) => b.block_type === 'Awarding').length > 0 && (
              <div className="rounded-[24px] bg-[#E4FFE6] p-5 border border-[#CBE9D3] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <Award className="h-5 w-5 text-[#127475] shrink-0" />
                  <div>
                    <div className="label-caps text-[#127475]">Awarding Schedule</div>
                    <div className="text-sm font-semibold text-[#272838]">
                      Scheduled podium ceremonies
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {scheduleBlocks
                    .filter((b) => b.block_type === 'Awarding')
                    .slice()
                    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
                    .map((b) => {
                      const courtName = b.court_id
                        ? courts.find((c) => c.id === b.court_id)?.name
                        : 'All Courts';
                      return (
                        <div
                          key={b.id}
                          className="rounded-full bg-white px-4 py-1.5 border border-[#CBE9D3] text-xs font-semibold text-[#272838]"
                        >
                          {b.label || 'Awarding Ceremony'} ·{' '}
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
                          {courtName ? ` · ${courtName}` : ''}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'bracket' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.04em]">
                  Lineups &amp; <span className="font-serif-accent">playoff</span> bracket
                </h2>
                <p className="text-xs text-[#565A70] mt-0.5">
                  Pool rosters, round-robin matchups, and semifinal-to-final progression tree.
                </p>
              </div>
              <select
                value={standingsEventId}
                onChange={(e) => setStandingsEventId(e.target.value)}
                className="h-9 rounded-full border border-[#CBE9D3] bg-[#E4FFE6]/50 px-4 text-xs font-semibold"
              >
                <option value="all">All Events</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.label}
                  </option>
                ))}
              </select>
            </div>

            {(() => {
              const entryMap = new Map(entries.map((e) => [e.id, e]));
              const visibleEvents = events.filter(
                (ev) =>
                  (standingsEventId === 'all' || ev.id === standingsEventId) &&
                  (pools.some((p) => p.event_id === ev.id) ||
                    matches.some((m) => m.event_id === ev.id))
              );

              if (visibleEvents.length === 0) {
                return (
                  <div className="rounded-[20px] bg-[#E4FFE6]/50 p-8 text-center border border-[#CBE9D3]">
                    <p className="font-semibold text-sm">
                      Lineups and brackets appear once draws are generated.
                    </p>
                  </div>
                );
              }

              return visibleEvents.map((ev) => {
                const evPools = pools
                  .filter((p) => p.event_id === ev.id)
                  .sort((a, b) => a.display_order - b.display_order);
                const evMatches = matches
                  .filter((m) => m.event_id === ev.id)
                  .sort((a, b) => a.match_number - b.match_number);
                const rrMatches = evMatches.filter((m) => m.stage === 'Round Robin');
                const playoffMatches = evMatches.filter((m) => m.stage !== 'Round Robin');

                return (
                  <div
                    key={ev.id}
                    className="rounded-[20px] border border-[#CBE9D3] bg-white p-3.5 sm:p-4 space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBE9D3] pb-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ev.calendar_color }}
                        />
                        <h3 className="font-display text-lg font-semibold tracking-[-0.02em]">
                          {ev.label}
                        </h3>
                      </div>
                      <span className="text-xs text-[#565A70] tabular-nums">
                        {evPools.length} {evPools.length === 1 ? 'pool' : 'pools'} ·{' '}
                        {evMatches.length} matches
                      </span>
                    </div>

                    {evPools.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {evPools.map((pool) => {
                          const peList = poolEntries
                            .filter((pe) => pe.pool_id === pool.id)
                            .sort((a, b) => a.position - b.position);
                          return (
                            <div
                              key={pool.id}
                              className="rounded-[16px] border border-[#CBE9D3] bg-[#E4FFE6]/65 p-3 space-y-1.5"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-display text-sm font-semibold">
                                  {pool.name}
                                </span>
                                <span className="text-[10px] font-semibold text-[#127475] tabular-nums">
                                  {peList.length} entries
                                </span>
                              </div>
                              <div className="divide-y divide-[#CBE9D3] text-xs">
                                {peList.map((pe, idx) => {
                                  const ent = entryMap.get(pe.entry_id);
                                  return (
                                    <div key={pe.id} className="py-1.5 flex items-center gap-2">
                                      <span className="font-mono-num text-[10px] text-[#565A70] w-4 shrink-0">
                                        {idx + 1}.
                                      </span>
                                      <EntryPlayers
                                        entry={ent}
                                        fallback={pe.entry_id}
                                        layout="stacked"
                                        className="font-semibold text-xs"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {rrMatches.length > 0 && (
                      <RoundRobinPoolMatchups
                        pools={evPools}
                        matches={rrMatches}
                        allMatches={evMatches}
                      />
                    )}

                    {playoffMatches.length > 0 && (
                      <PlayoffBracketTree
                        matches={playoffMatches}
                        pools={evPools}
                        allMatches={evMatches}
                      />
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}

        {tab === 'standings' && (
          <div id="standings" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl md:text-4xl font-semibold tracking-[-0.04em]">
                  Pool <span className="font-serif-accent">standings</span>
                </h2>
                <p className="text-xs text-[#565A70] mt-1">
                  Updates live as matches finish · Tiebreaker order: Wins · Head-to-Head · Point Differential · Total Points Scored
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={standingsEventId}
                  onChange={(e) => setStandingsEventId(e.target.value)}
                  className="h-10 rounded-full border border-[#CBE9D3] bg-[#E4FFE6]/50 px-4 text-sm font-medium"
                >
                  <option value="all">All Events</option>
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void refreshActiveTournament()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#CBE9D3] bg-white px-4 text-xs font-semibold text-[#272838] hover:bg-[#E4FFE6] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#127475]" />
                  Refresh
                </button>
              </div>
            </div>

            {(() => {
              const entryMap = new Map(entries.map((e) => [e.id, e]));
              const poolMap = new Map(pools.map((p) => [p.id, p]));
              const matchMap = new Map(matches.map((m) => [m.id, m]));
              const eventOrder = new Map(events.map((ev, idx) => [ev.id, idx]));

              const visiblePools = pools
                .filter((p) => standingsEventId === 'all' || p.event_id === standingsEventId)
                .slice()
                .sort((a, b) => {
                  const ea = eventOrder.get(a.event_id) ?? 999;
                  const eb = eventOrder.get(b.event_id) ?? 999;
                  if (ea !== eb) return ea - eb;
                  return a.display_order - b.display_order;
                });

              const eventsWithPools = new Set(pools.map((p) => p.event_id));
              const nonPoolEventsWithMatches = events.filter(
                (ev) =>
                  (standingsEventId === 'all' || ev.id === standingsEventId) &&
                  !eventsWithPools.has(ev.id) &&
                  matches.some((m) => m.event_id === ev.id)
              );

              if (visiblePools.length === 0 && nonPoolEventsWithMatches.length === 0) {
                return (
                  <div className="rounded-[28px] bg-[#E4FFE6]/50 p-10 text-center border border-[#CBE9D3]">
                    <p className="font-semibold">Standings appear once pool draws or matches are created.</p>
                  </div>
                );
              }

              return (
                <div className="space-y-5">
                  {visiblePools.map((pool) => {
                    const ev = events.find((e) => e.id === pool.event_id);
                    const poolRows = standings
                      .filter((s) => s.pool_id === pool.id)
                      .slice()
                      .sort((a, b) => a.rank - b.rank);
                    const poolEntrySet = new Set(
                      poolEntries.filter((pe) => pe.pool_id === pool.id).map((pe) => pe.entry_id)
                    );
                    const poolMatches = matches
                      .filter(
                        (m) =>
                          m.stage === 'Round Robin' &&
                          (m.pool_id === pool.id ||
                            (!m.pool_id &&
                              m.event_id === pool.event_id &&
                              Boolean(
                                m.participantA?.entry_id &&
                                  m.participantB?.entry_id &&
                                  poolEntrySet.has(m.participantA.entry_id) &&
                                  poolEntrySet.has(m.participantB.entry_id)
                              )))
                      )
                      .slice()
                      .sort((a, b) => a.match_number - b.match_number);
                    const completedCount = poolMatches.filter(
                      (m) =>
                        m.status === 'Completed' ||
                        m.status === 'Pending Signature' ||
                        m.status === 'Forfeited'
                    ).length;
                    const activeOrDoneMatches = poolMatches.filter(
                      (m) =>
                        m.status === 'In Progress' ||
                        m.status === 'Completed' ||
                        m.status === 'Pending Signature' ||
                        m.status === 'Forfeited'
                    );

                    return (
                      <div
                        key={pool.id}
                        className="rounded-[28px] bg-white border border-[#CBE9D3] overflow-hidden"
                      >
                        <div className="px-6 sm:px-7 py-4 sm:py-5 bg-[#272838] text-white flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="label-caps text-[#E4FF1A]">
                              {ev?.label ?? 'Event'}
                            </div>
                            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] mt-1">
                              {pool.name}
                            </h3>
                          </div>
                          <div className="text-xs font-medium text-[#B1E4E3] tabular-nums">
                            {poolRows.length} Entries
                            {poolMatches.length > 0
                              ? ` · ${completedCount}/${poolMatches.length} Played`
                              : ''}
                          </div>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-sm">
                            <thead className="border-b border-[#CBE9D3] bg-[#E4FFE6]/40 label-caps text-[#565A70]">
                              <tr>
                                <th className="px-5 sm:px-6 py-3">Rank</th>
                                <th className="px-5 sm:px-6 py-3">Player / Pair</th>
                                <th className="px-3 sm:px-4 py-3 text-right">P</th>
                                <th className="px-3 sm:px-4 py-3 text-right">W</th>
                                <th className="px-3 sm:px-4 py-3 text-right">L</th>
                                <th className="px-3 sm:px-4 py-3 text-right">PF</th>
                                <th className="px-3 sm:px-4 py-3 text-right">PA</th>
                                <th className="px-3 sm:px-4 py-3 text-right">Diff</th>
                                <th className="px-5 sm:px-6 py-3">Notes</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#CBE9D3]">
                              {poolRows.length === 0 ? (
                                <tr>
                                  <td colSpan={9} className="px-6 py-6 text-center text-xs text-[#565A70]">
                                    No entries assigned to this pool yet.
                                  </td>
                                </tr>
                              ) : (
                                poolRows.map((row) => {
                                  const entry = entryMap.get(row.entry_id);
                                  const diff = row.points_for - row.points_against;
                                  return (
                                    <tr key={row.id} className={row.rank === 1 && row.played > 0 ? 'bg-[#E4FFE6]/25' : ''}>
                                      <td className="px-5 sm:px-6 py-2.5 font-mono-num font-bold">
                                        #{row.rank}
                                      </td>
                                      <td className="px-5 sm:px-6 py-2.5 font-semibold">
                                        <EntryPlayers
                                          entry={entry}
                                          fallback={row.entry_id}
                                          layout="inline"
                                        />
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num">
                                        {row.played}
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num font-bold text-[#127475]">
                                        {row.wins}
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num">
                                        {row.losses}
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num">
                                        {row.points_for}
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num">
                                        {row.points_against}
                                      </td>
                                      <td className="px-3 sm:px-4 py-3 text-right font-mono-num font-bold">
                                        {diff > 0 ? `+${diff}` : diff}
                                      </td>
                                      <td className="px-5 sm:px-6 py-3 text-xs text-[#565A70]">
                                        {[
                                          row.is_provisional ? 'Provisional (unsigned)' : null,
                                          row.tiebreak_note,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ') || '—'}
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>

                        {activeOrDoneMatches.length > 0 && (
                          <div className="border-t border-[#CBE9D3] bg-[#F8FDF9] px-5 sm:px-6 py-3 space-y-2">
                            <div className="label-caps text-[#127475] text-[10px]">
                              Live &amp; Completed Pool Matches
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {activeOrDoneMatches.map((pm) => {
                                const sA = resolveMatchSide(pm.participantA, poolMap, matchMap);
                                const sB = resolveMatchSide(pm.participantB, poolMap, matchMap);
                                const latestG = pm.games[pm.games.length - 1];
                                const scoreStr =
                                  pm.games.length > 0
                                    ? pm.games.map((g) => `${g.score_a}-${g.score_b}`).join(', ')
                                    : latestG
                                      ? `${latestG.score_a}-${latestG.score_b}`
                                      : '0-0';
                                const isLive = pm.status === 'In Progress';
                                return (
                                  <div
                                    key={pm.id}
                                    className={`inline-flex items-center gap-2 rounded-[10px] border px-2.5 py-1.5 text-[11px] ${
                                      isLive
                                        ? 'border-[#127475] bg-[#272838] text-white'
                                        : 'border-[#CBE9D3] bg-white text-[#272838]'
                                    }`}
                                  >
                                    {isLive && (
                                      <span className="rounded bg-[#E4FF1A] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#272838]">
                                        Live
                                      </span>
                                    )}
                                    <span className="font-mono-num text-[10px] opacity-70">
                                      #{pm.match_number}
                                    </span>
                                    <span className="font-semibold truncate max-w-[130px]">
                                      {sA.names.join(' / ') || 'Side A'}
                                    </span>
                                    <span className={`font-mono-num font-bold ${isLive ? 'text-[#E4FF1A]' : 'text-[#127475]'}`}>
                                      {scoreStr}
                                    </span>
                                    <span className="font-semibold truncate max-w-[130px]">
                                      {sB.names.join(' / ') || 'Side B'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {nonPoolEventsWithMatches.map((ev) => {
                    const evMatches = matches.filter((m) => m.event_id === ev.id);
                    const countable = evMatches.filter(
                      (m) =>
                        m.status === 'Completed' ||
                        m.status === 'Pending Signature' ||
                        m.status === 'Forfeited'
                    );
                    const statMap = new Map<
                      string,
                      { entryId: string; played: number; wins: number; losses: number; pf: number; pa: number }
                    >();
                    const ensure = (id: string) => {
                      let s = statMap.get(id);
                      if (!s) {
                        s = { entryId: id, played: 0, wins: 0, losses: 0, pf: 0, pa: 0 };
                        statMap.set(id, s);
                      }
                      return s;
                    };
                    for (const m of evMatches) {
                      if (m.participantA?.entry_id) ensure(m.participantA.entry_id);
                      if (m.participantB?.entry_id) ensure(m.participantB.entry_id);
                    }
                    for (const m of countable) {
                      const aId = m.participantA?.entry_id;
                      const bId = m.participantB?.entry_id;
                      if (!aId || !bId) continue;
                      const sA = ensure(aId);
                      const sB = ensure(bId);
                      let pA = 0;
                      let pB = 0;
                      let gA = 0;
                      let gB = 0;
                      m.games.forEach((g) => {
                        pA += g.score_a;
                        pB += g.score_b;
                        if (g.score_a > g.score_b) gA += 1;
                        else if (g.score_b > g.score_a) gB += 1;
                      });
                      sA.played += 1;
                      sB.played += 1;
                      sA.pf += pA;
                      sA.pa += pB;
                      sB.pf += pB;
                      sB.pa += pA;
                      const wId =
                        m.winner_entry_id ??
                        (gA > gB ? aId : gB > gA ? bId : pA > pB ? aId : pB > pA ? bId : null);
                      if (wId === aId) {
                        sA.wins += 1;
                        sB.losses += 1;
                      } else if (wId === bId) {
                        sB.wins += 1;
                        sA.losses += 1;
                      }
                    }
                    const rows = Array.from(statMap.values()).sort((a, b) => {
                      if (b.wins !== a.wins) return b.wins - a.wins;
                      const dB = b.pf - b.pa;
                      const dA = a.pf - a.pa;
                      if (dB !== dA) return dB - dA;
                      return b.pf - a.pf;
                    });
                    return (
                      <div
                        key={ev.id}
                        className="rounded-[28px] bg-white border border-[#CBE9D3] overflow-hidden"
                      >
                        <div className="px-6 sm:px-7 py-4 sm:py-5 bg-[#272838] text-white flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="label-caps text-[#E4FF1A]">Division Results</div>
                            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] mt-1">
                              {ev.label}
                            </h3>
                          </div>
                          <span className="text-xs font-medium text-[#B1E4E3] tabular-nums">
                            {countable.length}/{evMatches.length} Played
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-sm">
                            <thead className="border-b border-[#CBE9D3] bg-[#E4FFE6]/40 label-caps text-[#565A70]">
                              <tr>
                                <th className="px-5 sm:px-6 py-3">Rank</th>
                                <th className="px-5 sm:px-6 py-3">Player / Pair</th>
                                <th className="px-3 sm:px-4 py-3 text-right">P</th>
                                <th className="px-3 sm:px-4 py-3 text-right">W</th>
                                <th className="px-3 sm:px-4 py-3 text-right">L</th>
                                <th className="px-3 sm:px-4 py-3 text-right">PF</th>
                                <th className="px-3 sm:px-4 py-3 text-right">PA</th>
                                <th className="px-3 sm:px-4 py-3 text-right">Diff</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#CBE9D3]">
                              {rows.map((row, idx) => {
                                const diff = row.pf - row.pa;
                                return (
                                  <tr key={row.entryId}>
                                    <td className="px-5 sm:px-6 py-2.5 font-mono-num font-bold">
                                      #{idx + 1}
                                    </td>
                                    <td className="px-5 sm:px-6 py-2.5 font-semibold">
                                      <EntryPlayers
                                        entry={entryMap.get(row.entryId)}
                                        fallback={row.entryId}
                                        layout="inline"
                                      />
                                    </td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num">{row.played}</td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num font-bold text-[#127475]">{row.wins}</td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num">{row.losses}</td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num">{row.pf}</td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num">{row.pa}</td>
                                    <td className="px-3 sm:px-4 py-3 text-right font-mono-num font-bold">
                                      {diff > 0 ? `+${diff}` : diff}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}

        {tab === 'player' && (
          <div className="space-y-5">
            <div className="rounded-[28px] bg-[#E4FFE6] p-7 border border-[#CBE9D3] space-y-4">
              <h2 className="font-display text-3xl font-semibold tracking-[-0.04em]">
                Match history & <span className="font-serif-accent">signed</span> verification
              </h2>
              <p className="text-sm text-[#565A70] max-w-2xl">
                Select your name or doubles pair to view court assignments, verify final scores, or
                file a dispute for Head Umpire review.
              </p>
              <select
                value={selectedEntryId}
                onChange={(e) => setSelectedEntryId(e.target.value)}
                className="h-11 w-full max-w-lg rounded-full border border-[#CBE9D3] bg-white px-4 text-sm font-semibold"
              >
                <option value="">Select your player or doubles entry...</option>
                {events.map((ev) => {
                  const evEntries = entries.filter((ent) => ent.event_id === ev.id);
                  if (evEntries.length === 0) return null;
                  return (
                    <optgroup key={ev.id} label={ev.label}>
                      {evEntries.map((ent) => (
                        <option key={ent.id} value={ent.id}>
                          {ent.label} ({ent.reference_code})
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            </div>

            {selectedEntry && (
              <div className="space-y-4">
                {playerMatches.length === 0 ? (
                  <div className="rounded-[28px] bg-white p-8 text-center border border-[#CBE9D3]">
                    No matches scheduled yet for {selectedEntry.label}.
                  </div>
                ) : (
                  playerMatches.map((m) => {
                    const isSideA =
                      m.participantA?.entry_id === selectedEntry.id ||
                      m.participantA?.entry?.players.some((p) =>
                        selectedEntry.players.some((sp) => sp.id === p.id)
                      );
                    const mySide: 'A' | 'B' = isSideA ? 'A' : 'B';
                    const myEntry = isSideA ? m.participantA?.entry : m.participantB?.entry;
                    const oppEntry = isSideA ? m.participantB?.entry : m.participantA?.entry;

                    return (
                      <div
                        key={m.id}
                        className="rounded-[24px] bg-white p-6 border border-[#CBE9D3] flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="space-y-1">
                          <div className="label-caps text-[#127475]">
                            Match #{m.match_number} · {m.event?.label} · {m.stage}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-base font-semibold">
                            <EntryPlayers entry={myEntry} fallback="You" layout="inline" />
                            <span className="text-xs font-mono-num text-[#127475] px-1">•</span>
                            <EntryPlayers entry={oppEntry} fallback="TBD" layout="inline" />
                          </div>
                          <div className="text-sm text-[#565A70] tabular-nums">
                            {m.court?.name ?? 'Court TBD'} ·{' '}
                            {formatTime(
                              m.schedule_item?.estimated_start_at ??
                                m.schedule_item?.planned_start_at
                            )}{' '}
                            · Status: <span className="font-semibold text-[#272838]">{m.status}</span>
                          </div>
                          {m.games.length > 0 && (
                            <div className="pt-1 font-mono-num text-base font-bold text-[#272838]">
                              Score: {m.games.map((g) => `${g.score_a}-${g.score_b}`).join(' / ')}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          {myEntry &&
                            (m.status === 'Pending Signature' || m.status === 'Completed') && (
                              <button
                                type="button"
                                onClick={() =>
                                  setModalState({
                                    match: m,
                                    side: mySide,
                                    entry: myEntry,
                                    mode: 'dispute',
                                  })
                                }
                                className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
                              >
                                Dispute Score
                              </button>
                            )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'winners' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-3xl md:text-4xl font-semibold tracking-[-0.04em]">
                Championship <span className="font-serif-accent">podium</span>
              </h2>
              <p className="text-sm text-[#565A70] mt-1">
                Confirmed Gold, Silver, and Bronze medalists across every completed event.
              </p>
            </div>

            {scheduleBlocks.filter((b) => b.block_type === 'Awarding').length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {scheduleBlocks
                  .filter((b) => b.block_type === 'Awarding')
                  .slice()
                  .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
                  .map((b) => {
                    const courtName = b.court_id
                      ? courts.find((c) => c.id === b.court_id)?.name
                      : 'All Courts';
                    return (
                      <div
                        key={b.id}
                        className="rounded-[24px] bg-[#E4FFE6] p-5 border border-[#CBE9D3] space-y-1.5"
                      >
                        <div className="label-caps text-[#127475]">Ceremony Time</div>
                        <div className="font-semibold text-sm text-[#272838]">
                          {b.label || 'Awarding Ceremony'}
                        </div>
                        <div className="font-mono-num text-xs font-semibold text-[#127475]">
                          {new Date(b.starts_at).toLocaleDateString()} ·{' '}
                          {new Date(b.starts_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          –
                          {new Date(b.ends_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {courtName ? ` · ${courtName}` : ''}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            {awards.length === 0 ? (
              <div className="rounded-[28px] bg-[#E4FFE6]/50 p-10 text-center border border-[#CBE9D3]">
                <p className="font-semibold">Awards have not been finalized yet.</p>
                <p className="text-sm text-[#565A70] mt-1">
                  Medal winners appear automatically once confirmed by the Tournament Handler.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {events.map((ev) => {
                  const evAwards = awards.filter((a) => a.event_id === ev.id);
                  if (evAwards.length === 0) return null;
                  const entryMap = new Map(entries.map((e) => [e.id, e]));
                  const gold = evAwards.find((a) => a.medal === 'Gold');
                  const silver = evAwards.find((a) => a.medal === 'Silver');
                  const bronze = evAwards.find((a) => a.medal === 'Bronze');

                  return (
                    <div
                      key={ev.id}
                      className="rounded-[28px] bg-[#272838] p-7 text-white space-y-4"
                    >
                      <div className="label-caps text-[#E4FF1A]">{ev.label}</div>
                      <div className="space-y-3 text-sm">
                        {gold && (
                          <div className="flex items-center justify-between border-b border-[#3B3C55] pb-2.5">
                            <span className="label-caps text-[#E4FF1A]">Gold</span>
                            <EntryPlayers
                              entry={entryMap.get(gold.entry_id)}
                              fallback="Winner"
                              layout="inline"
                              tone="dark"
                              className="font-semibold justify-end"
                            />
                          </div>
                        )}
                        {silver && (
                          <div className="flex items-center justify-between border-b border-[#3B3C55] pb-2.5">
                            <span className="label-caps text-[#B1E4E3]">Silver</span>
                            <EntryPlayers
                              entry={entryMap.get(silver.entry_id)}
                              fallback="Runner-up"
                              layout="inline"
                              tone="dark"
                              className="font-semibold justify-end"
                            />
                          </div>
                        )}
                        {bronze && (
                          <div className="flex items-center justify-between">
                            <span className="label-caps text-amber-300">Bronze</span>
                            <EntryPlayers
                              entry={entryMap.get(bronze.entry_id)}
                              fallback="3rd Place"
                              layout="inline"
                              tone="dark"
                              className="font-semibold justify-end"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="no-print border-t border-[#CBE9D3]/60 bg-[#FFFFFF] text-[#565A70]">
        <div className="mx-auto max-w-[1180px] px-4 md:px-5 py-6 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span>{activeTournament.name}</span>
          <button
            type="button"
            onClick={() => navigate(`${base}/organizer`)}
            className="text-[11px] text-[#565A70]/40 hover:text-[#272838] transition-colors cursor-pointer"
          >
            Organizer Console
          </button>
        </div>
      </footer>

      {modalState && (
        <SignaturePadModal
          match={modalState.match}
          side={modalState.side}
          entry={modalState.entry}
          mode={modalState.mode}
          onClose={() => setModalState(null)}
          onSubmitSignature={async () => {}}
          onSubmitDispute={handleSubmitDispute}
        />
      )}
    </div>
  );
};
