import { supabase } from './supabase';
import type {
  AgeBracket,
  Category,
  Court,
  Division,
  HydratedMatch,
  Match,
  MatchFormat,
  MatchGame,
  MatchStatus,
  MatchUmpire,
  PlayerCall,
  Pool,
  PoolEntry,
  ScheduleBlock,
  ScheduleItem,
  ScheduleVersion,
  Tournament,
  TournamentEvent,
  TournamentSettings,
  Umpire,
  UmpireStatus,
} from '../types/database';

export const LIVE_SYNC_OUTBOX_KEY = 'rallypoint_live_sync_outbox_v1';
const TOURNAMENT_BACKUP_PREFIX = 'rallypoint_tournament_backup_v1_';
const UMPIRE_SESSION_PREFIX = 'rallypoint_umpire_session_v1_';
const MATCH_TIMER_PAUSE_PREFIX = 'rallypoint_timer_pauses_v1_';

export interface MatchTimerPauseState {
  pausedAt: string;
  frozenMs: number;
  reason?: string;
}

export type LiveSyncOutboxItem =
  | {
      id: string;
      kind: 'match_patch';
      tournamentId: string;
      matchId: string;
      patch: {
        status?: MatchStatus;
        court_id?: string | null;
        actual_start_at?: string | null;
        actual_end_at?: string | null;
        court_released_at?: string | null;
        winner_entry_id?: string | null;
      };
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'match_game_upsert';
      tournamentId: string;
      matchId: string;
      gameNumber: number;
      scoreA: number;
      scoreB: number;
      servingSide: 'A' | 'B';
      serverNumber: 1 | 2;
      isFinal: boolean;
      onlyIfMissing?: boolean;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'match_umpire_assign';
      tournamentId: string;
      matchId: string;
      umpireId: string;
      courtId: string;
      assignedAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'match_umpire_release';
      tournamentId: string;
      matchId: string;
      umpireId?: string | null;
      releasedAt: string;
      setUmpireAvailable?: boolean;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'umpire_patch';
      tournamentId: string;
      umpireId: string;
      status?: UmpireStatus;
      displayName?: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'player_call_insert';
      tournamentId: string;
      matchId: string;
      courtId: string;
      calledBy: string | null;
      calledAt: string;
      callNumber: number;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'player_call_ack';
      tournamentId: string;
      callId: string;
      acknowledgedAt: string;
      updatedAt: string;
    };

export type LiveSyncOutboxInput<T = LiveSyncOutboxItem> = T extends unknown
  ? Omit<T, 'id' | 'updatedAt'>
  : never;

export interface TournamentBackupSnapshot {
  slug: string;
  tournament: Tournament;
  settings: TournamentSettings | null;
  categories: Category[];
  divisions: Division[];
  ageBrackets: AgeBracket[];
  matchFormats: MatchFormat[];
  rawEvents: TournamentEvent[];
  courts: Court[];
  pools: Pool[];
  poolEntries: PoolEntry[];
  rawMatches: Match[];
  matchGames: MatchGame[];
  umpires: Umpire[];
  matchUmpires: MatchUmpire[];
  playerCalls: PlayerCall[];
  scheduleVersions: ScheduleVersion[];
  scheduleItems: ScheduleItem[];
  scheduleBlocks: ScheduleBlock[];
  savedAt: string;
}

export interface UmpireSessionBackup {
  courtId: string;
  matchId: string;
  gameNumber: number;
  sidesSwapped: boolean;
  seqCounter: number;
  updatedAt: string;
}

function outboxCoalesceKey(item: LiveSyncOutboxItem): string {
  switch (item.kind) {
    case 'match_patch':
      return `match_patch:${item.matchId}`;
    case 'match_game_upsert':
      return `match_game_upsert:${item.matchId}:${item.gameNumber}`;
    case 'match_umpire_assign':
      return `match_umpire_state:${item.matchId}`;
    case 'match_umpire_release':
      return item.umpireId
        ? `match_umpire_release:${item.matchId}:${item.umpireId}`
        : `match_umpire_state:${item.matchId}`;
    case 'umpire_patch':
      return `umpire_patch:${item.umpireId}`;
    case 'player_call_insert':
      return `player_call_insert:${item.matchId}:${item.callNumber}`;
    case 'player_call_ack':
      return `player_call_ack:${item.callId}`;
  }
}

