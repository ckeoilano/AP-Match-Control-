import React, { useRef } from 'react';
import { Trophy } from 'lucide-react';
import type { HydratedMatch, MatchStage } from '../types/database';

export type PlayoffStageKey = 'Semifinal' | 'Bronze' | 'Gold';

export interface PlayoffStageMeta {
  stage: PlayoffStageKey;
  emoji: string;
  label: string;
  pluralLabel: string;
  shortLabel: string;
}

export interface PlayoffStageSummary {
  stage: PlayoffStageKey;
  count: number;
  earliestMs: number;
  latestEndMs: number;
  earliestItemId: string;
  waveStarts: Array<{ startMs: number; itemId: string }>;
  eventLabels: string[];
}

export interface PlayoffMilestoneLine {
  startMs: number;
  label: string;
}

const STAGE_ORDER: PlayoffStageKey[] = ['Semifinal', 'Bronze', 'Gold'];

export function getPlayoffStageMeta(
  stage: MatchStage,
  options?: { isSeriesGame?: boolean; roundNumber?: number }
): PlayoffStageMeta | null {
  switch (stage) {
    case 'Semifinal':
      return {
        stage: 'Semifinal',
        emoji: '🥈',
        label: 'Semifinal',
        pluralLabel: 'Semifinals',
        shortLabel: 'SF',
      };
    case 'Bronze':
      return {
        stage: 'Bronze',
        emoji: '🥉',
        label: 'Bronze Final',
        pluralLabel: 'Bronze Finals',
        shortLabel: 'Bronze',
      };
    case 'Gold':
      return {
        stage: 'Gold',
        emoji: '🥇',
        label:
          options?.isSeriesGame && options.roundNumber
            ? `Finals · Game ${options.roundNumber}/5`
            : 'Gold Final',
        pluralLabel: 'Gold Finals',
        shortLabel: 'Finals',
      };
    default:
      return null;
  }
}

export function summarizeDayPlayoffs(
  entries: Array<{ id: string; startMs: number; endMs: number; match: HydratedMatch }>
): PlayoffStageSummary[] {
  const buckets = new Map<
    PlayoffStageKey,
    Array<{ id: string; startMs: number; endMs: number; match: HydratedMatch }>
  >();

  for (const entry of entries) {
    const stage = entry.match.stage;
    if (stage !== 'Semifinal' && stage !== 'Bronze' && stage !== 'Gold') continue;
    if (!Number.isFinite(entry.startMs)) continue;
    const list = buckets.get(stage) ?? [];
    list.push(entry);
    buckets.set(stage, list);
  }

  const summaries: PlayoffStageSummary[] = [];
  for (const stage of STAGE_ORDER) {
    const list = buckets.get(stage);
    if (!list || list.length === 0) continue;
    list.sort((a, b) => a.startMs - b.startMs || a.match.match_number - b.match.match_number);

    const waveStarts: Array<{ startMs: number; itemId: string }> = [];
    const seenStart = new Set<number>();
    const eventLabelSet = new Set<string>();
    let latestEndMs = list[0].endMs;

    for (const entry of list) {
      if (!seenStart.has(entry.startMs)) {
        seenStart.add(entry.startMs);
        waveStarts.push({ startMs: entry.startMs, itemId: entry.id });
      }
      if (Number.isFinite(entry.endMs) && entry.endMs > latestEndMs) {
        latestEndMs = entry.endMs;
      }
      const evLabel =
        [entry.match.event?.category?.name, entry.match.event?.division?.name]
          .filter(Boolean)
          .join(' · ') ||
        entry.match.event?.label ||
        '';
      if (evLabel) eventLabelSet.add(evLabel);
    }

    summaries.push({
      stage,
      count: list.length,
      earliestMs: list[0].startMs,
      latestEndMs,
      earliestItemId: list[0].id,
      waveStarts,
      eventLabels: Array.from(eventLabelSet),
    });
  }

  return summaries;
}

