import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Radio, X } from 'lucide-react';
import { useTournament, type LiveCallAlertPayload } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { navigate, tournamentBasePath } from '../lib/routing';
import { resolveMatchSide } from '../components/MatchupDisplay';

interface LiveBoardPageProps {
  slug: string;
}

function formatCourtNumber(courtName?: string | null, displayOrder = 0): string {
  const numMatch = (courtName ?? '').match(/\d+/);
  if (numMatch) return numMatch[0].padStart(2, '0');
  return String(displayOrder + 1).padStart(2, '0');
}

function formatInitialLastName(rawName: string, isPlaceholder = false): string {
  const trimmed = rawName.trim();
  if (!trimmed) return 'TBD';
  if (
    isPlaceholder ||
    trimmed === 'TBD' ||
    trimmed === 'BYE' ||
    trimmed.includes('#') ||
    /^(Winner|Loser|Pool|Seed)\b/i.test(trimmed)
  ) {
    return trimmed;
  }

  // Handle "Last, First Middle" format
  if (trimmed.includes(',')) {
    const [lastPart, givenPart] = trimmed.split(',').map((s) => s.trim());
    const firstToken = givenPart?.split(/\s+/)[0];
    if (lastPart && firstToken) {
      return `${firstToken[0].toUpperCase()}. ${lastPart}`;
    }
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) return tokens[0];
  const suffixes = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);
  let lastName = tokens[tokens.length - 1];
  if (tokens.length >= 3 && suffixes.has(lastName.toLowerCase())) {
    lastName = `${tokens[tokens.length - 2]} ${lastName}`;
  }
  const firstInitial = tokens[0][0].toUpperCase();
  return `${firstInitial}. ${lastName}`;
}