export function readLiveSyncOutbox(): LiveSyncOutboxItem[] {
  try {
    const raw = localStorage.getItem(LIVE_SYNC_OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LiveSyncOutboxItem[]) : [];
  } catch {
    return [];
  }
}

export function writeLiveSyncOutbox(items: LiveSyncOutboxItem[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(LIVE_SYNC_OUTBOX_KEY);
    } else {
      localStorage.setItem(LIVE_SYNC_OUTBOX_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function hasPendingGameOutboxItem(
  tournamentId: string,
  matchId: string,
  gameNumber?: number
): boolean {
  const existing = readLiveSyncOutbox();
  return existing.some(
    (item) =>
      item.tournamentId === tournamentId &&
      item.kind === 'match_game_upsert' &&
      item.matchId === matchId &&
      (gameNumber === undefined || item.gameNumber === gameNumber)
  );
}

export function hasPendingMatchOutboxItem(tournamentId: string, matchId: string): boolean {
  const existing = readLiveSyncOutbox();
  return existing.some(
    (item) => item.tournamentId === tournamentId && 'matchId' in item && item.matchId === matchId
  );
}

export function isOutboxItemSuperseded(item: LiveSyncOutboxItem): boolean {
  const existing = readLiveSyncOutbox();
  const key = outboxCoalesceKey(item);
  const current = existing.find((cur) => outboxCoalesceKey(cur) === key);
  if (!current) return false;
  if (current.id === item.id) return false;
  const curTs = Date.parse(current.updatedAt) || 0;
  const itemTs = Date.parse(item.updatedAt) || 0;
  return curTs >= itemTs;
}

export function enqueueLiveSyncOutboxItem(item: LiveSyncOutboxItem): LiveSyncOutboxItem[] {
  const existing = readLiveSyncOutbox();
  const nextKey = outboxCoalesceKey(item);

  // Never let a 0-0 initialization item overwrite an already-queued score mutation
  if (item.kind === 'match_game_upsert' && item.onlyIfMissing) {
    const alreadyQueued = existing.some((cur) => outboxCoalesceKey(cur) === nextKey);
    if (alreadyQueued) {
      return existing;
    }
  }

  const filtered = existing.filter((cur) => {
    if (cur.kind === 'match_umpire_assign' && item.kind === 'match_umpire_release') {
      if (cur.matchId === item.matchId && (!item.umpireId || cur.umpireId === item.umpireId)) {
        return false;
      }
    }
    if (cur.kind === 'match_umpire_release' && item.kind === 'match_umpire_assign') {
      if (cur.matchId === item.matchId && (!cur.umpireId || cur.umpireId === item.umpireId)) {
        return false;
      }
    }
    return outboxCoalesceKey(cur) !== nextKey;
  });

  let mergedItem = item;
  if (item.kind === 'match_patch') {
    const prev = existing.find((cur) => outboxCoalesceKey(cur) === nextKey);
    if (prev && prev.kind === 'match_patch') {
      mergedItem = {
        ...item,
        patch: {
          ...prev.patch,
          ...item.patch,
        },
      };
    }
  } else if (item.kind === 'umpire_patch') {
    const prev = existing.find((cur) => outboxCoalesceKey(cur) === nextKey);
    if (prev && prev.kind === 'umpire_patch') {
      mergedItem = {
        ...item,
        status: item.status ?? prev.status,
        displayName: item.displayName ?? prev.displayName,
      };
    }
  }

  const next = [...filtered, mergedItem];
  writeLiveSyncOutbox(next);
  return next;
}

export function clearLiveSyncOutboxForMatches(tournamentId: string, matchIds?: string[]): number {
  const existing = readLiveSyncOutbox();
  if (existing.length === 0) return 0;
  const idSet = matchIds ? new Set(matchIds) : null;
  const remaining = existing.filter((item) => {
    if (item.tournamentId !== tournamentId) return true;
    if (!idSet) return false;
    if ('matchId' in item && item.matchId) {
      return !idSet.has(item.matchId);
    }
    return true;
  });
  writeLiveSyncOutbox(remaining);
  return remaining.length;
}

export function removeOutboxItemById(itemId: string): LiveSyncOutboxItem[] {
  const existing = readLiveSyncOutbox();
  const next = existing.filter((it) => it.id !== itemId);
  writeLiveSyncOutbox(next);
  return next;
}

const gameWriteLocks = new Map<string, Promise<string | null>>();

function withGameWriteLock(lockKey: string, task: () => Promise<string | null>): Promise<string | null> {
  const prev = gameWriteLocks.get(lockKey) ?? Promise.resolve(null);
  const next = prev.catch(() => null).then(task);
  const wrapped = next.finally(() => {
    if (gameWriteLocks.get(lockKey) === wrapped) {
      gameWriteLocks.delete(lockKey);
    }
  });
  gameWriteLocks.set(lockKey, wrapped);
  return wrapped;
}

export async function executeLiveSyncOutboxItem(
  item: LiveSyncOutboxItem
): Promise<string | null> {
  try {
    // Skip stale writes if a newer mutation for the same entity has replaced this item in the outbox
    if (isOutboxItemSuperseded(item)) {
      return null;
    }

    switch (item.kind) {
      case 'match_patch': {
        let { error } = await supabase
          .from('matches')
          .update(item.patch)
          .eq('id', item.matchId);
        if (
          error &&
          (error.code === '42703' || error.code === 'PGRST204') &&
          'court_released_at' in item.patch
        ) {
          const { court_released_at: _omit, ...fallbackPatch } = item.patch;
          if (Object.keys(fallbackPatch).length === 0) return null;
          const retryRes = await supabase
            .from('matches')
            .update(fallbackPatch)
            .eq('id', item.matchId);
          error = retryRes.error;
        }
        return error ? error.message : null;
      }

      case 'match_game_upsert': {
        const lockKey = `${item.matchId}:${item.gameNumber}`;
        return withGameWriteLock(lockKey, async () => {
          if (isOutboxItemSuperseded(item)) {
            return null;
          }

          const basePayload = {
            match_id: item.matchId,
            game_number: item.gameNumber,
            score_a: item.scoreA,
            score_b: item.scoreB,
            serving_side: item.servingSide,
            server_number: item.serverNumber,
            is_final: item.isFinal,
          };

          const { data: existingRows, error: lookupErr } = await supabase
            .from('match_games')
            .select('id, updated_at, created_at, score_a, score_b, is_final')
            .eq('match_id', item.matchId)
            .eq('game_number', item.gameNumber)
            .order('updated_at', { ascending: false })
            .order('created_at', { ascending: false });

          if (lookupErr) return lookupErr.message;

          const rows =
            (existingRows as Array<{
              id: string;
              updated_at?: string | null;
              created_at?: string | null;
              score_a?: number | null;
              score_b?: number | null;
              is_final?: boolean | null;
            }>) ?? [];

          if (rows.length > 0) {
            // Never overwrite an existing game row when initializing a game at 0-0
            if (item.onlyIfMissing) {
              return null;
            }

            // Pick the authoritative row (finalized first, then newest timestamp)
            const sorted = [...rows].sort((a, b) => {
              if (Boolean(a.is_final) !== Boolean(b.is_final)) {
                return a.is_final ? -1 : 1;
              }
              const tb = Date.parse(b.updated_at || b.created_at || '') || 0;
              const ta = Date.parse(a.updated_at || a.created_at || '') || 0;
              return tb - ta;
            });
            const targetRow = sorted[0];

            let { error: updErr } = await supabase
              .from('match_games')
              .update({ ...basePayload, updated_at: item.updatedAt })
              .eq('id', targetRow.id);
            if (updErr && updErr.code === '42703') {
              const retryRes = await supabase
                .from('match_games')
                .update(basePayload)
                .eq('id', targetRow.id);
              updErr = retryRes.error;
            }
            if (updErr) return updErr.message;

            // Best-effort cleanup of any duplicate rows for the same game_number
            if (sorted.length > 1) {
              const extraIds = sorted.slice(1).map((r) => r.id);
              try {
                await supabase.from('match_games').delete().in('id', extraIds);
              } catch {
                // Non-blocking if caller lacks DELETE permission
              }
            }
            return null;
          }

          let { error: insertErr } = await supabase.from('match_games').insert({
            ...basePayload,
            tournament_id: item.tournamentId,
            updated_at: item.updatedAt,
          });
          if (insertErr && insertErr.code === '42703') {
            const retryRes = await supabase.from('match_games').insert({
              ...basePayload,
              tournament_id: item.tournamentId,
            });
            insertErr = retryRes.error;
          }
          if (insertErr && insertErr.code === '42703') {
            const retryRes2 = await supabase.from('match_games').insert(basePayload);
            insertErr = retryRes2.error;
          }
          return insertErr ? insertErr.message : null;
        });
      }

      case 'match_umpire_assign': {
        // Release any other active assignment for this umpire OR any previous umpire on this match
        await Promise.all([
          supabase
            .from('match_umpires')
            .update({ released_at: item.assignedAt })
            .eq('umpire_id', item.umpireId)
            .neq('match_id', item.matchId)
            .is('released_at', null),
          supabase
            .from('match_umpires')
            .update({ released_at: item.assignedAt })
            .eq('match_id', item.matchId)
            .neq('umpire_id', item.umpireId)
            .is('released_at', null),
        ]);

        const { data: existingRows, error: checkErr } = await supabase
          .from('match_umpires')
          .select('id, court_id')
          .eq('match_id', item.matchId)
          .eq('umpire_id', item.umpireId)
          .is('released_at', null)
          .limit(1);

        if (checkErr) return checkErr.message;

        const existing = (existingRows as Array<{ id: string; court_id?: string | null }>)?.[0];
        if (existing) {
          if (item.courtId && existing.court_id !== item.courtId) {
            const { error: updMuErr } = await supabase
              .from('match_umpires')
              .update({ court_id: item.courtId })
              .eq('id', existing.id);
            if (updMuErr) return updMuErr.message;
          }
        } else {
          const payload = {
            tournament_id: item.tournamentId,
            match_id: item.matchId,
            umpire_id: item.umpireId,
            court_id: item.courtId,
            assigned_at: item.assignedAt,
          };
          const { error: muErr } = await supabase.from('match_umpires').insert(payload);
          if (muErr && muErr.code === '42703') {
            const { error: retryMuErr } = await supabase.from('match_umpires').insert({
              match_id: item.matchId,
              umpire_id: item.umpireId,
              court_id: item.courtId,
              assigned_at: item.assignedAt,
            });
            if (retryMuErr) return retryMuErr.message;
          } else if (muErr) {
            return muErr.message;
          }
        }

        const { error: umpErr } = await supabase
          .from('umpires')
          .update({ status: 'Assigned' })
          .eq('id', item.umpireId);
        return umpErr ? umpErr.message : null;
      }

      case 'match_umpire_release': {
        let query = supabase
          .from('match_umpires')
          .update({ released_at: item.releasedAt })
          .eq('match_id', item.matchId)
          .is('released_at', null);
        if (item.umpireId) {
          query = query.eq('umpire_id', item.umpireId);
        }
        const { error } = await query;
        if (error) return error.message;

        if (item.setUmpireAvailable && item.umpireId) {
          const { data: stillActive } = await supabase
            .from('match_umpires')
            .select('id')
            .eq('umpire_id', item.umpireId)
            .is('released_at', null)
            .limit(1);
          if (!stillActive || stillActive.length === 0) {
            const { error: umpErr } = await supabase
              .from('umpires')
              .update({ status: 'Available' })
              .eq('id', item.umpireId)
              .eq('status', 'Assigned');
            if (umpErr) return umpErr.message;
          }
        }
        return null;
      }

      case 'umpire_patch': {
        const updatePayload: Record<string, unknown> = {};
        if (item.status !== undefined) updatePayload.status = item.status;
        if (item.displayName !== undefined) updatePayload.display_name = item.displayName;
        if (Object.keys(updatePayload).length === 0) return null;
        const { error } = await supabase
          .from('umpires')
          .update(updatePayload)
          .eq('id', item.umpireId);
        return error ? error.message : null;
      }

      case 'player_call_insert': {
        const { error } = await supabase.from('player_calls').insert({
          tournament_id: item.tournamentId,
          match_id: item.matchId,
          court_id: item.courtId,
          called_by: item.calledBy,
          called_at: item.calledAt,
          call_number: item.callNumber,
        });
        return error ? error.message : null;
      }

      case 'player_call_ack': {
        const { error } = await supabase
          .from('player_calls')
          .update({ acknowledged_at: item.acknowledgedAt })
          .eq('id', item.callId);
        return error ? error.message : null;
      }
    }
  } catch (err) {
    return err instanceof Error ? err.message : 'Network error';
  }
}

export function applyOutboxToTournamentRows(params: {
  tournamentId: string;
  rawMatches: Match[];
  matchGames: MatchGame[];
  umpires: Umpire[];
  matchUmpires: MatchUmpire[];
}): {
  rawMatches: Match[];
  matchGames: MatchGame[];
  umpires: Umpire[];
  matchUmpires: MatchUmpire[];
} {
  const outbox = readLiveSyncOutbox().filter((i) => i.tournamentId === params.tournamentId);
  let nextMatches = [...params.rawMatches];
  let nextGames = [...params.matchGames];
  let nextUmpires = [...params.umpires];
  let nextMatchUmpires = [...params.matchUmpires];

  for (const item of outbox) {
    if (item.kind === 'match_patch') {
      nextMatches = nextMatches.map((m) =>
        m.id === item.matchId
          ? {
              ...m,
              ...item.patch,
              court_id: item.patch.court_id !== undefined ? item.patch.court_id : m.court_id,
              updated_at: item.updatedAt,
            }
          : m
      );
    } else if (item.kind === 'match_game_upsert') {
      const idx = nextGames.findIndex(
        (g) => g.match_id === item.matchId && g.game_number === item.gameNumber
      );
      if (idx >= 0) {
        if (!item.onlyIfMissing) {
          nextGames[idx] = {
            ...nextGames[idx],
            score_a: item.scoreA,
            score_b: item.scoreB,
            serving_side: item.servingSide,
            server_number: item.serverNumber,
            is_final: item.isFinal,
            updated_at: item.updatedAt,
          };
        }
      } else {
        nextGames.push({
          id: `backup-${item.matchId}-g${item.gameNumber}`,
          match_id: item.matchId,
          game_number: item.gameNumber,
          score_a: item.scoreA,
          score_b: item.scoreB,
          serving_side: item.servingSide,
          server_number: item.serverNumber,
          is_final: item.isFinal,
          created_at: item.updatedAt,
          updated_at: item.updatedAt,
        });
      }
    } else if (item.kind === 'match_umpire_assign') {
      nextMatchUmpires = nextMatchUmpires.map((mu) =>
        ((mu.umpire_id === item.umpireId && mu.match_id !== item.matchId) ||
          (mu.match_id === item.matchId && mu.umpire_id !== item.umpireId)) &&
        !mu.released_at
          ? { ...mu, released_at: item.assignedAt }
          : mu
      );
      const existsIdx = nextMatchUmpires.findIndex(
        (mu) =>
          mu.match_id === item.matchId &&
          mu.umpire_id === item.umpireId &&
          !mu.released_at
      );
      if (existsIdx >= 0) {
        nextMatchUmpires[existsIdx] = {
          ...nextMatchUmpires[existsIdx],
          court_id: item.courtId || nextMatchUmpires[existsIdx].court_id,
        };
      } else {
        nextMatchUmpires.push({
          id: `backup-mu-${item.matchId}-${item.umpireId}`,
          match_id: item.matchId,
          umpire_id: item.umpireId,
          court_id: item.courtId,
          assigned_at: item.assignedAt,
          released_at: null,
          created_at: item.assignedAt,
          updated_at: item.updatedAt,
        });
      }
      nextUmpires = nextUmpires.map((u) =>
        u.id === item.umpireId ? { ...u, status: 'Assigned', updated_at: item.updatedAt } : u
      );
    } else if (item.kind === 'match_umpire_release') {
      nextMatchUmpires = nextMatchUmpires.map((mu) =>
        mu.match_id === item.matchId &&
        (!item.umpireId || mu.umpire_id === item.umpireId) &&
        !mu.released_at
          ? { ...mu, released_at: item.releasedAt }
          : mu
      );
      if (item.setUmpireAvailable && item.umpireId) {
        const stillBusy = nextMatchUmpires.some(
          (mu) => mu.umpire_id === item.umpireId && !mu.released_at
        );
        if (!stillBusy) {
          nextUmpires = nextUmpires.map((u) =>
            u.id === item.umpireId && u.status === 'Assigned'
              ? { ...u, status: 'Available', updated_at: item.updatedAt }
              : u
          );
        }
      }
    } else if (item.kind === 'umpire_patch') {
      nextUmpires = nextUmpires.map((u) =>
        u.id === item.umpireId
          ? {
              ...u,
              status: item.status ?? u.status,
              display_name: item.displayName ?? u.display_name,
              updated_at: item.updatedAt,
            }
          : u
      );
    }
  }

  return {
    rawMatches: nextMatches,
    matchGames: nextGames,
    umpires: nextUmpires,
    matchUmpires: nextMatchUmpires,
  };
}

export function deduplicateMatchGames(games: MatchGame[]): MatchGame[] {
  const byKey = new Map<string, MatchGame>();
  for (const g of games) {
    const key = `${g.match_id}:${g.game_number}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, g);
      continue;
    }
    // Prefer finalized game, then newer updated_at, then higher combined points, then persisted DB row
    if (g.is_final && !prev.is_final) {
      byKey.set(key, g);
      continue;
    }
    if (!g.is_final && prev.is_final) continue;
    const prevTs = Date.parse(prev.updated_at || prev.created_at || '') || 0;
    const curTs = Date.parse(g.updated_at || g.created_at || '') || 0;
    if (curTs > prevTs) {
      byKey.set(key, g);
      continue;
    }
    if (curTs === prevTs) {
      const prevTotal = prev.score_a + prev.score_b;
      const curTotal = g.score_a + g.score_b;
      if (curTotal > prevTotal) {
        byKey.set(key, g);
        continue;
      }
      const prevIsSynthetic = prev.id.startsWith('live-') || prev.id.startsWith('backup-');
      const curIsSynthetic = g.id.startsWith('live-') || g.id.startsWith('backup-');
      if (curTotal === prevTotal && prevIsSynthetic && !curIsSynthetic) {
        byKey.set(key, g);
      }
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.match_id !== b.match_id) return a.match_id.localeCompare(b.match_id);
    return a.game_number - b.game_number;
  });
}

export function saveTournamentBackupSnapshot(snapshot: TournamentBackupSnapshot): void {
  try {
    const key = `${TOURNAMENT_BACKUP_PREFIX}${snapshot.slug}`;
    localStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota overflows gracefully
  }
}

export function loadTournamentBackupSnapshot(slug: string): TournamentBackupSnapshot | null {
  try {
    const raw = localStorage.getItem(`${TOURNAMENT_BACKUP_PREFIX}${slug}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TournamentBackupSnapshot | null;
    if (!parsed || !parsed.tournament?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveUmpireSessionBackup(
  tournamentId: string,
  umpireId: string,
  session: UmpireSessionBackup | null
): void {
  try {
    const key = `${UMPIRE_SESSION_PREFIX}${tournamentId}_${umpireId}`;
    if (!session) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadUmpireSessionBackup(
  tournamentId: string,
  umpireId: string
): UmpireSessionBackup | null {
  try {
    const raw = localStorage.getItem(`${UMPIRE_SESSION_PREFIX}${tournamentId}_${umpireId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UmpireSessionBackup | null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function pickAuthoritativeActiveAssignment(
  matchId: string,
  matchUmpires: MatchUmpire[],
  rawMatches: Array<Pick<HydratedMatch, 'id'>> = []
): MatchUmpire | undefined {
  void rawMatches;
  const active = matchUmpires
    .filter((x) => x.match_id === matchId && !x.released_at)
    .sort((a, b) => {
      const tb = Date.parse(b.assigned_at || b.created_at || '') || 0;
      const ta = Date.parse(a.assigned_at || a.created_at || '') || 0;
      return tb - ta;
    });
  return active[0];
}

export function loadMatchTimerPauses(
  tournamentId: string
): Record<string, MatchTimerPauseState> {
  try {
    const raw = localStorage.getItem(`${MATCH_TIMER_PAUSE_PREFIX}${tournamentId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, MatchTimerPauseState> | null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveMatchTimerPauseState(
  tournamentId: string,
  matchId: string,
  state: MatchTimerPauseState | null
): Record<string, MatchTimerPauseState> {
  const current = loadMatchTimerPauses(tournamentId);
  const next = { ...current };
  if (!state) {
    delete next[matchId];
  } else {
    next[matchId] = state;
  }
  try {
    const key = `${MATCH_TIMER_PAUSE_PREFIX}${tournamentId}`;
    if (Object.keys(next).length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearMatchTimerPauses(tournamentId: string): void {
  try {
    localStorage.removeItem(`${MATCH_TIMER_PAUSE_PREFIX}${tournamentId}`);
  } catch {
    // ignore storage errors
  }
}
