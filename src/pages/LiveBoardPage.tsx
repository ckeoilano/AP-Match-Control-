import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Radio, RefreshCw, X } from 'lucide-react';
import { useTournament, type LiveCallAlertPayload } from '../contexts/TournamentContext';
import { getCourtMatchQueue } from '../lib/courtQueue';
import { formatStageTag } from '../lib/playoffAdvancement';
import { navigate, tournamentBasePath } from '../lib/routing';
import { resolveMatchSide } from '../components/MatchupDisplay';

interface LiveBoardPageProps {
  slug: string;
}

function formatCourtNumber(courtName?: string | null, displayOrder = 0): string {
  const numMatch = (courtName ?? '').match(/\d+/);
  if (numMatch) return numMatch[0].padStart(2, '0');
  return String(displayOrder + 1).padStart(2, '0');
}

function formatInitialLastName(rawName: string, isPlaceholder = false): string {
  const trimmed = rawName.trim();
  if (!trimmed) return 'TBD';
  if (
    isPlaceholder ||
    trimmed === 'TBD' ||
    trimmed === 'BYE' ||
    trimmed.includes('#') ||
    /^(Winner|Loser|Pool|Seed)\b/i.test(trimmed) ||
    /\b(team|club|squad|duo|pair|pickleball|court)\b/i.test(trimmed)
  ) {
    return trimmed;
  }

  // Handle "Last, First Middle" format
  if (trimmed.includes(',')) {
    const [lastPart, givenPart] = trimmed.split(',').map((s) => s.trim());
    const firstToken = givenPart?.split(/\s+/)[0];
    if (lastPart && firstToken) {
      return `${firstToken[0].toUpperCase()}. ${lastPart}`;
    }
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) return tokens[0];
  const suffixes = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);
  let lastName = tokens[tokens.length - 1];
  if (tokens.length >= 3 && suffixes.has(lastName.toLowerCase())) {
    lastName = `${tokens[tokens.length - 2]} ${lastName}`;
  }
  const firstInitial = tokens[0][0].toUpperCase();
  return `${firstInitial}. ${lastName}`;
}

function clampPx(val: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, val)));
}

function computeCourtGrid(
  count: number,
  width: number,
  height: number
): { cols: number; rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  const isPortrait = width < height && width < 900;

  if (isPortrait) {
    if (count === 2) return { cols: 1, rows: 2 };
    if (count === 3) return height >= 680 ? { cols: 1, rows: 3 } : { cols: 2, rows: 2 };
    if (count === 4) return { cols: 2, rows: 2 };
    if (count <= 6) return { cols: 2, rows: 3 };
    if (count <= 8) return { cols: 2, rows: 4 };
    const cols = count <= 12 ? 3 : Math.min(4, Math.ceil(Math.sqrt((count * width) / Math.max(height, 1))));
    return { cols, rows: Math.ceil(count / cols) };
  }

  if (count === 2) return { cols: 2, rows: 1 };
  if (count === 3) return { cols: 3, rows: 1 };
  if (count === 4) return { cols: 2, rows: 2 };
  if (count <= 6) return { cols: 3, rows: 2 };
  if (count <= 8) return { cols: 4, rows: 2 };
  if (count === 9) return { cols: 3, rows: 3 };
  if (count <= 12) return { cols: 4, rows: 3 };

  const targetRatio = 1.35;
  let best = { cols: Math.ceil(Math.sqrt(count)), rows: Math.ceil(count / Math.ceil(Math.sqrt(count))) };
  let bestScore = Number.POSITIVE_INFINITY;
  for (let cols = 2; cols <= Math.min(count, 8); cols += 1) {
    const rows = Math.ceil(count / cols);
    const cellRatio = (width / cols) / Math.max(height / rows, 1);
    const ratioPenalty = Math.abs(Math.log(cellRatio / targetRatio));
    const emptyPenalty = (cols * rows - count) * 0.08;
    const score = ratioPenalty + emptyPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = { cols, rows };
    }
  }
  return best;
}

