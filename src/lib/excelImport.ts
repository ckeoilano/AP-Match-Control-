import * as XLSX from 'xlsx';
import type { AgeBracket, Category, Division, HydratedEvent, Player } from '../types/database';

export interface ParsedImportRow {
  rowNumber: number;
  rawData: Record<string, string>;
  categoryName: string;
  divisionName: string;
  ageBracketName: string;
  teamName: string;
  seed: string;
  player1FirstName: string;
  player1LastName: string;
  player1DisplayName: string;
  player1Email: string;
  player1Phone: string;
  player1Dob: string;
  player1Gender: string;
  player2FirstName: string;
  player2LastName: string;
  player2DisplayName: string;
  player2Email: string;
  player2Phone: string;
  player2Dob: string;
  player2Gender: string;
  validationStatus: 'Valid' | 'Invalid' | 'Duplicate' | 'Warning';
  validationErrors: string[];
  matchedEventId?: string;
  matchedPlayer1Id?: string;
  matchedPlayer2Id?: string;
  action: 'Create' | 'Update' | 'Skip' | 'Review';
}

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function sanitizeCellString(val: unknown): string {
  const s = String(val ?? '').trim();
  if (FORMULA_PREFIX.test(s)) {
    return s.replace(/^[=+\-@\t\r]+/, '').trim();
  }
  return s;
}

