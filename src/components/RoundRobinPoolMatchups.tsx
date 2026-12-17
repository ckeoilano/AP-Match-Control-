import React from 'react';
import type { HydratedMatch, Pool } from '../types/database';
import { MatchupCard } from './MatchupDisplay';

interface RoundRobinPoolMatchupsProps {
  pools: Pool[];
  matches: HydratedMatch[];
  allMatches: HydratedMatch[];
}

export const RoundRobinPoolMatchups: React.FC<RoundRobinPoolMatchupsProps> = ({
  pools,
  matches,
  allMatches,
}) => {
  const rrMatches = matches
    .filter((m) => m.stage === 'Round Robin')
    .slice()
    .sort((a, b) => a.round_number - b.round_number || a.match_number - b.match_number);

  if (rrMatches.length === 0) return null;

  const sortedPools = pools
    .slice()
    .sort((a, b) => a.display_order - b.display_order);
  const poolLookup = new Map(sortedPools.map((p) => [p.id, p]));
  const matchLookup = new Map(allMatches.map((m) => [m.id, m]));

  const matchesByPoolId = new Map<string, HydratedMatch[]>();
  const unassignedMatches: HydratedMatch[] = [];

  for (const m of rrMatches) {
    if (m.pool_id && poolLookup.has(m.pool_id)) {
      const list = matchesByPoolId.get(m.pool_id) ?? [];
      list.push(m);
      matchesByPoolId.set(m.pool_id, list);
    } else {
      unassignedMatches.push(m);
    }
  }

  const groups: Array<{
    key: string;
    title: string;
    matches: HydratedMatch[];
  }> = sortedPools.map((pool) => ({
    key: pool.id,
    title: pool.name,
    matches: matchesByPoolId.get(pool.id) ?? [],
  }));

  if (unassignedMatches.length > 0) {
    groups.push({
      key: '__unassigned__',
      title: 'Other Matchups',
      matches: unassignedMatches,
    });
  }

  const containerGridCls =
    groups.length <= 1
      ? 'grid-cols-1'
      : groups.length === 2
        ? 'grid-cols-1 lg:grid-cols-2'
        : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-[#127475]">
          Round Robin Matchups
        </span>
        <span className="text-[11px] text-[#565A70] tabular-nums">
          {groups.length} {groups.length === 1 ? 'pool' : 'pools'} · {rrMatches.length}{' '}
          {rrMatches.length === 1 ? 'match' : 'matches'}
        </span>
      </div>

      <div className={`grid ${containerGridCls} gap-3`}>
        {groups.map((group) => {
          const roundMap = new Map<number, HydratedMatch[]>();
          for (const m of group.matches) {
            const list = roundMap.get(m.round_number) ?? [];
            list.push(m);
            roundMap.set(m.round_number, list);
          }
          const rounds = Array.from(roundMap.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([roundNumber, roundMatches]) => ({
              roundNumber,
              matches: roundMatches.slice().sort((a, b) => a.match_number - b.match_number),
            }));

          const roundsWrapperCls =
            groups.length <= 1
              ? rounds.length <= 1
                ? 'grid grid-cols-1 gap-2.5'
                : rounds.length === 2
                  ? 'grid grid-cols-1 md:grid-cols-2 gap-3'
                  : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
              : 'space-y-2.5';

          const matchCardGridCls =
            groups.length <= 1
              ? rounds.length === 1
                ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2'
                : 'grid grid-cols-1 gap-1.5'
              : groups.length === 2
                ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-1.5'
                : 'grid grid-cols-1 gap-1.5';

          return (
            <div
              key={group.key}
              className="rounded-[14px] border border-[#CBE9D3] bg-[#F8FDF9] p-3 space-y-2.5"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-[#CBE9D3] pb-1.5">
                <h4 className="font-display text-sm font-semibold tracking-[-0.02em] text-[#272838]">
                  {group.title}
                </h4>
                <span className="text-[11px] text-[#565A70] tabular-nums">
                  {group.matches.length}{' '}
                  {group.matches.length === 1 ? 'match' : 'matches'}
                  {rounds.length > 0
                    ? ` · ${rounds.length} ${rounds.length === 1 ? 'round' : 'rounds'}`
                    : ''}
                </span>
              </div>

              {group.matches.length === 0 ? (
                <p className="text-[11px] text-[#565A70] py-2">
                  Need at least 2 entries in this pool for matchups.
                </p>
              ) : (
                <div className={roundsWrapperCls}>
                  {rounds.map((round, rIdx) => (
                    <div
                      key={round.roundNumber}
                      className={
                        groups.length <= 1 && rounds.length > 1
                          ? 'rounded-[10px] border border-[#CBE9D3]/80 bg-white/75 p-2 space-y-1.5'
                          : rIdx > 0
                            ? 'border-t border-[#CBE9D3]/75 pt-2 space-y-1.5'
                            : 'space-y-1.5'
                      }
                    >
                      <div className="flex items-baseline justify-between gap-2 px-0.5">
                        <span className="text-[11px] font-semibold text-[#127475] tabular-nums">
                          Round {round.roundNumber}
                        </span>
                        <span className="text-[10px] text-[#565A70] tabular-nums">
                          {round.matches.length}{' '}
                          {round.matches.length === 1 ? 'match' : 'matches'}
                        </span>
                      </div>
                      <div className={matchCardGridCls}>
                        {round.matches.map((m) => (
                          <MatchupCard
                            key={m.id}
                            match={m}
                            poolLookup={poolLookup}
                            matchLookup={matchLookup}
                            variant="light"
                            hidePoolName
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
