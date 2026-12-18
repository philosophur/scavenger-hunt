const test = require("node:test");
const assert = require("node:assert/strict");

const HuntState = require("../js/state.js");
const { seedTestGame } = require("./test-helpers.js");

function resetClean() {
  return seedTestGame();
}

test("Scenario A: Complete Game Preparation (stations, questions, teams, registration)", () => {
  const initial = resetClean();
  assert.equal(initial.stations.length, 50);

  // Create new questions and assign to stations 25 and 26
  const q25 = HuntState.createQuestion({
    question: "What is the harbor bell weight?",
    hint: "Read the plaque on the pedestal.",
    answer: "450kg",
    points: 200
  });
  const q26 = HuntState.createQuestion({
    question: "How many arches support the bridge?",
    hint: "Count from the south bank.",
    answer: "5",
    points: 150
  });

  HuntState.assignQuestionToStation(initial.stations[24].id, q25.id);
  HuntState.assignQuestionToStation(initial.stations[25].id, q26.id);
  HuntState.updateStationDescription(initial.stations[24].id, "Admin-only: Harbor Pier");

  // Create and rename a team
  const { team: createdTeam } = HuntState.createTeam({ name: "HARBOUR HAWKS" });
  HuntState.renameTeam(createdTeam.id, "COASTAL HAWKS");

  // Open registration and register players
  HuntState.transitionGameStatus("REGISTRATION");
  const p1 = HuntState.registerPlayer({ teamId: createdTeam.id, name: "Zara" });
  const p2 = HuntState.registerPlayer({ teamId: createdTeam.id, name: "Nia" });

  // Empty player name or invalid team rejected
  assert.throws(() => HuntState.registerPlayer({ teamId: createdTeam.id, name: "   " }));
  assert.throws(() => HuntState.registerPlayer({ teamId: "bad-team-id", name: "Eve" }));

  const state = HuntState.loadState();
  const teamPlayers = HuntState.getTeamPlayers(createdTeam.id, state);
  assert.equal(teamPlayers.length, 2);
  assert.deepEqual(
    teamPlayers.map((p) => p.id),
    [p1.id, p2.id]
  );

  // Player-facing view excludes admin-only description and answer
  const playerView = HuntState.getPlayerStationView(state, state.stations[24].qrCode);
  assert.equal(playerView.question, q25.question);
  assert.equal(playerView.hint, q25.hint);
  assert.equal("description" in playerView, false);
  assert.equal("answer" in playerView, false);
});

test("Scenario B: Full Game Lifecycle (SETUP -> REGISTRATION -> LIVE -> FINISHED)", () => {
  const initial = resetClean();
  const team = initial.teams[0];
  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  // Cannot register in SETUP
  assert.throws(() => HuntState.registerPlayer({ teamId: team.id, name: "Mia" }));

  // Open REGISTRATION
  assert.equal(HuntState.transitionGameStatus("REGISTRATION").status, "REGISTRATION");
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Mia" });

  // Cannot answer in REGISTRATION
  assert.throws(() =>
    HuntState.submitAnswer({
      teamId: team.id,
      playerId: player.id,
      stationId: st.id,
      submittedAnswer: q.answer
    })
  );

  // Start LIVE
  assert.equal(HuntState.transitionGameStatus("LIVE").status, "LIVE");
  const res = HuntState.submitAnswer({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(res.isCorrect, true);
  assert.equal(HuntState.getTeamScore(team.id, HuntState.loadState()), q.points);

  // Finish FINISHED
  assert.equal(HuntState.transitionGameStatus("FINISHED").status, "FINISHED");
  assert.throws(() =>
    HuntState.submitAnswer({
      teamId: team.id,
      playerId: player.id,
      stationId: initial.stations[1].id,
      submittedAnswer: "brass"
    })
  );

  // Results remain accessible
  const ranked = HuntState.getRankedTeams(HuntState.loadState());
  assert.equal(ranked[0].id, team.id);
  assert.equal(ranked[0].points, q.points);
});

test("Scenario C: Multiple Players & Teams (independent sessions, no double-award)", () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team1 = initial.teams[0];
  const team2 = initial.teams[1];

  const t1p1 = HuntState.registerPlayer({ teamId: team1.id, name: "Leo" });
  const t1p2 = HuntState.registerPlayer({ teamId: team1.id, name: "Maya" });
  const t2p1 = HuntState.registerPlayer({ teamId: team2.id, name: "Omar" });

  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);

  // Player 1 on Team 1 solves station
  const r1 = HuntState.submitAnswer({
    teamId: team1.id,
    playerId: t1p1.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(r1.isCorrect, true);
  assert.equal(r1.alreadySolved, false);

  // Player 2 on Team 1 submits same station -> no duplicate points
  const r2 = HuntState.submitAnswer({
    teamId: team1.id,
    playerId: t1p2.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(r2.isCorrect, true);
  assert.equal(r2.alreadySolved, true);

  // Player 1 on Team 2 solves same station independently -> earns points
  const r3 = HuntState.submitAnswer({
    teamId: team2.id,
    playerId: t2p1.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });
  assert.equal(r3.isCorrect, true);
  assert.equal(r3.alreadySolved, false);

  const state = HuntState.loadState();
  assert.equal(HuntState.getTeamScore(team1.id, state), q.points);
  assert.equal(HuntState.getTeamScore(team2.id, state), q.points);
  assert.equal(state.solves.length, 2);
});

test("Scenario D: Persistence across reloads", () => {
  const initial = resetClean();
  HuntState.transitionGameStatus("REGISTRATION");
  const team = initial.teams[0];
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Tariq" });
  HuntState.transitionGameStatus("LIVE");

  const st = initial.stations[0];
  const q = initial.questions.find((item) => item.id === st.questionId);
  HuntState.submitAnswer({
    teamId: team.id,
    playerId: player.id,
    stationId: st.id,
    submittedAnswer: q.answer
  });

  // Reload state from storage
  const reloaded = HuntState.loadState();
  assert.equal(reloaded.games[0].status, "LIVE");
  assert.equal(reloaded.stations.length, 50);
  assert.ok(reloaded.players.some((p) => p.id === player.id));
  assert.equal(HuntState.getTeamScore(team.id, reloaded), q.points);
});