export const LiveBoardPage: React.FC<LiveBoardPageProps> = ({ slug }) => {
  const {
    activeTournament,
    courts,
    pools,
    matches,
    playerCalls,
    realtimeConnected,
    latestCallAlert,
    pausedMatchTimers,
    resetSequence,
    loadTournamentBySlug,
    refreshActiveTournament,
  } = useTournament();

  const [callQueue, setCallQueue] = useState<LiveCallAlertPayload[]>([]);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const seenCallKeysRef = useRef<Set<string>>(new Set());
  const initialCallsSeededRef = useRef<boolean>(false);

  const handleManualRefresh = async () => {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    try {
      await refreshActiveTournament();
    } finally {
      window.setTimeout(() => setManualRefreshing(false), 350);
    }
  };

  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1920,
    height: typeof window !== 'undefined' ? window.innerHeight : 1080,
  }));

  useEffect(() => {
    const updateViewport = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
    };
  }, []);

  const [nowStr, setNowStr] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  useEffect(() => {
    initialCallsSeededRef.current = false;
    seenCallKeysRef.current.clear();
    setCallQueue([]);
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  useEffect(() => {
    const id = setInterval(() => {
      setNowStr(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZone: activeTournament?.time_zone || undefined,
        })
      );
    }, 1000);
    return () => clearInterval(id);
  }, [activeTournament?.time_zone]);

  const enqueueCallBanner = (alert: LiveCallAlertPayload) => {
    const dedupKey = `${alert.matchId}:${alert.callNumber}`;
    if (seenCallKeysRef.current.has(dedupKey)) return;
    seenCallKeysRef.current.add(dedupKey);
    setCallQueue((prev) => [...prev, alert]);
  };

  useEffect(() => {
    if (!latestCallAlert) return;
    enqueueCallBanner(latestCallAlert);
  }, [latestCallAlert]);

  useEffect(() => {
    if (resetSequence === 0) return;
    seenCallKeysRef.current.clear();
    setCallQueue([]);
  }, [resetSequence]);

  useEffect(() => {
    // Seed pre-existing unacknowledged calls once on initial load so clock skew never drops new calls
    if (!initialCallsSeededRef.current) {
      if (playerCalls.length > 0 || matches.length > 0) {
        for (const c of playerCalls) {
          seenCallKeysRef.current.add(`${c.match_id}:${c.call_number}`);
        }
        initialCallsSeededRef.current = true;
      }
      return;
    }

    const matchMap = new Map(matches.map((m) => [m.id, m]));
    const courtMap = new Map(courts.map((c) => [c.id, c]));
    const poolMap = new Map(pools.map((p) => [p.id, p]));

    for (const c of playerCalls) {
      if (c.acknowledged_at) continue;
      const m = matchMap.get(c.match_id);
      if (!m) continue;
      const court = courtMap.get(c.court_id);
      const courtName = court?.name ?? 'Court';
      const courtNumberLabel = formatCourtNumber(courtName, court?.display_order ?? 0);
      const sA = resolveMatchSide(m.participantA, poolMap, matchMap, true);
      const sB = resolveMatchSide(m.participantB, poolMap, matchMap, true);
      const categoryName = m.event?.category?.name ?? '';
      const divisionName = m.event?.division?.name ?? '';
      const stageTag = formatStageTag(m.stage);
      const eventLabel =
        [categoryName, divisionName, stageTag].filter(Boolean).join(' · ') ||
        m.event?.label ||
        'Tournament Match';

      enqueueCallBanner({
        nonce: c.id,
        matchId: m.id,
        matchNumber: m.match_number,
        courtId: c.court_id,
        courtName,
        courtNumberLabel,
        categoryName: categoryName || eventLabel,
        divisionName: [divisionName, stageTag].filter(Boolean).join(' · ') || m.stage,
        eventLabel,
        eventColor: m.event?.calendar_color || '#E4FF1A',
        sideANames: sA.names,
        sideBNames: sB.names,
        callNumber: c.call_number,
        calledAt: c.called_at,
      });
    }
  }, [playerCalls, matches, courts, pools]);

  const activeBannerCall = callQueue[0] ?? null;

  useEffect(() => {
    if (!activeBannerCall) return;
    const timer = window.setTimeout(() => {
      setCallQueue((prev) => prev.slice(1));
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [activeBannerCall]);

  const poolMap = useMemo(() => new Map(pools.map((p) => [p.id, p])), [pools]);
  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const courtBoards = useMemo(() => {
    return courts
      .filter((c) => c.is_active)
      .sort((a, b) => a.display_order - b.display_order)
      .map((court, idx) => {
        const queue = getCourtMatchQueue(court.id, matches);
        return {
          court,
          courtNumberLabel: formatCourtNumber(court.name, idx),
          liveMatch: queue.activeMatch,
          nextMatch: queue.queuedMatches[0] ?? null,
        };
      });
  }, [courts, matches]);

  const maxOnDeckItems =
    viewport.width < 520
      ? 1
      : viewport.width < 820
        ? 2
        : viewport.width < 1180
          ? 3
          : viewport.width < 1520
            ? 4
            : 5;

  const upcomingQueue = useMemo(() => {
    const chronoMs = (m: (typeof matches)[number]) => {
      const iso =
        m.schedule_item?.estimated_start_at ??
        m.schedule_item?.planned_start_at ??
        m.actual_start_at;
      if (!iso) return Number.MAX_SAFE_INTEGER;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
    };
    const nextIdsOnCourts = new Set(
      courtBoards.map((b) => b.nextMatch?.id).filter((id): id is string => Boolean(id))
    );
    const allUpcoming = matches
      .filter((m) => m.status === 'Upcoming' || m.status === 'Delayed')
      .sort((a, b) => {
        const tDiff = chronoMs(a) - chronoMs(b);
        if (tDiff !== 0) return tDiff;
        return a.match_number - b.match_number;
      });
    const beyondCourtNext = allUpcoming.filter((m) => !nextIdsOnCourts.has(m.id));
    return (beyondCourtNext.length > 0 ? beyondCourtNext : allUpcoming).slice(0, maxOnDeckItems);
  }, [matches, courtBoards, maxOnDeckItems]);

  const showFooter = upcomingQueue.length > 0 && viewport.height >= 340;
  const headerH = clampPx(viewport.height * 0.075, 44, 72);
  const footerH = showFooter ? clampPx(viewport.height * 0.072, 40, 62) : 0;
  const mainPadX = clampPx(viewport.width * 0.015, 8, 28);
  const mainPadY = clampPx(viewport.height * 0.015, 8, 20);
  const availableW = Math.max(viewport.width - mainPadX * 2, 240);
  const availableH = Math.max(viewport.height - headerH - footerH - mainPadY * 2, 160);

  const { cols, rows } = useMemo(
    () => computeCourtGrid(courtBoards.length, availableW, availableH),
    [courtBoards.length, availableW, availableH]
  );

  const gridGap = clampPx(Math.min(availableW / cols, availableH / rows) * 0.04, 6, 20);
  const cellW = Math.max((availableW - gridGap * Math.max(cols - 1, 0)) / Math.max(cols, 1), 120);
  const cellH = Math.max((availableH - gridGap * Math.max(rows - 1, 0)) / Math.max(rows, 1), 100);

  const cardScale = {
    headerH: clampPx(cellH * 0.145, 26, 62),
    courtTitleFont: clampPx(Math.min(cellH * 0.082, cellW * 0.09), 13, 36),
    statusFont: clampPx(Math.min(cellH * 0.044, cellW * 0.048), 9, 19),
    umpireFont: clampPx(Math.min(cellH * 0.033, cellW * 0.028), 10, 14),
    showUmpire: cellW >= 250 && cellH >= 170,
    centerColW: clampPx(Math.min(cellW * 0.2, cellH * 0.28), 38, 120),
    crestSize: clampPx(Math.min(cellW * 0.18, cellH * 0.24), 28, 108),
    crestImgSize: clampPx(Math.min(cellW * 0.16, cellH * 0.215), 24, 96),
    vsFont: clampPx(Math.min(cellW * 0.042, cellH * 0.052), 9, 24),
    playerFont: clampPx(Math.min(cellH * 0.07, cellW * 0.068), 11, 44),
    scoreFont: clampPx(Math.min(cellH * 0.22, cellW * 0.19), 22, 132),
    srvFont: clampPx(Math.min(cellH * 0.036, cellW * 0.034), 8, 16),
    catH: clampPx(cellH * 0.095, 18, 44),
    catFont: clampPx(Math.min(cellH * 0.036, cellW * 0.035), 9, 16),
    nextH: clampPx(cellH * 0.11, 22, 52),
    nextFont: clampPx(Math.min(cellH * 0.038, cellW * 0.035), 9, 16),
    radius: clampPx(Math.min(cellW, cellH) * 0.055, 12, 26),
    padX: clampPx(cellW * 0.032, 6, 20),
    openTitleFont: clampPx(Math.min(cellH * 0.1, cellW * 0.1), 15, 48),
    openSubFont: clampPx(Math.min(cellH * 0.038, cellW * 0.04), 9, 16),
    isTightCard: cellH < 185,
  };

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : `/t/${slug}`;

  return (
    <div className="h-dvh w-screen overflow-hidden bg-[#141622] text-[#F4F7FB] flex flex-col">
      {/* Top Broadcast Header */}
      <header
        style={{ height: headerH, paddingLeft: mainPadX, paddingRight: mainPadX }}
        className="shrink-0 z-30 border-b border-[#B1E4E3]/20 bg-[#127475]/90 backdrop-blur-xl shadow-[0_12px_32px_-12px_rgba(0,0,0,0.65)] flex items-center justify-between gap-2 sm:gap-4 flex-nowrap"
      >
        <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => navigate(base || '/')}
            className="inline-flex h-8 sm:h-9 md:h-10 shrink-0 items-center gap-1.5 rounded-full border border-[#B1E4E3]/35 bg-[#0F5F60]/60 px-2.5 sm:px-3.5 text-xs sm:text-sm font-medium text-[#E4FFE6] hover:text-white hover:border-[#E4FF1A]/60 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span className="hidden sm:inline">Portal</span>
          </button>
          <div className="inline-flex items-center gap-2 sm:gap-3 min-w-0 flex-1 font-display font-semibold tracking-[-0.04em] text-white">
            <span
              style={{
                width: clampPx(headerH * 0.72, 28, 52),
                height: clampPx(headerH * 0.72, 28, 52),
              }}
              className="inline-flex items-center justify-center overflow-hidden shrink-0"
            >
              <picture className="contents">
                <source srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp" type="image/webp" />
                <img
                  src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                  alt="Arena Pro"
                  decoding="async"
                  className="h-full w-full object-contain scale-[1.55] mix-blend-screen"
                />
              </picture>
            </span>
            <span
              style={{ fontSize: clampPx(Math.min(headerH * 0.5, viewport.width * 0.04), 16, 36) }}
              className="truncate leading-none"
            >
              {activeTournament?.name ?? 'Tournament'} <span className="font-serif-accent">live</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={handleManualRefresh}
            aria-label="Refresh live board"
            title="Refresh live board"
            className="inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full border border-[#B1E4E3]/35 bg-[#0F5F60]/60 text-[#E4FFE6] hover:text-white hover:border-[#E4FF1A]/60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${manualRefreshing ? 'animate-spin' : ''}`} />
          </button>
          <div className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs md:text-sm font-semibold uppercase tracking-[0.14em] text-[#B1E4E3]">
            <Radio className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${realtimeConnected ? 'text-[#E4FF1A]' : 'text-amber-400'}`} />
            <span className="hidden sm:inline">{realtimeConnected ? 'Live Sync' : 'Backup Sync'}</span>
          </div>
          <div
            style={{ fontSize: clampPx(Math.min(headerH * 0.5, viewport.width * 0.042), 14, 34) }}
            className="stat-num leading-none text-[#E4FF1A] border-l border-[#B1E4E3]/25 pl-2.5 sm:pl-4 whitespace-nowrap"
          >
            {nowStr}
          </div>
        </div>
      </header>

      {/* Full-Screen Broadcast VS Call Banner: Staged Depth, Partitioned Player Panels, High-Visibility Names */}
      {activeBannerCall && (
        <section
          key={activeBannerCall.nonce}
          aria-label={`Court ${activeBannerCall.courtNumberLabel} matchup call`}
          className="animate-vs-banner fixed inset-0 h-dvh w-screen z-50 flex flex-col justify-between bg-[#05070B] text-white overflow-hidden"
        >
          {/* Layered Stadium Spotlights & Horizon Court Floor */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(18,116,117,0.38)_0%,transparent_52%),radial-gradient(ellipse_at_top_right,rgba(228,255,26,0.14)_0%,transparent_48%),radial-gradient(circle_at_center,rgba(18,116,117,0.24)_0%,transparent_66%)]" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#127475]/20 to-transparent" />
          <div className="pointer-events-none absolute inset-x-12 bottom-8 h-px bg-gradient-to-r from-transparent via-[#B1E4E3]/20 to-transparent" />
          <div className="animate-call-slash pointer-events-none absolute inset-y-0 left-0 w-64 bg-gradient-to-r from-transparent via-[#E4FF1A]/20 to-transparent" />

          {/* Corner Icon-Only Dismiss */}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setCallQueue((prev) => prev.slice(1))}
            className="absolute top-4 right-4 sm:top-6 sm:right-6 z-20 inline-flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-[#3B3C55] bg-[#141724]/90 text-[#A9ABC2] hover:bg-[#272838] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Lowered Top Bar: Court Number + Category / Division Partition */}
          <div className="relative z-10 shrink-0 pt-[clamp(24px,8vh,84px)] px-4 sm:px-6 text-center flex flex-col items-center">
            <div className="text-[clamp(10px,1.5vh,14px)] font-semibold uppercase text-[#B1E4E3] tracking-[0.24em]">
              NOW CALLING TO COURT
            </div>
            <div className="animate-vs-court mt-1.5 font-sport text-[clamp(38px,9.5vh,98px)] tracking-[0.06em] leading-none text-white drop-shadow-[0_6px_18px_rgba(0,0,0,0.85)]">
              COURT <span className="text-[#E4FF1A]">{activeBannerCall.courtNumberLabel}</span>
            </div>
            {(activeBannerCall.categoryName || activeBannerCall.divisionName || activeBannerCall.eventLabel) && (
              <div className="mt-2 sm:mt-3 border-y border-[#E4FF1A]/35 bg-[#127475]/25 px-5 sm:px-10 py-1 sm:py-2 text-[clamp(13px,2.4vh,24px)] font-bold tracking-wide text-[#E4FF1A] max-w-full truncate">
                {[activeBannerCall.categoryName, activeBannerCall.divisionName]
                  .filter(Boolean)
                  .join(' · ') || activeBannerCall.eventLabel}
              </div>
            )}
          </div>

          {/* Centered Partitioned Matchup Stage: Elevated Side Panels + Center Net Beam */}
          <div className="relative z-10 flex-1 min-h-0 overflow-hidden flex items-center justify-center px-3 sm:px-8 lg:px-12 py-3 sm:py-6">
            <div className="relative w-full max-w-[1440px] max-h-full grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-stretch gap-3 sm:gap-5 md:gap-7">
              {/* Pair 1 Panel */}
              <div className="animate-vs-pair-left relative overflow-hidden rounded-[20px] sm:rounded-[24px] bg-gradient-to-br from-[#181D2E] via-[#101420] to-[#090B12] border border-[#B1E4E3]/25 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.12)] px-4 py-4 sm:px-8 sm:py-8 flex flex-col items-center justify-center text-center min-h-0">
                <div className="pointer-events-none absolute inset-x-10 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#E4FF1A] to-transparent" />
                <div className="text-[clamp(10px,1.5vh,14px)] font-semibold uppercase text-[#E4FF1A]/85 mb-2 sm:mb-4 tracking-[0.22em]">
                  Side A
                </div>
                <div className="w-full flex flex-col items-center justify-center gap-2 sm:gap-4 min-h-0">
                  {activeBannerCall.sideANames.map((playerName, idx) => (
                    <React.Fragment key={`${playerName}-${idx}`}>
                      {idx > 0 && (
                        <div className="h-px w-20 sm:w-28 bg-gradient-to-r from-transparent via-[#B1E4E3]/35 to-transparent" />
                      )}
                      <span className="font-display font-bold text-[clamp(22px,min(6vw,7vh),74px)] text-white tracking-[-0.02em] leading-[1.06] break-words w-full drop-shadow-[0_4px_14px_rgba(0,0,0,0.95)]">
                        {playerName}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {/* Center Partition Beam + Arena Pro VS Crest */}
              <div className="animate-vs-logo relative mx-auto flex flex-col items-center justify-center shrink-0 px-2 sm:px-3">
                <div className="animate-vs-beam hidden md:block pointer-events-none absolute -inset-y-12 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#E4FF1A]/60 to-transparent" />
                <div className="animate-vs-ring pointer-events-none absolute h-[clamp(84px,16vh,192px)] w-[clamp(84px,16vh,192px)] rounded-full border-2 border-[#E4FF1A]/65" />
                <div className="animate-vs-ring-delayed pointer-events-none absolute h-[clamp(84px,16vh,192px)] w-[clamp(84px,16vh,192px)] rounded-full border border-[#B1E4E3]/45" />
                <div className="relative flex h-[clamp(72px,14vh,160px)] w-[clamp(72px,14vh,160px)] items-center justify-center rounded-full bg-gradient-to-b from-[#162730] to-[#0A0F16] border-2 border-[#E4FF1A]/60 shadow-[0_18px_40px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)]">
                  <picture className="contents">
                    <source srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp" type="image/webp" />
                    <img
                      src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                      alt="Arena Pro"
                      decoding="async"
                      className="h-[88%] w-[88%] object-contain scale-[1.4] mix-blend-screen"
                    />
                  </picture>
                </div>
                <span className="font-sport -mt-3 sm:-mt-4 relative z-10 rounded-[10px] bg-[#E4FF1A] px-4 sm:px-6 py-1 sm:py-1.5 text-[clamp(18px,3.2vh,36px)] leading-none text-[#06070B] tracking-[0.12em] shadow-[0_6px_24px_rgba(228,255,26,0.45)]">
                  VS
                </span>
              </div>

              {/* Pair 2 Panel */}
              <div className="animate-vs-pair-right relative overflow-hidden rounded-[20px] sm:rounded-[24px] bg-gradient-to-bl from-[#181D2E] via-[#101420] to-[#090B12] border border-[#B1E4E3]/25 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.12)] px-4 py-4 sm:px-8 sm:py-8 flex flex-col items-center justify-center text-center min-h-0">
                <div className="pointer-events-none absolute inset-x-10 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#B1E4E3] to-transparent" />
                <div className="text-[clamp(10px,1.5vh,14px)] font-semibold uppercase text-[#B1E4E3] mb-2 sm:mb-4 tracking-[0.22em]">
                  Side B
                </div>
                <div className="w-full flex flex-col items-center justify-center gap-2 sm:gap-4 min-h-0">
                  {activeBannerCall.sideBNames.map((playerName, idx) => (
                    <React.Fragment key={`${playerName}-${idx}`}>
                      {idx > 0 && (
                        <div className="h-px w-20 sm:w-28 bg-gradient-to-r from-transparent via-[#B1E4E3]/35 to-transparent" />
                      )}
                      <span className="font-display font-bold text-[clamp(22px,min(6vw,7vh),74px)] text-white tracking-[-0.02em] leading-[1.06] break-words w-full drop-shadow-[0_4px_14px_rgba(0,0,0,0.95)]">
                        {playerName}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 9s Broadcast Progress Bar */}
          <div className="relative z-10 shrink-0 h-2 w-full bg-[#1B1C28]">
            <div className="animate-call-progress h-full w-full bg-[#E4FF1A]" />
          </div>
        </section>
      )}

      {/* Sporty Full-Screen Adaptive Live Board Court Grid */}
      <main
        style={{
          paddingLeft: mainPadX,
          paddingRight: mainPadX,
          paddingTop: mainPadY,
          paddingBottom: mainPadY,
        }}
        className="flex-1 min-h-0 w-full overflow-hidden flex flex-col"
      >
        {courtBoards.length === 0 ? (
          <div className="flex-1 min-h-0 flex items-center justify-center">
            <div className="rounded-[28px] bg-[#1B1E2B] p-8 sm:p-12 text-center border border-[#2D3147]">
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em]">
                No active courts configured
              </h2>
              <p className="mt-2 text-sm sm:text-base text-[#A9ABC2]">
                Add courts in the Admin Console to broadcast live scores.
              </p>
            </div>
          </div>
        ) : (
          <div
            style={{
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
              gap: gridGap,
            }}
            className="grid flex-1 min-h-0 w-full h-full"
          >
            {courtBoards.map(({ court, courtNumberLabel, liveMatch, nextMatch }) => {
              const sortedGames = liveMatch
                ? [...liveMatch.games].sort((a, b) => a.game_number - b.game_number)
                : [];
              const currentGame = sortedGames[sortedGames.length - 1] ?? null;
              const isCourtCalled = liveMatch?.status === 'Called';
              const isCourtLive = liveMatch?.status === 'In Progress';
              const isCourtPaused = Boolean(
                isCourtLive && liveMatch && pausedMatchTimers[liveMatch.id]
              );
              const sideA = liveMatch
                ? resolveMatchSide(liveMatch.participantA, poolMap, matchMap)
                : null;
              const sideB = liveMatch
                ? resolveMatchSide(liveMatch.participantB, poolMap, matchMap)
                : null;
              const statusLabel = isCourtPaused
                ? 'PAUSED'
                : isCourtLive
                  ? 'LIVE'
                  : isCourtCalled
                    ? 'CALLED'
                    : liveMatch?.status === 'Disputed'
                      ? 'DISPUTED'
                      : liveMatch
                        ? 'SIGNING'
                        : 'OPEN';

              const nextSideA = nextMatch
                ? resolveMatchSide(nextMatch.participantA, poolMap, matchMap)
                : null;
              const nextSideB = nextMatch
                ? resolveMatchSide(nextMatch.participantB, poolMap, matchMap)
                : null;
              const stageTag = liveMatch ? formatStageTag(liveMatch.stage) : null;
              const categoryDivisionLabel = liveMatch
                ? `#${liveMatch.match_number} · ` +
                  ([liveMatch.event?.category?.name, liveMatch.event?.division?.name, stageTag]
                    .filter(Boolean)
                    .join(' · ') ||
                    liveMatch.event?.label ||
                    liveMatch.stage)
                : '';
              const nextStageTag = nextMatch ? formatStageTag(nextMatch.stage) : null;

              return (
                <div
                  key={court.id}
                  style={{ borderRadius: cardScale.radius }}
                  className={`h-full w-full min-h-0 min-w-0 bg-[#090B12] overflow-hidden flex flex-col justify-between shadow-[0_22px_50px_-16px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.08)] transition-all ${
                    isCourtPaused || liveMatch?.status === 'Disputed'
                      ? 'border-2 border-amber-400'
                      : isCourtCalled
                        ? 'border-2 border-[#E4FF1A] animate-court-pulse'
                        : isCourtLive
                          ? 'border border-[#127475]'
                          : 'border border-[#2A2D42]'
                  }`}
                >
                  {/* Partition 1: Recessed Court Header */}
                  <div
                    style={{
                      height: cardScale.headerH,
                      paddingLeft: cardScale.padX,
                      paddingRight: cardScale.padX,
                    }}
                    className="shrink-0 bg-gradient-to-b from-[#1D2030] to-[#131624] border-b border-[#2A2D42] flex items-center justify-between gap-2 min-w-0"
                  >
                    <span
                      style={{ fontSize: cardScale.courtTitleFont }}
                      className="font-sport leading-none tracking-[0.04em] text-white whitespace-nowrap shrink-0"
                    >
                      COURT{' '}
                      <span
                        className={
                          isCourtPaused
                            ? 'text-amber-300'
                            : isCourtLive || isCourtCalled
                              ? 'text-[#E4FF1A]'
                              : 'text-[#B1E4E3]'
                        }
                      >
                        {courtNumberLabel}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                      {cardScale.showUmpire && liveMatch?.active_umpire && (
                        <span
                          style={{ fontSize: cardScale.umpireFont }}
                          className="font-semibold text-[#B1E4E3] truncate min-w-0"
                        >
                          Ump: {liveMatch.active_umpire.display_name}
                        </span>
                      )}
                      <span
                        style={{ fontSize: cardScale.statusFont }}
                        className={`inline-flex items-center gap-1 font-sport leading-none tracking-[0.12em] shrink-0 ${
                          isCourtPaused
                            ? 'text-amber-300'
                            : isCourtLive || isCourtCalled
                              ? 'text-[#E4FF1A]'
                              : liveMatch
                                ? 'text-[#B1E4E3]'
                                : 'text-[#8B8FA8]'
                        }`}
                      >
                        {isCourtLive && !isCourtPaused && (
                          <Radio
                            style={{ width: cardScale.statusFont, height: cardScale.statusFont }}
                            className="text-[#E4FF1A] shrink-0"
                          />
                        )}
                        {statusLabel}
                      </span>
                    </div>
                  </div>

                  {/* Partition 2: Split Matchup Stage + Bottom-Middle Category & Division */}
                  <div className="relative flex-1 min-h-0 flex flex-col justify-between bg-[radial-gradient(circle_at_center,rgba(18,116,117,0.20)_0%,transparent_72%)] overflow-hidden">
                    {liveMatch && sideA && sideB ? (
                      <>
                        <div
                          key={`${liveMatch.id}:${isCourtCalled ? 'called' : 'steady'}`}
                          style={{
                            gridTemplateColumns: `minmax(0,1fr) ${cardScale.centerColW}px minmax(0,1fr)`,
                          }}
                          className="relative flex-1 min-h-0 grid items-stretch overflow-hidden"
                        >
                          {/* Center Vertical Net Partition Line */}
                          <div className="pointer-events-none absolute inset-y-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#3B3C55] to-transparent" />

                          {/* Left Partition: Pair 1 */}
                          <div
                            className={`min-w-0 min-h-0 flex flex-col justify-between text-center bg-gradient-to-b from-[#131828]/80 to-[#0B0E17]/60 overflow-hidden ${
                              isCourtCalled ? 'animate-vs-pair-left' : ''
                            }`}
                          >
                            <div
                              style={{ paddingLeft: cardScale.padX * 0.6, paddingRight: cardScale.padX * 0.6 }}
                              className="flex-[0.9] min-h-0 py-1 flex flex-col items-center justify-center gap-0.5 overflow-hidden"
                            >
                              {sideA.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  style={{ fontSize: cardScale.playerFont }}
                                  className={`font-display font-bold leading-[1.12] tracking-[-0.02em] truncate w-full text-center drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                                    sideA.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideA.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex-[1.1] min-h-0 border-t border-[#24283D] bg-[#06080E]/90 shadow-[inset_0_4px_12px_rgba(0,0,0,0.85)] px-1 py-1 flex flex-col items-center justify-center overflow-hidden">
                              <span
                                style={{ fontSize: cardScale.scoreFont }}
                                className="stat-num leading-none font-semibold text-[#E4FF1A]"
                              >
                                {currentGame?.score_a ?? 0}
                              </span>
                              {currentGame?.serving_side === 'A' && isCourtLive && (
                                <span
                                  style={{ fontSize: cardScale.srvFont }}
                                  className="mt-0.5 leading-none font-sport tracking-[0.14em] text-[#B1E4E3]"
                                >
                                  SRV {currentGame.server_number}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Center Column: Arena Pro Crest + VS */}
                          <div
                            className={`relative z-10 min-w-0 min-h-0 flex flex-col items-center justify-center shrink-0 ${
                              isCourtCalled ? 'animate-vs-logo' : ''
                            }`}
                          >
                            <div
                              style={{ width: cardScale.crestSize, height: cardScale.crestSize }}
                              className="rounded-full bg-[#131A26] border border-[#3B3C55] shadow-[0_8px_20px_rgba(0,0,0,0.75)] flex items-center justify-center shrink-0"
                            >
                              <picture className="contents">
                                <source
                                  srcSet="/assets/aistudio/AP_PICKLEBALL_82523bbe.webp"
                                  type="image/webp"
                                />
                                <img
                                  src="/assets/aistudio/AP_PICKLEBALL_82523bbe.png"
                                  alt="Arena Pro"
                                  decoding="async"
                                  style={{ width: cardScale.crestImgSize, height: cardScale.crestImgSize }}
                                  className="object-contain scale-[1.35] mix-blend-screen"
                                />
                              </picture>
                            </div>
                            <span
                              style={{
                                fontSize: cardScale.vsFont,
                                marginTop: -clampPx(cardScale.vsFont * 0.55, 6, 14),
                                paddingLeft: clampPx(cardScale.vsFont * 0.55, 6, 14),
                                paddingRight: clampPx(cardScale.vsFont * 0.55, 6, 14),
                                paddingTop: clampPx(cardScale.vsFont * 0.18, 2, 5),
                                paddingBottom: clampPx(cardScale.vsFont * 0.18, 2, 5),
                              }}
                              className="font-sport rounded-[7px] bg-[#E4FF1A] leading-none text-[#06070B] tracking-[0.1em] shadow-[0_4px_12px_rgba(0,0,0,0.6)]"
                            >
                              VS
                            </span>
                          </div>

                          {/* Right Partition: Pair 2 */}
                          <div
                            className={`min-w-0 min-h-0 flex flex-col justify-between text-center bg-gradient-to-b from-[#111524]/80 to-[#0B0E17]/60 overflow-hidden ${
                              isCourtCalled ? 'animate-vs-pair-right' : ''
                            }`}
                          >
                            <div
                              style={{ paddingLeft: cardScale.padX * 0.6, paddingRight: cardScale.padX * 0.6 }}
                              className="flex-[0.9] min-h-0 py-1 flex flex-col items-center justify-center gap-0.5 overflow-hidden"
                            >
                              {sideB.names.slice(0, 2).map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  style={{ fontSize: cardScale.playerFont }}
                                  className={`font-display font-bold leading-[1.12] tracking-[-0.02em] truncate w-full text-center drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                                    sideB.isPlaceholder ? 'text-[#A9ABC2]' : 'text-white'
                                  }`}
                                >
                                  {formatInitialLastName(name, sideB.isPlaceholder)}
                                </span>
                              ))}
                            </div>
                            <div className="flex-[1.1] min-h-0 border-t border-[#24283D] bg-[#06080E]/90 shadow-[inset_0_4px_12px_rgba(0,0,0,0.85)] px-1 py-1 flex flex-col items-center justify-center overflow-hidden">
                              <span
                                style={{ fontSize: cardScale.scoreFont }}
                                className="stat-num leading-none font-semibold text-white"
                              >
                                {currentGame?.score_b ?? 0}
                              </span>
                              {currentGame?.serving_side === 'B' && isCourtLive && (
                                <span
                                  style={{ fontSize: cardScale.srvFont }}
                                  className="mt-0.5 leading-none font-sport tracking-[0.14em] text-[#B1E4E3]"
                                >
                                  SRV {currentGame.server_number}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Partition 3: Bottom-Middle Category & Division Bar */}
                        <div
                          style={{
                            height: cardScale.catH,
                            paddingLeft: cardScale.padX,
                            paddingRight: cardScale.padX,
                          }}
                          className="shrink-0 border-t border-[#232638] bg-[#0D1019] flex items-center justify-center gap-2 text-center overflow-hidden"
                        >
                          <span
                            style={{ fontSize: cardScale.catFont }}
                            className="font-semibold leading-none text-[#B1E4E3] truncate"
                          >
                            {categoryDivisionLabel}
                          </span>
                          {sortedGames.length > 1 && !cardScale.isTightCard && (
                            <span
                              style={{ fontSize: Math.max(9, cardScale.catFont - 2) }}
                              className="font-mono-num leading-none text-[#E4FF1A] border-l border-[#2A2D42] pl-2 shrink-0"
                            >
                              {sortedGames
                                .map((g) => `G${g.game_number} ${g.score_a}-${g.score_b}`)
                                .join(' · ')}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center p-2 text-center overflow-hidden">
                        <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#23263A] to-transparent" />
                        <div className="pointer-events-none absolute inset-x-4 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#23263A] to-transparent" />
                        <div className="relative z-10 bg-[#090B12] px-3 py-1.5">
                          <div
                            style={{ fontSize: cardScale.openTitleFont }}
                            className="font-sport leading-none tracking-[0.06em] text-[#8B8FA8]"
                          >
                            OPEN COURT
                          </div>
                          {!cardScale.isTightCard && (
                            <div
                              style={{ fontSize: cardScale.openSubFont }}
                              className="mt-1 font-medium text-[#6B708A]"
                            >
                              Awaiting Match Control call
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Partition 4: Fluid Footer NEXT Strip */}
                  <div
                    style={{
                      height: cardScale.nextH,
                      paddingLeft: cardScale.padX,
                      paddingRight: cardScale.padX,
                      fontSize: cardScale.nextFont,
                    }}
                    className="shrink-0 bg-[#141724] border-t border-[#2A2D42] flex items-center justify-center text-center overflow-hidden"
                  >
                    {nextMatch && nextSideA && nextSideB ? (
                      <div className="min-w-0 w-full flex items-center justify-center truncate">
                        <span className="font-sport tracking-[0.08em] text-[#E4FF1A] border-r border-[#2E3248] pr-2 mr-2 shrink-0 leading-none">
                          NEXT #{nextMatch.match_number}
                          {nextStageTag ? ` · ${nextStageTag.toUpperCase()}` : ''}
                        </span>
                        <span className="font-semibold text-white truncate leading-none">
                          {nextSideA.names
                            .map((n) => formatInitialLastName(n, nextSideA.isPlaceholder))
                            .join(' / ')}
                        </span>
                        <span className="font-sport text-[#E4FF1A] mx-1.5 shrink-0 leading-none">
                          VS
                        </span>
                        <span className="font-semibold text-[#B1E4E3] truncate leading-none">
                          {nextSideB.names
                            .map((n) => formatInitialLastName(n, nextSideB.isPlaceholder))
                            .join(' / ')}
                        </span>
                      </div>
                    ) : (
                      <span className="font-medium text-[#6B708A] truncate leading-none">
                        No next match queued
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {showFooter && (
        <footer
          style={{
            height: footerH,
            paddingLeft: mainPadX,
            paddingRight: mainPadX,
          }}
          className="shrink-0 border-t border-[#2A2D42] bg-[#10131D] flex items-center gap-2.5 sm:gap-4 overflow-hidden"
        >
          <span className="font-sport text-xs sm:text-sm md:text-base tracking-[0.1em] text-[#B1E4E3] shrink-0 whitespace-nowrap leading-none">
            ON DECK
          </span>
          <div className="flex-1 min-w-0 flex items-center gap-2 sm:gap-3 overflow-hidden">
            {upcomingQueue.map((m) => {
              const sA = resolveMatchSide(m.participantA, poolMap, matchMap);
              const sB = resolveMatchSide(m.participantB, poolMap, matchMap);
              return (
                <div
                  key={m.id}
                  className="flex-1 min-w-0 flex items-center justify-between rounded-[10px] sm:rounded-[12px] bg-[#161926] px-2.5 sm:px-3.5 py-1.5 sm:py-2 border border-[#2A2D42] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] gap-2 overflow-hidden"
                >
                  <div className="min-w-0 flex-1 flex items-center justify-center gap-1.5 truncate text-center text-xs sm:text-[13px] md:text-sm leading-none">
                    <span className="font-semibold text-white truncate">
                      {sA.names.map((n) => formatInitialLastName(n, sA.isPlaceholder)).join(' / ')}
                    </span>
                    <span className="font-sport text-[11px] sm:text-xs text-[#E4FF1A] shrink-0">VS</span>
                    <span className="font-semibold text-[#B1E4E3] truncate">
                      {sB.names.map((n) => formatInitialLastName(n, sB.isPlaceholder)).join(' / ')}
                    </span>
                  </div>
                  <span className="font-sport text-xs sm:text-sm tracking-[0.05em] text-[#E4FF1A] border-l border-[#2A2D42] pl-2 shrink-0 leading-none whitespace-nowrap">
                    #{m.match_number} · {m.court?.name ?? 'QUEUE'}
                    {formatStageTag(m.stage) ? ` · ${formatStageTag(m.stage)}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </footer>
      )}
    </div>
  );
};