export const LiveBoardPage: React.FC<LiveBoardPageProps> = ({ slug }) => {
  const {
    activeTournament,
    courts,
    pools,
    matches,
    playerCalls,
    realtimeConnected,
    latestCallAlert,
    resetSequence,
    loadTournamentBySlug,
  } = useTournament();

  const [callQueue, setCallQueue] = useState<LiveCallAlertPayload[]>([]);
  const seenCallKeysRef = useRef<Set<string>>(new Set());
  const mountedAtRef = useRef<number>(Date.now());

  const [nowStr, setNowStr] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  useEffect(() => {
    const id = setInterval(() => {
      setNowStr(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZone: activeTournament?.time_zone || undefined,
        })
      );
    }, 1000);
    return () => clearInterval(id);
  }, [activeTournament?.time_zone]);

  const enqueueCallBanner = (alert: LiveCallAlertPayload) => {
    const dedupKey = `${alert.matchId}:${alert.callNumber}`;
    if (seenCallKeysRef.current.has(dedupKey)) return;
    seenCallKeysRef.current.add(dedupKey);
    setCallQueue((prev) => [...prev, alert]);
  };

  useEffect(() => {
    if (!latestCallAlert) return;
    enqueueCallBanner(latestCallAlert);
  }, [latestCallAlert]);

  useEffect(() => {
    if (resetSequence === 0) return;
    seenCallKeysRef.current.clear();
    setCallQueue([]);
  }, [resetSequence]);

  useEffect(() => {
    const matchMap = new Map(matches.map((m) => [m.id, m]));
    const courtMap = new Map(courts.map((c) => [c.id, c]));
    const poolMap = new Map(pools.map((p) => [p.id, p]));

    for (const c of playerCalls) {
      if (c.acknowledged_at) continue;
      const calledMs = new Date(c.called_at).getTime();
      if (!Number.isFinite(calledMs) || calledMs < mountedAtRef.current - 5000) continue;
      const m = matchMap.get(c.match_id);
      if (!m) continue;
      const court = courtMap.get(c.court_id);
      const courtName = court?.name ?? 'Court';
      const courtNumberLabel = formatCourtNumber(courtName, court?.display_order ?? 0);
      const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
      const sB = resolveMatchSide(m.participantB, poolMap, matchMap);
      const categoryName = m.event?.category?.name ?? '';
      const divisionName = m.event?.division?.name ?? '';
      const eventLabel =
        [categoryName, divisionName].filter(Boolean).join(' · ') ||
        m.event?.label ||
        'Tournament Match';

      enqueueCallBanner({
        nonce: c.id,
        matchId: m.id,
        matchNumber: m.match_number,
        courtId: c.court_id,
        courtName,
        courtNumberLabel,
        categoryName: categoryName || eventLabel,
        divisionName: divisionName || m.stage,
        eventLabel,
        eventColor: m.event?.calendar_color || '#E4FF1A',
        sideANames: sA.names,
        sideBNames: sB.names,
        callNumber: c.call_number,
        calledAt: c.called_at,
      });
    }
  }, [playerCalls, matches, courts, pools]);

  const activeBannerCall = callQueue[0] ?? null;

  useEffect(() => {
    if (!activeBannerCall) return;
    const timer = window.setTimeout(() => {
      setCallQueue((prev) => prev.slice(1));
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [activeBannerCall]);

  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);
  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const courtBoards = useMemo(() => {
    return courts
      .filter((c) => c.is_active)
      .sort((a, b) => a.display_order - b.display_order)
      .map((court, idx) => {
        const queue = getCourtMatchQueue(court.id, matches);
        return {
          court,
          courtNumberLabel: formatCourtNumber(court.name, idx),
          liveMatch: queue.activeMatch,
          nextMatch: queue.queuedMatches[0] ?? null,
        };
      });
  }, [courts, matches]);

  const upcomingQueue = useMemo(() => {
    return matches.filter((m) => m.status === 'Upcoming' || m.status === 'Called').slice(0, 6);
  }, [matches]);

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : `/t/${slug}`;

  return (
    <div className="min-h-screen bg-[#141622] text-[#F4F7FB] flex flex-col justify-between">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-[#B1E4E3]/20 bg-[#127475]/90 backdrop-blur-xl shadow-[0_12px_32px_-12px_rgba(0,0,0,0.65)] px-6 md:px-10 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate(base || '/')}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#B1E4E3]/35 bg-[#0F5F60]/60 px-4 text-sm font-medium text-[#E4FFE6] hover:text-white hover:border-[#E4FF1A]/60 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Portal
          </button>
          <div className="inline-flex items-center gap-3 font-display text-2xl sm:text-3xl md:text-4xl font-semibold tracking-[-0.04em] text-white">
            <span className="inline-flex h-12 w-12 items-center justify-center overflow-hidden shrink-0">
              <picture className="contents">
                <source srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp" type="image/webp" />
                <img
                  src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                  alt="Arena Pro"
                  decoding="async"
                  className="h-full w-full object-contain scale-[1.55] mix-blend-screen"
                />
              </picture>
            </span>
            <span>
              {activeTournament?.name ?? 'Tournament'} <span className="font-serif-accent">live</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold uppercase tracking-[0.14em] text-[#B1E4E3]">
            <Radio className={`h-4 w-4 ${realtimeConnected ? 'text-[#E4FF1A]' : 'text-amber-400'}`} />
            <span>{realtimeConnected ? 'Live Sync' : 'Backup Sync'}</span>
          </div>
          <div className="stat-num text-2xl sm:text-3xl md:text-4xl text-[#E4FF1A] border-l border-[#B1E4E3]/25 pl-5">
            {nowStr}
          </div>
        </div>
      </header>

      {/* Full-Screen Broadcast VS Call Banner: Staged Depth, Partitioned Player Panels, High-Visibility Names */}
      {activeBannerCall && (
        <section
          key={activeBannerCall.nonce}
          aria-label={`Court ${activeBannerCall.courtNumberLabel} matchup call`}
          className="animate-vs-banner fixed inset-0 z-50 flex flex-col justify-between bg-[#05070B] text-white overflow-hidden"
        >
          {/* Layered Stadium Spotlights & Horizon Court Floor */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(18,116,117,0.38)_0%,transparent_52%),radial-gradient(ellipse_at_top_right,rgba(228,255,26,0.14)_0%,transparent_48%),radial-gradient(circle_at_center,rgba(18,116,117,0.24)_0%,transparent_66%)]" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#127475]/20 to-transparent" />
          <div className="pointer-events-none absolute inset-x-12 bottom-10 h-px bg-gradient-to-r from-transparent via-[#B1E4E3]/20 to-transparent" />
          <div className="animate-call-slash pointer-events-none absolute inset-y-0 left-0 w-64 bg-gradient-to-r from-transparent via-[#E4FF1A]/20 to-transparent" />

          {/* Corner Icon-Only Dismiss */}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setCallQueue((prev) => prev.slice(1))}
            className="absolute top-6 right-6 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#3B3C55] bg-[#141724]/90 text-[#A9ABC2] hover:bg-[#272838] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Lowered Top Bar: Court Number + Category / Division Partition */}
          <div className="relative z-10 pt-14 sm:pt-20 md:pt-24 px-6 text-center flex flex-col items-center">
            <div className="text-xs sm:text-sm font-semibold uppercase text-[#B1E4E3] tracking-[0.24em]">
              NOW CALLING TO COURT
            </div>
            <div className="animate-vs-court mt-2 font-sport text-6xl sm:text-8xl tracking-[0.06em] leading-none text-white drop-shadow-[0_6px_18px_rgba(0,0,0,0.85)]">
              COURT <span className="text-[#E4FF1A]">{activeBannerCall.courtNumberLabel}</span>
            </div>
            {(activeBannerCall.categoryName || activeBannerCall.divisionName || activeBannerCall.eventLabel) && (
              <div className="mt-4 border-y border-[#E4FF1A]/35 bg-[#127475]/25 px-10 py-2 text-lg sm:text-2xl font-bold tracking-wide text-[#E4FF1A]">
                {[activeBannerCall.categoryName, activeBannerCall.divisionName]
                  .filter(Boolean)
                  .join(' · ') || activeBannerCall.eventLabel}
              </div>
            )}
          </div>

          {/* Centered Partitioned Matchup Stage: Elevated Side Panels + Center Net Beam */}
          <div className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-8 lg:px-12 pt-3 pb-10">
            <div className="relative w-full max-w-[1400px] grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-stretch gap-5 md:gap-7">
              {/* Pair 1 Panel */}
              <div className="animate-vs-pair-left relative overflow-hidden rounded-[24px] bg-gradient-to-br from-[#181D2E] via-[#101420] to-[#090B12] border border-[#B1E4E3]/25 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.12)] px-6 py-8 sm:px-10 sm:py-12 flex flex-col items-center justify-center text-center">
                <div className="pointer-events-none absolute inset-x-10 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#E4FF1A] to-transparent" />
                <div className="text-xs sm:text-sm font-semibold uppercase text-[#E4FF1A]/85 mb-5 tracking-[0.22em]">
                  Side A
                </div>
                <div className="w-full flex flex-col items-center justify-center gap-4">
                  {activeBannerCall.sideANames.map((playerName, idx) => (
                    <React.Fragment key={`${playerName}-${idx}`}>
                      {idx > 0 && (
                        <div className="h-px w-28 bg-gradient-to-r from-transparent via-[#B1E4E3]/35 to-transparent" />
                      )}
                      <span className="font-display font-bold text-4xl sm:text-[54px] lg:text-[66px] xl:text-[74px] text-white tracking-[-0.02em] leading-[1.06] break-words drop-shadow-[0_4px_14px_rgba(0,0,0,0.95)]">
                        {playerName}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {/* Center Partition Beam + Arena Pro VS Crest */}
              <div className="animate-vs-logo relative mx-auto flex flex-col items-center justify-center shrink-0 px-3">
                <div className="animate-vs-beam hidden md:block pointer-events-none absolute -inset-y-12 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#E4FF1A]/60 to-transparent" />
                <div className="animate-vs-ring pointer-events-none absolute h-40 w-40 sm:h-48 sm:w-48 rounded-full border-2 border-[#E4FF1A]/65" />
                <div className="animate-vs-ring-delayed pointer-events-none absolute h-40 w-40 sm:h-48 sm:w-48 rounded-full border border-[#B1E4E3]/45" />
                <div className="relative flex h-32 w-32 sm:h-40 sm:w-40 items-center justify-center rounded-full bg-gradient-to-b from-[#162730] to-[#0A0F16] border-2 border-[#E4FF1A]/60 shadow-[0_18px_40px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)]">
                  <picture className="contents">
                    <source srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp" type="image/webp" />
                    <img
                      src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                      alt="Arena Pro"
                      decoding="async"
                      className="h-28 w-28 sm:h-36 sm:w-36 object-contain scale-[1.4] mix-blend-screen"
                    />
                  </picture>
                </div>
                <span className="font-sport -mt-4 relative z-10 rounded-[10px] bg-[#E4FF1A] px-6 py-1.5 text-3xl sm:text-4xl leading-none text-[#06070B] tracking-[0.12em] shadow-[0_6px_24px_rgba(228,255,26,0.45)]">
                  VS
                </span>
              </div>

              {/* Pair 2 Panel */}
              <div className="animate-vs-pair-right relative overflow-hidden rounded-[24px] bg-gradient-to-bl from-[#181D2E] via-[#101420] to-[#090B12] border border-[#B1E4E3]/25 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.12)] px-6 py-8 sm:px-10 sm:py-12 flex flex-col items-center justify-center text-center">
                <div className="pointer-events-none absolute inset-x-10 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#B1E4E3] to-transparent" />
                <div className="text-xs sm:text-sm font-semibold uppercase text-[#B1E4E3] mb-5 tracking-[0.22em]">
                  Side B
                </div>
                <div className="w-full flex flex-col items-center justify-center gap-4">
                  {activeBannerCall.sideBNames.map((playerName, idx) => (
                    <React.Fragment key={`${playerName}-${idx}`}>
                      {idx > 0 && (
                        <div className="h-px w-28 bg-gradient-to-r from-transparent via-[#B1E4E3]/35 to-transparent" />
                      )}
                      <span className="font-display font-bold text-4xl sm:text-[54px] lg:text-[66px] xl:text-[74px] text-white tracking-[-0.02em] leading-[1.06] break-words drop-shadow-[0_4px_14px_rgba(0,0,0,0.95)]">
                        {playerName}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 9s Broadcast Progress Bar */}
          <div className="relative z-10 h-2 w-full bg-[#1B1C28]">
            <div className="animate-call-progress h-full w-full bg-[#E4FF1A]" />
          </div>
        </section>
      )}

      {/* Sporty Live Board Court Grid */}
      <main className="flex-1 mx-auto w-full max-w-[1520px] px-4 sm:px-6 md:px-10 py-8">
        {courtBoards.length === 0 ? (
          <div className="rounded-[28px] bg-[#1B1E2B] p-12 text-center border border-[#2D3147]">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em]">
              No active courts configured
            </h2>
            <p className="mt-2 text-base text-[#A9ABC2]">
              Add courts in the Admin Console to broadcast live scores.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {courtBoards.map(({ court, courtNumberLabel, liveMatch, nextMatch }) => {
              const currentGame = liveMatch?.games[liveMatch.games.length - 1] ?? null;
              const isCourtCalled = liveMatch?.status === 'Called';
              const isCourtLive = liveMatch?.status === 'In Progress';
              const sideA = liveMatch
                ? resolveMatchSide(liveMatch.participantA, poolMap, matchMap)
                : null;
              const sideB = liveMatch
                ? resolveMatchSide(liveMatch.participantB, poolMap, matchMap)
                : null;
              const statusLabel = isCourtLive
                ? 'LIVE'
                : isCourtCalled
                  ? 'CALLED'
                  : liveMatch?.status === 'Disputed'
                    ? 'DISPUTED'
                    : liveMatch
                      ? 'SIGNING'
                      : 'OPEN';

              const nextSideA = nextMatch
                ? resolveMatchSide(nextMatch.participantA, poolMap, matchMap)
                : null;
              const nextSideB = nextMatch
                ? resolveMatchSide(nextMatch.participantB, poolMap, matchMap)
                : null;
              const categoryDivisionLabel = liveMatch
                ? [liveMatch.event?.category?.name, liveMatch.event?.division?.name]
                    .filter(Boolean)
                    .join(' · ') ||
                  liveMatch.event?.label ||
                  liveMatch.stage
                : '';

              return (
                <div
                  key={court.id}
                  className={`min-h-[430px] sm:h-[436px] rounded-[24px] bg-[#090B12] overflow-hidden flex flex-col justify-between shadow-[0_22px_50px_-16px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.08)] transition-all ${
                    isCourtCalled
                      ? 'border-2 border-[#E4FF1A] animate-court-pulse'
                      : isCourtLive
                        ? 'border border-[#127475]'
                        : 'border border-[#2A2D42]'
                  }`}
                >
                  {/* Partition 1: Recessed Court Header */}
                  <div className="h-[64px] shrink-0 px-5 bg-gradient-to-b from-[#1D2030] to-[#131624] border-b border-[#2A2D42] flex items-center justify-between gap-2">
                    <span className="font-sport text-[28px] sm:text-[34px] tracking-[0.04em] text-white">
                      COURT{' '}
                      <span className={isCourtLive || isCourtCalled ? 'text-[#E4FF1A]' : 'text-[#B1E4E3]'}>
                        {courtNumberLabel}
                      </span>
                    </span>
                    <div className="flex items-center gap-3 min-w-0">
                      {liveMatch?.active_umpire && (
                        <span className="text-xs sm:text-sm font-semibold text-[#B1E4E3] truncate max-w-[140px]">
                          Ump: {liveMatch.active_umpire.display_name}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1.5 font-sport text-base sm:text-lg tracking-[0.12em] shrink-0 ${
                          isCourtLive || isCourtCalled
                            ? 'text-[#E4FF1A]'
                            : liveMatch
                              ? 'text-[#B1E4E3]'
                              : 'text-[#8B8FA8]'
                        }`}
                      >
                        {isCourtLive && <Radio className="h-4 w-4 text-[#E4FF1A]" />}
                        {statusLabel}
                      </span>
                    </div>
                  </div>

                  {/* Partition 2: Split Matchup Stage + Bottom-Middle Category & Division */}
                  <div className="relative flex-1 min-h-0 flex flex-col justify-between bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.20)_0%,transparent_72%)] overflow-hidden">
                    {liveMatch && sideA && sideB ? (
                      <>
                        <div
                          key={`${liveMatch.id}:${isCourtCalled ? 'called' : 'steady'}`}
                          className="relative flex-1 min-h-0 grid grid-cols-[1fr_76px_1fr] sm:grid-cols-[1fr_92px_1fr] items-stretch"
                        >
                          {/* Center Vertical Net Partition Line */}
                          <div className="pointer-events-none absolute inset-y-3 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#3B3C55] to-transparent" />

                          {/* Left Partition: Pair 1 */}
                          <div
                            className={`min-w-0 flex flex-col justify-between text-center bg-gradient-to-b from-[#131828]/80 to-[#0B0E17]/60 ${
                              isCourtCalled ? 'animate-vs-pair-left' : ''
                            }`}
                          >
                            <div className="h-[112px] px-3 flex flex-col items-center justify-center gap-1.5 overflow-hidden">
                              {sideA.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-display font-bold text-[23px] sm:text-[27px] leading-[1.15] tracking-[-0.02em] truncate w-full text-center drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                                    sideA.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideA.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex-1 border-t border-[#24283D] bg-[#06080E]/90 shadow-[inset_0_4px_12px_rgba(0,0,0,0.85)] px-2 py-3 flex flex-col items-center justify-center">
                              <span className="stat-num text-[64px] sm:text-[74px] leading-none font-semibold text-[#E4FF1A]">
                                {currentGame?.score_a ?? 0}
                              </span>
                              <span className="mt-2 h-5 font-sport text-[13px] sm:text-sm tracking-[0.14em] text-[#B1E4E3]">
                                {currentGame?.serving_side === 'A' && isCourtLive
                                  ? `SRV ${currentGame.server_number}`
                                  : ''}
                              </span>
                            </div>
                          </div>

                          {/* Center Column: Arena Pro Crest + VS */}
                          <div
                            className={`relative z-10 flex flex-col items-center justify-center shrink-0 ${
                              isCourtCalled ? 'animate-vs-logo' : ''
                            }`}
                          >
                            <div className="h-16 w-16 sm:h-[74px] sm:w-[74px] rounded-full bg-[#131A26] border border-[#3B3C55] shadow-[0_8px_20px_rgba(0,0,0,0.75)] flex items-center justify-center">
                              <picture className="contents">
                                <source
                                  srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp"
                                  type="image/webp"
                                />
                                <img
                                  src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                                  alt="Arena Pro"
                                  decoding="async"
                                  className="h-14 w-14 sm:h-16 sm:w-16 object-contain scale-[1.35] mix-blend-screen"
                                />
                              </picture>
                            </div>
                            <span className="font-sport -mt-3 rounded-[7px] bg-[#E4FF1A] px-3 py-1 text-base sm:text-lg leading-none text-[#06070B] tracking-[0.1em] shadow-[0_4px_12px_rgba(0,0,0,0.6)]">
                              VS
                            </span>
                          </div>

                          {/* Right Partition: Pair 2 */}
                          <div
                            className={`min-w-0 flex flex-col justify-between text-center bg-gradient-to-b from-[#111524]/80 to-[#0B0E17]/60 ${
                              isCourtCalled ? 'animate-vs-pair-right' : ''
                            }`}
                          >
                            <div className="h-[112px] px-3 flex flex-col items-center justify-center gap-1.5 overflow-hidden">
                              {sideB.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-display font-bold text-[23px] sm:text-[27px] leading-[1.15] tracking-[-0.02em] truncate w-full text-center drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                                    sideB.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideB.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex-1 border-t border-[#24283D] bg-[#06080E]/90 shadow-[inset_0_4px_12px_rgba(0,0,0,0.85)] px-2 py-3 flex flex-col items-center justify-center">
                              <span className="stat-num text-[64px] sm:text-[74px] leading-none font-semibold text-white">
                                {currentGame?.score_b ?? 0}
                              </span>
                              <span className="mt-2 h-5 font-sport text-[13px] sm:text-sm tracking-[0.14em] text-[#B1E4E3]">
                                {currentGame?.serving_side === 'B' && isCourtLive
                                  ? `SRV ${currentGame.server_number}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Partition 3: Bottom-Middle Category & Division Bar */}
                        <div className="min-h-[44px] py-1.5 shrink-0 border-t border-[#232638] bg-[#0D1019] px-4 flex items-center justify-center gap-3 text-center">
                          <span className="text-sm sm:text-[15px] font-semibold text-[#B1E4E3] truncate">
                            {categoryDivisionLabel}
                          </span>
                          {liveMatch.games.length > 1 && (
                            <span className="text-xs sm:text-[13px] font-mono-num text-[#E4FF1A] border-l border-[#2A2D42] pl-2.5 shrink-0">
                              {liveMatch.games
                                .map((g) => `G${g.game_number} ${g.score_a}-${g.score_b}`)
                                .join(' · ')}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="relative flex-1 flex flex-col items-center justify-center p-6 text-center">
                        <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#23263A] to-transparent" />
                        <div className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#23263A] to-transparent" />
                        <div className="relative z-10 bg-[#090B12] px-4 py-2">
                          <div className="font-sport text-3xl sm:text-4xl tracking-[0.06em] text-[#8B8FA8]">
                            OPEN COURT
                          </div>
                          <div className="mt-1 text-sm font-medium text-[#6B708A]">
                            Awaiting Match Control call
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Partition 4: Fixed-Height Footer NEXT Strip */}
                  <div className="h-[52px] shrink-0 px-4 bg-[#141724] border-t border-[#2A2D42] text-sm sm:text-[15px] flex items-center justify-center text-center">
                    {nextMatch && nextSideA && nextSideB ? (
                      <div className="min-w-0 w-full flex items-center justify-center truncate">
                        <span className="font-sport text-sm sm:text-base tracking-[0.08em] text-[#E4FF1A] border-r border-[#2E3248] pr-2.5 mr-2.5 shrink-0">
                          NEXT
                        </span>
                        <span className="font-semibold text-white truncate">
                          {nextSideA.names
                            .map((n) => formatInitialLastName(n, nextSideA.isPlaceholder))
                            .join(' / ')}
                        </span>
                        <span className="font-sport text-xs sm:text-sm text-[#E4FF1A] mx-2 shrink-0">
                          VS
                        </span>
                        <span className="font-semibold text-[#B1E4E3] truncate">
                          {nextSideB.names
                            .map((n) => formatInitialLastName(n, nextSideB.isPlaceholder))
                            .join(' / ')}
                        </span>
                      </div>
                    ) : (
                      <span className="text-sm font-medium text-[#6B708A]">
                        No next match queued
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {upcomingQueue.length > 0 && (
        <footer className="border-t border-[#2A2D42] bg-[#10131D] px-6 md:px-10 py-4">
          <div className="mx-auto max-w-[1520px]">
            <div className="font-sport text-base sm:text-lg tracking-[0.1em] text-[#B1E4E3] mb-3">
              ON DECK
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-sm sm:text-[15px]">
              {upcomingQueue.map((m) => {
                const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
                const sB = resolveMatchSide(m.participantB, poolMap, matchMap);
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-[14px] bg-[#161926] px-4 py-3 border border-[#2A2D42] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] gap-3"
                  >
                    <div className="min-w-0 flex-1 flex items-center justify-center gap-2 truncate text-center">
                      <span className="font-semibold text-white truncate">
                        {sA.names.map((n) => formatInitialLastName(n, sA.isPlaceholder)).join(' / ')}
                      </span>
                      <span className="font-sport text-xs sm:text-sm text-[#E4FF1A] shrink-0">VS</span>
                      <span className="font-semibold text-[#B1E4E3] truncate">
                        {sB.names.map((n) => formatInitialLastName(n, sB.isPlaceholder)).join(' / ')}
                      </span>
                    </div>
                    <span className="font-sport text-base tracking-[0.05em] text-[#E4FF1A] border-l border-[#2A2D42] pl-3 shrink-0">
                      {m.court?.name ?? 'QUEUE'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
};
