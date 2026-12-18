(function () {
  const {
    loadState,
    saveState,
    subscribe,
    getActiveGame,
    transitionGameStatus,
    setLateRegistration,
    createTeam,
    renameTeam,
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
    getTeamPlayers,
    getTeamSolves,
    getTeamScore,
    formatActivityMessage,
    resetGame,
    buildCsvExports,
    verifyAdminPasscode,
    initSync,
    escapeHtml
  } = window.HuntState;

  // Lightweight Admin Passcode Gate (active when HUNT_CONFIG.adminPasscode is set)
  function isAdminLocked() {
    const configured = String(window.HUNT_CONFIG?.adminPasscode || "");
    if (!configured) return false;
    const authKey = window.HUNT_CONFIG.adminSessionKey || "qr_scavenger_hunt_admin_auth_v1";
    return sessionStorage.getItem(authKey) !== "1";
  }

  function startAdminApp() {
    const layout = document.getElementById("adminLayoutRoot");
    if (layout) layout.hidden = false;
    render(loadState());
    subscribe(render);
    initSync({ isAdmin: true });
  }

  function initAdminAuthGate() {
    const overlay = document.getElementById("adminAuthOverlay");
    const layout = document.getElementById("adminLayoutRoot");
    const form = document.getElementById("adminAuthForm");
    const input = document.getElementById("adminPasscodeInput");
    const feedback = document.getElementById("adminAuthFeedback");

    if (!isAdminLocked()) {
      startAdminApp();
      return;
    }

    if (layout) layout.hidden = true;
    if (overlay) overlay.hidden = false;
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (verifyAdminPasscode(input.value)) {
          const authKey = window.HUNT_CONFIG.adminSessionKey || "qr_scavenger_hunt_admin_auth_v1";
          sessionStorage.setItem(authKey, "1");
          if (overlay) overlay.hidden = true;
          startAdminApp();
        } else {
          feedback.textContent = "Incorrect passcode.";
          feedback.className = "feedback err";
        }
      });
    }
  }

  let editingQuestionId = null;
  let verifiedQrBatch = [];

  const els = {
    adminBanner: document.getElementById("adminBanner"),
    tabBtns: document.querySelectorAll(".tab-btn"),
    tabPanels: document.querySelectorAll(".tab-panel"),

    openBulkQrPanelBtn: document.getElementById("openBulkQrPanelBtn"),
    bulkQrPanel: document.getElementById("bulkQrPanel"),
    bulkQrVerifyStatus: document.getElementById("bulkQrVerifyStatus"),
    verifyBulkQrBtn: document.getElementById("verifyBulkQrBtn"),
    downloadZipQrBtn: document.getElementById("downloadZipQrBtn"),
    downloadAllQrBtn: document.getElementById("downloadAllQrBtn"),
    closeBulkQrPanelBtn: document.getElementById("closeBulkQrPanelBtn"),
    bulkQrGrid: document.getElementById("bulkQrGrid"),
    stationQrPreviewCard: document.getElementById("stationQrPreviewCard"),
    stationQrTitle: document.getElementById("stationQrTitle"),
    closeStationQrBtn: document.getElementById("closeStationQrBtn"),
    qrcodeTargetUrl: document.getElementById("qrcodeTargetUrl"),
    stationAssignedLabel: document.getElementById("stationAssignedLabel"),
    stationsRegistryList: document.getElementById("stationsRegistryList"),

    questionForm: document.getElementById("questionForm"),
    questionPtsInput: document.getElementById("questionPtsInput"),
    questionStationSelect: document.getElementById("questionStationSelect"),
    questionClueInput: document.getElementById("questionClueInput"),
    questionQuestionInput: document.getElementById("questionQuestionInput"),
    questionAnswerInput: document.getElementById("questionAnswerInput"),
    saveQuestionBtn: document.getElementById("saveQuestionBtn"),
    cancelEditQuestionBtn: document.getElementById("cancelEditQuestionBtn"),
    questionCountLabel: document.getElementById("questionCountLabel"),
    questionsList: document.getElementById("questionsList"),

    registrationUrlDisplay: document.getElementById("registrationUrlDisplay"),
    showRegQrBtn: document.getElementById("showRegQrBtn"),
    addTeamForm: document.getElementById("addTeamForm"),
    adminTeamName: document.getElementById("adminTeamName"),
    adminTeamPlayers: document.getElementById("adminTeamPlayers"),
    teamCountLabel: document.getElementById("teamCountLabel"),
    teamsAdminList: document.getElementById("teamsAdminList"),

    gameStatusBadge: document.getElementById("gameStatusBadge"),
    lateRegToggle: document.getElementById("lateRegToggle"),
    btnOpenReg: document.getElementById("btnOpenReg"),
    btnStartGame: document.getElementById("btnStartGame"),
    btnFinishGame: document.getElementById("btnFinishGame"),
    kpiTeams: document.getElementById("kpiTeams"),
    kpiPlayers: document.getElementById("kpiPlayers"),
    kpiSolves: document.getElementById("kpiSolves"),
    kpiPoints: document.getElementById("kpiPoints"),
    auditReviewList: document.getElementById("auditReviewList"),
    exportJsonBtn: document.getElementById("exportJsonBtn"),
    importJsonInput: document.getElementById("importJsonInput"),
    resetGameBtn: document.getElementById("resetGameBtn")
  };

  function showBanner(message, isError = false) {
    els.adminBanner.textContent = message;
    els.adminBanner.className = isError ? "admin-banner error" : "admin-banner";
    els.adminBanner.hidden = false;
  }

  function resetQuestionForm() {
    editingQuestionId = null;
    els.questionForm.reset();
    els.questionPtsInput.value = "100";
    els.saveQuestionBtn.textContent = "Save Question";
    els.cancelEditQuestionBtn.hidden = true;
  }

  function formatStationNum(n) {
    return String(n).padStart(2, "0");
  }

  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(",")[1] || "";
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function buildLabeledQrDataUrl(qrCanvas, topLabel, bottomLabel) {
    const padX = 20;
    const topBar = 44;
    const bottomBar = 44;
    const out = document.createElement("canvas");
    out.width = qrCanvas.width + padX * 2;
    out.height = qrCanvas.height + topBar + bottomBar;
    const ctx = out.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.fillStyle = "#000000";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (topLabel) {
      ctx.font = "800 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(topLabel, out.width / 2, topBar / 2 + 2);
    }

    ctx.drawImage(qrCanvas, padX, topBar);

    if (bottomLabel) {
      ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.fillText(bottomLabel, out.width / 2, topBar + qrCanvas.height + bottomBar / 2);
    }

    return out.toDataURL("image/png");
  }

  function renderQrModal(title, qrPayload, filename, stationLabel = "") {
    const canvas = document.getElementById("qrcodeCanvas");
    const downloadBtn = document.getElementById("downloadQrcode");
    if (!canvas || !downloadBtn || typeof QRCode === "undefined") {
      showBanner("QR library not available.", true);
      return;
    }

    els.stationQrTitle.textContent = title;
    els.qrcodeTargetUrl.textContent = `QR Payload: ${qrPayload}`;
    els.stationQrPreviewCard.hidden = false;

    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    QRCode.toCanvas(
      canvas,
      qrPayload,
      {
        width: 256,
        margin: 2,
        color: { dark: "#000000", light: "#ffffff" }
      },
      function (error) {
        if (error) {
          showBanner("Could not generate QR code.", true);
          els.stationQrPreviewCard.hidden = true;
        }
      }
    );

    downloadBtn.onclick = function () {
      const link = document.createElement("a");
      link.download = filename;
      link.href = stationLabel
        ? buildLabeledQrDataUrl(canvas, stationLabel, qrPayload)
        : canvas.toDataURL("image/png");
      link.click();
    };
  }

  function renderStationSelect(state, selectedStationId = "") {
    const currentVal = selectedStationId || els.questionStationSelect.value;
    const options = [`<option value="">Unassigned (save to question bank)</option>`];
    for (const s of state.stations) {
      const takenByOther = s.questionId && s.questionId !== editingQuestionId;
      options.push(
        `<option value="${escapeHtml(s.id)}" ${takenByOther ? "disabled" : ""}>Station #${s.questionNumber} (${escapeHtml(s.qrCode)})${takenByOther ? " (occupied)" : ""}</option>`
      );
    }
    els.questionStationSelect.innerHTML = options.join("");
    if (currentVal) els.questionStationSelect.value = currentVal;
  }

  function render(state) {
    const game = getActiveGame(state);
    const questionById = new Map(state.questions.map((q) => [q.id, q]));
    const assignedCount = state.stations.filter((s) => s.questionId).length;

    // 1. Stations Registry (50 permanent stations)
    els.stationAssignedLabel.textContent = `${assignedCount} / ${state.stations.length} assigned`;
    els.stationsRegistryList.innerHTML = state.stations
      .map((s) => {
        const assignedQ = s.questionId ? questionById.get(s.questionId) : null;
        const statusBadge = assignedQ
          ? `<span class="badge badge-emerald">Assigned · ${assignedQ.points} PTS</span>`
          : `<span class="badge badge-cobalt">Unassigned</span>`;

        const questionOptions = [
          `<option value="">— Unassigned —</option>`,
          ...state.questions.map((q) => {
            const assignedElsewhere = state.stations.some(
              (other) => other.id !== s.id && other.questionId === q.id
            );
            const selected = s.questionId === q.id ? "selected" : "";
            return `<option value="${escapeHtml(q.id)}" ${selected} ${assignedElsewhere ? "disabled" : ""}>${escapeHtml(q.question.slice(0, 60))} (${q.points} PTS)${assignedElsewhere ? " [used]" : ""}</option>`;
          })
        ].join("");

        return `
          <div class="data-row" style="align-items:flex-start;">
            <div class="row-main" style="flex:1;">
              <div class="row-title">
                <span class="mono">Station ${formatStationNum(s.questionNumber)}</span> · <span class="mono">${escapeHtml(s.qrCode)}</span> ${statusBadge}
              </div>
              <div class="row-meta">
                ${assignedQ ? `Question: ${escapeHtml(assignedQ.question)}` : "No question assigned yet."}
              </div>
              <div class="station-desc-row">
                <input type="text" value="${escapeHtml(s.description)}" data-desc-input="${escapeHtml(s.id)}" placeholder="Physical location description (optional, admin-only)..." />
                <button type="button" class="btn btn-secondary btn-sm" data-save-desc="${escapeHtml(s.id)}">Save</button>
                <button type="button" class="btn btn-ghost btn-sm" data-clear-desc="${escapeHtml(s.id)}">Clear</button>
              </div>
              <div class="station-assign-row">
                <select data-assign-select="${escapeHtml(s.id)}">${questionOptions}</select>
                <button type="button" class="btn btn-secondary btn-sm" data-apply-assign="${escapeHtml(s.id)}">Apply</button>
                ${assignedQ ? `<button type="button" class="btn btn-ghost btn-sm" data-unassign-station="${escapeHtml(s.id)}">Unassign</button>` : ""}
              </div>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-preview-station-qr="${escapeHtml(s.qrCode)}">QR Code</button>
            </div>
          </div>
        `;
      })
      .join("");

    // 2. Questions Bank
    renderStationSelect(state);
    const stationByQuestionId = new Map();
    state.stations.forEach((s) => {
      if (s.questionId) stationByQuestionId.set(s.questionId, s);
    });

    els.questionCountLabel.textContent = `${state.questions.length} question${state.questions.length === 1 ? "" : "s"}`;
    els.questionsList.innerHTML = state.questions.length
      ? state.questions
          .map((q) => {
            const st = stationByQuestionId.get(q.id);
            const stationBadge = st
              ? `<span class="mono">Station #${st.questionNumber} (${escapeHtml(st.qrCode)})</span>`
              : `<span class="mono-muted">Unassigned</span>`;
            return `
              <div class="data-row">
                <div class="row-main">
                  <div class="row-title">${stationBadge} — ${escapeHtml(q.question)}</div>
                  <div class="row-meta">Hint: ${escapeHtml(q.hint)} · Answer: <span class="mono">${escapeHtml(q.answer)}</span> · <span class="mono">${Number(q.points)} PTS</span></div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-question="${escapeHtml(q.id)}">Edit</button>
                  <button type="button" class="btn btn-danger btn-sm" data-delete-question="${escapeHtml(q.id)}">Delete</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="section-sub" style="margin:0;">No questions yet. Add one above.</div>`;

    // 3. Teams & Players
    const regUrl = new URL("register.html", window.location.href).toString();
    els.registrationUrlDisplay.textContent = regUrl;
    els.teamCountLabel.textContent = `${state.teams.length} team${state.teams.length === 1 ? "" : "s"}`;
    els.teamsAdminList.innerHTML = state.teams.length
      ? state.teams
          .map((t) => {
            const pts = getTeamScore(t.id, state);
            const teamPlayers = getTeamPlayers(t.id, state);
            const teamSolves = getTeamSolves(t.id, state);
            const chips = teamPlayers.length
              ? teamPlayers
                  .map(
                    (p) =>
                      `<span class="player-chip">${escapeHtml(p.name)} <button type="button" title="Remove player" data-remove-player="${escapeHtml(p.id)}">×</button></span>`
                  )
                  .join("")
              : `<span class="mono-muted">No players registered yet</span>`;

            return `
              <div class="data-row" style="align-items:flex-start;">
                <div class="row-main" style="flex:1;">
                  <div class="row-title">${escapeHtml(t.name)} <span class="badge badge-cobalt">${pts} PTS</span></div>
                  <div class="row-meta">Solved: <span class="mono">${teamSolves.length}/${assignedCount}</span></div>
                  <div class="player-chip-list">${chips}</div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-rename-team="${escapeHtml(t.id)}">Rename</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-reset-team="${escapeHtml(t.id)}">Reset Score</button>
                  <button type="button" class="btn btn-danger btn-sm" data-delete-team="${escapeHtml(t.id)}">Remove</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="section-sub" style="margin:0;">No teams created yet.</div>`;

    // 4. Lifecycle, KPIs & Audit Review
    if (game) {
      els.gameStatusBadge.textContent = game.status;
      els.lateRegToggle.checked = Boolean(game.allowLateRegistration);
      els.btnOpenReg.disabled = game.status !== "SETUP";
      els.btnStartGame.disabled = game.status !== "REGISTRATION";
      els.btnFinishGame.disabled = game.status !== "LIVE";
    }

    const totalPoints = state.solves.reduce((sum, s) => sum + Number(s.awardedPoints || 0), 0);
    els.kpiTeams.textContent = String(state.teams.length);
    els.kpiPlayers.textContent = String(state.players.length);
    els.kpiSolves.textContent = String(state.solves.length);
    els.kpiPoints.textContent = String(totalPoints);

    const recentEvents = [...state.activityEvents].reverse().slice(0, 10);
    const recentAttempts = [...state.answerAttempts].reverse().slice(0, 10);
    const historyItems = [...(state.gameHistory || [])].reverse();

    const auditHtml = [];
    if (recentEvents.length) {
      auditHtml.push(`<div class="eyebrow">Recent Successful Solves (${state.solves.length} total)</div>`);
      recentEvents.forEach((ev) => {
        auditHtml.push(
          `<div class="data-row"><div class="row-main"><div class="row-title">${escapeHtml(formatActivityMessage(ev, state))}</div><div class="row-meta">${escapeHtml(new Date(ev.createdAt).toLocaleString())}</div></div></div>`
        );
      });
    }
    if (recentAttempts.length) {
      const teamById = new Map(state.teams.map((t) => [t.id, t]));
      const playerById = new Map(state.players.map((p) => [p.id, p]));
      const stationById = new Map(state.stations.map((s) => [s.id, s]));
      auditHtml.push(`<div class="eyebrow" style="margin-top:8px;">Recent Answer Attempts (${state.answerAttempts.length} total)</div>`);
      recentAttempts.forEach((a) => {
        const tName = teamById.get(a.teamId)?.name || "?";
        const pName = playerById.get(a.playerId)?.name || "?";
        const sNum = stationById.get(a.stationId)?.questionNumber || "?";
        auditHtml.push(
          `<div class="data-row"><div class="row-main"><div class="row-title">${escapeHtml(pName)} (${escapeHtml(tName)}) · Q#${sNum}: "${escapeHtml(a.submittedAnswer)}"</div><div class="row-meta">${a.isCorrect ? "Correct" : "Incorrect"} · ${escapeHtml(new Date(a.submittedAt).toLocaleString())}</div></div></div>`
        );
      });
    }
    if (historyItems.length) {
      auditHtml.push(`<div class="eyebrow" style="margin-top:8px;">Archived Game History (${historyItems.length})</div>`);
      historyItems.forEach((h) => {
        const top = h.rankings?.[0];
        auditHtml.push(
          `<div class="data-row"><div class="row-main"><div class="row-title">${escapeHtml(h.game.name)} (${escapeHtml(h.game.status)})</div><div class="row-meta">Archived ${escapeHtml(new Date(h.archivedAt).toLocaleString())} · Solves: ${h.totalSolves} · Winner: ${top ? `${escapeHtml(top.teamName)} (${top.points} PTS)` : "N/A"}</div></div></div>`
        );
      });
    }
    els.auditReviewList.innerHTML = auditHtml.length
      ? auditHtml.join("")
      : `<div class="section-sub" style="margin:0;">No solves, attempts, or archived games recorded yet.</div>`;
  }

  // Tab navigation
  els.tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetTab = btn.dataset.tab;
      els.tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
      els.tabPanels.forEach((panel) => panel.classList.toggle("active", panel.id === `panel-${targetTab}`));
    });
  });

  els.closeStationQrBtn.addEventListener("click", () => {
    els.stationQrPreviewCard.hidden = true;
  });

  // Bulk QR Generation, Verification & Export (PNG Grid, ZIP, Print A4 PDF)
  if (els.openBulkQrPanelBtn && els.bulkQrPanel) {
    els.openBulkQrPanelBtn.addEventListener("click", () => {
      els.bulkQrPanel.hidden = false;
    });
  }
  if (els.closeBulkQrPanelBtn && els.bulkQrPanel) {
    els.closeBulkQrPanelBtn.addEventListener("click", () => {
      els.bulkQrPanel.hidden = true;
    });
  }

  async function generateAndVerifyAll50() {
    if (typeof QRCode === "undefined") {
      showBanner("QR generation library not available.", true);
      return;
    }

    const state = loadState();
    const stations = [...state.stations].sort((a, b) => a.questionNumber - b.questionNumber);
    const seenTokens = new Set();
    const results = [];
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    els.bulkQrVerifyStatus.textContent = "Generating and verifying all 50 QR codes…";
    els.downloadZipQrBtn.disabled = true;
    els.downloadAllQrBtn.disabled = true;

    for (const s of stations) {
      if (seenTokens.has(s.qrCode)) {
        throw new Error(`Duplicate token detected in registry: ${s.qrCode}`);
      }
      seenTokens.add(s.qrCode);

      await new Promise((resolve, reject) => {
        QRCode.toCanvas(
          canvas,
          s.qrCode,
          { width: 240, margin: 2, color: { dark: "#000000", light: "#ffffff" } },
          (err) => (err ? reject(err) : resolve())
        );
      });

      // Verify by decoding generated image with jsQR when available
      if (typeof window.jsQR === "function") {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = window.jsQR(imgData.data, imgData.width, imgData.height);
        if (!decoded || decoded.data !== s.qrCode) {
          throw new Error(
            `QR verification failed for Station ${formatStationNum(s.questionNumber)}: decoded "${decoded ? decoded.data : "null"}" !== "${s.qrCode}".`
          );
        }
      }

      const rawDataUrl = canvas.toDataURL("image/png");
      const topLabel = `STATION ${formatStationNum(s.questionNumber)}`;
      const labeledDataUrl = buildLabeledQrDataUrl(canvas, topLabel, s.qrCode);
      const filename = `station-${formatStationNum(s.questionNumber)}-${s.qrCode}.png`;
      results.push({
        station: s,
        rawDataUrl,
        dataUrl: labeledDataUrl,
        filename,
        pngBytes: dataUrlToUint8Array(labeledDataUrl)
      });
    }

    verifiedQrBatch = results;
    els.bulkQrGrid.innerHTML = results
      .map(
        (item) => `
        <div class="bulk-qr-card">
          <img src="${item.dataUrl}" alt="Station ${formatStationNum(item.station.questionNumber)} QR (${escapeHtml(item.station.qrCode)})" />
          <a href="${item.dataUrl}" download="${escapeHtml(item.filename)}" class="btn btn-secondary btn-sm no-print" style="width:100%;">Download PNG</a>
        </div>
      `
      )
      .join("");

    els.bulkQrVerifyStatus.textContent = `Verified ${results.length}/50 QR codes (all decoded tokens match registry).`;
    els.downloadZipQrBtn.disabled = false;
    els.downloadAllQrBtn.disabled = false;
  }

  if (els.verifyBulkQrBtn) {
    els.verifyBulkQrBtn.addEventListener("click", async () => {
      try {
        await generateAndVerifyAll50();
        showBanner("All 50 QR codes generated and verified.");
      } catch (err) {
        verifiedQrBatch = [];
        els.bulkQrVerifyStatus.textContent = err.message || "Verification failed.";
        showBanner(err.message || "QR verification failed.", true);
      }
    });
  }

  if (els.downloadZipQrBtn) {
    els.downloadZipQrBtn.addEventListener("click", () => {
      if (!verifiedQrBatch.length || !window.HuntZip) {
        showBanner("Generate and verify all 50 QRs first.", true);
        return;
      }
      const zipBytes = window.HuntZip.buildZip(
        verifiedQrBatch.map((item) => ({ name: item.filename, data: item.pngBytes }))
      );
      const blob = new Blob([zipBytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "scavenger-hunt-50-station-qrs.zip";
      link.click();
      URL.revokeObjectURL(url);
      showBanner("Downloaded ZIP containing all 50 verified station QR PNGs.");
    });
  }

  // Print / Save A4 PDF
  els.downloadAllQrBtn.addEventListener("click", async () => {
    try {
      if (!verifiedQrBatch.length) {
        await generateAndVerifyAll50();
      }
      const cards = verifiedQrBatch.map(
        (item) => `
        <div class="qr-card">
          <img src="${item.dataUrl}" alt="Station ${formatStationNum(item.station.questionNumber)} QR (${escapeHtml(item.station.qrCode)})" />
        </div>
      `
      );

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>QR Scavenger Hunt — 50 Permanent Station QR Codes (A4)</title>
  <style>
    :root { color-scheme: light; }
    @page { size: A4 portrait; margin: 10mm; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; padding: 12px; background: #ffffff; color: #000000; }
    h1 { font-size: 16px; margin: 0 0 10px; color: #000000; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8mm; }
    .qr-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px; text-align: center; background: #ffffff; break-inside: avoid; page-break-inside: avoid; }
    img { width: 100%; max-width: 48mm; height: auto; background: #ffffff; display: block; margin: 0 auto; }
    @media print { .no-print { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px;">
    <button onclick="window.print()">Print / Save as A4 PDF</button>
  </div>
  <h1>QR Scavenger Hunt — 50 Permanent Station QR Codes</h1>
  <div class="grid">${cards.join("")}</div>
</body>
</html>`;

      const win = window.open("", "_blank");
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
      } else {
        const blob = new Blob([html], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "scavenger-hunt-50-stations-a4-printable.html";
        link.click();
        URL.revokeObjectURL(url);
      }
      showBanner("Opened A4 print-ready QR collection (use Print → Save as PDF).");
    } catch (err) {
      showBanner(err.message || "Could not generate printable QR sheet.", true);
    }
  });

  // Stations Registry actions
  els.stationsRegistryList.addEventListener("click", (event) => {
    const saveDescId = event.target.dataset.saveDesc;
    const clearDescId = event.target.dataset.clearDesc;
    const applyAssignId = event.target.dataset.applyAssign;
    const unassignId = event.target.dataset.unassignStation;
    const previewQr = event.target.dataset.previewStationQr;

    if (saveDescId) {
      const input = els.stationsRegistryList.querySelector(`[data-desc-input="${saveDescId}"]`);
      if (input) {
        try {
          updateStationDescription(saveDescId, input.value);
          showBanner("Saved physical location description.");
        } catch (err) {
          showBanner(err.message || "Could not save description.", true);
        }
      }
      return;
    }

    if (clearDescId) {
      try {
        updateStationDescription(clearDescId, "");
        showBanner("Cleared physical location description.");
      } catch (err) {
        showBanner(err.message || "Could not clear description.", true);
      }
      return;
    }

    if (applyAssignId) {
      const select = els.stationsRegistryList.querySelector(`[data-assign-select="${applyAssignId}"]`);
      if (!select) return;
      const questionId = select.value || null;
      try {
        assignQuestionToStation(applyAssignId, questionId);
        showBanner(questionId ? "Question assigned to station." : "Station unassigned.");
      } catch (err) {
        if (err.code === "STATION_OCCUPIED") {
          if (window.confirm(`${err.message} Replace the existing assignment?`)) {
            assignQuestionToStation(applyAssignId, questionId, { forceReplace: true });
            showBanner("Replaced station question assignment.");
          }
        } else {
          showBanner(err.message || "Could not update assignment.", true);
        }
      }
      return;
    }

    if (unassignId) {
      if (window.confirm("Remove the assigned question from this station?")) {
        assignQuestionToStation(unassignId, null);
        showBanner("Removed station assignment.");
      }
      return;
    }

    if (previewQr) {
      const state = loadState();
      const st = state.stations.find((s) => s.qrCode === previewQr);
      const numStr = st ? formatStationNum(st.questionNumber) : previewQr;
      renderQrModal(
        st ? `Station ${numStr} (${st.qrCode})` : previewQr,
        previewQr,
        `station-${numStr}-${previewQr}.png`,
        st ? `STATION ${numStr}` : ""
      );
    }
  });

  // Question Builder submit (with duplicate warning & explicit override)
  els.questionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const hint = els.questionClueInput.value.trim();
    const question = els.questionQuestionInput.value.trim();
    const answer = els.questionAnswerInput.value.trim();
    const points = Math.max(0, Number(els.questionPtsInput.value) || 0);
    const stationId = els.questionStationSelect.value || "";

    const saveWithOverride = (allowDuplicateOverride) => {
      let savedQuestion;
      if (editingQuestionId) {
        savedQuestion = updateQuestion(editingQuestionId, {
          question,
          hint,
          answer,
          points,
          allowDuplicateOverride
        });
        const state = loadState();
        const prevStation = state.stations.find((s) => s.questionId === editingQuestionId);
        if (prevStation && prevStation.id !== stationId) {
          assignQuestionToStation(prevStation.id, null);
        }
        if (stationId) {
          assignQuestionToStation(stationId, savedQuestion.id, { forceReplace: true });
        }
      } else {
        savedQuestion = createQuestion({
          question,
          hint,
          answer,
          points,
          allowDuplicateOverride
        });
        if (stationId) {
          assignQuestionToStation(stationId, savedQuestion.id, { forceReplace: true });
        }
      }
      showBanner("Saved question.");
      resetQuestionForm();
    };

    try {
      const state = loadState();
      const dup = findDuplicateQuestion(state, question, editingQuestionId);
      if (dup) {
        const proceed = window.confirm(
          `Likely duplicate question detected:\n"${dup.question}"\n\nSave anyway?`
        );
        if (!proceed) return;
        saveWithOverride(true);
      } else {
        saveWithOverride(false);
      }
    } catch (err) {
      showBanner(err.message || "Could not save question.", true);
    }
  });

  els.cancelEditQuestionBtn.addEventListener("click", resetQuestionForm);

  els.questionsList.addEventListener("click", (event) => {
    const editId = event.target.dataset.editQuestion;
    const deleteId = event.target.dataset.deleteQuestion;

    if (editId) {
      const state = loadState();
      const q = state.questions.find((item) => item.id === editId);
      if (!q) return;
      const assignedStation = state.stations.find((s) => s.questionId === q.id);
      editingQuestionId = q.id;
      renderStationSelect(state, assignedStation ? assignedStation.id : "");
      els.questionPtsInput.value = String(q.points);
      els.questionClueInput.value = q.hint;
      els.questionQuestionInput.value = q.question;
      els.questionAnswerInput.value = q.answer;
      els.saveQuestionBtn.textContent = "Update Question";
      els.cancelEditQuestionBtn.hidden = false;
      els.questionQuestionInput.focus();
    }

    if (deleteId) {
      if (window.confirm("Delete this question? Historical solve records will be preserved.")) {
        deleteQuestion(deleteId);
        if (editingQuestionId === deleteId) resetQuestionForm();
        showBanner("Deleted question.");
      }
    }
  });

  // Teams & Players
  els.showRegQrBtn.addEventListener("click", () => {
    const regUrl = new URL("register.html", window.location.href).toString();
    // Switch to stations tab briefly or show preview card? Render in preview card on stations tab or alert; let's switch to stations tab to show QR card
    els.tabBtns[0].click();
    renderQrModal("Player Registration QR", regUrl, "player-registration-qr.png");
  });

  els.addTeamForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = els.adminTeamName.value.trim().toUpperCase();
    const players = els.adminTeamPlayers.value
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!name) return;

    try {
      createTeam({ name, players });
      els.addTeamForm.reset();
      showBanner(`Created team ${name}.`);
    } catch (err) {
      showBanner(err.message || "Could not create team.", true);
    }
  });

  els.teamsAdminList.addEventListener("click", (event) => {
    const renameId = event.target.dataset.renameTeam;
    const resetId = event.target.dataset.resetTeam;
    const deleteId = event.target.dataset.deleteTeam;
    const removePlayerId = event.target.dataset.removePlayer;

    if (renameId) {
      const state = loadState();
      const team = state.teams.find((t) => t.id === renameId);
      const nextName = window.prompt("Enter new team name:", team ? team.name : "");
      if (nextName && nextName.trim()) {
        try {
          renameTeam(renameId, nextName.trim().toUpperCase());
          showBanner("Team renamed.");
        } catch (err) {
          showBanner(err.message || "Could not rename team.", true);
        }
      }
    }

    if (removePlayerId) {
      if (window.confirm("Remove this player registration?")) {
        removePlayer(removePlayerId);
        showBanner("Removed player.");
      }
    }

    if (resetId) {
      if (window.confirm("Reset this team's solves and points to 0?")) {
        resetTeamSolves(resetId);
        showBanner("Team progress reset to 0 points.");
      }
    }

    if (deleteId) {
      if (window.confirm("Remove this team and its players?")) {
        removeTeam(deleteId);
        showBanner("Team removed.");
      }
    }
  });

  // Lifecycle Controls
  els.lateRegToggle.addEventListener("change", () => {
    setLateRegistration(els.lateRegToggle.checked);
    showBanner(`Late registration ${els.lateRegToggle.checked ? "enabled" : "disabled"}.`);
  });

  els.btnOpenReg.addEventListener("click", () => {
    try {
      transitionGameStatus("REGISTRATION");
      showBanner("Registration is now OPEN.");
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  els.btnStartGame.addEventListener("click", () => {
    if (!window.confirm("Start the live game now? Players will be able to scan and submit answers.")) {
      return;
    }
    try {
      transitionGameStatus("LIVE");
      showBanner("Game is now LIVE!");
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  els.btnFinishGame.addEventListener("click", () => {
    if (!window.confirm("Finish the game now? Players will no longer be able to submit answers.")) {
      return;
    }
    try {
      transitionGameStatus("FINISHED");
      showBanner("Game is now FINISHED.");
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  // CSV Exports
  document.querySelectorAll("[data-csv]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.csv;
      const state = loadState();
      const exportsMap = buildCsvExports(state);
      const csv = exportsMap[kind];
      if (!csv) return;
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `scavenger-hunt-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showBanner(`Exported ${kind} CSV.`);
    });
  });

  // JSON Export / Import / Reset
  els.exportJsonBtn.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(loadState(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `scavenger-hunt-state-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showBanner("Exported hunt state JSON.");
  });

  els.importJsonInput.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (window.HuntMigration && window.HuntMigration.isLegacyState(parsed)) {
        const { state: migrated, report } = window.HuntMigration.migrateLegacyState(parsed);
        saveState(migrated);
        showBanner(
          `Migrated legacy state (${report.warnings.length} warnings, ${report.unmigratedRecords.length} unmigrated).`
        );
      } else {
        saveState(parsed);
        showBanner("Imported hunt state successfully.");
      }
    } catch (err) {
      showBanner(err.message || "Could not import JSON file.", true);
    }
    event.target.value = "";
  });

  els.resetGameBtn.addEventListener("click", () => {
    const msg =
      "Reset to clean state? This archives completed results and clears all teams, players, questions, solves, attempts, and station descriptions while preserving the 50 permanent QR codes.";
    if (!window.confirm(msg)) return;

    resetGame();
    resetQuestionForm();
    showBanner("Reverted to clean state: only the 50 permanent QR stations remain.");
  });

  initAdminAuthGate();
})();
