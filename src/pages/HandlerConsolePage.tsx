import React, { useEffect, useState } from 'react';
import { Calendar, ClipboardCheck, Lock, Tv, Users } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { DatabaseSetupNotice } from '../components/DatabaseSetupNotice';
import { CourtScheduleTab } from '../components/admin/CourtScheduleTab';
import { MatchControlTab } from '../components/admin/MatchControlTab';
import { useAuth } from '../contexts/AuthContext';
import { useTournament } from '../contexts/TournamentContext';
import { sha256Hex } from '../lib/clipboard';
import { navigate, tournamentBasePath } from '../lib/routing';

interface HandlerConsolePageProps {
  slug: string;
  token?: string;
  initialTab?: string;
}

export const HandlerConsolePage: React.FC<HandlerConsolePageProps> = ({
  slug,
  token,
  initialTab,
}) => {
  const { loading: authLoading, isSuperAdmin, hasTournamentAccess } = useAuth();
  const {
    activeTournament,
    loadingTournamentData,
    dbError,
    courts,
    matches,
    checkIns,
    scheduleVersions,
    loadTournamentBySlug,
    refreshActiveTournament,
  } = useTournament();

  const [tab, setTab] = useState<'control' | 'schedule'>(
    initialTab === 'schedule' ? 'schedule' : 'control'
  );
  const [tokenAuthorized, setTokenAuthorized] = useState(false);
  const [checkingToken, setCheckingToken] = useState(true);

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  useEffect(() => {
    let active = true;
    const storageKey = `rallypoint_handler_token_${slug}`;

    const verify = async () => {
      setCheckingToken(true);
      const rawToken = token?.trim() || (() => {
        try {
          return sessionStorage.getItem(storageKey) || '';
        } catch {
          return '';
        }
      })();

      if (!rawToken || scheduleVersions.length === 0) {
        if (active) {
          setTokenAuthorized(false);
          setCheckingToken(false);
        }
        return;
      }

      const candidateHash = await sha256Hex(rawToken);
      const matched = scheduleVersions.some((sv) => {
        const gs = sv.generation_settings as Record<string, unknown> | undefined;
        return typeof gs?.handler_token_hash === 'string' && gs.handler_token_hash === candidateHash;
      });

      if (matched && token?.trim()) {
        try {
          sessionStorage.setItem(storageKey, token.trim());
        } catch {
          // ignore storage errors
        }
      }

      if (active) {
        setTokenAuthorized(matched);
        setCheckingToken(false);
      }
    };

    void verify();
    return () => {
      active = false;
    };
  }, [slug, token, scheduleVersions]);

  const hasRoleAccess = activeTournament
    ? isSuperAdmin ||
      hasTournamentAccess(activeTournament.id, ['Tournament Handler', 'Match Control', 'Head Umpire'])
    : false;
  const hasAccess = hasRoleAccess || tokenAuthorized;

  if (authLoading || (loadingTournamentData && !activeTournament) || checkingToken) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar activeSection="handler" />
        <div className="mx-auto max-w-[1180px] px-4 py-14">
          <div className="h-44 rounded-[28px] bg-[#E4FFE6]/60 border border-[#CBE9D3] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!activeTournament) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar activeSection="handler" />
        {dbError && <DatabaseSetupNotice error={dbError} onRetry={refreshActiveTournament} />}
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
          <Lock className="h-12 w-12 text-[#127475] mx-auto" />
          <h1 className="font-display text-3xl font-semibold tracking-[-0.04em]">
            Tournament unavailable
          </h1>
          <p className="text-sm text-[#565A70] leading-relaxed">
            This tournament could not be loaded or is still in Draft status. Ask the Super Admin to
            set the tournament status to Published or Ongoing.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="h-11 rounded-full bg-[#272838] px-6 text-sm font-semibold text-white cursor-pointer"
          >
            Back to Directory
          </button>
        </main>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar tournament={activeTournament} activeSection="handler" />
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-5">
          <Lock className="h-12 w-12 text-[#127475] mx-auto" />
          <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">
            Tournament Handler <span className="font-serif-accent">access</span> required
          </h1>
          <p className="text-sm text-[#565A70] leading-relaxed">
            Use the Tournament Handler link provided by the tournament organizer, or sign in with an
            assigned Tournament Handler account.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() =>
                navigate(
                  `/login?redirect=${encodeURIComponent(
                    `${tournamentBasePath(activeTournament.slug)}/handler`
                  )}`
                )
              }
              className="h-11 rounded-full bg-[#E4FF1A] px-7 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              Handler Sign In
            </button>
            <button
              type="button"
              onClick={() => navigate(`/t/${activeTournament.slug}`)}
              className="h-11 rounded-full border border-[#CBE9D3] px-6 text-sm font-medium text-[#272838] cursor-pointer"
            >
              Public Portal
            </button>
          </div>
        </main>
      </div>
    );
  }

  const base = tournamentBasePath(activeTournament.slug);
  const ongoingMatches = matches.filter((m) => m.status === 'In Progress').length;
  const completedMatches = matches.filter((m) => m.status === 'Completed').length;
  const queuedMatchesCount = matches.filter(
    (m) => m.status === 'Upcoming' || m.status === 'Called'
  ).length;
  const disputeCount = matches.filter((m) => m.status === 'Disputed').length;
  const activeCourtsCount = courts.filter((c) => c.is_active).length;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar tournament={activeTournament} activeSection="handler" />

      {dbError && <DatabaseSetupNotice error={dbError} onRetry={refreshActiveTournament} />}

      <div className="no-print mx-auto max-w-[1180px] px-4 pt-3.5">
        <div className="rounded-[18px] bg-[#272838] text-white px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="label-caps text-[#B1E4E3]">Tournament Handler Console</div>
            <div className="font-display text-lg font-semibold tracking-[-0.02em]">
              {activeTournament.name}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => navigate(`${base}/board`)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
            >
              <Tv className="h-3.5 w-3.5 text-[#E4FF1A]" />
              TV Board
            </button>
            <button
              type="button"
              onClick={() => navigate(`${base}/checkin`)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-[#B1E4E3]" />
              Check-In
            </button>
          </div>
        </div>
      </div>

      <div className="no-print mx-auto max-w-[1180px] px-4 pt-3 grid grid-cols-2 md:grid-cols-5 gap-2.5">
        <div className="rounded-[18px] bg-[#E4FFE6] px-4 py-3 border border-[#CBE9D3]">
          <div className="label-caps text-[#127475]">Check-Ins</div>
          <div className="stat-num text-2xl mt-1">{checkIns.length}</div>
        </div>
        <div className="rounded-[18px] bg-[#272838] px-4 py-3 text-white">
          <div className="label-caps text-[#B1E4E3]">Ongoing / Courts</div>
          <div className="stat-num text-2xl mt-1 text-[#E4FF1A]">
            {ongoingMatches}/{activeCourtsCount}
          </div>
        </div>
        <div className="rounded-[18px] bg-white px-4 py-3 border border-[#CBE9D3]">
          <div className="label-caps text-[#565A70]">Progress</div>
          <div className="stat-num text-2xl mt-1">
            {completedMatches}/{matches.length}
          </div>
        </div>
        <div className="rounded-[18px] bg-white px-4 py-3 border border-[#CBE9D3]">
          <div className="label-caps text-[#565A70]">Queued</div>
          <div className="stat-num text-2xl mt-1">{queuedMatchesCount}</div>
        </div>
        <div className="rounded-[18px] bg-[#E4FFE6] px-4 py-3 border border-[#CBE9D3]">
          <div className="label-caps text-[#565A70]">Disputes</div>
          <div className="stat-num text-2xl mt-1 text-red-600">{disputeCount}</div>
        </div>
      </div>

      <div className="no-print mx-auto max-w-[1180px] px-4 pt-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-[12px] bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
          {[
            { id: 'control', label: 'Match Control', icon: ClipboardCheck },
            { id: 'schedule', label: 'Court Schedule', icon: Calendar },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-[9px] px-3.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#272838] hover:bg-white/70'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <main className="mx-auto max-w-[1180px] px-4 py-4 pb-12 print-reset">
        {tab === 'control' && <MatchControlTab />}
        {tab === 'schedule' && <CourtScheduleTab />}
      </main>
    </div>
  );
};
