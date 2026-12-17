import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Calendar,
  ClipboardCheck,
  Plus,
  Settings,
  ShieldCheck,
  Shuffle,
  Tv,
  Users,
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
import { navigate, tournamentBasePath } from '../lib/routing';
import { supabase } from '../lib/supabase';
import schemaSql from '../../supabase/schema.sql?raw';

interface AdminDashboardPageProps {
  slug?: string;
  initialTab?: string;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({ slug, initialTab }) => {
  const { user, profile, roles, loading: authLoading, isSuperAdmin, hasTournamentAccess } =
    useAuth();
  const {
    tournaments,
    activeTournament,
    dbError,
    courts,
    matches,
    checkIns,
    loadTournaments,
    loadTournamentBySlug,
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

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTName, setNewTName] = useState('');
  const [newTSlug, setNewTSlug] = useState('');
  const [newTVenue, setNewTVenue] = useState('');
  const [isOneDay, setIsOneDay] = useState(true);
  const [newTStart, setNewTStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [newTEnd, setNewTEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const accessibleTournaments = isSuperAdmin
    ? tournaments
    : roles.length > 0
      ? tournaments.filter((t) => hasTournamentAccess(t.id))
      : tournaments;

  useEffect(() => {
    if (slug) {
      loadTournamentBySlug(slug);
    } else if (!activeTournament && accessibleTournaments[0]) {
      loadTournamentBySlug(accessibleTournaments[0].slug);
    }
  }, [slug, activeTournament, accessibleTournaments, loadTournamentBySlug]);

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    const cleanSlug = (newTSlug || newTName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    if (!cleanSlug || ['www', 'admin', 'app', 'api'].includes(cleanSlug)) {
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
        max_wait_minutes: 20,
        court_transfer_minutes: 5,
        min_rest_minutes: 10,
        awarding_mode: 'Per Event',
        awarding_minutes: 15,
        allow_multiple_events: true,
        require_score_signature: true,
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

  if (!user) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
        <Navbar />
        <main className="mx-auto max-w-lg px-4 py-20 text-center space-y-5">
          <ShieldCheck className="h-12 w-12 text-[#127475] mx-auto" />
          <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">
            Staff access <span className="font-serif-accent">required</span>
          </h1>
          <p className="text-sm text-[#565A70] leading-relaxed">
            Sign in with your Supabase operator account to configure tournaments, import player
            spreadsheets, build draws, and run Match Control.
          </p>
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="h-11 rounded-full bg-[#E4FF1A] px-7 text-sm font-semibold text-[#272838] cursor-pointer"
          >
            Sign In to Console
          </button>
        </main>
      </div>
    );
  }

  const ongoingMatches = matches.filter((m) => m.status === 'In Progress').length;
  const completedMatches = matches.filter((m) => m.status === 'Completed').length;
  const pendingSigCount = matches.filter((m) => m.status === 'Pending Signature').length;
  const disputeCount = matches.filter((m) => m.status === 'Disputed').length;
  const activeCourtsCount = courts.filter((c) => c.is_active).length;

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : '';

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
                    navigate(`/t/${nextSlug}/admin`);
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
                onClick={() => navigate(`${base}/umpire`)}
                className="inline-flex h-8 items-center rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
              >
                Umpire Console
              </button>
              <button
                type="button"
                onClick={() => navigate(`${base}/checkin`)}
                className="inline-flex h-8 items-center rounded-[9px] border border-[#3B3C55] px-3 font-medium hover:border-[#E4FF1A] cursor-pointer"
              >
                Check-In
              </button>
            </div>
          )}
        </div>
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
            <div className="label-caps text-[#565A70]">Pending Sign</div>
            <div className="stat-num text-2xl mt-1">{pendingSigCount}</div>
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
                        await navigator.clipboard.writeText(schemaSql);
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
    </div>
  );
};
