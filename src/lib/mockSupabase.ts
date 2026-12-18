// In-memory + localStorage-backed Supabase client mock for AI Studio runtime
// Used automatically when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not configured.

type Row = Record<string, unknown>;

const DB_STORAGE_KEY = 'rallypoint_local_db_v1';
const AUTH_STORAGE_KEY = 'rallypoint_local_auth_v1';

interface MockUser {
  id: string;
  email: string;
  user_metadata: { full_name?: string };
  created_at: string;
}

interface MockSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: MockUser;
}

type AuthListener = (event: string, session: MockSession | null) => void;

interface ChannelListener {
  type: string;
  event: string;
  table?: string;
  filter?: string;
  callback: (payload: unknown) => void;
}

interface MockChannel {
  name: string;
  selfBroadcast: boolean;
  listeners: ChannelListener[];
  on: (
    type: string,
    opts: { event: string; schema?: string; table?: string; filter?: string },
    cb: (payload: unknown) => void
  ) => MockChannel;
  send: (msg: { type: string; event: string; payload?: unknown }) => Promise<'ok'>;
  subscribe: (cb?: (status: string) => void) => MockChannel;
}

function nowIso(): string {
  return new Date().toISOString();
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function createSeedDatabase(): Record<string, Row[]> {
  const ts = nowIso();
  const today = todayDate();
  const tid = '11111111-1111-4111-8111-111111111111';

  const catMdId = '22222222-2222-4222-8222-222222222201';
  const catWdId = '22222222-2222-4222-8222-222222222202';
  const catMxId = '22222222-2222-4222-8222-222222222203';

  const divOpenId = '33333333-3333-4333-8333-333333333301';
  const divIntId = '33333333-3333-4333-8333-333333333302';

  const age19Id = '44444444-4444-4444-8444-444444444401';
  const age35Id = '44444444-4444-4444-8444-444444444402';

  const fmt11Id = '55555555-5555-4555-8555-555555555501';
  const fmt15Id = '55555555-5555-4555-8555-555555555502';

  const evMdOpenId = '66666666-6666-4666-8666-666666666601';
  const evMxIntId = '66666666-6666-4666-8666-666666666602';

  const c1 = '77777777-7777-4777-8777-777777777701';
  const c2 = '77777777-7777-4777-8777-777777777702';
  const c3 = '77777777-7777-4777-8777-777777777703';
  const c4 = '77777777-7777-4777-8777-777777777704';

  const players: Row[] = [
    { id: 'p-1', first_name: 'Marco', last_name: 'Reyes', display_name: 'Marco Reyes', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-2', first_name: 'Julian', last_name: 'Santos', display_name: 'Julian Santos', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-3', first_name: 'Carlo', last_name: 'Mendoza', display_name: 'Carlo Mendoza', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-4', first_name: 'Paolo', last_name: 'Lim', display_name: 'Paolo Lim', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-5', first_name: 'Rafael', last_name: 'Cruz', display_name: 'Rafael Cruz', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-6', first_name: 'Miguel', last_name: 'Tan', display_name: 'Miguel Tan', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-7', first_name: 'Elena', last_name: 'Garcia', display_name: 'Elena Garcia', status: 'Active', created_at: ts, updated_at: ts },
    { id: 'p-8', first_name: 'Sofia', last_name: 'Aquino', display_name: 'Sofia Aquino', status: 'Active', created_at: ts, updated_at: ts },
  ];

  const entries: Row[] = [
    { id: 'ent-1', tournament_id: tid, event_id: evMdOpenId, reference_code: 'MD-001', team_name: 'Reyes / Santos', seed: 1, status: 'Approved', source: 'Excel Import', created_at: ts, updated_at: ts },
    { id: 'ent-2', tournament_id: tid, event_id: evMdOpenId, reference_code: 'MD-002', team_name: 'Mendoza / Lim', seed: 2, status: 'Approved', source: 'Excel Import', created_at: ts, updated_at: ts },
    { id: 'ent-3', tournament_id: tid, event_id: evMdOpenId, reference_code: 'MD-003', team_name: 'Cruz / Tan', seed: 3, status: 'Approved', source: 'Excel Import', created_at: ts, updated_at: ts },
    { id: 'ent-4', tournament_id: tid, event_id: evMxIntId, reference_code: 'MX-001', team_name: 'Garcia / Reyes', seed: 1, status: 'Approved', source: 'Excel Import', created_at: ts, updated_at: ts },
    { id: 'ent-5', tournament_id: tid, event_id: evMxIntId, reference_code: 'MX-002', team_name: 'Aquino / Santos', seed: 2, status: 'Approved', source: 'Excel Import', created_at: ts, updated_at: ts },
  ];

  const entryPlayers: Row[] = [
    { id: 'ep-1', entry_id: 'ent-1', player_id: 'p-1', position: 1, is_primary_contact: true, created_at: ts, updated_at: ts },
    { id: 'ep-2', entry_id: 'ent-1', player_id: 'p-2', position: 2, is_primary_contact: false, created_at: ts, updated_at: ts },
    { id: 'ep-3', entry_id: 'ent-2', player_id: 'p-3', position: 1, is_primary_contact: true, created_at: ts, updated_at: ts },
    { id: 'ep-4', entry_id: 'ent-2', player_id: 'p-4', position: 2, is_primary_contact: false, created_at: ts, updated_at: ts },
    { id: 'ep-5', entry_id: 'ent-3', player_id: 'p-5', position: 1, is_primary_contact: true, created_at: ts, updated_at: ts },
    { id: 'ep-6', entry_id: 'ent-3', player_id: 'p-6', position: 2, is_primary_contact: false, created_at: ts, updated_at: ts },
    { id: 'ep-7', entry_id: 'ent-4', player_id: 'p-7', position: 1, is_primary_contact: true, created_at: ts, updated_at: ts },
    { id: 'ep-8', entry_id: 'ent-4', player_id: 'p-1', position: 2, is_primary_contact: false, created_at: ts, updated_at: ts },
    { id: 'ep-9', entry_id: 'ent-5', player_id: 'p-8', position: 1, is_primary_contact: true, created_at: ts, updated_at: ts },
    { id: 'ep-10', entry_id: 'ent-5', player_id: 'p-2', position: 2, is_primary_contact: false, created_at: ts, updated_at: ts },
  ];

  const pool1Id = '88888888-8888-4888-8888-888888888801';
  const pool2Id = '88888888-8888-4888-8888-888888888802';

  const svId = '99999999-9999-4999-8999-999999999901';

  const m1Id = 'aaaa1111-1111-4111-8111-111111111101';
  const m2Id = 'aaaa1111-1111-4111-8111-111111111102';
  const m3Id = 'aaaa1111-1111-4111-8111-111111111103';
  const m4Id = 'aaaa1111-1111-4111-8111-111111111104';

  const ump1Id = 'bbbb1111-1111-4111-8111-111111111101';
  const ump2Id = 'bbbb1111-1111-4111-8111-111111111102';

  const start08 = `${today}T08:00:00`;
  const end0830 = `${today}T08:30:00`;
  const start0835 = `${today}T08:35:00`;
  const end0905 = `${today}T09:05:00`;
  const start0910 = `${today}T09:10:00`;
  const end0940 = `${today}T09:40:00`;

  return {
    tournaments: [
      {
        id: tid,
        name: 'Manila Pickleball Open 2026',
        slug: 'manila-open-2026',
        subdomain: 'manila-open-2026',
        description:
          'Flagship metro championship featuring Open and Intermediate divisions across 4 championship courts.',
        organizer: 'Metro Pickleball Club',
        venue_name: 'BGC Active Arena',
        venue_address: 'Bonifacio Global City, Taguig',
        time_zone: 'Asia/Manila',
        start_date: today,
        end_date: today,
        status: 'Ongoing',
        created_at: ts,
        updated_at: ts,
        deleted_at: null,
      },
    ],
    tournament_settings: [
      {
        id: 'set-1',
        tournament_id: tid,
        day_start_time: '08:00',
        day_end_time: '19:00',
        max_wait_minutes: 30,
        court_transfer_minutes: 5,
        min_rest_minutes: 10,
        awarding_mode: 'Per Event',
        awarding_minutes: 15,
        allow_multiple_events: true,
        require_score_signature: false,
        created_at: ts,
        updated_at: ts,
      },
    ],
    categories: [
      { id: catMdId, tournament_id: tid, name: "Men's Doubles", play_type: 'Doubles', gender_rule: 'Men', display_order: 1, created_at: ts, updated_at: ts },
      { id: catWdId, tournament_id: tid, name: "Women's Doubles", play_type: 'Doubles', gender_rule: 'Women', display_order: 2, created_at: ts, updated_at: ts },
      { id: catMxId, tournament_id: tid, name: 'Mixed Doubles', play_type: 'Doubles', gender_rule: 'Mixed', display_order: 3, created_at: ts, updated_at: ts },
    ],
    divisions: [
      { id: divOpenId, tournament_id: tid, name: 'Open', eligibility_notes: '4.5+ DUPR', display_order: 1, created_at: ts, updated_at: ts },
      { id: divIntId, tournament_id: tid, name: 'Intermediate', eligibility_notes: '3.5 - 4.0 DUPR', display_order: 2, created_at: ts, updated_at: ts },
    ],
    age_brackets: [
      { id: age19Id, tournament_id: tid, name: '19+', min_age: 19, max_age: null, created_at: ts, updated_at: ts },
      { id: age35Id, tournament_id: tid, name: '35+', min_age: 35, max_age: null, created_at: ts, updated_at: ts },
    ],
    match_formats: [
      { id: fmt11Id, tournament_id: tid, name: 'Side-out to 11 (Win by 2)', scoring_type: 'Side-out', target_score: 11, win_by: 2, score_cap: 15, best_of: 1, created_at: ts, updated_at: ts },
      { id: fmt15Id, tournament_id: tid, name: 'Rally to 15 (Win by 2)', scoring_type: 'Rally', target_score: 15, win_by: 2, score_cap: 17, best_of: 1, created_at: ts, updated_at: ts },
    ],
    events: [
      {
        id: evMdOpenId,
        tournament_id: tid,
        category_id: catMdId,
        division_id: divOpenId,
        age_bracket_id: age19Id,
        match_format_id: fmt11Id,
        max_entries: 16,
        min_entries: 2,
        max_pool_size: 5,
        qualifiers_per_pool: 2,
        has_bronze_match: true,
        estimated_match_minutes: 25,
        calendar_color: '#0EA5E9',
        status: 'Ongoing',
        created_at: ts,
        updated_at: ts,
      },
      {
        id: evMxIntId,
        tournament_id: tid,
        category_id: catMxId,
        division_id: divIntId,
        age_bracket_id: age19Id,
        match_format_id: fmt15Id,
        max_entries: 16,
        min_entries: 2,
        max_pool_size: 5,
        qualifiers_per_pool: 2,
        has_bronze_match: false,
        estimated_match_minutes: 25,
        calendar_color: '#EC4899',
        status: 'Verified',
        created_at: ts,
        updated_at: ts,
      },
    ],
    courts: [
      { id: c1, tournament_id: tid, name: 'Court 1', display_order: 1, is_active: true, created_at: ts, updated_at: ts },
      { id: c2, tournament_id: tid, name: 'Court 2', display_order: 2, is_active: true, created_at: ts, updated_at: ts },
      { id: c3, tournament_id: tid, name: 'Court 3', display_order: 3, is_active: true, created_at: ts, updated_at: ts },
      { id: c4, tournament_id: tid, name: 'Court 4', display_order: 4, is_active: true, created_at: ts, updated_at: ts },
    ],
    players,
    player_private_details: [],
    entries,
    entry_players: entryPlayers,
    player_imports: [],
    player_import_rows: [],
    pools: [
      { id: pool1Id, tournament_id: tid, event_id: evMdOpenId, name: 'Pool A', display_order: 1, created_at: ts, updated_at: ts },
      { id: pool2Id, tournament_id: tid, event_id: evMxIntId, name: 'Pool A', display_order: 1, created_at: ts, updated_at: ts },
    ],
    pool_entries: [
      { id: 'pe-1', tournament_id: tid, pool_id: pool1Id, entry_id: 'ent-1', position: 1, created_at: ts, updated_at: ts },
      { id: 'pe-2', tournament_id: tid, pool_id: pool1Id, entry_id: 'ent-2', position: 2, created_at: ts, updated_at: ts },
      { id: 'pe-3', tournament_id: tid, pool_id: pool1Id, entry_id: 'ent-3', position: 3, created_at: ts, updated_at: ts },
      { id: 'pe-4', tournament_id: tid, pool_id: pool2Id, entry_id: 'ent-4', position: 1, created_at: ts, updated_at: ts },
      { id: 'pe-5', tournament_id: tid, pool_id: pool2Id, entry_id: 'ent-5', position: 2, created_at: ts, updated_at: ts },
    ],
    matches: [
      {
        id: m1Id,
        tournament_id: tid,
        event_id: evMdOpenId,
        pool_id: pool1Id,
        stage: 'Round Robin',
        round_number: 1,
        match_number: 1,
        match_format_id: fmt11Id,
        status: 'Completed',
        court_id: c1,
        actual_start_at: start08,
        actual_end_at: end0830,
        winner_entry_id: 'ent-1',
        version: 1,
        created_at: ts,
        updated_at: ts,
      },
      {
        id: m2Id,
        tournament_id: tid,
        event_id: evMdOpenId,
        pool_id: pool1Id,
        stage: 'Round Robin',
        round_number: 2,
        match_number: 2,
        match_format_id: fmt11Id,
        status: 'In Progress',
        court_id: c1,
        actual_start_at: start0835,
        version: 1,
        created_at: ts,
        updated_at: ts,
      },
      {
        id: m3Id,
        tournament_id: tid,
        event_id: evMxIntId,
        pool_id: pool2Id,
        stage: 'Round Robin',
        round_number: 1,
        match_number: 3,
        match_format_id: fmt15Id,
        status: 'Called',
        court_id: c2,
        version: 1,
        created_at: ts,
        updated_at: ts,
      },
      {
        id: m4Id,
        tournament_id: tid,
        event_id: evMdOpenId,
        pool_id: pool1Id,
        stage: 'Round Robin',
        round_number: 3,
        match_number: 4,
        match_format_id: fmt11Id,
        status: 'Upcoming',
        court_id: c3,
        version: 1,
        created_at: ts,
        updated_at: ts,
      },
    ],
    match_participants: [
      { id: 'mp-1', match_id: m1Id, side: 'A', entry_id: 'ent-1', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-2', match_id: m1Id, side: 'B', entry_id: 'ent-2', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-3', match_id: m2Id, side: 'A', entry_id: 'ent-1', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-4', match_id: m2Id, side: 'B', entry_id: 'ent-3', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-5', match_id: m3Id, side: 'A', entry_id: 'ent-4', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-6', match_id: m3Id, side: 'B', entry_id: 'ent-5', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-7', match_id: m4Id, side: 'A', entry_id: 'ent-2', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
      { id: 'mp-8', match_id: m4Id, side: 'B', entry_id: 'ent-3', source_type: 'Direct Entry', created_at: ts, updated_at: ts },
    ],
    match_games: [
      { id: 'mg-1', match_id: m1Id, game_number: 1, score_a: 11, score_b: 7, serving_side: 'A', server_number: 2, is_final: true, created_at: ts, updated_at: ts },
      { id: 'mg-2', match_id: m2Id, game_number: 1, score_a: 8, score_b: 6, serving_side: 'A', server_number: 1, is_final: false, created_at: ts, updated_at: ts },
    ],
    score_events: [],
    score_verifications: [
      {
        id: 'svf-1',
        match_id: m1Id,
        entry_id: 'ent-1',
        signed_score: { score_a: 11, score_b: 7 },
        signed_at: end0830,
        voided_at: null,
        created_at: ts,
        updated_at: ts,
      },
      {
        id: 'svf-2',
        match_id: m1Id,
        entry_id: 'ent-2',
        signed_score: { score_a: 11, score_b: 7 },
        signed_at: end0830,
        voided_at: null,
        created_at: ts,
        updated_at: ts,
      },
    ],
    match_challenges: [],
    schedule_versions: [
      {
        id: svId,
        tournament_id: tid,
        version_number: 1,
        status: 'Published',
        generation_settings: { max_wait_minutes: 30, min_rest_minutes: 10, court_transfer_minutes: 5 },
        published_at: ts,
        created_at: ts,
        updated_at: ts,
      },
    ],
    schedule_items: [
      { id: 'si-1', schedule_version_id: svId, match_id: m1Id, court_id: c1, planned_start_at: start08, planned_end_at: end0830, estimated_start_at: start08, estimated_end_at: end0830, is_locked: false, rule_flags: [], created_at: ts, updated_at: ts },
      { id: 'si-2', schedule_version_id: svId, match_id: m2Id, court_id: c1, planned_start_at: start0835, planned_end_at: end0905, estimated_start_at: start0835, estimated_end_at: end0905, is_locked: false, rule_flags: [], created_at: ts, updated_at: ts },
      { id: 'si-3', schedule_version_id: svId, match_id: m3Id, court_id: c2, planned_start_at: start0835, planned_end_at: end0905, estimated_start_at: start0835, estimated_end_at: end0905, is_locked: false, rule_flags: [], created_at: ts, updated_at: ts },
      { id: 'si-4', schedule_version_id: svId, match_id: m4Id, court_id: c3, planned_start_at: start0910, planned_end_at: end0940, estimated_start_at: start0910, estimated_end_at: end0940, is_locked: false, rule_flags: [], created_at: ts, updated_at: ts },
    ],
    schedule_blocks: [],
    umpires: [
      { id: ump1Id, tournament_id: tid, display_name: 'Coach Victor Alvarez', is_head_umpire: true, status: 'Assigned', created_at: ts, updated_at: ts },
      { id: ump2Id, tournament_id: tid, display_name: 'Umpire Hannah Bautista', is_head_umpire: false, status: 'Available', created_at: ts, updated_at: ts },
    ],
    match_umpires: [
      { id: 'mu-1', match_id: m2Id, umpire_id: ump1Id, court_id: c1, assigned_at: start0835, released_at: null, created_at: ts, updated_at: ts },
    ],
    player_calls: [
      { id: 'pc-1', tournament_id: tid, match_id: m3Id, court_id: c2, called_at: ts, call_number: 1, acknowledged_at: null, created_at: ts, updated_at: ts },
    ],
    check_ins: [
      { id: 'ci-1', tournament_id: tid, player_id: 'p-1', check_in_date: today, checked_in_at: ts, method: 'QR', created_at: ts, updated_at: ts },
      { id: 'ci-2', tournament_id: tid, player_id: 'p-2', check_in_date: today, checked_in_at: ts, method: 'QR', created_at: ts, updated_at: ts },
      { id: 'ci-3', tournament_id: tid, player_id: 'p-3', check_in_date: today, checked_in_at: ts, method: 'Manual', created_at: ts, updated_at: ts },
    ],
    event_awards: [],
    access_links: [],
    activity_logs: [],
    user_profiles: [],
    user_roles: [],
    standings: [],
  };
}

function loadDb(): Record<string, Row[]> {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as Record<string, Row[]>;
    }
  } catch {
    // ignore storage errors
  }
  const seed = createSeedDatabase();
  saveDb(seed);
  return seed;
}

