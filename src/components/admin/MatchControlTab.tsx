import React, { useState } from 'react';
import { Award, Bell, Check, Copy, Link2, Plus, QrCode, UserPlus } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import { tournamentBasePath } from '../../lib/routing';
import { clearUnneededBestOf5ScheduleMatches } from '../../lib/seriesCleanup';
import { supabase } from '../../lib/supabase';
import type { HydratedMatch, MatchStatus, MedalType } from '../../types/database';
import { EntryPlayers, resolveMatchSide } from '../MatchupDisplay';

export const MatchControlTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    courts,
    pools,
    matches,
    umpires,
    events,
    entries,
    awards,
    activityLogs,
    refreshActiveTournament,
    logActivity,
  } = useTournament();

  const [filterEventId, setFilterEventId] = useState<string>('all');

  const [umpName, setUmpName] = useState('');
  const [umpPhone, setUmpPhone] = useState('');
  const [umpHead, setUmpHead] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [qrUmpireId, setQrUmpireId] = useState<string | null>(null);

  const [awardEventId, setAwardEventId] = useState(events[0]?.id ?? '');
  const [goldEntryId, setGoldEntryId] = useState('');
  const [silverEntryId, setSilverEntryId] = useState('');
  const [bronzeEntryId, setBronzeEntryId] = useState('');

  if (!activeTournament) return null;

  const base = tournamentBasePath(activeTournament.slug);

  const handleCallPlayers = async (match: HydratedMatch) => {
    const courtId = match.court_id ?? match.schedule_item?.court_id ?? courts[0]?.id;
    if (!courtId) return;

    const existingCall = match.active_call;
    const nextCallNum = existingCall ? existingCall.call_number + 1 : 1;

    await supabase.from('player_calls').insert({
      tournament_id: activeTournament.id,
      match_id: match.id,
      court_id: courtId,
      called_by: profile?.id ?? null,
      called_at: new Date().toISOString(),
      call_number: nextCallNum,
    });

    await supabase
      .from('matches')
      .update({ status: 'Called', court_id: courtId })
      .eq('id', match.id);

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'CALL_PLAYERS',
      entityType: 'matches',
      entityId: match.id,
      newData: { call_number: nextCallNum, court_id: courtId },
    });

    await refreshActiveTournament();
  };

  const handleAcknowledgeCall = async (callId: string) => {
    await supabase
      .from('player_calls')
      .update({ acknowledged_at: new Date().toISOString() })
      .eq('id', callId);
    await refreshActiveTournament();
  };

  const handleMatchMoveOrStatus = async (
    matchId: string,
    updates: { court_id?: string; status?: MatchStatus }
  ) => {
    await supabase.from('matches').update(updates).eq('id', matchId);
    const targetMatch = matches.find((m) => m.id === matchId);
    if (
      targetMatch &&
      updates.status &&
      ['Completed', 'Pending Signature', 'Forfeited'].includes(updates.status)
    ) {
      await clearUnneededBestOf5ScheduleMatches(targetMatch.event_id);
    }
    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'MATCH_CONTROL_UPDATE',
      entityType: 'matches',
      entityId: matchId,
      newData: updates,
    });
    await refreshActiveTournament();
  };

  const handleAddUmpire = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!umpName.trim()) return;
    const { data: ump } = await supabase
      .from('umpires')
      .insert({
        tournament_id: activeTournament.id,
        display_name: umpName.trim(),
        contact_number: umpPhone.trim() || null,
        is_head_umpire: umpHead,
        status: 'Available',
      })
      .select('id')
      .single();

    if (ump?.id) {
      const rawToken = crypto.randomUUID();
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
      const tokenHash = Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      await supabase.from('access_links').insert({
        tournament_id: activeTournament.id,
        purpose: 'Umpire',
        umpire_id: ump.id,
        token_hash: tokenHash,
      });
    }

    setUmpName('');
    setUmpPhone('');
    setUmpHead(false);
    await refreshActiveTournament();
  };

  const getUmpirePersonalUrl = (umpireId: string) => {
    return `${window.location.origin}${base}/umpire?umpire=${umpireId}`;
  };

  const copyUmpireLink = async (umpireId: string) => {
    await navigator.clipboard.writeText(getUmpirePersonalUrl(umpireId));
    setCopiedId(umpireId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleSaveAwards = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEvId = awardEventId || events[0]?.id;
    if (!targetEvId) return;

    await supabase.from('event_awards').delete().eq('event_id', targetEvId);
    const rows: Array<{
      tournament_id: string;
      event_id: string;
      entry_id: string;
      medal: MedalType;
      confirmed_by: string | null;
      awarded_at: string;
    }> = [];
    const nowIso = new Date().toISOString();

    if (goldEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: goldEntryId,
        medal: 'Gold',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (silverEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: silverEntryId,
        medal: 'Silver',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (bronzeEntryId) {
      rows.push({
        tournament_id: activeTournament.id,
        event_id: targetEvId,
        entry_id: bronzeEntryId,
        medal: 'Bronze',
        confirmed_by: profile?.id ?? null,
        awarded_at: nowIso,
      });
    }
    if (rows.length > 0) {
      await supabase.from('event_awards').insert(rows);
      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: 'CONFIRM_EVENT_AWARDS',
        entityType: 'event_awards',
        entityId: targetEvId,
        newData: { count: rows.length },
      });
    }
    await refreshActiveTournament();
  };

  const qrUmpire = umpires.find((u) => u.id === qrUmpireId) ?? null;
  const poolMap = new Map(pools.map((p) => [p.id, p]));
  const matchMap = new Map(matches.map((m) => [m.id, m]));

  const visibleMatches =
    filterEventId === 'all' ? matches : matches.filter((m) => m.event_id === filterEventId);

  return (
    <div className="space-y-4">
      {/* Match Control Queue */}
      <section className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
            Match Control
          </h2>
          {events.length > 0 && (
            <select
              aria-label="Filter matches by division"
              value={filterEventId}
              onChange={(e) => setFilterEventId(e.target.value)}
              className="h-9 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <option value="all">All Divisions ({matches.length})</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.label} ({matches.filter((m) => m.event_id === ev.id).length})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="overflow-x-auto rounded-[18px] border border-[#CBE9D3]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#E4FFE6]/60 border-b border-[#CBE9D3] label-caps text-[#565A70]">
              <tr>
                <th className="py-3 px-4">Match</th>
                <th className="py-3 px-3">Event</th>
                <th className="py-3 px-3">Matchup</th>
                <th className="py-3 px-3">Score</th>
                <th className="py-3 px-3">Court</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-4 text-right">Call Players</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBE9D3]">
              {visibleMatches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#565A70]">
                    No matches generated yet for this selection.
                  </td>
                </tr>
              ) : (
                visibleMatches.map((m) => {
                  const sideA = resolveMatchSide(m.participantA, poolMap, matchMap);
                  const sideB = resolveMatchSide(m.participantB, poolMap, matchMap);
                  const scoreText =
                    m.games.length > 0
                      ? m.games.map((g) => `${g.score_a}–${g.score_b}`).join(' · ')
                      : m.status === 'In Progress'
                        ? '0–0'
                        : '—';
                  return (
                <tr key={m.id}>
                  <td className="py-2 px-3 font-mono-num font-semibold">#{m.match_number}</td>
                  <td className="py-2 px-3">
                    <div className="font-semibold">{m.event?.label ?? 'Unlinked Event'}</div>
                    <div className="text-[#565A70]">{m.stage}</div>
                  </td>
                  <td className="py-2 px-3">
                    <div className="space-y-1">
                      <EntryPlayers
                        names={sideA.names}
                        isPlaceholder={sideA.isPlaceholder}
                        layout="inline"
                        className="font-semibold text-[#272838]"
                      />
                      <div className="border-t border-[#CBE9D3]/70 pt-1">
                        <EntryPlayers
                          names={sideB.names}
                          isPlaceholder={sideB.isPlaceholder}
                          layout="inline"
                          className="font-semibold text-[#272838]"
                        />
                      </div>
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono-num font-bold whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span>{scoreText}</span>
                      {m.status === 'In Progress' && (
                        <span className="rounded bg-[#127475] px-1.5 py-0.5 text-[9px] font-bold text-[#E4FF1A]">
                          LIVE
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      aria-label={`Court for match #${m.match_number}`}
                      value={m.court_id ?? m.schedule_item?.court_id ?? ''}
                      onChange={(e) =>
                        handleMatchMoveOrStatus(m.id, { court_id: e.target.value })
                      }
                      className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-xs cursor-pointer"
                    >
                      <option value="">Unassigned</option>
                      {courts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      aria-label={`Status for match #${m.match_number}`}
                      value={m.status}
                      onChange={(e) =>
                        handleMatchMoveOrStatus(m.id, {
                          status: e.target.value as MatchStatus,
                        })
                      }
                      className="h-8 rounded-[8px] border border-[#CBE9D3] bg-white px-2.5 text-xs font-semibold cursor-pointer"
                    >
                      {[
                        'Upcoming',
                        'Called',
                        'In Progress',
                        'Pending Signature',
                        'Completed',
                        'Delayed',
                        'Cancelled',
                        'Forfeited',
                        'Disputed',
                      ].map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleCallPlayers(m)}
                      className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#E4FF1A] px-3 text-[11px] font-semibold text-[#272838] cursor-pointer"
                    >
                      <Bell className="h-3 w-3" />
                      {m.active_call ? `Call #${m.active_call.call_number + 1}` : 'Call'}
                    </button>
                    {m.active_call && (
                      <button
                        type="button"
                        onClick={() => handleAcknowledgeCall(m.active_call!.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#CBE9D3] px-2.5 text-[11px] font-semibold cursor-pointer"
                      >
                        Arrived
                      </button>
                    )}
                  </td>
                </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Umpire Registry & Personal Links */}
      <section className="rounded-[20px] bg-[#272838] text-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">Umpires</h3>
        </div>

        <form onSubmit={handleAddUmpire} className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            required
            value={umpName}
            onChange={(e) => setUmpName(e.target.value)}
            placeholder="Umpire full name"
            className="h-9 w-52 rounded-[10px] bg-[#1B1C28] border border-[#3B3C55] px-3 text-xs text-white placeholder:text-[#A9ABC2]"
          />
          <input
            type="text"
            value={umpPhone}
            onChange={(e) => setUmpPhone(e.target.value)}
            placeholder="Contact number"
            className="h-9 w-40 rounded-[10px] bg-[#1B1C28] border border-[#3B3C55] px-3 text-xs text-white placeholder:text-[#A9ABC2]"
          />
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer text-[#E4FFE6]">
            <input
              type="checkbox"
              checked={umpHead}
              onChange={(e) => setUmpHead(e.target.checked)}
              className="h-4 w-4 accent-[#E4FF1A]"
            />
            Head Umpire
          </label>
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-3.5 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Umpire
          </button>
        </form>

        <div className="divide-y divide-[#3B3C55] text-xs">
          {umpires.map((u) => (
            <div key={u.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="font-semibold text-sm text-white">{u.display_name}</span>
                  {u.is_head_umpire && (
                    <span className="text-[11px] font-semibold text-[#E4FF1A]">Head Umpire</span>
                  )}
                </div>
                <div className="text-[#A9ABC2] mt-0.5">{u.status}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => copyUmpireLink(u.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[#3B3C55] px-3 font-semibold text-white hover:border-[#E4FF1A] cursor-pointer"
                >
                  {copiedId === u.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#E4FF1A]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setQrUmpireId(u.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[#B1E4E3] px-3 font-semibold text-[#272838] cursor-pointer"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  QR
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Winners Podium & Activity Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSaveAwards}
          className="rounded-[20px] bg-[#E4FFE6] p-4 sm:p-5 border border-[#CBE9D3] space-y-3"
        >
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#127475]" />
            <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Medal Winners
            </h3>
          </div>
          <div className="space-y-2.5 text-xs">
            <select
              value={awardEventId || events[0]?.id || ''}
              onChange={(e) => setAwardEventId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white font-semibold"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.label}
                </option>
              ))}
            </select>
            <select
              value={goldEntryId}
              onChange={(e) => setGoldEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Gold Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
            <select
              value={silverEntryId}
              onChange={(e) => setSilverEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Silver Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
            <select
              value={bronzeEntryId}
              onChange={(e) => setBronzeEntryId(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[#CBE9D3] px-3 bg-white"
            >
              <option value="">Bronze Medalist...</option>
              {entries
                .filter((x) => x.event_id === (awardEventId || events[0]?.id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Awards ({awards.length})
          </button>
        </form>

        <div className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-4">
          <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
            Audit <span className="font-serif-accent">activity</span> log
          </h3>
          <div className="max-h-72 overflow-y-auto divide-y divide-[#CBE9D3] text-xs">
            {activityLogs.length === 0 ? (
              <p className="text-[#565A70] py-4">No administrative actions logged yet.</p>
            ) : (
              activityLogs.map((log) => (
                <div key={log.id} className="py-2.5 flex justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[#272838]">{log.action}</div>
                    <div className="text-[#565A70]">{log.entity_type}</div>
                  </div>
                  <div className="font-mono-num text-[#565A70] shrink-0">
                    {new Date(log.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {qrUmpire && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm"
          onClick={() => setQrUmpireId(null)}
        >
          <div
            className="rounded-[28px] bg-white p-7 text-center space-y-4 max-w-xs w-full border border-[#CBE9D3]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="label-caps text-[#127475]">Personal Umpire Access</div>
            <h4 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              {qrUmpire.display_name}
            </h4>
            <div className="mx-auto inline-block p-3.5 rounded-[18px] border border-[#CBE9D3] bg-[#E4FFE6]/40">
              <QRCodeSVG value={getUmpirePersonalUrl(qrUmpire.id)} size={180} />
            </div>
            <div className="text-[11px] font-mono-num break-all text-[#565A70] flex items-center gap-1.5 justify-center">
              <Link2 className="h-3 w-3 shrink-0" />
              <span>{getUmpirePersonalUrl(qrUmpire.id)}</span>
            </div>
            <button
              type="button"
              onClick={() => setQrUmpireId(null)}
              className="w-full h-10 rounded-full bg-[#272838] text-xs font-semibold text-[#E4FF1A] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
