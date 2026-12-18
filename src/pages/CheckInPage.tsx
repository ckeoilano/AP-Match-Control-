import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, QrCode, Search, Trophy, UserCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Navbar } from '../components/Navbar';
import { EntryPlayers } from '../components/MatchupDisplay';
import { useTournament } from '../contexts/TournamentContext';
import { getRecommendedShareOrigin } from '../lib/clipboard';
import { navigate, tournamentBasePath } from '../lib/routing';
import { supabase } from '../lib/supabase';

interface CheckInPageProps {
  slug: string;
  token?: string;
}

export const CheckInPage: React.FC<CheckInPageProps> = ({ slug, token }) => {
  const {
    activeTournament,
    players,
    entries,
    checkIns,
    loadTournamentBySlug,
    refreshActiveTournament,
  } = useTournament();

  const [search, setSearch] = useState('');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    loadTournamentBySlug(slug);
  }, [slug, loadTournamentBySlug]);

  const todayStr = new Date().toISOString().slice(0, 10);

  const checkedInSet = useMemo(() => {
    return new Set(
      checkIns.filter((ci) => ci.check_in_date === todayStr).map((ci) => ci.player_id)
    );
  }, [checkIns, todayStr]);

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter((p) => {
      if (!q) return true;
      return (
        p.first_name.toLowerCase().includes(q) ||
        p.last_name.toLowerCase().includes(q) ||
        p.display_name.toLowerCase().includes(q)
      );
    });
  }, [players, search]);

  const selectedPlayer = players.find((p) => p.id === selectedPlayerId) ?? null;

  const selectedPlayerEntries = useMemo(() => {
    if (!selectedPlayer) return [];
    return entries.filter((e) => e.players.some((p) => p.id === selectedPlayer.id));
  }, [entries, selectedPlayer]);

  const base = activeTournament ? tournamentBasePath(activeTournament.slug) : `/t/${slug}`;
  const { origin: shareOrigin } = getRecommendedShareOrigin();
  const boothQrUrl = `${shareOrigin}${base}/checkin?token=booth-${activeTournament?.slug ?? slug}`;

  const handleConfirmCheckIn = async () => {
    if (!activeTournament || !selectedPlayer) return;
    setSubmitting(true);
    setErrorMsg(null);

    const { error } = await supabase.from('check_ins').upsert(
      {
        tournament_id: activeTournament.id,
        player_id: selectedPlayer.id,
        check_in_date: todayStr,
        checked_in_at: new Date().toISOString(),
        method: token ? 'QR' : 'Manual',
      },
      { onConflict: 'tournament_id,player_id,check_in_date' }
    );

    if (error) {
      setErrorMsg(error.message);
      setSubmitting(false);
      return;
    }

    await refreshActiveTournament();
    setDoneMessage(
      `${selectedPlayer.first_name} ${selectedPlayer.last_name} is checked in for ${todayStr}.`
    );
    setConfirmStep(false);
    setSubmitting(false);
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#272838]">
      <Navbar tournament={activeTournament} activeSection="checkin" />

      <main className="mx-auto max-w-[1180px] px-4 md:px-5 py-6 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 rounded-[24px] bg-[#E4FFE6]/55 p-5 border border-[#CBE9D3] space-y-4">
          <div>
            <p className="label-caps text-[#127475]">Registration Booth Check-In</p>
            <h1 className="font-display text-4xl md:text-[52px] font-semibold leading-none tracking-[-0.04em] mt-2">
              Confirm your <span className="font-serif-accent">arrival</span>
            </h1>
            <p className="text-sm text-[#565A70] mt-2 leading-relaxed">
              Pick your imported profile and confirm your identity to log today&apos;s attendance.
            </p>
          </div>

          {doneMessage && (
            <div className="rounded-[18px] bg-white border border-[#CBE9D3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-sm font-semibold text-[#127475]">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>{doneMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => navigate(`${base || '/'}#standings`)}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#272838] px-5 text-xs font-semibold text-[#E4FF1A] cursor-pointer shrink-0"
              >
                <Trophy className="h-3.5 w-3.5" />
                Live Standings
              </button>
            </div>
          )}

          {!confirmStep ? (
            <div className="space-y-4">
              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#565A70]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search your first or last name..."
                  className="h-11 w-full rounded-full bg-white border border-[#CBE9D3] pl-10 pr-4 text-sm"
                />
              </div>

              <div className="max-h-96 overflow-y-auto divide-y divide-[#CBE9D3] rounded-[18px] bg-white border border-[#CBE9D3]">
                {filteredPlayers.length === 0 ? (
                  <div className="p-6 text-center text-sm text-[#565A70]">
                    No players found matching your search.
                  </div>
                ) : (
                  filteredPlayers.map((p) => {
                    const isChecked = checkedInSet.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPlayerId(p.id);
                          setConfirmStep(true);
                          setDoneMessage(null);
                        }}
                        className="w-full px-5 py-3.5 text-left flex items-center justify-between hover:bg-[#E4FFE6]/50 cursor-pointer"
                      >
                        <div>
                          <div className="font-semibold text-sm">
                            {p.first_name} {p.last_name}
                          </div>
                          <div className="text-xs text-[#565A70]">
                            Board name: {p.display_name}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            isChecked ? 'text-[#127475]' : 'text-[#565A70]'
                          }`}
                        >
                          {isChecked ? 'Checked In' : 'Select'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            selectedPlayer && (
              <div className="rounded-[18px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-3">
                <div className="label-caps text-[#127475]">Step 2 · Identity Confirmation</div>
                <div className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em]">
                  {selectedPlayer.first_name} {selectedPlayer.last_name}
                </div>
                <div className="text-sm text-[#565A70] space-y-1.5">
                  <div className="font-semibold text-[#272838]">Registered Entries:</div>
                  {selectedPlayerEntries.map((ent) => (
                    <div key={ent.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <EntryPlayers entry={ent} layout="inline" />
                      <span className="font-mono-num text-[#565A70]">· {ent.reference_code}</span>
                    </div>
                  ))}
                </div>
                {errorMsg && (
                  <div className="rounded-[18px] bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-semibold text-red-700">
                    {errorMsg}
                  </div>
                )}
                <div className="flex flex-wrap gap-3 pt-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmCheckIn}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#E4FF1A] px-6 text-sm font-semibold text-[#272838] cursor-pointer"
                  >
                    <UserCheck className="h-4 w-4" />
                    {submitting ? 'Recording...' : 'Confirm Attendance & Open Standings'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmStep(false)}
                    className="h-11 rounded-full border border-[#CBE9D3] px-5 text-sm font-medium cursor-pointer"
                  >
                    Back
                  </button>
                </div>
              </div>
            )
          )}
        </div>

        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-[28px] bg-[#272838] p-7 text-white text-center space-y-5">
            <div className="inline-flex items-center gap-2 label-caps text-[#E4FF1A]">
              <QrCode className="h-4 w-4" />
              <span>Booth QR Code</span>
            </div>
            <div className="mx-auto inline-block rounded-[18px] bg-white p-4">
              <QRCodeSVG
                value={boothQrUrl}
                size={180}
                marginSize={4}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#272838"
              />
            </div>
            <p className="text-xs text-[#A9ABC2] leading-relaxed">
              Display at the registration booth. Players scan, confirm their name, and jump directly
              into live standings.
            </p>
            <div className="pt-4 border-t border-[#3B3C55] flex justify-between items-baseline">
              <span className="label-caps text-[#B1E4E3]">Checked In Today</span>
              <span className="stat-num text-3xl text-[#E4FF1A]">
                {checkedInSet.size} / {players.length}
              </span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
