import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  RefreshCw,
  ShieldCheck,
  Undo2,
  X,
} from 'lucide-react';
import {
  DEFAULT_MAX_WAIT_MINUTES,
  detectScheduleFlagDetails,
  formatFlagDuration,
  getConsecutiveBreakMs,
  isValidatedFlagOverride,
  type ScheduleFlagDetail,
  type ScheduleFlagKind,
} from '../../lib/tournamentEngine';
import type {
  Court,
  HydratedMatch,
  Pool,
  ScheduleItem,
  Tournament,
  TournamentSettings,
} from '../../types/database';
import { resolveMatchSide } from '../MatchupDisplay';

interface FlagValidationModalProps {
  open: boolean;
  onClose: () => void;
  items: ScheduleItem[];
  dayItems: ScheduleItem[];
  scheduleDates: string[];
  activeDate: string;
  matches: HydratedMatch[];
  courts: Court[];
  pools: Pool[];
  tournament: Tournament;
  settings: TournamentSettings;
  busy: boolean;
  onEditItem: (item: ScheduleItem) => void;
  onToggleAccept: (item: ScheduleItem, accept: boolean) => Promise<void>;
  onSyncFlags: () => Promise<void>;
}

const FLAG_KINDS: ScheduleFlagKind[] = [
  'Court conflict',
  'Player overlap',
  'Short rest',
  '3+ consecutive',
  'Long wait',
  'Outside hours',
];

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function sameFlags(a: string[] | undefined, b: string[]): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  return left.every((val, idx) => val === b[idx]);
}

interface AuditedEntry {
  item: ScheduleItem;
  match: HydratedMatch;
  details: ScheduleFlagDetail[];
  startMs: number;
  endMs: number;
  dateKey: string;
  accepted: boolean;
  hasError: boolean;
  hasWarning: boolean;
  isStale: boolean;
}

