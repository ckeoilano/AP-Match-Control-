import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bell, Radio } from 'lucide-react';
import { useTournament } from '../contexts/TournamentContext';
import { navigate, tournamentBasePath } from '../lib/routing';
import { EntryPlayers } from '../components/MatchupDisplay';

interface LiveBoardPageProps {
  slug: string;
}

export const LiveBoardPage: React.FC<LiveBoardPageProps> = ({ slug }) => {
  const {
    activeTournament,
    courts,
    matches,
    playerCalls,
    realtimeConnected,
    loadTournamentBySlug,
  } = useTournament();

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
        const liveMatch =
          matches.find(
            (m) =>
              (m.court_id === court.id || m.schedule_item?.court_id === court.id) &&
              ['In Progress', 'Called', 'Pending Signature', 'Disputed'].includes(m.status)
          ) ?? null;

        const nextMatch =
          matches.find(
            (m) =>
              (m.court_id === court.id || m.schedule_item?.court_id === court.id) &&
              ['Upcoming', 'Delayed'].includes(m.status)
          ) ?? null;

        return { court, liveMatch, nextMatch };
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

      {/* Active Player Calls Banner */}
      {activeCalls.length > 0 && (
        <div className="mx-6 md:mx-10 mt-6 rounded-[24px] bg-[#E4FF1A] text-[#272838] px-6 py-4">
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

              return (
                <div
                  key={court.id}
                  className="rounded-[28px] bg-[#272838] border border-[#3B3C55] overflow-hidden flex flex-col justify-between"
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
