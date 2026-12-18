const test = require("node:test");
const assert = require("node:assert/strict");

const cfg = require("../js/config.js");
const HuntState = require("../js/state.js");
const { seedTestGame } = require("./test-helpers.js");

function resetClean() {
  return seedTestGame();
}

test("Phase 5: Discarding/skipping a question does not create attempts or solves and allows revisiting", () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  HuntState.transitionGameStatus("LIVE");

  const st0 = initial.stations[0];
  const team = initial.teams[0];
  const player = HuntState.getTeamPlayers(team.id, initial)[0];

  HuntState.setPlayerSession({ teamId: team.id, playerId: player.id });
  assert.equal(
    HuntState.getQuestionInteractionState(HuntState.loadState(), HuntState.getPlayerSession(), team.id, st0.id),
    "AVAILABLE"
  );

  HuntState.markStationViewedInSession(st0);
  const activeSess = HuntState.getPlayerSession();
  assert.ok(activeSess.sessionId);
  assert.equal(activeSess.currentlyViewedStationId, st0.id);
  assert.ok(activeSess.viewedStationIds.includes(st0.id));
  assert.equal(
    HuntState.getQuestionInteractionState(HuntState.loadState(), activeSess, team.id, st0.id),
    "ACTIVE"
  );

  const afterDiscard = HuntState.discardStationInSession(st0.id);
  assert.equal(afterDiscard.selectedQrCode, "");
  assert.ok(afterDiscard.discardedStationIds.includes(st0.id));
  assert.equal(
    HuntState.getQuestionInteractionState(HuntState.loadState(), afterDiscard, team.id, st0.id),
    "DISCARDED"
  );

  // No answerAttempts or solves created
  const state = HuntState.loadState();
  assert.equal(state.answerAttempts.length, 0);
  assert.equal(state.solves.length, 0);

  // Revisiting clears discard and allows solving
  const afterRevisit = HuntState.markStationViewedInSession(st0);
  assert.equal(afterRevisit.discardedStationIds.includes(st0.id), false);

  const q0 = state.questions.find((q) => q.id === st0.questionId);
  const res = HuntState.submitAnswer({
    teamId: team.id,
    playerId: player.id,
    stationId: st0.id,
    submittedAnswer: q0.answer
  });
  assert.equal(res.isCorrect, true);
  assert.equal(HuntState.getTeamScore(team.id, HuntState.loadState()), q0.points);
  assert.equal(
    HuntState.getQuestionInteractionState(HuntState.loadState(), HuntState.getPlayerSession(), team.id, st0.id),
    "SOLVED"
  );
});

test("Phase 5: Team-specific locking prevents duplicate solves for one team without blocking other teams", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  HuntState.transitionGameStatus("LIVE");

  const teamA = initial.teams[0];
  const teamB = initial.teams[1];
  const pA1 = HuntState.getTeamPlayers(teamA.id, initial)[0];
  const pA2 = HuntState.getTeamPlayers(teamA.id, initial)[1];
  const pB1 = HuntState.getTeamPlayers(teamB.id, initial)[0];
  const st0 = initial.stations[0];
  const q0 = initial.questions.find((q) => q.id === st0.questionId);

  const r1 = await HuntState.submitAnswerAsync({
    teamId: teamA.id,
    playerId: pA1.id,
    stationId: st0.id,
    submittedAnswer: q0.answer
  });
  assert.equal(r1.isCorrect, true);
  assert.equal(r1.alreadySolved, false);
  assert.equal(r1.awardedPoints, q0.points);

  // Teammate on Team A is blocked from earning duplicate points
  const r2 = await HuntState.submitAnswerAsync({
    teamId: teamA.id,
    playerId: pA2.id,
    stationId: st0.id,
    submittedAnswer: q0.answer
  });
  assert.equal(r2.isCorrect, true);
  assert.equal(r2.alreadySolved, true);
  assert.equal(r2.awardedPoints, 0);

  // Team B can still solve the same station
  const r3 = await HuntState.submitAnswerAsync({
    teamId: teamB.id,
    playerId: pB1.id,
    stationId: st0.id,
    submittedAnswer: q0.answer
  });
  assert.equal(r3.isCorrect, true);
  assert.equal(r3.alreadySolved, false);
  assert.equal(r3.awardedPoints, q0.points);
});

test("Phase 6: submitAnswerAsync invokes Supabase submit_answer_atomic RPC when enabled", async () => {
  const initial = resetClean();
  const team = initial.teams[0];
  const player = HuntState.getTeamPlayers(team.id, initial)[0];
  const st0 = initial.stations[0];

  const prevSupabase = { ...cfg.supabase };
  const prevFetch = global.fetch;
  const calls = [];

  try {
    cfg.supabase.enabled = true;
    cfg.supabase.url = "https://mock-project.supabase.co";
    cfg.supabase.anonKey = "mock-anon-key";

    global.fetch = async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith("/rest/v1/rpc/submit_answer_atomic")) {
        return {
          ok: true,
          json: async () => ({
            accepted: true,
            isCorrect: true,
            alreadySolved: false,
            attemptId: "att-1",
            solveId: "sol-1",
            eventId: "ev-1",
            awardedPoints: 100
          })
        };
      }
      // pullFromSupabase table GETs
      return {
        ok: true,
        json: async () => []
      };
    };

    const res = await HuntState.submitAnswerAsync({
      teamId: team.id,
      playerId: player.id,
      stationId: st0.id,
      submittedAnswer: "XII"
    });

    assert.equal(res.isCorrect, true);
    assert.equal(res.alreadySolved, false);
    assert.equal(res.awardedPoints, 100);
    assert.equal(calls[0].url, "https://mock-project.supabase.co/rest/v1/rpc/submit_answer_atomic");
    const body = JSON.parse(calls[0].opts.body);
    assert.equal(body.p_team_id, team.id);
    assert.equal(body.p_player_id, player.id);
    assert.equal(body.p_station_id, st0.id);
    assert.equal(body.p_submitted_answer, "XII");
  } finally {
    Object.assign(cfg.supabase, prevSupabase);
    global.fetch = prevFetch;
  }
});
