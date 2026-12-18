const test = require("node:test");
const assert = require("node:assert/strict");

const { STATION_COUNT, generatePermanentStations } = require("../scripts/init-stations.js");
const cfg = require("../js/config.js");
const HuntState = require("../js/state.js");
cfg.submissionCooldownMs = 0;
const HuntMigration = require("../js/migration.js");
const { seedTestGame } = require("./test-helpers.js");

test("Station initializer creates exactly 50 permanent, unique, deterministic stations", () => {
  const firstRun = generatePermanentStations();
  const secondRun = generatePermanentStations();

  assert.equal(firstRun.length, 50);
  assert.equal(STATION_COUNT, 50);
  assert.deepEqual(firstRun, secondRun, "Station IDs and QR codes must be deterministic");

  const ids = new Set(firstRun.map((s) => s.id));
  const qrCodes = new Set(firstRun.map((s) => s.qrCode));
  const numbers = firstRun.map((s) => s.questionNumber);

  assert.equal(ids.size, 50);
  assert.equal(qrCodes.size, 50);
  assert.deepEqual(
    numbers,
    Array.from({ length: 50 }, (_, i) => i + 1)
  );
  assert.ok(firstRun.every((s) => s.questionId === null));
  assert.ok(firstRun.every((s) => /^[A-HJ-NP-Z2-9]{6}$/.test(s.qrCode)));
});

test("Default state initializes 50 stations, separates questions/teams/players, and passes integrity checks", () => {
  const state = seedTestGame();

  assert.equal(state.stations.length, 50);
  assert.equal(state.games.length, 1);
  assert.equal(state.games[0].status, "SETUP");
  assert.ok(state.teams.length > 0);
  assert.ok(state.players.length > 0);
  assert.ok(state.players.every((p) => typeof p.id === "string" && p.teamId));
  assert.equal(HuntState.validateStateIntegrity(state), true);
});

test("Data integrity constraints enforce uniqueness, valid references, and normalized question deduplication", () => {
  seedTestGame();

  // Duplicate team name (case-insensitive)
  assert.throws(
    () => HuntState.createTeam({ name: "trailblazers", players: ["Sam"] }),
    /Duplicate team name/i
  );

  // Empty required question fields
  assert.throws(
    () => HuntState.createQuestion({ question: "Valid?", hint: "", answer: "Yes", points: 50 }),
    /required and must not be empty/i
  );

  // Negative points
  assert.throws(
    () => HuntState.createQuestion({ question: "Valid?", hint: "Hint", answer: "Yes", points: -10 }),
    /non-negative/i
  );

  // Duplicate question text (ignoring case, leading/trailing spaces, repeated whitespace)
  const q = HuntState.createQuestion({
    question: "  What color   is the   lighthouse? ",
    hint: "Look up.",
    answer: "White",
    points: 100
  });
  assert.throws(
    () =>
      HuntState.createQuestion({
        question: "what color is the lighthouse?",
        hint: "Another hint",
        answer: "White",
        points: 100
      }),
    /Similar question already exists/i
  );

  // Question cannot be assigned to multiple stations
  const state = HuntState.loadState();
  const s1 = state.stations[20];
  const s2 = state.stations[21];
  HuntState.assignQuestionToStation(s1.id, q.id);
  assert.throws(
    () => HuntState.assignQuestionToStation(s2.id, q.id),
    /assigned to multiple stations/i
  );

  // Station cannot reference nonexistent question
  assert.throws(
    () => HuntState.assignQuestionToStation(s2.id, "nonexistent-question-id"),
    /nonexistent question/i
  );
});

test("Player station view excludes admin-only station description and expected answer", () => {
  const state = seedTestGame();
  const firstStation = state.stations[0];
  const view = HuntState.getPlayerStationView(state, firstStation.qrCode);

  assert.ok(view);
  assert.equal(view.stationId, firstStation.id);
  assert.equal(view.qrCode, firstStation.qrCode);
  assert.equal(view.questionNumber, 1);
  assert.ok(view.question);
  assert.ok(view.hint);
  assert.equal("description" in view, false);
  assert.equal("answer" in view, false);
});

