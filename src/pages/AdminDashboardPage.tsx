import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ClipboardCheck,
  Copy,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Shuffle,
  Tv,
  User,
  Users,
  X,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { DatabaseSetupNotice } from '../components/DatabaseSetupNotice';
import { CourtScheduleTab } from '../components/admin/CourtScheduleTab';
import { DrawsAndScheduleTab } from '../components/admin/DrawsAndScheduleTab';
import { MatchControlTab } from '../components/admin/MatchControlTab';
import { PlayersImportTab } from '../components/admin/PlayersImportTab';
import { TournamentSetupTab } from '../components/admin/TournamentSetupTab';
import { useAuth } from '../contexts/AuthContext';
import { useTournament } from '../contexts/TournamentContext';
import { copyTextToClipboard, getRecommendedShareOrigin, sha256Hex } from '../lib/clipboard';
import { hasMatchProgress, resetTournamentMatchProgress } from '../lib/resetMatchProgress';
import { navigate, tournamentBasePath } from '../lib/routing';
import { supabase } from '../lib/supabase';
import { buildUmpirePersonalUrl } from '../lib/umpireLinks';
import schemaSql from '../../supabase/schema.sql?raw';

interface AdminDashboardPageProps {
  slug?: string;
  initialTab?: string;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({ slug, initialTab }) => {
  const {
    user,
    profile,
    loading: authLoading,
    permissionError,
    isSuperAdmin,
    signIn,
    signUp,
    signOut,
  } = useAuth();
  const {
    tournaments,
    activeTournament,
    dbError,
    courts,
    matches,
    checkIns,
    umpires,
    scheduleVersions,
    activeScheduleVersion,
    activityLogs,
    loadTournaments,
    loadTournamentBySlug,
    refreshActiveTournament,
    notifyTournamentReset,
    logActivity,
  } = useTournament();

  const [tab, setTab] = useState<'setup' | 'players' | 'draws' | 'schedule' | 'control'>(
    initialTab === 'players'
      ? 'players'
      : initialTab === 'draws'
        ? 'draws'
        : initialTab === 'schedule'
          ? 'schedule'
          : initialTab === 'control'
            ? 'control'
            : 'setup'
  );

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [loginUserId, setLoginUserId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginFullName, setLoginFullName] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [copiedUserId, setCopiedUserId] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showLinksModal, setShowLinksModal] = useState(false);
  const [usePublicShareOrigin, setUsePublicShareOrigin] = useState(false);
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);
  const [handlerRawToken, setHandlerRawToken] = useState<string | null>(null);
  const [handlerTokenBusy, setHandlerTokenBusy] = useState(false);
  const [handlerTokenErr, setHandlerTokenErr] = useState<string | null>(null);

  const [newTName, setNewTName] = useState('');
  const [newTSlug, setNewTSlug] = useState('');
  const [newTVenue, setNewTVenue] = useState('');
  const [isOneDay, setIsOneDay] = useState(true);
  const [newTStart, setNewTStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [newTEnd, setNewTEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [confirmResetProgress, setConfirmResetProgress] = useState(false);
  const [resettingProgress, setResettingProgress] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const accessibleTournaments = isSuperAdmin ? tournaments : [];

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (slug) {
      loadTournamentBySlug(slug);
    } else if (!activeTournament && accessibleTournaments[0]) {
      loadTournamentBySlug(accessibleTournaments[0].slug);
    }
  }, [isSuperAdmin, slug, activeTournament, accessibleTournaments, loadTournamentBySlug]);

  useEffect(() => {
    setConfirmResetProgress(false);
    setResetError(null);
    if (!activeTournament) {
      setHandlerRawToken(null);
      return;
    }
    try {
      const saved = localStorage.getItem(`rallypoint_organizer_handler_token_${activeTournament.id}`);
      setHandlerRawToken(saved || null);
    } catch {
      setHandlerRawToken(null);
    }
  }, [activeTournament]);

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    const cleanSlug = (newTSlug || newTName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    if (!cleanSlug || ['www', 'admin', 'organizer', 'app', 'api'].includes(cleanSlug)) {
      setCreateErr('Choose a valid non-reserved subdomain/slug.');
      return;
    }

    const effectiveEnd = isOneDay ? newTStart : newTEnd;
    if (!isOneDay && effectiveEnd < newTStart) {
      setCreateErr('End date cannot be earlier than start date.');
      return;
    }

    const { data: created, error } = await supabase
      .from('tournaments')
      .insert({
        name: newTName.trim(),
        slug: cleanSlug,
        subdomain: cleanSlug,
        venue_name: newTVenue.trim() || null,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila',
        start_date: newTStart,
        end_date: effectiveEnd,
        status: 'Published',
        created_by: profile?.id ?? null,
      })
      .select('*')
      .single();

    if (error || !created) {
      setCreateErr(error?.message || 'Unable to create tournament.');
      return;
    }

    await Promise.all([
      supabase.from('tournament_settings').insert({
        tournament_id: created.id,
        day_start_time: '08:00',
        day_end_time: '19:00',
        max_wait_minutes: 30,
        court_transfer_minutes: 5,
        min_rest_minutes: 10,
        awarding_mode: 'Per Event',
        awarding_minutes: 15,
        allow_multiple_events: true,
        require_score_signature: false,
      }),
      supabase.from('courts').insert([
        { tournament_id: created.id, name: 'Court 1', display_order: 1, is_active: true },
        { tournament_id: created.id, name: 'Court 2', display_order: 2, is_active: true },
      ]),
      supabase.from('match_formats').insert({
        tournament_id: created.id,
        name: 'Side-out to 11 (Win by 2)',
        scoring_type: 'Side-out',
        target_score: 11,
        win_by: 2,
        best_of: 1,
      }),
    ]);

    if (profile?.id && !isSuperAdmin) {
      await supabase.from('user_roles').insert({
        user_id: profile.id,
        role: 'Tournament Handler',
        tournament_id: created.id,
        assigned_by: profile.id,
      });
    }

    await logActivity({
      tournamentId: created.id,
      actorUserId: profile?.id,
      action: 'CREATE_TOURNAMENT',
      entityType: 'tournaments',
      entityId: created.id,
      newData: { name: created.name, subdomain: created.subdomain },
    });

    setShowCreateModal(false);
    setNewTName('');
    setNewTSlug('');
    await loadTournaments();
    await loadTournamentBySlug(created.slug);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <div className="mx-auto max-w-[1180px] px-4 py-14">
          <div className="h-40 rounded-[28px] bg-[#E4FFE6]/60 border border-[#CBE9D3] animate-pulse" />
        </div>
      </div>
    );
  }

  const handleOrganizerAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    setLoginNotice(null);
    const trimmedId = loginUserId.trim();
    if (!trimmedId) {
      setLoginErr('Enter your Login User ID (email).');
      return;
    }
    setLoginBusy(true);
    try {
      if (authMode === 'signin') {
        const res = await signIn(trimmedId, loginPassword);
        if (res.error) setLoginErr(res.error);
      } else {
        if (!loginFullName.trim()) {
          setLoginErr('Full name is required.');
          setLoginBusy(false);
          return;
        }
        const res = await signUp(trimmedId, loginPassword, loginFullName.trim());
        if (res.error) setLoginErr(res.error);
        else if (res.message) setLoginNotice(res.message);
      }
    } finally {
      setLoginBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <main className="mx-auto max-w-md px-4 py-14">
          <div className="rounded-[28px] bg-[#E4FFE6]/55 p-7 border border-[#CBE9D3] space-y-5">
            <div className="flex items-center gap-1 rounded-full bg-white p-1 border border-[#CBE9D3]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setLoginErr(null);
                  setLoginNotice(null);
                }}
                className={`flex-1 h-9 rounded-full text-xs font-semibold cursor-pointer ${
                  authMode === 'signin' ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#565A70]'
                }`}
              >
                Super Admin Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setLoginErr(null);
                  setLoginNotice(null);
                }}
                className={`flex-1 h-9 rounded-full text-xs font-semibold cursor-pointer ${
                  authMode === 'signup' ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#565A70]'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 label-caps text-[#127475]">
                <ShieldCheck className="h-4 w-4" />
                <span>Restricted Organizer Console</span>
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold leading-none tracking-[-0.04em]">
                {authMode === 'signin' ? (
                  <>
                    Login <span className="font-serif-accent">User ID</span> required
                  </>
                ) : (
                  <>
                    Register <span className="font-serif-accent">Super Admin</span>
                  </>
                )}
              </h1>
              <p className="text-xs sm:text-sm text-[#565A70] leading-relaxed">
                Sign in with your Super Admin User ID (email) and password to open the Organizer
                Console.
              </p>
            </div>

            <form onSubmit={handleOrganizerAuthSubmit} className="space-y-3.5">
              {authMode === 'signup' && (
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Full Name</label>
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                    <input
                      type="text"
                      required
                      value={loginFullName}
                      onChange={(e) => setLoginFullName(e.target.value)}
                      placeholder="Alex Mendoza"
                      className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">
                  Login User ID (Email)
                </label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                  <input
                    type="email"
                    required
                    value={loginUserId}
                    onChange={(e) => setLoginUserId(e.target.value)}
                    placeholder="director@club.org"
                    className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Password</label>
                <div className="relative">
                  <KeyRound className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                  />
                </div>
              </div>

              {loginErr && (
                <div className="rounded-[18px] bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-semibold text-red-700">
                  {loginErr}
                </div>
              )}

              {loginNotice && (
                <div className="rounded-[18px] bg-[#E4FFE6] border border-[#CBE9D3] px-4 py-2.5 text-xs font-semibold text-[#127475]">
                  {loginNotice}
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full h-11 rounded-full bg-[#E4FF1A] text-sm font-semibold text-[#272838] cursor-pointer disabled:opacity-60"
              >
                {loginBusy
                  ? 'Verifying User ID…'
                  : authMode === 'signin'
                    ? 'Sign In to Organizer Console'
                    : 'Register Account'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  if (!isSuperAdmin) {
    const activeUserId = profile?.id || user.id;
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-5">
          <Lock className="h-12 w-12 text-[#127475] mx-auto" />
          <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">
            Super Admin <span className="font-serif-accent">access</span> only
          </h1>
          <p className="text-sm text-[#565A70] leading-relaxed">
            The Organizer Console is restricted to Super Admin accounts. Signed in as{' '}
            <span className="font-semibold text-[#272838]">{profile?.email || user.email}</span>.
          </p>
          <div className="rounded-[18px] bg-[#E4FFE6]/60 border border-[#CBE9D3] p-4 text-left space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="label-caps text-[#127475]">Signed-In User ID</span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(activeUserId);
                  if (ok) {
                    setCopiedUserId(true);
                    setTimeout(() => setCopiedUserId(false), 2000);
                  }
                }}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-white border border-[#CBE9D3] px-3 text-[11px] font-semibold text-[#272838] cursor-pointer"
              >
                {copiedUserId ? <Check className="h-3 w-3 text-[#127475]" /> : <Copy className="h-3 w-3" />}
                {copiedUserId ? 'Copied ID' : 'Copy User ID'}
              </button>
            </div>
            <div className="font-mono-num text-xs break-all text-[#272838]">{activeUserId}</div>
            {permissionError && (
              <div className="text-[11px] text-red-700 pt-1 border-t border-[#CBE9D3]">
                Role lookup error: {permissionError}
              </div>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="h-11 rounded-full bg-[#272838] px-6 text-sm font-semibold text-white cursor-pointer"
            >
              Back to Public Portal
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="h-11 rounded-full border border-[#CBE9D3] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              Sign Out &amp; Switch User ID
            </button>
          </div>
        </main>
      </div>
    );
  }

  const ongoingMatches = matches.filter((m) => m.status === 'In Progress').length;
  const completedMatches = matches.filter((m) => m.status === 'Completed').length;
  const queuedMatchesCount = matches.filter(
    (m) => m.status === 'Upcoming' || m.status === 'Called'
  ).length;
  const disputeCount = matches.filter((m) => m.status === 'Disputed').length;
  const activeCourtsCount = courts.filter((c) => c.is_active).length;

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : '';
  const { origin: vercelOrigin, currentOrigin, isPrivateDevPreview } =
    getRecommendedShareOrigin();
  const shareOrigin =
    isPrivateDevPreview && usePublicShareOrigin ? currentOrigin : vercelOrigin;
  const activeTournamentPathBase = activeTournament ? `/t/${activeTournament.slug}` : '';

  const hasConfiguredHandlerToken = scheduleVersions.some((sv) => {
    const gs = sv.generation_settings as Record<string, unknown> | undefined;
    return typeof gs?.handler_token_hash === 'string' && gs.handler_token_hash.length > 0;
  });

  const handleCopyUrl = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedLinkKey(key);
      setTimeout(() => setCopiedLinkKey((prev) => (prev === key ? null : prev)), 2000);
    }
  };

  const handleGenerateHandlerLink = async () => {
    if (!activeTournament) return;
    setHandlerTokenBusy(true);
    setHandlerTokenErr(null);
    try {
      const rawToken = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
      const tokenHash = await sha256Hex(rawToken);
      const targetVersion = activeScheduleVersion ?? scheduleVersions[0] ?? null;

      if (targetVersion) {
        const nextSettings = {
          ...(targetVersion.generation_settings || {}),
          handler_token_hash: tokenHash,
        };
        const { error } = await supabase
          .from('schedule_versions')
          .update({ generation_settings: nextSettings })
          .eq('id', targetVersion.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('schedule_versions').insert({
          tournament_id: activeTournament.id,
          version_number: 1,
          status: 'Draft',
          generation_settings: { handler_token_hash: tokenHash },
        });
        if (error) throw error;
      }

      try {
        localStorage.setItem(`rallypoint_organizer_handler_token_${activeTournament.id}`, rawToken);
      } catch {
        // ignore storage errors
      }
      setHandlerRawToken(rawToken);
      await refreshActiveTournament();
    } catch (err) {
      setHandlerTokenErr(
        err instanceof Error ? err.message : 'Unable to generate handler access link.'
      );
    } finally {
      setHandlerTokenBusy(false);
    }
  };

  const matchesWithProgressCount = matches.reduce(
    (sum, m) => sum + (hasMatchProgress(m) ? 1 : 0),
    0
  );

  const handleSuperAdminResetProgress = async () => {
    if (!activeTournament) return;
    setResettingProgress(true);
    setResetError(null);
    try {
      const res = await resetTournamentMatchProgress({
        tournamentId: activeTournament.id,
        clearCourtAssignment: false,
        resetEventsStatus: true,
      });
      notifyTournamentReset();
      if (res.error) {
        setResetError(`Could not reset all match progress: ${res.error}`);
      } else {
        setConfirmResetProgress(false);
        await logActivity({
          tournamentId: activeTournament.id,
          actorUserId: profile?.id,
          action: 'SUPER_ADMIN_RESET_MATCH_PROGRESS',
          entityType: 'matches',
          newData: { resetMatches: res.resetMatchCount },
        });
      }
      await refreshActiveTournament();
    } finally {
      setResettingProgress(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar tournament={activeTournament} activeSection="admin" />

      {dbError && <DatabaseSetupNotice error={dbError} onRetry={loadTournaments} />}

      {/* Admin Workspace Header Bar */}
      <div className="no-print mx-auto max-w-[1180px] px-4 pt-3.5">
        <div className="rounded-[18px] bg-[#272838] text-white px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <select
                aria-label="Select tournament"
                value={activeTournament?.slug ?? ''}
                onChange={(e) => {
                  const nextSlug = e.target.value;
                  if (nextSlug) {
                    loadTournamentBySlug(nextSlug);
                    navigate(`/t/${nextSlug}/organizer`);
                  }
                }}
                className="h-9 appearance-none rounded-[10px] bg-[#1B1C28] border border-[#3B3C55] pl-3 pr-8 text-xs font-semibold text-white cursor-pointer"
              >
                {accessibleTournaments.length === 0 && <option value="">No tournaments yet</option>}
                {accessibleTournaments.map((t) => (
                  <option key={t.id} value={t.slug}>
                    {t.name} · {t.status}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#A9ABC2]" />
            </div>

            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              New Tournament
            </button>
          </div>

          {activeTournament && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {matchesWithProgressCount > 0 &&
                (confirmResetProgress ? (
                  <div className="inline-flex items-center gap-1.5 rounded-[9px] border border-rose-400/50 bg-[#1B1C28] px-2.5 py-1">
                    <span className="font-semibold text-rose-200">
                      Reset {matchesWithProgressCount} match
                      {matchesWithProgressCount === 1 ? '' : 'es'}?
                    </span>
                    <button
                      type="button"
                      disabled={resettingProgress}
                      onClick={handleSuperAdminResetProgress}
                      className="h-6 rounded-[6px] bg-rose-500 px-2 font-semibold text-white hover:bg-rose-600 cursor-pointer disabled:opacity-50"
                    >
                      {resettingProgress ? 'Resetting…' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      disabled={resettingProgress}
                      onClick={() => setConfirmResetProgress(false)}
                      className="h-6 rounded-[6px] border border-[#3B3C55] px-2 font-semibold text-[#A9ABC2] hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResetProgress(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-rose-400/50 bg-rose-500/15 px-3 font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Progress ({matchesWithProgressCount})
                  </button>
                ))}
              <button
                type="button"
                onClick={() => setShowLinksModal(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[#B1E4E3] px-3 font-semibold text-[#272838] hover:brightness-95 cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                Links &amp; Access
              </button>
              <button
                type="button"
                onClick={() => navigate(`${base}/handler`)}
                className="inline-flex h-8 items-center rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
              >
                Handler Console
              </button>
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
                className="inline-flex h-8 items-center rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
              >
                Check-In
              </button>
              <button
                type="button"
                onClick={() => signOut()}
                title={`Signed in as ${profile?.email || user.email} (ID: ${profile?.id || user.id})`}
                className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 font-medium text-[#B1E4E3] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          )}
          {!activeTournament && (
            <button
              type="button"
              onClick={() => signOut()}
              title={`Signed in as ${profile?.email || user.email} (ID: ${profile?.id || user.id})`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 text-xs font-medium text-[#B1E4E3] hover:border-[#E4FF1A] hover:text-white cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </div>
        {resetError && (
          <div className="mt-2 rounded-[12px] border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 flex items-center justify-between">
            <span>{resetError}</span>
            <button
              type="button"
              onClick={() => setResetError(null)}
              className="underline font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Live Operational KPI Bento Row */}
      {activeTournament && (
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
      )}

      {/* Segmented Navigation Tabs */}
      {activeTournament && (
        <div className="no-print mx-auto max-w-[1180px] px-4 pt-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-[12px] bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
            {[
              { id: 'setup', label: 'Setup', icon: Settings },
              { id: 'players', label: 'Players', icon: Users },
              { id: 'draws', label: 'Draws & Lineups', icon: Shuffle },
              { id: 'schedule', label: 'Court Schedule', icon: Calendar },
              { id: 'control', label: 'Match Control', icon: ClipboardCheck },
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
      )}

      <main className="mx-auto max-w-[1180px] px-4 py-4 pb-12 print-reset">
        {!activeTournament ? (
          <div className="rounded-[28px] bg-[#E4FFE6] p-10 text-center border border-[#CBE9D3] space-y-4">
            <h2 className="font-display text-4xl font-semibold tracking-[-0.04em]">
              Create your <span className="font-serif-accent">first</span> tournament
            </h2>
            <p className="text-sm text-[#565A70] max-w-md mx-auto leading-relaxed">
              Launch an isolated tournament environment with its own subdomain, courts, divisions,
              Excel roster import, and live match control.
            </p>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="h-11 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              Create Tournament
            </button>
          </div>
        ) : (
          <>
            {tab === 'setup' && <TournamentSetupTab />}
            {tab === 'players' && <PlayersImportTab />}
            {tab === 'draws' && <DrawsAndScheduleTab />}
            {tab === 'schedule' && <CourtScheduleTab />}
            {tab === 'control' && <MatchControlTab />}
          </>
        )}
      </main>

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateTournament}
            className="w-full max-w-md rounded-[28px] bg-white p-7 space-y-4 border border-[#CBE9D3]"
          >
            <h3 className="font-display text-3xl font-semibold tracking-[-0.04em]">
              New <span className="font-serif-accent">tournament</span>
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block label-caps text-[#565A70] mb-1">Official Name</label>
                <input
                  type="text"
                  required
                  value={newTName}
                  onChange={(e) => {
                    setNewTName(e.target.value);
                    if (!newTSlug) {
                      setNewTSlug(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '-')
                          .replace(/^-|-$/g, '')
                      );
                    }
                  }}
                  placeholder="Manila Pickleball Open 2026"
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm"
                />
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1">
                  Subdomain / URL Slug
                </label>
                <input
                  type="text"
                  required
                  value={newTSlug}
                  onChange={(e) => setNewTSlug(e.target.value)}
                  placeholder="manila-open-2026"
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1">Venue Name</label>
                <input
                  type="text"
                  value={newTVenue}
                  onChange={(e) => setNewTVenue(e.target.value)}
                  placeholder="BGC Active Arena"
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 text-sm"
                />
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Schedule Span</label>
                <div className="grid grid-cols-2 gap-1 rounded-full bg-[#E4FFE6] p-1 border border-[#CBE9D3]">
                  <button
                    type="button"
                    onClick={() => {
                      setIsOneDay(true);
                      setNewTEnd(newTStart);
                    }}
                    className={`h-9 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                      isOneDay ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#272838]'
                    }`}
                  >
                    One-Day Event
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsOneDay(false)}
                    className={`h-9 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                      !isOneDay ? 'bg-[#272838] text-[#E4FF1A]' : 'text-[#272838]'
                    }`}
                  >
                    Multi-Day Event
                  </button>
                </div>
              </div>

              {isOneDay ? (
                <div>
                  <label className="block label-caps text-[#565A70] mb-1">Tournament Date</label>
                  <input
                    type="date"
                    required
                    value={newTStart}
                    onChange={(e) => {
                      setNewTStart(e.target.value);
                      setNewTEnd(e.target.value);
                    }}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block label-caps text-[#565A70] mb-1">Start Date</label>
                    <input
                      type="date"
                      required
                      value={newTStart}
                      onChange={(e) => {
                        setNewTStart(e.target.value);
                        if (newTEnd < e.target.value) setNewTEnd(e.target.value);
                      }}
                      className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                    />
                  </div>
                  <div>
                    <label className="block label-caps text-[#565A70] mb-1">End Date</label>
                    <input
                      type="date"
                      required
                      min={newTStart}
                      value={newTEnd}
                      onChange={(e) => setNewTEnd(e.target.value)}
                      className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                    />
                  </div>
                </div>
              )}
            </div>
            {createErr && (
              <div className="rounded-[18px] bg-red-50 border border-red-200 p-3.5 text-xs text-red-700 space-y-2">
                <div className="font-semibold">{createErr}</div>
                {createErr.toLowerCase().includes('permission denied') && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-red-200/80 text-[11px] text-[#272838]">
                    <span>Run the RLS &amp; grants SQL once in Supabase SQL Editor:</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await copyTextToClipboard(schemaSql);
                        setCopiedSql(true);
                        setTimeout(() => setCopiedSql(false), 2500);
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#272838] px-3.5 font-semibold text-[#E4FF1A] cursor-pointer"
                    >
                      {copiedSql ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedSql ? 'Copied SQL' : 'Copy RLS SQL'}
                    </button>
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="h-10 rounded-full border border-[#CBE9D3] px-5 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
              >
                Create Tournament
              </button>
            </div>
          </form>
        </div>
      )}

      {showLinksModal && activeTournament && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm"
          onClick={() => setShowLinksModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-[28px] bg-white p-6 sm:p-7 space-y-5 border border-[#CBE9D3]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="label-caps text-[#127475]">Role-Separated Access</div>
                <h3 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.04em] mt-1">
                  Tournament <span className="font-serif-accent">links</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLinksModal(false)}
                aria-label="Close links modal"
                className="h-9 w-9 rounded-full border border-[#CBE9D3] flex items-center justify-center text-[#565A70] hover:text-[#272838] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isPrivateDevPreview && (
              <div className="rounded-[18px] bg-[#E4FFE6] border border-[#CBE9D3] p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#272838]">
                    {usePublicShareOrigin
                      ? 'Using Current Preview URL — for local testing only'
                      : `Using Vercel App URL (${vercelOrigin}) — ready to share`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUsePublicShareOrigin((v) => !v)}
                    className="h-7 rounded-full bg-[#272838] px-3 text-[11px] font-semibold text-[#E4FF1A] cursor-pointer"
                  >
                    {usePublicShareOrigin ? 'Use Vercel URL' : 'Use Preview URL'}
                  </button>
                </div>
              </div>
            )}

            {/* 1. Public & Players */}
            <div className="space-y-2">
              <div className="label-caps text-[#127475]">Public &amp; Players</div>
              <div className="rounded-[18px] border border-[#CBE9D3] divide-y divide-[#CBE9D3] text-xs">
                {[
                  {
                    key: 'pub-portal',
                    label: 'Tournament Portal (Schedule, Standings & Brackets)',
                    url: `${shareOrigin}${activeTournamentPathBase}`,
                  },
                  {
                    key: 'pub-board',
                    label: 'Live TV Court Board',
                    url: `${shareOrigin}${activeTournamentPathBase}/board`,
                  },
                  {
                    key: 'pub-checkin',
                    label: 'Registration Booth Check-In',
                    url: `${shareOrigin}${activeTournamentPathBase}/checkin`,
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#272838]">{item.label}</div>
                      <div className="font-mono-num text-[11px] text-[#565A70] truncate">
                        {item.url}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyUrl(item.key, item.url)}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#CBE9D3] px-3.5 font-semibold text-[#272838] hover:bg-[#E4FFE6] cursor-pointer"
                    >
                      {copiedLinkKey === item.key ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#127475]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* 2. Tournament Handlers */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="label-caps text-[#127475]">
                  Tournament Handlers (Match Control &amp; Court Schedule)
                </div>
                <button
                  type="button"
                  disabled={handlerTokenBusy}
                  onClick={handleGenerateHandlerLink}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#E4FF1A] px-3 text-[11px] font-semibold text-[#272838] cursor-pointer disabled:opacity-60"
                >
                  {hasConfiguredHandlerToken ? (
                    <RefreshCw className="h-3 w-3" />
                  ) : (
                    <KeyRound className="h-3 w-3" />
                  )}
                  {handlerTokenBusy
                    ? 'Generating…'
                    : hasConfiguredHandlerToken
                      ? 'Rotate Handler Link'
                      : 'Generate Handler Link'}
                </button>
              </div>
              {handlerTokenErr && (
                <div className="rounded-[12px] bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {handlerTokenErr}
                </div>
              )}
              <div className="rounded-[18px] border border-[#CBE9D3] divide-y divide-[#CBE9D3] text-xs">
                <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#272838]">
                      Tokenized Handler Console Link
                    </div>
                    {handlerRawToken ? (
                      <div className="font-mono-num text-[11px] text-[#565A70] truncate">
                        {`${shareOrigin}${activeTournamentPathBase}/handler?token=${handlerRawToken}`}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#565A70]">
                        {hasConfiguredHandlerToken
                          ? 'Active token was generated on another browser. Click "Rotate Handler Link" to create a new copyable link.'
                          : 'Click "Generate Handler Link" to create a direct handler link.'}
                      </div>
                    )}
                  </div>
                  {handlerRawToken && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyUrl(
                          'handler-token',
                          `${shareOrigin}${activeTournamentPathBase}/handler?token=${handlerRawToken}`
                        )
                      }
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#272838] px-3.5 font-semibold text-[#E4FF1A] cursor-pointer"
                    >
                      {copiedLinkKey === 'handler-token' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Handler Link
                        </>
                      )}
                    </button>
                  )}
                </div>
                <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#272838]">
                      Handler Console (Signed-In Role Route)
                    </div>
                    <div className="font-mono-num text-[11px] text-[#565A70] truncate">
                      {`${shareOrigin}${activeTournamentPathBase}/handler`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyUrl('handler-base', `${shareOrigin}${activeTournamentPathBase}/handler`)
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#CBE9D3] px-3.5 font-semibold text-[#272838] hover:bg-[#E4FFE6] cursor-pointer"
                  >
                    {copiedLinkKey === 'handler-base' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#127475]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Umpires (Unique Personal Links Only) */}
            <div className="space-y-2">
              <div className="label-caps text-[#127475]">
                Umpires (Unique Personal Links Only)
              </div>
              <div className="rounded-[18px] border border-[#CBE9D3] divide-y divide-[#CBE9D3] text-xs">
                {umpires.length === 0 ? (
                  <div className="p-3 text-[#565A70]">
                    No umpires registered yet. Add umpires in Match Control to generate their unique
                    personal links.
                  </div>
                ) : (
                  umpires.map((u) => {
                    const personalUrl = buildUmpirePersonalUrl({
                      origin: shareOrigin,
                      basePath: activeTournamentPathBase,
                      umpireId: u.id,
                    });

                    return (
                      <div
                        key={u.id}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#272838]">
                            {u.display_name}{' '}
                            {u.is_head_umpire && (
                              <span className="text-[#127475]">(Head Umpire)</span>
                            )}
                          </div>
                          <div className="font-mono-num text-[11px] text-[#565A70] truncate">
                            {personalUrl}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyUrl(`umpire-${u.id}`, personalUrl)}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#CBE9D3] px-3.5 font-semibold text-[#272838] hover:bg-[#E4FFE6] cursor-pointer"
                        >
                          {copiedLinkKey === `umpire-${u.id}` ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#127475]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 4. Organizer Console (Super Admin Only) */}
            <div className="space-y-2">
              <div className="label-caps text-[#272838]">
                Organizer Console (Super Admin Only — Keep Private)
              </div>
              <div className="rounded-[18px] bg-[#272838] text-white divide-y divide-[#3B3C55] text-xs">
                {[
                  {
                    key: 'org-home',
                    label: 'Super Admin Portal',
                    url: `${shareOrigin}/organizer`,
                  },
                  {
                    key: 'org-tournament',
                    label: 'Tournament Organizer Console',
                    url: `${shareOrigin}${activeTournamentPathBase}/organizer`,
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#E4FF1A]">{item.label}</div>
                      <div className="font-mono-num text-[11px] text-[#B1E4E3] truncate">
                        {item.url}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyUrl(item.key, item.url)}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#3B3C55] px-3.5 font-semibold text-white hover:border-[#E4FF1A] cursor-pointer"
                    >
                      {copiedLinkKey === item.key ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#E4FF1A]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
