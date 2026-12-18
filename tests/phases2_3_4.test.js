const test = require("node:test");
const assert = require("node:assert/strict");

const HuntState = require("../js/state.js");
const { seedTestGame } = require("./test-helpers.js");

function resetToCleanState() {
  return seedTestGame();
}

test("Phase 2: Station QR codes remain permanent across question edits, reassignments, and deletions", () => {
  const initial = resetToCleanState();
  const station = initial.stations[20]; // unassigned station #21
  const originalQr = station.qrCode;
  const originalId = station.id;

  const q1 = HuntState.createQuestion({
    question: "What is the lighthouse height?",
    hint: "Check the sign at the base.",
    answer: "42m",
    points: 150
  });

  // Assign q1 -> station
  HuntState.assignQuestionToStation(station.id, q1.id);
  let state = HuntState.loadState();
  assert.equal(state.stations[20].questionId, q1.id);
  assert.equal(state.stations[20].qrCode, originalQr);

  // Edit q1 -> QR code unchanged
  HuntState.updateQuestion(q1.id, { points: 250 });
  state = HuntState.loadState();
  assert.equal(state.stations[20].qrCode, originalQr);
  assert.equal(state.stations[20].id, originalId);

  // Replacing occupied station requires forceReplace
  const q2 = HuntState.createQuestion({
    question: "What year was the pier built?",
    hint: "Look near the entrance gate.",
    answer: "1908",
    points: 200
  });
  assert.throws(
    () => HuntState.assignQuestionToStation(station.id, q2.id),
    (err) => err.code === "STATION_OCCUPIED"
  );
  HuntState.assignQuestionToStation(station.id, q2.id, { forceReplace: true });
  assert.equal(HuntState.loadState().stations[20].questionId, q2.id);
  assert.equal(HuntState.loadState().stations[20].qrCode, originalQr);

  // Delete q2 -> station becomes unassigned, QR code unchanged
  HuntState.deleteQuestion(q2.id);
  state = HuntState.loadState();
  assert.equal(state.stations[20].questionId, null);
  assert.equal(state.stations[20].qrCode, originalQr);
});

test("Phase 2: Duplicate question detection catches punctuation/case/whitespace differences and supports override", () => {
  resetToCleanState();

  HuntState.createQuestion({
    question: "What year was the bell cast?",
    hint: "Look near the rim.",
    answer: "1894",
    points: 100
  });

  assert.throws(
    () =>
      HuntState.createQuestion({
        question: "  what   year was the bell cast?! ",
        hint: "Different hint",
        answer: "1894",
        points: 100
      }),
    (err) => err.code === "DUPLICATE_QUESTION"
  );

  // Explicit override succeeds
  const overridden = HuntState.createQuestion({
    question: "  what   year was the bell cast?! ",
    hint: "Different hint",
    answer: "1894",
    points: 100,
    allowDuplicateOverride: true
  });
  assert.ok(overridden.id);
});

test("Phase 2: QR URL builder and token extraction resolve station tokens cleanly", () => {
  const url = HuntState.buildStationUrl("ab23cd", "https://example.github.io/hunt/admin.html");
  assert.equal(url, "https://example.github.io/hunt/index.html?station=AB23CD");
  assert.equal(HuntState.extractQrToken(url), "AB23CD");
  assert.equal(HuntState.extractQrToken("  ab23cd "), "AB23CD");
});

