const test = require("node:test");
const assert = require("node:assert/strict");

const cfg = require("../js/config.js");
const HuntState = require("../js/state.js");

function resetCleanProd() {
  HuntState.clearPlayerSession();
  return HuntState.saveState(HuntState.createCleanProductionState("Spring Gala Hunt"), {
    broadcast: false,
    syncRemote: false
  });
}

test("Phase 8: Input length limits, malformed QR rejection, rate limiting, and admin passcode", async () => {
  const clean = resetCleanProd();
  assert.equal(clean.stations.length, 50);
  assert.equal(clean.questions.length, 0);
  assert.equal(clean.teams.length, 0);

  // Team name length limit
  assert.throws(
    () => HuntState.createTeam({ name: "X".repeat(65) }),
    (err) => err.code === "INPUT_TOO_LONG"
  );

  // Malformed QR token rejected cleanly
  assert.equal(HuntState.extractQrToken("INVALID_TOKEN_12345"), "");
  assert.equal(HuntState.extractQrToken("<script>alert(1)</script>"), "");
  assert.equal(
    HuntState.extractQrToken(`https://example.com/index.html?station=${clean.stations[0].qrCode}`),
    clean.stations[0].qrCode
  );

  // Admin passcode check
  const prevPass = cfg.adminPasscode;
  try {
    cfg.adminPasscode = "secret-2026";
    assert.equal(HuntState.verifyAdminPasscode("wrong"), false);
    assert.equal(HuntState.verifyAdminPasscode("secret-2026"), true);
  } finally {
    cfg.adminPasscode = prevPass;
  }

  // Rate limit cooldown on rapid submissions
  cfg.submissionCooldownMs = 1200;
  const { team } = HuntState.createTeam({ name: "ALPHA" });
  const q = HuntState.createQuestion({
    question: "What color is the flag?",
    hint: "Look up.",
    answer: "blue",
    points: 100
  });
  HuntState.assignQuestionToStation(clean.stations[0].id, q.id);
  HuntState.transitionGameStatus("REGISTRATION");
  const player = HuntState.registerPlayer({ teamId: team.id, name: "Sam" });
  HuntState.transitionGameStatus("LIVE");

  await HuntState.submitAnswerAsync({
    teamId: team.id,
    playerId: player.id,
    stationId: clean.stations[0].id,
    submittedAnswer: "red"
  });

  await assert.rejects(
    () =>
      HuntState.submitAnswerAsync({
        teamId: team.id,
        playerId: player.id,
        stationId: clean.stations[0].id,
        submittedAnswer: "blue"
      }),
    (err) => err.code === "RATE_LIMITED"
  );
});

test("Phase 9 E2E: Fresh clean production game from setup through completion, export, and reset", async () => {
  const prevCooldown = cfg.submissionCooldownMs;
  cfg.submissionCooldownMs = 0;

  try {
    // A. Fresh Game Preparation (no legacy data)
    const initial = resetCleanProd();
    assert.equal(initial.games[0].name, "Spring Gala Hunt");
    assert.equal(initial.games[0].status, "SETUP");
    assert.equal(initial.stations.length, 50);
    assert.ok(initial.stations.every((s) => s.questionId === null));

    const { team: team1 } = HuntState.createTeam({ name: "FALCONS" });
    const { team: team2 } = HuntState.createTeam({ name: "OWLS" });

    const q1 = HuntState.createQuestion({
      question: "What year is on the statue?",
      hint: "Check the plaque.",
      answer: "1985",
      points: 100
    });
    const q2 = HuntState.createQuestion({
      question: "How many steps lead to the terrace?",
      hint: "Count from the bottom.",
      answer: "12",
      points: 150
    });

    HuntState.assignQuestionToStation(initial.stations[0].id, q1.id);
    HuntState.assignQuestionToStation(initial.stations[1].id, q2.id);

    // B. Player Registration
    HuntState.transitionGameStatus("REGISTRATION");
    const f1 = HuntState.registerPlayer({ teamId: team1.id, name: "Amina" });
    const f2 = HuntState.registerPlayer({ teamId: team1.id, name: "Brian" });
    const o1 = HuntState.registerPlayer({ teamId: team2.id, name: "Chloe" });

    // C & D. Gameplay, Discard/Revisit, Simultaneous Submissions & Team-Specific Locking
    HuntState.transitionGameStatus("LIVE");

    // Discard & revisit without locking
    HuntState.markStationViewedInSession(initial.stations[0]);
    HuntState.discardStationInSession(initial.stations[0].id);
    assert.equal(HuntState.loadState().solves.length, 0);
    HuntState.markStationViewedInSession(initial.stations[0]);

    // Wrong answer
    const wrong = await HuntState.submitAnswerAsync({
      teamId: team1.id,
      playerId: f1.id,
      stationId: initial.stations[0].id,
      submittedAnswer: "1990"
    });
    assert.equal(wrong.isCorrect, false);

    // Simultaneous correct answers from FALCONS teammates
    const [s1, s2] = await Promise.all([
      HuntState.submitAnswerAsync({
        teamId: team1.id,
        playerId: f1.id,
        stationId: initial.stations[0].id,
        submittedAnswer: "1985"
      }),
      HuntState.submitAnswerAsync({
        teamId: team1.id,
        playerId: f2.id,
        stationId: initial.stations[0].id,
        submittedAnswer: "1985"
      })
    ]);
    assert.equal(s1.awardedPoints + s2.awardedPoints, 100);

    // OWLS solve station 1 & station 2 independently
    await HuntState.submitAnswerAsync({
      teamId: team2.id,
      playerId: o1.id,
      stationId: initial.stations[0].id,
      submittedAnswer: "1985"
    });
    await HuntState.submitAnswerAsync({
      teamId: team2.id,
      playerId: o1.id,
      stationId: initial.stations[1].id,
      submittedAnswer: "12"
    });

    // E & F. Scoreboard, Finish, Export, and Reset
    HuntState.transitionGameStatus("FINISHED");
    const finalState = HuntState.loadState();
    const ranked = HuntState.getRankedTeams(finalState);
    assert.equal(ranked[0].name, "OWLS");
    assert.equal(ranked[0].points, 250);
    assert.equal(ranked[1].name, "FALCONS");
    assert.equal(ranked[1].points, 100);

    // Submissions rejected after FINISHED
    await assert.rejects(
      () =>
        HuntState.submitAnswerAsync({
          teamId: team1.id,
          playerId: f1.id,
          stationId: initial.stations[1].id,
          submittedAnswer: "12"
        }),
      (err) => err.code === "GAME_NOT_LIVE"
    );

    const csvs = HuntState.buildCsvExports(finalState);
    assert.ok(csvs.rankings.includes("OWLS"));
    assert.ok(csvs.rankings.includes("FALCONS"));

    // Reset reverts to clean state (50 permanent QR tokens only, 0 questions/teams/descriptions)
    const prevQrs = finalState.stations.map((s) => s.qrCode);
    HuntState.resetGame();
    const afterReset = HuntState.loadState();
    assert.equal(afterReset.games[0].status, "SETUP");
    assert.deepEqual(
      afterReset.stations.map((s) => s.qrCode),
      prevQrs
    );
    assert.equal(afterReset.questions.length, 0);
    assert.equal(afterReset.teams.length, 0);
    assert.equal(afterReset.gameHistory.length, 1);
  } finally {
    cfg.submissionCooldownMs = prevCooldown;
  }
});
