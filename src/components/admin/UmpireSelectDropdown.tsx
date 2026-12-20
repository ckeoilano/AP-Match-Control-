import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, UserX } from 'lucide-react';
import type { Court, HydratedMatch, Umpire, UmpireStatus } from '../../types/database';

interface UmpireSelectDropdownProps {
  umpires: Umpire[];
  matches: HydratedMatch[];
  courts: Court[];
  currentMatch: HydratedMatch;
  disabled?: boolean;
  compact?: boolean;
  onAssign: (umpireId: string) => Promise<void> | void;
}

type AvailabilityKey = 'current' | 'Available' | 'Assigned' | 'On Break' | 'Off Duty';

const AVAILABILITY_STYLES: Record<
  AvailabilityKey,
  {
    dot: string;
    trigger: string;
    badge: string;
    rowHover: string;
    sortOrder: number;
  }
> = {
  Available: {
    dot: 'bg-emerald-500',
    trigger: 'border-emerald-300 bg-emerald-50 text-emerald-950 hover:border-emerald-400',
    badge: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
    rowHover: 'hover:bg-emerald-50/80',
    sortOrder: 0,
  },
  current: {
    dot: 'bg-[#127475]',
    trigger: 'border-[#127475] bg-[#E4FFE6] text-[#272838] hover:border-[#0f5e5f]',
    badge: 'bg-[#127475] text-[#E4FF1A]',
    rowHover: 'hover:bg-[#E4FFE6]/70',
    sortOrder: 1,
  },
  Assigned: {
    dot: 'bg-amber-500',
    trigger: 'border-amber-300 bg-amber-50 text-amber-950 hover:border-amber-400',
    badge: 'bg-amber-100 text-amber-900 border border-amber-200',
    rowHover: 'hover:bg-amber-50/80',
    sortOrder: 2,
  },
  'On Break': {
    dot: 'bg-orange-500',
    trigger: 'border-orange-300 bg-orange-50 text-orange-950 hover:border-orange-400',
    badge: 'bg-orange-100 text-orange-900 border border-orange-200',
    rowHover: 'hover:bg-orange-50/80',
    sortOrder: 3,
  },
  'Off Duty': {
    dot: 'bg-rose-500',
    trigger: 'border-rose-300 bg-rose-50 text-rose-950 hover:border-rose-400',
    badge: 'bg-rose-100 text-rose-800 border border-rose-200',
    rowHover: 'hover:bg-rose-50/80',
    sortOrder: 4,
  },
};

export function getUmpireStatusBadgeClasses(status: UmpireStatus): {
  dot: string;
  pill: string;
} {
  if (status === 'Available') {
    return {
      dot: 'bg-emerald-400',
      pill: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35',
    };
  }
  if (status === 'Assigned') {
    return {
      dot: 'bg-amber-400',
      pill: 'bg-amber-500/15 text-amber-200 border border-amber-400/35',
    };
  }
  if (status === 'On Break') {
    return {
      dot: 'bg-orange-400',
      pill: 'bg-orange-500/15 text-orange-200 border border-orange-400/35',
    };
  }
  return {
    dot: 'bg-rose-400',
    pill: 'bg-rose-500/15 text-rose-200 border border-rose-400/35',
  };
}

