(function (global) {
  function resolveDeps() {
    if (typeof require === "function") {
      return {
        cfg: require("./config.js"),
        seed: require("./stations-seed.js"),
        migration: require("./migration.js")
      };
    }
    return {
      cfg: global.HUNT_CONFIG,
      seed: global.HUNT_STATIONS_SEED,
      migration: global.HuntMigration
    };
  }

  const { cfg, seed, migration } = resolveDeps();

  const memoryStorage = new Map();
  const memorySessionStorage = new Map();

  function getLocalStorage() {
    try {
      if (global.localStorage) return global.localStorage;
    } catch (_err) {}
    return {
      getItem: (k) => (memoryStorage.has(k) ? memoryStorage.get(k) : null),
      setItem: (k, v) => memoryStorage.set(k, String(v)),
      removeItem: (k) => memoryStorage.delete(k)
    };
  }

  function getSessionStorage() {
    try {
      if (global.sessionStorage) return global.sessionStorage;
    } catch (_err) {}
    return {
      getItem: (k) => (memorySessionStorage.has(k) ? memorySessionStorage.get(k) : null),
      setItem: (k, v) => memorySessionStorage.set(k, String(v)),
      removeItem: (k) => memorySessionStorage.delete(k)
    };
  }

  const listeners = new Set();
  const channel =
    typeof global.BroadcastChannel === "function" && typeof global.window !== "undefined"
      ? new global.BroadcastChannel(cfg.channelName)
      : null;

  function makeId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function normalizeQuestionText(text) {
    return String(text || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  /**
   * Normalized comparison for duplicate question warnings (case, whitespace, basic punctuation).
   */
  function normalizeQuestionForDuplicateCheck(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[.,!?;:'"()\-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeName(name) {
    return String(name || "").trim().toLowerCase();
  }

  function createCodedError(message, code, extra = {}) {
    const err = new Error(message);
    err.code = code;
    Object.assign(err, extra);
    return err;
  }

  function createCleanProductionState(gameName = cfg.appName || "QR Scavenger Hunt") {
    lastSubmissionByKey.clear();
    const now = new Date().toISOString();
    const gameId = cfg.supabase?.gameId || seed.DEFAULT_GAME_ID;
    const stations = seed.PERMANENT_STATIONS.map((s) => ({
      ...s,
      gameId,
      description: "",
      questionId: null
    }));
    return {
      schemaVersion: 3,
      updatedAt: now,
      activeGameId: gameId,
      games: [
        {
          id: gameId,
          name: String(gameName || "QR Scavenger Hunt").trim(),
          status: "SETUP",
          allowLateRegistration: true,
          createdAt: now,
          startedAt: null,
          endedAt: null
        }
      ],
      teams: [],
      players: [],
      stations,
      questions: [],
      solves: [],
      answerAttempts: [],
      activityEvents: [],
      gameHistory: [],
      lastMigrationReport: null
    };
  }

  function createDefaultState() {
    return createCleanProductionState();
  }

  /**
   * Validates all relational & integrity constraints.
   */
  function validateStateIntegrity(state) {
    if (!state || typeof state !== "object") {
      throw new Error("State must be an object.");
    }

    const requiredArrays = [
      "games",
      "teams",
      "players",
      "stations",
      "questions",
      "solves",
      "answerAttempts",
      "activityEvents"
    ];
    for (const key of requiredArrays) {
      if (!Array.isArray(state[key])) {
        throw new Error(`State.${key} must be an array.`);
      }
    }

    const validStatuses = new Set(["SETUP", "REGISTRATION", "LIVE", "FINISHED"]);
    for (const g of state.games) {
      if (!g.id) throw new Error("Game id is required.");
      if (!validStatuses.has(g.status)) {
        throw new Error(`Invalid game status: ${g.status}`);
      }
    }

    const stationIds = new Set();
    const qrCodes = new Set();
    const questionNumbersByGame = new Map();
    const assignedQuestionIds = new Set();
    const questionById = new Map();

    for (const q of state.questions) {
      if (!q.id) throw new Error("Question id is required.");
      if (questionById.has(q.id)) throw new Error(`Duplicate question id: ${q.id}`);

      const qText = String(q.question || "").trim();
      const hText = String(q.hint || "").trim();
      const aText = String(q.answer || "").trim();
      if (!qText || !hText || !aText) {
        throw new Error("Question, hint, and answer are required and must not be empty.");
      }
      if (typeof q.points !== "number" || !Number.isFinite(q.points) || q.points < 0) {
        throw new Error("Question points must be a non-negative number.");
      }
      questionById.set(q.id, q);
    }

    for (const s of state.stations) {
      if (!s.id) throw new Error("Station id is required.");
      if (stationIds.has(s.id)) throw new Error(`Duplicate station id: ${s.id}`);
      stationIds.add(s.id);

      if (!s.qrCode) throw new Error("Station qrCode is required.");
      if (qrCodes.has(s.qrCode)) throw new Error(`Duplicate QR code: ${s.qrCode}`);
      qrCodes.add(s.qrCode);

      if (!Number.isInteger(s.questionNumber) || s.questionNumber < 1 || s.questionNumber > 50) {
        throw new Error(`Invalid station questionNumber: ${s.questionNumber}`);
      }
      if (!questionNumbersByGame.has(s.gameId)) {
        questionNumbersByGame.set(s.gameId, new Set());
      }
      const numSet = questionNumbersByGame.get(s.gameId);
      if (numSet.has(s.questionNumber)) {
        throw new Error(`Duplicate questionNumber ${s.questionNumber} in game ${s.gameId}`);
      }
      numSet.add(s.questionNumber);

      if (s.questionId !== null && s.questionId !== undefined) {
        const targetQ = questionById.get(s.questionId);
        if (!targetQ || targetQ.gameId !== s.gameId) {
          throw new Error(`Station ${s.id} references nonexistent question ${s.questionId}`);
        }
        if (assignedQuestionIds.has(s.questionId)) {
          throw new Error(`Question ${s.questionId} is assigned to multiple stations.`);
        }
        assignedQuestionIds.add(s.questionId);
      }
    }

    const teamById = new Map();
    const teamNamesByGame = new Map();
    for (const t of state.teams) {
      if (!t.id) throw new Error("Team id is required.");
      const name = String(t.name || "").trim();
      if (!name) throw new Error("Team name must not be empty.");
      if (!teamNamesByGame.has(t.gameId)) {
        teamNamesByGame.set(t.gameId, new Set());
      }
      const nameSet = teamNamesByGame.get(t.gameId);
      const norm = normalizeName(name);
      if (nameSet.has(norm)) {
        throw new Error(`Duplicate team name "${name}" in game ${t.gameId}`);
      }
      nameSet.add(norm);
      teamById.set(t.id, t);
    }

    const playerIds = new Set();
    for (const p of state.players) {
      if (!p.id) throw new Error("Player id is required.");
      if (playerIds.has(p.id)) throw new Error(`Duplicate player id: ${p.id}`);
      if (!String(p.name || "").trim()) throw new Error("Player name must not be empty.");
      if (!teamById.has(p.teamId)) throw new Error(`Player ${p.id} references nonexistent team ${p.teamId}`);
      playerIds.add(p.id);
    }

    const solvePairs = new Set();
    for (const solve of state.solves) {
      if (typeof solve.awardedPoints !== "number" || !Number.isFinite(solve.awardedPoints) || solve.awardedPoints < 0) {
        throw new Error("Solve awardedPoints must be non-negative.");
      }
      const key = `${solve.gameId}:${solve.teamId}:${solve.stationId}`;
      if (solvePairs.has(key)) {
        throw new Error(`Duplicate solve for team ${solve.teamId} at station ${solve.stationId}`);
      }
      solvePairs.add(key);
    }

    return true;
  }

  function ensureNormalizedStateShape(parsed) {
    if (!Array.isArray(parsed.gameHistory)) parsed.gameHistory = [];
    if (Array.isArray(parsed.games)) {
      parsed.games.forEach((g) => {
        if (typeof g.allowLateRegistration !== "boolean") g.allowLateRegistration = true;
      });
    }
    if (Array.isArray(parsed.stations)) {
      parsed.stations.forEach((s) => {
        if (/^Station \d+ — Physical location description \(admin only\)$/.test(s.description || "")) {
          s.description = "";
        }
      });
    }
    return parsed;
  }

  function loadState() {
    const storage = getLocalStorage();
    try {
      const raw = storage.getItem(cfg.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.schemaVersion === 3 && Array.isArray(parsed.stations)) {
          return ensureNormalizedStateShape(parsed);
        }
      }

      if (cfg.legacyStorageKey) {
        const legacyRaw = storage.getItem(cfg.legacyStorageKey);
        if (legacyRaw) {
          const legacyParsed = JSON.parse(legacyRaw);
          if (migration && migration.isLegacyState(legacyParsed)) {
            const { state: migrated } = migration.migrateLegacyState(legacyParsed);
            ensureNormalizedStateShape(migrated);
            storage.setItem(cfg.storageKey, JSON.stringify(migrated));
            return migrated;
          }
        }
      }

      const initial = createDefaultState();
      storage.setItem(cfg.storageKey, JSON.stringify(initial));
      return initial;
    } catch (_err) {
      return createDefaultState();
    }
  }

  function saveState(nextState, { broadcast = true, syncRemote = true } = {}) {
    ensureNormalizedStateShape(nextState);
    validateStateIntegrity(nextState);
    const normalized = {
      ...nextState,
      schemaVersion: 3,
      updatedAt: new Date().toISOString()
    };
    getLocalStorage().setItem(cfg.storageKey, JSON.stringify(normalized));

    if (broadcast && channel) {
      channel.postMessage({ type: "STATE_UPDATED", state: normalized });
    }

    if (syncRemote && cfg.supabase?.enabled && cfg.supabase.url && cfg.supabase.anonKey) {
      pushSnapshotToSupabase(normalized).catch(() => {});
    }

    notify(normalized);
    return normalized;
  }

  function updateState(mutator) {
    const current = loadState();
    const draft = JSON.parse(JSON.stringify(current));
    const result = mutator(draft) || draft;
    return saveState(result);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function notify(stateObj) {
    listeners.forEach((fn) => fn(stateObj));
  }

  // ---------------------------------------------------------------------------
  // Device-local Player Session
  // ---------------------------------------------------------------------------
  function getPlayerSession() {
    const ss = getSessionStorage();
    try {
      const raw = ss.getItem(cfg.sessionStorageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        sessionId: parsed.sessionId || makeId("sess"),
        gameId: parsed.gameId || cfg.supabase?.gameId || seed.DEFAULT_GAME_ID,
        teamId: parsed.teamId || "",
        playerId: parsed.playerId || "",
        selectedQrCode: parsed.selectedQrCode || "",
        currentlyViewedStationId: parsed.currentlyViewedStationId || "",
        questionState: parsed.questionState || "AVAILABLE",
        viewedStationIds: Array.isArray(parsed.viewedStationIds) ? parsed.viewedStationIds : [],
        discardedStationIds: Array.isArray(parsed.discardedStationIds) ? parsed.discardedStationIds : [],
        lastInteractionAt: parsed.lastInteractionAt || new Date().toISOString()
      };
    } catch (_err) {
      return {
        sessionId: makeId("sess"),
        gameId: cfg.supabase?.gameId || seed.DEFAULT_GAME_ID,
        teamId: "",
        playerId: "",
        selectedQrCode: "",
        currentlyViewedStationId: "",
        questionState: "AVAILABLE",
        viewedStationIds: [],
        discardedStationIds: [],
        lastInteractionAt: new Date().toISOString()
      };
    }
  }

  function setPlayerSession(patch) {
    const current = getPlayerSession();
    const next = {
      ...current,
      ...patch,
      lastInteractionAt: new Date().toISOString()
    };
    getSessionStorage().setItem(cfg.sessionStorageKey, JSON.stringify(next));
    return next;
  }

  function markStationViewedInSession(station) {
    if (!station) return getPlayerSession();
    const session = getPlayerSession();
    const viewed = new Set(session.viewedStationIds || []);
    viewed.add(station.id || station.stationId);
    const discarded = (session.discardedStationIds || []).filter(
      (id) => id !== (station.id || station.stationId)
    );
    return setPlayerSession({
      gameId: station.gameId || session.gameId,
      selectedQrCode: station.qrCode,
      currentlyViewedStationId: station.id || station.stationId,
      questionState: "ACTIVE",
      viewedStationIds: Array.from(viewed),
      discardedStationIds: discarded
    });
  }

  function discardStationInSession(stationId) {
    const session = getPlayerSession();
    const discarded = new Set(session.discardedStationIds || []);
    if (stationId) discarded.add(stationId);
    return setPlayerSession({
      selectedQrCode: "",
      currentlyViewedStationId: "",
      questionState: "DISCARDED",
      discardedStationIds: Array.from(discarded)
    });
  }

  function clearDiscardedStationInSession(stationId) {
    const session = getPlayerSession();
    const next = (session.discardedStationIds || []).filter((id) => id !== stationId);
    return setPlayerSession({ discardedStationIds: next });
  }

  /**
   * Returns the interaction state for a station relative to a team and player session:
   * 'SOLVED' (team-level persistent) | 'DISCARDED' | 'ACTIVE' | 'AVAILABLE'
   */
  function getQuestionInteractionState(state, session, teamId, stationId) {
    const game = getActiveGame(state);
    const gameId = game ? game.id : state.activeGameId;
    if (
      teamId &&
      state.solves.some(
        (s) => s.gameId === gameId && s.teamId === teamId && s.stationId === stationId
      )
    ) {
      return "SOLVED";
    }
    if (session && Array.isArray(session.discardedStationIds) && session.discardedStationIds.includes(stationId)) {
      return "DISCARDED";
    }
    if (session && session.currentlyViewedStationId === stationId) {
      return "ACTIVE";
    }
    return "AVAILABLE";
  }

  function clearPlayerSession() {
    getSessionStorage().removeItem(cfg.sessionStorageKey);
  }

  // ---------------------------------------------------------------------------
  // Game Lifecycle (Phase 3 & 4)
  // ---------------------------------------------------------------------------
  function getActiveGame(state) {
    return state.games.find((g) => g.id === state.activeGameId) || state.games[0] || null;
  }

  const ALLOWED_TRANSITIONS = {
    SETUP: ["REGISTRATION"],
    REGISTRATION: ["LIVE", "SETUP"],
    LIVE: ["FINISHED"],
    FINISHED: []
  };

  function transitionGameStatus(nextStatus) {
    let updatedGame = null;
    updateState((draft) => {
      const game = getActiveGame(draft);
      if (!game) throw new Error("No active game found.");
      const allowed = ALLOWED_TRANSITIONS[game.status] || [];
      if (!allowed.includes(nextStatus)) {
        throw createCodedError(
          `Cannot transition game from ${game.status} to ${nextStatus}.`,
          "INVALID_TRANSITION"
        );
      }
      const now = new Date().toISOString();
      game.status = nextStatus;
      if (nextStatus === "LIVE" && !game.startedAt) game.startedAt = now;
      if (nextStatus === "FINISHED") game.endedAt = now;
      updatedGame = { ...game };
    });
    return updatedGame;
  }

  function setLateRegistration(allowLateRegistration) {
    updateState((draft) => {
      const game = getActiveGame(draft);
      if (!game) throw new Error("No active game found.");
      game.allowLateRegistration = Boolean(allowLateRegistration);
    });
  }

  // ---------------------------------------------------------------------------
  // Teams & Players (Phase 3)
  // ---------------------------------------------------------------------------
  const LIMITS = {
    teamName: 60,
    playerName: 60,
    question: 500,
    hint: 500,
    answer: 200,
    description: 300
  };

  function assertMaxLength(value, max, label) {
    if (String(value || "").length > max) {
      throw createCodedError(`${label} must be ${max} characters or fewer.`, "INPUT_TOO_LONG");
    }
  }

  function createTeam({ name, players = [] }) {
    const trimmedName = String(name || "").trim();
    if (!trimmedName) throw new Error("Team name is required.");
    assertMaxLength(trimmedName, LIMITS.teamName, "Team name");

    let createdTeam = null;
    let createdPlayers = [];

    updateState((draft) => {
      const gameId = draft.activeGameId;
      const now = new Date().toISOString();
      const teamId = makeId("team");
      createdTeam = { id: teamId, gameId, name: trimmedName, createdAt: now };
      draft.teams.push(createdTeam);

      createdPlayers = players
        .map((p) => String(p || "").trim())
        .filter(Boolean)
        .map((playerName) => ({
          id: makeId("player"),
          gameId,
          teamId,
          name: playerName,
          joinedAt: now
        }));
      draft.players.push(...createdPlayers);
    });

    return { team: createdTeam, players: createdPlayers };
  }

  function renameTeam(teamId, newName) {
    const trimmed = String(newName || "").trim();
    if (!trimmed) throw new Error("Team name must not be empty.");
    updateState((draft) => {
      const team = draft.teams.find((t) => t.id === teamId);
      if (!team) throw new Error(`Team ${teamId} not found.`);
      team.name = trimmed;
    });
  }

  function addPlayer({ teamId, name }) {
    const trimmedName = String(name || "").trim();
    if (!trimmedName) throw new Error("Player name is required.");

    let createdPlayer = null;
    updateState((draft) => {
      const team = draft.teams.find((t) => t.id === teamId);
      if (!team) throw new Error(`Team ${teamId} not found.`);
      createdPlayer = {
        id: makeId("player"),
        gameId: team.gameId,
        teamId: team.id,
        name: trimmedName,
        joinedAt: new Date().toISOString()
      };
      draft.players.push(createdPlayer);
    });
    return createdPlayer;
  }

  function registerPlayer({ teamId, name }) {
    const trimmedName = String(name || "").trim();
    if (!trimmedName) throw new Error("Player name is required.");
    assertMaxLength(trimmedName, LIMITS.playerName, "Player name");

    let createdPlayer = null;
    updateState((draft) => {
      const game = getActiveGame(draft);
      if (!game) throw new Error("No active game found.");
      if (game.status === "SETUP") {
        throw createCodedError("Registration is not open yet.", "REGISTRATION_CLOSED");
      }
      if (game.status === "FINISHED") {
        throw createCodedError("The game has already finished.", "GAME_FINISHED");
      }
      if (game.status === "LIVE" && !game.allowLateRegistration) {
        throw createCodedError("Late registration is disabled for this game.", "LATE_REGISTRATION_DISABLED");
      }

      const team = draft.teams.find((t) => t.id === teamId && t.gameId === game.id);
      if (!team) throw new Error("Selected team does not exist in the active game.");

      createdPlayer = {
        id: makeId("player"),
        gameId: game.id,
        teamId: team.id,
        name: trimmedName,
        joinedAt: new Date().toISOString()
      };
      draft.players.push(createdPlayer);
    });

    return createdPlayer;
  }

  function removePlayer(playerId) {
    updateState((draft) => {
      draft.players = draft.players.filter((p) => p.id !== playerId);
    });
  }

  function removeTeam(teamId) {
    updateState((draft) => {
      draft.teams = draft.teams.filter((t) => t.id !== teamId);
      draft.players = draft.players.filter((p) => p.teamId !== teamId);
      draft.solves = draft.solves.filter((s) => s.teamId !== teamId);
      draft.answerAttempts = draft.answerAttempts.filter((a) => a.teamId !== teamId);
      draft.activityEvents = draft.activityEvents.filter((e) => e.teamId !== teamId);
    });
  }

  function resetTeamSolves(teamId) {
    updateState((draft) => {
      draft.solves = draft.solves.filter((s) => s.teamId !== teamId);
      draft.activityEvents = draft.activityEvents.filter((e) => e.teamId !== teamId);
    });
  }

  // ---------------------------------------------------------------------------
  // Questions & Permanent Station Registry (Phase 2)
  // ---------------------------------------------------------------------------
  function findDuplicateQuestion(state, questionText, excludeQuestionId = null) {
    const target = normalizeQuestionForDuplicateCheck(questionText);
    if (!target) return null;
    return (
      state.questions.find(
        (q) =>
          q.gameId === state.activeGameId &&
          q.id !== excludeQuestionId &&
          normalizeQuestionForDuplicateCheck(q.question) === target
      ) || null
    );
  }

  function createQuestion({ question, hint, answer, points = 100, allowDuplicateOverride = false }) {
    assertMaxLength(question, LIMITS.question, "Question");
    assertMaxLength(hint, LIMITS.hint, "Hint");
    assertMaxLength(answer, LIMITS.answer, "Answer");
    const now = new Date().toISOString();
    let created = null;
    updateState((draft) => {
      if (!allowDuplicateOverride) {
        const dup = findDuplicateQuestion(draft, question);
        if (dup) {
          throw createCodedError(
            `Similar question already exists: "${dup.question}"`,
            "DUPLICATE_QUESTION",
            { existingQuestion: dup }
          );
        }
      }
      created = {
        id: makeId("q"),
        gameId: draft.activeGameId,
        question: String(question || "").trim(),
        hint: String(hint || "").trim(),
        answer: String(answer || "").trim(),
        points: Number(points),
        createdAt: now,
        updatedAt: now
      };
      draft.questions.push(created);
    });
    return created;
  }

  function updateQuestion(questionId, patch) {
    let updated = null;
    updateState((draft) => {
      const q = draft.questions.find((item) => item.id === questionId);
      if (!q) throw new Error(`Question ${questionId} not found.`);
      if ("question" in patch && !patch.allowDuplicateOverride) {
        const dup = findDuplicateQuestion(draft, patch.question, questionId);
        if (dup) {
          throw createCodedError(
            `Similar question already exists: "${dup.question}"`,
            "DUPLICATE_QUESTION",
            { existingQuestion: dup }
          );
        }
      }
      if ("question" in patch) q.question = String(patch.question || "").trim();
      if ("hint" in patch) q.hint = String(patch.hint || "").trim();
      if ("answer" in patch) q.answer = String(patch.answer || "").trim();
      if ("points" in patch) q.points = Number(patch.points);
      q.updatedAt = new Date().toISOString();
      updated = { ...q };
    });
    return updated;
  }

  function deleteQuestion(questionId) {
    updateState((draft) => {
      draft.questions = draft.questions.filter((q) => q.id !== questionId);
      draft.stations.forEach((s) => {
        if (s.questionId === questionId) s.questionId = null;
      });
    });
  }

  function assignQuestionToStation(stationId, questionId, { forceReplace = false } = {}) {
    updateState((draft) => {
      const station = draft.stations.find((s) => s.id === stationId);
      if (!station) throw new Error(`Station ${stationId} not found.`);

      if (questionId && station.questionId && station.questionId !== questionId && !forceReplace) {
        throw createCodedError(
          `Station #${station.questionNumber} already has an assigned question.`,
          "STATION_OCCUPIED"
        );
      }
      station.questionId = questionId || null;
    });
  }

  function updateStationDescription(stationId, description) {
    assertMaxLength(description, LIMITS.description, "Physical location description");
    updateState((draft) => {
      const station = draft.stations.find((s) => s.id === stationId);
      if (!station) throw new Error(`Station ${stationId} not found.`);
      station.description = String(description || "").trim();
    });
  }

  function buildStationUrl(qrCode, baseHref) {
    const code = encodeURIComponent(String(qrCode || "").trim().toUpperCase());
    if (baseHref) {
      const url = new URL("index.html", baseHref);
      url.searchParams.set("station", code);
      return url.toString();
    }
    if (typeof global.location !== "undefined" && global.location.href) {
      const url = new URL("index.html", global.location.href);
      url.searchParams.set("station", code);
      return url.toString();
    }
    return `index.html?station=${code}`;
  }

  function extractQrToken(rawInput) {
    const text = String(rawInput || "").trim();
    if (!text || text.length > 512) return "";
    let candidate = text;
    try {
      const url = new URL(text);
      const param = url.searchParams.get("station");
      if (param) candidate = param.trim();
    } catch (_err) {}
    const upper = candidate.toUpperCase();
    // Allow 6-char station QR tokens or UUID station IDs
    if (/^[A-HJ-NP-Z2-9]{6}$/.test(upper) || /^[0-9A-F-]{36}$/i.test(upper)) {
      return upper;
    }
    return "";
  }

  function getPlayerStationView(state, stationIdOrQrCode) {
    const key = extractQrToken(stationIdOrQrCode);
    const station = state.stations.find(
      (s) => s.id.toUpperCase() === key || s.qrCode.toUpperCase() === key
    );
    if (!station) return null;

    const q = station.questionId
      ? state.questions.find((item) => item.id === station.questionId) || null
      : null;

    return {
      stationId: station.id,
      gameId: station.gameId,
      qrCode: station.qrCode,
      questionNumber: station.questionNumber,
      questionId: station.questionId,
      question: q ? q.question : null,
      hint: q ? q.hint : null,
      points: q ? q.points : 0
    };
  }

  // ---------------------------------------------------------------------------
  // Answer Validation & Atomic Scoring (Phase 3)
  // ---------------------------------------------------------------------------
  const lastSubmissionByKey = new Map();

  function checkSubmissionRateLimit(playerId, stationId) {
    const cooldown = Number(cfg.submissionCooldownMs || 0);
    if (cooldown <= 0) return;
    const key = `${playerId}:${stationId}`;
    const now = Date.now();
    const prev = lastSubmissionByKey.get(key) || 0;
    if (now - prev < cooldown) {
      throw createCodedError("Please wait a moment before submitting again.", "RATE_LIMITED");
    }
    lastSubmissionByKey.set(key, now);
  }

  function submitAnswer({ teamId, playerId, stationId, submittedAnswer }) {
    const submitted = String(submittedAnswer || "").trim();
    if (!submitted) throw new Error("Submitted answer must not be empty.");
    assertMaxLength(submitted, LIMITS.answer, "Submitted answer");

    let outcome = null;

    updateState((draft) => {
      const game = getActiveGame(draft);
      if (!game) throw new Error("No active game found.");
      if (game.status !== "LIVE") {
        throw createCodedError(
          `Gameplay is unavailable while game status is ${game.status}.`,
          "GAME_NOT_LIVE",
          { gameStatus: game.status }
        );
      }
      checkSubmissionRateLimit(playerId, stationId);

      const station = draft.stations.find((s) => s.id === stationId && s.gameId === game.id);
      if (!station) throw new Error(`Station ${stationId} not found.`);

      const question = station.questionId
        ? draft.questions.find((q) => q.id === station.questionId && q.gameId === game.id)
        : null;
      if (!question) {
        throw createCodedError(
          `Station #${station.questionNumber} has no assigned question.`,
          "UNASSIGNED_STATION"
        );
      }

      const team = draft.teams.find((t) => t.id === teamId && t.gameId === game.id);
      if (!team) throw new Error(`Team ${teamId} does not belong to active game.`);

      const player = draft.players.find(
        (p) => p.id === playerId && p.teamId === teamId && p.gameId === game.id
      );
      if (!player) throw new Error(`Player ${playerId} does not belong to team ${teamId}.`);

      const alreadySolved = draft.solves.some(
        (s) => s.teamId === teamId && s.stationId === stationId
      );

      const expected = String(question.answer || "").trim();
      if (!expected || expected === "[REVIEW REQUIRED]" || expected === "[PROTECTED]") {
        throw createCodedError(
          "This question does not have a valid expected answer configured.",
          "INVALID_EXPECTED_ANSWER"
        );
      }
      const isCorrect = submitted.toLowerCase() === expected.toLowerCase();

      const now = new Date().toISOString();
      const attempt = {
        id: makeId("attempt"),
        gameId: game.id,
        teamId,
        playerId,
        stationId,
        submittedAnswer: submitted,
        isCorrect,
        submittedAt: now
      };
      draft.answerAttempts.push(attempt);

      let solve = null;
      let event = null;

      if (isCorrect && !alreadySolved) {
        solve = {
          id: makeId("solve"),
          gameId: game.id,
          teamId,
          playerId,
          stationId,
          awardedPoints: question.points,
          solvedAt: now
        };
        draft.solves.push(solve);

        event = {
          id: makeId("event"),
          gameId: game.id,
          solveId: solve.id,
          playerId,
          teamId,
          stationId,
          awardedPoints: question.points,
          createdAt: now
        };
        draft.activityEvents.push(event);
      }

      outcome = { isCorrect, alreadySolved, attempt, solve, event };
    });

    return outcome;
  }

  /**
   * Phase 6: Authoritative answer submission.
   * Uses Supabase `submit_answer_atomic` RPC when backend is enabled;
   * otherwise falls back to local atomic validation.
   */
  async function submitAnswerAsync({ teamId, playerId, stationId, submittedAnswer }) {
    if (cfg.supabase?.enabled && cfg.supabase.url && cfg.supabase.anonKey && typeof global.fetch === "function") {
      const trimmed = String(submittedAnswer || "").trim();
      if (!trimmed) throw new Error("Submitted answer must not be empty.");
      assertMaxLength(trimmed, LIMITS.answer, "Submitted answer");
      checkSubmissionRateLimit(playerId, stationId);

      const base = cfg.supabase.url.replace(/\/$/, "");
      const res = await global.fetch(`${base}/rest/v1/rpc/submit_answer_atomic`, {
        method: "POST",
        headers: supabaseHeaders(),
        body: JSON.stringify({
          p_game_id: cfg.supabase.gameId,
          p_team_id: teamId,
          p_player_id: playerId,
          p_station_id: stationId,
          p_submitted_answer: trimmed
        })
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(errText || `Backend validation failed (${res.status}).`);
      }

      const rpcResult = await res.json();
      if (rpcResult && rpcResult.accepted === false) {
        if (rpcResult.reason === "GAME_NOT_LIVE") {
          throw createCodedError(
            `Gameplay is unavailable while game status is ${rpcResult.gameStatus}.`,
            "GAME_NOT_LIVE",
            { gameStatus: rpcResult.gameStatus }
          );
        }
        if (rpcResult.reason === "UNASSIGNED_STATION") {
          throw createCodedError("This station has no assigned question.", "UNASSIGNED_STATION");
        }
        if (rpcResult.reason === "INVALID_EXPECTED_ANSWER") {
          throw createCodedError(
            "This question does not have a valid expected answer configured.",
            "INVALID_EXPECTED_ANSWER"
          );
        }
      }

      await pullFromSupabase().catch(() => {});

      return {
        isCorrect: Boolean(rpcResult?.isCorrect),
        alreadySolved: Boolean(rpcResult?.alreadySolved),
        awardedPoints: Number(rpcResult?.awardedPoints || 0),
        solve: rpcResult?.solveId
          ? { id: rpcResult.solveId, awardedPoints: Number(rpcResult.awardedPoints || 0) }
          : null,
        event: rpcResult?.eventId ? { id: rpcResult.eventId } : null
      };
    }

    const localResult = submitAnswer({ teamId, playerId, stationId, submittedAnswer });
    return {
      ...localResult,
      awardedPoints: localResult.solve ? localResult.solve.awardedPoints : 0
    };
  }

  // ---------------------------------------------------------------------------
  // Queries, Metrics & Rankings (Phase 4)
  // ---------------------------------------------------------------------------
  function getTeamPlayers(teamId, state) {
    return state.players.filter((p) => p.teamId === teamId);
  }

  function getTeamSolves(teamId, state) {
    return state.solves.filter((s) => s.teamId === teamId);
  }

  function getTeamScore(teamId, state) {
    return getTeamSolves(teamId, state).reduce(
      (sum, s) => sum + Number(s.awardedPoints || 0),
      0
    );
  }

  function getRankedTeams(state) {
    const totalAssigned = state.stations.filter((s) => s.questionId).length;
    return state.teams
      .map((team) => {
        const teamPlayers = getTeamPlayers(team.id, state);
        const teamSolves = getTeamSolves(team.id, state);
        const points = teamSolves.reduce((sum, s) => sum + Number(s.awardedPoints || 0), 0);
        const progressPct = totalAssigned > 0 ? Math.round((teamSolves.length / totalAssigned) * 100) : 0;
        const lastSolveMs = teamSolves.reduce((latest, s) => {
          const ms = Date.parse(s.solvedAt || "");
          return Number.isFinite(ms) && ms > latest ? ms : latest;
        }, 0);
        return {
          ...team,
          players: teamPlayers,
          solvedCount: teamSolves.length,
          totalAssigned,
          progressPct,
          lastSolveMs,
          points
        };
      })
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.solvedCount - a.solvedCount ||
          (a.lastSolveMs || Number.MAX_SAFE_INTEGER) - (b.lastSolveMs || Number.MAX_SAFE_INTEGER) ||
          a.name.localeCompare(b.name)
      );
  }

  function formatActivityMessage(event, state) {
    const player = state.players.find((p) => p.id === event.playerId);
    const team = state.teams.find((t) => t.id === event.teamId);
    const station = state.stations.find((s) => s.id === event.stationId);
    const playerName = player ? player.name : "A player";
    const teamName = team ? team.name : "Unknown Team";
    const qNum = station ? station.questionNumber : "?";
    return `${playerName} from ${teamName} solved Question ${qNum} and earned ${event.awardedPoints} points.`;
  }

  // ---------------------------------------------------------------------------
  // Game Reset & CSV Exports (Phase 4)
  // ---------------------------------------------------------------------------
  function resetGame() {
    let archived = null;
    updateState((draft) => {
      const game = getActiveGame(draft);
      if (!game) throw new Error("No active game found.");

      const now = new Date().toISOString();
      if (draft.solves.length > 0 || draft.players.length > 0 || game.status === "FINISHED") {
        archived = {
          archivedAt: now,
          game: { ...game },
          rankings: getRankedTeams(draft).map((t, idx) => ({
            rank: idx + 1,
            teamId: t.id,
            teamName: t.name,
            points: t.points,
            solvedCount: t.solvedCount
          })),
          totalPlayers: draft.players.length,
          totalSolves: draft.solves.length,
          totalAttempts: draft.answerAttempts.length
        };
        draft.gameHistory.push(archived);
      }

      // Always revert to clean state: only the 50 permanent QR stations remain,
      // with empty descriptions, no questions, no teams, and no players.
      draft.teams = [];
      draft.players = [];
      draft.questions = [];
      draft.solves = [];
      draft.answerAttempts = [];
      draft.activityEvents = [];
      draft.stations.forEach((s) => {
        s.description = "";
        s.questionId = null;
      });

      game.status = "SETUP";
      game.startedAt = null;
      game.endedAt = null;
    });
    lastSubmissionByKey.clear();
    return archived;
  }

  function csvEscape(val) {
    const str = String(val ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  }

  function toCsv(headers, rows) {
    return [
      headers.map(csvEscape).join(","),
      ...rows.map((row) => row.map(csvEscape).join(","))
    ].join("\n");
  }

  function buildCsvExports(state) {
    const stationById = new Map(state.stations.map((s) => [s.id, s]));
    const questionById = new Map(state.questions.map((q) => [q.id, q]));
    const teamById = new Map(state.teams.map((t) => [t.id, t]));
    const playerById = new Map(state.players.map((p) => [p.id, p]));

    const ranked = getRankedTeams(state);
    const rankingsCsv = toCsv(
      ["Rank", "Team", "Players", "Solved", "Total Questions", "Progress %", "Points"],
      ranked.map((t, i) => [
        i + 1,
        t.name,
        t.players.map((p) => p.name).join("; "),
        t.solvedCount,
        t.totalAssigned,
        `${t.progressPct}%`,
        t.points
      ])
    );

    const playersCsv = toCsv(
      ["Player ID", "Player Name", "Team", "Joined At"],
      state.players.map((p) => [
        p.id,
        p.name,
        teamById.get(p.teamId)?.name || "",
        p.joinedAt
      ])
    );

    const solvesCsv = toCsv(
      ["Solve ID", "Team", "Player", "Station #", "QR Code", "Awarded Points", "Solved At"],
      state.solves.map((s) => {
        const st = stationById.get(s.stationId);
        return [
          s.id,
          teamById.get(s.teamId)?.name || "",
          playerById.get(s.playerId)?.name || "",
          st ? st.questionNumber : "",
          st ? st.qrCode : "",
          s.awardedPoints,
          s.solvedAt
        ];
      })
    );

    const attemptsCsv = toCsv(
      ["Attempt ID", "Team", "Player", "Station #", "Submitted Answer", "Correct", "Submitted At"],
      state.answerAttempts.map((a) => {
        const st = stationById.get(a.stationId);
        return [
          a.id,
          teamById.get(a.teamId)?.name || "",
          playerById.get(a.playerId)?.name || "",
          st ? st.questionNumber : "",
          a.submittedAnswer,
          a.isCorrect ? "TRUE" : "FALSE",
          a.submittedAt
        ];
      })
    );

    const activityCsv = toCsv(
      ["Event ID", "Message", "Team", "Player", "Station #", "Points", "Created At"],
      state.activityEvents.map((e) => [
        e.id,
        formatActivityMessage(e, state),
        teamById.get(e.teamId)?.name || "",
        playerById.get(e.playerId)?.name || "",
        stationById.get(e.stationId)?.questionNumber || "",
        e.awardedPoints,
        e.createdAt
      ])
    );

    const stationsCsv = toCsv(
      ["Station #", "QR Code", "Description", "Assigned Question", "Hint", "Answer", "Points"],
      state.stations.map((s) => {
        const q = s.questionId ? questionById.get(s.questionId) : null;
        return [
          s.questionNumber,
          s.qrCode,
          s.description,
          q ? q.question : "",
          q ? q.hint : "",
          q ? q.answer : "",
          q ? q.points : ""
        ];
      })
    );

    const completeCsv = [
      "=== TEAM RANKINGS ===",
      rankingsCsv,
      "",
      "=== PLAYERS ===",
      playersCsv,
      "",
      "=== SOLVES ===",
      solvesCsv,
      "",
      "=== ANSWER ATTEMPTS ===",
      attemptsCsv,
      "",
      "=== ACTIVITY HISTORY ===",
      activityCsv,
      "",
      "=== STATIONS & QUESTIONS ===",
      stationsCsv
    ].join("\n");

    return {
      rankings: rankingsCsv,
      players: playersCsv,
      solves: solvesCsv,
      attempts: attemptsCsv,
      activity: activityCsv,
      stations: stationsCsv,
      complete: completeCsv
    };
  }

  // ---------------------------------------------------------------------------
  // Supabase PostgREST Sync Helpers
  // ---------------------------------------------------------------------------
  function supabaseHeaders({ isAdmin = false } = {}) {
    const headers = {
      "Content-Type": "application/json",
      apikey: cfg.supabase.anonKey,
      Prefer: "resolution=merge-duplicates"
    };
    if (String(cfg.supabase.anonKey || "").startsWith("eyJ")) {
      headers.Authorization = `Bearer ${cfg.supabase.anonKey}`;
    }
    if (isAdmin && cfg.adminPasscode) {
      headers["x-admin-passcode"] = String(cfg.adminPasscode);
    }
    return headers;
  }

  async function pullFromSupabase({ isAdmin = false } = {}) {
    if (!cfg.supabase?.enabled || !cfg.supabase.url || !cfg.supabase.anonKey) {
      return null;
    }
    const base = cfg.supabase.url.replace(/\/$/, "");
    const gameId = encodeURIComponent(cfg.supabase.gameId);
    const headers = supabaseHeaders({ isAdmin });

    const tables = isAdmin
      ? [
          ["games", `id=eq.${gameId}`],
          ["teams", `game_id=eq.${gameId}`],
          ["players", `game_id=eq.${gameId}`],
          ["questions", `game_id=eq.${gameId}`],
          ["stations", `game_id=eq.${gameId}&order=question_number.asc`],
          ["solves", `game_id=eq.${gameId}`],
          ["answer_attempts", `game_id=eq.${gameId}`],
          ["activity_events", `game_id=eq.${gameId}`]
        ]
      : [
          ["games", `id=eq.${gameId}`],
          ["teams", `game_id=eq.${gameId}`],
          ["players", `game_id=eq.${gameId}`],
          ["player_station_view", `game_id=eq.${gameId}&order=question_number.asc`],
          ["solves", `game_id=eq.${gameId}`],
          ["activity_events", `game_id=eq.${gameId}`]
        ];

    const results = await Promise.all(
      tables.map(async ([table, query]) => {
        const res = await fetch(`${base}/rest/v1/${table}?${query}`, { headers });
        if (!res.ok) throw new Error(`Supabase fetch failed for ${table}: ${res.status}`);
        return [table, await res.json()];
      })
    );

    const mapByTable = Object.fromEntries(results);
    const existing = loadState();

    let stations = [];
    let questions = [];

    if (isAdmin) {
      questions = (mapByTable.questions || []).map((q) => ({
        id: q.id,
        gameId: q.game_id,
        question: q.question,
        hint: q.hint,
        answer: q.answer,
        points: q.points,
        createdAt: q.created_at,
        updatedAt: q.updated_at
      }));
      stations = (mapByTable.stations || []).map((s) => ({
        id: s.id,
        gameId: s.game_id,
        qrCode: s.qr_code,
        questionNumber: s.question_number,
        description: s.description,
        questionId: s.question_id
      }));
    } else {
      const seenQuestionIds = new Set();
      (mapByTable.player_station_view || []).forEach((row) => {
        stations.push({
          id: row.station_id,
          gameId: row.game_id,
          qrCode: row.qr_code,
          questionNumber: row.question_number,
          description: "",
          questionId: row.question_id
        });
        if (row.question_id && !seenQuestionIds.has(row.question_id)) {
          seenQuestionIds.add(row.question_id);
          questions.push({
            id: row.question_id,
            gameId: row.game_id,
            question: row.question || "",
            hint: row.hint || "",
            answer: "[PROTECTED]",
            points: Number(row.points || 0),
            createdAt: existing.updatedAt,
            updatedAt: existing.updatedAt
          });
        }
      });
    }

    const next = {
      schemaVersion: 3,
      updatedAt: new Date().toISOString(),
      activeGameId: cfg.supabase.gameId,
      games: (mapByTable.games || []).map((g) => ({
        id: g.id,
        name: g.name,
        status: g.status,
        allowLateRegistration: g.allow_late_registration ?? true,
        createdAt: g.created_at,
        startedAt: g.started_at,
        endedAt: g.ended_at
      })),
      teams: (mapByTable.teams || []).map((t) => ({
        id: t.id,
        gameId: t.game_id,
        name: t.name,
        createdAt: t.created_at
      })),
      players: (mapByTable.players || []).map((p) => ({
        id: p.id,
        gameId: p.game_id,
        teamId: p.team_id,
        name: p.name,
        joinedAt: p.joined_at
      })),
      questions,
      stations,
      solves: (mapByTable.solves || []).map((s) => ({
        id: s.id,
        gameId: s.game_id,
        teamId: s.team_id,
        playerId: s.player_id,
        stationId: s.station_id,
        awardedPoints: s.awarded_points,
        solvedAt: s.solved_at
      })),
      answerAttempts: (mapByTable.answer_attempts || []).map((a) => ({
        id: a.id,
        gameId: a.game_id,
        teamId: a.team_id,
        playerId: a.player_id,
        stationId: a.station_id,
        submittedAnswer: a.submitted_answer,
        isCorrect: a.is_correct,
        submittedAt: a.submitted_at
      })),
      activityEvents: (mapByTable.activity_events || []).map((e) => ({
        id: e.id,
        gameId: e.game_id,
        playerId: e.player_id,
        teamId: e.team_id,
        stationId: e.station_id,
        awardedPoints: e.awarded_points,
        createdAt: e.created_at
      })),
      gameHistory: existing.gameHistory || [],
      lastMigrationReport: existing.lastMigrationReport || null
    };

    getLocalStorage().setItem(cfg.storageKey, JSON.stringify(next));
    notify(next);
    return next;
  }

  async function pushSnapshotToSupabase(stateObj) {
    if (!cfg.supabase?.enabled || !cfg.supabase.url || !cfg.supabase.anonKey) {
      return;
    }
    const base = cfg.supabase.url.replace(/\/$/, "");
    const isAdminSession =
      typeof global.sessionStorage !== "undefined" &&
      global.sessionStorage.getItem(cfg.adminSessionKey || "qr_scavenger_hunt_admin_auth_v1") === "1";
    const headers = supabaseHeaders({ isAdmin: isAdminSession });

    const upsert = (table, rows) => {
      if (!rows.length) return Promise.resolve();
      return fetch(`${base}/rest/v1/${table}`, {
        method: "POST",
        headers,
        body: JSON.stringify(rows)
      });
    };

    await upsert(
      "games",
      stateObj.games.map((g) => ({
        id: g.id,
        name: g.name,
        status: g.status,
        allow_late_registration: g.allowLateRegistration ?? true,
        created_at: g.createdAt,
        started_at: g.startedAt,
        ended_at: g.endedAt
      }))
    );
    await upsert(
      "teams",
      stateObj.teams.map((t) => ({
        id: t.id,
        game_id: t.gameId,
        name: t.name,
        created_at: t.createdAt
      }))
    );
    await upsert(
      "players",
      stateObj.players.map((p) => ({
        id: p.id,
        game_id: p.gameId,
        team_id: p.teamId,
        name: p.name,
        joined_at: p.joinedAt
      }))
    );
    await upsert(
      "questions",
      stateObj.questions.map((q) => ({
        id: q.id,
        game_id: q.gameId,
        question: q.question,
        hint: q.hint,
        answer: q.answer,
        points: q.points,
        created_at: q.createdAt,
        updated_at: q.updatedAt
      }))
    );
    await upsert(
      "stations",
      stateObj.stations.map((s) => ({
        id: s.id,
        game_id: s.gameId,
        qr_code: s.qrCode,
        question_number: s.questionNumber,
        description: s.description,
        question_id: s.questionId
      }))
    );
    await upsert(
      "solves",
      stateObj.solves.map((s) => ({
        id: s.id,
        game_id: s.gameId,
        team_id: s.teamId,
        player_id: s.playerId,
        station_id: s.stationId,
        awarded_points: s.awardedPoints,
        solved_at: s.solvedAt
      }))
    );
    await upsert(
      "answer_attempts",
      stateObj.answerAttempts.map((a) => ({
        id: a.id,
        game_id: a.gameId,
        team_id: a.teamId,
        player_id: a.playerId,
        station_id: a.stationId,
        submitted_answer: a.submittedAnswer,
        is_correct: a.isCorrect,
        submitted_at: a.submittedAt
      }))
    );
    await upsert(
      "activity_events",
      stateObj.activityEvents.map((e) => ({
        id: e.id,
        game_id: e.gameId,
        player_id: e.playerId,
        team_id: e.teamId,
        station_id: e.stationId,
        awarded_points: e.awardedPoints,
        created_at: e.createdAt
      }))
    );
  }

  function initSync(opts = {}) {
    const options = typeof opts === "number" ? { pollIntervalMs: opts } : opts;
    const pollIntervalMs = options.pollIntervalMs || 5000;
    const isAdmin = Boolean(options.isAdmin);
    if (!cfg.supabase?.enabled || !cfg.supabase.url || !cfg.supabase.anonKey) {
      return () => {};
    }
    pullFromSupabase({ isAdmin }).catch(() => {});
    const timer =
      typeof global.setInterval === "function"
        ? global.setInterval(() => {
            pullFromSupabase({ isAdmin }).catch(() => {});
          }, pollIntervalMs)
        : null;
    return () => {
      if (timer !== null && typeof global.clearInterval === "function") {
        global.clearInterval(timer);
      }
    };
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  if (typeof global.addEventListener === "function") {
    global.addEventListener("storage", (event) => {
      if (event.key === cfg.storageKey && event.newValue) {
        try {
          notify(JSON.parse(event.newValue));
        } catch (_err) {}
      }
    });
  }

  if (channel) {
    channel.addEventListener("message", (event) => {
      if (event.data && event.data.type === "STATE_UPDATED" && event.data.state) {
        getLocalStorage().setItem(cfg.storageKey, JSON.stringify(event.data.state));
        notify(event.data.state);
      }
    });
  }

  function verifyAdminPasscode(passcode) {
    const configured = String(cfg.adminPasscode || "");
    if (!configured) return true;
    return String(passcode || "") === configured;
  }

  const api = {
    createCleanProductionState,
    createDefaultState,
    verifyAdminPasscode,
    validateStateIntegrity,
    loadState,
    saveState,
    updateState,
    subscribe,
    getPlayerSession,
    setPlayerSession,
    clearPlayerSession,
    markStationViewedInSession,
    discardStationInSession,
    clearDiscardedStationInSession,
    getQuestionInteractionState,
    getActiveGame,
    transitionGameStatus,
    setLateRegistration,
    createTeam,
    renameTeam,
    addPlayer,
    registerPlayer,
    removePlayer,
    removeTeam,
    resetTeamSolves,
    findDuplicateQuestion,
    createQuestion,
    updateQuestion,
    deleteQuestion,
    assignQuestionToStation,
    updateStationDescription,
    buildStationUrl,
    extractQrToken,
    getPlayerStationView,
    submitAnswer,
    submitAnswerAsync,
    getTeamPlayers,
    getTeamSolves,
    getTeamScore,
    getRankedTeams,
    formatActivityMessage,
    resetGame,
    buildCsvExports,
    pullFromSupabase,
    pushSnapshotToSupabase,
    initSync,
    normalizeQuestionText,
    normalizeQuestionForDuplicateCheck,
    escapeHtml
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.HuntState = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