test("Answer attempts, solves, and activity events enforce team-station uniqueness", () => {
  const state = seedTestGame();
  HuntState.transitionGameStatus("REGISTRATION");
  HuntState.transitionGameStatus("LIVE");
  const team = state.teams[0];
  const teamPlayers = HuntState.getTeamPlayers(team.id, state);
  const player1 = teamPlayers[0];
  const player2 = teamPlayers[1];
  const station = state.stations[0];
  const question = state.questions.find((q) => q.id === station.questionId);

  // Incorrect attempt: recorded in answerAttempts, no solve, no points, no activityEvent
  const wrong = HuntState.submitAnswer({
    teamId: team.id,
    playerId: player1.id,
    stationId: station.id,
    submittedAnswer: "WRONG_ANSWER"
  });
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.solve, null);
  assert.equal(wrong.event, null);
  assert.equal(HuntState.getTeamScore(team.id, HuntState.loadState()), 0);
  assert.equal(HuntState.loadState().answerAttempts.length, 1);
  assert.equal(HuntState.loadState().activityEvents.length, 0);

  // First correct attempt: creates solve & activityEvent and awards points
  const correct1 = HuntState.submitAnswer({
    teamId: team.id,
    playerId: player1.id,
    stationId: station.id,
    submittedAnswer: question.answer.toLowerCase()
  });
  assert.equal(correct1.isCorrect, true);
  assert.equal(correct1.alreadySolved, false);
  assert.ok(correct1.solve);
  assert.ok(correct1.event);
  assert.equal(HuntState.getTeamScore(team.id, HuntState.loadState()), question.points);

  // Second correct attempt by teammate for same station: prevented from double-awarding
  const correct2 = HuntState.submitAnswer({
    teamId: team.id,
    playerId: player2.id,
    stationId: station.id,
    submittedAnswer: question.answer
  });
  assert.equal(correct2.isCorrect, true);
  assert.equal(correct2.alreadySolved, true);
  assert.equal(correct2.solve, null);
  assert.equal(correct2.event, null);

  const after = HuntState.loadState();
  assert.equal(after.solves.length, 1);
  assert.equal(after.activityEvents.length, 1);
  assert.equal(after.answerAttempts.length, 3);
  assert.equal(HuntState.getTeamScore(team.id, after), question.points);

  // Direct constraint check on duplicate (teamId, stationId) solve
  const tampered = JSON.parse(JSON.stringify(after));
  tampered.solves.push({ ...tampered.solves[0], id: "dup-solve" });
  assert.throws(() => HuntState.validateStateIntegrity(tampered), /Duplicate solve/i);
});

test("Legacy data migration converts v2 state and reports unmigrated or incomplete records", () => {
  const legacy = {
    updatedAt: "2026-12-17T12:30:00.000Z",
    activeTeamId: "team-trailblazers",
    selectedQuestionCode: "A7B9XQ",
    stations: [
      {
        code: "A7B9XQ",
        clue: "Near the main sundial",
        question: "What Roman numeral marks noon?",
        answer: "XII",
        points: 100
      },
      {
        code: "BAD001",
        clue: "Broken entry",
        question: "",
        answer: "123",
        points: 50
      }
    ],
    teams: [
      {
        id: "team-trailblazers",
        name: "TRAILBLAZERS",
        players: ["Amina", "Brian"],
        solvedCodes: ["A7B9XQ", "MISSING_CODE"]
      }
    ]
  };

  assert.equal(HuntMigration.isLegacyState(legacy), true);
  const { state, report } = HuntMigration.migrateLegacyState(legacy);

  assert.equal(HuntState.validateStateIntegrity(state), true);
  assert.equal(state.stations.length, 50);
  assert.equal(report.migratedCounts.questions, 1);
  assert.equal(report.migratedCounts.teams, 1);
  assert.equal(report.migratedCounts.players, 2);
  assert.equal(report.migratedCounts.solves, 1);
  assert.equal(report.migratedCounts.activityEvents, 1);

  // Legacy clue preserved as admin-only station description
  assert.equal(state.stations[0].description, "Near the main sundial");

  // Unmigrated records (empty question + unknown solved code) are reported, not silently dropped
  assert.equal(report.unmigratedRecords.length, 2);
  assert.ok(report.warnings.length >= 2);
});
