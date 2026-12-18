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
          liveMatch: queue.spotlightMatch,
          nextMatch: queue.nextQueuedMatch,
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

      {/* Sporty Broadcast VS Call Banner: Court Number + Pair 1 [Logo/VS] Pair 2 */}
      {activeBannerCall && (
        <section
          key={activeBannerCall.nonce}
          aria-label={`Court ${activeBannerCall.courtNumberLabel} matchup call`}
          className="animate-vs-banner mx-4 sm:mx-6 md:mx-10 mt-5 relative overflow-hidden rounded-[24px] border-2 border-[#E4FF1A] bg-[#06070B] text-white shadow-2xl"
        >
          {/* Subtle Sport Stadium Diagonal Sweep */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.34)_0%,transparent_64%)]" />
          <div className="animate-call-slash pointer-events-none absolute inset-y-0 left-0 w-48 bg-gradient-to-r from-transparent via-[#E4FF1A]/25 to-transparent" />

          {/* Corner Icon-Only Dismiss */}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setCallQueue((prev) => prev.slice(1))}
            className="absolute top-3.5 right-3.5 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full text-[#A9ABC2] hover:bg-[#272838] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="relative px-6 sm:px-10 py-7 sm:py-8 flex flex-col items-center gap-6">
            {/* Court Number Headline */}
            <div className="animate-vs-court text-center">
              <div className="font-sport text-3xl sm:text-5xl tracking-[0.06em] leading-none text-white">
                COURT <span className="text-[#E4FF1A]">{activeBannerCall.courtNumberLabel}</span>
              </div>
            </div>

            {/* Pair 1  [Logo + VS]  Pair 2 */}
            <div className="w-full max-w-5xl grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-5 md:gap-10">
              {/* Pair 1 */}
              <div className="animate-vs-pair-left text-center md:text-right min-w-0">
                <div className="flex flex-col gap-1 items-center md:items-end">
                  {activeBannerCall.sideANames.map((playerName, idx) => (
                    <span
                      key={`${playerName}-${idx}`}
                      className="font-sport text-3xl sm:text-5xl lg:text-[54px] text-white tracking-[0.02em] leading-[0.98] break-words"
                    >
                      {playerName}
                    </span>
                  ))}
                </div>
              </div>

              {/* Center Logo + VS Clash */}
              <div className="animate-vs-logo relative mx-auto flex flex-col items-center justify-center shrink-0">
                <div className="animate-vs-ring pointer-events-none absolute h-24 w-24 rounded-full border-2 border-[#E4FF1A]/60" />
                <div className="relative flex h-20 w-20 sm:h-24 sm:w-24 items-center justify-center rounded-full bg-[#127475]/25 border border-[#E4FF1A]/45">
                  <img
                    src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                    alt="Arena Pro"
                    className="h-16 w-16 sm:h-20 sm:w-20 object-contain scale-[1.25] mix-blend-screen"
                  />
                </div>
                <span className="font-sport -mt-3 relative z-10 rounded-[6px] bg-[#E4FF1A] px-2.5 py-0.5 text-lg sm:text-xl leading-none text-[#06070B] tracking-[0.08em]">
                  VS
                </span>
              </div>

              {/* Pair 2 */}
              <div className="animate-vs-pair-right text-center md:text-left min-w-0">
                <div className="flex flex-col gap-1 items-center md:items-start">
                  {activeBannerCall.sideBNames.map((playerName, idx) => (
                    <span
                      key={`${playerName}-${idx}`}
                      className="font-sport text-3xl sm:text-5xl lg:text-[54px] text-white tracking-[0.02em] leading-[0.98] break-words"
                    >
                      {playerName}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 9s Broadcast Progress Bar */}
          <div className="h-1.5 w-full bg-[#1B1C28]">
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
                  : liveMatch
                    ? 'NEXT'
                    : 'OPEN';

              return (
                <div
                  key={court.id}
                  className={`rounded-[24px] bg-[#06070B] border overflow-hidden flex flex-col justify-between transition-all ${
                    isCourtCalled
                      ? 'border-2 border-[#E4FF1A] animate-court-pulse'
                      : isCourtLive
                        ? 'border-[#127475]'
                        : 'border-[#3B3C55]'
                  }`}
                >
                  <div>
                    {/* Court Number Header */}
                    <div className="px-5 py-3.5 bg-[#1B1C28] border-b border-[#3B3C55] flex items-center justify-between">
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

                    {/* Pair 1 [Logo / VS] Pair 2 + Live Scores */}
                    {liveMatch && sideA && sideB ? (
                      <div
                        key={`${liveMatch.id}:${isCourtCalled ? 'called' : 'steady'}`}
                        className="px-4 sm:px-5 py-6 space-y-4 bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.18)_0%,transparent_70%)]"
                      >
                        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                          {/* Pair 1 */}
                          <div
                            className={`min-w-0 flex flex-col items-start gap-2 ${
                              isCourtCalled ? 'animate-vs-pair-left' : ''
                            }`}
                          >
                            <div className="flex flex-col leading-none gap-0.5 min-w-0 w-full">
                              {sideA.names.map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-sport text-xl sm:text-2xl tracking-[0.02em] truncate ${
                                    sideA.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {name}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-baseline gap-2">
                              <span className="stat-num text-5xl sm:text-[56px] leading-none text-[#E4FF1A]">
                                {currentGame?.score_a ?? 0}
                              </span>
                              {currentGame?.serving_side === 'A' && isCourtLive && (
                                <span className="font-sport text-xs tracking-[0.08em] text-[#B1E4E3]">
                                  SRV {currentGame.server_number}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Center Logo + VS */}
                          <div
                            className={`flex flex-col items-center justify-center shrink-0 px-1 ${
                              isCourtCalled ? 'animate-vs-logo' : ''
                            }`}
                          >
                            <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-full bg-[#127475]/20 border border-[#3B3C55] flex items-center justify-center">
                              <img
                                src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                                alt="Arena Pro"
                                className="h-10 w-10 sm:h-11 sm:w-11 object-contain scale-[1.25] mix-blend-screen"
                              />
                            </div>
                            <span className="font-sport -mt-2 rounded-[5px] bg-[#E4FF1A] px-2 py-0.5 text-xs leading-none text-[#06070B] tracking-[0.08em]">
                              VS
                            </span>
                          </div>

                          {/* Pair 2 */}
                          <div
                            className={`min-w-0 flex flex-col items-end text-right gap-2 ${
                              isCourtCalled ? 'animate-vs-pair-right' : ''
                            }`}
                          >
                            <div className="flex flex-col items-end leading-none gap-0.5 min-w-0 w-full">
                              {sideB.names.map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`font-sport text-xl sm:text-2xl tracking-[0.02em] truncate max-w-full ${
                                    sideB.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {name}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-baseline gap-2">
                              {currentGame?.serving_side === 'B' && isCourtLive && (
                                <span className="font-sport text-xs tracking-[0.08em] text-[#B1E4E3]">
                                  SRV {currentGame.server_number}
                                </span>
                              )}
                              <span className="stat-num text-5xl sm:text-[56px] leading-none text-white">
                                {currentGame?.score_b ?? 0}
                              </span>
                            </div>
                          </div>
                        </div>

                        {liveMatch.games.length > 1 && (
                          <div className="text-center text-[11px] font-mono-num text-[#B1E4E3]">
                            {liveMatch.games
                              .map((g) => `G${g.game_number} ${g.score_a}-${g.score_b}`)
                              .join(' · ')}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="px-6 py-12 text-center">
                        <span className="font-sport text-2xl tracking-[0.04em] text-[#3B3C55]">
                          OPEN COURT
                        </span>
                      </div>
                    )}
                  </div>

                  {nextMatch && (
                    <div className="px-5 py-3 bg-[#1B1C28] border-t border-[#3B3C55] text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="font-sport text-sm tracking-[0.06em] text-[#E4FF1A]">
                        NEXT
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-semibold text-[#F4F7FB]">
                        <EntryPlayers
                          entry={nextMatch.participantA?.entry}
                          fallback="TBD"
                          layout="inline"
                          tone="dark"
                        />
                        <span className="font-sport text-xs text-[#E4FF1A]">VS</span>
                        <EntryPlayers
                          entry={nextMatch.participantB?.entry}
                          fallback="TBD"
                          layout="inline"
                          tone="dark"
                        />
                      </div>
                    </div>
                  )}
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
            {upcomingQueue.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-[14px] bg-[#06070B] px-3.5 py-2.5 border border-[#3B3C55] gap-3"
              >
                <div className="min-w-0 flex items-center gap-2 truncate">
                  <span className="font-medium text-white truncate">
                    <EntryPlayers entry={m.participantA?.entry} fallback="TBD" layout="inline" tone="dark" />
                  </span>
                  <span className="font-sport text-xs text-[#E4FF1A] shrink-0">VS</span>
                  <span className="font-medium text-[#A9ABC2] truncate">
                    <EntryPlayers entry={m.participantB?.entry} fallback="TBD" layout="inline" tone="dark" />
                  </span>
                </div>
                <span className="font-sport text-sm tracking-[0.04em] text-[#E4FF1A] shrink-0">
                  {m.court?.name ?? 'QUEUE'}
                </span>
              </div>
            ))}
          </div>
        </footer>
      )}
    </div>
  );
};
