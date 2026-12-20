import React from 'react';
import { Check } from 'lucide-react';
import type { HydratedEntry, HydratedMatch, MatchParticipant, Pool } from '../types/database';

export function extractEntryPlayerNames(
  entry?: HydratedEntry | null,
  fallbackLabel?: string | null,
  preferFullName = false
): string[] {
  const customTeamName = entry?.team_name?.trim();
  if (customTeamName) {
    if (customTeamName.includes('/')) {
      const parts = customTeamName
        .split(/\s*\/\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 1) return parts;
    }
    return [customTeamName];
  }
  if (entry?.players && entry.players.length > 0) {
    return entry.players.map((p) => {
      const fullName = [p.first_name, p.middle_name, p.last_name]
        .filter((part) => Boolean(part && part.trim()))
        .join(' ')
        .trim();
      if (preferFullName) {
        return fullName || p.display_name;
      }
      return p.display_name || fullName;
    });
  }
  const raw = (entry?.label ?? fallbackLabel ?? '').trim();
  if (!raw) return [];
  if (raw.includes('/')) {
    const parts = raw
      .split(/\s*\/\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) return parts;
  }
  return [raw];
}

export interface ResolvedSide {
  names: string[];
  isPlaceholder: boolean;
  entryId?: string | null;
}

export function resolveMatchSide(
  part: (MatchParticipant & { entry?: HydratedEntry }) | undefined,
  poolLookup: Map<string, Pool>,
  matchLookup: Map<string, HydratedMatch>,
  preferFullName = false
): ResolvedSide {
  if (!part) {
    return { names: ['TBD'], isPlaceholder: true };
  }
  if (part.entry) {
    const names = extractEntryPlayerNames(part.entry, undefined, preferFullName);
    return {
      names: names.length > 0 ? names : ['TBD'],
      isPlaceholder: names.length === 0,
      entryId: part.entry_id,
    };
  }
  if (part.source_type === 'Pool Rank') {
    const pName = part.source_pool_id
      ? poolLookup.get(part.source_pool_id)?.name ?? 'Pool'
      : 'Pool';
    return {
      names: [`${pName} · Seed #${part.source_rank ?? '?'}`],
      isPlaceholder: true,
    };
  }
  if (part.source_type === 'Winner of Match' && part.source_match_id) {
    const sm = matchLookup.get(part.source_match_id);
    return {
      names: [sm ? `Winner of #${sm.match_number}` : 'Match Winner'],
      isPlaceholder: true,
    };
  }
  if (part.source_type === 'Loser of Match' && part.source_match_id) {
    const sm = matchLookup.get(part.source_match_id);
    return {
      names: [sm ? `Loser of #${sm.match_number}` : 'Match Loser'],
      isPlaceholder: true,
    };
  }
  return { names: ['TBD'], isPlaceholder: true };
}

interface EntryPlayersProps {
  entry?: HydratedEntry | null;
  names?: string[];
  fallback?: string;
  layout?: 'stacked' | 'inline';
  tone?: 'light' | 'dark';
  isPlaceholder?: boolean;
  preferFullName?: boolean;
  className?: string;
}

export const EntryPlayers: React.FC<EntryPlayersProps> = ({
  entry,
  names: explicitNames,
  fallback,
  layout = 'stacked',
  tone = 'light',
  isPlaceholder = false,
  preferFullName = false,
  className = '',
}) => {
  const names = explicitNames ?? extractEntryPlayerNames(entry, fallback, preferFullName);
  const displayNames = names.length > 0 ? names : [fallback || 'TBD'];

  if (isPlaceholder) {
    return (
      <span
        className={`italic font-medium ${
          tone === 'dark' ? 'text-[#A9ABC2]' : 'text-[#565A70]'
        } ${className}`}
      >
        {displayNames[0]}
      </span>
    );
  }

  if (layout === 'inline') {
    return (
      <span className={`inline-flex flex-wrap items-center gap-x-1.5 ${className}`}>
        {displayNames.map((name, idx) => (
          <React.Fragment key={`${name}-${idx}`}>
            {idx > 0 && (
              <span
                className={`font-normal text-[0.88em] ${
                  tone === 'dark' ? 'text-[#B1E4E3]' : 'text-[#127475]'
                }`}
              >
                &amp;
              </span>
            )}
            <span>{name}</span>
          </React.Fragment>
        ))}
      </span>
    );
  }

  return (
    <div className={`flex flex-col leading-tight ${className}`}>
      {displayNames.map((name, idx) => (
        <div key={`${name}-${idx}`} className="flex items-center gap-1 min-w-0">
          {idx > 0 && (
            <span
              className={`text-[10px] font-semibold shrink-0 ${
                tone === 'dark' ? 'text-[#B1E4E3]' : 'text-[#127475]'
              }`}
            >
              &amp;
            </span>
          )}
          <span className="truncate">{name}</span>
        </div>
      ))}
    </div>
  );
};

