-- ============================================================================
-- OWNER: COMPARE THIS WITH THE LIVE SCHEMA BEFORE RUNNING IT.
-- The tables were created in the Supabase dashboard and are not in this repo.
-- Table and column names below are inferred from the app code. Check them in
-- Table editor (and existing policies in Authentication -> Policies) first.
-- Run it only after the host API is deployed with SUPABASE_SERVICE_ROLE_KEY
-- and HOST_SESSION_SECRET set, or the host screen will stop working.
-- ============================================================================
--
-- What it does:
--   * Turns on row-level security on every cn_* table the app uses.
--   * Drops the existing policies on those tables and replaces them with:
--       - anyone may read (the live screens need it)
--       - players may add/change their own answers (cn_answers) while that
--         round is the room's current round
--       - players may place/change bets (cn_bets) until bets are locked
--   * Everything else (rounds, phases, scores, undo, reset, bet results) is
--     host-only and goes through /api/host/action with the service role key,
--     which bypasses RLS.
--   * The public key can no longer call cn_award / cn_add_points.

begin;

-- 1. RLS on, old policies out -------------------------------------------------

do $$
declare
  t text;
  pol record;
begin
  foreach t in array array[
    'cn_rooms', 'cn_rounds', 'cn_answers', 'cn_couples', 'cn_players',
    'cn_score_events', 'cn_bets', 'cn_bet_state'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format(
      'create policy %I on public.%I for select to anon, authenticated using (true)',
      t || ' public read', t
    );
  end loop;
end $$;

-- 2. Player answers -----------------------------------------------------------
-- The app upserts (round_id, player_id, kind, value) on conflict
-- (round_id, player_id, kind).

grant insert (round_id, player_id, kind, value) on public.cn_answers to anon, authenticated;
grant update (round_id, player_id, kind, value) on public.cn_answers to anon, authenticated;

create policy "cn_answers player insert"
  on public.cn_answers for insert
  to anon, authenticated
  with check (
    exists (select 1 from public.cn_rooms r where r.current_round_id = cn_answers.round_id)
    and exists (select 1 from public.cn_players p where p.id = cn_answers.player_id)
  );

create policy "cn_answers player update"
  on public.cn_answers for update
  to anon, authenticated
  using (exists (select 1 from public.cn_rooms r where r.current_round_id = cn_answers.round_id))
  with check (
    exists (select 1 from public.cn_rooms r where r.current_round_id = cn_answers.round_id)
    and exists (select 1 from public.cn_players p where p.id = cn_answers.player_id)
  );

-- 3. Player bets --------------------------------------------------------------
-- The app upserts (room_code, player_id, prop, value) on conflict
-- (room_code, player_id, prop). Refused once the host locks bets.

grant insert (room_code, player_id, prop, value) on public.cn_bets to anon, authenticated;
grant update (room_code, player_id, prop, value) on public.cn_bets to anon, authenticated;

create policy "cn_bets player insert"
  on public.cn_bets for insert
  to anon, authenticated
  with check (
    exists (
      select 1 from public.cn_players p
      where p.id = cn_bets.player_id and p.room_code = cn_bets.room_code
    )
    and not exists (
      select 1 from public.cn_bet_state s
      where s.room_code = cn_bets.room_code and s.locked
    )
  );

create policy "cn_bets player update"
  on public.cn_bets for update
  to anon, authenticated
  using (
    not exists (
      select 1 from public.cn_bet_state s
      where s.room_code = cn_bets.room_code and s.locked
    )
  )
  with check (
    exists (
      select 1 from public.cn_players p
      where p.id = cn_bets.player_id and p.room_code = cn_bets.room_code
    )
    and not exists (
      select 1 from public.cn_bet_state s
      where s.room_code = cn_bets.room_code and s.locked
    )
  );

-- 4. Scoring functions: server (service role) only ----------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('cn_award', 'cn_add_points')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;
