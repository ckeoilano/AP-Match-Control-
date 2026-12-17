import React from 'react';
import { Award, Trophy } from 'lucide-react';
import type { HydratedMatch, Pool } from '../types/database';
import { evaluateBestOf5SeriesMatches } from '../lib/tournamentEngine';
import { EntryPlayers, MatchupCard } from './MatchupDisplay';

interface PlayoffBracketTreeProps {
  matches: HydratedMatch[];
  pools: Pool[];
  allMatches: HydratedMatch[];
}

export const PlayoffBracketTree: React.FC<PlayoffBracketTreeProps> = ({
  matches,
  pools,
  allMatches,
}) => {
  const playoffMatches = matches
    .filter((m) => m.stage !== 'Round Robin')
    .slice()
    .sort((a, b) => a.round_number - b.round_number || a.match_number - b.match_number);

  if (playoffMatches.length === 0) return null;

  const poolLookup = new Map(pools.map((p) => [p.id, p]));
  const matchLookup = new Map(allMatches.map((m) => [m.id, m]));

  const seriesEval = evaluateBestOf5SeriesMatches(allMatches);
  if (seriesEval.isSeries) {
    const seriesMatches = seriesEval.orderedSeriesMatches;
    const coreMatches = seriesMatches.slice(0, 3);
    const extraMatches = seriesMatches.slice(3, 5);
    const first = seriesMatches[0];
    const sideAEntry = first?.participantA?.entry;
    const sideBEntry = first?.participantB?.entry;
    const championEntry =
      seriesEval.seriesWinnerEntryId === first?.participantA?.entry_id
        ? sideAEntry
        : seriesEval.seriesWinnerEntryId === first?.participantB?.entry_id
          ? sideBEntry
          : undefined;

    return (
      <div className="rounded-[20px] bg-[#272838] text-white p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-3.5 w-3.5 text-[#E4FF1A]" />
            <span className="label-caps text-[#E4FF1A]">Championship Series (Best of 5)</span>
          </div>
          <span className="text-[11px] font-mono-num text-[#B1E4E3]">
            Min 3 · Max 5 Games · First to 3 wins
          </span>
        </div>

        {/* Live Series Scoreboard */}
        <div className="rounded-[14px] bg-[#1B1C28] border border-[#3B3C55] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <EntryPlayers
              entry={sideAEntry}
              fallback="Pair A"
              layout="inline"
              tone="dark"
              preferFullName
            />
            <span className="text-[#565A70]">vs</span>
            <EntryPlayers
              entry={sideBEntry}
              fallback="Pair B"
              layout="inline"
              tone="dark"
              preferFullName
            />
          </div>
          <div className="flex items-center gap-2.5">
            <span className="font-mono-num text-sm font-bold text-[#E4FF1A]">
              Series: {seriesEval.winsA} – {seriesEval.winsB}
            </span>
            {seriesEval.isClinched && (
              <span className="rounded-[6px] bg-[#127475] px-2 py-0.5 text-[10px] font-semibold text-white">
                Series Clinched
              </span>
            )}
          </div>
        </div>

        {/* Core Minimum 3 Matches */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B1E4E3] px-0.5">
            Scheduled Core Matches (Min 3 · Games 1–3)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {coreMatches.map((m) => (
              <MatchupCard
                key={m.id}
                match={m}
                poolLookup={poolLookup}
                matchLookup={matchLookup}
                variant="dark"
                badge={`Game ${m.round_number}`}
                accentHighlight={m.status === 'In Progress' || m.status === 'Completed'}
              />
            ))}
          </div>
        </div>

        {/* Extra Scheduled Matches (Max 5 · Cleared if clinched 3-0 or 3-1) */}
        {extraMatches.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-[#3B3C55]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#A9ABC2]">
                Extra Scheduled Matches (Max 5 · Cleared automatically if clinched)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {extraMatches.map((m) => (
                <div
                  key={m.id}
                  className={m.status === 'Cancelled' ? 'opacity-60' : ''}
                >
                  <MatchupCard
                    match={m}
                    poolLookup={poolLookup}
                    matchLookup={matchLookup}
                    variant="dark"
                    badge={
                      m.status === 'Cancelled'
                        ? `Game ${m.round_number} · Cleared`
                        : `Game ${m.round_number} · If Needed`
                    }
                    accentHighlight={m.status === 'In Progress' || m.status === 'Completed'}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {championEntry && (
          <div className="rounded-[12px] bg-[#E4FF1A] text-[#272838] px-3.5 py-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider shrink-0">
              <Trophy className="h-3.5 w-3.5" />
              Series Champion ({seriesEval.winsA}–{seriesEval.winsB})
            </span>
            <EntryPlayers
              entry={championEntry}
              layout="inline"
              tone="light"
              preferFullName
              className="text-xs font-bold justify-end"
            />
          </div>
        )}
      </div>
    );
  }

  const semifinals = playoffMatches.filter((m) => m.stage === 'Semifinal');
  const goldMatch = playoffMatches.find((m) => m.stage === 'Gold') ?? null;
  const bronzeMatch = playoffMatches.find((m) => m.stage === 'Bronze') ?? null;

  const goldWinnerEntry =
    goldMatch?.winner_entry_id
      ? goldMatch.participantA?.entry_id === goldMatch.winner_entry_id
        ? goldMatch.participantA?.entry
        : goldMatch.participantB?.entry_id === goldMatch.winner_entry_id
          ? goldMatch.participantB?.entry
          : undefined
      : undefined;

  const hasSemifinalsTree = semifinals.length === 2 && Boolean(goldMatch);
  const goldBestOf =
    goldMatch?.match_format?.best_of ?? goldMatch?.event?.match_format?.best_of ?? 1;

  return (
    <div className="rounded-[20px] bg-[#272838] text-white p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="h-3.5 w-3.5 text-[#E4FF1A]" />
          <span className="label-caps text-[#E4FF1A]">
            {hasSemifinalsTree
              ? 'Playoff Bracket Tree'
              : goldBestOf >= 5
                ? 'Championship Series'
                : 'Medal Finals'}
          </span>
        </div>
        <span className="text-[11px] font-mono-num text-[#B1E4E3]">
          {semifinals.length > 0 ? `${semifinals.length} SF → ` : ''}
          {goldMatch ? (goldBestOf > 1 ? `Gold Final (Best of ${goldBestOf})` : 'Gold Final') : ''}
          {bronzeMatch ? ' · Bronze' : ''}
        </span>
      </div>

      {hasSemifinalsTree && goldMatch ? (
        <div className="space-y-3">
          {/* Main Tree: Semifinals -> Gold Final */}
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)] items-stretch gap-2.5 md:gap-0">
            {/* Semifinals Column */}
            <div className="flex flex-col">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B1E4E3] mb-1.5 px-0.5">
                Semifinals
              </div>
              <div className="flex-1 flex flex-col justify-between gap-2.5">
                {semifinals.map((sf, idx) => (
                  <MatchupCard
                    key={sf.id}
                    match={sf}
                    poolLookup={poolLookup}
                    matchLookup={matchLookup}
                    variant="dark"
                    badge={`SF ${idx + 1}`}
                  />
                ))}
              </div>
            </div>

            {/* SVG Bracket Connectors */}
            <div className="hidden md:flex flex-col pt-5">
              <svg
                viewBox="0 0 44 100"
                preserveAspectRatio="none"
                className="w-full h-full flex-1 overflow-visible"
                aria-hidden="true"
              >
                <path
                  d="M 0 25 H 22 V 75 H 0"
                  fill="none"
                  stroke="#B1E4E3"
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1="22"
                  y1="50"
                  x2="44"
                  y2="50"
                  stroke="#E4FF1A"
                  strokeOpacity="0.8"
                  strokeWidth="1.75"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx="22" cy="50" r="2.2" fill="#E4FF1A" />
              </svg>
            </div>

            {/* Finals Column */}
            <div className="flex flex-col">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#E4FF1A] mb-1.5 px-0.5">
                Gold Medal Final
              </div>
              <div className="flex-1 flex flex-col justify-center gap-2">
                <MatchupCard
                  match={goldMatch}
                  poolLookup={poolLookup}
                  matchLookup={matchLookup}
                  variant="dark"
                  badge="Gold Final"
                  accentHighlight
                />

                {goldWinnerEntry && (
                  <div className="rounded-[12px] bg-[#E4FF1A] text-[#272838] px-3 py-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider shrink-0">
                      <Trophy className="h-3.5 w-3.5" />
                      Champion
                    </span>
                    <EntryPlayers
                      entry={goldWinnerEntry}
                      layout="inline"
                      tone="light"
                      className="text-xs font-bold justify-end"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bronze Medal Match (Consolation Branch) */}
          {bronzeMatch && (
            <div className="pt-2.5 border-t border-[#3B3C55] grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)] items-center gap-2 md:gap-0">
              <div className="text-[11px] text-[#A9ABC2] flex items-center gap-1.5 px-0.5">
                <Award className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                <span>Semifinal losers advance to the Bronze Medal match</span>
              </div>
              <div className="hidden md:flex items-center justify-center">
                <div className="w-full border-t border-dashed border-amber-300/40" />
              </div>
              <div>
                <MatchupCard
                  match={bronzeMatch}
                  poolLookup={poolLookup}
                  matchLookup={matchLookup}
                  variant="dark"
                  badge="Bronze · 3rd Place"
                />
              </div>
            </div>
          )}
        </div>
      ) : goldMatch ? (
        <div
          className={`grid grid-cols-1 ${
            bronzeMatch ? 'md:grid-cols-2' : ''
          } gap-3 items-start`}
        >
          <div className="space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#E4FF1A] px-0.5">
              {goldBestOf > 1 ? `Gold Medal · Best of ${goldBestOf}` : 'Gold Medal Final (#1 vs #2)'}
            </div>
            <MatchupCard
              match={goldMatch}
              poolLookup={poolLookup}
              matchLookup={matchLookup}
              variant="dark"
              badge="Gold Final"
              accentHighlight
            />
            {goldWinnerEntry && (
              <div className="rounded-[12px] bg-[#E4FF1A] text-[#272838] px-3 py-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider shrink-0">
                  <Trophy className="h-3.5 w-3.5" />
                  Champion
                </span>
                <EntryPlayers
                  entry={goldWinnerEntry}
                  layout="inline"
                  tone="light"
                  className="text-xs font-bold justify-end"
                />
              </div>
            )}
          </div>

          {bronzeMatch && (
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B1E4E3] px-0.5">
                Bronze Medal Match (#3 vs #4)
              </div>
              <MatchupCard
                match={bronzeMatch}
                poolLookup={poolLookup}
                matchLookup={matchLookup}
                variant="dark"
                badge="Bronze · 3rd Place"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {playoffMatches.map((m) => (
            <MatchupCard
              key={m.id}
              match={m}
              poolLookup={poolLookup}
              matchLookup={matchLookup}
              variant="dark"
              badge={m.stage}
              accentHighlight={m.stage === 'Gold'}
            />
          ))}
        </div>
      )}
    </div>
  );
};