interface MatchupCardProps {
  match: HydratedMatch;
  poolLookup: Map<string, Pool>;
  matchLookup: Map<string, HydratedMatch>;
  variant?: 'light' | 'dark';
  badge?: string;
  accentHighlight?: boolean;
  hidePoolName?: boolean;
}

export const MatchupCard: React.FC<MatchupCardProps> = ({
  match,
  poolLookup,
  matchLookup,
  variant = 'light',
  badge,
  accentHighlight = false,
  hidePoolName = false,
}) => {
  const sideA = resolveMatchSide(match.participantA, poolLookup, matchLookup);
  const sideB = resolveMatchSide(match.participantB, poolLookup, matchLookup);
  const isDark = variant === 'dark';

  const latestGame = match.games[match.games.length - 1];
  const scoreA =
    match.games.length > 0
      ? match.games.length > 1
        ? match.games.map((g) => g.score_a).join(' · ')
        : String(latestGame?.score_a ?? 0)
      : null;
  const scoreB =
    match.games.length > 0
      ? match.games.length > 1
        ? match.games.map((g) => g.score_b).join(' · ')
        : String(latestGame?.score_b ?? 0)
      : null;

  const wonA = Boolean(match.winner_entry_id && match.winner_entry_id === sideA.entryId);
  const wonB = Boolean(match.winner_entry_id && match.winner_entry_id === sideB.entryId);

  const frameCls = isDark
    ? accentHighlight
      ? 'bg-[#1B1C28] border-[#E4FF1A]/65 text-white'
      : 'bg-[#1B1C28] border-[#3B3C55] text-white'
    : accentHighlight
      ? 'bg-white border-[#127475] text-[#272838]'
      : 'bg-white border-[#CBE9D3] text-[#272838]';

  const headerBorder = isDark ? 'border-[#3B3C55]/80' : 'border-[#CBE9D3]/80';
  const dividerCls = isDark ? 'border-[#3B3C55]/75' : 'border-[#CBE9D3]/75';

  const bestOf = match.match_format?.best_of ?? match.event?.match_format?.best_of ?? 1;

  return (
    <div className={`rounded-[14px] border overflow-hidden text-xs ${frameCls}`}>
      <div
        className={`flex items-center justify-between gap-2 px-2.5 py-1 border-b text-[10px] font-mono-num ${headerBorder} ${
          isDark ? 'bg-[#272838]/70 text-[#B1E4E3]' : 'bg-[#E4FFE6]/55 text-[#565A70]'
        }`}
      >
        <span className="truncate font-semibold">
          #{match.match_number}
          {!hidePoolName && match.pool ? ` · ${match.pool.name}` : ''}
          {badge ? ` · ${badge}` : ''}
          {bestOf > 1 ? ` · Bo${bestOf}` : ''}
        </span>
        <span
          className={`shrink-0 font-semibold ${
            accentHighlight
              ? isDark
                ? 'text-[#E4FF1A]'
                : 'text-[#127475]'
              : match.status === 'In Progress'
                ? 'text-[#E4FF1A]'
                : ''
          }`}
        >
          {match.court?.name ? `${match.court.name}` : match.status}
        </span>
      </div>

      <div className="divide-y divide-transparent">
        <div
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 ${
            wonA
              ? isDark
                ? 'bg-[#E4FF1A]/12 text-[#E4FF1A] font-semibold'
                : 'bg-[#E4FFE6] text-[#272838] font-semibold'
              : 'font-semibold'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {wonA && (
              <Check
                className={`h-3 w-3 shrink-0 ${isDark ? 'text-[#E4FF1A]' : 'text-[#127475]'}`}
              />
            )}
            <EntryPlayers
              names={sideA.names}
              isPlaceholder={sideA.isPlaceholder}
              tone={isDark ? 'dark' : 'light'}
              className="text-[11px]"
            />
          </div>
          {scoreA !== null && (
            <span className="font-mono-num font-bold text-[11px] shrink-0">{scoreA}</span>
          )}
        </div>

        <div className={`border-t ${dividerCls}`} />

        <div
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 ${
            wonB
              ? isDark
                ? 'bg-[#E4FF1A]/12 text-[#E4FF1A] font-semibold'
                : 'bg-[#E4FFE6] text-[#272838] font-semibold'
              : 'font-semibold'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {wonB && (
              <Check
                className={`h-3 w-3 shrink-0 ${isDark ? 'text-[#E4FF1A]' : 'text-[#127475]'}`}
              />
            )}
            <EntryPlayers
              names={sideB.names}
              isPlaceholder={sideB.isPlaceholder}
              tone={isDark ? 'dark' : 'light'}
              className="text-[11px]"
            />
          </div>
          {scoreB !== null && (
            <span className="font-mono-num font-bold text-[11px] shrink-0">{scoreB}</span>
          )}
        </div>
      </div>
    </div>
  );
};
