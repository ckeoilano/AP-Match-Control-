import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, Radio, X } from 'lucide-react';
import { useTournament, type LiveCallAlertPayload } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { navigate, tournamentBasePath } from '../lib/routing';
import { EntryPlayers, resolveMatchSide } from '../components/MatchupDisplay';

interface LiveBoardPageProps {
  slug: string;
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
      const numMatch = courtName.match(/\d+/);
      const courtNumberLabel = numMatch
        ? numMatch[0].padStart(2, '0')
        : String((court?.display_order ?? 0) + 1).padStart(2, '0');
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

  const activeCalls = useMemo(() => {
    const matchMap = new Map(matches.map((m) => [m.id, m]));
    const courtMap = new Map(courts.map((c) => [c.id, c]));
    return playerCalls
      .filter((c) => !c.acknowledged_at)
      .map((c) => ({
        call: c,
        match: matchMap.get(c.match_id),
        court: courtMap.get(c.court_id),
      }))
      .filter((x) => Boolean(x.match));
  }, [playerCalls, matches, courts]);

  const courtBoards = useMemo(() => {
    return courts
      .filter((c) => c.is_active)
      .sort((a, b) => a.display_order - b.display_order)
      .map((court) => {
        const queue = getCourtMatchQueue(court.id, matches);
        return {
          court,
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

      {/* Sporty Broadcast Player Call Animation */}
      {activeBannerCall && (
        <div
          key={activeBannerCall.nonce}
          className="animate-call-overlay mx-6 md:mx-10 mt-5 relative overflow-hidden rounded-[26px] border-2 border-[#E4FF1A] bg-[#272838] text-white shadow-2xl"
        >
          {/* Diagonal Sporty Chartreuse Sweep */}
          <div className="animate-call-slash pointer-events-none absolute inset-y-0 left-0 w-44 bg-gradient-to-r from-transparent via-[#E4FF1A]/25 to-transparent" />

          {/* Top Broadcast Strip: Division / Category & Call Counter */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#1B1C28] px-6 py-3 border-b border-[#3B3C55]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#E4FF1A] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#272838]">
                <Bell className="h-3.5 w-3.5" />
                Now Calling · Call {activeBannerCall.callNumber}
              </span>
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: activeBannerCall.eventColor }}
                />
                <span className="label-caps text-[#B1E4E3] truncate">
                  {activeBannerCall.categoryName}
                  {activeBannerCall.divisionName &&
                  activeBannerCall.divisionName !== activeBannerCall.categoryName
                    ? ` · ${activeBannerCall.divisionName}`
                    : ''}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono-num text-xs font-semibold text-[#A9ABC2]">
                Match #{activeBannerCall.matchNumber}
              </span>
              <button
                type="button"
                aria-label="Dismiss player call announcement"
                onClick={() => setCallQueue((prev) => prev.slice(1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#3B3C55] text-[#A9ABC2] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Main Broadcast Stage: Court Medallion + Side A vs Side B */}
          <div className="px-6 py-5 grid grid-cols-1 lg:grid-cols-12 items-center gap-5">
            {/* Court Number Medallion */}
            <div className="lg:col-span-3 flex items-center gap-4 border-b lg:border-b-0 lg:border-r border-[#3B3C55] pb-4 lg:pb-0 lg:pr-5">
              <div className="h-18 w-18 shrink-0 rounded-[18px] bg-[#E4FF1A] text-[#272838] flex flex-col items-center justify-center">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] leading-none">
                  Court
                </span>
                <span className="stat-num text-4xl font-bold leading-none mt-0.5">
                  {activeBannerCall.courtNumberLabel}
                </span>
              </div>
              <div className="min-w-0">
                <div className="font-display text-2xl font-semibold tracking-[-0.03em] text-white truncate">
                  {activeBannerCall.courtName}
                </div>
                <div className="text-xs font-medium text-[#B1E4E3]">
                  Report to court immediately
                </div>
              </div>
            </div>

            {/* Matchup Slide-In */}
            <div className="lg:col-span-9 grid grid-cols-1 md:grid-cols-11 items-center gap-3">
              <div className="animate-call-left md:col-span-5 rounded-[18px] bg-[#1B1C28] border border-[#3B3C55] px-4 py-3.5">
                <div className="label-caps text-[#B1E4E3] text-[10px] mb-1">Side A</div>
                <div className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-white leading-snug">
                  {activeBannerCall.sideANames.join(' / ')}
                </div>
              </div>

              <div className="md:col-span-1 flex items-center justify-center">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#127475] font-display text-sm font-bold italic text-[#E4FF1A]">
                  VS
                </span>
              </div>

              <div className="animate-call-right md:col-span-5 rounded-[18px] bg-[#1B1C28] border border-[#3B3C55] px-4 py-3.5">
                <div className="label-caps text-[#B1E4E3] text-[10px] mb-1">Side B</div>
                <div className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-white leading-snug">
                  {activeBannerCall.sideBNames.join(' / ')}
                </div>
              </div>
            </div>
          </div>

          {/* Shrinking 9s Broadcast Progress Bar */}
          <div className="h-1.5 w-full bg-[#1B1C28]">
            <div className="animate-call-progress h-full w-full bg-[#E4FF1A]" />
          </div>
        </div>
      )}

      {/* Active Player Calls Ticker */}
      {activeCalls.length > 0 && (
        <div className="mx-6 md:mx-10 mt-5 rounded-[20px] bg-[#E4FF1A] text-[#272838] px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-6">
            <div className="inline-flex items-center gap-2 label-caps font-semibold">
              <Bell className="h-4 w-4" />
              <span>Now Calling Players</span>
            </div>
            <div className="flex flex-wrap gap-6 text-base font-semibold">
              {activeCalls.map(({ call, match, court }) => (
                <div key={call.id} className="inline-flex flex-wrap items-center gap-1.5">
                  <span>{court?.name ?? 'Court'} ·</span>
                  <EntryPlayers entry={match?.participantA?.entry} layout="inline" />
                  <span className="text-[#127475]">•</span>
                  <EntryPlayers entry={match?.participantB?.entry} layout="inline" />
                  <span>(Call {call.call_number})</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bento Court Tiles */}
      <main className="flex-1 mx-auto w-full max-w-[1440px] px-6 md:px-10 py-8">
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
            {courtBoards.map(({ court, liveMatch, nextMatch }) => {
              const currentGame = liveMatch?.games[liveMatch.games.length - 1] ?? null;
              const isCourtCalled = liveMatch?.status === 'Called';

              return (
                <div
                  key={court.id}
                  className={`rounded-[28px] bg-[#272838] border overflow-hidden flex flex-col justify-between transition-all ${
                    isCourtCalled
                      ? 'border-[#E4FF1A] animate-court-pulse'
                      : 'border-[#3B3C55]'
                  }`}
                >
                  <div>
                    <div className="px-6 py-4 bg-[#1B1C28]/50 border-b border-[#3B3C55] flex items-center justify-between">
                      <span className="font-display text-2xl font-semibold tracking-[-0.03em] text-white">
                        {court.name}
                      </span>
                      <span
                        className={`label-caps ${
                          liveMatch?.status === 'In Progress'
                            ? 'text-[#E4FF1A]'
                            : liveMatch?.status === 'Called'
                              ? 'text-[#B1E4E3]'
                              : 'text-[#A9ABC2]'
                        }`}
                      >
                        {liveMatch ? liveMatch.status : 'Open'}
                      </span>
                    </div>

                    {liveMatch ? (
                      <div className="p-6 space-y-5">
                        <div className="label-caps text-[#B1E4E3]">
                          {liveMatch.event?.label} · #{liveMatch.match_number} · {liveMatch.stage}
                        </div>

                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <EntryPlayers
                              entry={liveMatch.participantA?.entry}
                              fallback="Side A"
                              layout="stacked"
                              tone="dark"
                              className="text-lg font-semibold text-white"
                            />
                            {currentGame?.serving_side === 'A' && (
                              <div className="label-caps text-[#E4FF1A] mt-0.5">
                                Serving · {currentGame.server_number}
                              </div>
                            )}
                          </div>
                          <div className="stat-num text-[56px] leading-none text-[#E4FF1A] shrink-0">
                            {currentGame?.score_a ?? 0}
                          </div>
                        </div>

                        <div className="border-t border-[#3B3C55]" />

                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <EntryPlayers
                              entry={liveMatch.participantB?.entry}
                              fallback="Side B"
                              layout="stacked"
                              tone="dark"
                              className="text-lg font-semibold text-white"
                            />
                            {currentGame?.serving_side === 'B' && (
                              <div className="label-caps text-[#E4FF1A] mt-0.5">
                                Serving · {currentGame.server_number}
                              </div>
                            )}
                          </div>
                          <div className="stat-num text-[56px] leading-none text-white shrink-0">
                            {currentGame?.score_b ?? 0}
                          </div>
                        </div>

                        {liveMatch.games.length > 1 && (
                          <div className="pt-2 text-xs font-mono-num text-[#B1E4E3]">
                            Games:{' '}
                            {liveMatch.games
                              .map((g) => `G${g.game_number} (${g.score_a}-${g.score_b})`)
                              .join(' · ')}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-8 text-center text-sm text-[#A9ABC2]">
                        No match currently on court.
                      </div>
                    )}
                  </div>

                  {nextMatch && (
                    <div className="px-5 py-3 bg-[#127475]/35 border-t border-[#3B3C55] text-xs flex flex-wrap items-center gap-1.5">
                      <span className="label-caps text-[#E4FF1A]">Next Up · #{nextMatch.match_number}</span>
                      <EntryPlayers
                        entry={nextMatch.participantA?.entry}
                        fallback="TBD"
                        layout="inline"
                        tone="dark"
                        className="text-[#F4F7FB] font-semibold"
                      />
                      <span className="text-[#B1E4E3]">•</span>
                      <EntryPlayers
                        entry={nextMatch.participantB?.entry}
                        fallback="TBD"
                        layout="inline"
                        tone="dark"
                        className="text-[#F4F7FB] font-semibold"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>

      {upcomingQueue.length > 0 && (
        <footer className="border-t border-[#3B3C55] bg-[#272838] px-6 md:px-10 py-3.5">
          <div className="label-caps text-[#B1E4E3] mb-2">Queued Matches</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {upcomingQueue.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-[14px] bg-[#1B1C28] px-3.5 py-2 border border-[#3B3C55]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[10px] font-mono-num text-[#B1E4E3]">#{m.match_number}</div>
                  <div className="font-medium truncate">
                    <EntryPlayers entry={m.participantA?.entry} fallback="TBD" layout="inline" tone="dark" />
                  </div>
                  <div className="font-medium truncate text-[#A9ABC2]">
                    <EntryPlayers entry={m.participantB?.entry} fallback="TBD" layout="inline" tone="dark" />
                  </div>
                </div>
                <span className="font-mono-num font-bold text-[#E4FF1A] ml-2 shrink-0">
                  {m.court?.name ?? 'Queue'}
                </span>
              </div>
            ))}
          </div>
        </footer>
      )}
    </div>
  );
};