test("Phase 3: Game lifecycle transitions, registration rules, and gameplay gating", () => {
  const initial = resetToCleanState();
  const team = initial.teams[0];
  const station = initial.stations[0];
  const question = initial.questions.find((q) => q.id === station.questionId);

  // SETUP: registration and answer submission are blocked
  assert.throws(
    () => HuntState.registerPlayer({ teamId: team.id, name: "Alex" }),
    (err) => err.code === "REGISTRATION_CLOSED"
  );

  // Invalid transition SETUP -> LIVE directly
  assert.throws(
    () => HuntState.transitionGameStatus("LIVE"),
    (err) => err.code === "INVALID_TRANSITION"
  );

  // SETUP -> REGISTRATION
  let game = HuntState.transitionGameStatus("REGISTRATION");
  assert.equal(game.status, "REGISTRATION");

  const player = HuntState.registerPlayer({ teamId: team.id, name: "Alex" });
  assert.equal(player.teamId, team.id);
  assert.equal(player.name, "Alex");

  // Answer submission blocked during REGISTRATION
  assert.throws(
    () =>
      HuntState.submitAnswer({
        teamId: team.id,
        playerId: player.id,
        stationId: station.id,
        submittedAnswer: question.answer
      }),
    (err) => err.code === "GAME_NOT_LIVE"
  );

  // REGISTRATION -> LIVE
  game = HuntState.transitionGameStatus("LIVE");
  assert.equal(game.status, "LIVE");
  assert.ok(game.startedAt);

  // Late registration allowed by default, then disabled
  const latePlayer = HuntState.registerPlayer({ teamId: team.id, name: "Jordan" });
  assert.ok(latePlayer.id);
  HuntState.setLateRegistration(false);
  assert.throws(
    () => HuntState.registerPlayer({ teamId: team.id, name: "Sam" }),
    (err) => err.code === "LATE_REGISTRATION_DISABLED"
  );

  // LIVE -> FINISHED blocks further submissions
  game = HuntState.transitionGameStatus("FINISHED");
  assert.equal(game.status, "FINISHED");
  assert.ok(game.endedAt);
  assert.throws(
    () =>
      HuntState.submitAnswer({
        teamId: team.id,
        playerId: player.id,
        stationId: station.id,
        submittedAnswer: question.answer
      }),
    (err) => err.code === "GAME_NOT_LIVE"
  );
});

test("Phase 3 & 4: Scoring tie-breakers, activity feed formatting, CSV exports, and game reset", () => {
  const initial = resetToCleanState();
  HuntState.transitionGameStatus("REGISTRATION");
  HuntState.transitionGameStatus("LIVE");

  const teamA = initial.teams[0];
  const teamB = initial.teams[1];
  const playerA = HuntState.getTeamPlayers(teamA.id, initial)[0];
  const playerB = HuntState.getTeamPlayers(teamB.id, initial)[0];

  // Station 0 (100 pts) and Station 4 (150 pts)
  const st0 = initial.stations[0];
  const q0 = initial.questions.find((q) => q.id === st0.questionId);
  const st1 = initial.stations[1];
  const q1 = initial.questions.find((q) => q.id === st1.questionId);
  const st4 = initial.stations[4];
  const q4 = initial.questions.find((q) => q.id === st4.questionId);

  // Team A solves 1 question worth 150? Let's make Team A solve st0 (100) + st1 (100) = 200 pts (2 solves)
  HuntState.submitAnswer({
    teamId: teamA.id,
    playerId: playerA.id,
    stationId: st0.id,
    submittedAnswer: q0.answer
  });
  HuntState.submitAnswer({
    teamId: teamA.id,
    playerId: playerA.id,
    stationId: st1.id,
    submittedAnswer: q1.answer
  });

  // Team B solves 1 question worth 150 pts
  const resB = HuntState.submitAnswer({
    teamId: teamB.id,
    playerId: playerB.id,
    stationId: st4.id,
    submittedAnswer: q4.answer
  });

  const state = HuntState.loadState();
  const ranked = HuntState.getRankedTeams(state);
  assert.equal(ranked[0].id, teamA.id);
  assert.equal(ranked[0].points, 200);
  assert.equal(ranked[1].id, teamB.id);
  assert.equal(ranked[1].points, 150);

  const msg = HuntState.formatActivityMessage(resB.event, state);
  assert.ok(msg.includes(playerB.name));
  assert.ok(msg.includes(teamB.name));
  assert.ok(msg.includes(`Question ${st4.questionNumber}`));
  assert.ok(msg.includes(`${q4.points} points`));

  // CSV Exports
  const csvs = HuntState.buildCsvExports(state);
  assert.ok(csvs.rankings.includes("Rank,Team,Players"));
  assert.ok(csvs.solves.includes(teamA.name));
  assert.ok(csvs.complete.includes("=== TEAM RANKINGS ==="));

  // Reset Game reverts to clean state: 50 stations, 0 questions, 0 teams, 0 players, 0 solves
  HuntState.transitionGameStatus("FINISHED");
  const archived = HuntState.resetGame();
  assert.ok(archived);
  const afterReset = HuntState.loadState();
  assert.equal(afterReset.games[0].status, "SETUP");
  assert.equal(afterReset.stations.length, 50);
  assert.equal(afterReset.questions.length, 0);
  assert.equal(afterReset.teams.length, 0);
  assert.equal(afterReset.players.length, 0);
  assert.equal(afterReset.solves.length, 0);
  assert.equal(afterReset.answerAttempts.length, 0);
  assert.equal(afterReset.activityEvents.length, 0);
  assert.equal(afterReset.gameHistory.length, 1);
});
