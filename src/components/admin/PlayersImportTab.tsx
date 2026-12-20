import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  Edit3,
  FileSpreadsheet,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTournament } from '../../contexts/TournamentContext';
import {
  downloadPlayerImportTemplate,
  exportPlayersList,
  parseExcelImportFile,
  validateParsedRow,
  type ParsedImportRow,
} from '../../lib/excelImport';
import { getEventSurfaceColors } from '../../lib/tournamentEngine';
import { supabase } from '../../lib/supabase';
import type { Category, HydratedEntry, HydratedEvent, PlayerImport } from '../../types/database';
import { EntryPlayers } from '../MatchupDisplay';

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
    notifyRosterUpdated,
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
  const [editPlayersDraft, setEditPlayersDraft] = useState<
    Array<{
      id: string;
      firstName: string;
      middleName: string;
      lastName: string;
      originalFirst: string;
      originalMiddle: string;
      originalLast: string;
      originalDisplay: string;
    }>
  >([]);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Quick manual entry form
  const [manualEventId, setManualEventId] = useState('');
  const [manualP1First, setManualP1First] = useState('');
  const [manualP1Last, setManualP1Last] = useState('');
  const [manualP2First, setManualP2First] = useState('');
  const [manualP2Last, setManualP2Last] = useState('');
  const [manualTeamName, setManualTeamName] = useState('');

  // Roster organization filters
  const [rosterCatFilter, setRosterCatFilter] = useState<string>('all');
  const [rosterDivFilter, setRosterDivFilter] = useState<string>('all');
  const [rosterSearch, setRosterSearch] = useState('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!manualEventId && events[0]) setManualEventId(events[0].id);
  }, [events, manualEventId]);

  const activeTournamentId = activeTournament?.id ?? null;

  useEffect(() => {
    if (!activeTournamentId) return;
    supabase
      .from('player_imports')
      .select('id,tournament_id,file_name,status,total_rows,valid_rows,invalid_rows,imported_rows,skipped_rows,created_at')
      .eq('tournament_id', activeTournamentId)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        setImportHistory((data as PlayerImport[]) ?? []);
      });
  }, [activeTournamentId, importSummary]);

  const eventMap = useMemo(() => new Map(events.map((ev) => [ev.id, ev])), [events]);

  const filteredRosterEntries = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return entries.filter((ent) => {
      const ev = eventMap.get(ent.event_id);
      if (rosterCatFilter !== 'all' && ev?.category_id !== rosterCatFilter) return false;
      if (rosterDivFilter !== 'all' && ev?.division_id !== rosterDivFilter) return false;
      if (q) {
        const playerNames = ent.players
          .map((p) => `${p.first_name} ${p.middle_name ?? ''} ${p.last_name} ${p.display_name}`)
          .join(' ')
          .toLowerCase();
        const hay = `${ent.reference_code} ${ent.label} ${ent.team_name ?? ''} ${playerNames} ${ev?.label ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, eventMap, rosterCatFilter, rosterDivFilter, rosterSearch]);

  const organizedRoster = useMemo(() => {
    interface DivisionBucket {
      event: HydratedEvent | null;
      divisionName: string;
      bracketName?: string;
      color: string;
      entries: HydratedEntry[];
    }
    interface CategoryBucket {
      categoryId: string;
      category?: Category;
      categoryName: string;
      playSummary?: string;
      order: number;
      divisions: DivisionBucket[];
      totalEntries: number;
    }

    const catBuckets = new Map<string, CategoryBucket>();

    for (const ent of filteredRosterEntries) {
      const ev = eventMap.get(ent.event_id) ?? null;
      const catId = ev?.category_id ?? '__unassigned__';
      let catBucket = catBuckets.get(catId);
      if (!catBucket) {
        catBucket = {
          categoryId: catId,
          category: ev?.category,
          categoryName: ev?.category?.name ?? 'Unassigned',
          playSummary: ev?.category
            ? `${ev.category.play_type} · ${ev.category.gender_rule}`
            : undefined,
          order: ev?.category?.display_order ?? 9999,
          divisions: [],
          totalEntries: 0,
        };
        catBuckets.set(catId, catBucket);
      }

      const divKey = ev?.id ?? '__unassigned_ev__';
      let divBucket = catBucket.divisions.find(
        (d) => (d.event?.id ?? '__unassigned_ev__') === divKey
      );
      if (!divBucket) {
        divBucket = {
          event: ev,
          divisionName: ev?.division?.name ?? 'General',
          bracketName: ev?.age_bracket?.name,
          color: ev?.calendar_color || '#0EA5E9',
          entries: [],
        };
        catBucket.divisions.push(divBucket);
      }
      divBucket.entries.push(ent);
      catBucket.totalEntries++;
    }

    const sortedCategories = Array.from(catBuckets.values()).sort(
      (a, b) => a.order - b.order || a.categoryName.localeCompare(b.categoryName)
    );

    for (const cat of sortedCategories) {
      cat.divisions.sort((a, b) => {
        const orderA = a.event?.division?.display_order ?? 9999;
        const orderB = b.event?.division?.display_order ?? 9999;
        if (orderA !== orderB) return orderA - orderB;
        return a.divisionName.localeCompare(b.divisionName);
      });
      for (const div of cat.divisions) {
        div.entries.sort((a, b) => {
          const seedA = a.seed ?? 9999;
          const seedB = b.seed ?? 9999;
          if (seedA !== seedB) return seedA - seedB;
          const nameA = a.players[0]
            ? `${a.players[0].first_name} ${a.players[0].last_name}`
            : a.label;
          const nameB = b.players[0]
            ? `${b.players[0].first_name} ${b.players[0].last_name}`
            : b.label;
          return nameA.localeCompare(nameB);
        });
      }
    }

    return sortedCategories;
  }, [filteredRosterEntries, eventMap]);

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
      .select('id')
      .single();

    if (impErr || !impRecord) {
      setErrorMsg(impErr?.message || 'Failed to initialize import record.');
      setImporting(false);
      return;
    }

    let importedCount = 0;

    const insertEntryPlayer = async (params: {
      entryId: string;
      playerId: string;
      position: number;
      isPrimaryContact: boolean;
    }) => {
      const payload = {
        entry_id: params.entryId,
        player_id: params.playerId,
        position: params.position,
        is_primary_contact: params.isPrimaryContact,
      };
      const { error } = await supabase.from('entry_players').insert(payload);
      if (error && error.code === '23502') {
        const retry = await supabase.from('entry_players').insert({
          ...payload,
          tournament_id: activeTournament.id,
        });
        return retry.error;
      }
      return error;
    };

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
            const ep1Err = await insertEntryPlayer({
              entryId: entryData.id,
              playerId: p1Id,
              position: 1,
              isPrimaryContact: true,
            });
            let ep2Err: { message: string } | null = null;
            if (p2Id) {
              ep2Err = await insertEntryPlayer({
                entryId: entryData.id,
                playerId: p2Id,
                position: 2,
                isPrimaryContact: false,
              });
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
        const ep1Payload = {
          entry_id: ent.id,
          player_id: p1.id,
          position: 1,
          is_primary_contact: true,
        };
        let { error: ep1Err } = await supabase.from('entry_players').insert(ep1Payload);
        if (ep1Err && ep1Err.code === '23502') {
          const r1 = await supabase.from('entry_players').insert({
            ...ep1Payload,
            tournament_id: activeTournament.id,
          });
          ep1Err = r1.error;
        }
        let ep2Err: { message: string } | null = null;
        if (p2Id) {
          const ep2Payload = {
            entry_id: ent.id,
            player_id: p2Id,
            position: 2,
            is_primary_contact: false,
          };
          const res2 = await supabase.from('entry_players').insert(ep2Payload);
          if (res2.error && res2.error.code === '23502') {
            const r2 = await supabase.from('entry_players').insert({
              ...ep2Payload,
              tournament_id: activeTournament.id,
            });
            ep2Err = r2.error;
          } else {
            ep2Err = res2.error;
          }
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
    setEditPlayersDraft(
      ent.players.map((p) => ({
        id: p.id,
        firstName: p.first_name ?? '',
        middleName: p.middle_name ?? '',
        lastName: p.last_name ?? '',
        originalFirst: p.first_name ?? '',
        originalMiddle: p.middle_name ?? '',
        originalLast: p.last_name ?? '',
        originalDisplay: p.display_name ?? '',
      }))
    );
    setEditModalError(null);
  };

  const saveEditEntry = async () => {
    if (!editingEntry || savingEdit) return;
    setEditModalError(null);

    const prevEventId = editingEntry.event_id;
    const prevPartnerId = editingEntry.players[1]?.id ?? '';
    const eventChanged = prevEventId !== editEventId;
    const partnerChanged = Boolean(editPartnerId) && prevPartnerId !== editPartnerId;
    const structuralChange = eventChanged || partnerChanged;

    // Validate edited player names (skip partner if it is being swapped out)
    const playersToUpdate = editPlayersDraft.filter((p, idx) => {
      if (idx === 1 && partnerChanged) return false;
      return (
        p.firstName.trim() !== p.originalFirst.trim() ||
        p.middleName.trim() !== p.originalMiddle.trim() ||
        p.lastName.trim() !== p.originalLast.trim()
      );
    });

    for (const p of playersToUpdate) {
      if (!p.firstName.trim() || !p.lastName.trim()) {
        setEditModalError('Each player must have both a first name and a last name.');
        return;
      }
    }

    setSavingEdit(true);
    try {
      // 1. Save any edited player names in the `players` table
      for (const p of playersToUpdate) {
        const fn = p.firstName.trim();
        const mn = p.middleName.trim();
        const ln = p.lastName.trim();
        const nextDisplayName = `${fn[0].toUpperCase()}. ${ln}`;
        const { data: updatedPlayer, error: playerErr } = await supabase
          .from('players')
          .update({
            first_name: fn,
            middle_name: mn || null,
            last_name: ln,
            display_name: nextDisplayName,
          })
          .eq('id', p.id)
          .select('id')
          .maybeSingle();

        if (playerErr) {
          setEditModalError(`Failed to update player name: ${playerErr.message}`);
          return;
        }
        if (!updatedPlayer) {
          setEditModalError('Could not update player name. Check your permissions and try again.');
          return;
        }
      }

      // 2. Compute team_name so edited player names are never masked by a stale auto-filled team_name
      const prevTeamTrimmed = (editingEntry.team_name ?? '').trim();
      const userEditedTeamName = editTeamName.trim() !== prevTeamTrimmed;
      let nextTeamName: string | null = editTeamName.trim() || null;

      if (!userEditedTeamName && playersToUpdate.length > 0 && prevTeamTrimmed) {
        const oldFullJoined = editingEntry.players
          .map((p) =>
            [p.first_name, p.middle_name, p.last_name]
              .filter((part) => Boolean(part && part.trim()))
              .join(' ')
              .trim()
          )
          .filter(Boolean)
          .join(' / ');
        const oldDisplayJoined = editingEntry.players
          .map((p) => p.display_name?.trim() || `${p.first_name} ${p.last_name}`.trim())
          .filter(Boolean)
          .join(' / ');
        const matchedOldAutoName =
          prevTeamTrimmed.toLowerCase() === oldFullJoined.toLowerCase() ||
          prevTeamTrimmed.toLowerCase() === oldDisplayJoined.toLowerCase();
        if (matchedOldAutoName) {
          nextTeamName = null;
        }
      }

      const entryPatch: Record<string, unknown> = {
        event_id: editEventId,
        team_name: nextTeamName,
        seed: editSeed ? parseInt(editSeed, 10) : null,
      };
      if (structuralChange) {
        entryPatch.admin_remarks =
          'Modified after initial registration — lineup/schedule flagged for review.';
      }

      const { data: updatedEntry, error: entryErr } = await supabase
        .from('entries')
        .update(entryPatch)
        .eq('id', editingEntry.id)
        .select('id')
        .maybeSingle();

      if (entryErr) {
        setEditModalError(`Failed to update entry: ${entryErr.message}`);
        return;
      }
      if (!updatedEntry) {
        setEditModalError('Could not update entry. Check your permissions and try again.');
        return;
      }

      if (partnerChanged) {
        if (editingEntry.players[1]?.id) {
          const { error: epUpdErr } = await supabase
            .from('entry_players')
            .update({ player_id: editPartnerId })
            .eq('entry_id', editingEntry.id)
            .eq('position', 2);
          if (epUpdErr) {
            setEditModalError(`Failed to update partner: ${epUpdErr.message}`);
            return;
          }
        } else {
          const partnerPayload = {
            entry_id: editingEntry.id,
            player_id: editPartnerId,
            position: 2,
            is_primary_contact: false,
          };
          const { error: partnerErr } = await supabase.from('entry_players').insert(partnerPayload);
          if (partnerErr && partnerErr.code === '23502') {
            const retryRes = await supabase.from('entry_players').insert({
              ...partnerPayload,
              tournament_id: activeTournament.id,
            });
            if (retryRes.error) {
              setEditModalError(`Failed to add partner: ${retryRes.error.message}`);
              return;
            }
          } else if (partnerErr) {
            setEditModalError(`Failed to add partner: ${partnerErr.message}`);
            return;
          }
        }
      }

      if (structuralChange) {
        const affectedEventIds = Array.from(new Set([prevEventId, editEventId]));
        await supabase.from('events').update({ status: 'Setup' }).in('id', affectedEventIds);
      }

      await logActivity({
        tournamentId: activeTournament.id,
        actorUserId: profile?.id,
        action: structuralChange ? 'EDIT_ENTRY_FLAGGED_REVIEW' : 'EDIT_ENTRY_NAME',
        entityType: 'entries',
        entityId: editingEntry.id,
        previousData: { event_id: prevEventId, team_name: editingEntry.team_name },
        newData: {
          event_id: editEventId,
          team_name: nextTeamName,
          partner_id: editPartnerId || null,
          updated_players: playersToUpdate.map((p) => ({
            id: p.id,
            first_name: p.firstName.trim(),
            last_name: p.lastName.trim(),
          })),
        },
      });

      notifyRosterUpdated();
      await refreshActiveTournament();
      setEditingEntry(null);
      setEditModalError(null);
      setImportSummary(
        structuralChange
          ? 'Entry updated. Affected draws and schedules have been flagged for review.'
          : 'Player/team name updated live across Schedule, Match Control, and Live Display.'
      );
    } finally {
      setSavingEdit(false);
    }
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

  const isRosterFiltered =
    rosterCatFilter !== 'all' || rosterDivFilter !== 'all' || Boolean(rosterSearch.trim());

  const handleExportPlayers = (format: 'xlsx' | 'csv') => {
    if (!activeTournament || filteredRosterEntries.length === 0) return;
    const summary = exportPlayersList(
      activeTournament.name,
      filteredRosterEntries,
      events,
      format,
      isRosterFiltered
    );
    setExportNotice(
      `Exported ${summary.uniquePlayers} unique ${summary.uniquePlayers === 1 ? 'player' : 'players'} (${summary.entryCount} ${summary.entryCount === 1 ? 'entry' : 'entries'}) to ${summary.fileName}.`
    );
  };

  return (
    <div className="space-y-4">
      {/* Excel Import Card */}
      <div className="rounded-[20px] bg-[#E4FFE6] p-4 sm:p-5 border border-[#CBE9D3] space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#272838]">
            Roster Import
          </h2>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#E4FF1A] px-4 text-xs font-semibold text-[#272838] cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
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
              onClick={() => downloadPlayerImportTemplate(activeTournament.name, events)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#272838] bg-white px-3.5 text-xs font-semibold text-[#272838] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Template
            </button>
            <button
              type="button"
              disabled={
                importing ||
                (previewRows.length === 0 && !importFileName && !errorMsg && !importSummary)
              }
              onClick={handleClearImport}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#CBE9D3] bg-white px-3 text-xs font-semibold text-[#272838] hover:border-red-300 hover:text-red-600 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              Clear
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
        className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-3.5"
      >
        <h3 className="font-display text-lg font-semibold tracking-[-0.02em]">Add Entry</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <select
            value={manualEventId}
            onChange={(e) => setManualEventId(e.target.value)}
            className="lg:col-span-2 h-9 rounded-[10px] border border-[#CBE9D3] px-3 text-xs bg-white"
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
            className="h-9 rounded-[10px] border border-[#CBE9D3] px-3 text-xs"
          />
          <input
            type="text"
            required
            value={manualP1Last}
            onChange={(e) => setManualP1Last(e.target.value)}
            placeholder="P1 Last Name"
            className="h-9 rounded-[10px] border border-[#CBE9D3] px-3 text-xs"
          />
          <input
            type="text"
            value={manualP2First}
            onChange={(e) => setManualP2First(e.target.value)}
            placeholder="P2 First (Doubles)"
            className="h-9 rounded-[10px] border border-[#CBE9D3] px-3 text-xs"
          />
          <input
            type="text"
            value={manualP2Last}
            onChange={(e) => setManualP2Last(e.target.value)}
            placeholder="P2 Last (Doubles)"
            className="h-9 rounded-[10px] border border-[#CBE9D3] px-3 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={manualTeamName}
            onChange={(e) => setManualTeamName(e.target.value)}
            placeholder="Optional Team Name"
            className="h-9 w-64 rounded-[10px] border border-[#CBE9D3] px-3 text-xs"
          />
          <button
            type="submit"
            className="h-9 rounded-[10px] bg-[#272838] px-4 text-xs font-semibold text-[#E4FF1A] cursor-pointer"
          >
            Add Entry
          </button>
        </div>
      </form>

      {/* Active Entries & Partner/Event Editor — Organized by Category & Division */}
      <div className="rounded-[20px] bg-white p-4 sm:p-5 border border-[#CBE9D3] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h3 className="font-display text-lg sm:text-xl font-semibold tracking-[-0.02em] text-[#272838]">
              Player Roster
            </h3>
            <span className="text-xs text-[#565A70] tabular-nums">
              {rosterCatFilter !== 'all' || rosterDivFilter !== 'all' || rosterSearch.trim()
                ? `${filteredRosterEntries.length} of ${entries.length} entries`
                : `${entries.length} entries`}{' '}
              across {organizedRoster.length}{' '}
              {organizedRoster.length === 1 ? 'category' : 'categories'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
              <input
                type="text"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="Search player or ref..."
                className="h-8 w-44 rounded-[9px] border border-[#CBE9D3] bg-[#F8FDF9] pl-8 pr-2.5 text-xs text-[#272838] placeholder:text-[#565A70]/70"
              />
            </div>

            <div className="relative">
              <select
                aria-label="Filter player roster by category"
                value={rosterCatFilter}
                onChange={(e) => setRosterCatFilter(e.target.value)}
                className="h-8 appearance-none rounded-[9px] border border-[#CBE9D3] bg-[#F8FDF9] pl-3 pr-8 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
              >
                <option value="all">All Categories ({categories.length})</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
            </div>

            <div className="relative">
              <select
                aria-label="Filter player roster by division"
                value={rosterDivFilter}
                onChange={(e) => setRosterDivFilter(e.target.value)}
                className="h-8 appearance-none rounded-[9px] border border-[#CBE9D3] bg-[#F8FDF9] pl-3 pr-8 text-xs font-semibold text-[#272838] hover:border-[#127475] cursor-pointer"
              >
                <option value="all">All Divisions ({divisions.length})</option>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#565A70]" />
            </div>

            {isRosterFiltered && (
              <button
                type="button"
                onClick={() => {
                  setRosterCatFilter('all');
                  setRosterDivFilter('all');
                  setRosterSearch('');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[#CBE9D3] bg-white px-2.5 text-xs font-semibold text-[#127475] hover:border-[#127475] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}

            <button
              type="button"
              disabled={filteredRosterEntries.length === 0}
              onClick={() => handleExportPlayers('xlsx')}
              title={
                isRosterFiltered
                  ? 'Export filtered player names & entries to Excel (.xlsx)'
                  : 'Export all player names & entries to Excel (.xlsx)'
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[#272838] px-3 text-xs font-semibold text-[#E4FF1A] hover:bg-[#1B1C28] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export .XLSX
            </button>

            <button
              type="button"
              disabled={filteredRosterEntries.length === 0}
              onClick={() => handleExportPlayers('csv')}
              title={
                isRosterFiltered
                  ? 'Export filtered player names to CSV'
                  : 'Export all player names to CSV'
              }
              className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[#272838] bg-white px-2.5 text-xs font-semibold text-[#272838] hover:bg-[#F8FDF9] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="h-3 w-3" />
              CSV
            </button>
          </div>
        </div>

        {exportNotice && (
          <div className="rounded-[12px] bg-[#E4FFE6]/75 border border-[#CBE9D3] px-3.5 py-2 text-xs font-semibold text-[#127475] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {exportNotice}
            </span>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              aria-label="Dismiss export notice"
              className="text-[#127475] hover:opacity-75 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Consistent Fun Event Color Key */}
        {events.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-b border-[#CBE9D3]/70 py-2 text-[11px]">
            {events
              .filter(
                (ev) =>
                  (rosterCatFilter === 'all' || ev.category_id === rosterCatFilter) &&
                  (rosterDivFilter === 'all' || ev.division_id === rosterDivFilter)
              )
              .map((ev) => (
                <span key={ev.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: ev.calendar_color }}
                  />
                  <span className="font-medium text-[#272838]">
                    {[ev.category?.name, ev.division?.name].filter(Boolean).join(' · ') ||
                      ev.label}
                  </span>
                </span>
              ))}
          </div>
        )}

        {organizedRoster.length === 0 ? (
          <div className="rounded-[14px] bg-[#F8FDF9] p-6 text-center text-xs text-[#565A70] border border-[#CBE9D3]">
            {entries.length === 0
              ? 'No players registered yet. Upload an Excel/CSV roster or add an entry above.'
              : 'No roster entries match the selected Category, Division, or search query.'}
          </div>
        ) : (
          <div className="space-y-5">
            {organizedRoster.map((catGroup) => (
              <div key={catGroup.categoryId} className="space-y-3">
                {/* Category Header */}
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#CBE9D3] pb-1.5">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h4 className="font-display text-base font-semibold tracking-[-0.02em] text-[#272838]">
                      {catGroup.categoryName}
                    </h4>
                    {catGroup.playSummary && (
                      <span className="text-[11px] font-medium text-[#565A70]">
                        {catGroup.playSummary}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-num text-[11px] font-semibold text-[#565A70]">
                    {catGroup.totalEntries} {catGroup.totalEntries === 1 ? 'entry' : 'entries'}
                  </span>
                </div>

                {/* Divisions inside this Category */}
                <div className="space-y-3">
                  {catGroup.divisions.map((divGroup) => {
                    const surface = getEventSurfaceColors(divGroup.color, false);
                    return (
                      <div
                        key={divGroup.event?.id ?? 'unassigned'}
                        className="relative overflow-hidden border bg-white"
                        style={{ borderColor: surface.borderColor }}
                      >
                        {/* Solid vertical color band matching Court Schedule iOS style */}
                        <div
                          className="absolute left-0 top-0 bottom-0 w-[4px]"
                          style={{ backgroundColor: surface.bandColor }}
                        />

                        {/* Division Banner */}
                        <div
                          className="pl-3.5 pr-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b"
                          style={{
                            backgroundColor: surface.backgroundColor,
                            borderColor: surface.borderColor,
                          }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: surface.bandColor }}
                            />
                            <span className="text-xs font-bold text-[#272838]">
                              {divGroup.divisionName}
                            </span>
                            {divGroup.bracketName && (
                              <span
                                className="text-[11px] font-semibold"
                                style={{ color: surface.accentTextColor }}
                              >
                                · {divGroup.bracketName}
                              </span>
                            )}
                          </div>
                          <span
                            className="font-mono-num text-[11px] font-semibold"
                            style={{ color: surface.accentTextColor }}
                          >
                            {divGroup.entries.length}{' '}
                            {divGroup.entries.length === 1 ? 'entry' : 'entries'}
                          </span>
                        </div>

                        {/* Division Entries Table */}
                        <div className="overflow-x-auto pl-1">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-[#CBE9D3]/70 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#565A70] bg-white">
                              <tr>
                                <th className="py-2 px-3">Ref</th>
                                <th className="py-2 px-3">Pair / Player</th>
                                <th className="py-2 px-3">Seed</th>
                                <th className="py-2 px-3">Source</th>
                                <th className="py-2 px-3 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#CBE9D3]/60">
                              {divGroup.entries.map((ent) => (
                                <tr key={ent.id} className="hover:bg-[#F8FDF9]/80">
                                  <td className="py-2 px-3 font-mono-num font-semibold text-[#272838]">
                                    {ent.reference_code}
                                  </td>
                                  <td className="py-2 px-3 font-semibold text-[#272838]">
                                    <EntryPlayers entry={ent} layout="stacked" preferFullName />
                                  </td>
                                  <td className="py-2 px-3 font-mono-num">
                                    {ent.seed ?? '—'}
                                  </td>
                                  <td className="py-2 px-3 text-[#565A70]">{ent.source}</td>
                                  <td className="py-2 px-3 text-right">
                                    <div className="inline-flex items-center gap-3">
                                      <button
                                        type="button"
                                        onClick={() => openEditEntry(ent)}
                                        className="inline-flex items-center gap-1 font-semibold text-[#127475] hover:underline cursor-pointer"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                        Edit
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
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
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

      {/* Edit Entry / Player Names / Partner Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[28px] bg-white p-7 space-y-4 border border-[#CBE9D3]">
            <div className="flex items-center gap-2 text-amber-700 text-xs font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Name edits sync live. Changing event or partner flags draws for review.</span>
            </div>
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em]">
              Edit entry: {editingEntry.label}
            </h3>
            {editModalError && (
              <div className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {editModalError}
              </div>
            )}
            <div className="space-y-3 text-xs">
              {editPlayersDraft.length > 0 && (
                <div className="space-y-2.5 rounded-[16px] border border-[#CBE9D3] bg-[#F8FDF9] p-3">
                  <div className="label-caps text-[#565A70]">Player Names</div>
                  {editPlayersDraft.map((p, idx) => (
                    <div key={p.id} className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#127475]">
                        Player {idx + 1}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={p.firstName}
                          onChange={(e) =>
                            setEditPlayersDraft((prev) =>
                              prev.map((row) =>
                                row.id === p.id ? { ...row, firstName: e.target.value } : row
                              )
                            )
                          }
                          placeholder="First name"
                          className="h-9 w-full rounded-full border border-[#CBE9D3] bg-white px-3.5"
                        />
                        <input
                          type="text"
                          value={p.lastName}
                          onChange={(e) =>
                            setEditPlayersDraft((prev) =>
                              prev.map((row) =>
                                row.id === p.id ? { ...row, lastName: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Last name"
                          className="h-9 w-full rounded-full border border-[#CBE9D3] bg-white px-3.5"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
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
                  <label className="block label-caps text-[#565A70] mb-1.5">
                    Team Name Override
                  </label>
                  <input
                    type="text"
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    placeholder="Optional custom label"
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
                disabled={savingEdit}
                onClick={() => {
                  setEditingEntry(null);
                  setEditModalError(null);
                }}
                className="h-10 rounded-full border border-[#CBE9D3] px-5 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={saveEditEntry}
                className="h-10 rounded-full bg-[#E4FF1A] px-5 text-xs font-semibold text-[#272838] cursor-pointer disabled:opacity-50"
              >
                {savingEdit
                  ? 'Saving…'
                  : editEventId !== editingEntry.event_id ||
                      (Boolean(editPartnerId) &&
                        editPartnerId !== (editingEntry.players[1]?.id ?? ''))
                    ? 'Save & Flag Draws'
                    : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
