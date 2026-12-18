-- Phase 2, 3 & 4: Lifecycle flags, game history, and atomic answer validation RPC

alter table public.games
  add column if not exists allow_late_registration boolean not null default true;

alter table public.solves
  drop constraint if exists solves_unique_game_team_station;
alter table public.solves
  add constraint solves_unique_game_team_station unique (game_id, team_id, station_id);

-- Phase 2 allows admin override on duplicate question warnings; drop hard unique index
drop index if exists public.questions_unique_normalized_text_idx;

-- Atomic server-side answer validation and solve recording.
-- Guarantees:
--   1. Only LIVE games accept submissions.
--   2. Player and team must belong to the game.
--   3. Expected answer is never exposed to players and blank answers never match.
--   4. Concurrent correct submissions by teammates cannot double-award points.
create or replace function public.submit_answer_atomic(
  p_game_id uuid,
  p_team_id uuid,
  p_player_id uuid,
  p_station_id uuid,
  p_submitted_answer text
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_game record;
  v_team record;
  v_player record;
  v_station record;
  v_question record;
  v_trimmed text;
  v_expected text;
  v_is_correct boolean;
  v_already_solved boolean;
  v_attempt_id uuid;
  v_solve_id uuid;
  v_event_id uuid;
begin
  v_trimmed := btrim(coalesce(p_submitted_answer, ''));
  if length(v_trimmed) = 0 then
    raise exception 'Submitted answer must not be empty.';
  end if;

  select * into v_game from public.games where id = p_game_id;
  if not found then
    raise exception 'Game not found.';
  end if;

  if v_game.status <> 'LIVE' then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'GAME_NOT_LIVE',
      'gameStatus', v_game.status
    );
  end if;

  select * into v_team from public.teams where id = p_team_id and game_id = p_game_id;
  if not found then
    raise exception 'Team does not belong to active game.';
  end if;

  select * into v_player from public.players where id = p_player_id and team_id = p_team_id and game_id = p_game_id;
  if not found then
    raise exception 'Player does not belong to team in active game.';
  end if;

  select * into v_station from public.stations where id = p_station_id and game_id = p_game_id;
  if not found then
    raise exception 'Station not found.';
  end if;

  if v_station.question_id is null then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'UNASSIGNED_STATION'
    );
  end if;

  select * into v_question from public.questions where id = v_station.question_id and game_id = p_game_id;
  if not found then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'UNASSIGNED_STATION'
    );
  end if;

  v_expected := btrim(coalesce(v_question.answer, ''));
  if length(v_expected) = 0 then
    return jsonb_build_object(
      'accepted', false,
      'reason', 'INVALID_EXPECTED_ANSWER'
    );
  end if;
  v_is_correct := lower(v_trimmed) = lower(v_expected);

  insert into public.answer_attempts (game_id, team_id, player_id, station_id, submitted_answer, is_correct)
  values (p_game_id, p_team_id, p_player_id, p_station_id, v_trimmed, v_is_correct)
  returning id into v_attempt_id;

  if not v_is_correct then
    return jsonb_build_object(
      'accepted', true,
      'isCorrect', false,
      'alreadySolved', false,
      'attemptId', v_attempt_id
    );
  end if;

  insert into public.solves (game_id, team_id, player_id, station_id, awarded_points)
  values (p_game_id, p_team_id, p_player_id, p_station_id, v_question.points)
  on conflict (game_id, team_id, station_id) do nothing
  returning id into v_solve_id;

  if v_solve_id is null then
    v_already_solved := true;
  else
    v_already_solved := false;
    insert into public.activity_events (game_id, player_id, team_id, station_id, awarded_points)
    values (p_game_id, p_player_id, p_team_id, p_station_id, v_question.points)
    returning id into v_event_id;
  end if;

  return jsonb_build_object(
    'accepted', true,
    'isCorrect', true,
    'alreadySolved', v_already_solved,
    'attemptId', v_attempt_id,
    'solveId', v_solve_id,
    'eventId', v_event_id,
    'awardedPoints', case when v_already_solved then 0 else v_question.points end
  );
end;
$$;
