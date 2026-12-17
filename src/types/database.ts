export type AccountStatus = 'Active' | 'Suspended' | 'Deactivated';
export type UserRoleType =
  | 'Super Admin'
  | 'Tournament Handler'
  | 'Match Control'
  | 'Head Umpire'
  | 'Umpire';

export type AccessLinkPurpose = 'Umpire' | 'Check-in' | 'Player View';

export type TournamentStatus =
  | 'Draft'
  | 'Published'
  | 'Registration Open'
  | 'Registration Closed'
  | 'Ongoing'
  | 'Completed'
  | 'Cancelled'
  | 'Archived';

export type AwardingMode = 'Per Event' | 'End of Tournament';
export type PlayType = 'Singles' | 'Doubles';
export type GenderRule = 'Men' | 'Women' | 'Mixed' | 'Open';
export type EventStatus = 'Setup' | 'Draw Ready' | 'Verified' | 'Ongoing' | 'Completed' | 'Cancelled';
export type ScoringType = 'Side-out' | 'Rally';
export type PlayerStatus = 'Active' | 'Inactive' | 'Merged';
export type EntryStatus = 'Pending' | 'Approved' | 'Rejected' | 'Waitlisted' | 'Withdrawn' | 'Cancelled';
export type EntrySource = 'Excel Import' | 'Admin' | 'Online';
export type MatchStage = 'Round Robin' | 'Semifinal' | 'Bronze' | 'Gold';
export type MatchStatus =
  | 'Upcoming'
  | 'Called'
  | 'In Progress'
  | 'Pending Signature'
  | 'Completed'
  | 'Delayed'
  | 'Cancelled'
  | 'Forfeited'
  | 'Disputed';

export type ParticipantSourceType = 'Direct Entry' | 'Pool Rank' | 'Winner of Match' | 'Loser of Match';
export type ScheduleVersionStatus = 'Draft' | 'Verified' | 'Published' | 'Superseded';
export type ScheduleBlockType = 'Awarding' | 'Break' | 'Court Closed' | 'Buffer';
export type UmpireStatus = 'Available' | 'Assigned' | 'On Break' | 'Off Duty';
export type ScoreEventType = 'Point' | 'Side-out' | 'Undo' | 'Timeout' | 'Correction' | 'Forfeit';
export type ChallengeStatus = 'Open' | 'Under Review' | 'Upheld' | 'Rejected';
export type MedalType = 'Gold' | 'Silver' | 'Bronze';
export type CheckInMethod = 'QR' | 'Manual';

// Release 2 Types
export type PaymentStatus = 'Pending Verification' | 'Verified' | 'Rejected' | 'Refunded';

