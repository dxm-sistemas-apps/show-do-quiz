/**
 * ÁREA DE ESTUDO DOS PARTICIPANTES (estudo.html) — v5
 * -------------------------------------------------------------------------
 * Segurança & comportamento:
 * - Nunca lê /rooms/{id}/questions nem localStorage do Banco Oficial.
 * - Lê apenas /rooms/_MASTER_BANK_/study/meta e /study/questions_pack.
 * - No Firestore, request.time < meta.deadline bloqueia a leitura no servidor
 *   mesmo se o usuário alterar o relógio do aparelho.
 * - Assim que o prazo vence (ou o apresentador bloqueia), limpa imediatamente
 *   as perguntas da memória e do DOM!
 */
(function () {
  const U = window.QuizUtils;
  const CFG = window.QUIZ_CONFIG;

  const paramSala = U.getQueryParam("sala");
  const paramSlot = U.getQueryParam("slot");
  const playerSlot = (paramSlot === "p1" || paramSlot === "p2") ? paramSlot : null;
  const roomCodeForReturn = U.sanitizeRoomCode(paramSala || localStorage.getItem("quiz_last_room") || CFG.DEFAULT_ROOM_CODE);
  const sync = window.createSyncEngine(roomCodeForReturn);

  const returnBtn = document.getElementById("st-btn-retry").nextElementSibling;
  if (returnBtn && returnBtn.tagName === "A") {
    if (playerSlot) {
      returnBtn.textContent = `🎮 IR PARA ${playerSlot.toUpperCase()}`;
      returnBtn.href = `participante.html?sala=${encodeURIComponent(roomCodeForReturn)}&slot=${encodeURIComponent(playerSlot)}`;
    } else {
      returnBtn.textContent = "🏠 IR PARA O INÍCIO";
      returnBtn.href = "index.html";
    }
  }

  let meta = null;
  let studyQuestions = [];
  let loadedPublishedAt = 0;
  let filterPhase = 0;
  let searchTerm = "";
  let mode = "review"; // "review" | "practice"
  let revealedIds = new Set();
  let shownHintIds = new Set();
  let practicePicks = new Map(); // qId -> chosenIdx
  let isCurrentlyOpen = false;
  let timerInterval = null;
  let serverCheckInterval = null;
  let serverDenied = false;

  document.getElementById("st-top-mode").textContent = sync.mode === "firebase" ? "ONLINE" : "LOCAL";
  const banner = document.getElementById("mode-banner");
  if (sync.mode === "firebase") {
    banner.className = "mode-banner firebase";
    banner.textContent = "🟢 ONLINE — PRAZO VALIDADO NO SERVIDOR DO GOOGLE";
  } else {
    banner.className = "mode-banner local";
    banner.textContent = "🟡 MODO TESTE LOCAL — PRAZO CONTROLADO NESTE NAVEGADOR";
  }

  function showView(name) {
    document.getElementById("st-loading-view").classList.toggle("hidden", name !== "loading");
    document.getElementById("st-locked-view").classList.toggle("hidden", name !== "locked");
    document.getElementById("st-open-view").classList.toggle("hidden", name !== "open");
  }

  function wipeQuestionsFromMemoryAndDOM() {
    studyQuestions = [];
    revealedIds.clear();
    shownHintIds.clear();
    practicePicks.clear();
    loadedPublishedAt = 0;
    isCurrentlyOpen = false;
    const listEl = document.getElementById("st-list-container");
    if (listEl) listEl.innerHTML = "";
    const countsEl = document.getElementById("st-phase-counts");
    if (countsEl) countsEl.innerHTML = "";
  }

  function renderLockedScreen(reason) {
    wipeQuestionsFromMemoryAndDOM();
    showView("locked");

    const iconEl = document.getElementById("st-lock-icon");
    const titleEl = document.getElementById("st-lock-title");
    const descEl = document.getElementById("st-lock-desc");
    const metaEl = document.getElementById("st-lock-meta");
    const msgEl = document.getElementById("st-lock-host-msg");

    if (reason === "expired" || reason === "denied") {
      iconEl.textContent = "🔒";
      titleEl.textContent = "PRAZO DE ESTUDO ENCERRADO";
      descEl.innerHTML = "O período para estudar as perguntas terminou.<br/>As perguntas não estão mais disponíveis para consulta e <strong>voltarão a aparecer somente no dia do jogo</strong>, ao vivo na tela dos participantes.";
    } else if (reason === "disabled") {
      iconEl.textContent = "⏸️";
      titleEl.textContent = "ESTUDO BLOQUEADO PELO APRESENTADOR";
      descEl.innerHTML = "O acesso às perguntas para estudo está pausado no momento.<br/>Aguarde a liberação do apresentador ou o início do jogo.";
    } else if (reason === "error") {
      iconEl.textContent = "⚠️";
      titleEl.textContent = "NÃO FOI POSSÍVEL CARREGAR";
      descEl.innerHTML = "Verifique sua conexão com a internet e tente novamente em instantes.";
    } else {
      iconEl.textContent = "📭";
      titleEl.textContent = "ESTUDO AINDA NÃO LIBERADO";
      descEl.innerHTML = "O apresentador ainda não publicou as perguntas para estudo.<br/>Volte quando o link for liberado!";
    }

    const lines = [];
    if (meta && meta.deadlineMs > 0 && (reason === "expired" || reason === "denied" || reason === "disabled")) {
      const label = (reason === "expired" || reason === "denied") ? "Prazo encerrado em" : "Prazo configurado";
      lines.push(`<div>⏰ <strong>${label}:</strong> ${U.escapeHtml(U.formatDateTimeBR(meta.deadlineMs))}</div>`);
    }
    if (meta && meta.gameDateMs > 0) {
      lines.push(`<div class="mt-1">🎮 <strong>Dia do jogo:</strong> ${U.escapeHtml(U.formatDateTimeBR(meta.gameDateMs))}</div>`);
    }
    if (lines.length > 0) {
      metaEl.innerHTML = lines.join("");
      metaEl.classList.remove("hidden");
    } else {
      metaEl.classList.add("hidden");
    }

    if (meta && meta.message) {
      msgEl.innerHTML = `<strong class="text-gold">📣 AVISO DO APRESENTADOR:</strong> ${U.escapeHtml(meta.message)}`;
      msgEl.classList.remove("hidden");
    } else {
      msgEl.classList.add("hidden");
    }
  }

  async function evaluateAccessAndLoad(forceReload = false) {
    if (!meta || !meta.exists || !meta.hasPack) {
      serverDenied = false;
      renderLockedScreen("not_published");
      return;
    }
    if (!meta.enabled) {
      serverDenied = false;
      renderLockedScreen("disabled");
      return;
    }
    if (!meta.deadlineMs || Date.now() >= meta.deadlineMs) {
      serverDenied = false;
      renderLockedScreen("expired");
      return;
    }

    // Se já carregamos esta versão e não pedimos verificação no servidor, só garante exibição
    if (!forceReload && isCurrentlyOpen && loadedPublishedAt === meta.publishedAt && studyQuestions.length > 0 && !serverDenied) {
      renderHeaderAndControls();
      renderQuestions();
      showView("open");
      return;
    }

    if (!isCurrentlyOpen) showView("loading");

    const res = await sync.getStudyPack();
    if (!res.ok) {
      if (res.reason === "denied") {
        serverDenied = true;
        renderLockedScreen("denied");
      } else if (res.reason === "missing") {
        renderLockedScreen("not_published");
      } else {
        if (!isCurrentlyOpen) renderLockedScreen("error");
      }
      return;
    }

    // Checa de novo se o prazo não venceu durante a requisição
    if (Date.now() >= meta.deadlineMs || !meta.enabled) {
      renderLockedScreen(!meta.enabled ? "disabled" : "expired");
      return;
    }

    serverDenied = false;
    studyQuestions = Array.isArray(res.data && res.data.questions) ? res.data.questions : [];
    loadedPublishedAt = meta.publishedAt || 0;
    isCurrentlyOpen = true;

    if (!meta.showAnswers) {
      mode = "review";
      revealedIds.clear();
      practicePicks.clear();
    }

    showView("open");
    renderHeaderAndControls();
    renderQuestions();
    updateCountdown();
  }

  function renderHeaderAndControls() {
    if (!meta) return;
    document.getElementById("st-deadline-text").textContent = `ATÉ ${U.formatDateTimeBR(meta.deadlineMs)}`;
    document.getElementById("st-total-badge").textContent = `${studyQuestions.length} PERGUNTA${studyQuestions.length === 1 ? "" : "S"}`;

    const gamePill = document.getElementById("st-game-date-pill");
    if (meta.gameDateMs > 0) {
      gamePill.textContent = `🎮 JOGO: ${U.formatDateTimeBR(meta.gameDateMs)}`;
      gamePill.classList.remove("hidden");
    } else {
      gamePill.classList.add("hidden");
    }

    const msgBanner = document.getElementById("st-host-msg-banner");
    let helpsBox = document.getElementById("st-helps-remaining-box");
    if (!helpsBox) {
      helpsBox = document.createElement("div");
      helpsBox.id = "st-helps-remaining-box";
      helpsBox.className = "helps-status-grid mb-2";
      const stCard = document.getElementById("st-countdown-card");
      if (stCard && stCard.parentNode) stCard.parentNode.insertBefore(helpsBox, stCard.nextSibling);
    }
    if (playerSlot) {
      sync.subscribePlayer(playerSlot, (p) => {
        if (!p) return;
        const skipsLeft = Math.max(0, Number(p.skipsLeft) || 0);
        const cardsLeft = typeof p.cardsLeft === "number" ? p.cardsLeft : (p.cardsUsed ? 0 : 2);
        const virtLeft = p.virtualUsed ? 0 : 1;
        helpsBox.innerHTML = `
          <div class="help-status-card ${skipsLeft <= 0 ? "used" : ""}" style="${skipsLeft <= 0 ? "opacity:0.35;filter:grayscale(1);" : ""}">
            <span class="hsc-icon">⏭️</span>
            <span class="hsc-name">PULOS</span>
            <span class="hsc-state">${skipsLeft} REST.</span>
          </div>
          <div class="help-status-card ${cardsLeft <= 0 ? "used" : ""}" style="${cardsLeft <= 0 ? "opacity:0.35;filter:grayscale(1);" : ""}">
            <span class="hsc-icon">🃏</span>
            <span class="hsc-name">CARTAS</span>
            <span class="hsc-state">${cardsLeft} REST.</span>
          </div>
          <div class="help-status-card ${virtLeft <= 0 ? "used" : ""}" style="${virtLeft <= 0 ? "opacity:0.35;filter:grayscale(1);" : ""}">
            <span class="hsc-icon">🔎</span>
            <span class="hsc-name">VIRTUAL</span>
            <span class="hsc-state">${virtLeft} REST.</span>
          </div>
        `;
      });
    } else {
      helpsBox.classList.add("hidden");
    }
    if (meta.message) {
      msgBanner.innerHTML = `<strong class="text-gold">📣 AVISO:</strong> ${U.escapeHtml(meta.message)}`;
      msgBanner.classList.remove("hidden");
    } else {
      msgBanner.classList.add("hidden");
    }

    // Contagem por fase
    const counts = [1, 2, 3, 4].map((ph) => studyQuestions.filter((q) => Number(q.phase) === ph).length);
    document.getElementById("st-phase-counts").innerHTML = counts.map((cnt, i) => `
      <div class="phase-count-pill ${cnt === 0 ? "empty" : ""}">
        <span>FASE ${i + 1}</span>
        <strong>${cnt}</strong>
      </div>
    `).join("");

    const modeCtrl = document.getElementById("st-mode-controls");
    const noAnsNote = document.getElementById("st-no-answers-note");
    if (meta.showAnswers) {
      modeCtrl.classList.remove("hidden");
      noAnsNote.classList.add("hidden");
      document.getElementById("st-mode-review").className = `btn ${mode === "review" ? "btn-gold" : "btn-secondary"} btn-sm flex-1`;
      document.getElementById("st-mode-practice").className = `btn ${mode === "practice" ? "btn-gold" : "btn-secondary"} btn-sm flex-1`;
      document.getElementById("st-review-actions").classList.toggle("hidden", mode !== "review");
      document.getElementById("st-practice-bar").classList.toggle("hidden", mode !== "practice");
      updatePracticeScore();
    } else {
      modeCtrl.classList.add("hidden");
      noAnsNote.classList.remove("hidden");
    }
  }

  function updatePracticeScore() {
    let ok = 0, err = 0;
    practicePicks.forEach((chosenIdx, qid) => {
      const q = studyQuestions.find((item) => item.id === qid);
      if (!q || typeof q.correctIndex !== "number") return;
      if (chosenIdx === q.correctIndex) ok++;
      else err++;
    });
    document.getElementById("st-prac-ok").textContent = ok;
    document.getElementById("st-prac-err").textContent = err;
    document.getElementById("st-prac-tot").textContent = ok + err;
  }

  function getFiltered() {
    let list = studyQuestions.slice();
    if (filterPhase > 0) list = list.filter((q) => Number(q.phase) === filterPhase);
    if (searchTerm) {
      list = list.filter((q) =>
        (q.text || "").toLowerCase().includes(searchTerm) ||
        (q.category || "").toLowerCase().includes(searchTerm) ||
        (q.options || []).some((o) => String(o).toLowerCase().includes(searchTerm))
      );
    }
    return list;
  }

  function renderQuestions() {
    const container = document.getElementById("st-list-container");
    const filtered = getFiltered();
    if (filtered.length === 0) {
      container.innerHTML = `<div class="card text-center text-dim" style="padding:20px;">Nenhuma pergunta encontrada neste filtro.</div>`;
      return;
    }

    const allowAns = Boolean(meta && meta.showAnswers);
    const allowHints = Boolean(meta && meta.showHints);

    container.innerHTML = filtered.map((q, idxDisplay) => {
      const pm = U.phaseMeta(q.phase);
      const isRev = allowAns && mode === "review" && revealedIds.has(q.id);
      const picked = practicePicks.get(q.id);
      const hasPicked = typeof picked === "number";
      const safeId = U.escapeHtml(q.id);

      const optsHtml = (q.options || []).map((opt, idx) => {
        if (allowAns && mode === "practice") {
          let cls = "study-opt clickable";
          if (hasPicked) {
            if (idx === Number(q.correctIndex)) cls += " is-correct";
            else if (idx === picked && idx !== Number(q.correctIndex)) cls += " is-wrong";
          }
          return `<button type="button" class="${cls}" data-qid="${safeId}" data-idx="${idx}" ${hasPicked ? "disabled" : ""}><strong>${CFG.LETTERS[idx]})</strong> <span>${U.escapeHtml(opt)}</span></button>`;
        }
        const cls = isRev && idx === Number(q.correctIndex) ? "study-opt is-correct" : "study-opt";
        return `<div class="${cls}"><strong>${CFG.LETTERS[idx]})</strong> <span>${U.escapeHtml(opt)}</span>${isRev && idx === Number(q.correctIndex) ? ` <span class="badge badge-success" style="margin-left:auto;font-size:0.55rem;">✓ CERTA</span>` : ""}</div>`;
      }).join("");

      const actionsHtml = [];
      if (allowAns && mode === "review") {
        actionsHtml.push(`<button type="button" class="btn btn-outline-gold btn-sm" style="min-height:32px;padding:4px 10px;" data-toggle-rev="${safeId}">${isRev ? "🙈 OCULTAR GABARITO" : "👁️ VER GABARITO"}</button>`);
      }
      if (allowHints && q.hint) {
        const showH = shownHintIds.has(q.id);
        actionsHtml.push(`<button type="button" class="btn btn-secondary btn-sm" style="min-height:32px;padding:4px 10px;" data-toggle-hint="${safeId}">${showH ? "OCULTAR DICA" : "💡 VER DICA"}</button>`);
      }

      return `
        <div class="card study-q-card mb-2">
          <div class="flex items-center justify-between flex-wrap gap-1 mb-1">
            <div class="flex gap-1 items-center">
              <span class="badge badge-gold">${pm.name}</span>
              <span class="badge badge-muted">${U.escapeHtml(q.category || "GERAL")}</span>
            </div>
            <span class="text-dim fw-800" style="font-size:0.68rem;">#${idxDisplay + 1}</span>
          </div>
          <div class="fw-800" style="font-size:0.95rem;line-height:1.38;margin:4px 0 8px;">${U.escapeHtml(q.text)}</div>
          <div class="study-opts-grid">${optsHtml}</div>
          ${allowHints && q.hint && shownHintIds.has(q.id) ? `<div class="card-soft mt-2" style="font-size:0.76rem;padding:7px 10px;border-color:rgba(251,191,36,0.4);">💡 <strong>Dica:</strong> ${U.escapeHtml(q.hint)}</div>` : ""}
          ${actionsHtml.length > 0 ? `<div class="flex gap-1 flex-wrap mt-2">${actionsHtml.join("")}</div>` : ""}
        </div>
      `;
    }).join("");

    // Bind toggles
    container.querySelectorAll("[data-toggle-rev]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.toggleRev;
        if (revealedIds.has(qid)) revealedIds.delete(qid);
        else revealedIds.add(qid);
        renderQuestions();
      });
    });
    container.querySelectorAll("[data-toggle-hint]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.toggleHint;
        if (shownHintIds.has(qid)) shownHintIds.delete(qid);
        else shownHintIds.add(qid);
        renderQuestions();
      });
    });
    container.querySelectorAll(".study-opt.clickable").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.qid;
        const idx = Number(btn.dataset.idx);
        if (practicePicks.has(qid)) return;
        practicePicks.set(qid, idx);
        updatePracticeScore();
        renderQuestions();
      });
    });
  }

  function updateCountdown() {
    if (!meta || !meta.enabled || !meta.deadlineMs || !isCurrentlyOpen) return;
    const diff = meta.deadlineMs - Date.now();
    const valEl = document.getElementById("st-countdown-val");
    const cardEl = document.getElementById("st-countdown-card");
    if (diff <= 0) {
      // Bloqueia na hora e confirma com o servidor
      renderLockedScreen("expired");
      if (sync.mode === "firebase") sync.getStudyPack();
      return;
    }
    if (valEl) valEl.textContent = U.formatCountdownLong(diff);
    if (cardEl) {
      cardEl.classList.toggle("study-card-warn", diff <= 6 * 3600 * 1000 && diff > 10 * 60 * 1000);
      cardEl.classList.toggle("study-card-urgent", diff <= 10 * 60 * 1000);
    }
  }

  // ---------------- LISTENERS ----------------
  sync.subscribeStudyMeta((data) => {
    meta = data;
    evaluateAccessAndLoad(false);
  });

  // Verificação contínua no servidor (evita burlar alterando relógio do aparelho)
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(updateCountdown, 1000);

  if (serverCheckInterval) clearInterval(serverCheckInterval);
  serverCheckInterval = setInterval(() => {
    if (isCurrentlyOpen && sync.mode === "firebase") {
      sync.getStudyPack().then((res) => {
        if (!res.ok && res.reason === "denied") {
          serverDenied = true;
          renderLockedScreen("denied");
        }
      });
    }
  }, 30000);

  document.addEventListener("visibilitychange", async () => {
    if (!document.hidden) {
      meta = await sync.getStudyMeta();
      await evaluateAccessAndLoad(true);
    }
  });

  document.getElementById("st-btn-refresh").addEventListener("click", async () => {
    meta = await sync.getStudyMeta();
    await evaluateAccessAndLoad(true);
    U.showToast("Status atualizado!", "info", 1800);
  });
  document.getElementById("st-btn-retry").addEventListener("click", async () => {
    meta = await sync.getStudyMeta();
    await evaluateAccessAndLoad(true);
  });

  document.getElementById("st-mode-review").addEventListener("click", () => {
    mode = "review";
    renderHeaderAndControls();
    renderQuestions();
  });
  document.getElementById("st-mode-practice").addEventListener("click", () => {
    mode = "practice";
    renderHeaderAndControls();
    renderQuestions();
  });
  document.getElementById("st-btn-show-all").addEventListener("click", () => {
    studyQuestions.forEach((q) => revealedIds.add(q.id));
    renderQuestions();
  });
  document.getElementById("st-btn-hide-all").addEventListener("click", () => {
    revealedIds.clear();
    renderQuestions();
  });
  document.getElementById("st-btn-reset-prac").addEventListener("click", () => {
    practicePicks.clear();
    updatePracticeScore();
    renderQuestions();
  });

  document.querySelectorAll("#st-phase-tabs .phase-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      filterPhase = Number(btn.dataset.phase);
      document.querySelectorAll("#st-phase-tabs .phase-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderQuestions();
    });
  });

  document.getElementById("st-search-input").addEventListener("input", (e) => {
    searchTerm = e.target.value.trim().toLowerCase();
    renderQuestions();
  });
})();
