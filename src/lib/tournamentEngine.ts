import type {
  Court,
  HydratedEntry,
  HydratedEvent,
  HydratedMatch,
  Match,
  MatchGame,
  MatchParticipant,
  Pool,
  PoolEntry,
  ScheduleBlock,
  ScheduleItem,
  Standing,
  Tournament,
  TournamentSettings,
} from '../types/database';

export interface GeneratedPoolPlan {
  poolName: string;
  displayOrder: number;
  entries: HydratedEntry[];
}

export interface GeneratedMatchSpec {
  tempId: string;
  poolIndex: number | null;
  stage: 'Round Robin' | 'Semifinal' | 'Bronze' | 'Gold';
  roundNumber: number;
  matchNumber: number;
  recommendedBestOf?: number;
  sideA: {
    sourceType: 'Direct Entry' | 'Pool Rank' | 'Winner of Match' | 'Loser of Match';
    entryId?: string;
    sourcePoolIndex?: number;
    sourceRank?: number;
    sourceMatchTempId?: string;
  };
  sideB: {
    sourceType: 'Direct Entry' | 'Pool Rank' | 'Winner of Match' | 'Loser of Match';
    entryId?: string;
    sourcePoolIndex?: number;
    sourceRank?: number;
    sourceMatchTempId?: string;
  };
}

export interface AutoPoolPlanSummary {
  poolCount: number;
  qualifiersPerPool: number;
  description: string;
}

/**
 * Resolves default Round Robin legs (1x Single vs 2x Double) per pool:
 * - When pools are uneven (e.g. 7 entries split 4 & 3), 3-entry pools default to 2x Double RR
 *   so every player plays comparable games, while 4+ entry pools stay 1x Single RR.
 */
export function resolveDefaultPoolRrLegs(poolSizes: number[]): Array<1 | 2> {
  const hasLargerPool = poolSizes.some((s) => s >= 4);
  return poolSizes.map((size) => (poolSizes.length >= 2 && size === 3 && hasLargerPool ? 2 : 1));
}

/**
 * Automatically chooses pool splits & playoff format based on entry count:
 * - 2 entries: 1 pool, Best-of-5 Championship Final
 * - 3 entries: 1 pool, Single RR + Top 2 Gold Final
 * - 4-5 entries: 1 pool, Single RR + Top 4 Semifinals (1v4, 2v3) + Gold & Bronze
 * - 6 entries: 1 pool, Single RR + Top 2 Gold Final + 3rd vs 4th Bronze
 * - 7 entries: 2 pools (4 Single RR & 3 Double RR) + Top 2 per pool Crossover Semifinals
 * - 8-14 entries (incl. 9 -> 5 & 4): 2 pools (both Single RR) + Top 2 per pool Crossover Semifinals
 * - 15+ entries: 4 balanced pools, pool winners (#1 each) to Semifinals
 */
export function computeAutoPoolPlan(entryCount: number): AutoPoolPlanSummary {
  if (entryCount < 2) {
    return { poolCount: 0, qualifiersPerPool: 0, description: 'Needs at least 2 entries' };
  }
  if (entryCount === 2) {
    return {
      poolCount: 1,
      qualifiersPerPool: 2,
      description: '1 pool of 2 · Best-of-5 Series (Min 3 / Max 5 Games)',
    };
  }
  if (entryCount === 3) {
    return {
      poolCount: 1,
      qualifiersPerPool: 2,
      description: '1 pool of 3 · Single RR · Top 2 to Gold Final',
    };
  }
  if (entryCount <= 5) {
    return {
      poolCount: 1,
      qualifiersPerPool: 4,
      description: `1 pool of ${entryCount} · Single RR · Top 4 Semifinals (1v4, 2v3) + Gold & Bronze`,
    };
  }
  if (entryCount === 6) {
    return {
      poolCount: 1,
      qualifiersPerPool: 4,
      description: '1 pool of 6 · Single RR · Top 2 Gold Final · 3rd vs 4th Bronze',
    };
  }
  if (entryCount === 7) {
    return {
      poolCount: 2,
      qualifiersPerPool: 2,
      description: '2 pools (4 Single RR & 3 Double RR) · Top 2 Crossover Semifinals',
    };
  }
  if (entryCount <= 14) {
    const a = Math.ceil(entryCount / 2);
    const b = Math.floor(entryCount / 2);
    const sizes = a === b ? `${a} each` : `${a} & ${b}`;
    return {
      poolCount: 2,
      qualifiersPerPool: 2,
      description: `2 balanced pools (${sizes}, Single RR) · Top 2 Crossover Semifinals`,
    };
  }
  return {
    poolCount: 4,
    qualifiersPerPool: 1,
    description: '4 balanced pools · Pool winners advance to Semifinals',
  };
}

/**
 * Sizes pools fairly to actual approved entries using snake seeding.
 * When maxPoolSize is omitted, automatically chooses the optimal pool count via computeAutoPoolPlan.
 */
export function buildPoolsForEntries(
  entries: HydratedEntry[],
  maxPoolSize?: number,
  exactPoolCount?: number
): GeneratedPoolPlan[] {
  const count = entries.length;
  if (count === 0) return [];

  const poolCount =
    typeof exactPoolCount === 'number' && exactPoolCount >= 1
      ? Math.min(count, Math.max(1, Math.floor(exactPoolCount)))
      : typeof maxPoolSize === 'number' && maxPoolSize >= 2
        ? count <= maxPoolSize
          ? 1
          : Math.ceil(count / maxPoolSize)
        : Math.max(1, computeAutoPoolPlan(count).poolCount);

  const sorted = [...entries].sort((a, b) => {
    const seedA = a.seed ?? 9999;
    const seedB = b.seed ?? 9999;
    if (seedA !== seedB) return seedA - seedB;
    return a.reference_code.localeCompare(b.reference_code);
  });

  const pools: GeneratedPoolPlan[] = Array.from({ length: poolCount }, (_, idx) => ({
    poolName: `Pool ${String.fromCharCode(65 + idx)}`,
    displayOrder: idx + 1,
    entries: [],
  }));

  // Snake seeding across pools (for 7 entries in 2 pools, assign Pool A = 4 and Pool B = 3)
  sorted.forEach((entry, idx) => {
    if (sorted.length === 7 && poolCount === 2 && idx === 6) {
      pools[0].entries.push(entry);
      return;
    }
    const cycle = Math.floor(idx / poolCount);
    const offset = idx % poolCount;
    const targetIdx = cycle % 2 === 0 ? offset : poolCount - 1 - offset;
    pools[targetIdx].entries.push(entry);
  });

  return pools;
}

export function buildAutoPoolsForEntries(entries: HydratedEntry[]): GeneratedPoolPlan[] {
  return buildPoolsForEntries(entries);
}

/**
 * Generates Round Robin pairings using the circle method so every player rests evenly,
 * plus Semifinal, Bronze (optional), and Gold playoff brackets linked via MatchParticipant sources.
 */
