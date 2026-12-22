/**
 * LÓGICA DO APP DO APRESENTADOR (apresentador.html) — v2
 * Suporta:
 * - Sorteio automático por nível (mesma pergunta se igual / 1 por nível se diferente)
 * - Tempo de 60s como tempo para pensar (sem eliminar por timeout!)
 * - Prêmio total de R$ 1.000,00 dividido para os 2 (até R$ 500,00 cada)
 * - Monitoramento + alarme sonoro de segurança da Ajuda Virtual (1m30s)
 */
(function () {
  const U = window.QuizUtils;
  const CFG = window.QUIZ_CONFIG;
  const Sound = window.QuizSound;
  Sound.setTvOnlyMode(true);
  Sound.setSilentDevice(true);

  const roomCode = U.sanitizeRoomCode(U.getQueryParam("sala") || localStorage.getItem("quiz_last_room") || CFG.DEFAULT_ROOM_CODE);
  localStorage.setItem("quiz_last_room", roomCode);

  Sound.initMutedKey("quiz_sound_muted", false);
  const sync = window.createSyncEngine(roomCode);

  // Estado local do apresentador
  let room = null;
  let players = { p1: null, p2: null };
  let questions = [];
  let hostSecret = loadSecret(); // { roundId, p1: { questionId, correctIndex, hint } | null, p2: ... }
  let activeTab = "live";
  let qFilterPhase = 0;
  let qSearchTerm = "";
  let stackMirrors = false;
  let processingActions = new Set();
  let timerInterval = null;
  let initializedSeed = false;
  let questionsLoaded = false;
  let masterLoaded = false;
  let masterBank = null; // { meta: { exists, count, savedAt, version, signature }, questions: [] }
  let selectedQuestionIds = new Set();
  let studyMeta = null;
  let studyFormInitialized = false;
  let lastPlayerSig = { p1: "", p2: "" };
  let zoomSlot = null;
  let timeUpAlertedRoundId = null;
  let silencedVirtualKeys = new Set(); // "<slot>_<endTs>"
  let hostAlarmPlaying = false;

  function secretKey() { return `quizMilhao_v2_host_secret_${roomCode}`; }
  function loadSecret() {
    try { return JSON.parse(localStorage.getItem(secretKey()) || "null"); } catch { return null; }
  }
  function saveSecret(sec) {
    hostSecret = sec;
    if (sec) localStorage.setItem(secretKey(), JSON.stringify(sec));
    else localStorage.removeItem(secretKey());
  }

  function isPlayerActiveForGame(p) {
    if (!p) return false;
    return !["stopped", "wrong", "winner"].includes(p.status);
  }

  function isPlayerOnline(p) {
    if (!p || !p.lastSeen) return false;
    return (Date.now() - p.lastSeen) < 45000;
  }

  function getRoomPoolTotal() {
    return (room && Number(room.prizePoolTotal) > 0) ? Number(room.prizePoolTotal) : CFG.DEFAULT_PRIZE_POOL_TOTAL;
  }

  function getQuestionForSlot(slot) {
    if (!room || !room.questionsBySlot) return null;
    return room.questionsBySlot[slot] || null;
  }

  function getSecretForSlot(slot) {
    const pq = getQuestionForSlot(slot);
    if (!pq) return null;
    if (hostSecret && hostSecret.roundId === room.roundId && hostSecret[slot] && typeof hostSecret[slot].correctIndex === "number") {
      return hostSecret[slot];
    }
    const found = questions.find((q) => q.id === pq.id);
    if (found) {
      return { questionId: found.id, correctIndex: Number(found.correctIndex), hint: found.hint || "" };
    }
    return null;
  }

  function getRemainingSec() {
    if (!room || room.status !== "question_active" || room.timerStarted === false || !room.deadlineTs) return 0;
    const maxSec = Number(room.maxTimeSec) > 0 ? Number(room.maxTimeSec) : CFG.DEFAULT_MAX_TIME_SEC;
    return Math.max(0, Math.min(maxSec, (room.deadlineTs - Date.now()) / 1000));
  }

  // ---------------- TOPBAR & BANNER ----------------
  document.getElementById("top-room-code").textContent = roomCode;
  document.getElementById("top-mode").textContent = sync.mode === "firebase" ? "ONLINE" : "LOCAL";
  document.getElementById("cfg-room-label").textContent = roomCode;

  const modeBanner = document.getElementById("mode-banner");
  if (sync.mode === "firebase") {
    modeBanner.className = "mode-banner firebase";
    modeBanner.textContent = "🟢 ONLINE VIA FIREBASE — PRONTO PARA CONECTAR OS 3 CELULARES";
  } else {
    modeBanner.className = "mode-banner local";
    modeBanner.textContent = "🟡 MODO TESTE LOCAL — ABRA P1 E P2 EM OUTRAS ABAS DESTE NAVEGADOR";
  }

  const btnSound = document.getElementById("btn-sound");
  if (btnSound) {
    const refreshSoundBtn = () => { btnSound.textContent = Sound.isMuted() ? "🔇" : "🔊"; };
    refreshSoundBtn();
    btnSound.addEventListener("click", () => { Sound.toggleMute(); refreshSoundBtn(); });
  }

  // Desbloqueio de áudio no primeiro clique do apresentador
  document.addEventListener("pointerdown", () => { Sound.unlock(); }, { once: true });

  // Silenciar alarme de ajuda virtual no apresentador
  document.getElementById("btn-silence-host-alarm").addEventListener("click", () => {
    ["p1", "p2"].forEach((s) => {
      const p = players[s];
      if (p && p.virtualActive && p.virtualTimerEndTs > 0 && Date.now() >= p.virtualTimerEndTs) {
        silencedVirtualKeys.add(`${s}_${p.virtualTimerEndTs}`);
      }
    });
    Sound.stopVirtualAlarm();
    hostAlarmPlaying = false;
    document.getElementById("host-virtual-alarm").classList.add("hidden");
  });

  // Links de compartilhamento
  const baseUrl = window.location.href.split("?")[0].replace(/apresentador\.html$/i, "");
  const linkP1 = `${baseUrl}participante.html?sala=${encodeURIComponent(roomCode)}&slot=p1`;
  const linkP2 = `${baseUrl}participante.html?sala=${encodeURIComponent(roomCode)}&slot=p2`;
  document.getElementById("link-p1").textContent = linkP1;
  document.getElementById("link-p2").textContent = linkP2;
  document.getElementById("wa-p1").href = `https://wa.me/?text=${encodeURIComponent("Entre no Show do Quiz como PARTICIPANTE 1 (Sala " + roomCode + "): " + linkP1)}`;
  document.getElementById("wa-p2").href = `https://wa.me/?text=${encodeURIComponent("Entre no Show do Quiz como PARTICIPANTE 2 (Sala " + roomCode + "): " + linkP2)}`;
  document.getElementById("copy-p1").addEventListener("click", async () => { await U.copyText(linkP1); U.showToast("Link do P1 copiado!", "success"); });
  document.getElementById("copy-p2").addEventListener("click", async () => { await U.copyText(linkP2); U.showToast("Link do P2 copiado!", "success"); });
  const linkTV = `${baseUrl}tv.html?sala=${encodeURIComponent(roomCode)}`;
  document.getElementById("top-btn-tv").href = linkTV;
  document.getElementById("link-tv").textContent = linkTV;
  document.getElementById("open-tv").href = linkTV;
  document.getElementById("wa-tv").href = `https://wa.me/?text=${encodeURIComponent("Telão / TV do Show do Quiz (Sala " + roomCode + " — sem spoilers): " + linkTV)}`;
  document.getElementById("copy-tv").addEventListener("click", async () => { await U.copyText(linkTV); U.showToast("Link do Telão/TV copiado!", "success"); });
  const linkStudy = `${baseUrl}estudo.html`;
  document.getElementById("link-study").textContent = linkStudy;
  document.getElementById("open-study").href = linkStudy;
  document.getElementById("copy-study").addEventListener("click", async () => { await U.copyText(linkStudy); U.showToast("Link da Área de Estudo copiado!", "success"); });
  function updateStudyWhatsAppLink() {
    const parts = ["📚 Área de Estudo do Show do Quiz:"];
    if (studyMeta && studyMeta.deadlineMs > 0) parts.push(`Disponível até ${U.formatDateTimeBR(studyMeta.deadlineMs)}.`);
    if (studyMeta && studyMeta.gameDateMs > 0) parts.push(`Dia do jogo: ${U.formatDateTimeBR(studyMeta.gameDateMs)}.`);
    parts.push(linkStudy);
    document.getElementById("wa-study").href = `https://wa.me/?text=${encodeURIComponent(parts.join(" "))}`;
  }
  updateStudyWhatsAppLink();

  // ---------------- NAVEGAÇÃO INFERIOR ----------------
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("hidden", panel.id !== `tab-${activeTab}`);
      });
      if (activeTab === "mirrors") {
        document.getElementById("nav-mirror-dot").classList.add("hidden");
        renderMirrors();
      }
      if (activeTab === "questions") renderQuestions();
      if (activeTab === "study") { fillStudyFormIfNeeded(); renderStudyTab(); }
      if (activeTab === "settings") fillSettingsForm();
    });
  });

  // ---------------- INICIALIZAÇÃO & LISTENERS ----------------
  sync.subscribeRoom(async (data) => {
    if (!data) {
      await sync.setRoom(window.createDefaultRoom(roomCode));
      return;
    }
    room = data;
    U.applyTheme((room && room.uiTheme) || U.getSavedTheme());
    renderLive();
    renderMirrors();
    renderCfgLadder();
    if (activeTab === "settings" && document.activeElement.tagName !== "INPUT") fillSettingsForm();
    maybeSeedQuestions();
    ensureTimerLoop();
  });

  ["p1", "p2"].forEach((slot) => {
    sync.subscribePlayer(slot, async (data) => {
      if (!data) {
        const skips = (room && typeof room.initialSkips === "number") ? room.initialSkips : CFG.DEFAULT_SKIPS;
        await sync.setPlayer(slot, window.createDefaultPlayer(slot, null, skips));
        return;
      }
      players[slot] = data;

      const sig = `${data.status}|${data.selectedIndex}|${data.cardDrawn}|${data.virtualActive}|${data.virtualDismissed}`;
      if (lastPlayerSig[slot] && lastPlayerSig[slot] !== sig && activeTab !== "mirrors") {
        document.getElementById("nav-mirror-dot").classList.remove("hidden");
      }
      lastPlayerSig[slot] = sig;

      handlePendingAction(slot, data);
      renderLive();
      renderMirrors();
    });
  });

  sync.subscribeStudyMeta((data) => {
    studyMeta = data;
    if (!studyFormInitialized) fillStudyFormIfNeeded();
    renderStudyTab();
    updateStudyWhatsAppLink();
  });

  // Carrega o Banco Oficial do App (gravado pelo usuário) antes de decidir o seed inicial
  (async function initMasterBank() {
    try {
      masterBank = await sync.getMasterBank();
    } catch {
      masterBank = null;
    } finally {
      masterLoaded = true;
      renderMasterBankCard();
      maybeSeedQuestions();
    }
  })();

  sync.subscribeQuestions((list) => {
    questions = list || [];
    questionsLoaded = true;
    // Remove IDs selecionados que já não existem
    const liveIds = new Set(questions.map((q) => q.id));
    Array.from(selectedQuestionIds).forEach((id) => { if (!liveIds.has(id)) selectedQuestionIds.delete(id); });
    renderQuestions();
    renderMasterBankCard();
    renderStudyTab();
    renderDrawPlan();
    maybeSeedQuestions();
  });

  function computeBankSignature(list) { return U.computeBankSignature(list); }

  function pruneUsedIds(validList) {
    const validIds = new Set((validList || []).map((q) => q.id));
    const currUsed = Array.isArray(room && room.usedQuestionIds) ? room.usedQuestionIds : [];
    return currUsed.filter((id) => validIds.has(id));
  }

  async function maybeSeedQuestions() {
    // Aguarda sala, perguntas da sala e Banco Oficial carregarem para nunca sobrescrever nem misturar!
    if (!room || !questionsLoaded || !masterLoaded || initializedSeed) return;
    if (room.initializedQuestions) return;

    if (questions.length > 0) {
      initializedSeed = true;
      await sync.updateRoom({ initializedQuestions: true });
      return;
    }

    initializedSeed = true;
    if (masterBank && masterBank.meta && masterBank.meta.exists) {
      const mList = Array.isArray(masterBank.questions) ? masterBank.questions : [];
      if (mList.length > 0) {
        await sync.replaceRoomQuestions(mList);
      }
      await sync.updateRoom({
        initializedQuestions: true,
        loadedFromMasterVersion: masterBank.meta.version || 0,
        usedQuestionIds: []
      });
      U.showToast(`Banco Oficial do App carregado (${mList.length} perguntas)!`, "success", 3500);
    } else if (Array.isArray(window.SAMPLE_QUESTIONS) && window.SAMPLE_QUESTIONS.length > 0) {
      await sync.bulkSaveQuestions(window.SAMPLE_QUESTIONS);
      await sync.updateRoom({ initializedQuestions: true, usedQuestionIds: [] });
      U.showToast(`${window.SAMPLE_QUESTIONS.length} perguntas padrão carregadas!`, "success");
    }
  }

  // ---------------- PROCESSAMENTO SEGURO DAS CARTAS ----------------
  async function handlePendingAction(slot, p) {
    const act = p && p.pendingAction;
    if (!act || !act.id || act.id === p.lastHandledActionId) return;
    if (processingActions.has(act.id)) return;
    if (!room || room.status !== "question_active") return;

    const myQ = getQuestionForSlot(slot);
    if (!myQ) return;

    // Pergunta de 1 milhão bloqueia todas as ajudas!
    if (p.levelIndex >= 15) {
      await sync.updatePlayer(slot, { pendingAction: null, lastHandledActionId: act.id });
      return;
    }

    const secret = getSecretForSlot(slot);
    if (!secret) return;

    processingActions.add(act.id);
    try {
      const correctIdx = Number(secret.correctIndex);
      const cardsLeft = typeof p.cardsLeft === "number" ? p.cardsLeft : (p.cardsUsed ? 0 : 2);
      if (act.type === "cards" && cardsLeft > 0 && !p.helpUsedThisRound) {
        const card = CFG.CARDS_DECK[Math.floor(Math.random() * CFG.CARDS_DECK.length)];
        const count = card === "X" ? 0 : Number(card);
        const alreadyElim = Array.isArray(p.eliminatedOptions) ? p.eliminatedOptions : [];
        const wrongChoices = [0, 1, 2, 3].filter((i) => i !== correctIdx && !alreadyElim.includes(i));
        const toRemove = U.shuffle(wrongChoices).slice(0, count);
        const eliminatedOptions = Array.from(new Set([...alreadyElim, ...toRemove]));
        let selectedIndex = p.selectedIndex;
        if (selectedIndex !== null && eliminatedOptions.includes(selectedIndex)) {
          selectedIndex = null;
        }
        const nextCardsLeft = Math.max(0, cardsLeft - 1);
        const nextCardsUsedCount = (Number(p.cardsUsedCount) || 0) + 1;
        await sync.updatePlayer(slot, {
          cardsLeft: nextCardsLeft,
          cardsUsedCount: nextCardsUsedCount,
          cardsUsed: nextCardsLeft === 0,
          helpUsedThisRound: true,
          cardUsedRound: room.roundNumber || 1,
          cardUsedValue: card,
          cardDrawn: card,
          cardSlot: typeof act.cardSlot === "number" ? act.cardSlot : 0,
          eliminatedOptions,
          selectedIndex,
          pendingAction: null,
          lastHandledActionId: act.id
        });
        Sound.play("card");
        U.showToast(`${p.name} tirou a carta [${card}]!`, "warn");
      } else {
        await sync.updatePlayer(slot, { pendingAction: null, lastHandledActionId: act.id });
      }
    } finally {
      processingActions.delete(act.id);
    }
  }

  // ---------------- CONTROLES DA RODADA ----------------
  const drawModeSel = document.getElementById("draw-mode-select");
  drawModeSel.addEventListener("change", renderDrawPlan);

  document.getElementById("btn-draw-question").addEventListener("click", drawAndSendQuestion);
  document.getElementById("btn-valendo").addEventListener("click", startValendoTimer);
  document.getElementById("btn-end-timer").addEventListener("click", async () => {
    if (!room || room.status !== "question_active") return;
    await sync.updateRoom({ deadlineTs: Date.now() - 100 });
    U.showToast("Tempo de 60s encerrado — aguardando resposta!", "warn");
  });
  document.getElementById("btn-reveal").addEventListener("click", revealRound);
  document.getElementById("btn-cancel-round").addEventListener("click", cancelRound);
  document.getElementById("btn-new-match-from-summary").addEventListener("click", resetMatch);

  function computeTargetSlots() {
    const mode = drawModeSel.value;
    if (mode === "p1") return isPlayerActiveForGame(players.p1) ? ["p1"] : [];
    if (mode === "p2") return isPlayerActiveForGame(players.p2) ? ["p2"] : [];
    const list = [];
    ["p1", "p2"].forEach((s) => { if (isPlayerActiveForGame(players[s])) list.push(s); });
    return list;
  }

  function renderDrawPlan() {
    const box = document.getElementById("draw-plan-box");
    if (!box || !room) return;
    const targets = computeTargetSlots();
    const poolTotal = getRoomPoolTotal();
    const usedSet = new Set(room.usedQuestionIds || []);

    if (targets.length === 0) {
      box.innerHTML = `<span class="text-dim">Nenhum participante ativo para sortear.</span>`;
      return;
    }

    const phaseStats = (ph) => {
      const all = questions.filter((q) => Number(q.phase) === ph);
      const avail = all.filter((q) => !usedSet.has(q.id));
      return `${avail.length}/${all.length}`;
    };

    if (targets.length === 2) {
      const p1 = players.p1, p2 = players.p2;
      const s1 = window.getPrizeSnapshot(p1.levelIndex, poolTotal);
      const s2 = window.getPrizeSnapshot(p2.levelIndex, poolTotal);
      if (p1.levelIndex === p2.levelIndex) {
        box.innerHTML = `
          <div class="fw-800 text-gold">🤝 MESMO NÍVEL — 1 PERGUNTA COMPARTILHADA</div>
          <div class="text-muted mt-1">
            Ambos estão na <strong>Fase ${s1.phase} • Nível ${p1.levelIndex + 1}</strong> (${U.formatGamePrize(s1.questionGame)} = <strong>${U.formatBRL(s1.questionReal)}</strong> cada).<br/>
            Disponíveis na Fase ${s1.phase}: <strong>${phaseStats(s1.phase)}</strong>.
          </div>
        `;
      } else {
        box.innerHTML = `
          <div class="fw-800 text-blue">🔀 NÍVEIS DIFERENTES — 1 PERGUNTA PARA CADA NÍVEL</div>
          <div class="text-muted mt-1">
            • <strong>${U.escapeHtml(p1.name)}:</strong> Fase ${s1.phase} • Nível ${p1.levelIndex + 1} (${U.formatBRL(s1.questionReal)}) — Disp: <strong>${phaseStats(s1.phase)}</strong><br/>
            • <strong>${U.escapeHtml(p2.name)}:</strong> Fase ${s2.phase} • Nível ${p2.levelIndex + 1} (${U.formatBRL(s2.questionReal)}) — Disp: <strong>${phaseStats(s2.phase)}</strong>
          </div>
        `;
      }
    } else {
      const slot = targets[0];
      const p = players[slot];
      const s = window.getPrizeSnapshot(p.levelIndex, poolTotal);
      box.innerHTML = `
        <div class="fw-800 text-gold">🎯 PERGUNTA INDIVIDUAL — ${U.escapeHtml(p.name)}</div>
        <div class="text-muted mt-1">
          Fase ${s.phase} • Nível ${p.levelIndex + 1} (${U.formatGamePrize(s.questionGame)} = <strong>${U.formatBRL(s.questionReal)}</strong>) — Disp: <strong>${phaseStats(s.phase)}</strong>.
        </div>
      `;
    }
  }

  async function pickQuestionForPhase(phase, usedIdsSet, excludeIdsSet) {
    const phaseQs = questions.filter((q) => Number(q.phase) === phase);
    if (phaseQs.length === 0) {
      U.showToast(`Não há perguntas cadastradas na Fase ${phase}!`, "danger", 4000);
      return null;
    }
    let pool = phaseQs.filter((q) => !usedIdsSet.has(q.id) && !excludeIdsSet.has(q.id));
    if (pool.length === 0) {
      const ok = await U.confirmDialog({
        title: `PERGUNTAS DA FASE ${phase} ESGOTADAS`,
        message: `As perguntas não usadas da <strong>Fase ${phase}</strong> acabaram.<br/>Deseja liberar novamente as perguntas dessa fase?`,
        confirmText: "LIBERAR E SORTEAR"
      });
      if (!ok) return null;
      phaseQs.forEach((q) => usedIdsSet.delete(q.id));
      pool = phaseQs.filter((q) => !excludeIdsSet.has(q.id));
      if (pool.length === 0) pool = phaseQs; // último recurso caso só exista 1 pergunta cadastrada
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  async function drawAndSendQuestion() {
    if (!room) return;
    Sound.unlock();

    const targetSlots = computeTargetSlots();
    if (targetSlots.length === 0) {
      U.showToast("Nenhum participante ativo selecionado!", "danger");
      return;
    }

    const poolTotal = getRoomPoolTotal();
    const usedSet = new Set(room.usedQuestionIds || []);
    const excludeSet = new Set();

    const sameLevel = targetSlots.length === 2 && players.p1.levelIndex === players.p2.levelIndex;
    const questionsBySlot = { p1: null, p2: null };
    const secretObj = { roundId: U.uid("rnd"), p1: null, p2: null };

    if (sameLevel) {
      const snap = window.getPrizeSnapshot(players.p1.levelIndex, poolTotal);
      const q = await pickQuestionForPhase(snap.phase, usedSet, excludeSet);
      if (!q) return;
      usedSet.add(q.id);
      ["p1", "p2"].forEach((s) => {
        questionsBySlot[s] = {
          id: q.id,
          text: q.text,
          options: q.options.slice(0, 4),
          phase: Number(q.phase),
          levelIndex: players[s].levelIndex,
          category: q.category || "GERAL"
        };
        secretObj[s] = { questionId: q.id, correctIndex: Number(q.correctIndex), hint: q.hint || "" };
      });
    } else {
      for (const s of targetSlots) {
        const snap = window.getPrizeSnapshot(players[s].levelIndex, poolTotal);
        const q = await pickQuestionForPhase(snap.phase, usedSet, excludeSet);
        if (!q) return;
        usedSet.add(q.id);
        excludeSet.add(q.id);
        questionsBySlot[s] = {
          id: q.id,
          text: q.text,
          options: q.options.slice(0, 4),
          phase: Number(q.phase),
          levelIndex: players[s].levelIndex,
          category: q.category || "GERAL"
        };
        secretObj[s] = { questionId: q.id, correctIndex: Number(q.correctIndex), hint: q.hint || "" };
      }
    }

    const now = Date.now();
    const maxTimeSec = Number(room.maxTimeSec) > 0 ? Number(room.maxTimeSec) : CFG.DEFAULT_MAX_TIME_SEC;
    const deadlineTs = now + maxTimeSec * 1000;

    // Salva gabarito SOMENTE no celular do apresentador!
    saveSecret(secretObj);
    timeUpAlertedRoundId = null;

    // Reseta apenas estado transitório da rodada para os jogadores alvo
    for (const s of targetSlots) {
      await sync.updatePlayer(s, {
        status: "reading",
        roundId: secretObj.roundId,
        selectedIndex: null,
        lockedAnswer: null,
        lockedAt: 0,
        answeredInSec: null,
        answeredAfterTime: false,
        cardDrawn: null,
        cardSlot: null,
        eliminatedOptions: [],
        helpUsedThisRound: false,
        bonusAnswerEndTs: 0,
        virtualActive: false,
        virtualTimerStartedAt: 0,
        virtualTimerEndTs: 0,
        virtualExpired: false,
        virtualDismissed: false,
        pendingAction: null
      });
    }

    await sync.updateRoom({
      status: "question_active",
      timerStarted: false,
      roundNumber: (room.roundNumber || 0) + 1,
      roundId: secretObj.roundId,
      sameQuestion: sameLevel,
      targetSlots,
      startedAt: now,
      deadlineTs: 0,
      maxTimeSec,
      questionsBySlot,
      revealedBySlot: null,
      usedQuestionIds: Array.from(usedSet)
    });

    Sound.stopVirtualAlarm();
    hostAlarmPlaying = false;
    document.getElementById("host-virtual-alarm").classList.add("hidden");
    Sound.play("question");
    U.showToast(
      sameLevel
        ? `Mesma pergunta enviada para P1 e P2! (${maxTimeSec}s para pensar)`
        : `Pergunta(s) por nível enviada(s)! (${maxTimeSec}s para pensar)`,
      "success"
    );
  }

  async function startValendoTimer() {
    if (!room || room.status !== "question_active") return;
    Sound.unlock();
    const now = Date.now();
    const maxTimeSec = Number(room.maxTimeSec) > 0 ? Number(room.maxTimeSec) : CFG.DEFAULT_MAX_TIME_SEC;
    const deadlineTs = now + maxTimeSec * 1000;
    timeUpAlertedRoundId = null;
    await sync.updateRoom({
      timerStarted: true,
      startedAt: now,
      deadlineTs,
      maxTimeSec
    });
    Sound.play("valendo");
    U.showToast(`🔥 VALENDO! Contagem de ${maxTimeSec}s iniciada!`, "success", 2800);
  }

  async function revealRound() {
    if (!room || !room.questionsBySlot) return;
    const targets = room.targetSlots || [];

    // Verifica se alguém ainda não respondeu, pulou ou parou
    const pendingNames = targets
      .map((s) => players[s])
      .filter((p) => p && ["reading", "answering", "virtual_help"].includes(p.status))
      .map((p) => p.name);

    if (pendingNames.length > 0) {
      const ok = await U.confirmDialog({
        title: "⏳ PARTICIPANTE(S) AINDA NÃO RESPONDERAM",
        message: `<strong>${U.escapeHtml(pendingNames.join(" e "))}</strong> ainda não enviou(ram) resposta!<br/><br/>Lembre-se: os 60s são para pensar. Se você revelar agora mesmo assim, quem não respondeu será contado como <strong>erro</strong>.<br/>Deseja revelar mesmo assim?`,
        confirmText: "REVELAR ASSIM MESMO",
        cancelText: "AGUARDAR",
        danger: true
      });
      if (!ok) return;
    }

    // Garante que existe gabarito para cada alvo
    const revealedBySlot = { p1: null, p2: null };
    for (const slot of targets) {
      const sec = getSecretForSlot(slot);
      if (!sec) {
        U.showToast(`Gabarito de ${slot.toUpperCase()} não encontrado!`, "danger");
        return;
      }
      revealedBySlot[slot] = { questionId: sec.questionId, correctIndex: Number(sec.correctIndex) };
    }

    const poolTotal = getRoomPoolTotal();
    let anyWinner = false, anyCorrect = false, anyWrong = false;

    for (const slot of targets) {
      const p = players[slot];
      const q = getQuestionForSlot(slot);
      const rev = revealedBySlot[slot];
      if (!p || !q || !rev) continue;
      if (["stopped", "wrong", "winner"].includes(p.status) && p.roundId !== room.roundId) continue;
      if (p.status === "stopped") continue;

      const snap = window.getPrizeSnapshot(p.levelIndex, poolTotal);
      const hist = Array.isArray(p.history) ? p.history.slice() : [];

      if (p.status === "skipped") {
        hist.push({ round: room.roundNumber, phase: q.phase, level: p.levelIndex + 1, q: q.text, result: "skipped" });
        await sync.updatePlayer(slot, { virtualActive: false, history: hist });
        continue;
      }

      const answered = p.status === "answered" && typeof p.lockedAnswer === "number";

      if (answered && p.lockedAnswer === rev.correctIndex) {
        const nextLevel = p.levelIndex + 1;
        const wonMillion = nextLevel >= CFG.PRIZE_LADDER.length;
        const wonGame = CFG.PRIZE_LADDER[Math.min(p.levelIndex, CFG.PRIZE_LADDER.length - 1)].game;
        const wonReal = wonGame * ((poolTotal / CFG.PLAYER_COUNT) / 1000000);
        hist.push({ round: room.roundNumber, phase: q.phase, level: p.levelIndex + 1, q: q.text, result: wonMillion ? "winner" : "correct", answer: CFG.LETTERS[p.lockedAnswer] });
        await sync.updatePlayer(slot, {
          status: wonMillion ? "winner" : "correct",
          levelIndex: nextLevel,
          virtualActive: false,
          payoutGame: wonGame,
          payoutReal: wonReal,
          finishedReason: wonMillion ? "winner" : null,
          history: hist
        });
        if (wonMillion) anyWinner = true;
        else anyCorrect = true;
      } else {
        hist.push({ round: room.roundNumber, phase: q.phase, level: p.levelIndex + 1, q: q.text, result: "wrong", answer: answered ? CFG.LETTERS[p.lockedAnswer] : null });
        await sync.updatePlayer(slot, {
          status: "wrong",
          virtualActive: false,
          payoutGame: snap.wrongGame,
          payoutReal: snap.wrongReal,
          finishedReason: snap.isMillion ? "wrong_million" : "wrong",
          history: hist
        });
        anyWrong = true;
      }
    }

    Sound.stopVirtualAlarm();
    hostAlarmPlaying = false;
    document.getElementById("host-virtual-alarm").classList.add("hidden");

    await sync.updateRoom({ status: "revealed", revealedBySlot });

    if (anyWinner) Sound.play("winner");
    else if (anyCorrect) Sound.play("correct");
    else if (anyWrong) Sound.play("wrong");

    U.showToast("Resultado revelado nos celulares!", "success");
  }

  async function cancelRound() {
    const ok = await U.confirmDialog({
      title: "CANCELAR RODADA?",
      message: "A rodada atual será encerrada <strong>sem alterar pontuação</strong> nem prêmios de ninguém.",
      confirmText: "CANCELAR RODADA",
      danger: true
    });
    if (!ok) return;
    for (const slot of ["p1", "p2"]) {
      const p = players[slot];
      if (p && isPlayerActiveForGame(p)) {
        await sync.updatePlayer(slot, {
          status: "waiting",
          selectedIndex: null,
          lockedAnswer: null,
          eliminatedOptions: [],
          cardDrawn: null,
          virtualActive: false,
          virtualTimerEndTs: 0,
          virtualExpired: false,
          virtualDismissed: false,
          pendingAction: null
        });
      }
    }
    saveSecret(null);
    Sound.stopVirtualAlarm();
    hostAlarmPlaying = false;
    document.getElementById("host-virtual-alarm").classList.add("hidden");
    await sync.updateRoom({ status: "lobby", questionsBySlot: null, revealedBySlot: null, targetSlots: [] });
    U.showToast("Rodada cancelada.", "warn");
  }

  // ---------------- RENDER AO VIVO ----------------
  function renderLive() {
    if (!room) return;
    const poolTotal = getRoomPoolTotal();
    const isTimeUp = room.status === "question_active" && getRemainingSec() <= 0;

    // Cards resumo de P1 e P2
    const container = document.getElementById("live-player-cards");
    container.innerHTML = ["p1", "p2"].map((slot) => {
      const p = players[slot] || window.createDefaultPlayer(slot);
      const snap = window.getPrizeSnapshot(p.levelIndex, poolTotal);
      const st = U.statusLabel(p.status, p.selectedIndex, isTimeUp);
      const online = isPlayerOnline(p);
      const showVal = isPlayerActiveForGame(p) ? snap.conqueredReal : p.payoutReal;
      const vBadge = (p.virtualActive && p.virtualTimerEndTs > 0 && !p.virtualDismissed)
        ? `<div id="live-vtimer-${slot}" class="mirror-virtual-pill mt-1">🔎 ${U.formatMMSS((p.virtualTimerEndTs - Date.now()) / 1000)}</div>`
        : "";
      return `
        <div class="card-soft" style="border-color:${slot === "p1" ? "rgba(56,189,248,0.55)" : "rgba(245,158,11,0.55)"};">
          <div class="flex items-center justify-between gap-1">
            <span class="flex items-center gap-1 fw-800" style="font-size:0.76rem;min-width:0;">
              ${U.renderAvatarHtml(p, slot, 44)}
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                <span class="online-dot ${online ? "on" : ""}"></span> ${U.escapeHtml(p.name)}
              </span>
            </span>
            <span class="badge ${snap.isMillion ? "badge-danger" : "badge-muted"}" style="font-size:0.56rem;">F${snap.phase}•N${Math.min(16, p.levelIndex + 1)}</span>
          </div>
          <div class="mt-1"><span class="badge ${st.cls}" style="font-size:0.58rem;">${st.text}</span></div>
          ${vBadge}
          <div class="mt-1" style="font-size:0.74rem;">
            <strong class="text-gold">${U.formatBRL(showVal)}</strong>
            <span class="text-dim" style="font-size:0.62rem;">${isPlayerActiveForGame(p) ? `(val. ${U.formatBRL(snap.questionReal)})` : "(FINAL)"}</span>
          </div>
          <div class="mirror-lifelines mt-1">
            <span class="mini-pill">P:${p.skipsLeft}/${U.getPlayerStats(p, room).skipsTotal}</span>
            <span class="mini-pill ${(typeof p.cardsLeft === "number" ? p.cardsLeft : (p.cardsUsed ? 0 : 2)) <= 0 ? "used" : ""}">🃏${typeof p.cardsLeft === "number" ? p.cardsLeft : (p.cardsUsed ? 0 : 2)}/2</span>
            <span class="mini-pill ${p.virtualUsed ? "used" : ""}">🔎${p.virtualUsed ? "0/1" : "1/1"}</span>
            ${p.helpUsedThisRound ? `<span class="mini-pill" style="background:rgba(251,191,36,0.28);color:#fde047;">⚡AJUDA</span>` : ""}
            <span class="mini-pill">✓${U.getPlayerStats(p, room).correctCount}</span>
          </div>
        </div>
      `;
    }).join("");

    // Avisos
    const warnEl = document.getElementById("phase-warning");
    const warnings = [];
    ["p1", "p2"].forEach((s) => {
      const p = players[s];
      if (p && isPlayerActiveForGame(p) && p.levelIndex === 15) {
        warnings.push(`🔥 <strong>${U.escapeHtml(p.name)}</strong> está na <strong>PERGUNTA DE 1 MILHÃO (${U.formatBRL(poolTotal / 2)})</strong> — sem pulo e sem ajudas!`);
      }
    });
    if (warnings.length > 0) {
      warnEl.innerHTML = warnings.join("<br/>");
      warnEl.classList.remove("hidden");
    } else {
      warnEl.classList.add("hidden");
    }

    // Controle
    const badge = document.getElementById("host-round-badge");
    const btnDraw = document.getElementById("btn-draw-question");
    const activeBtns = document.getElementById("active-round-btns");
    const btnCancel = document.getElementById("btn-cancel-round");
    const qBox = document.getElementById("host-question-box");
    const finishedCard = document.getElementById("host-finished-card");

    const p1 = players.p1, p2 = players.p2;
    const allFinished = p1 && p2 && !isPlayerActiveForGame(p1) && !isPlayerActiveForGame(p2);

    const btnValendo = document.getElementById("btn-valendo");
    const timerRunning = room.timerStarted !== false && room.deadlineTs > 0;
    if (room.status === "question_active" && room.questionsBySlot) {
      badge.textContent = timerRunning ? `RODADA ${room.roundNumber} • VALENDO!` : `RODADA ${room.roundNumber} • LEITURA`;
      badge.className = timerRunning ? "badge badge-warn" : "badge badge-info";
      btnDraw.classList.add("hidden");
      btnValendo.classList.toggle("hidden", timerRunning);
      activeBtns.classList.toggle("hidden", !timerRunning);
      const revTargets = room.targetSlots || [];
      const revReady = revTargets.length > 0 && revTargets.every((s) => {
        const p = players[s];
        return !p || ["answered", "skipped", "stopped", "wrong", "winner"].includes(p.status);
      });
      const revBtnNow = document.getElementById("btn-reveal");
      if (revBtnNow) revBtnNow.disabled = !revReady;
      btnCancel.classList.remove("hidden");
      renderHostQuestions(false);
      qBox.classList.remove("hidden");
    } else if (room.status === "revealed" && room.questionsBySlot) {
      badge.textContent = `RODADA ${room.roundNumber} • REVELADA`;
      badge.className = "badge badge-success";
      btnDraw.classList.toggle("hidden", allFinished);
      btnDraw.textContent = "🎲 SORTEAR PRÓXIMA PERGUNTA";
      btnValendo.classList.add("hidden");
      activeBtns.classList.add("hidden");
      btnCancel.classList.add("hidden");
      renderHostQuestions(true);
      qBox.classList.remove("hidden");
    } else {
      badge.textContent = allFinished ? "PARTIDA FINALIZADA" : "PRONTO PARA SORTEAR";
      badge.className = allFinished ? "badge badge-gold" : "badge badge-info";
      btnDraw.classList.toggle("hidden", allFinished);
      btnDraw.textContent = "🎲 SORTEAR E ENVIAR PERGUNTA";
      btnValendo.classList.add("hidden");
      activeBtns.classList.add("hidden");
      btnCancel.classList.add("hidden");
      qBox.classList.add("hidden");
    }

    // Resumo final
    if (allFinished) {
      finishedCard.classList.remove("hidden");
      const sorted = [p1, p2].sort((a, b) => (b.payoutReal || 0) - (a.payoutReal || 0));
      document.getElementById("host-finished-summary").innerHTML = sorted.map((p, i) => `
        <div class="card-soft mb-1 flex items-center justify-between">
          <div>
            <div class="fw-800">${i === 0 ? "🥇" : "🥈"} ${U.escapeHtml(p.name)}</div>
            <div class="text-dim" style="font-size:0.7rem;">${reasonText(p.finishedReason)}</div>
          </div>
          <div class="text-gold fw-800" style="font-size:1.1rem;">${U.formatBRL(p.payoutReal || 0)}</div>
        </div>
      `).join("") + `<div class="text-center text-muted mt-2" style="font-size:0.78rem;">TOTAL A PAGAR: <strong class="text-gold">${U.formatBRL((p1.payoutReal || 0) + (p2.payoutReal || 0))}</strong> <span class="text-dim">(de ${U.formatBRL(poolTotal)})</span></div>`;
    } else {
      finishedCard.classList.add("hidden");
    }

    renderDrawPlan();
  }

  function reasonText(r) {
    switch (r) {
      case "winner": return "Acertou a Pergunta de 1 Milhão!";
      case "stopped": return "Decidiu parar e garantir o prêmio.";
      case "wrong_million": return "Errou a Pergunta de 1 Milhão (perdeu tudo).";
      case "wrong": return "Errou (levou metade do conquistado).";
      default: return "Encerrou a partida.";
    }
  }

  function buildHostQuestionSlotHtml(q, slotsForThisCard, isRevealed) {
    const poolTotal = getRoomPoolTotal();
    const firstSlot = slotsForThisCard[0];
    const secret = getSecretForSlot(firstSlot);
    const rev = isRevealed && room.revealedBySlot && room.revealedBySlot[firstSlot];
    const correctIdx = rev ? rev.correctIndex : (secret ? secret.correctIndex : -1);
    const pm = U.phaseMeta(q.phase);
    const snap = window.getPrizeSnapshot(q.levelIndex, poolTotal);
    const isDualCard = slotsForThisCard.length === 1;
    const borderCls = isDualCard ? (firstSlot === "p1" ? "p1-border" : "p2-border") : "";

    const headerLabel = slotsForThisCard.length === 2
      ? "AMBOS (P1 e P2) — MESMO NÍVEL"
      : `${firstSlot.toUpperCase()} — ${U.escapeHtml((players[firstSlot] && players[firstSlot].name) || "")}`;

    return `
      <div class="host-q-slot-card ${borderCls}">
        <div class="flex items-center justify-between flex-wrap gap-1 mb-1">
          <span class="badge ${firstSlot === "p1" || slotsForThisCard.length === 2 ? "badge-info" : "badge-gold"}">${headerLabel}</span>
          <span class="badge badge-muted">${pm.name} • N${q.levelIndex + 1} (${U.formatBRL(snap.questionReal)})</span>
        </div>
        <div class="question-card" style="padding:12px;">
          <div class="question-meta" style="margin-bottom:5px;">
            <span class="badge badge-gold" style="font-size:0.58rem;">🔒 GABARITO SÓ SEU</span>
            <span class="badge badge-muted" style="font-size:0.58rem;">${U.escapeHtml(q.category || "GERAL")}</span>
          </div>
          <p class="question-text" style="font-size:0.98rem;">${U.escapeHtml(q.text)}</p>
        </div>
        <div class="options-list" style="gap:6px;margin-top:8px;">
          ${q.options.map((opt, idx) => {
            const isRight = idx === correctIdx;
            const pickedBy = slotsForThisCard
              .filter((s) => players[s] && players[s].status !== "skipped" && (players[s].lockedAnswer === idx || players[s].selectedIndex === idx))
              .map((s) => {
                const p = players[s];
                const isLocked = p.lockedAnswer === idx && p.status === "answered";
                return p.name.split(" ")[0] + (isLocked ? " 🔒" : " 👆") + (p.answeredAfterTime ? " (pós-60s)" : "");
              });
            return `
              <div class="option-btn ${isRight ? "correct" : ""}" style="cursor:default;min-height:44px;padding:7px 10px;font-size:0.86rem;">
                <span class="option-letter" style="width:26px;height:26px;font-size:0.78rem;">${CFG.LETTERS[idx]}</span>
                <span class="option-text">${U.escapeHtml(opt)}</span>
                ${pickedBy.length > 0 ? `<span class="badge badge-gold" style="font-size:0.56rem;">${U.escapeHtml(pickedBy.join(", "))}</span>` : ""}
                ${isRight ? `<span class="option-tag-host">✓ CERTA</span>` : ""}
              </div>
            `;
          }).join("")}
        </div>
        ${secret && secret.hint ? `<div class="card-soft mt-1" style="font-size:0.72rem;padding:7px 9px;"><strong class="text-gold">💡 NOTA (SÓ SUA):</strong> <span class="text-muted">${U.escapeHtml(secret.hint)}</span></div>` : ""}
      </div>
    `;
  }

  function renderHostQuestions(isRevealed) {
    const targets = room.targetSlots || [];
    const same = Boolean(room.sameQuestion) && targets.length === 2;
    const modeBadge = document.getElementById("host-q-mode-badge");
    modeBadge.textContent = same ? "MESMA PERGUNTA (P1 & P2)" : (targets.length === 2 ? "2 PERGUNTAS (POR NÍVEL)" : `INDIVIDUAL (${targets[0].toUpperCase()})`);

    const container = document.getElementById("host-questions-render");
    if (same) {
      container.className = "host-dual-grid mt-2";
      container.innerHTML = buildHostQuestionSlotHtml(getQuestionForSlot("p1"), ["p1", "p2"], isRevealed);
    } else if (targets.length === 2) {
      container.className = "host-dual-grid two-cols mt-2";
      container.innerHTML = targets
        .map((s) => buildHostQuestionSlotHtml(getQuestionForSlot(s), [s], isRevealed))
        .join("");
    } else {
      const s = targets[0];
      container.className = "host-dual-grid mt-2";
      container.innerHTML = buildHostQuestionSlotHtml(getQuestionForSlot(s), [s], isRevealed);
    }

    const allActed = !isRevealed && targets.length > 0 && targets.every((s) => {
      const p = players[s];
      return !p || ["answered", "skipped", "stopped", "wrong", "winner"].includes(p.status);
    });
    const btnRevealEl = document.getElementById("btn-reveal");
    if (btnRevealEl) btnRevealEl.disabled = !allActed;
    document.getElementById("host-all-answered-alert").classList.toggle("hidden", !allActed);
  }

  // ---------------- TIMER 60s + MONITOR DE AJUDA VIRTUAL (1:30) ----------------
  function ensureTimerLoop() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateTimerUI, 250);
    updateTimerUI();
  }

  function updateTimerUI() {
    if (!room) return;
    const numEl = document.getElementById("host-timer-num");
    const fillEl = document.getElementById("host-timer-fill");
    const timeupBanner = document.getElementById("host-timeup-banner");
    const maxSec = room.maxTimeSec || 60;
    const rem = getRemainingSec();
    const ceil = Math.ceil(rem);
    const pct = Math.max(0, Math.min(100, (rem / maxSec) * 100));
    const isActive = room.status === "question_active";
    const isTimeUp = isActive && room.timerStarted !== false && room.deadlineTs > 0 && rem <= 0;

    if (numEl && fillEl) {
      if (room.status === "revealed") {
        numEl.textContent = "FIM";
        numEl.className = "timer-num";
        fillEl.style.width = "0%";
      } else if (room.timerStarted === false || !room.deadlineTs) {
        numEl.textContent = "LEITURA";
        numEl.className = "timer-num";
        fillEl.style.width = "100%";
        fillEl.className = "timer-fill";
      } else if (isTimeUp) {
        const extraRem = Math.max(0, Math.ceil(((room.deadlineTs + 20000) - Date.now()) / 1000));
        if (extraRem > 0) {
          numEl.textContent = `+${extraRem}s`;
          numEl.className = "timer-num danger";
          fillEl.style.width = `${Math.max(0, Math.min(100, (extraRem / 20) * 100))}%`;
          fillEl.className = "timer-fill danger";
        } else {
          numEl.textContent = "0s";
          numEl.className = "timer-num danger";
          fillEl.style.width = "0%";
          fillEl.className = "timer-fill danger";
        }
      } else {
        numEl.textContent = `${ceil}s`;
        numEl.className = "timer-num" + (ceil <= 10 ? " danger" : ceil <= 20 ? " warn" : "");
        fillEl.style.width = `${pct}%`;
        fillEl.className = "timer-fill" + (ceil <= 10 ? " danger" : ceil <= 20 ? " warn" : "");
      }
    }

    // Banner e alerta sonoro único quando termina o tempo de 60s para pensar
    if (timeupBanner) {
      const stillWaiting = isTimeUp && (room.targetSlots || []).some((s) => players[s] && ["reading", "answering", "virtual_help"].includes(players[s].status));
      timeupBanner.classList.toggle("hidden", !stillWaiting);
      if (stillWaiting && timeUpAlertedRoundId !== room.roundId) {
        timeUpAlertedRoundId = room.roundId;
        Sound.play("timeup");
        renderLive();
        renderMirrors();
      }
    }

    // Atualiza timers nos espelhos
    ["mirror-timer-p1", "mirror-timer-p2", "mirror-timer-zoom"].forEach((id) => {
      const mTimer = document.getElementById(id);
      if (mTimer) {
        mTimer.textContent = room.status === "revealed" ? "FIM" : (isTimeUp ? "0s!" : `${ceil}s`);
        mTimer.style.color = isTimeUp || ceil <= 10 ? "#f87171" : ceil <= 20 ? "#fde047" : "#86efac";
      }
    });

    // Monitora cronômetros da Ajuda Virtual (1min e 30seg) de P1 e P2 + alarme de backup!
    const expiredNames = [];
    ["p1", "p2"].forEach((s) => {
      const p = players[s];
      if (!p || !p.virtualActive || !p.virtualTimerEndTs || p.virtualDismissed) return;
      const vRem = (p.virtualTimerEndTs - Date.now()) / 1000;
      const formatted = vRem > 0 ? U.formatMMSS(vRem) : "00:00";

      [`live-vtimer-${s}`, `mirror-vtimer-${s}`, (zoomSlot === s ? "mirror-vtimer-zoom" : null)].forEach((id) => {
        if (!id) return;
        const el = document.getElementById(id);
        if (el) {
          el.textContent = vRem > 0 ? `🔎 ${formatted}` : "⏰ 00:00 — VOLTAR!";
          el.classList.toggle("expired", vRem <= 0);
        }
      });

      const key = `${s}_${p.virtualTimerEndTs}`;
      if (vRem <= 0 && !silencedVirtualKeys.has(key)) {
        expiredNames.push(p.name);
      }
    });

    const alarmBar = document.getElementById("host-virtual-alarm");
    if (expiredNames.length > 0) {
      document.getElementById("host-virtual-alarm-text").textContent =
        `⏰ FIM DA AJUDA VIRTUAL (1:30) DE ${expiredNames.join(" E ")}! AVISE PARA VOLTAR E RESPONDER!`;
      alarmBar.classList.remove("hidden");
      if (!hostAlarmPlaying) {
        hostAlarmPlaying = true;
        Sound.startVirtualAlarm();
      }
    } else if (hostAlarmPlaying) {
      hostAlarmPlaying = false;
      alarmBar.classList.add("hidden");
      Sound.stopVirtualAlarm();
    }

    // Atualiza cronômetro da Área de Estudo quando visível
    if (activeTab === "study" && studyMeta && studyMeta.enabled && studyMeta.hasPack && studyMeta.deadlineMs > 0) {
      const sDiff = studyMeta.deadlineMs - Date.now();
      const sEl = document.getElementById("host-study-countdown");
      if (sEl) sEl.textContent = sDiff > 0 ? U.formatCountdownLong(sDiff) : "ENCERRADO";
      if (sDiff <= 0 && !sEl.dataset.lockedOnce) {
        sEl.dataset.lockedOnce = "1";
        renderStudyTab();
      }
    }
  }

  // ---------------- ESPELHOS AO VIVO ----------------
  document.getElementById("btn-toggle-layout").addEventListener("click", (e) => {
    stackMirrors = !stackMirrors;
    document.getElementById("mirrors-grid").classList.toggle("single-col", stackMirrors);
    e.currentTarget.textContent = stackMirrors ? "▤ LADO A LADO" : "⇅ EMPILHAR";
  });

  function buildMirrorHTML(slot, expanded = false) {
    const p = players[slot] || window.createDefaultPlayer(slot);
    const poolTotal = getRoomPoolTotal();
    const snap = window.getPrizeSnapshot(p.levelIndex, poolTotal);
    const isTimeUp = room && room.status === "question_active" && getRemainingSec() <= 0;
    const st = U.statusLabel(p.status, p.selectedIndex, isTimeUp);
    const online = isPlayerOnline(p);
    const myQ = getQuestionForSlot(slot);
    const targeted = room && Array.isArray(room.targetSlots) && room.targetSlots.includes(slot) && myQ;
    const secret = getSecretForSlot(slot);
    const rev = room && room.revealedBySlot && room.revealedBySlot[slot];
    const correctIdx = rev ? rev.correctIndex : (secret ? secret.correctIndex : -1);
    const rem = Math.ceil(getRemainingSec());
    const elim = Array.isArray(p.eliminatedOptions) ? p.eliminatedOptions : [];
    const timerId = expanded ? "mirror-timer-zoom" : `mirror-timer-${slot}`;
    const vTimerId = expanded ? "mirror-vtimer-zoom" : `mirror-vtimer-${slot}`;

    let bodyHtml = "";
    if (!targeted || room.status === "lobby") {
      bodyHtml = `
        <div class="text-center text-dim" style="padding:28px 8px;">
          <div style="font-size:1.8rem;">⏳</div>
          <div class="fw-800 mt-1" style="font-size:0.72rem;">AGUARDANDO PERGUNTA</div>
        </div>
      `;
    } else if (!isPlayerActiveForGame(p) && room.status === "question_active" && p.status !== "stopped") {
      bodyHtml = `
        <div class="text-center text-gold" style="padding:28px 8px;">
          <div style="font-size:1.6rem;">🏁</div>
          <div class="fw-800 mt-1">${U.formatBRL(p.payoutReal || 0)}</div>
          <div class="text-dim" style="font-size:0.62rem;">${reasonText(p.finishedReason)}</div>
        </div>
      `;
    } else {
      const showVirtualTimer = p.virtualActive && p.virtualTimerEndTs > 0 && !p.virtualDismissed;
      const vRem = showVirtualTimer ? (p.virtualTimerEndTs - Date.now()) / 1000 : 0;
      bodyHtml = `
        <div class="flex items-center justify-between" style="font-size:0.64rem;">
          <span class="badge badge-info" style="font-size:0.54rem;">F${myQ.phase}•N${myQ.levelIndex + 1} (${U.formatBRL(snap.questionReal)})</span>
          <strong id="${timerId}" style="color:${isTimeUp || rem <= 10 ? "#f87171" : "#86efac"};font-variant-numeric:tabular-nums;">${room.status === "revealed" ? "FIM" : (isTimeUp ? "0s!" : rem + "s")}</strong>
        </div>
        ${showVirtualTimer ? `<div id="${vTimerId}" class="mirror-virtual-pill ${vRem <= 0 ? "expired" : ""}">${vRem > 0 ? "🔎 " + U.formatMMSS(vRem) : "⏰ 00:00 — VOLTAR!"}</div>` : ""}
        <div class="mirror-q" style="${expanded ? "font-size:0.86rem;padding:10px;" : ""}">${U.escapeHtml(myQ.text)}</div>
        <div class="flex-col" style="gap:4px;">
          ${myQ.options.map((opt, idx) => {
            const isElim = elim.includes(idx);
            const isSel = p.selectedIndex === idx && p.status !== "answered";
            const isLock = p.lockedAnswer === idx && ["answered", "correct", "wrong"].includes(p.status);
            const isRight = idx === correctIdx;
            let cls = "mirror-opt";
            if (isElim) cls += " eliminated";
            else if (room.status === "revealed" && isRight) cls += " correct";
            else if (room.status === "revealed" && isLock && !isRight) cls += " wrong";
            else if (isLock) cls += " locked";
            else if (isSel) cls += " selected";
            return `
              <div class="${cls}" style="${expanded ? "font-size:0.8rem;padding:7px 9px;" : ""}">
                <strong style="color:${isSel ? "#111827" : "#fbbf24"};">${CFG.LETTERS[idx]})</strong>
                <span class="flex-1">${U.escapeHtml(opt)}</span>
                ${isRight ? `<span style="font-size:0.55rem;background:#22c55e;color:#052e16;padding:1px 4px;border-radius:4px;font-weight:900;">✓</span>` : ""}
              </div>
            `;
          }).join("")}
        </div>
        ${p.status === "answered" ? `<div style="background:rgba(99,102,241,0.28);border:1px solid #818cf8;border-radius:7px;padding:4px;text-align:center;font-size:0.62rem;font-weight:900;">🔒 ENVIOU ${CFG.LETTERS[p.lockedAnswer]} (${p.answeredInSec || "?"}s${p.answeredAfterTime ? " • pós-60s" : ""})</div>` : ""}
        ${p.cardDrawn ? `<div style="background:rgba(251,191,36,0.18);border:1px solid #fbbf24;border-radius:7px;padding:4px 6px;font-size:0.62rem;text-align:center;">🃏 CARTA: <strong>${p.cardDrawn}</strong> (${p.cardDrawn === "X" ? "0 eliminadas" : p.cardDrawn + " eliminada(s)"})</div>` : ""}
        ${p.status === "skipped" ? `<div style="background:rgba(245,158,11,0.25);border:1px solid #f59e0b;border-radius:7px;padding:5px;text-align:center;font-size:0.65rem;font-weight:900;">⏭️ PULOU (manteve nível ${p.levelIndex + 1})</div>` : ""}
        ${p.status === "stopped" ? `<div style="background:rgba(251,191,36,0.25);border:1px solid #fbbf24;border-radius:7px;padding:5px;text-align:center;font-size:0.65rem;font-weight:900;">🛑 PAROU COM ${U.formatBRL(p.payoutReal || 0)}</div>` : ""}
      `;
    }

    return `
      ${expanded ? "" : `<div class="phone-notch"></div>`}
      <div class="phone-screen" style="${expanded ? "min-height:auto;font-size:0.84rem;" : ""}">
        <div class="flex items-center justify-between gap-1">
          <div class="flex items-center gap-1 fw-800" style="font-size:${expanded ? "0.86rem" : "0.68rem"};min-width:0;">
            ${U.renderAvatarHtml(p, slot, expanded ? 56 : 40)}
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              <span class="online-dot ${online ? "on" : ""}"></span> ${U.escapeHtml(p.name)}
            </span>
          </div>
          ${expanded ? "" : `<button type="button" class="mini-pill" style="cursor:pointer;color:#fde047;border-color:#fbbf24;" onclick="window.__zoomMirror('${slot}')">⤢ AMPLIAR</button>`}
        </div>
        <span class="badge ${st.cls}" style="align-self:flex-start;font-size:0.55rem;">${st.text}</span>
        <div class="mirror-money">
          <div>GANHOU<strong>${U.formatBRL(isPlayerActiveForGame(p) ? snap.conqueredReal : (p.payoutReal || 0))}</strong></div>
          <div>PARAR<strong>${U.formatBRL(snap.stopReal)}</strong></div>
          <div>ERRAR<strong style="color:#fca5a5;">${snap.isMillion ? "R$ 0" : U.formatBRL(snap.wrongReal)}</strong></div>
        </div>
        ${bodyHtml}
        <div class="mirror-lifelines" style="margin-top:auto;">
          <span class="mini-pill">N${U.getPlayerStats(p, room).currentLevel}/16</span>
          <span class="mini-pill">⏭️ ${p.skipsLeft}/${U.getPlayerStats(p, room).skipsTotal}</span>
          <span class="mini-pill ${p.cardsUsed ? "used" : ""}">🃏${(p.cardUsedValue || p.cardDrawn) ? ` [${p.cardUsedValue || p.cardDrawn}]` : " Cartas"}</span>
          <span class="mini-pill ${p.virtualUsed ? "used" : ""}">🔎${p.virtualUsedRound ? ` R${p.virtualUsedRound}` : " 1:30"}</span>
        </div>
      </div>
    `;
  }

  function renderMirrors() {
    const f1 = document.getElementById("mirror-frame-p1");
    const f2 = document.getElementById("mirror-frame-p2");
    if (f1) f1.innerHTML = buildMirrorHTML("p1", false);
    if (f2) f2.innerHTML = buildMirrorHTML("p2", false);
    if (zoomSlot && document.getElementById("modal-mirror-zoom").classList.contains("open")) {
      document.getElementById("zoom-body").innerHTML = buildMirrorHTML(zoomSlot, true);
    }
  }

  window.__zoomMirror = function (slot) {
    zoomSlot = slot;
    document.getElementById("zoom-title").textContent = `ESPELHO — ${(players[slot] && players[slot].name) || slot.toUpperCase()}`;
    document.getElementById("zoom-body").innerHTML = buildMirrorHTML(slot, true);
    document.getElementById("modal-mirror-zoom").classList.add("open");
  };
  document.getElementById("btn-close-zoom").addEventListener("click", () => {
    zoomSlot = null;
    document.getElementById("modal-mirror-zoom").classList.remove("open");
  });

  // ---------------- CRUD BANCO DE PERGUNTAS ----------------
  document.querySelectorAll("#q-phase-tabs .phase-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      qFilterPhase = Number(btn.dataset.phase);
      document.querySelectorAll("#q-phase-tabs .phase-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderQuestions();
    });
  });

  document.getElementById("q-search-input").addEventListener("input", (e) => {
    qSearchTerm = e.target.value.trim().toLowerCase();
    renderQuestions();
  });

  const sampleCount = Array.isArray(window.SAMPLE_QUESTIONS) ? window.SAMPLE_QUESTIONS.length : 0;
  const seedBtnEl = document.getElementById("btn-seed-samples");
  if (seedBtnEl) seedBtnEl.textContent = `✨ +${sampleCount} PADRÃO`;

  function getFilteredQuestions() {
    let filtered = questions.slice();
    if (qFilterPhase > 0) filtered = filtered.filter((q) => Number(q.phase) === qFilterPhase);
    if (qSearchTerm) {
      filtered = filtered.filter((q) =>
        (q.text || "").toLowerCase().includes(qSearchTerm) ||
        (q.category || "").toLowerCase().includes(qSearchTerm) ||
        (q.options || []).some((o) => String(o).toLowerCase().includes(qSearchTerm))
      );
    }
    return filtered;
  }

  function updateBulkBar() {
    const n = selectedQuestionIds.size;
    const btnDel = document.getElementById("btn-delete-selected");
    const btnClr = document.getElementById("btn-clear-selection");
    if (btnDel) {
      btnDel.classList.toggle("hidden", n === 0);
      btnDel.textContent = `🗑️ EXCLUIR (${n})`;
    }
    if (btnClr) btnClr.classList.toggle("hidden", n === 0);
  }

  function renderMasterBankCard() {
    const card = document.getElementById("master-bank-card");
    const badge = document.getElementById("master-bank-badge");
    const statusEl = document.getElementById("master-bank-status");
    const countsEl = document.getElementById("q-phase-counts");
    const btnLoad = document.getElementById("btn-load-master");
    const btnClear = document.getElementById("btn-clear-master");
    if (!card || !badge || !statusEl || !countsEl) return;

    const phCounts = [1, 2, 3, 4].map((ph) => questions.filter((q) => Number(q.phase) === ph).length);
    countsEl.innerHTML = phCounts.map((cnt, i) => `
      <div class="phase-count-pill ${cnt === 0 ? "empty" : ""}">
        <span>FASE ${i + 1}</span>
        <strong>${cnt}</strong>
      </div>
    `).join("");

    const hasMaster = Boolean(masterBank && masterBank.meta && masterBank.meta.exists);
    if (btnLoad) btnLoad.disabled = !hasMaster;
    if (btnClear) btnClear.disabled = !hasMaster;

    if (!hasMaster) {
      card.className = "card master-bank-card unset mb-2";
      badge.className = "badge badge-info";
      badge.textContent = "NÃO GRAVADO";
      statusEl.innerHTML = `Atualmente o app carrega as <strong>${sampleCount} perguntas padrão</strong> do arquivo <code>sample-questions.js</code> em salas novas. Faça upload, junte com as padrão, exclua o que não quiser e clique em <strong>GRAVAR ESTAS PERGUNTAS NO APP</strong>.`;
      return;
    }

    const currSig = computeBankSignature(questions);
    const savedSig = masterBank.meta.signature || "";
    const savedCount = masterBank.meta.count || (masterBank.questions || []).length;
    const savedDate = masterBank.meta.savedAt ? new Date(masterBank.meta.savedAt).toLocaleString("pt-BR") : "";

    if (currSig === savedSig) {
      card.className = "card master-bank-card mb-2";
      badge.className = "badge badge-success";
      badge.textContent = "✓ GRAVADO NO APP";
      statusEl.innerHTML = `<strong>Somente estas ${savedCount} perguntas</strong> serão carregadas ao iniciar o app ou abrir novas salas${savedDate ? ` (gravado em ${U.escapeHtml(savedDate)})` : ""}.`;
    } else {
      card.className = "card master-bank-card dirty mb-2";
      badge.className = "badge badge-warn";
      badge.textContent = "ALTERAÇÕES PENDENTES";
      statusEl.innerHTML = `Lista atual: <strong>${questions.length}</strong> pergunta(s) • Gravado no app: <strong>${savedCount}</strong>. Clique em <strong>GRAVAR ESTAS PERGUNTAS NO APP</strong> para atualizar o que será carregado ao iniciar.`;
    }
  }

  function renderQuestions() {
    const usedSet = new Set((room && room.usedQuestionIds) || []);
    document.getElementById("q-total-badge").textContent = `${questions.length} PERGUNTA${questions.length === 1 ? "" : "S"}`;

    const filtered = getFilteredQuestions();
    const container = document.getElementById("q-list-container");
    if (filtered.length === 0) {
      container.innerHTML = `<div class="text-center text-dim" style="padding:20px;">Nenhuma pergunta encontrada neste filtro.</div>`;
      updateBulkBar();
      return;
    }

    container.innerHTML = filtered.map((q) => {
      const isUsed = usedSet.has(q.id);
      const isSel = selectedQuestionIds.has(q.id);
      const pm = U.phaseMeta(q.phase);
      const safeId = U.escapeHtml(q.id);
      return `
        <div class="q-item ${isUsed ? "used" : ""} ${isSel ? "selected-del" : ""}">
          <div class="flex items-center justify-between gap-1 flex-wrap">
            <div class="flex gap-1 items-center">
              <input type="checkbox" class="q-select-check" data-qid="${safeId}" ${isSel ? "checked" : ""} aria-label="Selecionar pergunta" />
              <span class="badge badge-gold">${pm.name}</span>
              <span class="badge badge-muted">${U.escapeHtml(q.category || "GERAL")}</span>
              ${isUsed ? `<span class="badge badge-warn">JÁ USADA</span>` : ""}
            </div>
            <div class="flex gap-1">
              <button type="button" class="btn btn-secondary btn-sm" style="min-height:30px;padding:4px 8px;" onclick="window.__editQ('${safeId}')">✏️</button>
              <button type="button" class="btn btn-danger btn-sm" style="min-height:30px;padding:4px 8px;" onclick="window.__delQ('${safeId}')">🗑️</button>
            </div>
          </div>
          <div class="fw-800 mt-1" style="font-size:0.86rem;">${U.escapeHtml(q.text)}</div>
          <div class="q-item-opts">
            ${(q.options || []).map((opt, idx) => `
              <div class="q-item-opt ${idx === Number(q.correctIndex) ? "is-correct" : ""}">
                ${CFG.LETTERS[idx]}) ${U.escapeHtml(opt)}
              </div>
            `).join("")}
          </div>
          ${q.hint ? `<div class="text-dim mt-1" style="font-size:0.7rem;">💡 ${U.escapeHtml(q.hint)}</div>` : ""}
        </div>
      `;
    }).join("");

    container.querySelectorAll(".q-select-check").forEach((chk) => {
      chk.addEventListener("change", (e) => {
        const qid = e.target.dataset.qid;
        if (e.target.checked) selectedQuestionIds.add(qid);
        else selectedQuestionIds.delete(qid);
        e.target.closest(".q-item").classList.toggle("selected-del", e.target.checked);
        updateBulkBar();
      });
    });
    updateBulkBar();
  }

  // Botões do Banco Oficial do App
  document.getElementById("btn-save-master").addEventListener("click", async () => {
    if (questions.length === 0) {
      U.showToast("Adicione pelo menos 1 pergunta antes de gravar no app!", "danger");
      return;
    }
    const phCounts = [1, 2, 3, 4].map((ph) => questions.filter((q) => Number(q.phase) === ph).length);
    const emptyPhases = phCounts.map((c, i) => (c === 0 ? `Fase ${i + 1}` : null)).filter(Boolean);
    const warnEmpty = emptyPhases.length > 0
      ? `<br/><br/><span style="color:#fca5a5;"><strong>Atenção:</strong> ${emptyPhases.join(", ")} está(ão) sem perguntas!</span>`
      : "";

    const ok = await U.confirmDialog({
      title: "💾 GRAVAR BANCO NO APP?",
      message: `As <strong>${questions.length} perguntas atuais</strong> (F1: ${phCounts[0]} • F2: ${phCounts[1]} • F3: ${phCounts[2]} • F4: ${phCounts[3]}) serão gravadas como o <strong>Banco Oficial do App</strong>.<br/><br/>Ao iniciar o app ou criar novas salas, <strong>somente estas perguntas</strong> serão carregadas (substituindo as padrão anteriores).${warnEmpty}`,
      confirmText: "GRAVAR AGORA"
    });
    if (!ok) return;

    const btn = document.getElementById("btn-save-master");
    btn.disabled = true;
    const prevTxt = btn.textContent;
    btn.textContent = "⏳ GRAVANDO...";
    try {
      const cleanList = questions.map(({ id, phase, category, text, options, correctIndex, hint, createdAt }) => ({
        id, phase: Number(phase), category: category || "GERAL", text, options: options.slice(0, 4), correctIndex: Number(correctIndex), hint: hint || "", createdAt: createdAt || new Date().toISOString()
      }));
      const sig = computeBankSignature(cleanList);
      masterBank = await sync.saveMasterBank(cleanList, sig);
      await sync.updateRoom({
        initializedQuestions: true,
        loadedFromMasterVersion: masterBank.meta.version,
        usedQuestionIds: pruneUsedIds(cleanList)
      });
      renderMasterBankCard();
      if (studyMeta && studyMeta.enabled && studyMeta.hasPack && studyMeta.signature !== sig) {
        U.showToast(`Banco Oficial gravado (${cleanList.length})! Atualize também a aba ESTUDO se quiser refletir lá.`, "success", 4800);
      } else {
        U.showToast(`Banco Oficial gravado com ${cleanList.length} perguntas!`, "success", 4000);
      }
    } catch (err) {
      console.error("[saveMasterBank]", err);
      U.showToast("Erro ao gravar Banco Oficial: " + (err.message || err), "danger", 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = prevTxt;
    }
  });

  document.getElementById("btn-load-master").addEventListener("click", async () => {
    if (!masterBank || !masterBank.meta || !masterBank.meta.exists) return;
    const count = (masterBank.questions || []).length;
    const ok = await U.confirmDialog({
      title: "♻️ CARREGAR BANCO GRAVADO?",
      message: `As perguntas desta sala serão <strong>substituídas</strong> pelas <strong>${count} perguntas</strong> do Banco Oficial gravado no app.`,
      confirmText: "CARREGAR",
      danger: true
    });
    if (!ok) return;
    await sync.replaceRoomQuestions(masterBank.questions);
    await sync.updateRoom({ initializedQuestions: true, usedQuestionIds: [], loadedFromMasterVersion: masterBank.meta.version || 0 });
    selectedQuestionIds.clear();
    U.showToast(`Sala atualizada com as ${count} perguntas gravadas!`, "success");
  });

  document.getElementById("btn-clear-master").addEventListener("click", async () => {
    const ok = await U.confirmDialog({
      title: "↩️ VOLTAR AO PADRÃO DO ARQUIVO?",
      message: `Isso remove o Banco Oficial gravado (novas salas voltarão a carregar as <strong>${sampleCount} perguntas</strong> de <code>js/sample-questions.js</code>).<br/>As perguntas desta sala atual não serão apagadas automaticamente.`,
      confirmText: "VOLTAR AO PADRÃO",
      danger: true
    });
    if (!ok) return;
    await sync.clearMasterBank();
    masterBank = null;
    renderMasterBankCard();
    U.showToast("Banco Oficial removido; novas salas usarão sample-questions.js.", "warn", 4000);
  });

  document.getElementById("btn-download-sample-js").addEventListener("click", () => {
    if (questions.length === 0) {
      U.showToast("Não há perguntas para exportar!", "danger");
      return;
    }
    const clean = questions.map(({ id, phase, category, text, options, correctIndex, hint }) => ({
      id, phase: Number(phase), category: category || "GERAL", text, options: options.slice(0, 4), correctIndex: Number(correctIndex), hint: hint || ""
    }));
    const jsOut = [
      "/**",
      ` * BANCO PERSONALIZADO DE ${clean.length} PERGUNTAS (GERADO PELO APP)`,
      " * Substitua o arquivo js/sample-questions.js do projeto por este arquivo",
      " * para embutir somente estas perguntas diretamente no codigo (GitHub Pages / APK).",
      " */",
      `window.SAMPLE_QUESTIONS = ${JSON.stringify(clean, null, 2)};`,
      ""
    ].join("\n");
    const blob = new Blob([jsOut], { type: "application/javascript;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "sample-questions.js";
    a.click();
    URL.revokeObjectURL(a.href);
    U.showToast("sample-questions.js baixado! Substitua em js/sample-questions.js.", "success", 4500);
  });

  // Seleção e Exclusão em lote
  document.getElementById("btn-select-filtered").addEventListener("click", () => {
    getFilteredQuestions().forEach((q) => selectedQuestionIds.add(q.id));
    renderQuestions();
  });
  document.getElementById("btn-clear-selection").addEventListener("click", () => {
    selectedQuestionIds.clear();
    renderQuestions();
  });
  document.getElementById("btn-delete-selected").addEventListener("click", async () => {
    const ids = Array.from(selectedQuestionIds);
    if (ids.length === 0) return;
    const ok = await U.confirmDialog({
      title: `EXCLUIR ${ids.length} PERGUNTA(S)?`,
      message: `As <strong>${ids.length} perguntas selecionadas</strong> serão removidas desta sala.<br/>Depois de terminar a limpeza, clique em <strong>GRAVAR ESTAS PERGUNTAS NO APP</strong>.`,
      confirmText: "EXCLUIR SELECIONADAS",
      danger: true
    });
    if (!ok) return;
    await sync.bulkDeleteQuestions(ids);
    const delSet = new Set(ids);
    const newUsed = (Array.isArray(room && room.usedQuestionIds) ? room.usedQuestionIds : []).filter((x) => !delSet.has(x));
    await sync.updateRoom({ initializedQuestions: true, usedQuestionIds: newUsed });
    selectedQuestionIds.clear();
    U.showToast(`${ids.length} pergunta(s) excluída(s)!`, "info");
  });

  const modalQ = document.getElementById("modal-question");
  document.getElementById("btn-open-q-modal").addEventListener("click", () => {
    document.getElementById("modal-q-title").textContent = "NOVA PERGUNTA";
    document.getElementById("form-question").reset();
    document.getElementById("fq-id").value = "";
    if (qFilterPhase > 0) document.getElementById("fq-phase").value = String(qFilterPhase);
    modalQ.classList.add("open");
  });
  document.getElementById("btn-close-q-modal").addEventListener("click", () => modalQ.classList.remove("open"));

  window.__editQ = function (id) {
    const q = questions.find((item) => item.id === id);
    if (!q) return;
    document.getElementById("modal-q-title").textContent = "EDITAR PERGUNTA";
    document.getElementById("fq-id").value = q.id;
    document.getElementById("fq-phase").value = String(q.phase);
    document.getElementById("fq-cat").value = q.category || "";
    document.getElementById("fq-text").value = q.text || "";
    [0, 1, 2, 3].forEach((i) => { document.getElementById(`fq-opt${i}`).value = (q.options && q.options[i]) || ""; });
    document.getElementById("fq-correct").value = String(q.correctIndex || 0);
    document.getElementById("fq-hint").value = q.hint || "";
    modalQ.classList.add("open");
  };

  window.__delQ = async function (id) {
    const quick = document.getElementById("chk-quick-delete") && document.getElementById("chk-quick-delete").checked;
    if (!quick) {
      const ok = await U.confirmDialog({
        title: "EXCLUIR PERGUNTA?",
        message: "Essa pergunta será removida da lista da sala.",
        confirmText: "EXCLUIR",
        danger: true
      });
      if (!ok) return;
    }
    await sync.deleteQuestion(id);
    selectedQuestionIds.delete(id);
    const newUsed = (Array.isArray(room && room.usedQuestionIds) ? room.usedQuestionIds : []).filter((x) => x !== id);
    await sync.updateRoom({ initializedQuestions: true, usedQuestionIds: newUsed });
    U.showToast("Pergunta excluída!", "info", 1800);
  };

  document.getElementById("form-question").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = {
      id: document.getElementById("fq-id").value || U.uid("q"),
      phase: Number(document.getElementById("fq-phase").value),
      category: document.getElementById("fq-cat").value.trim().toUpperCase() || "GERAL",
      text: document.getElementById("fq-text").value.trim(),
      options: [0, 1, 2, 3].map((i) => document.getElementById(`fq-opt${i}`).value.trim()),
      correctIndex: Number(document.getElementById("fq-correct").value),
      hint: document.getElementById("fq-hint").value.trim()
    };
    if (!q.text || q.options.some((o) => !o)) {
      U.showToast("Preencha o enunciado e as 4 alternativas!", "danger");
      return;
    }
    await sync.saveQuestion(q);
    await sync.updateRoom({ initializedQuestions: true });
    modalQ.classList.remove("open");
    U.showToast("Pergunta salva com sucesso!", "success");
  });

  // Importar / Exportar JSON
  const modalImport = document.getElementById("modal-import");
  document.getElementById("btn-open-import").addEventListener("click", () => modalImport.classList.add("open"));
  document.getElementById("btn-close-import").addEventListener("click", () => modalImport.classList.remove("open"));
  document.getElementById("import-file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { document.getElementById("import-json-text").value = String(reader.result || ""); };
    reader.readAsText(file, "utf-8");
  });

  document.getElementById("btn-confirm-import").addEventListener("click", async () => {
    try {
      const parsed = JSON.parse(document.getElementById("import-json-text").value.trim());
      if (!Array.isArray(parsed)) throw new Error("O JSON precisa ser uma lista (array).");
      const valid = [];
      parsed.forEach((item) => {
        if (!item || !item.text || !Array.isArray(item.options) || item.options.length !== 4) return;
        const phase = Number(item.phase);
        const ci = Number(item.correctIndex);
        if (phase < 1 || phase > 4 || ci < 0 || ci > 3) return;
        valid.push({
          id: item.id || U.uid("q"),
          phase,
          category: String(item.category || "GERAL").toUpperCase(),
          text: String(item.text).trim(),
          options: item.options.map((o) => String(o).trim()),
          correctIndex: ci,
          hint: item.hint ? String(item.hint).trim() : ""
        });
      });
      if (valid.length === 0) throw new Error("Nenhuma pergunta válida encontrada.");
      const modeEl = document.querySelector('input[name="import-mode"]:checked');
      const importMode = modeEl ? modeEl.value : "merge";
      if (importMode === "replace") {
        await sync.replaceRoomQuestions(valid);
        await sync.updateRoom({ initializedQuestions: true, usedQuestionIds: [] });
        U.showToast(`Lista substituída por ${valid.length} pergunta(s)! Clique em GRAVAR NO APP quando concluir.`, "success", 4000);
      } else {
        await sync.bulkSaveQuestions(valid);
        await sync.updateRoom({ initializedQuestions: true });
        U.showToast(`${valid.length} pergunta(s) adicionada(s)! Exclua o que não quiser e clique em GRAVAR NO APP.`, "success", 4000);
      }
      modalImport.classList.remove("open");
      document.getElementById("import-json-text").value = "";
    } catch (err) {
      U.showToast("Erro no JSON: " + err.message, "danger", 4000);
    }
  });

  document.getElementById("btn-export-q").addEventListener("click", () => {
    const clean = questions.map(({ id, phase, category, text, options, correctIndex, hint }) => ({ id, phase, category, text, options, correctIndex, hint: hint || "" }));
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `perguntas-quiz-${roomCode}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    U.showToast("Backup JSON baixado!", "success");
  });

  document.getElementById("btn-reset-used").addEventListener("click", async () => {
    const ok = await U.confirmDialog({
      title: "ZERAR PERGUNTAS USADAS?",
      message: "Todas as perguntas voltarão a ficar disponíveis para sorteio.",
      confirmText: "ZERAR"
    });
    if (!ok) return;
    await sync.updateRoom({ usedQuestionIds: [] });
    U.showToast("Todas as perguntas foram liberadas!", "success");
  });

  document.getElementById("btn-seed-samples").addEventListener("click", async () => {
    if (!Array.isArray(window.SAMPLE_QUESTIONS)) return;
    await sync.bulkSaveQuestions(window.SAMPLE_QUESTIONS);
    await sync.updateRoom({ initializedQuestions: true });
    U.showToast(`${window.SAMPLE_QUESTIONS.length} perguntas padrão somadas/atualizadas!`, "success");
  });

  // ---------------- CONFIGURAÇÕES ----------------
  const poolInput = document.getElementById("cfg-prize-pool");
  function parseBRLInput(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return null;
    return Number(digits) / 100;
  }
  function formatBRLField(val) {
    if (val === null || val === undefined || val === "") return "";
    const num = Number(val);
    if (!Number.isFinite(num)) return "";
    return U.formatBRL(num);
  }
  poolInput.addEventListener("input", () => {
    const digits = String(poolInput.value || "").replace(/\D/g, "");
    if (!digits) {
      poolInput.value = "";
      document.getElementById("cfg-prize-hint").textContent = "Digite o valor total (ex.: R$ 1.000,00)";
      return;
    }
    const v = Number(digits) / 100;
    poolInput.value = U.formatBRL(v);
    document.getElementById("cfg-prize-hint").textContent = `Até ${U.formatBRL(v / 2)} por participante`;
  });

  function fillSettingsForm() {
    if (!room) return;
    const pool = getRoomPoolTotal();
    document.getElementById("cfg-p1-name").value = (players.p1 && players.p1.name) || "PARTICIPANTE 1";
    document.getElementById("cfg-p2-name").value = (players.p2 && players.p2.name) || "PARTICIPANTE 2";
    document.getElementById("cfg-prize-pool").value = formatBRLField(pool);
    document.getElementById("cfg-prize-hint").textContent = `Até ${U.formatBRL(pool / 2)} por participante`;
    document.getElementById("cfg-max-time").value = room.maxTimeSec || CFG.DEFAULT_MAX_TIME_SEC;
    document.getElementById("cfg-virtual-time").value = room.virtualTimeSec || CFG.DEFAULT_VIRTUAL_HELP_SEC;
    document.getElementById("cfg-skips").value = typeof room.initialSkips === "number" ? room.initialSkips : CFG.DEFAULT_SKIPS;
    const themeSel = document.getElementById("cfg-ui-theme");
    if (themeSel) themeSel.value = room.uiTheme || U.getSavedTheme();
  }

  document.getElementById("btn-save-settings").addEventListener("click", async () => {
    const p1Name = document.getElementById("cfg-p1-name").value.trim().toUpperCase() || "PARTICIPANTE 1";
    const p2Name = document.getElementById("cfg-p2-name").value.trim().toUpperCase() || "PARTICIPANTE 2";
    const parsedPool = parseBRLInput(document.getElementById("cfg-prize-pool").value);
    const prizePoolTotal = (parsedPool && parsedPool >= 2) ? parsedPool : CFG.DEFAULT_PRIZE_POOL_TOTAL;
    const maxTimeSec = Math.max(15, Math.min(180, Number(document.getElementById("cfg-max-time").value) || 60));
    const virtualTimeSec = Math.max(30, Math.min(300, Number(document.getElementById("cfg-virtual-time").value) || 90));
    const initialSkips = Math.max(0, Math.min(5, Number(document.getElementById("cfg-skips").value)));

    const themeSel = document.getElementById("cfg-ui-theme");
    const uiTheme = themeSel ? themeSel.value : "default";
    U.applyTheme(uiTheme);
    await sync.updateRoom({ prizePoolTotal, maxTimeSec, virtualTimeSec, initialSkips, uiTheme });
    await sync.updatePlayer("p1", { name: p1Name });
    await sync.updatePlayer("p2", { name: p2Name });
    U.showToast("Configurações salvas!", "success");
  });

  ["p1", "p2"].forEach((s) => {
    const inp = document.getElementById(`cfg-${s}-photo`);
    const cam = document.getElementById(`cfg-${s}-camera`);
    const btnGal = document.getElementById(`btn-cfg-${s}-gallery`);
    const btnCam = document.getElementById(`btn-cfg-${s}-camera`);
    if (btnGal && inp) btnGal.addEventListener("click", () => { inp.value = ""; inp.click(); });
    if (btnCam && cam) btnCam.addEventListener("click", () => { cam.value = ""; cam.click(); });
    const onSelect = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await U.compressImageFileToDataUrl(file, 240, 0.82);
        await sync.updatePlayer(s, { avatarUrl: dataUrl });
        U.showToast(`Foto de ${s.toUpperCase()} salva!`, "success");
      } catch (err) {
        U.showToast(err.message || "Erro ao enviar foto.", "danger");
      }
    };
    if (inp) inp.addEventListener("change", onSelect);
    if (cam) cam.addEventListener("change", onSelect);
    const clr = document.getElementById(`btn-clear-${s}-photo`);
    if (clr) {
      clr.addEventListener("click", async () => {
        await sync.updatePlayer(s, { avatarUrl: null });
        const f = document.getElementById(`cfg-${s}-photo`);
        if (f) f.value = "";
        U.showToast(`Foto de ${s.toUpperCase()} removida.`, "info");
      });
    }
  });

  async function resetMatch() {
    const ok = await U.confirmDialog({
      title: "ZERAR PARTIDA?",
      message: "P1 e P2 voltarão para <strong>Fase 1 • Nível 1</strong>, com pulos e ajudas restaurados.<br/>O banco de perguntas será mantido.",
      confirmText: "ZERAR PARTIDA",
      danger: true
    });
    if (!ok) return;
    const skips = (room && typeof room.initialSkips === "number") ? room.initialSkips : CFG.DEFAULT_SKIPS;
    const p1Name = (players.p1 && players.p1.name) || "PARTICIPANTE 1";
    const p2Name = (players.p2 && players.p2.name) || "PARTICIPANTE 2";
    saveSecret(null);
    silencedVirtualKeys.clear();
    Sound.stopVirtualAlarm();
    hostAlarmPlaying = false;
    document.getElementById("host-virtual-alarm").classList.add("hidden");

    await sync.updateRoom({
      status: "lobby",
      roundNumber: 0,
      roundId: null,
      sameQuestion: true,
      targetSlots: [],
      startedAt: 0,
      deadlineTs: 0,
      questionsBySlot: null,
      revealedBySlot: null
    });
    await sync.setPlayer("p1", { ...window.createDefaultPlayer("p1", p1Name, skips), connected: players.p1 ? players.p1.connected : false, lastSeen: players.p1 ? players.p1.lastSeen : 0 });
    await sync.setPlayer("p2", { ...window.createDefaultPlayer("p2", p2Name, skips), connected: players.p2 ? players.p2.connected : false, lastSeen: players.p2 ? players.p2.lastSeen : 0 });
    drawModeSel.value = "auto";
    U.showToast("Nova partida pronta!", "success");
  }

  document.getElementById("btn-reset-match").addEventListener("click", resetMatch);

  document.getElementById("btn-clear-all-q").addEventListener("click", async () => {
    const ok = await U.confirmDialog({
      title: "APAGAR TODAS AS PERGUNTAS?",
      message: "Esta ação exclui todo o banco de perguntas desta sala. Recomendamos exportar um backup antes.",
      confirmText: "APAGAR TUDO",
      danger: true
    });
    if (!ok) return;
    await sync.clearAllQuestions();
    await sync.updateRoom({ usedQuestionIds: [], initializedQuestions: true });
    U.showToast("Banco de perguntas limpo.", "warn");
  });

  function renderCfgLadder() {
    const tbody = document.getElementById("cfg-ladder-tbody");
    if (!tbody || !room) return;
    const poolTotal = getRoomPoolTotal();
    tbody.innerHTML = CFG.PRIZE_LADDER.map((step, idx) => {
      const snap = window.getPrizeSnapshot(idx, poolTotal);
      return `
        <tr class="${snap.isMillion ? "million-row" : ""}">
          <td>F${step.phase} (${step.level})</td>
          <td>${U.formatGamePrize(step.game)}</td>
          <td class="text-gold fw-800">${U.formatBRL(snap.questionReal)}</td>
          <td class="${snap.isMillion ? "text-red fw-800" : ""}">${snap.isMillion ? "PERDE TUDO" : U.formatBRL(snap.wrongReal)}</td>
        </tr>
      `;
    }).join("");
  }

  // ---------------- ABA ESTUDO (PRAZO PRÉ-JOGO) ----------------
  function fillStudyFormIfNeeded() {
    const dlInput = document.getElementById("st-cfg-deadline");
    if (!dlInput) return;
    studyFormInitialized = true;
    if (studyMeta && studyMeta.exists) {
      document.getElementById("st-cfg-enabled").checked = Boolean(studyMeta.enabled);
      dlInput.value = studyMeta.deadlineMs > 0 ? U.toDatetimeLocalValue(studyMeta.deadlineMs) : "";
      document.getElementById("st-cfg-gamedate").value = studyMeta.gameDateMs > 0 ? U.toDatetimeLocalValue(studyMeta.gameDateMs) : "";
      document.getElementById("st-cfg-show-answers").checked = studyMeta.showAnswers !== false;
      document.getElementById("st-cfg-show-hints").checked = Boolean(studyMeta.showHints);
      document.getElementById("st-cfg-message").value = studyMeta.message || "";
    } else if (!dlInput.value) {
      // Sugestão padrão: +3 dias às 20:00
      const def = new Date(Date.now() + 3 * 24 * 3600 * 1000);
      def.setHours(20, 0, 0, 0);
      dlInput.value = U.toDatetimeLocalValue(def.getTime());
    }
  }

  function renderStudyTab() {
    const card = document.getElementById("host-study-status-card");
    const badge = document.getElementById("host-study-badge");
    const txt = document.getElementById("host-study-status-text");
    const cdRow = document.getElementById("host-study-cd-row");
    const cdEl = document.getElementById("host-study-countdown");
    const countPill = document.getElementById("host-study-count-pill");
    const outWarn = document.getElementById("host-study-outdated-warn");
    const btnLock = document.getElementById("btn-lock-study");
    const btnDel = document.getElementById("btn-delete-study");
    if (!card || !badge || !txt) return;

    const hasPack = Boolean(studyMeta && studyMeta.hasPack);
    if (btnLock) btnLock.disabled = !hasPack || !(studyMeta && studyMeta.enabled);
    if (btnDel) btnDel.disabled = !hasPack;

    if (!hasPack) {
      card.className = "card master-bank-card unset mb-2";
      badge.className = "badge badge-info";
      badge.textContent = "NÃO PUBLICADO";
      txt.innerHTML = "Nenhuma cópia de estudo está publicada. Defina a data/horário limite abaixo e clique em <strong>PUBLICAR / ATUALIZAR ESTUDO</strong> para liberar aos participantes.";
      cdRow.classList.add("hidden");
      outWarn.classList.add("hidden");
      return;
    }

    const diff = (studyMeta.deadlineMs || 0) - Date.now();
    const expired = !studyMeta.deadlineMs || diff <= 0;
    countPill.textContent = `${studyMeta.count || 0} PERGUNTAS`;

    if (!studyMeta.enabled) {
      card.className = "card master-bank-card dirty mb-2";
      badge.className = "badge badge-warn";
      badge.textContent = "⏸️ BLOQUEADO";
      txt.innerHTML = `Cópia de estudo publicada com <strong>${studyMeta.count || 0} perguntas</strong>, mas o acesso está <strong>bloqueado manualmente</strong>. Participantes não conseguem ver as perguntas.`;
      cdRow.classList.add("hidden");
    } else if (expired) {
      card.className = "card study-lock-card mb-2";
      badge.className = "badge badge-danger";
      badge.textContent = "🔒 PRAZO ENCERRADO";
      txt.innerHTML = `O prazo encerrou em <strong>${U.escapeHtml(U.formatDateTimeBR(studyMeta.deadlineMs))}</strong>. O servidor do Firebase já bloqueou a leitura para os participantes. Você pode usar <strong>Apagar Cópia Estudo</strong> para limpeza total.`;
      cdRow.classList.add("hidden");
    } else {
      card.className = "card master-bank-card mb-2";
      badge.className = "badge badge-success";
      badge.textContent = "🟢 ESTUDO LIBERADO";
      const ansInfo = studyMeta.showAnswers ? "com gabarito" : "sem gabarito";
      txt.innerHTML = `Disponível até <strong>${U.escapeHtml(U.formatDateTimeBR(studyMeta.deadlineMs))}</strong> (${ansInfo}). Ao zerar, fecha automaticamente no servidor.`;
      cdRow.classList.remove("hidden");
      cdEl.textContent = U.formatCountdownLong(diff);
      delete cdEl.dataset.lockedOnce;
    }

    const currSig = computeBankSignature(questions);
    const outdated = Boolean(hasPack && questions.length > 0 && studyMeta.signature && studyMeta.signature !== currSig);
    outWarn.classList.toggle("hidden", !outdated);
  }

  document.querySelectorAll("[data-add-hours]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hrs = Number(btn.dataset.addHours) || 24;
      const ms = Date.now() + hrs * 3600 * 1000;
      document.getElementById("st-cfg-deadline").value = U.toDatetimeLocalValue(ms);
      U.showToast(`Prazo ajustado para +${hrs >= 24 ? (hrs / 24) + " dia(s)" : hrs + " hora"}.`, "info", 1800);
    });
  });

  document.getElementById("btn-publish-study").addEventListener("click", async () => {
    if (questions.length === 0) {
      U.showToast("Adicione perguntas na aba PERGUNTAS antes de publicar o estudo!", "danger");
      return;
    }
    const enabled = document.getElementById("st-cfg-enabled").checked;
    const dlRaw = document.getElementById("st-cfg-deadline").value;
    const gameRaw = document.getElementById("st-cfg-gamedate").value;
    const showAnswers = document.getElementById("st-cfg-show-answers").checked;
    const showHints = document.getElementById("st-cfg-show-hints").checked;
    const message = document.getElementById("st-cfg-message").value.trim();

    if (!dlRaw) {
      U.showToast("Informe a data e o horário limite para estudo!", "danger");
      return;
    }
    const deadlineMs = new Date(dlRaw).getTime();
    if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) {
      U.showToast("Data/horário limite inválido!", "danger");
      return;
    }
    if (enabled && deadlineMs <= Date.now()) {
      U.showToast("O prazo limite precisa estar no futuro para liberar o estudo!", "danger", 3800);
      return;
    }
    const gameDateMs = gameRaw ? new Date(gameRaw).getTime() : 0;

    const ok = await U.confirmDialog({
      title: "📢 PUBLICAR ÁREA DE ESTUDO?",
      message: `Publicar <strong>${questions.length} perguntas</strong> ${showAnswers ? "<strong>COM gabarito</strong>" : "<strong>SEM gabarito</strong>"}?<br/><br/>• Status: <strong>${enabled ? "LIBERADO" : "SALVO (BLOQUEADO)"}</strong><br/>• Prazo limite: <strong>${U.escapeHtml(U.formatDateTimeBR(deadlineMs))}</strong>${gameDateMs > 0 ? `<br/>• Dia do jogo: <strong>${U.escapeHtml(U.formatDateTimeBR(gameDateMs))}</strong>` : ""}`,
      confirmText: "PUBLICAR AGORA"
    });
    if (!ok) return;

    const btn = document.getElementById("btn-publish-study");
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = "⏳ PUBLICANDO...";
    try {
      const sig = computeBankSignature(questions);
      studyMeta = await sync.publishStudyPack({
        enabled,
        deadlineMs,
        gameDateMs: Number.isFinite(gameDateMs) ? gameDateMs : 0,
        showAnswers,
        showHints,
        message,
        signature: sig
      }, questions);
      renderStudyTab();
      updateStudyWhatsAppLink();
      U.showToast(
        enabled
          ? `Estudo liberado até ${U.formatDateTimeBR(deadlineMs)}!`
          : "Cópia de estudo salva (bloqueada).",
        "success",
        4000
      );
    } catch (err) {
      console.error("[publishStudyPack]", err);
      U.showToast("Erro ao publicar estudo: " + (err.message || err), "danger", 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  document.getElementById("btn-lock-study").addEventListener("click", async () => {
    const ok = await U.confirmDialog({
      title: "🔒 BLOQUEAR ESTUDO AGORA?",
      message: "O acesso dos participantes será <strong>encerrado imediatamente</strong> em todas as telas abertas (mesmo antes da data limite).",
      confirmText: "BLOQUEAR AGORA",
      danger: true
    });
    if (!ok) return;
    await sync.updateStudyMeta({ enabled: false });
    document.getElementById("st-cfg-enabled").checked = false;
    U.showToast("Área de estudo bloqueada imediatamente!", "warn");
  });

  document.getElementById("btn-delete-study").addEventListener("click", async () => {
    const ok = await U.confirmDialog({
      title: "🗑️ APAGAR CÓPIA DE ESTUDO?",
      message: "A cópia das perguntas usada na Área de Estudo será <strong>excluída do servidor</strong>.<br/>Seu Banco Oficial e as perguntas da sala continuam intactos.",
      confirmText: "APAGAR CÓPIA",
      danger: true
    });
    if (!ok) return;
    await sync.deleteStudyPack();
    document.getElementById("st-cfg-enabled").checked = false;
    U.showToast("Cópia de estudo apagada do servidor!", "info", 3500);
  });

  document.getElementById("btn-download-empty-sample-js").addEventListener("click", () => {
    const content = [
      "/**",
      " * ARQUIVO VAZIO (MODO SEGURO PARA GITHUB PAGES)",
      " * Substitua js/sample-questions.js por este arquivo DEPOIS de gravar",
      " * seu Banco Oficial no Firebase, para que ninguem leia perguntas pela URL.",
      " */",
      "window.SAMPLE_QUESTIONS = [];",
      ""
    ].join("\n");
    const blob = new Blob([content], { type: "application/javascript;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "sample-questions.js";
    a.click();
    URL.revokeObjectURL(a.href);
    U.showToast("sample-questions.js vazio baixado!", "success", 3800);
  });
})();