export function downloadPlayerImportTemplate(
  tournamentName: string,
  events: HydratedEvent[]
): void {
  const sampleEvent = events[0];
  const sampleCategory = sampleEvent?.category?.name ?? 'Mixed Doubles';
  const sampleDivision = sampleEvent?.division?.name ?? 'Intermediate';
  const sampleBracket = sampleEvent?.age_bracket?.name ?? '18+';

  const templateRows = [
    {
      Category: sampleCategory,
      Division: sampleDivision,
      AgeBracket: sampleBracket,
      TeamName: 'Manila Dinkers',
      Seed: 1,
      Player1_FirstName: 'Marco',
      Player1_LastName: 'Reyes',
      Player1_DisplayName: 'M. Reyes',
      Player1_Email: 'marco.reyes@example.com',
      Player1_Phone: '+63 917 555 0101',
      Player1_DOB: '1994-05-14',
      Player1_Gender: 'Male',
      Player2_FirstName: 'Camille',
      Player2_LastName: 'Santos',
      Player2_DisplayName: 'C. Santos',
      Player2_Email: 'camille.santos@example.com',
      Player2_Phone: '+63 917 555 0102',
      Player2_DOB: '1996-09-22',
      Player2_Gender: 'Female',
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(templateRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Entries');

  const eventsRef = events.map((ev) => ({
    Category: ev.category?.name ?? '',
    PlayType: ev.category?.play_type ?? '',
    GenderRule: ev.category?.gender_rule ?? '',
    Division: ev.division?.name ?? '',
    AgeBracket: ev.age_bracket?.name ?? '',
    MinAge: ev.age_bracket?.min_age ?? '',
    MaxAge: ev.age_bracket?.max_age ?? '',
  }));

  const wsRef = XLSX.utils.json_to_sheet(
    eventsRef.length > 0
      ? eventsRef
      : [{ Category: 'Mixed Doubles', PlayType: 'Doubles', GenderRule: 'Mixed', Division: 'Intermediate', AgeBracket: '18+' }]
  );
  XLSX.utils.book_append_sheet(wb, wsRef, 'Valid_Events');

  const safeSlug = tournamentName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'tournament';
  XLSX.writeFile(wb, `${safeSlug}-player-import-template.xlsx`);
}

function computeAge(dobStr: string, refDateStr?: string | null): number | null {
  if (!dobStr) return null;
  const dob = new Date(dobStr);
  if (Number.isNaN(dob.getTime())) return null;
  const ref = refDateStr ? new Date(refDateStr) : new Date();
  let age = ref.getFullYear() - dob.getFullYear();
  const m = ref.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < dob.getDate())) age--;
  return age;
}

export function validateParsedRow(
  row: ParsedImportRow,
  context: {
    events: HydratedEvent[];
    categories: Category[];
    divisions: Division[];
    ageBrackets: AgeBracket[];
    existingPlayers: Player[];
    seenPlayerKeysInFile: Set<string>;
  }
): ParsedImportRow {
  const errors: string[] = [];
  let isDuplicate = false;

  const matchedEvent = context.events.find(
    (ev) =>
      ev.category?.name.toLowerCase() === row.categoryName.toLowerCase() &&
      ev.division?.name.toLowerCase() === row.divisionName.toLowerCase() &&
      ev.age_bracket?.name.toLowerCase() === row.ageBracketName.toLowerCase()
  );

  if (!row.categoryName || !row.divisionName || !row.ageBracketName) {
    errors.push('Missing category, division, or age bracket.');
  } else if (!matchedEvent) {
    errors.push(
      `Invalid event combination: ${row.categoryName} / ${row.divisionName} / ${row.ageBracketName}`
    );
  }

  if (!row.player1FirstName || !row.player1LastName) {
    errors.push('Player 1 first and last name are required.');
  }

  const isDoubles = matchedEvent?.category?.play_type === 'Doubles';
  if (isDoubles && (!row.player2FirstName || !row.player2LastName)) {
    errors.push('Doubles category requires Player 2 first and last name.');
  }

  // Age eligibility check
  if (matchedEvent?.age_bracket) {
    const { min_age, max_age, age_reference_date } = matchedEvent.age_bracket;
    if (row.player1Dob) {
      const age1 = computeAge(row.player1Dob, age_reference_date);
      if (age1 !== null) {
        if (min_age && age1 < min_age) errors.push(`Player 1 age (${age1}) below minimum (${min_age}).`);
        if (max_age && age1 > max_age) errors.push(`Player 1 age (${age1}) exceeds maximum (${max_age}).`);
      }
    }
    if (isDoubles && row.player2Dob) {
      const age2 = computeAge(row.player2Dob, age_reference_date);
      if (age2 !== null) {
        if (min_age && age2 < min_age) errors.push(`Player 2 age (${age2}) below minimum (${min_age}).`);
        if (max_age && age2 > max_age) errors.push(`Player 2 age (${age2}) exceeds maximum (${max_age}).`);
      }
    }
  }

  // Duplicate detection within file for same event
  const key1 = `${matchedEvent?.id ?? 'none'}|${row.player1FirstName.toLowerCase()}|${row.player1LastName.toLowerCase()}`;
  if (row.player1FirstName && row.player1LastName) {
    if (context.seenPlayerKeysInFile.has(key1)) {
      isDuplicate = true;
      errors.push(`Duplicate entry in file for ${row.player1FirstName} ${row.player1LastName} in this event.`);
    } else {
      context.seenPlayerKeysInFile.add(key1);
    }
  }

  // Match against existing players
  const matchP1 = context.existingPlayers.find(
    (p) =>
      p.first_name.toLowerCase() === row.player1FirstName.toLowerCase() &&
      p.last_name.toLowerCase() === row.player1LastName.toLowerCase()
  );
  const matchP2 =
    isDoubles && row.player2FirstName && row.player2LastName
      ? context.existingPlayers.find(
          (p) =>
            p.first_name.toLowerCase() === row.player2FirstName.toLowerCase() &&
            p.last_name.toLowerCase() === row.player2LastName.toLowerCase()
        )
      : undefined;

  let status: ParsedImportRow['validationStatus'] = 'Valid';
  let action: ParsedImportRow['action'] = 'Create';
  if (isDuplicate) {
    status = 'Duplicate';
    action = 'Review';
  } else if (errors.length > 0) {
    status = 'Invalid';
    action = 'Review';
  } else if (matchP1 || matchP2) {
    status = 'Warning';
    action = 'Create';
  }

  return {
    ...row,
    validationStatus: status,
    validationErrors: errors,
    matchedEventId: matchedEvent?.id,
    matchedPlayer1Id: matchP1?.id,
    matchedPlayer2Id: matchP2?.id,
    action,
  };
}

export async function parseExcelImportFile(
  file: File,
  context: {
    events: HydratedEvent[];
    categories: Category[];
    divisions: Division[];
    ageBrackets: AgeBracket[];
    existingPlayers: Player[];
  }
): Promise<{ rows: ParsedImportRow[]; fileHash: string }> {
  const MAX_SIZE_BYTES = 5 * 1024 * 1024;
  if (file.size > MAX_SIZE_BYTES) {
    throw new Error('Spreadsheet exceeds the 5MB safety limit.');
  }

  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls') && !lowerName.endsWith('.csv')) {
    throw new Error('Only .xlsx, .xls, and .csv spreadsheets are supported.');
  }

  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const fileHash = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const seenPlayerKeysInFile = new Set<string>();
  const rows: ParsedImportRow[] = jsonRows.map((raw, idx) => {
    const cleanRaw: Record<string, string> = {};
    Object.entries(raw).forEach(([k, v]) => {
      cleanRaw[k] = sanitizeCellString(v);
    });

    const p1First = cleanRaw.Player1_FirstName || cleanRaw.FirstName || '';
    const p1Last = cleanRaw.Player1_LastName || cleanRaw.LastName || '';
    const p2First = cleanRaw.Player2_FirstName || '';
    const p2Last = cleanRaw.Player2_LastName || '';

    const draft: ParsedImportRow = {
      rowNumber: idx + 2,
      rawData: cleanRaw,
      categoryName: cleanRaw.Category || '',
      divisionName: cleanRaw.Division || '',
      ageBracketName: cleanRaw.AgeBracket || '',
      teamName: cleanRaw.TeamName || '',
      seed: cleanRaw.Seed || '',
      player1FirstName: p1First,
      player1LastName: p1Last,
      player1DisplayName:
        cleanRaw.Player1_DisplayName || (p1First && p1Last ? `${p1First[0]}. ${p1Last}` : ''),
      player1Email: cleanRaw.Player1_Email || '',
      player1Phone: cleanRaw.Player1_Phone || '',
      player1Dob: cleanRaw.Player1_DOB || '',
      player1Gender: cleanRaw.Player1_Gender || '',
      player2FirstName: p2First,
      player2LastName: p2Last,
      player2DisplayName:
        cleanRaw.Player2_DisplayName || (p2First && p2Last ? `${p2First[0]}. ${p2Last}` : ''),
      player2Email: cleanRaw.Player2_Email || '',
      player2Phone: cleanRaw.Player2_Phone || '',
      player2Dob: cleanRaw.Player2_DOB || '',
      player2Gender: cleanRaw.Player2_Gender || '',
      validationStatus: 'Valid',
      validationErrors: [],
      action: 'Create',
    };

    return validateParsedRow(draft, { ...context, seenPlayerKeysInFile });
  });

  return { rows, fileHash };
}