export function buildDrawMatches(
  pools: GeneratedPoolPlan[],
  qualifiersPerPool: number,
  hasBronzeMatch: boolean,
  startingMatchNumber = 1,
  roundRobinLegs?: 1 | 2 | Array<1 | 2>
): GeneratedMatchSpec[] {
  const specs: GeneratedMatchSpec[] = [];
  let matchNo = startingMatchNumber;

  const totalEntriesAcrossPools = pools.reduce((sum, p) => sum + p.entries.length, 0);

  // Special case: 2 entries -> Best-of-5 Championship Series (3 core + 2 extra if-needed single games, max 5)
  if (totalEntriesAcrossPools === 2) {
    const allTwo = pools.flatMap((p) => p.entries);
    if (allTwo.length === 2) {
      const targetPoolIdx = pools.length === 1 ? 0 : null;
      for (let gameIdx = 1; gameIdx <= 5; gameIdx++) {
        specs.push({
          tempId: `gold-${gameIdx}`,
          poolIndex: targetPoolIdx,
          stage: 'Gold',
          roundNumber: gameIdx,
          matchNumber: matchNo++,
          recommendedBestOf: 1,
          sideA: { sourceType: 'Direct Entry', entryId: allTwo[0].id },
          sideB: { sourceType: 'Direct Entry', entryId: allTwo[1].id },
        });
      }
    }
    return specs;
  }

  const defaultLegs = resolveDefaultPoolRrLegs(pools.map((p) => p.entries.length));

  // 1. Round Robin per pool (each pool independently chooses 1x Single RR or 2x Double RR)
  pools.forEach((pool, poolIndex) => {
    const legs: 1 | 2 = Array.isArray(roundRobinLegs)
      ? (roundRobinLegs[poolIndex] ?? defaultLegs[poolIndex] ?? 1)
      : (roundRobinLegs ?? defaultLegs[poolIndex] ?? 1);
    const list: (HydratedEntry | null)[] = [...pool.entries];
    if (list.length < 2) return;
    if (list.length % 2 === 1) list.push(null);

    const n = list.length;
    const totalRounds = n - 1;
    const half = n / 2;

    for (let leg = 1; leg <= legs; leg++) {
      const working = [...list];

      for (let round = 1; round <= totalRounds; round++) {
        const effectiveRound = (leg - 1) * totalRounds + round;
        for (let i = 0; i < half; i++) {
          const a = working[i];
          const b = working[n - 1 - i];
          if (a && b) {
            const first = leg === 1 ? a : b;
            const second = leg === 1 ? b : a;
            specs.push({
              tempId: `rr-${poolIndex}-leg${leg}-${round}-${i}`,
              poolIndex,
              stage: 'Round Robin',
              roundNumber: effectiveRound,
              matchNumber: matchNo++,
              sideA: { sourceType: 'Direct Entry', entryId: first.id },
              sideB: { sourceType: 'Direct Entry', entryId: second.id },
            });
          }
        }
        // Rotate all except index 0
        const last = working.pop()!;
        working.splice(1, 0, last);
      }
    }
  });

  // 2. Playoffs
  const rawQualifiers =
    pools.length === 1
      ? Math.min(pools[0].entries.length, Math.max(2, qualifiersPerPool || 4))
      : pools.length * Math.max(1, qualifiersPerPool || 2);
  const totalQualifiers = Math.min(totalEntriesAcrossPools, rawQualifiers);

  if (pools.length === 1 && totalEntriesAcrossPools >= 6) {
    // 6+ entries in a single pool: Top 2 -> Gold Final, 3rd vs 4th -> Bronze Medal Match
    if (hasBronzeMatch) {
      specs.push({
        tempId: 'bronze-1',
        poolIndex: null,
        stage: 'Bronze',
        roundNumber: 2,
        matchNumber: matchNo++,
        sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 3 },
        sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 4 },
      });
    }
    specs.push({
      tempId: 'gold-1',
      poolIndex: null,
      stage: 'Gold',
      roundNumber: 2,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 1 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 2 },
    });
  } else if (pools.length === 1 && totalQualifiers >= 4) {
    // 4-5 entries in a single pool: 1v4 and 2v3 Semifinals -> Gold (W vs W) & Bronze (L vs L)
    const sf1Id = `sf-1`;
    const sf2Id = `sf-2`;
    specs.push({
      tempId: sf1Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 1 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 4 },
    });
    specs.push({
      tempId: sf2Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 2 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 3 },
    });

    if (hasBronzeMatch) {
      specs.push({
        tempId: 'bronze-1',
        poolIndex: null,
        stage: 'Bronze',
        roundNumber: 2,
        matchNumber: matchNo++,
        sideA: { sourceType: 'Loser of Match', sourceMatchTempId: sf1Id },
        sideB: { sourceType: 'Loser of Match', sourceMatchTempId: sf2Id },
      });
    }

    specs.push({
      tempId: 'gold-1',
      poolIndex: null,
      stage: 'Gold',
      roundNumber: 3,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Winner of Match', sourceMatchTempId: sf1Id },
      sideB: { sourceType: 'Winner of Match', sourceMatchTempId: sf2Id },
    });
  } else if (pools.length >= 4 && totalQualifiers >= 4) {
    const sf1Id = `sf-1`;
    const sf2Id = `sf-2`;
    specs.push({
      tempId: sf1Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 1 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 3, sourceRank: 1 },
    });
    specs.push({
      tempId: sf2Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 1, sourceRank: 1 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 2, sourceRank: 1 },
    });

    if (hasBronzeMatch) {
      specs.push({
        tempId: 'bronze-1',
        poolIndex: null,
        stage: 'Bronze',
        roundNumber: 2,
        matchNumber: matchNo++,
        sideA: { sourceType: 'Loser of Match', sourceMatchTempId: sf1Id },
        sideB: { sourceType: 'Loser of Match', sourceMatchTempId: sf2Id },
      });
    }

    specs.push({
      tempId: 'gold-1',
      poolIndex: null,
      stage: 'Gold',
      roundNumber: 3,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Winner of Match', sourceMatchTempId: sf1Id },
      sideB: { sourceType: 'Winner of Match', sourceMatchTempId: sf2Id },
    });
  } else if (pools.length >= 2 && totalQualifiers >= 4) {
    const sf1Id = `sf-1`;
    const sf2Id = `sf-2`;
    specs.push({
      tempId: sf1Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 1 },
      sideB: { sourceType: 'Pool Rank', sourcePoolIndex: 1, sourceRank: 2 },
    });
    specs.push({
      tempId: sf2Id,
      poolIndex: null,
      stage: 'Semifinal',
      roundNumber: 1,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 1, sourceRank: 1 },
      sideB: {
        sourceType: 'Pool Rank',
        sourcePoolIndex: pools.length >= 3 ? 2 : 0,
        sourceRank: pools.length >= 3 ? 1 : 2,
      },
    });

    if (hasBronzeMatch) {
      specs.push({
        tempId: 'bronze-1',
        poolIndex: null,
        stage: 'Bronze',
        roundNumber: 2,
        matchNumber: matchNo++,
        sideA: { sourceType: 'Loser of Match', sourceMatchTempId: sf1Id },
        sideB: { sourceType: 'Loser of Match', sourceMatchTempId: sf2Id },
      });
    }

    specs.push({
      tempId: 'gold-1',
      poolIndex: null,
      stage: 'Gold',
      roundNumber: 3,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Winner of Match', sourceMatchTempId: sf1Id },
      sideB: { sourceType: 'Winner of Match', sourceMatchTempId: sf2Id },
    });
  } else if (pools.length >= 1 && totalEntriesAcrossPools >= 2) {
    // Direct Gold final for small draws (2-3 entries)
    specs.push({
      tempId: 'gold-1',
      poolIndex: null,
      stage: 'Gold',
      roundNumber: 2,
      matchNumber: matchNo++,
      sideA: { sourceType: 'Pool Rank', sourcePoolIndex: 0, sourceRank: 1 },
      sideB: {
        sourceType: 'Pool Rank',
        sourcePoolIndex: pools.length >= 2 ? 1 : 0,
        sourceRank: pools.length >= 2 ? 1 : 2,
      },
    });
  }

  return specs;
}

/**
 * Standings calculator with strict default tiebreaker order:
 * 1. Wins
 * 2. Head-to-head results among tied entries
 * 3. Point difference (points_for - points_against)
 * 4. Total points scored (points_for)
 */
