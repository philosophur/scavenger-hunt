const test = require("node:test");
const assert = require("node:assert/strict");

const cfg = require("../js/config.js");
const HuntState = require("../js/state.js");
const { seedTestGame } = require("./test-helpers.js");
cfg.submissionCooldownMs = 0;

function resetClean() {
  return seedTestGame();
}

test("Phase 7 Scenarios 1 & 2: Solving a question updates team score and notifies subscribed scoreboard views", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Alex" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  const observedScores = [];
  const unsubscribe = HuntState.subscribe((nextState) => {
    const ranked = HuntState.getRankedTeams(nextState);
    const entry = ranked.find((t) => t.id === team.id);
    if (entry) observedScores.push(entry.points);
  });

  try {
    await HuntState.submitAnswerAsync({
      teamId: team.id,
      playerId: player.id,
      stationId: st.id,
      submittedAnswer: q.answer
    });

    assert.deepEqual(observedScores, [q.points]);
  } finally {
    unsubscribe();
  }
});

test("Phase 7 Scenarios 3 & 4: Successful solve generates one activity event with solveId; incorrect answers generate none", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Nia" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  // Incorrect answer -> 0 activity events
  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: "WRONG"
  });
  assert.equal(HuntState.loadState().activityEvents.length, 0);

  // Correct answer -> exactly 1 activity event linked to solveId
  const res = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  const state = HuntState.loadState();
  assert.equal(state.activityEvents.length, 1);
  assert.equal(state.activityEvents[0].solveId, res.solve.id);
  assert.equal(state.activityEvents[0].teamId, team.id);
  assert.equal(state.activityEvents[0].playerId, player.id);
  assert.equal(state.activityEvents[0].awardedPoints, q.points);
});

test("Phase 7 Scenarios 5 & 6: Simultaneous solves from two teams emit separate events and rank ties by earliest achievement", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team1 = initial.teams[0];
  const team2 = initial.teams[1];
  const p1 = HuntState.registerPlayer({ teamId: team1.id, name: "Zara" });
  const p2 = HuntState.registerPlayer({ teamId: team2.id, name: "Omar" });
  HuntState.transitionGameStatus("LIVE");

  const st0 = initial.stations[0];
  const q0 = initial.questions.find((item) => item.id === st0.questionId);
  const st1 = initial.stations[1];
  const q1 = initial.questions.find((item) => item.id === st1.questionId);

  // Both teams solve 100-pt stations concurrently
  const [r1, r2] = await Promise.all([
    HuntState.submitAnswerAsync({
      teamId: team1.id,
      playerId: p1.id,
      stationId: st0.id,
      submittedAnswer: q0.answer
    }),
    HuntState.submitAnswerAsync({
      teamId: team2.id,
      playerId: p2.id,
      stationId: st1.id,
      submittedAnswer: q1.answer
    })
  ]);

  assert.ok(r1.event && r2.event);
  assert.notEqual(r1.event.id, r2.event.id);

  // Adjust team2's solve timestamp to be earlier and verify tie-breaker puts team2 first
  const updated = HuntState.updateState((draft) => {
    const s2 = draft.solves.find((s) => s.teamId === team2.id);
    const s1 = draft.solves.find((s) => s.teamId === team1.id);
    s2.solvedAt = "2026-12-18T08:00:00.000Z";
    s1.solvedAt = "2026-12-18T08:05:00.000Z";
  });

  assert.equal(updated.activityEvents.length, 2);
  const ranked = HuntState.getRankedTeams(updated);
  assert.equal(ranked[0].id, team2.id);
  assert.equal(ranked[1].id, team1.id);
});

test("Phase 7 Scenarios 7 & 8: Disconnected scoreboard recovers authoritative scores via pullFromSupabase without duplicating events", async () => {
  const initial = resetClean();
  const team = initial.teams[0];
  const player = HuntState.getTeamPlayers(team.id, initial)[0];
  const st = initial.stations[0];

  const prevSupabase = { ...cfg.supabase };
  const prevFetch = global.fetch;

  try {
    cfg.supabase.enabled = true;
    cfg.supabase.url = "https://mock-project.supabase.co";
    cfg.supabase.anonKey = "mock-anon-key";

    const remoteTables = {
      games: [
        {
          id: cfg.supabase.gameId,
          name: "QR Scavenger Hunt",
          status: "LIVE",
          allow_late_registration: true,
          created_at: "2026-12-18T08:00:00.000Z",
          started_at: "2026-12-18T08:01:00.000Z",
          ended_at: null
        }
      ],
      teams: [{ id: team.id, game_id: cfg.supabase.gameId, name: team.name, created_at: "2026-12-18T08:00:00.000Z" }],
      players: [{ id: player.id, game_id: cfg.supabase.gameId, team_id: team.id, name: player.name, joined_at: "2026-12-18T08:00:00.000Z" }],
      questions: [{ id: st.questionId, game_id: cfg.supabase.gameId, question: "Q?", hint: "H", answer: "A", points: 250, created_at: "2026-12-18T08:00:00.000Z", updated_at: "2026-12-18T08:00:00.000Z" }],
      stations: [{ id: st.id, game_id: cfg.supabase.gameId, qr_code: st.qrCode, question_number: st.questionNumber, description: "", question_id: st.questionId }],
      solves: [{ id: "remote-solve-1", game_id: cfg.supabase.gameId, team_id: team.id, player_id: player.id, station_id: st.id, awarded_points: 250, solved_at: "2026-12-18T08:02:00.000Z" }],
      answer_attempts: [],
      activity_events: [{ id: "remote-ev-1", game_id: cfg.supabase.gameId, player_id: player.id, team_id: team.id, station_id: st.id, awarded_points: 250, created_at: "2026-12-18T08:02:00.000Z" }]
    };

    global.fetch = async (url) => {
      const table = Object.keys(remoteTables).find((t) => url.includes(`/rest/v1/${t}?`));
      return { ok: true, json: async () => (table ? remoteTables[table] : []) };
    };

    const recovered = await HuntState.pullFromSupabase();
    assert.ok(recovered);
    assert.equal(HuntState.getTeamScore(team.id, recovered), 250);
    assert.equal(recovered.activityEvents.length, 1);
    assert.equal(recovered.activityEvents[0].id, "remote-ev-1");
  } finally {
    Object.assign(cfg.supabase, prevSupabase);
    global.fetch = prevFetch;
  }
});

test("Phase 7 Scenario 9: Final scoreboard remains accurate after game finishes", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Tariq" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);
  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  HuntState.transitionGameStatus("FINISHED");
  const state = HuntState.loadState();
  assert.equal(HuntState.getActiveGame(state).status, "FINISHED");
  const ranked = HuntState.getRankedTeams(state);
  assert.equal(ranked[0].id, team.id);
  assert.equal(ranked[0].points, q.points);
  assert.equal(ranked[0].solvedCount, 1);
});
