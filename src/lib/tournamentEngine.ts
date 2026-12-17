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
      description: '1 pool of 2 · Best-of-5 Championship Final',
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

  // Special case: 2 entries -> Best-of-5 Championship Gold Final directly
  if (totalEntriesAcrossPools === 2) {
    const allTwo = pools.flatMap((p) => p.entries);
    if (allTwo.length === 2) {
      specs.push({
        tempId: 'gold-1',
        poolIndex: null,
        stage: 'Gold',
        roundNumber: 1,
        matchNumber: matchNo++,
        recommendedBestOf: 5,
        sideA: { sourceType: 'Direct Entry', entryId: allTwo[0].id },
        sideB: { sourceType: 'Direct Entry', entryId: allTwo[1].id },
      });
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

  const poolMatches = matches.filter(
    (m) =>
      m.pool_id === pool.id &&
      m.stage === 'Round Robin' &&
      (m.status === 'Completed' || m.status === 'Pending Signature' || m.status === 'Forfeited')
  );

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

export interface AutoScheduleResult {
  items: Omit<ScheduleItem, 'id' | 'created_at' | 'updated_at'>[];
  blocks: Omit<ScheduleBlock, 'id' | 'created_at' | 'updated_at'>[];
  flaggedCount: number;
}

/**
 * Generates an automated schedule across active courts:
 * - Prevents simultaneous matches for any player (even across multiple events)
 * - Respects min_rest_minutes + court_transfer_minutes
 * - Enforces max_wait_minutes (default 20), flagging longer gaps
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
    awardingSpecificTime,
    awardingDate,
    awardingSlots,
  } = params;
  const activeCourts = courts
    .filter((c) => c.is_active)
    .sort((a, b) => a.display_order - b.display_order);

  if (activeCourts.length === 0 || matches.length === 0) {
    return { items: [], blocks: [], flaggedCount: 0 };
  }

  const startDate = tournament.start_date || new Date().toISOString().slice(0, 10);
  const dayStart = parseTimeOnDate(startDate, settings.day_start_time || '08:00');
  const dayEnd = parseTimeOnDate(startDate, settings.day_end_time || '20:00');

  const eventMap = new Map(events.map((e) => [e.id, e]));

  // Count players & entries per event so events with the fewest players queue first
  const eventPlayerSets = new Map<string, Set<string>>();
  const eventEntrySets = new Map<string, Set<string>>();
  const eventMatchCounts = new Map<string, number>();

  if (entries) {
    for (const ent of entries) {
      if (ent.status !== 'Approved') continue;
      if (!eventEntrySets.has(ent.event_id)) eventEntrySets.set(ent.event_id, new Set());
      eventEntrySets.get(ent.event_id)!.add(ent.id);

      if (!eventPlayerSets.has(ent.event_id)) eventPlayerSets.set(ent.event_id, new Set());
      const pSet = eventPlayerSets.get(ent.event_id)!;
      if (ent.players && ent.players.length > 0) {
        ent.players.forEach((p) => pSet.add(p.id));
      } else {
        pSet.add(ent.id);
      }
    }
  }

  for (const m of matches) {
    if (m.status === 'Cancelled') continue;
    eventMatchCounts.set(m.event_id, (eventMatchCounts.get(m.event_id) ?? 0) + 1);
    if (!eventEntrySets.has(m.event_id)) eventEntrySets.set(m.event_id, new Set());
    if (!eventPlayerSets.has(m.event_id)) eventPlayerSets.set(m.event_id, new Set());
    const eSet = eventEntrySets.get(m.event_id)!;
    const pSet = eventPlayerSets.get(m.event_id)!;
    [m.participantA, m.participantB].forEach((part) => {
      if (!part?.entry) return;
      eSet.add(part.entry.id);
      if (part.entry.players && part.entry.players.length > 0) {
        part.entry.players.forEach((p) => pSet.add(p.id));
      } else if (part.entry_id) {
        pSet.add(part.entry_id);
      }
    });
  }

  const getEventPlayerCount = (eventId: string) =>
    eventPlayerSets.get(eventId)?.size || eventEntrySets.get(eventId)?.size || 9999;

  // Order matches: fewest players in event first -> stage (RR -> SF -> Bronze -> Gold) -> round -> match #
  const stageWeight: Record<Match['stage'], number> = {
    'Round Robin': 1,
    Semifinal: 2,
    Bronze: 3,
    Gold: 4,
  };

  const orderedMatches = [...matches]
    .filter((m) => m.status !== 'Cancelled')
    .sort((a, b) => {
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

  // Track occupied intervals per court (including 5-min turnover) and per player
  const turnoverMs = 5 * 60_000;
  const courtIntervals = new Map<string, Array<{ start: number; endWithTurnover: number }>>();
  activeCourts.forEach((c) => courtIntervals.set(c.id, []));

  const playerIntervals = new Map<string, Array<{ start: number; end: number; courtId: string }>>();
  const matchAssignedEnd = new Map<string, number>();
  const eventLastMatchEnd = new Map<string, number>();

  const getMatchPlayerIds = (m: HydratedMatch): string[] => {
    const ids: string[] = [];
    m.participantA?.entry?.players?.forEach((p) => ids.push(p.id));
    m.participantB?.entry?.players?.forEach((p) => ids.push(p.id));
    return ids;
  };

  const items: Omit<ScheduleItem, 'id' | 'created_at' | 'updated_at'>[] = [];
  const blocks: Omit<ScheduleBlock, 'id' | 'created_at' | 'updated_at'>[] = [];
  let flaggedCount = 0;

  const minRestMs = (settings.min_rest_minutes ?? 10) * 60_000;
  const transferMs = (settings.court_transfer_minutes ?? 5) * 60_000;
  const maxWaitMs = (settings.max_wait_minutes ?? 20) * 60_000;

  // Group Round Robin end times per event so playoffs don't start before pool play ends
  const eventRoundRobinMaxEnd = new Map<string, number>();

  for (const match of orderedMatches) {
    const ev = eventMap.get(match.event_id);
    const baseEventMin = ev?.estimated_match_minutes ?? 25;
    const evBestOf = ev?.match_format?.best_of ?? 1;
    const matchBestOf = match.match_format?.best_of ?? evBestOf;
    const scaledMinutes =
      matchBestOf > evBestOf
        ? Math.max(
            baseEventMin,
            Math.round(
              baseEventMin *
                ((matchBestOf === 5 ? 3 : matchBestOf === 3 ? 2 : matchBestOf) /
                  Math.max(1, evBestOf === 3 ? 2 : evBestOf))
            )
          )
        : baseEventMin;
    const durationMs = scaledMinutes * 60_000;
    const playerIds = getMatchPlayerIds(match);

    // Dependency earliest start: playoffs wait for pool play or feeding matches
    let dependencyMinStart = dayStart.getTime();
    if (match.stage !== 'Round Robin') {
      const rrEnd = eventRoundRobinMaxEnd.get(match.event_id);
      if (rrEnd) dependencyMinStart = Math.max(dependencyMinStart, rrEnd + minRestMs);
    }
    if (match.participantA?.source_match_id) {
      const fedEnd = matchAssignedEnd.get(match.participantA.source_match_id);
      if (fedEnd) dependencyMinStart = Math.max(dependencyMinStart, fedEnd + minRestMs);
    }
    if (match.participantB?.source_match_id) {
      const fedEnd = matchAssignedEnd.get(match.participantB.source_match_id);
      if (fedEnd) dependencyMinStart = Math.max(dependencyMinStart, fedEnd + minRestMs);
    }

    // Pick best court & earliest conflict-free interval (allows filling earlier gaps cleanly)
    let bestCourt = activeCourts[0];
    let bestStart = Number.MAX_SAFE_INTEGER;
    let bestFlags: string[] = [];

    for (const court of activeCourts) {
      let candidateStart = dependencyMinStart;
      const cBookings = courtIntervals.get(court.id) ?? [];

      let safety = 0;
      while (safety < 40) {
        safety++;
        let bumped = false;

        // Check court intervals (including 5-min turnover buffer)
        const candidateEndWithTurnover = candidateStart + durationMs + turnoverMs;
        for (const cb of cBookings) {
          if (candidateStart < cb.endWithTurnover && candidateEndWithTurnover > cb.start) {
            candidateStart = Math.max(candidateStart, cb.endWithTurnover);
            bumped = true;
          }
        }

        // Check every player's existing bookings for overlap + rest + court transfer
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
        if (!bumped) break;
      }

      const flags: string[] = [];
      for (const pid of playerIds) {
        const bookings = playerIntervals.get(pid) ?? [];
        const prev = bookings
          .filter((b) => b.end <= candidateStart)
          .sort((x, y) => y.end - x.end)[0];
        if (prev) {
          const gap = candidateStart - prev.end;
          if (gap > maxWaitMs && !flags.includes('Long wait')) {
            flags.push('Long wait');
          }
        }
      }

      if (candidateStart + durationMs > dayEnd.getTime() && !flags.includes('Outside hours')) {
        flags.push('Outside hours');
      }

      if (candidateStart < bestStart) {
        bestStart = candidateStart;
        bestCourt = court;
        bestFlags = flags;
      }
    }

    const bestEnd = bestStart + durationMs;
    const courtList = courtIntervals.get(bestCourt.id) ?? [];
    courtList.push({ start: bestStart, endWithTurnover: bestEnd + turnoverMs });
    courtList.sort((a, b) => a.start - b.start);
    courtIntervals.set(bestCourt.id, courtList);

    matchAssignedEnd.set(match.id, bestEnd);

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
export function detectScheduleFlags(
  targetItem: ScheduleItem,
  allItems: ScheduleItem[],
  matches: HydratedMatch[],
  tournament: Tournament,
  settings: TournamentSettings
): string[] {
  const flags: string[] = [];
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const targetMatch = matchMap.get(targetItem.match_id);
  if (!targetMatch) return flags;

  const tStart = new Date(targetItem.planned_start_at).getTime();
  const tEnd = new Date(targetItem.planned_end_at).getTime();

  const startDate = tournament.start_date || new Date(tStart).toISOString().slice(0, 10);
  const dayStart = parseTimeOnDate(startDate, settings.day_start_time || '08:00').getTime();
  const dayEnd = parseTimeOnDate(startDate, settings.day_end_time || '20:00').getTime();

  if (tStart < dayStart || tEnd > dayEnd) {
    flags.push('Outside hours');
  }

  const getPlayers = (m: HydratedMatch) => {
    const set = new Set<string>();
    m.participantA?.entry?.players?.forEach((p) => set.add(p.id));
    m.participantB?.entry?.players?.forEach((p) => set.add(p.id));
    return set;
  };

  const targetPlayers = getPlayers(targetMatch);
  const minRestMs = (settings.min_rest_minutes ?? 10) * 60_000;
  const maxWaitMs = (settings.max_wait_minutes ?? 20) * 60_000;

  for (const other of allItems) {
    if (other.match_id === targetItem.match_id) continue;
    const oStart = new Date(other.planned_start_at).getTime();
    const oEnd = new Date(other.planned_end_at).getTime();

    // Court overlap
    if (other.court_id === targetItem.court_id && tStart < oEnd && tEnd > oStart) {
      if (!flags.includes('Court conflict')) flags.push('Court conflict');
    }

    const otherMatch = matchMap.get(other.match_id);
    if (!otherMatch) continue;
    const otherPlayers = getPlayers(otherMatch);
    const sharesPlayer = Array.from(targetPlayers).some((pid) => otherPlayers.has(pid));
    if (sharesPlayer) {
      if (tStart < oEnd && tEnd > oStart) {
        if (!flags.includes('Player overlap')) flags.push('Player overlap');
      } else {
        const gap = tStart >= oEnd ? tStart - oEnd : oStart - tEnd;
        if (gap < minRestMs && !flags.includes('Short rest')) {
          flags.push('Short rest');
        }
        if (gap > maxWaitMs && !flags.includes('Long wait')) {
          flags.push('Long wait');
        }
      }
    }
  }

  return flags;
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
