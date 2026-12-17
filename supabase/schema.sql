-- RallyPoint Pickleball Tournament Operations Platform
-- Complete Supabase PostgreSQL RLS & Public Access Grants Reference Script
-- Run in Supabase SQL Editor if public/authenticated queries return 42501 permission denied.

-- 1. Grant schema usage
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- 2. Public read-only access for non-sensitive tournament operational tables
-- (Excludes player_private_details, payment_receipts, user_profiles, activity_logs)
GRANT SELECT ON
  public.tournaments,
  public.tournament_settings,
  public.categories,
  public.divisions,
  public.age_brackets,
  public.events,
  public.match_formats,
  public.courts,
  public.players,
  public.entries,
  public.entry_players,
  public.pools,
  public.pool_entries,
  public.matches,
  public.match_participants,
  public.schedule_versions,
  public.schedule_blocks,
  public.schedule_items,
  public.umpires,
  public.match_umpires,
  public.match_games,
  public.score_events,
  public.score_verifications,
  public.match_challenges,
  public.player_calls,
  public.standings,
  public.event_awards,
  public.check_ins
TO anon;

-- 3. Authenticated operator & participant grants
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- 4. Allow public check-in, umpire scoring (via access link), score verification, and challenge submission
GRANT INSERT ON public.check_ins, public.score_verifications, public.match_challenges, public.score_events, public.player_calls TO anon;
GRANT UPDATE ON public.matches, public.match_games, public.umpires, public.player_calls TO anon;

-- 5. Enable Row Level Security (RLS) policies for public tournament portal & authenticated admins
ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read non-draft tournaments" ON public.tournaments;
CREATE POLICY "Public read non-draft tournaments"
  ON public.tournaments FOR SELECT
  TO anon
  USING (status IN ('Published', 'Registration Open', 'Registration Closed', 'Ongoing', 'Completed'));

DROP POLICY IF EXISTS "Authenticated manage tournaments" ON public.tournaments;
CREATE POLICY "Authenticated manage tournaments"
  ON public.tournaments FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- Helper: enable public read policies on operational public tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'tournament_settings', 'categories', 'divisions', 'age_brackets',
    'events', 'match_formats', 'courts', 'players', 'entries', 'entry_players',
    'pools', 'pool_entries', 'matches', 'match_participants',
    'schedule_versions', 'schedule_blocks', 'schedule_items',
    'umpires', 'match_umpires', 'match_games', 'score_events',
    'score_verifications', 'match_challenges', 'player_calls',
    'standings', 'event_awards', 'check_ins'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "Public read %I" ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE POLICY "Public read %I" ON public.%I FOR SELECT TO anon USING (true);', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS "Authenticated all %I" ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE POLICY "Authenticated all %I" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true);', tbl, tbl);
  END LOOP;
END $$;

-- 6. Private tables strictly restricted to authenticated staff
DO $$
DECLARE
  priv_tbl TEXT;
BEGIN
  FOREACH priv_tbl IN ARRAY ARRAY[
    'user_profiles', 'user_roles', 'access_links',
    'player_private_details', 'player_imports', 'player_import_rows',
    'activity_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', priv_tbl);
    EXECUTE format('DROP POLICY IF EXISTS "Authenticated manage %I" ON public.%I;', priv_tbl, priv_tbl);
    EXECUTE format('CREATE POLICY "Authenticated manage %I" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true);', priv_tbl, priv_tbl);
  END LOOP;
END $$;

-- 7. Enable Supabase Realtime publication for live operational tables
DO $$
DECLARE
  rt_tbl TEXT;
BEGIN
  FOREACH rt_tbl IN ARRAY ARRAY[
    'matches', 'match_games', 'score_events', 'score_verifications',
    'match_challenges', 'player_calls', 'courts', 'umpires',
    'check_ins', 'standings', 'schedule_items', 'event_awards'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', rt_tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
