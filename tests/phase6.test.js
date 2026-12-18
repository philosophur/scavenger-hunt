const test = require("node:test");
const assert = require("node:assert/strict");

const cfg = require("../js/config.js");
const HuntState = require("../js/state.js");
const { seedTestGame } = require("./test-helpers.js");
cfg.submissionCooldownMs = 0;

function resetClean() {
  return seedTestGame();
}

test("Phase 6 Scenario A: Correct Answer (case-insensitive & trimmed) awards configured points and records solve", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Amina" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  const res = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: `  ${q.answer.toLowerCase()}  `
  });

  assert.equal(res.isCorrect, true);
  assert.equal(res.alreadySolved, false);
  assert.equal(res.awardedPoints, q.points);

  const state = HuntState.loadState();
  assert.equal(state.solves.length, 1);
  assert.equal(state.solves[0].playerId, player.id);
  assert.equal(state.solves[0].teamId, team.id);
  assert.equal(state.solves[0].stationId, st.id);
  assert.equal(state.solves[0].awardedPoints, q.points);
  assert.equal(HuntState.getTeamScore(team.id, state), q.points);
});

test("Phase 6 Scenario B: Incorrect Answer records attempt, awards 0 points, keeps station unlocked for retry", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Brian" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  const wrong = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: "WRONG_ANSWER"
  });
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.awardedPoints, 0);

  let state = HuntState.loadState();
  assert.equal(state.answerAttempts.length, 1);
  assert.equal(state.answerAttempts[0].isCorrect, false);
  assert.equal(state.solves.length, 0);
  assert.equal(HuntState.getTeamScore(team.id, state), 0);

  // Retry succeeds
  const retry = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(retry.isCorrect, true);
  assert.equal(retry.awardedPoints, q.points);
});

test("Phase 6 Scenario C: Empty Answer is rejected without creating attempts or solves", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Chloe" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];

  await assert.rejects(
    () =>
      HuntState.submitAnswerAsync({
        teamId: team.id,
        playerId: player.id,
        stationId: st.id,
        submittedAnswer: "   "
      }),
    /must not be empty/i
  );

  const state = HuntState.loadState();
  assert.equal(state.answerAttempts.length, 0);
  assert.equal(state.solves.length, 0);
  assert.equal(HuntState.getTeamScore(team.id, state), 0);
});

test("Phase 6 Scenario D: Duplicate Submission returns alreadySolved and awards 0 additional points", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "David" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  const dup = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  assert.equal(dup.isCorrect, true);
  assert.equal(dup.alreadySolved, true);
  assert.equal(dup.awardedPoints, 0);

  const state = HuntState.loadState();
  assert.equal(state.solves.length, 1);
  assert.equal(HuntState.getTeamScore(team.id, state), q.points);
});

test("Phase 6 Scenario E: Simultaneous Submissions by teammates produce exactly one solve and one point award", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const p1 = HuntState.registerPlayer({ teamId: team.id, name: "Player A" });
  const p2 = HuntState.registerPlayer({ teamId: team.id, name: "Player B" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  const [r1, r2] = await Promise.all([
    HuntState.submitAnswerAsync({
      teamId: team.id,
      playerId: p1.id,
      stationId: st.id,
      submittedAnswer: q.answer
    }),
    HuntState.submitAnswerAsync({
      teamId: team.id,
      playerId: p2.id,
      stationId: st.id,
      submittedAnswer: q.answer
    })
  ]);

  assert.equal(r1.isCorrect, true);
  assert.equal(r2.isCorrect, true);
  assert.equal(r1.awardedPoints + r2.awardedPoints, q.points);
  assert.equal([r1.alreadySolved, r2.alreadySolved].filter(Boolean).length, 1);

  const state = HuntState.loadState();
  assert.equal(state.solves.length, 1);
  assert.equal(HuntState.getTeamScore(team.id, state), q.points);
});

test("Phase 6 Scenario F: Different Teams can solve the same station independently", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team1 = initial.teams[0];
  const team2 = initial.teams[1];
  const p1 = HuntState.registerPlayer({ teamId: team1.id, name: "Elena" });
  const p2 = HuntState.registerPlayer({ teamId: team2.id, name: "Farid" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  const r1 = await HuntState.submitAnswerAsync({
    teamId: team1.id,
    playerId: p1.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  const r2 = await HuntState.submitAnswerAsync({
    teamId: team2.id,
    playerId: p2.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  assert.equal(r1.awardedPoints, q.points);
  assert.equal(r2.awardedPoints, q.points);
  const state = HuntState.loadState();
  assert.equal(HuntState.getTeamScore(team1.id, state), q.points);
  assert.equal(HuntState.getTeamScore(team2.id, state), q.points);
});

test("Phase 6 Scenario G: Only LIVE game accepts answer submissions", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Grace" });
  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  await assert.rejects(
    () =>
      HuntState.submitAnswerAsync({
        teamId: team.id,
        playerId: player.id,
        stationId: st.id,
        submittedAnswer: q.answer
      }),
    (err) => err.code === "GAME_NOT_LIVE"
  );

  HuntState.transitionGameStatus("LIVE");
  const liveRes = await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(liveRes.isCorrect, true);

  HuntState.transitionGameStatus("FINISHED");
  await assert.rejects(
    () =>
      HuntState.submitAnswerAsync({
        teamId: team.id,
        playerId: player.id,
        stationId: initial.stations[1].id,
        submittedAnswer: "brass"
      }),
    (err) => err.code === "GAME_NOT_LIVE"
  );
});

test("Phase 6 Scenario H: Historical solve preserves original awardedPoints after question points are updated", async () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Hassan" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);
  const originalPoints = q.points;

  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  // Admin changes question points after the solve
  HuntState.updateQuestion(q.id, { points: originalPoints + 50 });

  const state = HuntState.loadState();
  assert.equal(state.solves[0].awardedPoints, originalPoints);
  assert.equal(HuntState.getTeamScore(team.id, state), originalPoints);
});