export function getPlayoffMilestoneLines(
  summaries: PlayoffStageSummary[]
): PlayoffMilestoneLine[] {
  const byTime = new Map<number, PlayoffStageKey[]>();
  for (const s of summaries) {
    const arr = byTime.get(s.earliestMs) ?? [];
    arr.push(s.stage);
    byTime.set(s.earliestMs, arr);
  }

  return Array.from(byTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([startMs, stages]) => {
      const hasGold = stages.includes('Gold');
      const hasBronze = stages.includes('Bronze');
      const hasSf = stages.includes('Semifinal');
      const label =
        hasSf && (hasGold || hasBronze)
          ? 'Semifinals & Finals'
          : hasGold && hasBronze
            ? 'Finals'
            : hasGold
              ? 'Gold Finals'
              : hasBronze
                ? 'Bronze Finals'
                : 'Semifinals';
      return { startMs, label };
    });
}

interface PlayoffScheduleBannerProps {
  summaries: PlayoffStageSummary[];
  formatTime: (ms: number) => string;
  onJumpToItem: (itemId: string) => void;
  className?: string;
}

export const PlayoffScheduleBanner: React.FC<PlayoffScheduleBannerProps> = ({
  summaries,
  formatTime,
  onJumpToItem,
  className = '',
}) => {
  const waveCursorRef = useRef<Record<string, number>>({});

  if (summaries.length === 0) return null;

  const hasSemifinal = summaries.some((s) => s.stage === 'Semifinal');
  const hasFinal = summaries.some((s) => s.stage === 'Bronze' || s.stage === 'Gold');
  const heading =
    hasSemifinal && hasFinal
      ? 'Semifinals & Finals'
      : hasFinal
        ? 'Finals'
        : 'Semifinals';

  const handleStageClick = (summary: PlayoffStageSummary) => {
    const waves = summary.waveStarts;
    if (waves.length === 0) return;
    const idx = waveCursorRef.current[summary.stage] ?? 0;
    const target = waves[idx % waves.length];
    waveCursorRef.current[summary.stage] = (idx + 1) % waves.length;
    onJumpToItem(target.itemId);
  };

  return (
    <div
      className={`no-print flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#CBE9D3] bg-[#E4FFE6]/55 px-3 py-1.5 ${className}`}
      role="region"
      aria-label={`${heading} schedule indicators`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#272838] pr-1">
          <Trophy className="h-3.5 w-3.5 text-[#127475] shrink-0" aria-hidden="true" />
          <span>{heading}</span>
        </span>

        {summaries.map((summary) => {
          const meta = getPlayoffStageMeta(summary.stage);
          if (!meta) return null;
          const displayLabel = summary.count === 1 ? meta.label : meta.pluralLabel;
          const timeText =
            summary.waveStarts.length > 1
              ? `from ${formatTime(summary.earliestMs)}`
              : formatTime(summary.earliestMs);
          const tooltipParts = [
            `${displayLabel}: ${summary.count} match${summary.count === 1 ? '' : 'es'}`,
            `Starts ${formatTime(summary.earliestMs)}`,
          ];
          if (summary.eventLabels.length > 0) {
            tooltipParts.push(summary.eventLabels.join(', '));
          }
          tooltipParts.push(
            summary.waveStarts.length > 1
              ? 'Click to cycle through start times on the calendar'
              : 'Click to jump to match on the calendar'
          );

          return (
            <button
              key={summary.stage}
              type="button"
              onClick={() => handleStageClick(summary)}
              title={tooltipParts.join(' · ')}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#272838] cursor-pointer transition-colors hover:border-[#127475]"
            >
              <span className="text-xs leading-none" aria-hidden="true">
                {meta.emoji}
              </span>
              <span>{displayLabel}</span>
              <span className="font-mono-num text-[10px] text-[#565A70]">
                ({summary.count}) · {timeText}
              </span>
            </button>
          );
        })}
      </div>

      <span className="hidden lg:inline text-[10.5px] text-[#565A70]">
        Click a stage to jump to it on the calendar
      </span>
    </div>
  );
};
