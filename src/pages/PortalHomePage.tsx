import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Calendar, MapPin, Search, X } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { useTournament } from '../contexts/TournamentContext';
import { navigate } from '../lib/routing';
import type { TournamentStatus } from '../types/database';

const STATUS_FILTERS: Array<'All' | TournamentStatus> = [
  'All',
  'Ongoing',
  'Published',
  'Registration Open',
  'Completed',
];

export const PortalHomePage: React.FC = () => {
  const { tournaments, tournamentsLoading } = useTournament();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | TournamentStatus>('All');

  const visibleTournaments = useMemo(() => {
    return tournaments.filter((t) => {
      if (t.status === 'Archived' || t.status === 'Cancelled') return false;
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          t.name.toLowerCase().includes(q) ||
          (t.venue_name ?? '').toLowerCase().includes(q) ||
          (t.organizer ?? '').toLowerCase().includes(q) ||
          t.subdomain.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tournaments, statusFilter, searchQuery]);

  const statusCounts = useMemo(() => {
    const counts: Partial<Record<'All' | TournamentStatus, number>> = { All: 0 };
    for (const t of tournaments) {
      if (t.status === 'Archived' || t.status === 'Cancelled') continue;
      counts.All = (counts.All ?? 0) + 1;
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }, [tournaments]);

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar />

      {/* Hero Section: Framed 28px Bento Hero */}
      <section className="mx-auto max-w-[1180px] px-4 md:px-5 pt-6 pb-8">
        <div className="relative overflow-hidden rounded-[28px] bg-[#127475] text-white min-h-[520px] flex items-end">
          <picture className="contents">
            <source
              srcSet="/src/assets/images/hero_pickleball_court_1797515222696.webp"
              type="image/webp"
            />
            <img
              src="/src/assets/images/hero_pickleball_court_1797515222696.jpg"
              alt="Championship pickleball court under twilight stadium lights"
              referrerPolicy="no-referrer"
              decoding="async"
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover teal-photo-tint"
            />
          </picture>
          <div className="absolute inset-0 bg-[#127475]/25 mix-blend-multiply" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#272838] via-[#272838]/65 to-transparent" />

          <div className="relative z-10 w-full p-7 md:p-12 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
            <div className="max-w-2xl space-y-5">
              <p className="label-caps text-[#B1E4E3]">
                Centralized Tournament Operations
              </p>
              <h1 className="font-display text-5xl sm:text-7xl md:text-[88px] font-semibold leading-[0.95] tracking-[-0.04em] text-white text-balance">
                Run every court <span className="font-serif-accent">without</span> limits.
              </h1>
              <p className="max-w-lg text-base md:text-[18px] text-[#E4FFE6] leading-[1.55]">
                Build draws from Excel sheets, lock conflict-free schedules, and score live on
                every court in real time.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('tournaments');
                    el?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="inline-flex h-12 items-center gap-2.5 rounded-full bg-[#E4FF1A] px-7 text-sm font-semibold text-[#272838] transition-transform duration-150 hover:scale-[1.02] cursor-pointer"
                >
                  <span>Browse Tournaments</span>
                  <ArrowUpRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Glass tag on photo */}
            <div className="rounded-[18px] bg-[#272838]/60 backdrop-blur-md border border-white/15 px-5 py-4 max-w-xs shrink-0">
              <div className="label-caps text-[#B1E4E3]">Live Sync</div>
              <p className="mt-1.5 text-sm font-medium text-white leading-snug">
                Schedules, player calls, and verified scores update across every court screen.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Tournament Directory */}
      <section id="tournaments" className="mx-auto max-w-[1180px] px-4 md:px-5 pt-6 pb-16 md:pt-10 md:pb-20">
        <div className="space-y-5 border-b border-[#CBE9D3] pb-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold tracking-[0.06em] text-[#127475]">
                Tournament Directory
              </p>
              <h2 className="font-display text-3xl sm:text-4xl md:text-[46px] font-semibold leading-[1.04] tracking-[-0.035em] mt-1.5 text-[#272838] text-balance">
                Live &amp; <span className="font-serif-accent">upcoming</span> events
              </h2>
            </div>
            <p className="text-sm font-medium text-[#565A70] tabular-nums whitespace-nowrap shrink-0">
              {visibleTournaments.length}{' '}
              {visibleTournaments.length === 1 ? 'event' : 'events'}
              {statusFilter !== 'All' || searchQuery.trim() ? ` of ${statusCounts.All ?? 0}` : ''}
            </p>
          </div>

          {/* Balanced Single-Row Filter + Search Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter tournaments by status"
              className="flex items-center gap-1 rounded-[12px] bg-[#E4FFE6] p-1 border border-[#CBE9D3] overflow-x-auto max-w-full"
            >
              {STATUS_FILTERS.map((st) => {
                const active = statusFilter === st;
                const count = statusCounts[st] ?? 0;
                return (
                  <button
                    key={st}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setStatusFilter(st)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-[9px] px-3.5 text-xs font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#127475] ${
                      active
                        ? 'bg-[#272838] text-[#E4FF1A]'
                        : 'text-[#272838] hover:bg-white/75'
                    }`}
                  >
                    <span>{st}</span>
                    {count > 0 && (
                      <span
                        className={`font-mono-num text-[11px] tabular-nums ${
                          active ? 'text-[#B1E4E3]' : 'text-[#565A70]'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-[300px] shrink-0">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search event, venue, or slug..."
                aria-label="Search tournaments"
                className="h-11 w-full rounded-[12px] bg-white pl-10 pr-9 text-sm border border-[#CBE9D3] text-[#272838] placeholder:text-[#565A70] focus:outline-none focus:border-[#127475] focus-visible:ring-2 focus-visible:ring-[#127475]/20 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-md text-[#565A70] hover:bg-[#E4FFE6] hover:text-[#272838] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {tournamentsLoading ? (
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-64 rounded-[28px] bg-[#E4FFE6]/60 border border-[#CBE9D3] animate-pulse p-7"
              />
            ))}
          </div>
        ) : visibleTournaments.length === 0 ? (
          <div className="mt-8 rounded-[28px] bg-[#E4FFE6] p-10 text-center border border-[#CBE9D3]">
            <h3 className="font-display text-[26px] font-semibold tracking-[-0.03em] text-[#272838]">
              No tournaments match your filter
            </h3>
            <p className="mt-2 text-sm text-[#565A70] max-w-md mx-auto leading-relaxed">
              {tournaments.length === 0
                ? 'No published tournaments are listed right now. Check back soon for live schedules and standings.'
                : 'Clear the search box or switch tournament status to view all events.'}
            </p>
            {tournaments.length > 0 && (
              <div className="mt-6 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('All');
                  }}
                  className="h-11 rounded-full bg-[#272838] px-6 text-sm font-semibold text-white cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            )}
          </div>
        ) : visibleTournaments.length === 1 ? (
          (() => {
            const t = visibleTournaments[0];
            return (
              <article className="mt-7 rounded-[24px] bg-white p-6 md:p-8 border border-[#CBE9D3] flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-3 min-w-0 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#565A70]">
                    <span className="font-semibold text-[#127475]">{t.status}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">{t.subdomain}</span>
                  </div>
                  <h3 className="font-display text-2xl md:text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-[#272838] text-balance">
                    {t.name}
                  </h3>
                  {t.description && (
                    <p className="text-sm md:text-[15px] text-[#565A70] leading-relaxed line-clamp-2">
                      {t.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-sm text-[#272838]">
                    <div className="inline-flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-[#127475] shrink-0" />
                      <span className="tabular-nums">
                        {t.start_date === t.end_date
                          ? t.start_date
                          : `${t.start_date} — ${t.end_date}`}
                      </span>
                    </div>
                    {t.venue_name && (
                      <div className="inline-flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-[#127475] shrink-0" />
                        <span>{t.venue_name}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 shrink-0 pt-4 lg:pt-0 border-t lg:border-t-0 border-[#CBE9D3]">
                  <button
                    type="button"
                    onClick={() => navigate(`/t/${t.slug}/board`)}
                    className="text-sm font-semibold text-[#127475] hover:underline whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#127475] rounded-md px-2 py-1"
                  >
                    TV Live Board
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/t/${t.slug}`)}
                    className="inline-flex h-11 items-center gap-2 rounded-[12px] bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] whitespace-nowrap shrink-0 cursor-pointer transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#272838]"
                  >
                    <span>Open Portal</span>
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                </div>
              </article>
            );
          })()
        ) : (
          <div className="mt-7 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {visibleTournaments.map((t, idx) => {
              const isSoftMint = idx % 3 === 1;
              return (
                <article
                  key={t.id}
                  className={`flex flex-col justify-between rounded-[24px] p-6 border border-[#CBE9D3] transition-colors ${
                    isSoftMint ? 'bg-[#E4FFE6]/60' : 'bg-[#FFFFFF]'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-medium text-[#565A70]">
                      <span className="font-semibold text-[#127475]">{t.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num truncate">{t.subdomain}</span>
                    </div>

                    <h3 className="mt-2.5 font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.025em] text-[#272838]">
                      {t.name}
                    </h3>

                    {t.description && (
                      <p className="mt-2 text-sm text-[#565A70] line-clamp-2 leading-relaxed">
                        {t.description}
                      </p>
                    )}

                    <div className="mt-4 space-y-1.5 text-sm text-[#272838]">
                      <div className="flex items-center gap-2">
                        <Calendar className="h-4 w-4 text-[#127475] shrink-0" />
                        <span className="tabular-nums">
                          {t.start_date === t.end_date
                            ? t.start_date
                            : `${t.start_date} — ${t.end_date}`}
                        </span>
                      </div>
                      {t.venue_name && (
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 text-[#127475] shrink-0" />
                          <span className="truncate">{t.venue_name}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-6 pt-4 border-t border-[#CBE9D3] flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => navigate(`/t/${t.slug}`)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] whitespace-nowrap shrink-0 cursor-pointer transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#272838]"
                    >
                      <span>Open Portal</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/t/${t.slug}/board`)}
                      className="text-xs font-semibold text-[#127475] hover:underline whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#127475] rounded-md px-1.5 py-1"
                    >
                      TV Live Board
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bento Operations Grid */}
      <section id="operations" className="mx-auto max-w-[1180px] px-4 md:px-5 pb-16 md:pb-[88px]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Dark Bento Feature Tile */}
          <div className="lg:col-span-7 rounded-[28px] bg-[#272838] p-7 md:p-10 text-white border border-[#272838] flex flex-col justify-between gap-8">
            <div className="space-y-4">
              <p className="label-caps text-[#B1E4E3]">Venue Operations</p>
              <h2 className="font-display text-4xl md:text-[52px] font-semibold leading-none tracking-[-0.04em] text-white">
                Excel sheets to <span className="font-serif-accent">signed</span> scorecards.
              </h2>
              <p className="text-base text-[#A9ABC2] max-w-xl leading-[1.55]">
                Validate doubles rosters before import. Size pools to real entries. Drag matches
                across courts and collect player signatures right at the net.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-[18px] bg-[#1B1C28] p-5 border border-[#3B3C55]">
                <div className="label-caps text-[#E4FF1A]">Smart Pools</div>
                <p className="mt-2 text-sm text-[#F4F7FB] leading-relaxed">
                  Five pairs in an eight-slot division stay together in one balanced pool.
                </p>
              </div>
              <div className="rounded-[18px] bg-[#1B1C28] p-5 border border-[#3B3C55]">
                <div className="label-caps text-[#B1E4E3]">Drag &amp; Drop Scheduling</div>
                <p className="mt-2 text-sm text-[#F4F7FB] leading-relaxed">
                  Pin key matches manually onto any court slot and let auto-schedule build around them.
                </p>
              </div>
            </div>
          </div>

          {/* Teal-Tinted Photo Tile */}
          <div className="lg:col-span-5 relative overflow-hidden rounded-[28px] bg-[#127475] min-h-[340px]">
            <picture className="contents">
              <source
                srcSet="/src/assets/images/doubles_action_rally_1797515223087.webp"
                type="image/webp"
              />
              <img
                src="/src/assets/images/doubles_action_rally_1797515223087.jpg"
                alt="Doubles pickleball teammates at the kitchen line"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover teal-photo-tint"
              />
            </picture>
            <div className="absolute inset-0 bg-[#127475]/20 mix-blend-multiply" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#272838] via-[#272838]/35 to-transparent" />
            <div className="relative z-10 h-full flex flex-col justify-end p-7 text-white">
              <span className="label-caps text-[#B1E4E3]">Doubles & Singles</span>
              <p className="mt-2 font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.03em]">
                Zero double-bookings across every division.
              </p>
            </div>
          </div>
        </div>

        {/* Second Bento Row: Photo + Aqua + Chartreuse */}
        <div id="scoring" className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 relative overflow-hidden rounded-[28px] bg-[#127475] min-h-[320px]">
            <picture className="contents">
              <source
                srcSet="/src/assets/images/umpire_match_control_1797515223876.webp"
                type="image/webp"
              />
              <img
                src="/src/assets/images/umpire_match_control_1797515223876.jpg"
                alt="Courtside umpire scoring on tablet"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover teal-photo-tint"
              />
            </picture>
            <div className="absolute inset-0 bg-[#127475]/25 mix-blend-multiply" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#272838] via-[#272838]/35 to-transparent" />
            <div className="relative z-10 h-full flex flex-col justify-end p-7 text-white">
              <span className="label-caps text-[#B1E4E3]">Courtside Tablet</span>
              <p className="mt-2 font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.03em]">
                Offline-ready rally scoring with instant court release.
              </p>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-[28px] bg-[#B1E4E3] p-7 text-[#272838] border border-[#CBE9D3] flex flex-col justify-between">
            <div>
              <span className="label-caps text-[#127475]">Standings Engine</span>
              <h3 className="mt-3 font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.03em]">
                Tiebreakers <span className="font-serif-accent">settled</span> automatically.
              </h3>
              <p className="mt-3 text-sm text-[#272838]/85 leading-relaxed">
                Wins, head-to-head results, point differential, and total points scored — computed
                from signed match records.
              </p>
            </div>
            <div className="pt-6">
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('tournaments');
                  el?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="h-10 rounded-full bg-[#272838] px-5 text-xs font-semibold text-white cursor-pointer"
              >
                View Live Standings
              </button>
            </div>
          </div>

          <div className="lg:col-span-3 relative overflow-hidden rounded-[28px] bg-[#272838] min-h-[320px]">
            <picture className="contents">
              <source
                srcSet="/src/assets/images/championship_podium_awards_1797515224168.webp"
                type="image/webp"
              />
              <img
                src="/src/assets/images/championship_podium_awards_1797515224168.jpg"
                alt="Gold, silver, and bronze pickleball championship medals"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover teal-photo-tint"
              />
            </picture>
            <div className="absolute inset-0 bg-gradient-to-t from-[#272838] via-[#272838]/40 to-transparent" />
            <div className="relative z-10 h-full flex flex-col justify-end p-7 text-white">
              <span className="label-caps text-[#E4FF1A]">Podium</span>
              <p className="mt-1.5 font-display text-xl font-semibold tracking-[-0.03em]">
                Gold, silver & bronze awards per bracket.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Full-Bleed Chartreuse Footer with Giant Wordmark */}
      <footer className="bg-[#E4FF1A] text-[#272838] pt-14 pb-10">
        <div className="mx-auto max-w-[1180px] px-4 md:px-5">
          <div className="flex flex-col md:flex-row justify-between gap-6 border-b border-[#272838]/15 pb-8">
            <p className="max-w-sm text-sm font-medium leading-relaxed">
              Built for directors, umpires, and players who want every court running on time.
            </p>
            <div className="flex flex-wrap gap-6 text-sm font-semibold">
              <button type="button" onClick={() => navigate('/')} className="hover:underline cursor-pointer">
                Directory
              </button>
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('tournaments');
                  el?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="hover:underline cursor-pointer"
              >
                Live Tournaments
              </button>
            </div>
          </div>
          <div className="mt-8 overflow-hidden flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="font-display text-6xl sm:text-8xl md:text-[136px] font-semibold leading-[0.88] tracking-[-0.04em] uppercase text-[#272838]">
              ARENA PRO
            </div>
            <button
              type="button"
              onClick={() => navigate('/organizer')}
              className="self-start sm:self-end text-[11px] font-medium text-[#272838]/35 hover:text-[#272838]/80 transition-colors cursor-pointer"
            >
              Organizer Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
