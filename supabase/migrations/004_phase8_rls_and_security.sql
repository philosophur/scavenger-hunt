-- Phase 8 & 9: Row-Level Security (RLS) & Access Protection
-- Keeps answer validation and scoring backend-authoritative while allowing
-- legitimate player registration, station viewing, and live scoreboard reads.

alter table public.games enable row level security;
alter table public.teams enable row level security;
alter table public.players enable row level security;
alter table public.stations enable row level security;
alter table public.questions enable row level security;
alter table public.solves enable row level security;
alter table public.answer_attempts enable row level security;
alter table public.activity_events enable row level security;

-- Public read access for non-sensitive game/scoreboard data
drop policy if exists "Public read games" on public.games;
create policy "Public read games" on public.games
  for select to anon, authenticated using (true);

drop policy if exists "Public read teams" on public.teams;
create policy "Public read teams" on public.teams
  for select to anon, authenticated using (true);

drop policy if exists "Public read players" on public.players;
create policy "Public read players" on public.players
  for select to anon, authenticated using (true);

drop policy if exists "Public read solves" on public.solves;
create policy "Public read solves" on public.solves
  for select to anon, authenticated using (true);

drop policy if exists "Public read activity_events" on public.activity_events;
create policy "Public read activity_events" on public.activity_events
  for select to anon, authenticated using (true);

-- Players may register only when game is in REGISTRATION, or LIVE with late registration enabled
drop policy if exists "Players register when open" on public.players;
create policy "Players register when open" on public.players
  for insert to anon, authenticated
  with check (
    exists (
      select 1 from public.games g
      where g.id = game_id
        and (
          g.status = 'REGISTRATION'
          or (g.status = 'LIVE' and g.allow_late_registration = true)
        )
    )
  );

-- Protect questions.answer and stations.description from direct anon table reads;
-- players read via public.player_station_view and submit via submit_answer_atomic().
revoke all on public.questions from anon;
revoke all on public.stations from anon;
revoke all on public.answer_attempts from anon;
grant select on public.player_station_view to anon, authenticated;
grant execute on function public.submit_answer_atomic(uuid, uuid, uuid, uuid, text) to anon, authenticated;

-- Authenticated (organizer) full access
drop policy if exists "Authenticated manage games" on public.games;
create policy "Authenticated manage games" on public.games
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage teams" on public.teams;
create policy "Authenticated manage teams" on public.teams
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage players" on public.players;
create policy "Authenticated manage players" on public.players
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage stations" on public.stations;
create policy "Authenticated manage stations" on public.stations
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage questions" on public.questions;
create policy "Authenticated manage questions" on public.questions
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage solves" on public.solves;
create policy "Authenticated manage solves" on public.solves
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage answer_attempts" on public.answer_attempts;
create policy "Authenticated manage answer_attempts" on public.answer_attempts
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated manage activity_events" on public.activity_events;
create policy "Authenticated manage activity_events" on public.activity_events
  for all to authenticated using (true) with check (true);
