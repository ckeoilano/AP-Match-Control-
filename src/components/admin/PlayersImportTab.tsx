import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  downloadPlayerImportTemplate,
  parseExcelImportFile,
  validateParsedRow,
  type ParsedImportRow,
} from '../../lib/excelImport';
import { supabase } from '../../lib/supabase';
import type { HydratedEntry, PlayerImport } from '../../types/database';

export const PlayersImportTab: React.FC = () => {
  const { profile } = useAuth();
  const {
    activeTournament,
    events,
    categories,
    divisions,
    ageBrackets,
    players,
    entries,
    refreshActiveTournament,
    logActivity,
  } = useTournament();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewRows, setPreviewRows] = useState<ParsedImportRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importFileHash, setImportFileHash] = useState('');
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [importHistory, setImportHistory] = useState<PlayerImport[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Manual entry & partner editing
  const [editingEntry, setEditingEntry] = useState<HydratedEntry | null>(null);
  const [editEventId, setEditEventId] = useState('');
  const [editTeamName, setEditTeamName] = useState('');
  const [editPartnerId, setEditPartnerId] = useState('');
  const [editSeed, setEditSeed] = useState('');

  // Quick manual entry form
  const [manualEventId, setManualEventId] = useState('');
  const [manualP1First, setManualP1First] = useState('');
  const [manualP1Last, setManualP1Last] = useState('');
  const [manualP2First, setManualP2First] = useState('');
  const [manualP2Last, setManualP2Last] = useState('');
  const [manualTeamName, setManualTeamName] = useState('');

  useEffect(() => {
    if (!manualEventId && events[0]) setManualEventId(events[0].id);
  }, [events, manualEventId]);

  useEffect(() => {
    if (!activeTournament) return;
    supabase
      .from('player_imports')
      .select('*')
      .eq('tournament_id', activeTournament.id)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        setImportHistory((data as PlayerImport[]) ?? []);
      });
  }, [activeTournament, importSummary]);

  if (!activeTournament) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setImportSummary(null);
    try {
      const { rows, fileHash } = await parseExcelImportFile(file, {
        events,
        categories,
        divisions,
        ageBrackets,
        existingPlayers: players,
      });
      setPreviewRows(rows);
      setImportFileName(file.name);
      setImportFileHash(fileHash);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
    } finally {
      e.target.value = '';
    }
  };

  const handleClearImport = () => {
    setPreviewRows([]);
    setImportFileName('');
    setImportFileHash('');
    setErrorMsg(null);
    setImportSummary(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const updatePreviewRowField = (
    idx: number,
    field: keyof ParsedImportRow,
    value: string
  ) => {
    const seen = new Set<string>();
    setPreviewRows((prev) =>
      prev.map((row, i) => {
        const nextRow = i === idx ? { ...row, [field]: value } : row;
        return validateParsedRow(nextRow, {
          events,
          categories,
          divisions,
          ageBrackets,
          existingPlayers: players,
          seenPlayerKeysInFile: seen,
        });
      })
    );
  };

  const confirmImport = async () => {
    if (previewRows.length === 0) return;
    setImporting(true);
    setErrorMsg(null);

    const validRows = previewRows.filter(
      (r) => (r.validationStatus === 'Valid' || r.validationStatus === 'Warning') && r.matchedEventId
    );
    const invalidCount = previewRows.length - validRows.length;

    const safeFileName = importFileName || 'roster.xlsx';
    const safeFilePath = `imports/${activeTournament.id}/${Date.now()}-${safeFileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

    const { data: impRecord, error: impErr } = await supabase
      .from('player_imports')
      .insert({
        tournament_id: activeTournament.id,
        uploaded_by: profile?.id ?? null,
        file_name: safeFileName,
        file_path: safeFilePath,
        file_hash: importFileHash,
        status: 'Processing',
        total_rows: previewRows.length,
        valid_rows: validRows.length,
        invalid_rows: invalidCount,
        imported_rows: 0,
        skipped_rows: invalidCount,
      })
      .select('*')
      .single();

    if (impErr || !impRecord) {
      setErrorMsg(impErr?.message || 'Failed to initialize import record.');
      setImporting(false);
      return;
    }

    let importedCount = 0;

    for (const row of previewRows) {
      let resultingEntryId: string | null = null;
      if (
        (row.validationStatus === 'Valid' || row.validationStatus === 'Warning') &&
        row.matchedEventId
      ) {
        let p1Id = row.matchedPlayer1Id;
        if (!p1Id) {
          const { data: p1 } = await supabase
            .from('players')
            .insert({
              first_name: row.player1FirstName,
              last_name: row.player1LastName,
              display_name: row.player1DisplayName || `${row.player1FirstName[0]}. ${row.player1LastName}`,
              status: 'Active',
            })
            .select('id')
            .single();
          p1Id = p1?.id;
          if (p1Id) {
            await supabase.from('player_private_details').insert({
              player_id: p1Id,
              email: row.player1Email || null,
              contact_number: row.player1Phone || null,
              date_of_birth: row.player1Dob || null,
              gender: row.player1Gender || null,
            });
          }
        }

        let p2Id = row.matchedPlayer2Id;
        if (!p2Id && row.player2FirstName && row.player2LastName) {
          const { data: p2 } = await supabase
            .from('players')
            .insert({
              first_name: row.player2FirstName,
              last_name: row.player2LastName,
              display_name: row.player2DisplayName || `${row.player2FirstName[0]}. ${row.player2LastName}`,
              status: 'Active',
            })
            .select('id')
            .single();
          p2Id = p2?.id;
          if (p2Id) {
            await supabase.from('player_private_details').insert({
              player_id: p2Id,
              email: row.player2Email || null,
              contact_number: row.player2Phone || null,
              date_of_birth: row.player2Dob || null,
              gender: row.player2Gender || null,
            });
          }
        }

        if (p1Id) {
          const refCode = `ENT-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
          const parsedSeed = row.seed ? parseInt(row.seed, 10) : NaN;
          const { data: entryData } = await supabase
            .from('entries')
            .insert({
              tournament_id: activeTournament.id,
              event_id: row.matchedEventId,
              reference_code: refCode,
              team_name: row.teamName || null,
              seed: Number.isFinite(parsedSeed) ? parsedSeed : null,
              status: 'Approved',
              source: 'Excel Import',
              reviewed_by: profile?.id ?? null,
              reviewed_at: new Date().toISOString(),
            })
            .select('id')
            .single();

          if (entryData?.id) {
            resultingEntryId = entryData.id;
            const { error: ep1Err } = await supabase.from('entry_players').insert({
              entry_id: entryData.id,
              player_id: p1Id,
              position: 1,
              is_primary_contact: true,
            });
            let ep2Err: { message: string } | null = null;
            if (p2Id) {
              const res2 = await supabase.from('entry_players').insert({
                entry_id: entryData.id,
                player_id: p2Id,
                position: 2,
                is_primary_contact: false,
              });
              ep2Err = res2.error;
            }
            if ((ep1Err || ep2Err) && !row.teamName?.trim()) {
              const fallbackLabel = [
                `${row.player1FirstName} ${row.player1LastName}`.trim(),
                row.player2FirstName
                  ? `${row.player2FirstName} ${row.player2LastName}`.trim()
                  : '',
              ]
                .filter(Boolean)
                .join(' / ');
              if (fallbackLabel) {
                await supabase
                  .from('entries')
                  .update({ team_name: fallbackLabel })
                  .eq('id', entryData.id);
              }
            }
            importedCount++;
          }
        }
      }

      await supabase.from('player_import_rows').insert({
        import_id: impRecord.id,
        row_number: row.rowNumber,
        raw_data: row.rawData,
        parsed_data: {
          categoryName: row.categoryName,
          divisionName: row.divisionName,
          ageBracketName: row.ageBracketName,
          player1: `${row.player1FirstName} ${row.player1LastName}`,
          player2: row.player2FirstName ? `${row.player2FirstName} ${row.player2LastName}` : null,
        },
        validation_status: row.validationStatus,
        validation_errors: row.validationErrors,
        matched_player_id: row.matchedPlayer1Id ?? null,
        action: row.action,
        resulting_entry_id: resultingEntryId,
      });
    }

    await supabase
      .from('player_imports')
      .update({
        status: invalidCount > 0 ? 'Completed with Errors' : 'Completed',
        imported_rows: importedCount,
      })
      .eq('id', impRecord.id);

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'EXCEL_IMPORT_CONFIRMED',
      entityType: 'player_imports',
      entityId: impRecord.id,
      newData: { file_name: importFileName, imported: importedCount, skipped: invalidCount },
    });

    setImportSummary(
      `Imported ${importedCount} entries from ${importFileName}. ${invalidCount} rows skipped or require manual review.`
    );
    setPreviewRows([]);
    setImportFileName('');
    setImportFileHash('');
    setImporting(false);
    await refreshActiveTournament();
  };

  const handleManualAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualEventId || !manualP1First.trim() || !manualP1Last.trim()) return;
    const ev = events.find((x) => x.id === manualEventId);
    const isDoubles = ev?.category?.play_type === 'Doubles';
    if (isDoubles && (!manualP2First.trim() || !manualP2Last.trim())) {
      setErrorMsg('This event is Doubles and requires Player 2.');
      return;
    }

    const { data: p1 } = await supabase
      .from('players')
      .insert({
        first_name: manualP1First.trim(),
        last_name: manualP1Last.trim(),
        display_name: `${manualP1First.trim()[0]}. ${manualP1Last.trim()}`,
        status: 'Active',
      })
      .select('id')
      .single();

    let p2Id: string | null = null;
    if (isDoubles) {
      const { data: p2 } = await supabase
        .from('players')
        .insert({
          first_name: manualP2First.trim(),
          last_name: manualP2Last.trim(),
          display_name: `${manualP2First.trim()[0]}. ${manualP2Last.trim()}`,
          status: 'Active',
        })
        .select('id')
        .single();
      p2Id = p2?.id ?? null;
    }

    if (p1?.id) {
      const { data: ent } = await supabase
        .from('entries')
        .insert({
          tournament_id: activeTournament.id,
          event_id: manualEventId,
          reference_code: `ENT-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
          team_name: manualTeamName.trim() || null,
          status: 'Approved',
          source: 'Admin',
        })
        .select('id')
        .single();

      if (ent?.id) {
        const { error: ep1Err } = await supabase.from('entry_players').insert({
          entry_id: ent.id,
          player_id: p1.id,
          position: 1,
          is_primary_contact: true,
        });
        let ep2Err: { message: string } | null = null;
        if (p2Id) {
          const res2 = await supabase.from('entry_players').insert({
            entry_id: ent.id,
            player_id: p2Id,
            position: 2,
            is_primary_contact: false,
          });
          ep2Err = res2.error;
        }
        if ((ep1Err || ep2Err) && !manualTeamName.trim()) {
          const fallbackLabel = [
            `${manualP1First.trim()} ${manualP1Last.trim()}`.trim(),
            isDoubles ? `${manualP2First.trim()} ${manualP2Last.trim()}`.trim() : '',
          ]
            .filter(Boolean)
            .join(' / ');
          if (fallbackLabel) {
            await supabase.from('entries').update({ team_name: fallbackLabel }).eq('id', ent.id);
          }
        }
      }
    }

    setManualP1First('');
    setManualP1Last('');
    setManualP2First('');
    setManualP2Last('');
    setManualTeamName('');
    setErrorMsg(null);
    await refreshActiveTournament();
  };

  const openEditEntry = (ent: HydratedEntry) => {
    setEditingEntry(ent);
    setEditEventId(ent.event_id);
    setEditTeamName(ent.team_name ?? '');
    setEditPartnerId(ent.players[1]?.id ?? '');
    setEditSeed(ent.seed ? String(ent.seed) : '');
  };

  const saveEditEntry = async () => {
    if (!editingEntry) return;
    const prevEventId = editingEntry.event_id;

    await supabase
      .from('entries')
      .update({
        event_id: editEventId,
        team_name: editTeamName.trim() || null,
        seed: editSeed ? parseInt(editSeed, 10) : null,
        admin_remarks: 'Modified after initial registration — lineup/schedule flagged for review.',
      })
      .eq('id', editingEntry.id);

    if (editPartnerId && editingEntry.players[1]?.id !== editPartnerId) {
      if (editingEntry.players[1]?.id) {
        await supabase
          .from('entry_players')
          .update({ player_id: editPartnerId })
          .eq('entry_id', editingEntry.id)
          .eq('position', 2);
      } else {
        await supabase.from('entry_players').insert({
          entry_id: editingEntry.id,
          player_id: editPartnerId,
          position: 2,
          is_primary_contact: false,
        });
      }
    }

    const affectedEventIds = Array.from(new Set([prevEventId, editEventId]));
    await supabase
      .from('events')
      .update({ status: 'Setup' })
      .in('id', affectedEventIds);

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'EDIT_ENTRY_FLAGGED_REVIEW',
      entityType: 'entries',
      entityId: editingEntry.id,
      previousData: { event_id: prevEventId },
      newData: { event_id: editEventId, partner_id: editPartnerId || null },
    });

    setEditingEntry(null);
    setImportSummary('Entry updated. Affected draws and schedules have been flagged for review.');
    await refreshActiveTournament();
  };

  const deleteEntry = async (ent: HydratedEntry) => {
    setErrorMsg(null);
    setImportSummary(null);

    const { count: matchRefCount } = await supabase
      .from('match_participants')
      .select('id', { count: 'exact', head: true })
      .eq('entry_id', ent.id);

    if ((matchRefCount ?? 0) > 0) {
      setErrorMsg(
        `Cannot delete "${ent.label}" because it is assigned to generated matches. Regenerate draws for that event first.`
      );
      return;
    }

    await supabase.from('pool_entries').delete().eq('entry_id', ent.id);
    await supabase.from('entry_players').delete().eq('entry_id', ent.id);
    const { error } = await supabase.from('entries').delete().eq('id', ent.id);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    await supabase.from('events').update({ status: 'Setup' }).eq('id', ent.event_id);

    await logActivity({
      tournamentId: activeTournament.id,
      actorUserId: profile?.id,
      action: 'DELETE_ENTRY',
      entityType: 'entries',
      entityId: ent.id,
      previousData: { label: ent.label, event_id: ent.event_id },
    });

    setImportSummary(`Removed entry "${ent.label}".`);
    await refreshActiveTournament();
  };

  return (
    <div className="space-y-6">
      {/* Excel Import Card */}
      <div className="rounded-[28px] bg-[#E4FFE6] p-7 border border-[#CBE9D3] space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="label-caps text-[#127475]">Bulk Roster</div>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] mt-1">
              Excel roster &amp; <span className="font-serif-accent">pairs</span> import
            </h2>
            <p className="text-xs text-[#565A70] mt-1">
              Download the tournament template, upload your spreadsheet, fix flagged errors inline,
              and confirm import.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => downloadPlayerImportTemplate(activeTournament.name, events)}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-[#272838] bg-white px-5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Download Excel Template
            </button>
            <label className="inline-flex h-11 items-center gap-2 rounded-full bg-[#E4FF1A] px-6 text-xs font-semibold text-[#272838] cursor-pointer">
              <Upload className="h-4 w-4" />
              <span>Upload .XLSX / .CSV</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              disabled={
                importing ||
                (previewRows.length === 0 && !importFileName && !errorMsg && !importSummary)
              }
              onClick={handleClearImport}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-[#CBE9D3] bg-white px-5 text-xs font-semibold text-[#272838] hover:border-red-300 hover:text-red-600 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <X className="h-4 w-4" />
              Clear Import
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-[18px] bg-red-50 border border-red-200 px-4 py-3 text-xs font-semibold text-red-700">
            {errorMsg}
          </div>
        )}

        {importSummary && (
          <div className="rounded-[18px] bg-white border border-[#CBE9D3] px-4 py-3 text-xs font-semibold text-[#127475] flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{importSummary}</span>
          </div>
        )}

        {previewRows.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>
                Previewing {previewRows.length} rows from {importFileName}
              </span>
              <button
                type="button"
                disabled={importing}
                onClick={confirmImport}
                className="h-10 rounded-full bg-[#272838] px-6 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
              >
                {importing ? 'Importing...' : 'Confirm & Commit Valid Rows'}
              </button>
            </div>

            <div className="overflow-x-auto rounded-[18px] border border-[#CBE9D3] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#272838] text-white label-caps">
                  <tr>
                    <th className="p-3">Row</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Category</th>
                    <th className="p-3">Division</th>
                    <th className="p-3">Bracket</th>
                    <th className="p-3">Player 1</th>
                    <th className="p-3">Player 2</th>
                    <th className="p-3">Issues</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBE9D3]">
                  {previewRows.map((row, idx) => (
                    <tr key={row.rowNumber}>
                      <td className="p-3 font-mono-num">{row.rowNumber}</td>
                      <td className="p-3 font-semibold">
                        <span
                          className={
                            row.validationStatus === 'Valid'
                              ? 'text-[#127475]'
                              : row.validationStatus === 'Warning'
                                ? 'text-amber-700'
                                : 'text-red-600'
                          }
                        >
                          {row.validationStatus}
                        </span>
                      </td>
                      <td className="p-2">
                        <input
                          value={row.categoryName}
                          onChange={(e) => updatePreviewRowField(idx, 'categoryName', e.target.value)}
                          className="h-8 w-28 rounded-full border border-[#CBE9D3] px-3 text-xs"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          value={row.divisionName}
                          onChange={(e) => updatePreviewRowField(idx, 'divisionName', e.target.value)}
                          className="h-8 w-24 rounded-full border border-[#CBE9D3] px-3 text-xs"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          value={row.ageBracketName}
                          onChange={(e) =>
                            updatePreviewRowField(idx, 'ageBracketName', e.target.value)
                          }
                          className="h-8 w-20 rounded-full border border-[#CBE9D3] px-3 text-xs"
                        />
                      </td>
                      <td className="p-2">
                        <div className="flex gap-1">
                          <input
                            value={row.player1FirstName}
                            onChange={(e) =>
                              updatePreviewRowField(idx, 'player1FirstName', e.target.value)
                            }
                            className="h-8 w-20 rounded-full border border-[#CBE9D3] px-2.5 text-xs"
                          />
                          <input
                            value={row.player1LastName}
                            onChange={(e) =>
                              updatePreviewRowField(idx, 'player1LastName', e.target.value)
                            }
                            className="h-8 w-20 rounded-full border border-[#CBE9D3] px-2.5 text-xs"
                          />
                        </div>
                      </td>
                      <td className="p-2">
                        <div className="flex gap-1">
                          <input
                            value={row.player2FirstName}
                            onChange={(e) =>
                              updatePreviewRowField(idx, 'player2FirstName', e.target.value)
                            }
                            className="h-8 w-20 rounded-full border border-[#CBE9D3] px-2.5 text-xs"
                          />
                          <input
                            value={row.player2LastName}
                            onChange={(e) =>
                              updatePreviewRowField(idx, 'player2LastName', e.target.value)
                            }
                            className="h-8 w-20 rounded-full border border-[#CBE9D3] px-2.5 text-xs"
                          />
                        </div>
                      </td>
                      <td className="p-3 text-red-600 max-w-xs">
                        {row.validationErrors.join(' ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Quick Add Entry */}
      <form
        onSubmit={handleManualAddEntry}
        className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-5"
      >
        <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
          Add player or <span className="font-serif-accent">doubles</span> entry
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <select
            value={manualEventId}
            onChange={(e) => setManualEventId(e.target.value)}
            className="lg:col-span-2 h-10 rounded-full border border-[#CBE9D3] px-4 text-xs bg-white"
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={manualP1First}
            onChange={(e) => setManualP1First(e.target.value)}
            placeholder="P1 First Name"
            className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs"
          />
          <input
            type="text"
            required
            value={manualP1Last}
            onChange={(e) => setManualP1Last(e.target.value)}
            placeholder="P1 Last Name"
            className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs"
          />
          <input
            type="text"
            value={manualP2First}
            onChange={(e) => setManualP2First(e.target.value)}
            placeholder="P2 First (Doubles)"
            className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs"
          />
          <input
            type="text"
            value={manualP2Last}
            onChange={(e) => setManualP2Last(e.target.value)}
            placeholder="P2 Last (Doubles)"
            className="h-10 rounded-full border border-[#CBE9D3] px-4 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={manualTeamName}
            onChange={(e) => setManualTeamName(e.target.value)}
            placeholder="Optional Team Name"
            className="h-10 w-64 rounded-full border border-[#CBE9D3] px-4 text-xs"
          />
          <button
            type="submit"
            className="h-10 rounded-full bg-[#272838] px-6 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
          >
            Add Approved Entry
          </button>
        </div>
      </form>

      {/* Active Entries & Partner/Event Editor */}
      <div className="rounded-[28px] bg-white p-7 border border-[#CBE9D3] space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
            Registered entries <span className="font-serif-accent">({entries.length})</span>
          </h3>
          <span className="label-caps text-[#565A70]">Roster Ledger</span>
        </div>
        <div className="overflow-x-auto rounded-[18px] border border-[#CBE9D3]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#E4FFE6]/60 border-b border-[#CBE9D3] label-caps text-[#565A70]">
              <tr>
                <th className="py-3 px-4">Ref</th>
                <th className="py-3 px-3">Pair / Player</th>
                <th className="py-3 px-3">Event</th>
                <th className="py-3 px-3">Seed</th>
                <th className="py-3 px-3">Source</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBE9D3]">
              {entries.map((ent) => {
                const ev = events.find((x) => x.id === ent.event_id);
                return (
                  <tr key={ent.id}>
                    <td className="py-3 px-4 font-mono-num font-semibold">{ent.reference_code}</td>
                    <td className="py-3 px-3 font-semibold">{ent.label}</td>
                    <td className="py-3 px-3">{ev?.label ?? 'Unassigned'}</td>
                    <td className="py-3 px-3 font-mono-num">{ent.seed ?? '—'}</td>
                    <td className="py-3 px-3 text-[#565A70]">{ent.source}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => openEditEntry(ent)}
                          className="inline-flex items-center gap-1 font-semibold text-[#127475] hover:underline cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Reassign
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteEntry(ent)}
                          className="inline-flex items-center gap-1 font-semibold text-red-600 hover:underline cursor-pointer"
                          title="Delete entry"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Import History */}
      {importHistory.length > 0 && (
        <div className="rounded-[24px] bg-[#272838] text-white p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileSpreadsheet className="h-4 w-4 text-[#E4FF1A]" />
            <span>Import History</span>
          </div>
          <div className="divide-y divide-[#3B3C55] text-xs">
            {importHistory.map((imp) => (
              <div key={imp.id} className="py-2.5 flex flex-wrap justify-between gap-2">
                <span className="font-medium">{imp.file_name}</span>
                <span className="font-mono-num text-[#B1E4E3]">
                  {imp.imported_rows}/{imp.total_rows} imported · {imp.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Reassign Event / Partner Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[28px] bg-white p-7 space-y-4 border border-[#CBE9D3]">
            <div className="flex items-center gap-2 text-amber-700 text-xs font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Changing event or partner flags affected draws &amp; schedules for review.</span>
            </div>
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Edit entry: {editingEntry.label}
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">Reassign Event</label>
                <select
                  value={editEventId}
                  onChange={(e) => setEditEventId(e.target.value)}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 bg-white"
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block label-caps text-[#565A70] mb-1.5">
                  Replace Doubles Partner
                </label>
                <select
                  value={editPartnerId}
                  onChange={(e) => setEditPartnerId(e.target.value)}
                  className="h-10 w-full rounded-full border border-[#CBE9D3] px-4 bg-white"
                >
                  <option value="">Keep / None</option>
                  {players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.first_name} {p.last_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Team Name</label>
                  <input
                    type="text"
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                  />
                </div>
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">Seed</label>
                  <input
                    type="number"
                    value={editSeed}
                    onChange={(e) => setEditSeed(e.target.value)}
                    className="h-10 w-full rounded-full border border-[#CBE9D3] px-4"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="h-10 rounded-full border border-[#CBE9D3] px-5 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveEditEntry}
                className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer"
              >
                Save &amp; Flag Draws
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