export function calculatePoolStandings(
  tournamentId: string,
  eventId: string,
  pool: Pool,
  poolEntries: PoolEntry[],
  matches: HydratedMatch[],
  requireSignature: boolean
): Standing[] {
  const statsMap = new Map<
    string,
    {
      entryId: string;
      played: number;
      wins: number;
      losses: number;
      pointsFor: number;
      pointsAgainst: number;
      provisional: boolean;
    }
  >();

  poolEntries
    .filter((pe) => pe.pool_id === pool.id)
    .forEach((pe) => {
      statsMap.set(pe.entry_id, {
        entryId: pe.entry_id,
        played: 0,
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        provisional: false,
      });
    });

  let poolMatches = matches.filter(
    (m) =>
      m.pool_id === pool.id &&
      m.stage === 'Round Robin' &&
      (m.status === 'Completed' || m.status === 'Pending Signature' || m.status === 'Forfeited')
  );
  if (poolMatches.length === 0 && statsMap.size === 2) {
    poolMatches = matches.filter(
      (m) =>
        m.event_id === eventId &&
        m.stage === 'Gold' &&
        (m.status === 'Completed' || m.status === 'Pending Signature' || m.status === 'Forfeited') &&
        Boolean(m.participantA?.entry_id && statsMap.has(m.participantA.entry_id)) &&
        Boolean(m.participantB?.entry_id && statsMap.has(m.participantB.entry_id))
    );
  }

  const headToHead = new Map<string, number>(); // key: `${winner}|${loser}` -> count

  for (const m of poolMatches) {
    const entryA = m.participantA?.entry_id;
    const entryB = m.participantB?.entry_id;
    if (!entryA || !entryB) continue;

    const statA = statsMap.get(entryA);
    const statB = statsMap.get(entryB);
    if (!statA || !statB) continue;

    const isSigned =
      !requireSignature ||
      m.status === 'Completed' ||
      (m.verifications.some((v) => v.entry_id === entryA && !v.voided_at) &&
        m.verifications.some((v) => v.entry_id === entryB && !v.voided_at));

    if (!isSigned) {
      statA.provisional = true;
      statB.provisional = true;
    }

    let ptsA = 0;
    let ptsB = 0;
    m.games.forEach((g: MatchGame) => {
      ptsA += g.score_a;
      ptsB += g.score_b;
    });

    statA.played += 1;
    statB.played += 1;
    statA.pointsFor += ptsA;
    statA.pointsAgainst += ptsB;
    statB.pointsFor += ptsB;
    statB.pointsAgainst += ptsA;

    const winnerId =
      m.winner_entry_id ?? (ptsA > ptsB ? entryA : ptsB > ptsA ? entryB : null);

    if (winnerId === entryA) {
      statA.wins += 1;
      statB.losses += 1;
      headToHead.set(`${entryA}|${entryB}`, (headToHead.get(`${entryA}|${entryB}`) ?? 0) + 1);
    } else if (winnerId === entryB) {
      statB.wins += 1;
      statA.losses += 1;
      headToHead.set(`${entryB}|${entryA}`, (headToHead.get(`${entryB}|${entryA}`) ?? 0) + 1);
    }
  }

  const rows = Array.from(statsMap.values());
  const notes = new Map<string, string>();

  rows.sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;

    // Head-to-head when 2 teams are tied on wins
    const tiedCount = rows.filter((r) => r.wins === a.wins).length;
    if (tiedCount === 2) {
      const aBeatB = headToHead.get(`${a.entryId}|${b.entryId}`) ?? 0;
      const bBeatA = headToHead.get(`${b.entryId}|${a.entryId}`) ?? 0;
      if (aBeatB !== bBeatA) {
        notes.set(a.entryId, 'Head-to-head tiebreak');
        notes.set(b.entryId, 'Head-to-head tiebreak');
        return bBeatA - aBeatB;
      }
    }

    const diffA = a.pointsFor - a.pointsAgainst;
    const diffB = b.pointsFor - b.pointsAgainst;
    if (diffB !== diffA) {
      notes.set(a.entryId, 'Point differential tiebreak');
      notes.set(b.entryId, 'Point differential tiebreak');
      return diffB - diffA;
    }

    if (b.pointsFor !== a.pointsFor) {
      notes.set(a.entryId, 'Total points scored tiebreak');
      notes.set(b.entryId, 'Total points scored tiebreak');
      return b.pointsFor - a.pointsFor;
    }

    return a.entryId.localeCompare(b.entryId);
  });

  const nowIso = new Date().toISOString();
  return rows.map((r, index) => ({
    id: `${pool.id}-${r.entryId}`,
    created_at: nowIso,
    updated_at: nowIso,
    tournament_id: tournamentId,
    event_id: eventId,
    pool_id: pool.id,
    entry_id: r.entryId,
    played: r.played,
    wins: r.wins,
    losses: r.losses,
    points_for: r.pointsFor,
    points_against: r.pointsAgainst,
    rank: index + 1,
    tiebreak_note: notes.get(r.entryId) ?? null,
    calculated_at: nowIso,
    is_provisional: r.provisional,
  }));
}

export interface BestOf5SeriesEvaluation {
  isSeries: boolean;
  entryAId: string | null;
  entryBId: string | null;
  winsA: number;
  winsB: number;
  decidedCount: number;
  isClinched: boolean;
  seriesWinnerEntryId: string | null;
  unneededExtraMatchIds: string[];
  matchNumbersToClear: number[];
  orderedSeriesMatches: HydratedMatch[];
}

/**
 * Evaluates a 2-entry Best-of-5 Championship Series (5 single-game Gold matches: Games 1–3 core + Games 4–5 if needed).
 * When an entry reaches 3 wins (3-0 or 3-1), remaining unplayed extra games (Games 4 and/or 5) are flagged to be cleared.
 */
export function evaluateBestOf5SeriesMatches(
  eventMatches: HydratedMatch[]
): BestOf5SeriesEvaluation {
  const goldMatches = eventMatches
    .filter((m) => m.stage === 'Gold')
    .slice()
    .sort((a, b) => a.round_number - b.round_number || a.match_number - b.match_number);

  const hasNonSeriesMatches = eventMatches.some(
    (m) => m.stage === 'Round Robin' || m.stage === 'Semifinal' || m.stage === 'Bronze'
  );

  const isFiveRoundSeries =
    !hasNonSeriesMatches &&
    goldMatches.length === 5 &&
    goldMatches.every((m, idx) => m.round_number === idx + 1);

  if (!isFiveRoundSeries) {
    return {
      isSeries: false,
      entryAId: null,
      entryBId: null,
      winsA: 0,
      winsB: 0,
      decidedCount: 0,
      isClinched: false,
      seriesWinnerEntryId: null,
      unneededExtraMatchIds: [],
      matchNumbersToClear: [],
      orderedSeriesMatches: goldMatches,
    };
  }

  const first = goldMatches[0];
  const entryAId = first.participantA?.entry_id ?? null;
  const entryBId = first.participantB?.entry_id ?? null;

  if (!entryAId || !entryBId || entryAId === entryBId) {
    return {
      isSeries: false,
      entryAId,
      entryBId,
      winsA: 0,
      winsB: 0,
      decidedCount: 0,
      isClinched: false,
      seriesWinnerEntryId: null,
      unneededExtraMatchIds: [],
      matchNumbersToClear: [],
      orderedSeriesMatches: goldMatches,
    };
  }

  const sameTwoEntries = goldMatches.every((m) => {
    const a = m.participantA?.entry_id;
    const b = m.participantB?.entry_id;
    return (a === entryAId && b === entryBId) || (a === entryBId && b === entryAId);
  });

  if (!sameTwoEntries) {
    return {
      isSeries: false,
      entryAId: null,
      entryBId: null,
      winsA: 0,
      winsB: 0,
      decidedCount: 0,
      isClinched: false,
      seriesWinnerEntryId: null,
      unneededExtraMatchIds: [],
      matchNumbersToClear: [],
      orderedSeriesMatches: goldMatches,
    };
  }

  let winsA = 0;
  let winsB = 0;
  let decidedCount = 0;

  for (const m of goldMatches) {
    const isDecided =
      m.status === 'Completed' || m.status === 'Pending Signature' || m.status === 'Forfeited';
    if (!isDecided) continue;

    decidedCount++;
    let winnerId = m.winner_entry_id ?? null;
    if (!winnerId && m.games.length > 0) {
      const scoreA = m.games.reduce((acc, g) => acc + g.score_a, 0);
      const scoreB = m.games.reduce((acc, g) => acc + g.score_b, 0);
      const partA = m.participantA?.entry_id ?? null;
      const partB = m.participantB?.entry_id ?? null;
      if (scoreA > scoreB) winnerId = partA;
      else if (scoreB > scoreA) winnerId = partB;
    }

    if (winnerId === entryAId) winsA++;
    else if (winnerId === entryBId) winsB++;
  }

  const isClinched = winsA >= 3 || winsB >= 3;
  const seriesWinnerEntryId = winsA >= 3 ? entryAId : winsB >= 3 ? entryBId : null;

  const unneeded = isClinched
    ? goldMatches.filter((m) => {
        if (m.round_number < 4) return false;
        const alreadyPlayedOrCancelled =
          m.status === 'Completed' ||
          m.status === 'Pending Signature' ||
          m.status === 'Forfeited' ||
          m.status === 'Cancelled';
        return !alreadyPlayedOrCancelled;
      })
    : [];

  return {
    isSeries: true,
    entryAId,
    entryBId,
    winsA,
    winsB,
    decidedCount,
    isClinched,
    seriesWinnerEntryId,
    unneededExtraMatchIds: unneeded.map((m) => m.id),
    matchNumbersToClear: unneeded.map((m) => m.match_number),
    orderedSeriesMatches: goldMatches,
  };
}

export function parseTimeOnDate(dateStr: string, timeStr: string): Date {
  const [hh, mm] = timeStr.split(':').map((n) => parseInt(n, 10));
  const d = new Date(`${dateStr}T00:00:00`);
  d.setHours(Number.isFinite(hh) ? hh : 8, Number.isFinite(mm) ? mm : 0, 0, 0);
  return d;
}

export interface AwardingSlotConfig {
  id: string;
  label: string;
  date: string;
  time: string;
  durationMin: number;
  eventId?: string | null;
  courtId?: string | null;
}

export interface AwardingTimeConfig {
  useSpecificTime: boolean;
  awardingDate: string;
  awardingTime: string;
  slots: AwardingSlotConfig[];
}

export function getAwardingConfigStorageKey(tournamentId: string): string {
  return `arenapro_awarding_config_${tournamentId}`;
}

