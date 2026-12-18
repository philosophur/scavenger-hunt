-- Phase 1: QR Scavenger Hunt Core Relational Schema (PostgreSQL / Supabase)
-- Enforces entity separation, permanent station identities, and database-level uniqueness.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Games
-- ---------------------------------------------------------------------------
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  status text not null default 'SETUP'
    check (status in ('SETUP', 'REGISTRATION', 'LIVE', 'FINISHED')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);

-- ---------------------------------------------------------------------------
-- 2. Teams (unique name per game, case-insensitive)
-- ---------------------------------------------------------------------------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);

create unique index if not exists teams_unique_name_per_game_idx
  on public.teams (game_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------
-- 3. Players (explicit team relationship, independent unique IDs)
-- ---------------------------------------------------------------------------
create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  joined_at timestamptz not null default now()
);

create index if not exists players_game_team_idx
  on public.players (game_id, team_id);

-- ---------------------------------------------------------------------------
-- 4. Questions (exactly 3 content fields: question, hint, answer)
-- ---------------------------------------------------------------------------
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  question text not null check (length(btrim(question)) > 0),
  hint text not null check (length(btrim(hint)) > 0),
  answer text not null check (length(btrim(answer)) > 0),
  points integer not null default 100 check (points >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent duplicate question text within a game (normalized: trim, collapse whitespace, lowercase)
create unique index if not exists questions_unique_normalized_text_idx
  on public.questions (game_id, lower(regexp_replace(btrim(question), '\s+', ' ', 'g')));

-- ---------------------------------------------------------------------------
-- 5. Stations (50 permanent QR records, independent of question creation)
-- ---------------------------------------------------------------------------
create table if not exists public.stations (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  qr_code char(6) not null check (qr_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  question_number integer not null check (question_number between 1 and 50),
  description text not null default '',
  question_id uuid references public.questions(id) on delete set null,
  constraint stations_unique_qr_code unique (qr_code),
  constraint stations_unique_question_number_per_game unique (game_id, question_number),
  constraint stations_unique_question_assignment unique (question_id)
);

create index if not exists stations_game_idx
  on public.stations (game_id, question_number);

-- ---------------------------------------------------------------------------
-- 6. Solves (authoritative team completion & scoring; 1 solve per team+station)
-- ---------------------------------------------------------------------------
create table if not exists public.solves (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  station_id uuid not null references public.stations(id) on delete cascade,
  awarded_points integer not null check (awarded_points >= 0),
  solved_at timestamptz not null default now(),
  constraint solves_unique_team_station unique (team_id, station_id)
);

create index if not exists solves_game_team_idx
  on public.solves (game_id, team_id);

-- ---------------------------------------------------------------------------
-- 7. Answer Attempts (all submissions, independent of solves)
-- ---------------------------------------------------------------------------
create table if not exists public.answer_attempts (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  station_id uuid not null references public.stations(id) on delete cascade,
  submitted_answer text not null,
  is_correct boolean not null,
  submitted_at timestamptz not null default now()
);

create index if not exists answer_attempts_game_station_idx
  on public.answer_attempts (game_id, station_id, submitted_at desc);

-- ---------------------------------------------------------------------------
-- 8. Activity Events (lightweight feed for live scoreboard)
-- ---------------------------------------------------------------------------
create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  station_id uuid not null references public.stations(id) on delete cascade,
  awarded_points integer not null check (awarded_points >= 0),
  created_at timestamptz not null default now()
);

create index if not exists activity_events_game_created_idx
  on public.activity_events (game_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 9. Player-facing view (explicitly excludes station.description)
-- ---------------------------------------------------------------------------
create or replace view public.player_station_view as
select
  s.id as station_id,
  s.game_id,
  s.qr_code,
  s.question_number,
  s.question_id,
  q.question,
  q.hint,
  q.points
from public.stations s
left join public.questions q on q.id = s.question_id;

-- ---------------------------------------------------------------------------
-- 10. Realtime publication for scoreboard & live updates
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.games,
      public.teams,
      public.players,
      public.stations,
      public.questions,
      public.solves,
      public.activity_events;
  end if;
end $$;
