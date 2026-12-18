import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Radio, X } from 'lucide-react';
import { useTournament, type LiveCallAlertPayload } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { navigate, tournamentBasePath } from '../lib/routing';
import { EntryPlayers, resolveMatchSide } from '../components/MatchupDisplay';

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
    <div className="min-h-screen bg-[#1B1C28] text-[#F4F7FB] flex flex-col justify-between">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-[#B1E4E3]/25 bg-[#127475]/85 backdrop-blur-xl px-6 md:px-10 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate(base || '/')}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#B1E4E3]/35 px-4 text-xs font-medium text-[#E4FFE6] hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Portal
          </button>
          <div className="inline-flex items-center gap-2.5 font-display text-2xl md:text-3xl font-semibold tracking-[-0.04em] text-white">
            <span className="inline-flex h-9 w-9 items-center justify-center overflow-hidden shrink-0">
              <img
                src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                alt="Arena Pro"
                className="h-full w-full object-contain scale-[1.45] mix-blend-screen"
              />
            </span>
            <span>
              {activeTournament?.name ?? 'Tournament'} <span className="font-serif-accent">live</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="inline-flex items-center gap-2 label-caps text-[#B1E4E3]">
            <Radio className={`h-4 w-4 ${realtimeConnected ? 'text-[#E4FF1A]' : 'text-amber-400'}`} />
            <span>{realtimeConnected ? 'Live Sync' : 'Connecting'}</span>
          </div>
          <div className="stat-num text-2xl md:text-3xl text-[#E4FF1A]">{nowStr}</div>
        </div>
      </header>

      {/* Full-Screen Broadcast VS Call Banner: Court Number + Category/Division + Full Player Names */}
      {activeBannerCall && (
        <section
          key={activeBannerCall.nonce}
          aria-label={`Court ${activeBannerCall.courtNumberLabel} matchup call`}
          className="animate-vs-banner fixed inset-0 z-50 flex flex-col justify-between bg-[#06070B] text-white overflow-hidden"
        >
          {/* Subtle Sport Stadium Diagonal Sweep */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.42)_0%,transparent_68%)]" />
          <div className="animate-call-slash pointer-events-none absolute inset-y-0 left-0 w-56 bg-gradient-to-r from-transparent via-[#E4FF1A]/25 to-transparent" />

          {/* Corner Icon-Only Dismiss */}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setCallQueue((prev) => prev.slice(1))}
            className="absolute top-6 right-6 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#3B3C55] bg-[#1B1C28]/80 text-[#A9ABC2] hover:bg-[#272838] hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Top Bar */}
          <div className="relative z-10 pt-8 sm:pt-10 px-6 text-center space-y-2">
            <div className="label-caps text-[#B1E4E3] tracking-[0.2em]">
              NOW CALLING TO COURT
            </div>
            <div className="animate-vs-court font-sport text-5xl sm:text-7xl tracking-[0.06em] leading-none text-white">
              COURT <span className="text-[#E4FF1A]">{activeBannerCall.courtNumberLabel}</span>
            </div>
            {(activeBannerCall.categoryName || activeBannerCall.divisionName || activeBannerCall.eventLabel) && (
              <div className="inline-flex items-center rounded-full border border-[#E4FF1A]/50 bg-[#1B1C28]/90 px-4 py-1 text-sm sm:text-base font-semibold text-[#E4FF1A]">
                {[activeBannerCall.categoryName, activeBannerCall.divisionName]
                  .filter(Boolean)
                  .join(' · ') || activeBannerCall.eventLabel}
              </div>
            )}
          </div>

          {/* Centered Full-Screen Pair 1 [Logo + VS] Pair 2 */}
          <div className="relative z-10 flex-1 flex items-center justify-center px-6 sm:px-12 py-6">
            <div className="w-full max-w-6xl grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-6 md:gap-12">
              {/* Pair 1 Full Names */}
              <div className="animate-vs-pair-left text-center min-w-0">
                <div className="flex flex-col gap-2 items-center">
                  {activeBannerCall.sideANames.map((playerName, idx) => (
                    <span
                      key={`${playerName}-${idx}`}
                      className="font-sport text-4xl sm:text-6xl lg:text-[64px] text-white tracking-[0.02em] leading-[1.02] break-words"
                    >
                      {playerName}
                    </span>
                  ))}
                </div>
              </div>

              {/* Center Logo + VS Clash */}
              <div className="animate-vs-logo relative mx-auto flex flex-col items-center justify-center shrink-0">
                <div className="animate-vs-ring pointer-events-none absolute h-28 w-28 sm:h-32 sm:w-32 rounded-full border-2 border-[#E4FF1A]/60" />
                <div className="relative flex h-24 w-24 sm:h-28 sm:w-28 items-center justify-center rounded-full bg-[#127475]/30 border border-[#E4FF1A]/50">
                  <img
                    src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                    alt="Arena Pro"
                    className="h-20 w-20 sm:h-24 sm:w-24 object-contain scale-[1.25] mix-blend-screen"
                  />
                </div>
                <span className="font-sport -mt-3 relative z-10 rounded-[6px] bg-[#E4FF1A] px-3.5 py-0.5 text-xl sm:text-2xl leading-none text-[#06070B] tracking-[0.08em]">
                  VS
                </span>
              </div>

              {/* Pair 2 Full Names */}
              <div className="animate-vs-pair-right text-center min-w-0">
                <div className="flex flex-col gap-2 items-center">
                  {activeBannerCall.sideBNames.map((playerName, idx) => (
                    <span
                      key={`${playerName}-${idx}`}
                      className="font-sport text-4xl sm:text-6xl lg:text-[64px] text-white tracking-[0.02em] leading-[1.02] break-words"
                    >
                      {playerName}
                    </span>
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
      <main className="flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 md:px-10 py-8">
        {courtBoards.length === 0 ? (
          <div className="rounded-[28px] bg-[#272838] p-12 text-center border border-[#3B3C55]">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em]">
              No active courts configured
            </h2>
            <p className="mt-2 text-sm text-[#A9ABC2]">
              Add courts in the Admin Console to broadcast live scores.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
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
                  className={`h-[344px] rounded-[24px] bg-[#06070B] border overflow-hidden flex flex-col justify-between transition-all ${
                    isCourtCalled
                      ? 'border-2 border-[#E4FF1A] animate-court-pulse'
                      : isCourtLive
                        ? 'border-[#127475]'
                        : 'border-[#3B3C55]'
                  }`}
                >
                  {/* Court Number Header */}
                  <div className="h-[56px] shrink-0 px-5 bg-[#1B1C28] border-b border-[#3B3C55] flex items-center justify-between">
                    <span className="font-sport text-2xl sm:text-[28px] tracking-[0.04em] text-white">
                      COURT{' '}
                      <span className={isCourtLive || isCourtCalled ? 'text-[#E4FF1A]' : 'text-[#B1E4E3]'}>
                        {courtNumberLabel}
                      </span>
                    </span>
                    <span
                      className={`font-sport text-sm tracking-[0.08em] ${
                        isCourtLive || isCourtCalled
                          ? 'text-[#E4FF1A]'
                          : liveMatch
                            ? 'text-[#B1E4E3]'
                            : 'text-[#A9ABC2]'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  {/* Fixed-Size Centered Matchup Area + Bottom-Middle Category & Division */}
                  <div className="flex-1 min-h-0 flex flex-col justify-between px-4 py-4 bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.18)_0%,transparent_70%)] overflow-hidden">
                    {liveMatch && sideA && sideB ? (
                      <>
                        <div
                          key={`${liveMatch.id}:${isCourtCalled ? 'called' : 'steady'}`}
                          className="flex-1 min-h-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2"
                        >
                          {/* Pair 1 Centered */}
                          <div
                            className={`min-w-0 flex flex-col items-center justify-center text-center gap-2 ${
                              isCourtCalled ? 'animate-vs-pair-left' : ''
                            }`}
                          >
                            <div className="h-[48px] w-full flex flex-col items-center justify-center leading-tight gap-0.5 overflow-hidden">
                              {sideA.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-sport text-lg sm:text-xl tracking-[0.02em] truncate w-full text-center ${
                                    sideA.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideA.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex flex-col items-center justify-center gap-0.5">
                              <span className="stat-num text-5xl sm:text-[54px] leading-none text-[#E4FF1A]">
                                {currentGame?.score_a ?? 0}
                              </span>
                              <span className="h-4 font-sport text-[11px] tracking-[0.08em] text-[#B1E4E3]">
                                {currentGame?.serving_side === 'A' && isCourtLive
                                  ? `SRV ${currentGame.server_number}`
                                  : ''}
                              </span>
                            </div>
                          </div>

                          {/* Center Logo + VS */}
                          <div
                            className={`flex flex-col items-center justify-center shrink-0 px-1 ${
                              isCourtCalled ? 'animate-vs-logo' : ''
                            }`}
                          >
                            <div className="h-11 w-11 sm:h-12 sm:w-12 rounded-full bg-[#127475]/20 border border-[#3B3C55] flex items-center justify-center">
                              <img
                                src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                                alt="Arena Pro"
                                className="h-9 w-9 sm:h-10 sm:w-10 object-contain scale-[1.25] mix-blend-screen"
                              />
                            </div>
                            <span className="font-sport -mt-2 rounded-[5px] bg-[#E4FF1A] px-2 py-0.5 text-xs leading-none text-[#06070B] tracking-[0.08em]">
                              VS
                            </span>
                          </div>

                          {/* Pair 2 Centered */}
                          <div
                            className={`min-w-0 flex flex-col items-center justify-center text-center gap-2 ${
                              isCourtCalled ? 'animate-vs-pair-right' : ''
                            }`}
                          >
                            <div className="h-[48px] w-full flex flex-col items-center justify-center leading-tight gap-0.5 overflow-hidden">
                              {sideB.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-sport text-lg sm:text-xl tracking-[0.02em] truncate w-full text-center ${
                                    sideB.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideB.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex flex-col items-center justify-center gap-0.5">
                              <span className="stat-num text-5xl sm:text-[54px] leading-none text-white">
                                {currentGame?.score_b ?? 0}
                              </span>
                              <span className="h-4 font-sport text-[11px] tracking-[0.08em] text-[#B1E4E3]">
                                {currentGame?.serving_side === 'B' && isCourtLive
                                  ? `SRV ${currentGame.server_number}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Bottom Middle of Card: Category & Division (+ Set Scores if multi-set) */}
                        <div className="shrink-0 pt-2 text-center space-y-0.5">
                          {liveMatch.games.length > 1 && (
                            <div className="text-[10.5px] font-mono-num text-[#B1E4E3] truncate">
                              {liveMatch.games
                                .map((g) => `G${g.game_number} ${g.score_a}-${g.score_b}`)
                                .join(' · ')}
                            </div>
                          )}
                          <div className="text-xs font-semibold text-[#B1E4E3] truncate">
                            {categoryDivisionLabel}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center text-center gap-1">
                        <span className="font-sport text-2xl tracking-[0.04em] text-[#3B3C55]">
                          OPEN COURT
                        </span>
                        <span className="text-[11px] text-[#565A70]">Ready for players</span>
                      </div>
                    )}
                  </div>

                  {/* Fixed-Height Footer Strip */}
                  <div className="h-[44px] shrink-0 px-4 bg-[#1B1C28] border-t border-[#3B3C55] text-xs flex items-center justify-center text-center">
                    {nextMatch && nextSideA && nextSideB ? (
                      <div className="min-w-0 w-full flex items-center justify-center gap-2 truncate">
                        <span className="font-sport text-xs tracking-[0.06em] text-[#E4FF1A] shrink-0">
                          NEXT
                        </span>
                        <span className="font-semibold text-[#F4F7FB] truncate">
                          {nextSideA.names
                            .map((n) => formatInitialLastName(n, nextSideA.isPlaceholder))
                            .join(' / ')}
                        </span>
                        <span className="font-sport text-[11px] text-[#E4FF1A] shrink-0">VS</span>
                        <span className="font-semibold text-[#B1E4E3] truncate">
                          {nextSideB.names
                            .map((n) => formatInitialLastName(n, nextSideB.isPlaceholder))
                            .join(' / ')}
                        </span>
                      </div>
                    ) : (
                      <span className="text-[11px] font-medium text-[#565A70]">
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
        <footer className="border-t border-[#3B3C55] bg-[#1B1C28] px-6 md:px-10 py-3.5">
          <div className="font-sport text-sm tracking-[0.08em] text-[#B1E4E3] mb-2">
            ON DECK
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {upcomingQueue.map((m) => {
              const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
              const sB = resolveMatchSide(m.participantB, poolMap, matchMap);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-[14px] bg-[#06070B] px-3.5 py-2.5 border border-[#3B3C55] gap-3"
                >
                  <div className="min-w-0 flex-1 flex items-center justify-center gap-2 truncate text-center">
                    <span className="font-medium text-white truncate">
                      {sA.names.map((n) => formatInitialLastName(n, sA.isPlaceholder)).join(' / ')}
                    </span>
                    <span className="font-sport text-xs text-[#E4FF1A] shrink-0">VS</span>
                    <span className="font-medium text-[#A9ABC2] truncate">
                      {sB.names.map((n) => formatInitialLastName(n, sB.isPlaceholder)).join(' / ')}
                    </span>
                  </div>
                  <span className="font-sport text-sm tracking-[0.04em] text-[#E4FF1A] shrink-0">
                    {m.court?.name ?? 'QUEUE'}
                  </span>
                </div>
              );
            })}
          </div>
        </footer>
      )}
    </div>
  );
};
