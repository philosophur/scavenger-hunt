(function () {
  const {
    loadState,
    subscribe,
    getActiveGame,
    registerPlayer,
    setPlayerSession,
    getPlayerSession,
    initSync,
    escapeHtml
  } = window.HuntState;

  const els = {
    regGameStatus: document.getElementById("regGameStatus"),
    regStatusBanner: document.getElementById("regStatusBanner"),
    registerForm: document.getElementById("registerForm"),
    regPlayerName: document.getElementById("regPlayerName"),
    regTeamSelect: document.getElementById("regTeamSelect"),
    regSubmitBtn: document.getElementById("regSubmitBtn"),
    regConfirmCard: document.getElementById("regConfirmCard"),
    regConfirmTitle: document.getElementById("regConfirmTitle"),
    regConfirmDetails: document.getElementById("regConfirmDetails")
  };

  function setBanner(msg, type = "") {
    els.regStatusBanner.textContent = msg;
    els.regStatusBanner.className = type ? `feedback ${type}` : "feedback";
  }

  function render(state) {
    const game = getActiveGame(state);
    const status = game ? game.status : "SETUP";
    els.regGameStatus.textContent = `Game Status: ${status}`;

    const selectedVal = els.regTeamSelect.value;
    const teamOptions = [
      `<option value="">Choose a team...</option>`,
      ...state.teams.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
    ];
    els.regTeamSelect.innerHTML = teamOptions.join("");
    if (selectedVal) els.regTeamSelect.value = selectedVal;

    const canRegister =
      game &&
      (game.status === "REGISTRATION" || (game.status === "LIVE" && game.allowLateRegistration));

    els.regSubmitBtn.disabled = !canRegister || state.teams.length === 0;
    els.regPlayerName.disabled = !canRegister;
    els.regTeamSelect.disabled = !canRegister;

    if (status === "SETUP") {
      setBanner("Registration is not open yet. Wait for the organizer to open registration.", "err");
    } else if (status === "FINISHED") {
      setBanner("This game has finished. Registration is closed.", "err");
    } else if (status === "LIVE" && !game.allowLateRegistration) {
      setBanner("The game is live and late registration is closed.", "err");
    } else if (state.teams.length === 0) {
      setBanner("No teams have been created by the organizer yet.", "err");
    } else {
      setBanner("", "");
    }

    const session = getPlayerSession();
    if (session.playerId && session.teamId) {
      const player = state.players.find((p) => p.id === session.playerId);
      const team = state.teams.find((t) => t.id === session.teamId);
      if (player && team) {
        els.regConfirmCard.hidden = false;
        els.regConfirmTitle.textContent = `Registered: ${player.name}`;
        els.regConfirmDetails.textContent = `Team: ${team.name} · Joined ${new Date(player.joinedAt).toLocaleTimeString()}`;
      }
    }
  }

  els.registerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = els.regPlayerName.value.trim();
    const teamId = els.regTeamSelect.value;
    if (!name || !teamId) return;

    try {
      const player = registerPlayer({ teamId, name });
      setPlayerSession({ teamId, playerId: player.id });

      const state = loadState();
      const team = state.teams.find((t) => t.id === teamId);

      els.registerForm.reset();
      els.regConfirmCard.hidden = false;
      els.regConfirmTitle.textContent = `Welcome, ${player.name}!`;
      els.regConfirmDetails.textContent = `You are registered on team ${team ? team.name : ""}.`;
      setBanner("Registration successful!", "ok");
    } catch (err) {
      setBanner(err.message || "Could not complete registration.", "err");
    }
  });

  render(loadState());
  subscribe(render);
  initSync();
})();
