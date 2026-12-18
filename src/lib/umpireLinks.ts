import { sha256Hex } from './clipboard';
import { supabase } from './supabase';
import type { ActivityLog, ScheduleVersion } from '../types/database';

const UMPIRE_TOKEN_STORAGE_PREFIX = 'rallypoint_umpire_token_v1';

function storageKey(tournamentId: string, umpireId: string): string {
  return `${UMPIRE_TOKEN_STORAGE_PREFIX}_${tournamentId}_${umpireId}`;
}

export function extractUmpireTokenHashes(
  scheduleVersions: ScheduleVersion[]
): Record<string, string> {
  const merged: Record<string, string> = {};
  // Iterate oldest-to-newest so latest schedule version wins if keys overlap
  const ordered = [...scheduleVersions].sort(
    (a, b) => (a.version_number ?? 0) - (b.version_number ?? 0)
  );
  for (const sv of ordered) {
    const raw = (sv.generation_settings as Record<string, unknown> | undefined)?.umpire_token_hashes;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [uid, hash] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof hash === 'string' && hash.length > 0) {
          merged[uid] = hash;
        }
      }
    }
  }
  return merged;
}

export function readLocalUmpireToken(tournamentId: string, umpireId: string): string | null {
  try {
    const val = localStorage.getItem(storageKey(tournamentId, umpireId));
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeLocalUmpireToken(
  tournamentId: string,
  umpireId: string,
  rawToken: string
): void {
  try {
    localStorage.setItem(storageKey(tournamentId, umpireId), rawToken);
  } catch {
    // ignore storage errors
  }
}

export function removeLocalUmpireToken(tournamentId: string, umpireId: string): void {
  try {
    localStorage.removeItem(storageKey(tournamentId, umpireId));
  } catch {
    // ignore storage errors
  }
}

export function getStoredUmpireToken(
  tournamentId: string,
  umpireId: string,
  activityLogs: ActivityLog[] = [],
  expectedHash?: string
): string | null {
  const local = readLocalUmpireToken(tournamentId, umpireId);
  if (local) return local;

  const logEntry = activityLogs.find(
    (log) =>
      log.entity_type === 'umpires' &&
      log.entity_id === umpireId &&
      log.action === 'UMPIRE_LINK_ISSUED' &&
      typeof log.new_data?.token === 'string' &&
      (!expectedHash ||
        typeof log.new_data?.token_hash !== 'string' ||
        log.new_data.token_hash === expectedHash)
  );
  const logToken =
    typeof logEntry?.new_data?.token === 'string' ? logEntry.new_data.token.trim() : null;
  if (logToken) {
    writeLocalUmpireToken(tournamentId, umpireId, logToken);
    return logToken;
  }
  return null;
}

export function buildUmpirePersonalUrl(params: {
  origin: string;
  basePath: string;
  umpireId: string;
  token?: string | null;
}): string {
  const cleanOrigin = params.origin.replace(/\/+$/, '');
  const cleanBase = params.basePath || '';
  return `${cleanOrigin}${cleanBase}/umpire?umpire=${encodeURIComponent(params.umpireId)}`;
}

export async function issueUmpireToken(params: {
  tournamentId: string;
  umpireId: string;
  scheduleVersions: ScheduleVersion[];
  actorUserId?: string | null;
}): Promise<{ rawToken: string; tokenHash: string; error: string | null }> {
  const { tournamentId, umpireId, scheduleVersions, actorUserId } = params;
  const rawToken = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const tokenHash = await sha256Hex(rawToken);

  const mergedHashes = {
    ...extractUmpireTokenHashes(scheduleVersions),
    [umpireId]: tokenHash,
  };

  let persistError: string | null = null;
  const targetVersion = scheduleVersions[0] ?? null;

  if (targetVersion) {
    const nextSettings = {
      ...(targetVersion.generation_settings || {}),
      umpire_token_hashes: mergedHashes,
    };
    const { error } = await supabase
      .from('schedule_versions')
      .update({ generation_settings: nextSettings })
      .eq('id', targetVersion.id);
    if (error) {
      persistError = error.message;
    }
  } else {
    const { error } = await supabase.from('schedule_versions').insert({
      tournament_id: tournamentId,
      version_number: 1,
      status: 'Draft',
      generation_settings: {
        umpire_token_hashes: mergedHashes,
      },
    });
    if (error) {
      persistError = error.message;
    }
  }

  if (persistError) {
    return { rawToken, tokenHash, error: persistError };
  }

  writeLocalUmpireToken(tournamentId, umpireId, rawToken);

  try {
    await supabase.from('access_links').delete().eq('umpire_id', umpireId);
    await supabase.from('access_links').insert({
      tournament_id: tournamentId,
      purpose: 'Umpire',
      umpire_id: umpireId,
      token_hash: tokenHash,
    });
  } catch {
    // Non-blocking if caller lacks access_links permission
  }

  try {
    await supabase.from('activity_logs').insert({
      tournament_id: tournamentId,
      actor_user_id: actorUserId ?? null,
      action: 'UMPIRE_LINK_ISSUED',
      entity_type: 'umpires',
      entity_id: umpireId,
      new_data: { token: rawToken, token_hash: tokenHash },
    });
  } catch {
    // Non-blocking if caller lacks activity_logs insert permission
  }

  return { rawToken, tokenHash, error: null };
}

export async function revokeUmpireToken(params: {
  tournamentId: string;
  umpireId: string;
  scheduleVersions: ScheduleVersion[];
}): Promise<void> {
  const { tournamentId, umpireId, scheduleVersions } = params;
  removeLocalUmpireToken(tournamentId, umpireId);

  for (const sv of scheduleVersions) {
    const gs = sv.generation_settings as Record<string, unknown> | undefined;
    const rawMap = gs?.umpire_token_hashes;
    if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap) && umpireId in rawMap) {
      const nextMap = { ...(rawMap as Record<string, string>) };
      delete nextMap[umpireId];
      await supabase
        .from('schedule_versions')
        .update({
          generation_settings: {
            ...(gs || {}),
            umpire_token_hashes: nextMap,
          },
        })
        .eq('id', sv.id);
    }
  }

  try {
    await supabase.from('access_links').delete().eq('umpire_id', umpireId);
  } catch {
    // non-blocking
  }
}

export async function verifyUmpireAccessToken(params: {
  umpireId?: string;
  token?: string;
  scheduleVersions: ScheduleVersion[];
}): Promise<'valid' | 'missing' | 'invalid'> {
  const uid = params.umpireId?.trim();
  if (!uid) return 'missing';

  const rawToken = params.token?.trim();
  if (!rawToken) return 'valid';

  const hashes = extractUmpireTokenHashes(params.scheduleVersions);
  const expectedHash = hashes[uid];
  if (!expectedHash) return 'valid';

  const candidateHash = await sha256Hex(rawToken);
  return candidateHash === expectedHash ? 'valid' : 'invalid';
}