export interface BaseRecord {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface UserProfile extends BaseRecord {
  auth_user_id: string;
  full_name: string;
  email: string;
  contact_number?: string | null;
  account_status: AccountStatus;
}

export interface UserRole extends BaseRecord {
  user_id: string;
  role: UserRoleType;
  tournament_id?: string | null;
  assigned_by?: string | null;
  revoked_at?: string | null;
}

export interface AccessLink extends BaseRecord {
  tournament_id: string;
  purpose: AccessLinkPurpose;
  umpire_id?: string | null;
  player_id?: string | null;
  token_hash: string;
  expires_at?: string | null;
  revoked_at?: string | null;
  last_used_at?: string | null;
}

export interface Tournament extends BaseRecord {
  name: string;
  slug: string;
  subdomain: string;
  description?: string | null;
  organizer?: string | null;
  venue_name?: string | null;
  venue_address?: string | null;
  time_zone: string;
  start_date: string;
  end_date: string;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  banner_path?: string | null;
  status: TournamentStatus;
  created_by?: string | null;
  version?: number;
}

export interface TournamentSettings extends BaseRecord {
  tournament_id: string;
  day_start_time: string;
  day_end_time: string;
  max_wait_minutes: number;
  court_transfer_minutes: number;
  min_rest_minutes: number;
  awarding_mode: AwardingMode;
  awarding_minutes: number;
  allow_multiple_events: boolean;
  require_score_signature: boolean;
  prevent_simultaneous_matches?: boolean;
  prevent_three_consecutive_games?: boolean;
}

export interface Category extends BaseRecord {
  tournament_id: string;
  name: string;
  play_type: PlayType;
  gender_rule: GenderRule;
  display_order: number;
}

export interface Division extends BaseRecord {
  tournament_id: string;
  name: string;
  eligibility_notes?: string | null;
  display_order: number;
}

export interface AgeBracket extends BaseRecord {
  tournament_id: string;
  name: string;
  min_age?: number | null;
  max_age?: number | null;
  age_reference_date?: string | null;
}

export interface MatchFormat extends BaseRecord {
  tournament_id: string;
  name: string;
  scoring_type: ScoringType;
  target_score: number;
  win_by: number;
  score_cap?: number | null;
  best_of: number;
}

export interface TournamentEvent extends BaseRecord {
  tournament_id: string;
  category_id: string;
  division_id: string;
  age_bracket_id: string;
  match_format_id?: string | null;
  max_entries: number;
  min_entries: number;
  max_pool_size: number;
  qualifiers_per_pool: number;
  has_bronze_match: boolean;
  estimated_match_minutes: number;
  calendar_color: string;
  registration_fee?: number | null;
  status: EventStatus;
  needs_review?: boolean;
}

export interface Court extends BaseRecord {
  tournament_id: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface Player extends BaseRecord {
  user_id?: string | null;
  first_name: string;
  middle_name?: string | null;
  last_name: string;
  display_name: string;
  photo_path?: string | null;
  status: PlayerStatus;
  merged_into_player_id?: string | null;
}

export interface PlayerPrivateDetails extends BaseRecord {
  player_id: string;
  email?: string | null;
  contact_number?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  guardian_name?: string | null;
  guardian_contact?: string | null;
  consent_recorded_at?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_number?: string | null;
}

export interface Entry extends BaseRecord {
  tournament_id: string;
  event_id: string;
  reference_code: string;
  team_name?: string | null;
  seed?: number | null;
  status: EntryStatus;
  source: EntrySource;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  admin_remarks?: string | null;
  needs_review?: boolean;
}

export interface EntryPlayer extends BaseRecord {
  entry_id: string;
  player_id: string;
  position: number;
  is_primary_contact: boolean;
}

export interface PlayerImport extends BaseRecord {
  tournament_id: string;
  uploaded_by?: string | null;
  file_name: string;
  file_path?: string | null;
  file_hash: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  imported_rows: number;
  skipped_rows: number;
}

export interface PlayerImportRow extends BaseRecord {
  import_id: string;
  row_number: number;
  raw_data: Record<string, unknown>;
  parsed_data: Record<string, unknown>;
  validation_status: 'Valid' | 'Invalid' | 'Duplicate' | 'Warning';
  validation_errors: string[];
  matched_player_id?: string | null;
  action: 'Create' | 'Update' | 'Skip' | 'Review';
  resulting_entry_id?: string | null;
}

export interface CheckIn extends BaseRecord {
  tournament_id: string;
  player_id: string;
  check_in_date: string;
  checked_in_at: string;
  method: CheckInMethod;
  recorded_by?: string | null;
}

export interface Pool extends BaseRecord {
  tournament_id: string;
  event_id: string;
  name: string;
  display_order: number;
  verified_by?: string | null;
  verified_at?: string | null;
}

export interface PoolEntry extends BaseRecord {
  pool_id: string;
  entry_id: string;
  position: number;
}

export interface Match extends BaseRecord {
  tournament_id: string;
  event_id: string;
  pool_id?: string | null;
  stage: MatchStage;
  round_number: number;
  match_number: number;
  match_format_id?: string | null;
  status: MatchStatus;
  court_id?: string | null;
  actual_start_at?: string | null;
  actual_end_at?: string | null;
  court_released_at?: string | null;
  winner_entry_id?: string | null;
  version: number;
}

export interface MatchParticipant extends BaseRecord {
  match_id: string;
  side: 'A' | 'B';
  entry_id?: string | null;
  source_type: ParticipantSourceType;
  source_pool_id?: string | null;
  source_rank?: number | null;
  source_match_id?: string | null;
}

export interface ScheduleVersion extends BaseRecord {
  tournament_id: string;
  version_number: number;
  status: ScheduleVersionStatus;
  generation_settings: Record<string, unknown>;
  verified_by?: string | null;
  verified_at?: string | null;
  published_at?: string | null;
}

export interface ScheduleBlock extends BaseRecord {
  schedule_version_id: string;
  block_type: ScheduleBlockType;
  court_id?: string | null;
  event_id?: string | null;
  starts_at: string;
  ends_at: string;
  label?: string | null;
}

export interface ScheduleItem extends BaseRecord {
  schedule_version_id: string;
  match_id: string;
  court_id: string;
  planned_start_at: string;
  planned_end_at: string;
  estimated_start_at: string;
  estimated_end_at: string;
  is_locked: boolean;
  rule_flags: string[];
  override_reason?: string | null;
  overridden_by?: string | null;
}

export interface Umpire extends BaseRecord {
  tournament_id: string;
  user_id?: string | null;
  display_name: string;
  contact_number?: string | null;
  is_head_umpire: boolean;
  status: UmpireStatus;
}

export interface MatchUmpire extends BaseRecord {
  match_id: string;
  umpire_id: string;
  court_id: string;
  assigned_at: string;
  released_at?: string | null;
}

export interface MatchGame extends BaseRecord {
  match_id: string;
  game_number: number;
  score_a: number;
  score_b: number;
  serving_side: 'A' | 'B';
  server_number: 1 | 2;
  is_final: boolean;
}

export interface ScoreEvent extends BaseRecord {
  tournament_id: string;
  match_id: string;
  game_number: number;
  sequence_number: number;
  event_type: ScoreEventType;
  score_a_after: number;
  score_b_after: number;
  recorded_by_umpire_id?: string | null;
  client_event_id: string;
  recorded_at: string;
  received_at?: string | null;
}

export interface ScoreVerification extends BaseRecord {
  match_id: string;
  entry_id: string;
  signed_by_player_id?: string | null;
  signature_path?: string | null;
  signed_score: Record<string, unknown>;
  signed_at: string;
  voided_at?: string | null;
}

export interface MatchChallenge extends BaseRecord {
  match_id: string;
  raised_by_entry_id: string;
  reason: string;
  status: ChallengeStatus;
  resolved_by?: string | null;
  resolved_at?: string | null;
  resolution_notes?: string | null;
}

export interface PlayerCall extends BaseRecord {
  tournament_id: string;
  match_id: string;
  court_id: string;
  called_by?: string | null;
  called_at: string;
  call_number: number;
  acknowledged_at?: string | null;
}

export interface Standing extends BaseRecord {
  tournament_id: string;
  event_id: string;
  pool_id: string;
  entry_id: string;
  played: number;
  wins: number;
  losses: number;
  points_for: number;
  points_against: number;
  rank: number;
  tiebreak_note?: string | null;
  calculated_at: string;
  is_provisional?: boolean;
}

export interface EventAward extends BaseRecord {
  event_id: string;
  entry_id: string;
  medal: MedalType;
  confirmed_by?: string | null;
  awarded_at: string;
}

export interface ActivityLog extends BaseRecord {
  actor_user_id?: string | null;
  actor_umpire_id?: string | null;
  tournament_id?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  previous_data?: Record<string, unknown> | null;
  new_data?: Record<string, unknown> | null;
  ip_address?: string | null;
}

// Hydrated client view models
export interface HydratedEntry extends Entry {
  players: Player[];
  label: string;
}

export interface HydratedEvent extends TournamentEvent {
  category?: Category;
  division?: Division;
  age_bracket?: AgeBracket;
  match_format?: MatchFormat;
  label: string;
}

export interface HydratedMatch extends Match {
  event?: HydratedEvent;
  match_format?: MatchFormat;
  pool?: Pool;
  court?: Court;
  participantA?: MatchParticipant & { entry?: HydratedEntry };
  participantB?: MatchParticipant & { entry?: HydratedEntry };
  games: MatchGame[];
  schedule_item?: ScheduleItem;
  verifications: ScoreVerification[];
  challenges: MatchChallenge[];
  active_umpire?: Umpire;
  active_call?: PlayerCall;
}