export function scheduleBlocksToAwardingSlots(
  blocks: ScheduleBlock[],
  fallbackDate: string,
  fallbackDuration = 15,
  existingSlots?: AwardingSlotConfig[],
  labelOverrides?: Record<string, string>
): AwardingSlotConfig[] {
  return blocks
    .filter((b) => b.block_type === 'Awarding')
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
    .map((b, idx) => {
      const st = new Date(b.starts_at);
      const en = new Date(b.ends_at);
      const durMin = Math.max(
        5,
        Math.round((en.getTime() - st.getTime()) / 60_000) || fallbackDuration
      );
      const localDate = Number.isNaN(st.getTime())
        ? fallbackDate
        : [
            st.getFullYear(),
            String(st.getMonth() + 1).padStart(2, '0'),
            String(st.getDate()).padStart(2, '0'),
          ].join('-');
      const localTime = Number.isNaN(st.getTime()) ? '17:00' : st.toTimeString().slice(0, 5);
      const matchedSlot =
        existingSlots?.find((s) => s.id === b.id) ??
        existingSlots?.find(
          (s) =>
            s.date === localDate &&
            s.time === localTime &&
            (s.eventId ?? null) === (b.event_id ?? null)
        ) ??
        existingSlots?.[idx];
      const resolvedLabel =
        (b.id ? labelOverrides?.[b.id] : undefined) ||
        b.label ||
        matchedSlot?.label ||
        'Awarding Ceremony';
      return {
        id: b.id || `award-slot-${idx + 1}`,
        label: resolvedLabel,
        date: localDate,
        time: localTime,
        durationMin: durMin,
        eventId: b.event_id ?? null,
        courtId: b.court_id ?? null,
      };
    });
}

function normalizeSlots(
  rawSlots: unknown,
  defaultDate: string,
  defaultTime: string,
  defaultDuration = 15
): AwardingSlotConfig[] {
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) return [];
  return rawSlots
    .map((item, idx): AwardingSlotConfig | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `slot-${idx + 1}`,
        label:
          typeof obj.label === 'string' && obj.label.trim()
            ? obj.label
            : `Awarding Ceremony ${idx + 1}`,
        date: typeof obj.date === 'string' && obj.date ? obj.date : defaultDate,
        time: typeof obj.time === 'string' && obj.time ? obj.time : defaultTime,
        durationMin:
          typeof obj.durationMin === 'number' && obj.durationMin >= 5
            ? obj.durationMin
            : defaultDuration,
        eventId: typeof obj.eventId === 'string' && obj.eventId ? obj.eventId : null,
        courtId: typeof obj.courtId === 'string' && obj.courtId ? obj.courtId : null,
      };
    })
    .filter((s): s is AwardingSlotConfig => Boolean(s));
}

