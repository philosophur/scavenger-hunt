(function () {
  const {
    loadState,
    subscribe,
    getActiveGame,
    getRankedTeams,
    formatActivityMessage,
    pullFromSupabase,
    initSync,
    escapeHtml
  } = window.HuntState;

  const els = {
    toastStack: document.getElementById("toastStack"),
    boardGameStatus: document.getElementById("boardGameStatus"),
    syncStatusText: document.getElementById("syncStatusText"),
    presentationToggleBtn: document.getElementById("presentationToggleBtn"),
    fullscreenToggleBtn: document.getElementById("fullscreenToggleBtn"),
    leaderName: document.getElementById("leaderName"),
    leaderScore: document.getElementById("leaderScore"),
    totalTeamsMetric: document.getElementById("totalTeamsMetric"),
    totalPlayersMetric: document.getElementById("totalPlayersMetric"),
    totalSolvesMetric: document.getElementById("totalSolvesMetric"),
    questionPoolMetric: document.getElementById("questionPoolMetric"),
    scoreboardBody: document.getElementById("scoreboardBody"),
    activityCountLabel: document.getElementById("activityCountLabel"),
    activityFeed: document.getElementById("activityFeed")
  };

  // Track seen activity event IDs so initial load / reconnect never replays old notifications
  const seenEventIds = new Set();
  let initialized = false;
  let suppressNextToastBatch = false;

  function pushToast(message) {
    if (!els.toastStack) return;
    const toast = document.createElement("div");
    toast.className = "toast-item";
    toast.textContent = message;
    els.toastStack.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, 5000);
  }

  function render(state) {
    const game = getActiveGame(state);
    const status = game ? game.status : "SETUP";
    if (els.boardGameStatus) {
      els.boardGameStatus.textContent =
        status === "FINISHED" ? "FINAL SCOREBOARD" : status;
    }
    if (els.syncStatusText && navigator.onLine !== false) {
      els.syncStatusText.textContent =
        status === "FINISHED" ? "FINAL RESULTS" : "LIVE SYNC";
    }

    // Handle activity event notifications chronologically without overwriting or replaying history
    const events = [...(state.activityEvents || [])].sort(
      (a, b) => Date.parse(a.createdAt || "") - Date.parse(b.createdAt || "")
    );
    if (!initialized || suppressNextToastBatch) {
      events.forEach((ev) => seenEventIds.add(ev.id));
      initialized = true;
      suppressNextToastBatch = false;
    } else {
      events.forEach((ev) => {
        if (!seenEventIds.has(ev.id)) {
          seenEventIds.add(ev.id);
          const timeStr = new Date(ev.createdAt).toLocaleTimeString();
          pushToast(`${formatActivityMessage(ev, state)} (${timeStr})`);
        }
      });
    }

    const ranked = getRankedTeams(state);
    const totalAssignedQuestions = state.stations.filter((s) => s.questionId).length;
    const totalPlayers = state.players.length;
    const totalSolves = state.solves.length;
    const totalPoints = state.solves.reduce((sum, s) => sum + Number(s.awardedPoints || 0), 0);
    const topTeam = ranked[0];

    els.leaderName.textContent = topTeam ? topTeam.name : "No Teams";
    els.leaderScore.textContent = topTeam
      ? `${topTeam.points} PTS · ${topTeam.solvedCount}/${totalAssignedQuestions} solved`
      : "0 PTS";

    els.totalTeamsMetric.textContent = String(state.teams.length);
    els.totalPlayersMetric.textContent = `${totalPlayers} registered player${totalPlayers === 1 ? "" : "s"}`;

    els.totalSolvesMetric.textContent = String(totalSolves);
    els.questionPoolMetric.textContent = `${totalPoints} PTS across ${totalAssignedQuestions} question${totalAssignedQuestions === 1 ? "" : "s"}`;

    if (!ranked.length) {
      els.scoreboardBody.innerHTML = `
        <tr>
          <td colspan="5" data-label="Status">${
            status === "SETUP" || status === "REGISTRATION"
              ? "Waiting for teams to register and game to start."
              : "No teams registered yet."
          }</td>
        </tr>
      `;
    } else {
      els.scoreboardBody.innerHTML = ranked
        .map((team, index) => {
          return `
            <tr>
              <td class="rank-cell" data-label="Rank">#${index + 1}</td>
              <td class="team-cell" data-label="Team">${escapeHtml(team.name)}</td>
              <td class="mono" data-label="Solved">${team.solvedCount} / ${totalAssignedQuestions}</td>
              <td data-label="Progress">
                <div class="progress-inline">
                  <div class="progress-track"><div class="progress-fill" style="width:${team.progressPct}%"></div></div>
                  <span class="mono-muted">${team.progressPct}%</span>
                </div>
              </td>
              <td class="points-cell" data-label="Points">${team.points} PTS</td>
            </tr>
          `;
        })
        .join("");
    }

    // Activity feed (newest first)
    els.activityCountLabel.textContent = `${events.length} event${events.length === 1 ? "" : "s"}`;
    const recent = [...events].reverse().slice(0, 25);
    els.activityFeed.innerHTML = recent.length
      ? recent
          .map(
            (ev) => `
          <div class="activity-item">
            <div>${escapeHtml(formatActivityMessage(ev, state))}</div>
            <div class="activity-time">${escapeHtml(new Date(ev.createdAt).toLocaleTimeString())}</div>
          </div>
        `
          )
          .join("")
      : `<div class="section-sub" style="margin:0;">${
          status === "SETUP" || status === "REGISTRATION"
            ? "Activity feed will appear once the game is LIVE and teams solve stations."
            : "No solves recorded yet."
        }</div>`;
  }

  // Presentation mode toggle
  if (els.presentationToggleBtn) {
    els.presentationToggleBtn.addEventListener("click", () => {
      const active = document.body.classList.toggle("presentation-mode");
      els.presentationToggleBtn.textContent = active ? "Exit Presentation" : "Presentation Mode";
    });
  }

  if (new URLSearchParams(window.location.search).get("presentation") === "1") {
    document.body.classList.add("presentation-mode");
    if (els.presentationToggleBtn) {
      els.presentationToggleBtn.textContent = "Exit Presentation";
    }
  }

  // Native Fullscreen API toggle for TV / projector displays
  if (els.fullscreenToggleBtn) {
    if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) {
      els.fullscreenToggleBtn.hidden = true;
    } else {
      const updateFullscreenLabel = () => {
        const isFull = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        els.fullscreenToggleBtn.textContent = isFull ? "Exit Fullscreen" : "Fullscreen";
      };

      els.fullscreenToggleBtn.addEventListener("click", async () => {
        try {
          if (document.fullscreenElement || document.webkitFullscreenElement) {
            if (document.exitFullscreen) {
              await document.exitFullscreen();
            } else if (document.webkitExitFullscreen) {
              document.webkitExitFullscreen();
            }
          } else {
            const root = document.documentElement;
            if (root.requestFullscreen) {
              await root.requestFullscreen();
            } else if (root.webkitRequestFullscreen) {
              root.webkitRequestFullscreen();
            }
          }
        } catch (_err) {}
      });

      document.addEventListener("fullscreenchange", updateFullscreenLabel);
      document.addEventListener("webkitfullscreenchange", updateFullscreenLabel);
      updateFullscreenLabel();
    }
  }

  // Reconnection refresh (marks recovered events as seen so old notifications are not replayed)
  async function syncOnReconnect() {
    if (els.syncStatusText) {
      els.syncStatusText.textContent = "RECONNECTING…";
    }
    suppressNextToastBatch = true;
    try {
      const remote = await pullFromSupabase();
      if (remote && els.syncStatusText) {
        const g = getActiveGame(remote);
        els.syncStatusText.textContent = g?.status === "FINISHED" ? "FINAL RESULTS" : "LIVE SYNC";
      } else if (els.syncStatusText) {
        const localGame = getActiveGame(loadState());
        els.syncStatusText.textContent = localGame?.status === "FINISHED" ? "FINAL RESULTS" : "LIVE SYNC";
      }
    } catch (_err) {
      suppressNextToastBatch = false;
      if (els.syncStatusText) {
        els.syncStatusText.textContent = "OFFLINE CACHE";
      }
    }
  }

  window.addEventListener("offline", () => {
    if (els.syncStatusText) {
      els.syncStatusText.textContent = "OFFLINE CACHE";
    }
  });
  window.addEventListener("online", syncOnReconnect);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncOnReconnect();
    }
  });

  render(loadState());
  subscribe(render);
  initSync();
})();
