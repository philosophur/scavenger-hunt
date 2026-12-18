(function () {
  const {
    loadState,
    subscribe,
    getActiveGame,
    getPlayerSession,
    setPlayerSession,
    markStationViewedInSession,
    discardStationInSession,
    getQuestionInteractionState,
    getPlayerStationView,
    submitAnswerAsync,
    getTeamPlayers,
    getTeamSolves,
    getTeamScore,
    initSync,
    escapeHtml
  } = window.HuntState;

  const els = {
    teamInitial: document.getElementById("teamInitial"),
    teamNameDisplay: document.getElementById("teamNameDisplay"),
    teamMembersDisplay: document.getElementById("teamMembersDisplay"),
    teamPts: document.getElementById("teamPts"),
    openTeamModalBtn: document.getElementById("openTeamModalBtn"),
    joinCard: document.getElementById("joinCard"),
    progressBars: document.getElementById("progressBars"),
    progressLabel: document.getElementById("progressLabel"),
    qrVideo: document.getElementById("qrVideo"),
    scannerStatus: document.getElementById("scannerStatus"),
    toggleCameraBtn: document.getElementById("toggleCameraBtn"),
    toggleManualBtn: document.getElementById("toggleManualBtn"),
    manualForm: document.getElementById("manualForm"),
    codeInput: document.getElementById("codeInput"),
    scanFeedback: document.getElementById("scanFeedback"),
    activeStationTitle: document.getElementById("activeStationTitle"),
    activeStationPts: document.getElementById("activeStationPts"),
    activeStationClue: document.getElementById("activeStationClue"),
    activeStationQuestion: document.getElementById("activeStationQuestion"),
    answerForm: document.getElementById("answerForm"),
    answerInput: document.getElementById("answerInput"),
    discardQuestionBtn: document.getElementById("discardQuestionBtn"),
    answerFeedback: document.getElementById("answerFeedback"),
    discardedCard: document.getElementById("discardedCard"),
    discardedCountBadge: document.getElementById("discardedCountBadge"),
    discardedGrid: document.getElementById("discardedGrid"),
    discoveredGrid: document.getElementById("discoveredGrid"),
    solvedCountBadge: document.getElementById("solvedCountBadge")
  };

  let cameraStream = null;
  let scanTimer = null;
  const barcodeDetector =
    "BarcodeDetector" in window ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;

  function resolveSessionPlayerAndTeam(state) {
    const session = getPlayerSession();
    if (!session.playerId || !session.teamId) {
      return { team: null, player: null };
    }
    const player = state.players.find((p) => p.id === session.playerId);
    const team = player ? state.teams.find((t) => t.id === player.teamId) : null;
    if (!player || !team) {
      return { team: null, player: null };
    }
    return { team, player };
  }

  function getActiveStationView(state) {
    const session = getPlayerSession();
    if (session.selectedQrCode) {
      const selected = getPlayerStationView(state, session.selectedQrCode);
      if (selected) return selected;
    }
    return null;
  }

  function setFeedback(el, message, type) {
    el.textContent = message;
    el.className = type ? `feedback ${type}` : "feedback";
  }

  function selectStationQrCode(rawInput, sourceLabel) {
    const state = loadState();
    const game = getActiveGame(state);
    const view = getPlayerStationView(state, rawInput);

    if (!view) {
      setFeedback(els.scanFeedback, `Unknown station QR code "${String(rawInput).trim()}".`, "err");
      return;
    }

    markStationViewedInSession(view);

    if (!game || game.status !== "LIVE") {
      setFeedback(
        els.scanFeedback,
        `Scanned Station #${view.questionNumber} (${view.qrCode}), but gameplay is unavailable while game is ${game ? game.status : "SETUP"}.`,
        "err"
      );
      render(state);
      return;
    }

    if (!view.questionId) {
      setFeedback(
        els.scanFeedback,
        `Station #${view.questionNumber} (${view.qrCode}) currently has no assigned question.`,
        "err"
      );
      render(state);
      return;
    }

    setFeedback(
      els.scanFeedback,
      `Loaded Question #${view.questionNumber} (${view.qrCode}) via ${sourceLabel}.`,
      "ok"
    );
    render(state);
  }

  async function stopCamera() {
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
    els.qrVideo.hidden = true;
    els.scannerStatus.textContent = "ALIGN QUESTION QR CODE";
    els.toggleCameraBtn.textContent = "Start Camera";
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setFeedback(
        els.scanFeedback,
        "Camera API not available in this browser. Use manual code entry.",
        "err"
      );
      return;
    }

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false
      });
      els.qrVideo.srcObject = cameraStream;
      els.qrVideo.hidden = false;
      await els.qrVideo.play();
      els.scannerStatus.textContent = "SCANNING FOR QR CODE…";
      els.toggleCameraBtn.textContent = "Stop Camera";
      setFeedback(els.scanFeedback, "", "");

      if (barcodeDetector) {
        scanTimer = setInterval(async () => {
          try {
            const codes = await barcodeDetector.detect(els.qrVideo);
            if (codes.length > 0 && codes[0].rawValue) {
              await stopCamera();
              selectStationQrCode(codes[0].rawValue, "camera scan");
            }
          } catch (_err) {}
        }, 450);
      } else if (typeof window.jsQR === "function") {
        const offscreen = document.createElement("canvas");
        const ctx = offscreen.getContext("2d", { willReadFrequently: true });
        scanTimer = setInterval(async () => {
          try {
            if (els.qrVideo.readyState !== els.qrVideo.HAVE_ENOUGH_DATA) return;
            offscreen.width = els.qrVideo.videoWidth;
            offscreen.height = els.qrVideo.videoHeight;
            ctx.drawImage(els.qrVideo, 0, 0, offscreen.width, offscreen.height);
            const imgData = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
            const decoded = window.jsQR(imgData.data, imgData.width, imgData.height);
            if (decoded && decoded.data) {
              await stopCamera();
              selectStationQrCode(decoded.data, "camera scan");
            }
          } catch (_err) {}
        }, 450);
      } else {
        els.scannerStatus.textContent = "CAMERA ACTIVE — USE CODE ENTRY IF NEEDED";
      }
    } catch (_err) {
      await stopCamera();
      setFeedback(
        els.scanFeedback,
        "Could not access camera. Check permissions or enter station code manually.",
        "err"
      );
    }
  }

  function render(state) {
    const game = getActiveGame(state);
    const gameStatus = game ? game.status : "SETUP";
    const isLive = gameStatus === "LIVE";
    const { team, player } = resolveSessionPlayerAndTeam(state);
    const assignedStations = state.stations.filter((s) => s.questionId);
    const totalAssigned = assignedStations.length;
    const submitBtn = els.answerForm.querySelector('button[type="submit"]');

    // Players cannot switch teams during a live game; button navigates to registration if unregistered
    if (els.openTeamModalBtn) {
      els.openTeamModalBtn.textContent = team ? player.name : "Register";
      els.openTeamModalBtn.disabled = Boolean(team && isLive);
    }

    if (!team || !player) {
      els.joinCard.hidden = false;
      els.joinCard.innerHTML = `
        <div class="eyebrow">Registration Required</div>
        <h1 class="section-title">Register to Join the Hunt</h1>
        <p class="section-sub">Game Status: <strong>${escapeHtml(gameStatus)}</strong>. Register your name and select an existing team to play.</p>
        <a href="register.html" class="btn btn-primary" style="width:100%;">Go to Registration →</a>
      `;
      els.teamNameDisplay.textContent = "NOT REGISTERED";
      els.teamMembersDisplay.textContent = `Game Status: ${gameStatus}`;
      els.teamInitial.textContent = "?";
      els.teamPts.textContent = "0 PTS";
    } else {
      els.joinCard.hidden = true;
      const teamPlayers = getTeamPlayers(team.id, state);
      const teamSolves = getTeamSolves(team.id, state);
      const totalPts = getTeamScore(team.id, state);

      els.teamInitial.textContent = team.name.slice(0, 1).toUpperCase();
      els.teamNameDisplay.textContent = team.name;
      els.teamMembersDisplay.textContent = `Playing as ${player.name} · ${teamPlayers.length} player${teamPlayers.length === 1 ? "" : "s"}`;
      els.teamPts.textContent = `${totalPts} PTS`;

      const solvedStationIds = new Set(teamSolves.map((s) => s.stationId));
      els.progressBars.style.gridTemplateColumns = `repeat(${Math.max(totalAssigned, 1)}, 1fr)`;
      els.progressBars.innerHTML = assignedStations
        .map((s) => `<div class="progress-seg ${solvedStationIds.has(s.id) ? "done" : ""}"></div>`)
        .join("");
      els.progressLabel.textContent = `${teamSolves.length} / ${totalAssigned} QUESTIONS SOLVED`;

      const stationById = new Map(state.stations.map((s) => [s.id, s]));
      const session = getPlayerSession();
      const discardedStations = (session.discardedStationIds || [])
        .map((id) => stationById.get(id))
        .filter((st) => st && st.questionId && !solvedStationIds.has(st.id));

      if (els.discardedCard && els.discardedGrid && els.discardedCountBadge) {
        els.discardedCard.hidden = discardedStations.length === 0;
        els.discardedCountBadge.textContent = `${discardedStations.length} skipped`;
        els.discardedGrid.innerHTML = discardedStations
          .map(
            (st) => `
              <div class="station-chip discarded">
                <div>
                  <div class="station-code">#${st.questionNumber} · ${escapeHtml(st.qrCode)}</div>
                  <div class="station-pts">Skipped</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-revisit-qr="${escapeHtml(st.qrCode)}">Revisit</button>
              </div>
            `
          )
          .join("");
      }

      els.solvedCountBadge.textContent = `${teamSolves.length} completed`;
      els.discoveredGrid.innerHTML = teamSolves.length
        ? teamSolves
            .map((solve) => {
              const st = stationById.get(solve.stationId);
              const label = st ? `#${st.questionNumber} · ${st.qrCode}` : solve.stationId;
              return `
                <div class="station-chip">
                  <div>
                    <div class="station-code">${escapeHtml(label)}</div>
                    <div class="station-pts">+${Number(solve.awardedPoints)} pts</div>
                  </div>
                  <div class="check-dot" aria-label="Solved">✓</div>
                </div>
              `;
            })
            .join("")
        : `<div class="section-sub" style="margin:0;">No questions solved yet. Scan a station QR code to begin.</div>`;
    }

    const activeView = getActiveStationView(state);
    const solvedIds = team ? new Set(getTeamSolves(team.id, state).map((s) => s.stationId)) : new Set();

    if (!isLive) {
      els.activeStationTitle.textContent = `Game Status: ${gameStatus}`;
      els.activeStationPts.textContent = gameStatus;
      els.activeStationPts.className = "badge badge-cobalt";
      els.activeStationClue.textContent =
        gameStatus === "FINISHED"
          ? "The scavenger hunt has finished. Check the Scoreboard for final rankings."
          : "Gameplay is unavailable until the organizer starts the game.";
      els.activeStationQuestion.textContent = "";
      els.answerInput.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      if (els.discardQuestionBtn) els.discardQuestionBtn.disabled = true;
      return;
    }

    if (!activeView) {
      els.activeStationTitle.textContent = "Ready to Scan";
      els.activeStationPts.textContent = "SCAN QR";
      els.activeStationPts.className = "badge badge-cobalt";
      els.activeStationClue.textContent =
        "Scan a station QR code or enter a 6-character code above to unlock its question.";
      els.activeStationQuestion.textContent = "";
      els.answerInput.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      if (els.discardQuestionBtn) els.discardQuestionBtn.disabled = true;
      return;
    }

    if (!activeView.questionId) {
      els.activeStationTitle.textContent = `Station #${activeView.questionNumber} (${activeView.qrCode})`;
      els.activeStationPts.textContent = "UNASSIGNED";
      els.activeStationPts.className = "badge badge-cobalt";
      els.activeStationClue.textContent = "No question is currently available at this station.";
      els.activeStationQuestion.textContent = "";
      els.answerInput.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    const interactionState = team
      ? getQuestionInteractionState(state, getPlayerSession(), team.id, activeView.stationId)
      : "AVAILABLE";
    const alreadySolved = interactionState === "SOLVED" || solvedIds.has(activeView.stationId);
    els.activeStationTitle.textContent = `Question #${activeView.questionNumber} (${activeView.qrCode})`;
    els.activeStationPts.textContent = alreadySolved ? "SOLVED" : `+${activeView.points} PTS`;
    els.activeStationPts.className = alreadySolved ? "badge badge-emerald" : "badge badge-cobalt";
    els.activeStationClue.textContent = `Hint: ${activeView.hint}`;
    els.activeStationQuestion.textContent = `Question: ${activeView.question}`;
    els.answerInput.disabled = alreadySolved || !team || !player;
    if (submitBtn) submitBtn.disabled = alreadySolved || !team || !player;
    if (els.discardQuestionBtn) els.discardQuestionBtn.disabled = alreadySolved || !team || !player;
    if (alreadySolved && team) {
      setFeedback(
        els.answerFeedback,
        `Already solved by ${team.name} — scan another station to continue.`,
        "ok"
      );
    }
  }

  if (els.openTeamModalBtn) {
    els.openTeamModalBtn.addEventListener("click", () => {
      window.location.href = "register.html";
    });
  }

  els.toggleCameraBtn.addEventListener("click", () => {
    if (cameraStream) {
      stopCamera();
    } else {
      startCamera();
    }
  });

  els.toggleManualBtn.addEventListener("click", () => {
    els.manualForm.hidden = !els.manualForm.hidden;
    if (!els.manualForm.hidden) {
      els.codeInput.focus();
    }
  });

  els.manualForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!els.codeInput.value.trim()) return;
    selectStationQrCode(els.codeInput.value, "manual code");
    els.codeInput.value = "";
  });

  if (els.discardedGrid) {
    els.discardedGrid.addEventListener("click", (event) => {
      const qr = event.target.dataset.revisitQr;
      if (!qr) return;
      selectStationQrCode(qr, "revisit");
    });
  }

  if (els.discardQuestionBtn) {
    els.discardQuestionBtn.addEventListener("click", () => {
      const state = loadState();
      const { team } = resolveSessionPlayerAndTeam(state);
      const activeView = getActiveStationView(state);
      if (!activeView) return;
      if (!window.confirm("Discard this question for now? You can return to it later.")) {
        return;
      }
      discardStationInSession(activeView.stationId);
      els.answerInput.value = "";
      setFeedback(
        els.answerFeedback,
        `Skipped Question #${activeView.questionNumber}. You can revisit it anytime by scanning ${activeView.qrCode}.`,
        ""
      );
      render(loadState());
    });
  }

  if (els.answerInput && window.HUNT_CONFIG?.deterCopyPaste) {
    els.answerInput.addEventListener("paste", (event) => {
      event.preventDefault();
      setFeedback(els.answerFeedback, "Please type your answer directly.", "err");
    });
  }

  els.answerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitted = els.answerInput.value.trim();
    if (!submitted) {
      setFeedback(els.answerFeedback, "Please enter an answer before submitting.", "err");
      return;
    }

    const state = loadState();
    const { team, player } = resolveSessionPlayerAndTeam(state);
    if (!team || !player) {
      setFeedback(els.answerFeedback, "Please register your player profile before submitting.", "err");
      return;
    }
    const activeView = getActiveStationView(state);
    if (!activeView) {
      setFeedback(els.answerFeedback, "No active station selected. Scan a station QR code first.", "err");
      return;
    }

    const submitBtn = els.answerForm.querySelector('button[type="submit"]');
    const origBtnText = submitBtn ? submitBtn.textContent : "Submit Answer";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Checking…";
    }

    try {
      const result = await submitAnswerAsync({
        teamId: team.id,
        playerId: player.id,
        stationId: activeView.stationId,
        submittedAnswer: submitted
      });

      if (result.alreadySolved) {
        setFeedback(
          els.answerFeedback,
          `Question #${activeView.questionNumber} has already been solved by ${team.name}.`,
          "err"
        );
        return;
      }

      if (!result.isCorrect) {
        setFeedback(els.answerFeedback, "Not quite — check the hint and try again.", "err");
        return;
      }

      setPlayerSession({
        selectedQrCode: "",
        currentlyViewedStationId: "",
        questionState: "AVAILABLE"
      });

      const ptsAwarded = result.awardedPoints ?? result.solve?.awardedPoints ?? activeView.points;
      els.answerInput.value = "";
      setFeedback(
        els.answerFeedback,
        `Correct! Question #${activeView.questionNumber} solved (+${ptsAwarded} pts).`,
        "ok"
      );
      render(loadState());
    } catch (err) {
      setFeedback(els.answerFeedback, err.message || "Unable to submit answer.", "err");
    } finally {
      if (submitBtn) {
        submitBtn.textContent = origBtnText;
      }
      render(loadState());
    }
  });

  // Handle ?station=<QR> query parameter on load
  const params = new URLSearchParams(window.location.search);
  const stationParam = params.get("station");
  if (stationParam) {
    selectStationQrCode(stationParam, "QR link");
  } else {
    render(loadState());
  }

  subscribe(render);
  initSync();
})();
