const test = require("node:test");
const assert = require("node:assert/strict");

const {
  STATION_COUNT,
  SUPPLIED_TOKENS,
  validateRegistryTokens,
  generatePermanentStations
} = require("../scripts/init-stations.js");
const HuntState = require("../js/state.js");
const HuntZip = require("../js/zip.js");

test("Station Registry: Clean default state has 50 supplied QR tokens and zero test data", () => {
  const clean = HuntState.saveState(HuntState.createDefaultState(), {
    broadcast: false,
    syncRemote: false
  });

  assert.equal(clean.stations.length, 50);
  assert.equal(clean.questions.length, 0);
  assert.equal(clean.teams.length, 0);
  assert.equal(clean.players.length, 0);
  assert.equal(clean.solves.length, 0);
  assert.equal(clean.answerAttempts.length, 0);
  assert.equal(clean.activityEvents.length, 0);

  // Verify exact station numbers 1..50, exact supplied tokens, and empty descriptions
  clean.stations.forEach((s, idx) => {
    assert.equal(s.questionNumber, idx + 1);
    assert.equal(s.qrCode, SUPPLIED_TOKENS[idx]);
    assert.equal(s.description, "");
    assert.equal(s.questionId, null);
  });

  // All 50 tokens are unique
  assert.equal(new Set(clean.stations.map((s) => s.qrCode)).size, 50);
});

test("Station Registry: Re-running initialization is idempotent and detects conflicts", () => {
  const first = generatePermanentStations();
  const second = generatePermanentStations(undefined, first);
  assert.equal(second.length, STATION_COUNT);
  assert.deepEqual(first, second);

  // Conflicting token for Station 1 must be reported
  const conflicting = [{ ...first[0], qrCode: "ZZZZZZ" }];
  assert.throws(() => validateRegistryTokens(SUPPLIED_TOKENS, conflicting), /conflicting token/i);
});

test("Physical Location Descriptions: Add, edit, clear, persist, and keep private from players", () => {
  const clean = HuntState.saveState(HuntState.createDefaultState(), {
    broadcast: false,
    syncRemote: false
  });
  const st1 = clean.stations[0];
  const originalQr = st1.qrCode;

  // Add
  HuntState.updateStationDescription(st1.id, "Behind the reception desk");
  assert.equal(HuntState.loadState().stations[0].description, "Behind the reception desk");

  // Edit
  HuntState.updateStationDescription(st1.id, "Near the main entrance");
  let reloaded = HuntState.loadState();
  assert.equal(reloaded.stations[0].description, "Near the main entrance");
  assert.equal(reloaded.stations[0].qrCode, originalQr);

  // Player-facing view must never expose description
  const playerView = HuntState.getPlayerStationView(reloaded, originalQr);
  assert.equal(playerView.stationId, st1.id);
  assert.equal("description" in playerView, false);

  // Clear
  HuntState.updateStationDescription(st1.id, "");
  reloaded = HuntState.loadState();
  assert.equal(reloaded.stations[0].description, "");
  assert.equal(reloaded.stations[0].qrCode, originalQr);
});

test("Plain-text QR tokens resolve to exact stations and ZIP archive packages all 50 PNG entries", () => {
  const clean = HuntState.saveState(HuntState.createDefaultState(), {
    broadcast: false,
    syncRemote: false
  });

  // Every supplied token resolves to its exact station
  SUPPLIED_TOKENS.forEach((token, idx) => {
    const view = HuntState.getPlayerStationView(clean, token);
    assert.ok(view);
    assert.equal(view.questionNumber, idx + 1);
    assert.equal(view.qrCode, token);
  });

  // Build 50-entry ZIP archive with predictable filenames
  const entries = clean.stations.map((s) => ({
    name: `station-${String(s.questionNumber).padStart(2, "0")}-${s.qrCode}.png`,
    data: new Uint8Array([137, 80, 78, 71])
  }));
  const zipBytes = HuntZip.buildZip(entries);
  assert.ok(zipBytes instanceof Uint8Array);
  assert.ok(zipBytes.length > 0);
  // ZIP local file header signature PK\x03\x04
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);
  const zipStr = Buffer.from(zipBytes).toString("utf8");
  assert.ok(zipStr.includes("station-01-K7M2Q9.png"));
  assert.ok(zipStr.includes("station-50-C8R4K7.png"));
});

test("Reset button always reverts to clean state with only the 50 permanent QR codes", async () => {
  const clean = HuntState.saveState(HuntState.createDefaultState(), {
    broadcast: false,
    syncRemote: false
  });

  HuntState.updateStationDescription(clean.stations[0].id, "At the fountain");
  const { team } = HuntState.createTeam({ name: "TESTERS" });
  const q = HuntState.createQuestion({
    question: "Sample?",
    hint: "Hint",
    answer: "Yes",
    points: 100
  });
  HuntState.assignQuestionToStation(clean.stations[0].id, q.id);
  HuntState.transitionGameStatus("REGISTRATION");
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Alex" });
  HuntState.transitionGameStatus("LIVE");
  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: clean.stations[0].id,
    submittedAnswer: "Yes"
  });

  HuntState.resetGame();
  const afterReset = HuntState.loadState();

  assert.equal(afterReset.games[0].status, "SETUP");
  assert.equal(afterReset.stations.length, 50);
  assert.equal(afterReset.questions.length, 0);
  assert.equal(afterReset.teams.length, 0);
  assert.equal(afterReset.players.length, 0);
  assert.equal(afterReset.solves.length, 0);
  assert.equal(afterReset.answerAttempts.length, 0);
  assert.equal(afterReset.activityEvents.length, 0);
  assert.ok(afterReset.stations.every((s, i) => s.qrCode === SUPPLIED_TOKENS[i] && s.description === "" && s.questionId === null));
});