export const UmpireSelectDropdown: React.FC<UmpireSelectDropdownProps> = ({
  umpires,
  matches,
  courts,
  currentMatch,
  disabled = false,
  compact = false,
  onAssign,
}) => {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedUmpire = currentMatch.active_umpire ?? null;
  const selectedUmpireId = selectedUmpire?.id ?? '';

  const courtNameById = useMemo(() => new Map(courts.map((c) => [c.id, c.name])), [courts]);

  const activeAssignmentByUmpireId = useMemo(() => {
    const map = new Map<string, HydratedMatch>();
    for (const m of matches) {
      if (!m.active_umpire?.id) continue;
      if (['Completed', 'Cancelled', 'Forfeited'].includes(m.status)) continue;
      if (!map.has(m.active_umpire.id)) {
        map.set(m.active_umpire.id, m);
      }
    }
    return map;
  }, [matches]);

  const enrichedOptions = useMemo(() => {
    return umpires
      .map((u) => {
        const activeMatchForUmp = activeAssignmentByUmpireId.get(u.id);
        const isCurrent = u.id === selectedUmpireId;
        let key: AvailabilityKey;
        let statusLabel: string = u.status;

        if (u.status === 'Off Duty') {
          key = 'Off Duty';
          statusLabel = 'Off Duty';
        } else if (u.status === 'On Break') {
          key = 'On Break';
          statusLabel = 'On Break';
        } else if (isCurrent) {
          key = 'current';
          statusLabel = 'This Match';
        } else if (activeMatchForUmp && activeMatchForUmp.id !== currentMatch.id) {
          key = 'Assigned';
          const cId =
            activeMatchForUmp.court_id ?? activeMatchForUmp.schedule_item?.court_id ?? '';
          const cName = cId ? courtNameById.get(cId) : undefined;
          statusLabel = cName
            ? `Busy · ${cName}`
            : `Busy · #${activeMatchForUmp.match_number}`;
        } else if (u.status === 'Assigned') {
          key = 'Assigned';
          statusLabel = 'Assigned';
        } else {
          key = 'Available';
          statusLabel = 'Available';
        }

        return {
          umpire: u,
          key,
          statusLabel,
          style: AVAILABILITY_STYLES[key],
        };
      })
      .sort((a, b) => {
        const orderDiff = a.style.sortOrder - b.style.sortOrder;
        if (orderDiff !== 0) return orderDiff;
        return a.umpire.display_name.localeCompare(b.umpire.display_name);
      });
  }, [umpires, activeAssignmentByUmpireId, selectedUmpireId, currentMatch.id, courtNameById]);

  const selectedMeta = enrichedOptions.find((o) => o.umpire.id === selectedUmpireId) ?? null;

  useEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menuWidth = Math.max(rect.width, 250);
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUpward = spaceBelow < 250 && rect.top > spaceBelow;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
      setMenuPos({
        top: openUpward ? rect.top - 4 : rect.bottom + 4,
        left,
        width: menuWidth,
        openUpward,
      });
    };

    updatePosition();

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open]);

  const triggerClasses = selectedMeta
    ? selectedMeta.style.trigger
    : 'border-[#CBE9D3] bg-white text-[#565A70] hover:border-[#127475]';

  const triggerDot = selectedMeta ? selectedMeta.style.dot : 'bg-slate-300';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={`Umpire for match #${currentMatch.match_number}`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full inline-flex items-center justify-between gap-1 border font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
          compact
            ? 'h-6 sm:h-7 rounded-[6px] px-1.5 text-[10px]'
            : 'h-8 rounded-[8px] px-2 text-[11px]'
        } ${triggerClasses}`}
      >
        <span className="flex items-center gap-1 min-w-0">
          <span
            className={`rounded-full shrink-0 ${compact ? 'h-1.5 w-1.5' : 'h-2 w-2'} ${triggerDot}`}
          />
          <span className="truncate">
            {selectedUmpire
              ? selectedUmpire.display_name
              : currentMatch.status === 'Called' && compact
                ? 'Waiting…'
                : 'Assign Umpire'}
          </span>
        </span>
        <ChevronDown className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0 opacity-70`} />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              top: menuPos.openUpward ? undefined : menuPos.top,
              bottom: menuPos.openUpward ? window.innerHeight - menuPos.top : undefined,
              left: menuPos.left,
              width: menuPos.width,
            }}
            className="z-[90] rounded-[14px] border border-[#CBE9D3] bg-white shadow-xl py-1.5 max-h-64 overflow-y-auto text-xs"
          >
            <div className="px-2.5 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#565A70] border-b border-[#CBE9D3]/70 mb-1">
              <span>Umpire Availability</span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" title="Available" />
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" title="Assigned" />
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-orange-500" title="On Break" />
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-rose-500" title="Off Duty" />
              </span>
            </div>

            {selectedUmpireId && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAssign('');
                }}
                className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 text-[#565A70] hover:bg-slate-100 cursor-pointer"
              >
                <UserX className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="font-medium">Unassign Umpire</span>
              </button>
            )}

            {enrichedOptions.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-[#565A70]">
                No umpires added yet. Add umpires below.
              </div>
            ) : (
              enrichedOptions.map(({ umpire, statusLabel, style }) => {
                const isSelected = umpire.id === selectedUmpireId;
                return (
                  <button
                    key={umpire.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onAssign(umpire.id);
                    }}
                    className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#E4FFE6]' : style.rowHover
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${style.dot}`} />
                      <span className="truncate font-semibold text-[#272838]">
                        {umpire.display_name}
                      </span>
                      {umpire.is_head_umpire && (
                        <span className="rounded bg-[#272838] px-1 py-0.5 text-[9px] font-bold text-[#E4FF1A] shrink-0">
                          HEAD
                        </span>
                      )}
                    </span>

                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${style.badge}`}
                      >
                        {statusLabel}
                      </span>
                      {isSelected && <Check className="h-3.5 w-3.5 text-[#127475]" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </>
  );
};
