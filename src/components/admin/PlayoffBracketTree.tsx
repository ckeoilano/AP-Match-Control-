import React from 'react';
import { Trophy } from 'lucide-react';
import type { HydratedMatch } from '../../types/database';

interface PlayoffBracketTreeProps {
  playoffMatches: HydratedMatch[];
  formatSideLabel: (part?: HydratedMatch['participantA']) => string;
}

const MatchSlotNode: React.FC<{
  match: HydratedMatch;
  formatSideLabel: (part?: HydratedMatch['participantA']) => string;
  accent?: 'gold' | 'bronze' | 'semi';
}> = ({ match, formatSideLabel, accent = 'semi' }) => {
  const labelA = formatSideLabel(match.participantA);
  const labelB = formatSideLabel(match.participantB);
  const winA = Boolean(match.winner_entry_id && match.winner_entry_id === match.participantA?.entry_id);
  const winB = Boolean(match.winner_entry_id && match.winner_entry_id === match.participantB?.entry_id);

  const scoreA =
    match.games.length > 0 ? match.games.map((g) => g.score_a).join('-') : null;
  const scoreB =
    match.games.length > 0 ? match.games.map((g) => g.score_b).join('-') : null;

  const borderClass =
    accent === 'gold'
      ? 'border-[#E4FF1A]/65'
      : accent === 'bronze'
        ? 'border-[#B1E4E3]/45 border-dashed'
        : 'border-[#3B3C55]';

  const stageColorClass =
    accent === 'gold'
      ? 'text-[#E4FF1A]'
      : accent === 'bronze'
        ? 'text-[#B1E4E3]'
        : 'text-[#B1E4E3]';

  return (
    <div className={`rounded-[12px] bg-[#1B1C28] border ${borderClass} px-2.5 py-2 min-w-[168px]`}>
      <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-[#3B3C55]/70">
        <span className="font-mono-num text-[10px] text-[#A9ABC2]">#{match.match_number}</span>
        <span className={`font-display text-[10px] font-semibold uppercase tracking-[0.08em] ${stageColorClass} inline-flex items-center gap-1`}>
          {accent === 'gold' && <Trophy className="h-2.5 w-2.5" />}
          {match.stage}
        </span>
      </div>
      <div className="space-y-1 text-[11px] leading-tight">
        <div className="flex items-center justify-between gap-2">
          <span className={`truncate font-medium ${winA ? 'text-[#E4FF1A] font-semibold' : 'text-white'}`}>
            {labelA}
          </span>
          {scoreA && (
            <span className="font-mono-num text-[10px] text-[#B1E4E3] shrink-0">{scoreA}</span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#3B3C55]/50">
          <span className={`truncate font-medium ${winB ? 'text-[#E4FF1A] font-semibold' : 'text-white'}`}>
            {labelB}
          </span>
          {scoreB && (
            <span className="font-mono-num text-[10px] text-[#B1E4E3] shrink-0">{scoreB}</span>
          )}
        </div>
      </div>
    </div>
  );
};

export const PlayoffBracketTree: React.FC<PlayoffBracketTreeProps> = ({
  playoffMatches,
  formatSideLabel,
}) => {
  const semifinals = playoffMatches
    .filter((m) => m.stage === 'Semifinal')
    .sort((a, b) => a.match_number - b.match_number);
  const goldMatch = playoffMatches.find((m) => m.stage === 'Gold') ?? null;
  const bronzeMatch = playoffMatches.find((m) => m.stage === 'Bronze') ?? null;
  const otherMatches = playoffMatches.filter(
    (m) => m.stage !== 'Semifinal' && m.stage !== 'Gold' && m.stage !== 'Bronze'
  );

  if (playoffMatches.length === 0) return null;

  return (
    <div className="rounded-[16px] bg-[#272838] text-white p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="label-caps text-[#E4FF1A] text-[10px]">
          Playoff Bracket ({playoffMatches.length})
        </span>
        <span className="font-mono-num text-[10px] text-[#A9ABC2]">
          {semifinals.length > 0 ? 'Semifinals → Finals' : 'Championship Final'}
        </span>
      </div>

      {semifinals.length >= 2 && goldMatch ? (
        <div className="overflow-x-auto pb-0.5 space-y-2">
          <div className="grid grid-cols-[1fr_28px_1fr] items-stretch min-w-[380px]">
            {/* Left Round: Semifinals */}
            <div className="flex flex-col gap-1.5">
              <div className="font-display text-[10px] uppercase tracking-[0.12em] text-[#A9ABC2]">
                Semifinals
              </div>
              <div className="flex flex-col justify-between gap-2 flex-1">
                {semifinals.map((sf) => (
                  <MatchSlotNode
                    key={sf.id}
                    match={sf}
                    formatSideLabel={formatSideLabel}
                    accent="semi"
                  />
                ))}
              </div>
            </div>

            {/* Orthogonal SVG Tree Connector */}
            <div className="pt-5 flex items-stretch">
              <svg
                viewBox="0 0 28 120"
                preserveAspectRatio="none"
                className="w-full h-full"
                aria-hidden="true"
              >
                <path
                  d="M 0 30 H 14 V 90 H 0 M 14 60 H 28"
                  fill="none"
                  stroke="#4B4D6B"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            {/* Right Round: Gold Final aligned dead-center */}
            <div className="flex flex-col gap-1.5">
              <div className="font-display text-[10px] uppercase tracking-[0.12em] text-[#E4FF1A]">
                Gold Final
              </div>
              <div className="flex items-center flex-1">
                <div className="w-full">
                  <MatchSlotNode
                    match={goldMatch}
                    formatSideLabel={formatSideLabel}
                    accent="gold"
                  />
                </div>
              </div>
            </div>
          </div>

          {bronzeMatch && (
            <div className="grid grid-cols-[1fr_28px_1fr] items-center min-w-[380px] pt-1 border-t border-[#3B3C55]/60">
              <div className="font-display text-[10px] uppercase tracking-[0.12em] text-[#B1E4E3]">
                3rd Place Playoff
              </div>
              <div />
              <div>
                <MatchSlotNode
                  match={bronzeMatch}
                  formatSideLabel={formatSideLabel}
                  accent="bronze"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {semifinals.map((m) => (
            <MatchSlotNode
              key={m.id}
              match={m}
              formatSideLabel={formatSideLabel}
              accent="semi"
            />
          ))}
          {goldMatch && (
            <MatchSlotNode
              match={goldMatch}
              formatSideLabel={formatSideLabel}
              accent="gold"
            />
          )}
          {bronzeMatch && (
            <MatchSlotNode
              match={bronzeMatch}
              formatSideLabel={formatSideLabel}
              accent="bronze"
            />
          )}
          {otherMatches.map((m) => (
            <MatchSlotNode
              key={m.id}
              match={m}
              formatSideLabel={formatSideLabel}
              accent="semi"
            />
          ))}
        </div>
      )}
    </div>
  );
};