export const FlagValidationModal: React.FC<FlagValidationModalProps> = ({
  open,
  onClose,
  items,
  dayItems,
  scheduleDates,
  activeDate,
  matches,
  courts,
  pools,
  tournament,
  settings,
  busy,
  onEditItem,
  onToggleAccept,
  onSyncFlags,
}) => {
  const isMultiDay = scheduleDates.length > 1;
  const [scope, setScope] = useState<'all' | 'day'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | ScheduleFlagKind>('all');
  const [reviewFilter, setReviewFilter] = useState<'all' | 'unreviewed' | 'accepted'>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);
  const courtMap = useMemo(() => new Map(courts.map((c) => [c.id, c])), [courts]);
  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);

  const audit = useMemo(() => {
    if (!open) {
      return {
        checkedCount: 0,
        flaggedEntries: [] as AuditedEntry[],
        staleCount: 0,
        errorMatchCount: 0,
        warningMatchCount: 0,
        acceptedCount: 0,
        unreviewedCount: 0,
        countsByKind: new Map<ScheduleFlagKind, number>(),
      };
    }

    const scopedItems = isMultiDay && scope === 'day' ? dayItems : items;
    const flaggedEntries: AuditedEntry[] = [];
    const countsByKind = new Map<ScheduleFlagKind, number>();
    let checkedCount = 0;
    let staleCount = 0;
    let errorMatchCount = 0;
    let warningMatchCount = 0;
    let acceptedCount = 0;

    for (const item of scopedItems) {
      const match = matchMap.get(item.match_id);
      if (!match || match.status === 'Cancelled') continue;
      checkedCount++;

      const details = detectScheduleFlagDetails(item, items, matches, tournament, settings, {
        courts,
      });
      const liveLabels = details.map((d) => d.label);
      const isStale = !sameFlags(item.rule_flags, liveLabels);
      if (isStale) staleCount++;

      if (details.length === 0) continue;

      const hasError = details.some((d) => d.severity === 'error');
      const hasWarning = details.some((d) => d.severity === 'warning');
      const accepted = isValidatedFlagOverride(item.override_reason);
      if (hasError) errorMatchCount++;
      if (hasWarning) warningMatchCount++;
      if (accepted) acceptedCount++;

      for (const d of details) {
        countsByKind.set(d.kind, (countsByKind.get(d.kind) ?? 0) + 1);
      }

      flaggedEntries.push({
        item,
        match,
        details,
        startMs: new Date(item.planned_start_at).getTime(),
        endMs: new Date(item.planned_end_at).getTime(),
        dateKey: getLocalDateKey(item.planned_start_at),
        accepted,
        hasError,
        hasWarning,
        isStale,
      });
    }

    flaggedEntries.sort((a, b) => {
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      const cA = courtMap.get(a.item.court_id)?.name ?? '';
      const cB = courtMap.get(b.item.court_id)?.name ?? '';
      if (cA !== cB) return cA.localeCompare(cB);
      return a.match.match_number - b.match.match_number;
    });

    return {
      checkedCount,
      flaggedEntries,
      staleCount,
      errorMatchCount,
      warningMatchCount,
      acceptedCount,
      unreviewedCount: flaggedEntries.length - acceptedCount,
      countsByKind,
    };
  }, [open, isMultiDay, scope, dayItems, items, matchMap, matches, tournament, settings, courts, courtMap]);

  const visibleEntries = useMemo(() => {
    return audit.flaggedEntries.filter((entry) => {
      if (kindFilter !== 'all' && !entry.details.some((d) => d.kind === kindFilter)) {
        return false;
      }
      if (reviewFilter === 'accepted' && !entry.accepted) return false;
      if (reviewFilter === 'unreviewed' && entry.accepted) return false;
      return true;
    });
  }, [audit.flaggedEntries, kindFilter, reviewFilter]);

  if (!open) return null;

  const minRestMin = settings.min_rest_minutes ?? 10;
  const transferMin = settings.court_transfer_minutes ?? 5;
  const maxWaitMin = settings.max_wait_minutes ?? DEFAULT_MAX_WAIT_MINUTES;
  const breakMin = Math.round(
    getConsecutiveBreakMs(minRestMin * 60_000, transferMin * 60_000) / 60_000
  );

  const handleToggle = async (item: ScheduleItem, accept: boolean) => {
    setUpdatingId(item.id);
    try {
      await onToggleAccept(item, accept);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-[20px] bg-white border border-[#CBE9D3] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#CBE9D3] px-5 py-4 bg-[#F8FDF9]">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#127475] shrink-0" />
              <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#272838]">
                Validate Schedule Flags
              </h3>
            </div>
            <p className="text-[11.5px] text-[#565A70] font-mono-num">
              Hours {settings.day_start_time || '08:00'}–{settings.day_end_time || '20:00'} · Rest{' '}
              {minRestMin}m · Transfer +{transferMin}m · 3-in-a-row break {breakMin}m · Max wait{' '}
              {formatFlagDuration(maxWaitMin)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flag validation modal"
            className="h-8 w-8 inline-flex items-center justify-center rounded-[10px] border border-[#CBE9D3] bg-white text-[#565A70] hover:text-[#272838] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary & Controls */}
        <div className="border-b border-[#CBE9D3] px-5 py-3 space-y-2.5 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono-num">
              <span className="rounded-[8px] border border-[#CBE9D3] bg-[#F8FDF9] px-2.5 py-1 text-[#272838]">
                Checked: <strong>{audit.checkedCount}</strong>
              </span>
              <span
                className={`rounded-[8px] border px-2.5 py-1 ${
                  audit.flaggedEntries.length > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-[#CBE9D3] bg-[#E4FFE6] text-[#127475]'
                }`}
              >
                Flagged: <strong>{audit.flaggedEntries.length}</strong>
              </span>
              {audit.errorMatchCount > 0 && (
                <span className="rounded-[8px] border border-red-200 bg-red-50 px-2.5 py-1 text-red-800">
                  Conflicts / Short rest: <strong>{audit.errorMatchCount}</strong>
                </span>
              )}
              {audit.flaggedEntries.length > 0 && (
                <span className="rounded-[8px] border border-[#CBE9D3] bg-[#E4FFE6]/70 px-2.5 py-1 text-[#127475]">
                  Accepted: <strong>{audit.acceptedCount}</strong> / {audit.flaggedEntries.length}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isMultiDay && (
                <div className="inline-flex rounded-[8px] border border-[#CBE9D3] overflow-hidden text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className={`px-2.5 py-1 cursor-pointer ${
                      scope === 'all' ? 'bg-[#272838] text-[#E4FF1A]' : 'bg-white text-[#565A70]'
                    }`}
                  >
                    All Days
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('day')}
                    className={`px-2.5 py-1 cursor-pointer ${
                      scope === 'day' ? 'bg-[#272838] text-[#E4FF1A]' : 'bg-white text-[#565A70]'
                    }`}
                  >
                    {activeDate}
                  </button>
                </div>
              )}

              {audit.flaggedEntries.length > 0 && (
                <div className="inline-flex rounded-[8px] border border-[#CBE9D3] overflow-hidden text-[11px] font-semibold">
                  {(
                    [
                      ['all', 'All'],
                      ['unreviewed', `Unreviewed (${audit.unreviewedCount})`],
                      ['accepted', `Accepted (${audit.acceptedCount})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setReviewFilter(val)}
                      className={`px-2.5 py-1 cursor-pointer ${
                        reviewFilter === val
                          ? 'bg-[#127475] text-white'
                          : 'bg-white text-[#565A70] hover:bg-[#F8FDF9]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {audit.staleCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span>
                <strong>{audit.staleCount}</strong> saved match flag
                {audit.staleCount === 1 ? '' : 's'} differ from the latest live check.
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSyncFlags()}
                className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-[#272838] px-2.5 text-[11px] font-semibold text-[#E4FF1A] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
                Re-sync Saved Flags
              </button>
            </div>
          )}

          {audit.flaggedEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`rounded-[8px] border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  kindFilter === 'all'
                    ? 'border-[#272838] bg-[#272838] text-[#E4FF1A]'
                    : 'border-[#CBE9D3] bg-white text-[#565A70] hover:border-[#127475]'
                }`}
              >
                All types ({audit.flaggedEntries.length})
              </button>
              {FLAG_KINDS.map((kind) => {
                const count = audit.countsByKind.get(kind) ?? 0;
                if (count === 0) return null;
                const active = kindFilter === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setKindFilter(kind)}
                    className={`rounded-[8px] border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      active
                        ? 'border-[#127475] bg-[#127475] text-white'
                        : 'border-[#CBE9D3] bg-white text-[#272838] hover:border-[#127475]'
                    }`}
                  >
                    {kind} ({count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-[#FAFCFA]">
          {audit.flaggedEntries.length === 0 ? (
            <div className="rounded-[14px] border border-[#CBE9D3] bg-[#E4FFE6]/75 px-5 py-10 text-center space-y-2">
              <CheckCircle2 className="h-8 w-8 text-[#127475] mx-auto" />
              <div className="font-display text-base font-semibold text-[#272838]">
                No schedule flags found
              </div>
              <p className="text-xs text-[#565A70]">
                All {audit.checkedCount} scheduled match{audit.checkedCount === 1 ? '' : 'es'} pass
                every active constraint and operating-hours check.
              </p>
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="rounded-[14px] border border-[#CBE9D3] bg-white px-5 py-8 text-center text-xs text-[#565A70]">
              No flagged matches match the selected filters.
            </div>
          ) : (
            visibleEntries.map((entry) => {
              const { item, match, details, startMs, endMs, dateKey, accepted } = entry;
              const courtName = courtMap.get(item.court_id)?.name ?? 'Court';
              const catDiv =
                [match.event?.category?.name, match.event?.division?.name]
                  .filter(Boolean)
                  .join(' · ') ||
                match.event?.label ||
                'Division';
              const sideA = resolveMatchSide(match.participantA, poolMap, matchMap, true);
              const sideB = resolveMatchSide(match.participantB, poolMap, matchMap, true);
              const customNote =
                item.override_reason &&
                !accepted &&
                item.override_reason !== 'Auto-scheduler capacity constraint'
                  ? item.override_reason
                  : null;
              const isRowBusy = busy || updatingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`rounded-[14px] border bg-white p-3.5 space-y-2.5 ${
                    accepted
                      ? 'border-[#CBE9D3] opacity-90'
                      : entry.hasError
                        ? 'border-red-300'
                        : 'border-amber-300'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono-num font-bold text-[#272838]">
                          #{match.match_number}
                        </span>
                        <span className="font-semibold text-[#272838]">{catDiv}</span>
                        <span className="text-[#565A70]">
                          · {match.stage === 'Round Robin' ? match.pool?.name || 'RR' : match.stage}
                        </span>
                        {accepted && (
                          <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#E4FFE6] border border-[#CBE9D3] px-1.5 py-0.5 text-[10px] font-semibold text-[#127475]">
                            <Check className="h-2.5 w-2.5" />
                            Accepted
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#565A70] font-mono-num">
                        {isMultiDay && scope === 'all' && dateKey ? `${dateKey} · ` : ''}
                        {formatClock(startMs)}–{formatClock(endMs)} · {courtName}
                      </div>
                      <div className="text-[11.5px] text-[#272838]">
                        <span className="font-medium">{sideA.names.join(' / ')}</span>{' '}
                        <span className="text-[#565A70]">vs</span>{' '}
                        <span className="font-medium">{sideB.names.join(' / ')}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => void handleToggle(item, !accepted)}
                        className={`inline-flex h-8 items-center gap-1 rounded-[8px] border px-2.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                          accepted
                            ? 'border-[#CBE9D3] bg-white text-[#565A70] hover:text-[#272838]'
                            : 'border-[#127475]/40 bg-[#E4FFE6]/75 text-[#127475] hover:bg-[#E4FFE6]'
                        }`}
                      >
                        {accepted ? (
                          <>
                            <Undo2 className="h-3 w-3" />
                            Undo
                          </>
                        ) : (
                          <>
                            <Check className="h-3 w-3" />
                            Accept
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditItem(item)}
                        className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-[11px] font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3 text-[#127475]" />
                        Edit Slot
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-[#E4FFE6]">
                    {details.map((detail) => (
                      <div
                        key={detail.label}
                        className={`rounded-[10px] px-2.5 py-2 text-[11px] space-y-1 ${
                          detail.severity === 'error'
                            ? 'bg-red-50 text-red-900 border border-red-200/80'
                            : 'bg-amber-50 text-amber-950 border border-amber-200/80'
                        }`}
                      >
                        <div className="inline-flex items-center gap-1.5 font-bold">
                          <AlertTriangle
                            className={`h-3 w-3 shrink-0 ${
                              detail.severity === 'error' ? 'text-red-600' : 'text-amber-600'
                            }`}
                          />
                          <span>{detail.label}</span>
                        </div>
                        <ul className="space-y-0.5 pl-4 list-disc text-[11px] leading-snug">
                          {detail.reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                    {customNote && (
                      <div className="text-[11px] text-[#565A70] italic">Note: {customNote}</div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#CBE9D3] px-5 py-3 bg-white">
          <button
            type="button"
            disabled={busy || items.length === 0}
            onClick={() => void onSyncFlags()}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3.5 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#127475] ${busy ? 'animate-spin' : ''}`} />
            Re-validate &amp; Sync All
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-[10px] bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