export function readAwardingTimeConfig(
  tournamentId: string,
  defaultDate: string,
  generationSettings?: Record<string, unknown> | null,
  defaultDuration = 15
): AwardingTimeConfig {
  if (generationSettings && typeof generationSettings.awarding_use_specific_time === 'boolean') {
    const legacyDate =
      typeof generationSettings.awarding_date === 'string' && generationSettings.awarding_date
        ? generationSettings.awarding_date
        : defaultDate;
    const legacyTime =
      typeof generationSettings.awarding_time === 'string' && generationSettings.awarding_time
        ? generationSettings.awarding_time
        : '17:00';
    const parsedSlots = normalizeSlots(
      generationSettings.awarding_slots,
      legacyDate,
      legacyTime,
      defaultDuration
    );
    const slots =
      parsedSlots.length > 0
        ? parsedSlots
        : [
            {
              id: 'slot-1',
              label: 'Tournament Grand Awarding Ceremony',
              date: legacyDate,
              time: legacyTime,
              durationMin: defaultDuration,
              eventId: null,
              courtId: null,
            },
          ];
    return {
      useSpecificTime: Boolean(generationSettings.awarding_use_specific_time),
      awardingDate: slots[0].date,
      awardingTime: slots[0].time,
      slots,
    };
  }
  try {
    const raw = localStorage.getItem(getAwardingConfigStorageKey(tournamentId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AwardingTimeConfig>;
      const legacyDate = parsed.awardingDate || defaultDate;
      const legacyTime = parsed.awardingTime || '17:00';
      const parsedSlots = normalizeSlots(parsed.slots, legacyDate, legacyTime, defaultDuration);
      const slots =
        parsedSlots.length > 0
          ? parsedSlots
          : [
              {
                id: 'slot-1',
                label: 'Tournament Grand Awarding Ceremony',
                date: legacyDate,
                time: legacyTime,
                durationMin: defaultDuration,
                eventId: null,
                courtId: null,
              },
            ];
      return {
        useSpecificTime: Boolean(parsed.useSpecificTime),
        awardingDate: slots[0].date,
        awardingTime: slots[0].time,
        slots,
      };
    }
  } catch {
    // ignore storage access issues
  }
  return {
    useSpecificTime: false,
    awardingDate: defaultDate,
    awardingTime: '17:00',
    slots: [
      {
        id: 'slot-1',
        label: 'Tournament Grand Awarding Ceremony',
        date: defaultDate,
        time: '17:00',
        durationMin: defaultDuration,
        eventId: null,
        courtId: null,
      },
    ],
  };
}

export function saveAwardingTimeConfig(tournamentId: string, config: AwardingTimeConfig): void {
  try {
    localStorage.setItem(getAwardingConfigStorageKey(tournamentId), JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export interface ScheduleConstraintConfig {
  preventSimultaneousMatches: boolean;
}

export function getScheduleConstraintStorageKey(tournamentId: string): string {
  return `arenapro_schedule_constraints_${tournamentId}`;
}

export function readScheduleConstraintConfig(
  tournamentId: string,
  generationSettings?: Record<string, unknown> | null,
  settings?: Partial<TournamentSettings> | null
): ScheduleConstraintConfig {
  if (typeof settings?.prevent_simultaneous_matches === 'boolean') {
    return { preventSimultaneousMatches: settings.prevent_simultaneous_matches };
  }
  if (generationSettings && typeof generationSettings.prevent_simultaneous_matches === 'boolean') {
    return { preventSimultaneousMatches: Boolean(generationSettings.prevent_simultaneous_matches) };
  }
  try {
    const raw = localStorage.getItem(getScheduleConstraintStorageKey(tournamentId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ScheduleConstraintConfig>;
      if (typeof parsed.preventSimultaneousMatches === 'boolean') {
        return { preventSimultaneousMatches: parsed.preventSimultaneousMatches };
      }
    }
  } catch {
    // ignore storage access issues
  }
  return { preventSimultaneousMatches: true };
}

export function saveScheduleConstraintConfig(
  tournamentId: string,
  config: ScheduleConstraintConfig
): void {
  try {
    localStorage.setItem(getScheduleConstraintStorageKey(tournamentId), JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export interface AutoScheduleResult {
  items: Omit<ScheduleItem, 'id' | 'created_at' | 'updated_at'>[];
  blocks: Omit<ScheduleBlock, 'id' | 'created_at' | 'updated_at'>[];
  flaggedCount: number;
}

/**
 * Generates an automated schedule across active courts:
 * - Optionally prevents simultaneous matches for any player (even across multiple events/courts)
 * - Respects min_rest_minutes + court_transfer_minutes
 * - Enforces max_wait_minutes (default 20), flagging longer gaps
 * - Maximizes court utilization across all active courts so no court sits empty
 * - Schedules Round Robin before Semifinals, Bronze, and Gold
 * - Reserves Awarding blocks per event, at end of tournament, or at configured specific time(s)
 */
export function generateAutomatedSchedule(params: {
  tournament: Tournament;
  settings: TournamentSettings;
  courts: Court[];
  events: HydratedEvent[];
  entries?: HydratedEntry[];
  matches: HydratedMatch[];
  scheduleVersionId: string;
  preventSimultaneousMatches?: boolean;
  awardingSpecificTime?: string | null;
  awardingDate?: string | null;
  awardingSlots?: AwardingSlotConfig[] | null;
}): AutoScheduleResult {
  const {
    tournament,
    settings,
    courts,
    events,
    entries,
    matches,
    scheduleVersionId,
    preventSimultaneousMatches: preventSimultaneousParam,
    awardingSpecificTime,
    awardingDate,
    awardingSlots,
  } = params;
  const preventSimultaneous =
    preventSimultaneousParam ?? settings.prevent_simultaneous_matches ?? true;
  const activeCourts = courts
    .filter((c) => c.is_active)
    .sort((a, b) => a.display_order - b.display_order);

  if (activeCourts.length === 0 || matches.length === 0) {
    return { items: [], blocks: [], flaggedCount: 0 };
  }

  const startDate = tournament.start_date || new Date().toISOString().slice(0, 10);
  const endDate = tournament.end_date && tournament.end_date >= startDate ? tournament.end_date : startDate;
  const startTimeStr = settings.day_start_time || '08:00';
  const endTimeStr = settings.day_end_time || '20:00';

  // Build ordered list of tournament operating-hour windows across all days (startDate..endDate)
  const dayWindows: Array<{ date: string; startMs: number; endMs: number }> = [];
  {
    const cursorDate = new Date(`${startDate}T00:00:00`);
    const lastDate = new Date(`${endDate}T00:00:00`);
    let guard = 0;
    while (cursorDate.getTime() <= lastDate.getTime() && guard < 31) {
      guard++;
      const dStr = [
        cursorDate.getFullYear(),
        String(cursorDate.getMonth() + 1).padStart(2, '0'),
        String(cursorDate.getDate()).padStart(2, '0'),
      ].join('-');
      const sMs = parseTimeOnDate(dStr, startTimeStr).getTime();
      const eMs = parseTimeOnDate(dStr, endTimeStr).getTime();
      dayWindows.push({
        date: dStr,
        startMs: sMs,
        endMs: Math.max(sMs + 60 * 60_000, eMs),
      });
      cursorDate.setDate(cursorDate.getDate() + 1);
    }
  }
  const dayStart = new Date(dayWindows[0].startMs);
  const finalDayEndMs = dayWindows[dayWindows.length - 1].endMs;

  const eventMap = new Map(events.map((e) => [e.id, e]));
  const entryMap = new Map((entries ?? []).map((ent) => [ent.id, ent]));

  // Count unique players per category AND per event so categories with the fewest players queue first
  const categoryPlayerSets = new Map<string, Set<string>>();
  const eventPlayerSets = new Map<string, Set<string>>();
  const eventEntrySets = new Map<string, Set<string>>();
  const eventMatchCounts = new Map<string, number>();

  const addPlayerOrEntryToSets = (eventId: string, entryId?: string | null, playerIds?: string[]) => {
    const ev = eventMap.get(eventId);
    const catId = ev?.category_id || eventId;
    if (!categoryPlayerSets.has(catId)) categoryPlayerSets.set(catId, new Set());
    if (!eventPlayerSets.has(eventId)) eventPlayerSets.set(eventId, new Set());
    if (!eventEntrySets.has(eventId)) eventEntrySets.set(eventId, new Set());

    if (entryId) eventEntrySets.get(eventId)!.add(entryId);
    const catSet = categoryPlayerSets.get(catId)!;
    const evSet = eventPlayerSets.get(eventId)!;

    if (playerIds && playerIds.length > 0) {
      playerIds.forEach((pid) => {
        catSet.add(pid);
        evSet.add(pid);
      });
    } else if (entryId) {
      catSet.add(entryId);
      evSet.add(entryId);
    }
  };

  if (entries) {
    for (const ent of entries) {
      if (ent.status !== 'Approved') continue;
      addPlayerOrEntryToSets(
        ent.event_id,
        ent.id,
        ent.players?.map((p) => p.id)
      );
    }
  }

  for (const m of matches) {
    if (m.status === 'Cancelled') continue;
    eventMatchCounts.set(m.event_id, (eventMatchCounts.get(m.event_id) ?? 0) + 1);
    [m.participantA, m.participantB].forEach((part) => {
      const hydratedEnt = part?.entry ?? (part?.entry_id ? entryMap.get(part.entry_id) : undefined);
      if (!hydratedEnt && !part?.entry_id) return;
      addPlayerOrEntryToSets(
        m.event_id,
        hydratedEnt?.id ?? part?.entry_id,
        hydratedEnt?.players?.map((p) => p.id)
      );
    });
  }

  const getCategoryPlayerCount = (eventId: string) => {
    const catId = eventMap.get(eventId)?.category_id || eventId;
    return categoryPlayerSets.get(catId)?.size || eventPlayerSets.get(eventId)?.size || 9999;
  };

  const getEventPlayerCount = (eventId: string) =>
    eventPlayerSets.get(eventId)?.size || eventEntrySets.get(eventId)?.size || 9999;

  // Order matches: fewest players in category first -> fewest players in event -> stage (RR -> SF -> Bronze -> Gold) -> round -> match #
  const stageWeight: Record<Match['stage'], number> = {
    'Round Robin': 1,
    Semifinal: 2,
    Bronze: 3,
    Gold: 4,
  };

  const matchesByEvent = new Map<string, HydratedMatch[]>();
  for (const m of matches) {
    const list = matchesByEvent.get(m.event_id) ?? [];
    list.push(m);
    matchesByEvent.set(m.event_id, list);
  }
  const seriesEvents = new Set<string>();
  const unneededSeriesMatchIds = new Set<string>();
  for (const [evId, evMatches] of matchesByEvent.entries()) {
    const evalRes = evaluateBestOf5SeriesMatches(evMatches);
    if (evalRes.isSeries) {
      seriesEvents.add(evId);
      evalRes.unneededExtraMatchIds.forEach((id) => unneededSeriesMatchIds.add(id));
    }
  }

  const orderedMatches = [...matches]
    .filter((m) => m.status !== 'Cancelled' && !unneededSeriesMatchIds.has(m.id))
    .sort((a, b) => {
      const catPlayersA = getCategoryPlayerCount(a.event_id);
      const catPlayersB = getCategoryPlayerCount(b.event_id);
      if (catPlayersA !== catPlayersB) return catPlayersA - catPlayersB;

      const playersA = getEventPlayerCount(a.event_id);
      const playersB = getEventPlayerCount(b.event_id);
      if (playersA !== playersB) return playersA - playersB;

      const entriesA = eventEntrySets.get(a.event_id)?.size ?? 9999;
      const entriesB = eventEntrySets.get(b.event_id)?.size ?? 9999;
      if (entriesA !== entriesB) return entriesA - entriesB;

      const matchesA = eventMatchCounts.get(a.event_id) ?? 9999;
      const matchesB = eventMatchCounts.get(b.event_id) ?? 9999;
      if (matchesA !== matchesB) return matchesA - matchesB;

      if (a.event_id !== b.event_id) return a.event_id.localeCompare(b.event_id);

      if (stageWeight[a.stage] !== stageWeight[b.stage]) {
        return stageWeight[a.stage] - stageWeight[b.stage];
      }
      if (a.round_number !== b.round_number) return a.round_number - b.round_number;
      return a.match_number - b.match_number;
    });

  // Track occupied intervals per court (including 5-min turnover) and match counts so no court stays empty
  const turnoverMs = 5 * 60_000;
  const courtIntervals = new Map<string, Array<{ start: number; endWithTurnover: number }>>();
  const courtMatchCounts = new Map<string, number>();
  activeCourts.forEach((c) => {
    courtIntervals.set(c.id, []);
    courtMatchCounts.set(c.id, 0);
  });

  const playerIntervals = new Map<string, Array<{ start: number; end: number; courtId: string }>>();
  const matchAssignedEnd = new Map<string, number>();
  const eventLastMatchEnd = new Map<string, number>();
  const seriesGameEnd = new Map<string, number>();

  const getMatchPlayerIds = (m: HydratedMatch): string[] => {
    const ids = new Set<string>();
    [m.participantA, m.participantB].forEach((part) => {
      const hydratedEnt = part?.entry ?? (part?.entry_id ? entryMap.get(part.entry_id) : undefined);
      if (hydratedEnt?.players && hydratedEnt.players.length > 0) {
        hydratedEnt.players.forEach((p) => ids.add(p.id));
      } else if (part?.entry_id) {
        ids.add(`entry:${part.entry_id}`);
      }
    });
    return Array.from(ids);
  };

  const items: Omit<ScheduleItem, 'id' | 'created_at' | 'updated_at'>[] = [];
  const blocks: Omit<ScheduleBlock, 'id' | 'created_at' | 'updated_at'>[] = [];
  let flaggedCount = 0;

  const minRestMs = (settings.min_rest_minutes ?? 10) * 60_000;
  const transferMs = (settings.court_transfer_minutes ?? 5) * 60_000;
  const maxWaitMs = (settings.max_wait_minutes ?? 20) * 60_000;

  // Group Round Robin end times per event so playoffs don't start before pool play ends
  const eventRoundRobinMaxEnd = new Map<string, number>();

  const alignToOperatingHours = (startMs: number, durationMs: number): number => {
    if (dayWindows.length <= 1) return startMs;
    for (const win of dayWindows) {
      if (startMs < win.startMs) return win.startMs;
      if (startMs + durationMs <= win.endMs) return startMs;
    }
    return startMs;
  };

  for (const match of orderedMatches) {
    const ev = eventMap.get(match.event_id);
    const baseEventMin = ev?.estimated_match_minutes ?? 25;
    const evBestOf = ev?.match_format?.best_of ?? 1;
    const matchBestOf = match.match_format?.best_of ?? evBestOf;
    const expectedGamesFor = (bo: number) => (bo >= 5 ? 3 : bo >= 3 ? 2 : 1);
    let scaledMinutes = baseEventMin;
    if (matchBestOf > evBestOf) {
      scaledMinutes = Math.max(
        baseEventMin,
        Math.round(
          baseEventMin * (expectedGamesFor(matchBestOf) / expectedGamesFor(evBestOf))
        )
      );
    } else if (matchBestOf < evBestOf) {
      scaledMinutes = Math.max(
        15,
        Math.round(
          baseEventMin * (expectedGamesFor(matchBestOf) / expectedGamesFor(evBestOf))
        )
      );
    } else if (matchBestOf > 1 && baseEventMin <= 35) {
      scaledMinutes = baseEventMin * expectedGamesFor(matchBestOf);
    }
    const durationMs = scaledMinutes * 60_000;
    const playerIds = getMatchPlayerIds(match);

    // Dependency earliest start: playoffs wait for pool play, feeding matches, or prior series games
    let dependencyMinStart = dayStart.getTime();
    if (match.stage !== 'Round Robin') {
      const rrEnd = eventRoundRobinMaxEnd.get(match.event_id);
      if (rrEnd) dependencyMinStart = Math.max(dependencyMinStart, rrEnd + minRestMs);
    }
    if (seriesEvents.has(match.event_id) && match.stage === 'Gold' && match.round_number > 1) {
      const prevGameEnd = seriesGameEnd.get(`${match.event_id}|${match.round_number - 1}`);
      if (prevGameEnd) dependencyMinStart = Math.max(dependencyMinStart, prevGameEnd + minRestMs);
    }
    if (match.participantA?.source_match_id) {
      const fedEnd = matchAssignedEnd.get(match.participantA.source_match_id);
      if (fedEnd) dependencyMinStart = Math.max(dependencyMinStart, fedEnd + minRestMs);
    }
    if (match.participantB?.source_match_id) {
      const fedEnd = matchAssignedEnd.get(match.participantB.source_match_id);
      if (fedEnd) dependencyMinStart = Math.max(dependencyMinStart, fedEnd + minRestMs);
    }

    // Pick earliest conflict-free slot across all active courts; on ties, fill unused/empty courts first
    let bestCourt = activeCourts[0];
    let bestStart = Number.MAX_SAFE_INTEGER;
    let bestCourtCount = Number.MAX_SAFE_INTEGER;
    let bestFlags: string[] = [];

    for (const court of activeCourts) {
      let candidateStart = alignToOperatingHours(dependencyMinStart, durationMs);
      const cBookings = courtIntervals.get(court.id) ?? [];

      let safety = 0;
      while (safety < 500) {
        safety++;
        let bumped = false;

        const aligned = alignToOperatingHours(candidateStart, durationMs);
        if (aligned !== candidateStart) {
          candidateStart = aligned;
          bumped = true;
        }

        // 1. Check court intervals (including 5-min turnover buffer)
        const candidateEndWithTurnover = candidateStart + durationMs + turnoverMs;
        for (const cb of cBookings) {
          if (candidateStart < cb.endWithTurnover && candidateEndWithTurnover > cb.start) {
            candidateStart = Math.max(candidateStart, cb.endWithTurnover);
            bumped = true;
          }
        }

        // 2. Check every player's existing bookings across ALL courts/categories for overlap + rest + transfer
        if (preventSimultaneous) {
          for (const pid of playerIds) {
            const bookings = playerIntervals.get(pid) ?? [];
            for (const b of bookings) {
              const neededBuffer = b.courtId === court.id ? minRestMs : minRestMs + transferMs;
              const candidateEnd = candidateStart + durationMs;
              if (candidateStart < b.end + neededBuffer && candidateEnd + neededBuffer > b.start) {
                candidateStart = Math.max(candidateStart, b.end + neededBuffer);
                bumped = true;
              }
            }
          }
        }
        if (!bumped) break;
      }

      const flags: string[] = [];
      const candidateDay = toLocalDateString(candidateStart, startDate);
      for (const pid of playerIds) {
        const bookings = playerIntervals.get(pid) ?? [];
        const prev = bookings
          .filter(
            (b) => b.end <= candidateStart && toLocalDateString(b.end, startDate) === candidateDay
          )
          .sort((x, y) => y.end - x.end)[0];
        if (prev) {
          const gap = candidateStart - prev.end;
          if (gap > maxWaitMs && !flags.includes('Long wait')) {
            flags.push('Long wait');
          }
        }
      }

      const win = dayWindows.find((w) => w.date === candidateDay);
      const winStart = win ? win.startMs : dayStart.getTime();
      const winEnd = win ? win.endMs : finalDayEndMs;
      if (
        (candidateStart < winStart || candidateStart + durationMs > winEnd) &&
        !flags.includes('Outside hours')
      ) {
        flags.push('Outside hours');
      }

      const courtCount = courtMatchCounts.get(court.id) ?? 0;
      const isBetterTime = candidateStart < bestStart;
      const isTiePreferEmptyOrFewer =
        candidateStart === bestStart &&
        ((courtCount === 0 && bestCourtCount > 0) || courtCount < bestCourtCount);
      if (isBetterTime || isTiePreferEmptyOrFewer) {
        bestStart = candidateStart;
        bestCourt = court;
        bestCourtCount = courtCount;
        bestFlags = flags;
      }
    }

    const bestEnd = bestStart + durationMs;
    const courtList = courtIntervals.get(bestCourt.id) ?? [];
    courtList.push({ start: bestStart, endWithTurnover: bestEnd + turnoverMs });
    courtList.sort((a, b) => a.start - b.start);
    courtIntervals.set(bestCourt.id, courtList);
    courtMatchCounts.set(bestCourt.id, (courtMatchCounts.get(bestCourt.id) ?? 0) + 1);

    matchAssignedEnd.set(match.id, bestEnd);
    if (seriesEvents.has(match.event_id) && match.stage === 'Gold') {
      seriesGameEnd.set(`${match.event_id}|${match.round_number}`, bestEnd);
    }

    if (match.stage === 'Round Robin') {
      eventRoundRobinMaxEnd.set(
        match.event_id,
        Math.max(eventRoundRobinMaxEnd.get(match.event_id) ?? 0, bestEnd)
      );
    }
    eventLastMatchEnd.set(
      match.event_id,
      Math.max(eventLastMatchEnd.get(match.event_id) ?? 0, bestEnd)
    );

    playerIds.forEach((pid) => {
      const list = playerIntervals.get(pid) ?? [];
      list.push({ start: bestStart, end: bestEnd, courtId: bestCourt.id });
      playerIntervals.set(pid, list);
    });

    if (bestFlags.length > 0) flaggedCount++;

    items.push({
      schedule_version_id: scheduleVersionId,
      match_id: match.id,
      court_id: bestCourt.id,
      planned_start_at: new Date(bestStart).toISOString(),
      planned_end_at: new Date(bestEnd).toISOString(),
      estimated_start_at: new Date(bestStart).toISOString(),
      estimated_end_at: new Date(bestEnd).toISOString(),
      is_locked: false,
      rule_flags: bestFlags,
      override_reason: bestFlags.length > 0 ? 'Auto-scheduler capacity constraint' : null,
      overridden_by: null,
    });
  }

  // Ensure no active court is left empty when there are enough matches across busy courts
  if (items.length >= activeCourts.length) {
    const matchById = new Map(orderedMatches.map((m) => [m.id, m]));
    const emptyCourts = activeCourts.filter((c) => (courtMatchCounts.get(c.id) ?? 0) === 0);

    for (const emptyCourt of emptyCourts) {
      let moved = false;
      // Prefer moving a later match from the court with the most matches so early parallel waves stay packed
      const candidateItems = [...items]
        .filter((it) => (courtMatchCounts.get(it.court_id) ?? 0) >= 2)
        .sort((a, b) => {
          const countDiff =
            (courtMatchCounts.get(b.court_id) ?? 0) - (courtMatchCounts.get(a.court_id) ?? 0);
          if (countDiff !== 0) return countDiff;
          return (
            new Date(b.planned_start_at).getTime() - new Date(a.planned_start_at).getTime()
          );
        });

      for (const candidate of candidateItems) {
        const m = matchById.get(candidate.match_id);
        if (!m) continue;
        const cStart = new Date(candidate.planned_start_at).getTime();
        const cEnd = new Date(candidate.planned_end_at).getTime();
        const dur = cEnd - cStart;
        const pids = getMatchPlayerIds(m);

        // Verify moving to emptyCourt respects all active player rest/transfer/overlap rules
        let safe = true;
        if (preventSimultaneous) {
          for (const other of items) {
            if (other.match_id === candidate.match_id) continue;
            const om = matchById.get(other.match_id);
            if (!om) continue;
            const oPids = getMatchPlayerIds(om);
            if (!pids.some((p) => oPids.includes(p))) continue;

            const oStart = new Date(other.planned_start_at).getTime();
            const oEnd = new Date(other.planned_end_at).getTime();
            const neededBuffer =
              other.court_id === emptyCourt.id ? minRestMs : minRestMs + transferMs;
            if (cStart < oEnd + neededBuffer && cEnd + neededBuffer > oStart) {
              safe = false;
              break;
            }
          }
        }

        if (!safe) continue;

        const emptyBookings = courtIntervals.get(emptyCourt.id) ?? [];
        const overlapsEmptyCourt = emptyBookings.some(
          (cb) => cStart < cb.endWithTurnover && cEnd + turnoverMs > cb.start
        );
        if (overlapsEmptyCourt) continue;

        const oldCourtId = candidate.court_id;
        candidate.court_id = emptyCourt.id;
        courtMatchCounts.set(oldCourtId, Math.max(0, (courtMatchCounts.get(oldCourtId) ?? 1) - 1));
        courtMatchCounts.set(emptyCourt.id, (courtMatchCounts.get(emptyCourt.id) ?? 0) + 1);
        emptyBookings.push({ start: cStart, endWithTurnover: cEnd + turnoverMs });
        courtIntervals.set(emptyCourt.id, emptyBookings);
        moved = true;
        break;
      }

      if (!moved && candidateItems.length > 0) {
        // Fallback: move a match and shift its slot by transferMs if needed while staying conflict-free
        const candidate = candidateItems[0];
        const m = matchById.get(candidate.match_id);
        if (m) {
          const oldCourtId = candidate.court_id;
          const dur =
            new Date(candidate.planned_end_at).getTime() -
            new Date(candidate.planned_start_at).getTime();
          let shiftedStart = new Date(candidate.planned_start_at).getTime();
          const pids = getMatchPlayerIds(m);
          if (preventSimultaneous) {
            for (const other of items) {
              if (other.match_id === candidate.match_id) continue;
              const om = matchById.get(other.match_id);
              if (!om) continue;
              const oPids = getMatchPlayerIds(om);
              if (!pids.some((p) => oPids.includes(p))) continue;
              const oStart = new Date(other.planned_start_at).getTime();
              const oEnd = new Date(other.planned_end_at).getTime();
              if (shiftedStart < oEnd + minRestMs + transferMs && shiftedStart + dur + minRestMs + transferMs > oStart) {
                if (oEnd <= shiftedStart) {
                  shiftedStart = Math.max(shiftedStart, oEnd + minRestMs + transferMs);
                }
              }
            }
          }
          // Only apply fallback shift if no later match on the same players or feeders breaks
          const shiftedEnd = shiftedStart + dur;
          const breaksFuture = items.some((other) => {
            if (other.match_id === candidate.match_id) return false;
            const om = matchById.get(other.match_id);
            if (!om) return false;
            const oStart = new Date(other.planned_start_at).getTime();
            const oEnd = new Date(other.planned_end_at).getTime();
            const isFeederDependent =
              om.participantA?.source_match_id === m.id ||
              om.participantB?.source_match_id === m.id ||
              (seriesEvents.has(m.event_id) && om.event_id === m.event_id && om.round_number > m.round_number);
            if (isFeederDependent && shiftedEnd + minRestMs > oStart) return true;
            if (!preventSimultaneous) return false;
            const oPids = getMatchPlayerIds(om);
            if (!pids.some((p) => oPids.includes(p))) return false;
            const buf = other.court_id === emptyCourt.id ? minRestMs : minRestMs + transferMs;
            return shiftedStart < oEnd + buf && shiftedEnd + buf > oStart;
          });
          if (!breaksFuture) {
            candidate.court_id = emptyCourt.id;
            candidate.planned_start_at = new Date(shiftedStart).toISOString();
            candidate.planned_end_at = new Date(shiftedEnd).toISOString();
            candidate.estimated_start_at = candidate.planned_start_at;
            candidate.estimated_end_at = candidate.planned_end_at;
            courtMatchCounts.set(
              oldCourtId,
              Math.max(0, (courtMatchCounts.get(oldCourtId) ?? 1) - 1)
            );
            courtMatchCounts.set(emptyCourt.id, (courtMatchCounts.get(emptyCourt.id) ?? 0) + 1);
          }
        }
      }
    }
  }

  // Reserve Awarding blocks
  const awardingMs = (settings.awarding_minutes ?? 15) * 60_000;
  const validAwardSlots = (awardingSlots ?? []).filter((s) => /^\d{2}:\d{2}/.test(s.time));
  if (validAwardSlots.length > 0) {
    validAwardSlots.forEach((slot) => {
      const ceremonyDate = slot.date || tournament.end_date || startDate;
      const ceremonyStart = parseTimeOnDate(ceremonyDate, slot.time).getTime();
      const slotDurationMs = Math.max(5, slot.durationMin || settings.awarding_minutes || 15) * 60_000;
      blocks.push({
        schedule_version_id: scheduleVersionId,
        block_type: 'Awarding',
        court_id: slot.courtId || activeCourts[0].id,
        event_id: slot.eventId || null,
        starts_at: new Date(ceremonyStart).toISOString(),
        ends_at: new Date(ceremonyStart + slotDurationMs).toISOString(),
        label: slot.label?.trim() || 'Tournament Grand Awarding Ceremony',
      });
    });
  } else if (awardingSpecificTime && /^\d{2}:\d{2}/.test(awardingSpecificTime)) {
    const ceremonyDate = awardingDate || tournament.end_date || startDate;
    const ceremonyStart = parseTimeOnDate(ceremonyDate, awardingSpecificTime).getTime();
    blocks.push({
      schedule_version_id: scheduleVersionId,
      block_type: 'Awarding',
      court_id: activeCourts[0].id,
      event_id: null,
      starts_at: new Date(ceremonyStart).toISOString(),
      ends_at: new Date(ceremonyStart + awardingMs).toISOString(),
      label: 'Tournament Grand Awarding Ceremony',
    });
  } else if (settings.awarding_mode === 'Per Event') {
    eventLastMatchEnd.forEach((endTs, eventId) => {
      const ev = eventMap.get(eventId);
      blocks.push({
        schedule_version_id: scheduleVersionId,
        block_type: 'Awarding',
        court_id: activeCourts[0].id,
        event_id: eventId,
        starts_at: new Date(endTs + 5 * 60_000).toISOString(),
        ends_at: new Date(endTs + 5 * 60_000 + awardingMs).toISOString(),
        label: `Awarding: ${ev?.label ?? 'Division'}`,
      });
    });
  } else {
    const overallEnd = Math.max(...Array.from(eventLastMatchEnd.values()), dayStart.getTime());
    blocks.push({
      schedule_version_id: scheduleVersionId,
      block_type: 'Awarding',
      court_id: activeCourts[0].id,
      event_id: null,
      starts_at: new Date(overallEnd + 10 * 60_000).toISOString(),
      ends_at: new Date(overallEnd + 10 * 60_000 + awardingMs).toISOString(),
      label: 'Tournament Grand Awarding Ceremony',
    });
  }

  return { items, blocks, flaggedCount };
}

/**
 * Validates schedule rule violations for any manual drag-and-drop move or edit.
 */
function toLocalDateString(ms: number, fallbackDate: string): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return fallbackDate;
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function detectScheduleFlags(
  targetItem: ScheduleItem,
  allItems: ScheduleItem[],
  matches: HydratedMatch[],
  tournament: Tournament,
  settings: TournamentSettings,
  options?: { preventSimultaneousMatches?: boolean }
): string[] {
  const flags: string[] = [];
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const targetMatch = matchMap.get(targetItem.match_id);
  if (!targetMatch || targetMatch.status === 'Cancelled') return flags;

  const tStart = new Date(targetItem.planned_start_at).getTime();
  const tEnd = new Date(targetItem.planned_end_at).getTime();
  if (!Number.isFinite(tStart) || !Number.isFinite(tEnd)) return flags;

  const fallbackDate = tournament.start_date || new Date(tStart).toISOString().slice(0, 10);
  const itemLocalDate = toLocalDateString(tStart, fallbackDate);
  const dayStart = parseTimeOnDate(itemLocalDate, settings.day_start_time || '08:00').getTime();
  const dayEnd = parseTimeOnDate(itemLocalDate, settings.day_end_time || '20:00').getTime();

  if (tStart < dayStart || tEnd > dayEnd) {
    flags.push('Outside hours');
  }

  const preventSimultaneous =
    options?.preventSimultaneousMatches ?? settings.prevent_simultaneous_matches ?? true;

  const getPlayers = (m: HydratedMatch) => {
    const set = new Set<string>();
    m.participantA?.entry?.players?.forEach((p) => set.add(p.id));
    m.participantB?.entry?.players?.forEach((p) => set.add(p.id));
    return set;
  };

  const targetPlayers = getPlayers(targetMatch);
  const minRestMs = (settings.min_rest_minutes ?? 10) * 60_000;
  const transferMs = (settings.court_transfer_minutes ?? 5) * 60_000;
  const maxWaitMs = (settings.max_wait_minutes ?? 20) * 60_000;

  const playerMatchesByPid = new Map<
    string,
    Array<{ matchId: string; courtId: string; start: number; end: number }>
  >();
  targetPlayers.forEach((pid) => {
    playerMatchesByPid.set(pid, [
      { matchId: targetItem.match_id, courtId: targetItem.court_id, start: tStart, end: tEnd },
    ]);
  });

  for (const other of allItems) {
    if (other.match_id === targetItem.match_id) continue;
    if (
      targetItem.schedule_version_id &&
      other.schedule_version_id &&
      other.schedule_version_id !== targetItem.schedule_version_id
    ) {
      continue;
    }

    const otherMatch = matchMap.get(other.match_id);
    if (otherMatch?.status === 'Cancelled') continue;

    const oStart = new Date(other.planned_start_at).getTime();
    const oEnd = new Date(other.planned_end_at).getTime();
    if (!Number.isFinite(oStart) || !Number.isFinite(oEnd)) continue;

    // Court overlap (strict inequality so back-to-back matches like 08:25 & 08:25 don't conflict)
    if (other.court_id === targetItem.court_id && tStart < oEnd && tEnd > oStart) {
      if (!flags.includes('Court conflict')) flags.push('Court conflict');
    }

    if (!otherMatch) continue;
    const otherPlayers = getPlayers(otherMatch);
    for (const pid of targetPlayers) {
      if (!otherPlayers.has(pid)) continue;
      if (preventSimultaneous && tStart < oEnd && tEnd > oStart) {
        if (!flags.includes('Player overlap')) flags.push('Player overlap');
      }
      if (toLocalDateString(oStart, fallbackDate) === itemLocalDate) {
        playerMatchesByPid.get(pid)?.push({
          matchId: other.match_id,
          courtId: other.court_id,
          start: oStart,
          end: oEnd,
        });
      }
    }
  }

  // Only inspect immediately adjacent matches for each shared player on the same day
  for (const timeline of playerMatchesByPid.values()) {
    if (timeline.length < 2) continue;
    timeline.sort((a, b) => a.start - b.start || a.end - b.end);
    const idx = timeline.findIndex((entry) => entry.matchId === targetItem.match_id);
    if (idx === -1) continue;

    if (idx > 0) {
      const prev = timeline[idx - 1];
      const gap = tStart - prev.end;
      const neededRest =
        prev.courtId === targetItem.court_id ? minRestMs : minRestMs + transferMs;
      if (gap >= 0 && gap < neededRest && !flags.includes('Short rest')) {
        flags.push('Short rest');
      }
      if (gap > maxWaitMs && !flags.includes('Long wait')) {
        flags.push('Long wait');
      }
    }
    if (idx < timeline.length - 1) {
      const next = timeline[idx + 1];
      const gap = next.start - tEnd;
      const neededRest =
        next.courtId === targetItem.court_id ? minRestMs : minRestMs + transferMs;
      if (gap >= 0 && gap < neededRest && !flags.includes('Short rest')) {
        flags.push('Short rest');
      }
      if (gap > maxWaitMs && !flags.includes('Long wait')) {
        flags.push('Long wait');
      }
    }
  }

  return flags;
}

export function recalculateAllScheduleFlags(
  items: ScheduleItem[],
  matches: HydratedMatch[],
  tournament: Tournament,
  settings: TournamentSettings,
  options?: { preventSimultaneousMatches?: boolean }
): Array<{ item: ScheduleItem; nextFlags: string[]; changed: boolean }> {
  return items.map((item) => {
    const nextFlags = detectScheduleFlags(item, items, matches, tournament, settings, options);
    const prevFlags = item.rule_flags ?? [];
    const changed =
      prevFlags.length !== nextFlags.length ||
      prevFlags.some((f, idx) => nextFlags[idx] !== f);
    return { item, nextFlags, changed };
  });
}

/**
 * Recalculates estimated start/end times on a court when a live match finishes early or runs late.
 */
export function cascadeCourtEstimates(
  courtId: string,
  actualEndIso: string,
  items: ScheduleItem[],
  matches: HydratedMatch[]
): ScheduleItem[] {
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const courtItems = items
    .filter((it) => it.court_id === courtId)
    .sort((a, b) => new Date(a.planned_start_at).getTime() - new Date(b.planned_start_at).getTime());

  let cursor = new Date(actualEndIso).getTime() + 5 * 60_000;
  const updatedById = new Map<string, ScheduleItem>();

  for (const item of courtItems) {
    const m = matchMap.get(item.match_id);
    if (!m || m.status === 'Completed' || m.status === 'Cancelled' || m.status === 'Forfeited') {
      continue;
    }
    if (item.is_locked) {
      cursor = Math.max(cursor, new Date(item.estimated_end_at).getTime() + 5 * 60_000);
      continue;
    }
    const dur =
      new Date(item.planned_end_at).getTime() - new Date(item.planned_start_at).getTime();
    const newStart = cursor;
    const newEnd = newStart + dur;
    cursor = newEnd + 5 * 60_000;
    updatedById.set(item.id, {
      ...item,
      estimated_start_at: new Date(newStart).toISOString(),
      estimated_end_at: new Date(newEnd).toISOString(),
    });
  }

  return items.map((it) => updatedById.get(it.id) ?? it);
}

/**
 * Bright, joyful, non-dark pickleball palette shared across Setup, Roster, Draws, Schedule, and Public views.
 */
export const FUN_EVENT_COLORS = [
  '#0EA5E9', // Electric Sky
  '#EC4899', // Berry Pink
  '#10B981', // Mint Emerald
  '#F97316', // Tangerine Pop
  '#8B5CF6', // Electric Violet
  '#06B6D4', // Tropical Cyan
  '#F43F5E', // Watermelon Coral
  '#84CC16', // Pickleball Lime
  '#F59E0B', // Sunny Mango
  '#D946EF', // Fuchsia Pop
] as const;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return { r, g, b };
  }
  return { r: 14, g: 165, b: 233 };
}

export function isDarkEventColor(hex?: string | null): boolean {
  if (!hex || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex.trim())) return true;
  const { r, g, b } = hexToRgb(hex);
  const perceivedBrightness = 0.299 * r + 0.587 * g + 0.114 * b;
  return perceivedBrightness < 105;
}

/**
 * Ensures every event has a consistent, bright, fun color (never dark like #272838 or muddy).
 */
export function resolveEventColorMap<
  T extends { id: string; calendar_color?: string | null }
>(events: T[]): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();

  for (const ev of events) {
    const raw = ev.calendar_color?.trim();
    if (raw && !isDarkEventColor(raw)) {
      const normalized = raw.toUpperCase();
      result.set(ev.id, raw);
      used.add(normalized);
    }
  }

  let fallbackCursor = 0;
  for (const ev of events) {
    if (result.has(ev.id)) continue;
    const unused = FUN_EVENT_COLORS.find((c) => !used.has(c.toUpperCase()));
    const picked = unused ?? FUN_EVENT_COLORS[fallbackCursor % FUN_EVENT_COLORS.length];
    fallbackCursor++;
    result.set(ev.id, picked);
    used.add(picked.toUpperCase());
  }

  return result;
}

export function getEventSurfaceColors(hexColor: string, hasConflict = false) {
  const { r, g, b } = hexToRgb(hexColor);
  // iOS-style soft opaque tint (11% event color over crisp white) with a solid bright band
  const bgR = Math.round(255 * 0.89 + r * 0.11);
  const bgG = Math.round(255 * 0.89 + g * 0.11);
  const bgB = Math.round(255 * 0.89 + b * 0.11);

  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const darkenFactor = lum > 150 ? 0.58 : lum > 125 ? 0.72 : 0.85;
  const textR = Math.round(r * darkenFactor);
  const textG = Math.round(g * darkenFactor);
  const textB = Math.round(b * darkenFactor);

  const backgroundColor = hasConflict ? '#FFFBEB' : `rgb(${bgR}, ${bgG}, ${bgB})`;
  const bandColor = hasConflict ? '#D97706' : `rgb(${r}, ${g}, ${b})`;
  const borderColor = hasConflict ? '#F59E0B' : `rgba(${r}, ${g}, ${b}, 0.26)`;
  const accentTextColor = hasConflict
    ? '#B45309'
    : `rgb(${textR}, ${textG}, ${textB})`;

  return { backgroundColor, bandColor, borderColor, accentTextColor };
}

