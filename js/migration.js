(function (global) {
  function getSeedModule() {
    if (typeof require === "function") {
      try {
        return require("./stations-seed.js");
      } catch (_err) {}
    }
    return global.HUNT_STATIONS_SEED || { DEFAULT_GAME_ID: "00000000-0000-4000-8000-000000000001", PERMANENT_STATIONS: [] };
  }

  function makeId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function normalizeQuestionText(text) {
    return String(text || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function normalizeName(name) {
    return String(name || "").trim().toLowerCase();
  }

  /**
   * Detects whether an object looks like the legacy v2 state format.
   */
  function isLegacyState(obj) {
    if (!obj || typeof obj !== "object") return false;
    const hasLegacyStations = Array.isArray(obj.stations) && (obj.stations.length === 0 || "code" in obj.stations[0] || "clue" in obj.stations[0]);
    const hasLegacyTeams = Array.isArray(obj.teams) && (obj.teams.length === 0 || "players" in obj.teams[0] || "solvedCodes" in obj.teams[0]);
    const hasNoNewTables = !Array.isArray(obj.questions) && !Array.isArray(obj.solves);
    return hasNoNewTables && (hasLegacyStations || hasLegacyTeams || "activeTeamId" in obj || "selectedQuestionCode" in obj);
  }

  /**
   * Migrates a legacy v2 state snapshot into the Phase 1 relational model.
   * Never silently discards records; any unmigrated or adjusted records are
   * documented in `report.warnings` and `report.unmigratedRecords`.
   */
  function migrateLegacyState(legacy, options = {}) {
    const seed = getSeedModule();
    const gameId = options.gameId || seed.DEFAULT_GAME_ID;
    const now = options.now || new Date().toISOString();

    const report = {
      migratedAt: now,
      sourceFormat: "legacy_v2",
      migratedCounts: {
        stations: 0,
        questions: 0,
        teams: 0,
        players: 0,
        solves: 0,
        activityEvents: 0
      },
      warnings: [],
      unmigratedRecords: []
    };

    if (!legacy || typeof legacy !== "object") {
      report.warnings.push("Legacy state was null or non-object; initialized empty game.");
      return {
        state: buildEmptyRelationalState(gameId, now, seed.PERMANENT_STATIONS),
        report
      };
    }

    const stations = seed.PERMANENT_STATIONS.map((s) => ({
      ...s,
      gameId,
      questionId: null
    }));

    const questions = [];
    const seenNormalizedQuestions = new Set();
    const legacyCodeToStation = new Map();
    const legacyCodeToPoints = new Map();

    const legacyStations = Array.isArray(legacy.stations) ? legacy.stations : [];
    let nextStationIndex = 0;

    for (const rawStation of legacyStations) {
      if (!rawStation || typeof rawStation !== "object") {
        report.unmigratedRecords.push({
          type: "station",
          record: rawStation,
          reason: "Invalid station entry (not an object)."
        });
        continue;
      }

      const rawCode = String(rawStation.code || "").trim().toUpperCase();
      const questionText = String(rawStation.question || "").trim();
      const clueText = String(rawStation.clue || "").trim();
      const rawAnswer = String(rawStation.answer || "").trim();
      const rawPoints = Number(rawStation.points);

      if (!questionText) {
        report.unmigratedRecords.push({
          type: "station",
          code: rawCode || null,
          record: rawStation,
          reason: "Missing required question text."
        });
        continue;
      }

      if (!Number.isFinite(rawPoints) || rawPoints < 0) {
        report.unmigratedRecords.push({
          type: "station",
          code: rawCode || null,
          record: rawStation,
          reason: `Invalid non-negative points value (${rawStation.points}).`
        });
        continue;
      }

      if (nextStationIndex >= stations.length) {
        report.unmigratedRecords.push({
          type: "station",
          code: rawCode || null,
          record: rawStation,
          reason: `Exceeded the ${stations.length} permanent station limit.`
        });
        continue;
      }

      const normalizedQ = normalizeQuestionText(questionText);
      if (seenNormalizedQuestions.has(normalizedQ)) {
        report.unmigratedRecords.push({
          type: "question",
          code: rawCode || null,
          record: rawStation,
          reason: "Duplicate normalized question text detected."
        });
        continue;
      }
      seenNormalizedQuestions.add(normalizedQ);

      let hint = String(rawStation.hint || "").trim();
      if (!hint) {
        hint = "Review the clue with your team and check the site carefully.";
        report.warnings.push(
          `Station "${rawCode || `#${nextStationIndex + 1}`}" had no hint field in legacy data; assigned default hint for admin review.`
        );
      }

      let answer = rawAnswer;
      if (!answer) {
        answer = "[REVIEW REQUIRED]";
        report.warnings.push(
          `Question "${questionText}" (legacy code ${rawCode || "N/A"}) had an empty answer; set to "[REVIEW REQUIRED]" for admin review.`
        );
      }

      const questionId = makeId("q");
      const questionRecord = {
        id: questionId,
        gameId,
        question: questionText,
        hint,
        answer,
        points: Math.round(rawPoints),
        createdAt: now,
        updatedAt: now
      };
      questions.push(questionRecord);

      const targetStation = stations[nextStationIndex];
      targetStation.questionId = questionId;
      if (clueText) {
        targetStation.description = clueText;
      }
      nextStationIndex += 1;

      if (rawCode) {
        legacyCodeToStation.set(rawCode, targetStation);
        legacyCodeToPoints.set(rawCode, questionRecord.points);
      }

      report.migratedCounts.questions += 1;
      report.migratedCounts.stations += 1;
    }

    const teams = [];
    const players = [];
    const solves = [];
    const activityEvents = [];
    const seenTeamNames = new Set();
    const seenSolveKeys = new Set();

    const legacyTeams = Array.isArray(legacy.teams) ? legacy.teams : [];

    for (const rawTeam of legacyTeams) {
      if (!rawTeam || typeof rawTeam !== "object") {
        report.unmigratedRecords.push({
          type: "team",
          record: rawTeam,
          reason: "Invalid team entry (not an object)."
        });
        continue;
      }

      const teamName = String(rawTeam.name || "").trim();
      if (!teamName) {
        report.unmigratedRecords.push({
          type: "team",
          record: rawTeam,
          reason: "Missing team name."
        });
        continue;
      }

      const normTeamName = normalizeName(teamName);
      if (seenTeamNames.has(normTeamName)) {
        report.unmigratedRecords.push({
          type: "team",
          record: rawTeam,
          reason: `Duplicate team name "${teamName}".`
        });
        continue;
      }
      seenTeamNames.add(normTeamName);

      const teamId = makeId("team");
      teams.push({
        id: teamId,
        gameId,
        name: teamName,
        createdAt: now
      });
      report.migratedCounts.teams += 1;

      const rawPlayers = Array.isArray(rawTeam.players) ? rawTeam.players : [];
      const teamPlayerIds = [];

      for (const rawPlayerName of rawPlayers) {
        const playerName = String(rawPlayerName || "").trim();
        if (!playerName) continue;
        const playerId = makeId("player");
        players.push({
          id: playerId,
          gameId,
          teamId,
          name: playerName,
          joinedAt: now
        });
        teamPlayerIds.push(playerId);
        report.migratedCounts.players += 1;
      }

      const rawSolvedCodes = Array.isArray(rawTeam.solvedCodes) ? rawTeam.solvedCodes : [];
      if (rawSolvedCodes.length > 0 && teamPlayerIds.length === 0) {
        const fallbackPlayerId = makeId("player");
        players.push({
          id: fallbackPlayerId,
          gameId,
          teamId,
          name: `${teamName} Representative`,
          joinedAt: now
        });
        teamPlayerIds.push(fallbackPlayerId);
        report.migratedCounts.players += 1;
        report.warnings.push(
          `Team "${teamName}" had ${rawSolvedCodes.length} solved code(s) with no listed players; created a representative player for solve attribution.`
        );
      }

      if (rawSolvedCodes.length > 0 && teamPlayerIds.length > 1) {
        report.warnings.push(
          `Legacy solved codes for team "${teamName}" did not track individual solvers; attributed migrated solves to first player.`
        );
      }

      for (const rawSolved of rawSolvedCodes) {
        const code = String(rawSolved || "").trim().toUpperCase();
        const station = legacyCodeToStation.get(code);
        if (!station) {
          report.unmigratedRecords.push({
            type: "solve",
            teamName,
            legacyCode: code,
            reason: `Legacy solved code "${code}" does not match any migrated station.`
          });
          continue;
        }

        const solveKey = `${teamId}:${station.id}`;
        if (seenSolveKeys.has(solveKey)) {
          report.warnings.push(
            `Duplicate legacy solved code "${code}" for team "${teamName}" was deduplicated.`
          );
          continue;
        }
        seenSolveKeys.add(solveKey);

        const awardedPoints = legacyCodeToPoints.get(code) ?? 0;
        const playerId = teamPlayerIds[0];

        solves.push({
          id: makeId("solve"),
          gameId,
          teamId,
          playerId,
          stationId: station.id,
          awardedPoints,
          solvedAt: now
        });
        report.migratedCounts.solves += 1;

        activityEvents.push({
          id: makeId("event"),
          gameId,
          playerId,
          teamId,
          stationId: station.id,
          awardedPoints,
          createdAt: now
        });
        report.migratedCounts.activityEvents += 1;
      }
    }

    if ("activeTeamId" in legacy || "selectedQuestionCode" in legacy) {
      report.warnings.push(
        "Legacy global activeTeamId and selectedQuestionCode were not carried into shared game state; player sessions are now device-local."
      );
    }

    const gameStatus = solves.length > 0 ? "LIVE" : "SETUP";

    const state = {
      schemaVersion: 3,
      updatedAt: now,
      activeGameId: gameId,
      games: [
        {
          id: gameId,
          name: "QR Scavenger Hunt",
          status: gameStatus,
          createdAt: now,
          startedAt: gameStatus === "LIVE" ? now : null,
          endedAt: null
        }
      ],
      teams,
      players,
      stations,
      questions,
      solves,
      answerAttempts: [],
      activityEvents,
      lastMigrationReport: report
    };

    return { state, report };
  }

  function buildEmptyRelationalState(gameId, now, seedStations) {
    return {
      schemaVersion: 3,
      updatedAt: now,
      activeGameId: gameId,
      games: [
        {
          id: gameId,
          name: "QR Scavenger Hunt",
          status: "SETUP",
          createdAt: now,
          startedAt: null,
          endedAt: null
        }
      ],
      teams: [],
      players: [],
      stations: (seedStations || []).map((s) => ({ ...s, gameId, questionId: null })),
      questions: [],
      solves: [],
      answerAttempts: [],
      activityEvents: [],
      lastMigrationReport: null
    };
  }

  const api = {
    isLegacyState,
    migrateLegacyState,
    normalizeQuestionText,
    normalizeName
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.HuntMigration = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