function saveDb(db: Record<string, Row[]>): void {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore quota errors
  }
}

function loadSession(): MockSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MockSession) : null;
  } catch {
    return null;
  }
}

function saveSession(session: MockSession | null): void {
  try {
    if (session) {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function createMockSupabaseClient() {
  const db: Record<string, Row[]> = loadDb();
  let currentSession: MockSession | null = loadSession();
  const authListeners = new Set<AuthListener>();
  const channels = new Set<MockChannel>();

  const getTable = (name: string): Row[] => {
    if (!db[name]) db[name] = [];
    return db[name];
  };

  const emitDbChange = (table: string, eventType: string, newRow?: Row, oldRow?: Row) => {
    for (const ch of channels) {
      for (const l of ch.listeners) {
        if (l.type !== 'postgres_changes') continue;
        if (l.table && l.table !== table) continue;
        if (l.event !== '*' && l.event !== eventType) continue;
        if (l.filter) {
          const match = /^([^=]+)=eq\.(.+)$/.exec(l.filter);
          if (match) {
            const [, col, val] = match;
            const target = newRow ?? oldRow;
            if (target && String(target[col] ?? '') !== val) continue;
          }
        }
        try {
          l.callback({ eventType, table, new: newRow, old: oldRow });
        } catch {
          // ignore listener errors
        }
      }
    }
  };

  const ensureStaffProfileAndRole = (user: MockUser) => {
    const profiles = getTable('user_profiles');
    let profile = profiles.find((p) => p.auth_user_id === user.id);
    const ts = nowIso();
    if (!profile) {
      profile = {
        id: crypto.randomUUID(),
        auth_user_id: user.id,
        full_name: user.user_metadata?.full_name || user.email.split('@')[0] || 'Tournament Director',
        email: user.email.toLowerCase(),
        account_status: 'Active',
        created_at: ts,
        updated_at: ts,
      };
      profiles.push(profile);
    }

    const roles = getTable('user_roles');
    const hasRole = roles.some((r) => r.user_id === profile!.id && !r.revoked_at);
    if (!hasRole) {
      roles.push({
        id: crypto.randomUUID(),
        user_id: profile.id,
        role: 'Super Admin',
        tournament_id: null,
        assigned_by: profile.id,
        revoked_at: null,
        created_at: ts,
        updated_at: ts,
      });
    }
    saveDb(db);
  };

  const notifyAuth = (event: string, session: MockSession | null) => {
    currentSession = session;
    saveSession(session);
    for (const cb of authListeners) {
      try {
        cb(event, session);
      } catch {
        // ignore
      }
    }
  };

  type QueryResult = {
    data: unknown;
    error: null | { code?: string; message: string };
    count: number | null;
  };

  class QueryBuilder implements PromiseLike<QueryResult> {
    private table: string;
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    private payload: Row | Row[] | null = null;
    private onConflictCols: string[] = [];
    private filters: Array<(row: Row) => boolean> = [];
    private orders: Array<{ col: string; ascending: boolean }> = [];
    private limitCount: number | null = null;
    private returnMode: 'many' | 'single' | 'maybeSingle' = 'many';
    private wantCount = false;
    private headOnly = false;

    constructor(table: string) {
      this.table = table;
    }

    select(_cols?: string, opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }) {
      if (this.op === 'select') {
        this.op = 'select';
      }
      if (opts?.count) this.wantCount = true;
      if (opts?.head) this.headOnly = true;
      return this;
    }

    insert(rows: Row | Row[]) {
      this.op = 'insert';
      this.payload = rows;
      return this;
    }

    update(values: Row) {
      this.op = 'update';
      this.payload = values;
      return this;
    }

    upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
      this.op = 'upsert';
      this.payload = rows;
      this.onConflictCols = opts?.onConflict
        ? opts.onConflict.split(',').map((s) => s.trim()).filter(Boolean)
        : ['id'];
      return this;
    }

    delete() {
      this.op = 'delete';
      return this;
    }

    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }

    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      const set = new Set(vals);
      this.filters.push((r) => set.has(r[col]));
      return this;
    }

    is(col: string, val: unknown) {
      if (val === null) {
        this.filters.push((r) => r[col] === null || r[col] === undefined);
      } else {
        this.filters.push((r) => r[col] === val);
      }
      return this;
    }

    or(expr: string) {
      const clauses = expr.split(',').map((c) => c.trim()).filter(Boolean);
      this.filters.push((r) =>
        clauses.some((clause) => {
          const parts = clause.split('.');
          if (parts.length < 3) return false;
          const col = parts[0];
          const op = parts[1];
          const val = parts.slice(2).join('.');
          if (op === 'eq') return String(r[col] ?? '') === val;
          if (op === 'ilike') return String(r[col] ?? '').toLowerCase().includes(val.replace(/%/g, '').toLowerCase());
          return false;
        })
      );
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orders.push({ col, ascending: opts?.ascending ?? true });
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    single() {
      this.returnMode = 'single';
      return this;
    }

    maybeSingle() {
      this.returnMode = 'maybeSingle';
      return this;
    }

    private execute(): QueryResult {
      const rows = getTable(this.table);
      const ts = nowIso();
      let resultRows: Row[] = [];
      let totalCount: number | null = null;

      if (this.op === 'select') {
        resultRows = rows.filter((r) => this.filters.every((fn) => fn(r)));
        if (this.wantCount) {
          totalCount = resultRows.length;
        }
        if (this.orders.length > 0) {
          resultRows = [...resultRows].sort((a, b) => {
            for (const o of this.orders) {
              const av = a[o.col];
              const bv = b[o.col];
              if (av === bv) continue;
              if (av === null || av === undefined) return 1;
              if (bv === null || bv === undefined) return -1;
              const cmp =
                typeof av === 'number' && typeof bv === 'number'
                  ? av - bv
                  : String(av).localeCompare(String(bv));
              if (cmp !== 0) return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (this.limitCount !== null) {
          resultRows = resultRows.slice(0, this.limitCount);
        }
      } else if (this.op === 'insert') {
        const list = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
        const inserted: Row[] = list.map((item) => {
          const row: Row = {
            id: (item.id as string | undefined) || crypto.randomUUID(),
            created_at: (item.created_at as string | undefined) || ts,
            updated_at: (item.updated_at as string | undefined) || ts,
            ...item,
          };
          rows.push(row);
          emitDbChange(this.table, 'INSERT', row);
          return row;
        });
        saveDb(db);
        resultRows = inserted;
      } else if (this.op === 'update') {
        const patch = (this.payload as Row) || {};
        const updated: Row[] = [];
        for (let i = 0; i < rows.length; i++) {
          if (this.filters.every((fn) => fn(rows[i]))) {
            const prev = rows[i];
            const next: Row = { ...prev, ...patch, updated_at: ts };
            rows[i] = next;
            updated.push(next);
            emitDbChange(this.table, 'UPDATE', next, prev);
          }
        }
        saveDb(db);
        resultRows = updated;
      } else if (this.op === 'upsert') {
        const list = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
        const upserted: Row[] = list.map((item) => {
          const existingIdx = rows.findIndex((r) =>
            this.onConflictCols.every((col) => r[col] !== undefined && r[col] === item[col])
          );
          if (existingIdx >= 0) {
            const prev = rows[existingIdx];
            const next: Row = { ...prev, ...item, updated_at: ts };
            rows[existingIdx] = next;
            emitDbChange(this.table, 'UPDATE', next, prev);
            return next;
          }
          const created: Row = {
            id: (item.id as string | undefined) || crypto.randomUUID(),
            created_at: (item.created_at as string | undefined) || ts,
            updated_at: (item.updated_at as string | undefined) || ts,
            ...item,
          };
          rows.push(created);
          emitDbChange(this.table, 'INSERT', created);
          return created;
        });
        saveDb(db);
        resultRows = upserted;
      } else if (this.op === 'delete') {
        const kept: Row[] = [];
        const deleted: Row[] = [];
        for (const r of rows) {
          if (this.filters.every((fn) => fn(r))) {
            deleted.push(r);
            emitDbChange(this.table, 'DELETE', undefined, r);
          } else {
            kept.push(r);
          }
        }
        db[this.table] = kept;
        saveDb(db);
        resultRows = deleted;
      }

      const cloned = resultRows.map((r) => ({ ...r }));
      const count = this.wantCount ? (totalCount ?? cloned.length) : null;

      if (this.headOnly) {
        return { data: null, error: null, count };
      }

      if (this.returnMode === 'single') {
        if (cloned.length === 0) {
          return { data: null, error: { code: 'PGRST116', message: 'No rows found' }, count };
        }
        return { data: cloned[0], error: null, count };
      }

      if (this.returnMode === 'maybeSingle') {
        return { data: cloned[0] ?? null, error: null, count };
      }

      return { data: cloned, error: null, count };
    }

    then<TResult1 = QueryResult, TResult2 = never>(
      onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve().then(() => this.execute()).then(onfulfilled, onrejected);
    }
  }

  return {
    from(table: string) {
      return new QueryBuilder(table);
    },
    auth: {
      async getSession() {
        return { data: { session: currentSession }, error: null };
      },
      onAuthStateChange(callback: AuthListener) {
        authListeners.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authListeners.delete(callback);
              },
            },
          },
        };
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        if (!email.trim() || password.length < 6) {
          return { data: { user: null, session: null }, error: { message: 'Invalid email or password.' } };
        }
        const normalized = email.trim().toLowerCase();
        const existingProfile = getTable('user_profiles').find(
          (p) => String(p.email ?? '').toLowerCase() === normalized
        );
        const user: MockUser = {
          id: (existingProfile?.auth_user_id as string | undefined) || crypto.randomUUID(),
          email: normalized,
          user_metadata: {
            full_name: (existingProfile?.full_name as string | undefined) || normalized.split('@')[0],
          },
          created_at: nowIso(),
        };
        ensureStaffProfileAndRole(user);
        const session: MockSession = {
          access_token: `mock-token-${crypto.randomUUID()}`,
          token_type: 'bearer',
          expires_in: 3600,
          user,
        };
        notifyAuth('SIGNED_IN', session);
        return { data: { user, session }, error: null };
      },
      async signUp({
        email,
        password,
        options,
      }: {
        email: string;
        password: string;
        options?: { data?: { full_name?: string } };
      }) {
        if (!email.trim() || password.length < 6) {
          return {
            data: { user: null, session: null },
            error: { message: 'Enter a valid email and a password of at least 6 characters.' },
          };
        }
        const normalized = email.trim().toLowerCase();
        const user: MockUser = {
          id: crypto.randomUUID(),
          email: normalized,
          user_metadata: {
            full_name: options?.data?.full_name || normalized.split('@')[0],
          },
          created_at: nowIso(),
        };
        ensureStaffProfileAndRole(user);
        const session: MockSession = {
          access_token: `mock-token-${crypto.randomUUID()}`,
          token_type: 'bearer',
          expires_in: 3600,
          user,
        };
        notifyAuth('SIGNED_IN', session);
        return { data: { user, session }, error: null };
      },
      async signOut() {
        notifyAuth('SIGNED_OUT', null);
        return { error: null };
      },
    },
    channel(name: string, opts?: { config?: { broadcast?: { self?: boolean } } }): MockChannel {
      const ch: MockChannel = {
        name,
        selfBroadcast: Boolean(opts?.config?.broadcast?.self),
        listeners: [],
        on(type, listenerOpts, cb) {
          ch.listeners.push({
            type,
            event: listenerOpts.event,
            table: listenerOpts.table,
            filter: listenerOpts.filter,
            callback: cb,
          });
          return ch;
        },
        async send(msg) {
          if (msg.type === 'broadcast') {
            for (const target of channels) {
              if (target.name !== ch.name) continue;
              if (target === ch && !target.selfBroadcast) continue;
              for (const l of target.listeners) {
                if (l.type === 'broadcast' && (l.event === '*' || l.event === msg.event)) {
                  try {
                    l.callback({ event: msg.event, payload: msg.payload });
                  } catch {
                    // ignore listener errors
                  }
                }
              }
            }
          }
          return 'ok';
        },
        subscribe(cb) {
          channels.add(ch);
          if (cb) {
            setTimeout(() => cb('SUBSCRIBED'), 0);
          }
          return ch;
        },
      };
      return ch;
    },
    removeChannel(ch: MockChannel) {
      channels.delete(ch);
    },
  };
}
