/**
 * LÓGICA DO APP DO PARTICIPANTE (participante.html?sala=XXX&slot=p1|p2) — v3
 * Exibe painel completo e permanente: Nível (1/16), barra de 16 degraus,
 * valores (valendo / ganho / parar / errar), ajudas disponíveis e utilizadas,
 * estatísticas e histórico expansível, além do timer 60s e Ajuda Virtual 1:30.
 */
(function () {
  const U = window.QuizUtils;
  const CFG = window.QUIZ_CONFIG;
  const Sound = window.QuizSound;
  Sound.setTvOnlyMode(true);
  Sound.setSilentDevice(true);

  const roomCode = U.sanitizeRoomCode(U.getQueryParam("sala") || localStorage.getItem("quiz_last_room") || CFG.DEFAULT_ROOM_CODE);
  const slot = U.getQueryParam("slot") === "p2" ? "p2" : "p1";
  localStorage.setItem("quiz_last_room", roomCode);

  Sound.initMutedKey(`quiz_player_sound_muted_${slot}`, false);

  const sync = window.createSyncEngine(roomCode);

  let room = null;
  let me = null;
  let lastRoundSeen = null;
  let timerInterval = null;
  let lastTickSec = -1;
  let timeUpAlertedRoundId = null;
  let awaitingCardActionId = null;
  let localSelected = null;
  let virtualAlarmNotifiedKey = null;

  document.getElementById("p-top-room").textContent = roomCode;
  document.getElementById("p-top-badge").textContent = slot.toUpperCase();
  document.getElementById("p-top-badge").style.borderColor = slot === "p1" ? "#38bdf8" : "#f59e0b";
  const goStudyBtn = document.getElementById("btn-go-study");
  if (goStudyBtn) {
    goStudyBtn.href = `estudo.html?sala=${encodeURIComponent(roomCode)}&slot=${encodeURIComponent(slot)}`;
  }

  const modeBanner = document.getElementById("mode-banner");
  if (sync.mode === "firebase") {
    modeBanner.className = "mode-banner firebase";
    modeBanner.textContent = `🟢 CONECTADO • ${slot.toUpperCase()} ONLINE`;
  } else {
    modeBanner.className = "mode-banner local";
    modeBanner.textContent = `🟡 MODO TESTE LOCAL • ${slot.toUpperCase()}`;
  }

  document.addEventListener("pointerdown", () => { Sound.unlock(); }, { once: true });

  function sendHeartbeat() {
    if (!me) return;
    sync.updatePlayer(slot, { connected: true, lastSeen: Date.now() }).catch(() => {});
  }
  setInterval(sendHeartbeat, 15000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      sendHeartbeat();
      updateTimers();
    }
  });

  // Editar nome e foto
  const modalName = document.getElementById("modal-name");
  let draftAvatarUrl = null;

  function updateAvatarPreview(url) {
    const box = document.getElementById("avatar-preview-box");
    if (!box) return;
    if (url && /^(https?:\/\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(url)) {
      box.innerHTML = `<img src="${U.escapeHtml(url)}" alt="Foto" />`;
    } else {
      box.innerHTML = `<span class="fw-800 text-gold">${slot.toUpperCase()}</span>`;
    }
  }

  document.getElementById("btn-edit-name").addEventListener("click", () => {
    document.getElementById("input-player-name").value = (me && me.name) || slot.toUpperCase();
    draftAvatarUrl = (me && me.avatarUrl) || null;
    const fileInput = document.getElementById("input-player-photo");
    if (fileInput) fileInput.value = "";
    updateAvatarPreview(draftAvatarUrl);
    modalName.classList.add("open");
  });

  const galleryInput = document.getElementById("input-player-photo");
  const cameraInput = document.getElementById("input-player-camera");

  document.getElementById("btn-pick-gallery").addEventListener("click", () => {
    if (galleryInput) { galleryInput.value = ""; galleryInput.click(); }
  });
  document.getElementById("btn-pick-camera").addEventListener("click", () => {
    if (cameraInput) { cameraInput.value = ""; cameraInput.click(); }
  });

  async function handlePhotoSelection(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      draftAvatarUrl = await U.compressImageFileToDataUrl(file, 240, 0.82);
      updateAvatarPreview(draftAvatarUrl);
      U.showToast("Foto pronta! Clique em SALVAR.", "info", 2200);
    } catch (err) {
      U.showToast(err.message || "Erro ao carregar foto.", "danger");
    }
  }
  galleryInput.addEventListener("change", handlePhotoSelection);
  cameraInput.addEventListener("change", handlePhotoSelection);

  document.getElementById("btn-remove-photo").addEventListener("click", () => {
    draftAvatarUrl = null;
    const fileInput = document.getElementById("input-player-photo");
    if (fileInput) fileInput.value = "";
    updateAvatarPreview(null);
  });

  document.getElementById("btn-cancel-name").addEventListener("click", () => modalName.classList.remove("open"));
  document.getElementById("btn-save-name").addEventListener("click", async () => {
    const newName = document.getElementById("input-player-name").value.trim().toUpperCase() || (slot === "p1" ? "PARTICIPANTE 1" : "PARTICIPANTE 2");
    await sync.updatePlayer(slot, { name: newName, avatarUrl: draftAvatarUrl || null });
    modalName.classList.remove("open");
    U.showToast("Perfil atualizado!", "success");
  });

  function getMyQuestion() {
    if (!room || !room.questionsBySlot) return null;
    return room.questionsBySlot[slot] || null;
  }

  function getMyReveal() {
    if (!room || !room.revealedBySlot) return null;
    return room.revealedBySlot[slot] || null;
  }

  function getPoolTotal() {
    return (room && Number(room.prizePoolTotal) > 0) ? Number(room.prizePoolTotal) : CFG.DEFAULT_PRIZE_POOL_TOTAL;
  }

  function getVirtualDurationSec() {
    return (room && Number(room.virtualTimeSec) > 0) ? Number(room.virtualTimeSec) : CFG.DEFAULT_VIRTUAL_HELP_SEC;
  }

  function getRemainingSec() {
    if (!room || room.status !== "question_active" || room.timerStarted === false || !room.deadlineTs) return 0;
    const maxSec = Number(room.maxTimeSec) > 0 ? Number(room.maxTimeSec) : CFG.DEFAULT_MAX_TIME_SEC;
    return Math.max(0, Math.min(maxSec, (room.deadlineTs - Date.now()) / 1000));
  }

  function isFinished() {
    return me && ["stopped", "wrong", "winner"].includes(me.status);
  }

  // ---------------- LISTENERS ----------------
  sync.subscribeRoom((data) => {
    const prevStatus = room ? room.status : null;
    const prevRound = room ? room.roundId : null;
    const prevTimerStarted = room ? room.timerStarted : false;
    room = data;
    U.applyTheme((room && room.uiTheme) || U.getSavedTheme());

    if (room && room.status === "question_active" && room.roundId !== prevRound) {
      localSelected = null;
      lastTickSec = -1;
      timeUpAlertedRoundId = null;
      Sound.stopVirtualAlarm();
      Sound.play("question");
    }
    if (room && room.status === "question_active" && room.timerStarted && !prevTimerStarted) {
      lastTickSec = -1;
      Sound.play("valendo");
      U.showToast("🔥 VALENDO! Tempo iniciado!", "success", 2200);
    }
    if (room && room.status === "revealed" && prevStatus !== "revealed" && me) {
      Sound.stopVirtualAlarm();
      const myRevNow = room.revealedBySlot && room.revealedBySlot[slot];
      const pickedIdxNow = (typeof me.lockedAnswer === "number") ? me.lockedAnswer : me.selectedIndex;
      const pickedCorrect = myRevNow && typeof myRevNow.correctIndex === "number" && pickedIdxNow === Number(myRevNow.correctIndex);
      if (me.status === "winner") Sound.play("winner");
      else if (me.status === "correct" || pickedCorrect) Sound.play("correct");
      else if (me.status === "wrong" || (typeof pickedIdxNow === "number" && myRevNow && pickedIdxNow !== Number(myRevNow.correctIndex))) Sound.play("wrong");
      if (room.roundId) {
        window.__revealBlinkRoundId = room.roundId;
        window.__revealBlinkExpiresAt = Date.now() + 3000;
        setTimeout(() => {
          window.__revealBlinkRoundId = null;
          window.__revealBlinkExpiresAt = 0;
          render();
        }, 3050);
      }
    }
    render();
    ensureTimerLoop();
  });

  sync.subscribePlayer(slot, async (data) => {
    if (!data) {
      const savedName = slot === "p1" ? "PARTICIPANTE 1" : "PARTICIPANTE 2";
      const initSkips = (room && typeof room.initialSkips === "number") ? room.initialSkips : CFG.DEFAULT_SKIPS;
      await sync.setPlayer(slot, { ...window.createDefaultPlayer(slot, savedName, initSkips), connected: true, lastSeen: Date.now() });
      return;
    }
    const prevCard = me ? me.cardDrawn : null;
    me = data;

    if (lastRoundSeen !== me.roundId) {
      lastRoundSeen = me.roundId;
      localSelected = me.selectedIndex;
    } else if (me.selectedIndex !== undefined) {
      localSelected = me.selectedIndex;
    }

    if (awaitingCardActionId && me.lastHandledActionId === awaitingCardActionId && me.cardDrawn) {
      awaitingCardActionId = null;
      revealCardModal(me.cardDrawn, me.cardSlot);
      Sound.play("card");
    } else if (!prevCard && me.cardDrawn) {
      Sound.play("card");
    }

    if (!me.connected || Date.now() - (me.lastSeen || 0) > 20000) {
      sendHeartbeat();
    }

    render();
    ensureTimerLoop();
  });

  // ---------------- RENDER PAINEL PERMANENTE (AJUDAS, STATS, HISTÓRICO) ----------------
  function renderOverview(snap, stats, shownWonReal) {
    const isFin = isFinished();
    const locked1M = snap.isMillion && !isFin;
    const vSec = getVirtualDurationSec();

    // Cartão Pulos
    const skipCls = locked1M ? "locked-1m" : (stats.skipsLeft <= 0 ? "used" : "");
    const skipState = locked1M ? "BLOQUEADO" : `${stats.skipsLeft} REST.`;
    const skipDetail = locked1M
      ? "Sem pulo no 1M"
      : `${stats.skipsUsed} usado(s) de ${stats.skipsTotal}`;

    // Cartão Cartas
    const cLeftOv = typeof me.cardsLeft === "number" ? me.cardsLeft : (me.cardsUsed ? 0 : 2);
    let cardCls = "";
    let cardState = `${cLeftOv} REST.`;
    let cardDetail = `Elimina 1–3 ou X`;
    if (locked1M) {
      cardCls = "locked-1m";
      cardState = "BLOQUEADA";
      cardDetail = "Sem ajuda no 1M";
    } else if (cLeftOv <= 0) {
      cardCls = "used";
      cardState = "0 REST.";
      cardDetail = "Esgotada";
    } else {
      cardDetail = `${2 - cLeftOv} usada(s) de 2`;
    }

    // Cartão Ajuda Virtual
    let virtCls = "";
    let virtState = "DISPONÍVEL";
    let virtDetail = `Pesquisa ${U.formatMMSS(vSec)}`;
    const isVirtRunning = Boolean(me.virtualActive && !me.virtualDismissed && me.virtualTimerEndTs > 0 && !isFin);
    if (isVirtRunning) {
      const remStr = U.formatMMSS((me.virtualTimerEndTs - Date.now()) / 1000);
      virtCls = "active-now";
      virtState = `<span id="p-hsc-vtimer">${remStr}</span>`;
      virtDetail = "Pesquisando agora";
    } else if (me.virtualUsed) {
      virtCls = "used";
      virtState = "USADA";
      virtDetail = stats.virtualRound ? `Usada na R${stats.virtualRound}` : "Já utilizada";
    } else if (locked1M) {
      virtCls = "locked-1m";
      virtState = "BLOQUEADA";
      virtDetail = "Sem ajuda no 1M";
    }

    document.getElementById("p-helps-status-grid").innerHTML = `
      <div class="help-status-card ${skipCls}">
        <span class="hsc-icon">⏭️</span>
        <span class="hsc-name">PULOS</span>
        <span class="hsc-state">${skipState}</span>
        <span class="hsc-detail">${skipDetail}</span>
      </div>
      <div class="help-status-card ${cardCls}">
        <span class="hsc-icon">🃏</span>
        <span class="hsc-name">CARTAS</span>
        <span class="hsc-state">${cardState}</span>
        <span class="hsc-detail">${cardDetail}</span>
      </div>
      <div class="help-status-card ${virtCls}">
        <span class="hsc-icon">🔎</span>
        <span class="hsc-name">VIRTUAL</span>
        <span class="hsc-state">${virtState}</span>
        <span class="hsc-detail">${virtDetail}</span>
      </div>
    `;

    document.getElementById("p-stats-strip").innerHTML = `
      <div class="stat-chip">
        <div class="stat-chip-val text-green">${stats.correctCount}</div>
        <div class="stat-chip-lbl">Acertos</div>
      </div>
      <div class="stat-chip">
        <div class="stat-chip-val text-blue">${stats.skipsUsed}</div>
        <div class="stat-chip-lbl">Pulos Feitos</div>
      </div>
      <div class="stat-chip">
        <div class="stat-chip-val">${stats.roundsPlayed}</div>
        <div class="stat-chip-lbl">Rodadas</div>
      </div>
      <div class="stat-chip">
        <div class="stat-chip-val text-gold">${U.formatBRL(shownWonReal)}</div>
        <div class="stat-chip-lbl">${isFin ? "Final" : "Garantido"}</div>
      </div>
    `;

    const hist = stats.history.slice().reverse();
    document.getElementById("p-history-summary").textContent =
      `📜 VER MEU HISTÓRICO (${hist.length} ${hist.length === 1 ? "JOGADA" : "JOGADAS"})`;

    const hList = document.getElementById("p-history-list");
    if (hist.length === 0) {
      hList.innerHTML = `<div class="text-dim text-center" style="font-size:0.7rem;padding:6px;">Nenhuma pergunta respondida ainda.</div>`;
    } else {
      hList.innerHTML = hist.map((item) => {
        let icon = "❓", lbl = "—", color = "var(--text-muted)";
        if (item.result === "winner") { icon = "🏆"; lbl = `Venceu (${item.answer || ""})`; color = "#fde047"; }
        else if (item.result === "correct") { icon = "✅"; lbl = `Acertou (${item.answer || ""})`; color = "#86efac"; }
        else if (item.result === "skipped") { icon = "⏭️"; lbl = "Pulou (manteve nível)"; color = "#fcd34d"; }
        else if (item.result === "stopped") { icon = "🛑"; lbl = "Parou"; color = "#fde68a"; }
        else { icon = "❌"; lbl = item.answer ? `Errou (${item.answer})` : "Errou"; color = "#fca5a5"; }

        const lvlTxt = item.level ? ` • N${item.level}` : "";
        return `
          <div class="history-item">
            <span style="font-size:0.95rem;flex-shrink:0;">${icon}</span>
            <div class="flex-1" style="min-width:0;">
              <div style="font-weight:800;color:${color};">R${item.round || "?"} • F${item.phase || "?"}${lvlTxt} — ${U.escapeHtml(lbl)}</div>
              <div class="text-dim" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${U.escapeHtml(item.q || "")}</div>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  // ---------------- RENDER PRINCIPAL ----------------
  function render() {
    if (!room || !me) return;
    const poolTotal = getPoolTotal();
    const snap = window.getPrizeSnapshot(me.levelIndex, poolTotal);
    const stats = U.getPlayerStats(me, room);
    const timerRunning = room.status === "question_active" && room.timerStarted !== false && room.deadlineTs > 0;
    const isTimeUp = timerRunning && getRemainingSec() <= 0;

    // Header + Foto (sincronizada com apresentador e TV)
    const hdrBrand = document.querySelector(".topbar-brand");
    if (hdrBrand) {
      const existingBadge = hdrBrand.querySelector("#p-top-badge");
      const newBadgeHtml = U.renderAvatarHtml(me, slot, 48, "").replace('class="player-avatar ', 'id="p-top-badge" class="player-avatar ');
      if (existingBadge) {
        existingBadge.outerHTML = newBadgeHtml;
      }
      const badgeEl = document.getElementById("p-top-badge");
      if (badgeEl) badgeEl.style.borderColor = slot === "p1" ? "#38bdf8" : "#f59e0b";
    }
    const heroAv = document.getElementById("p-hero-avatar");
    if (heroAv) {
      heroAv.innerHTML = U.renderAvatarHtml(me, slot, 72, "tv-avatar");
    }
    document.getElementById("p-top-name").textContent = me.name;
    document.getElementById("p-top-phase").textContent = snap.isWinner
      ? "CAMPEÃO • 16/16"
      : `FASE ${snap.phase} • N${stats.currentLevel}/${stats.totalLevels}`;

    // Painel de Nível Hero + Barra de 16 níveis
    const levelTitle = document.getElementById("p-level-title");
    const levelSub = document.getElementById("p-level-sub");
    if (snap.isWinner) {
      levelTitle.textContent = `🏆 CAMPEÃO • ${stats.totalLevels} / ${stats.totalLevels}`;
      levelSub.textContent = `Você concluiu todas as 4 fases e conquistou o prêmio máximo!`;
    } else if (snap.isMillion) {
      levelTitle.textContent = `🔥 NÍVEL ${stats.currentLevel} / ${stats.totalLevels} • PERGUNTA DO MILHÃO!`;
      levelSub.textContent = `${stats.conqueredCount} vencidas • Valendo ${U.formatBRL(snap.questionReal)} (sem pulo e sem ajudas)`;
    } else {
      levelTitle.textContent = `🎯 NÍVEL ${stats.currentLevel} / ${stats.totalLevels} • FASE ${snap.phase}`;
      levelSub.textContent = `${stats.conqueredCount} de ${stats.totalLevels} vencidas • Próximo alvo: ${U.formatBRL(snap.questionReal)} (${U.formatGamePrize(snap.questionGame)})`;
    }
    document.getElementById("p-ladder-bar").innerHTML = U.buildLadderBarHtml(me.levelIndex, snap.isWinner, false);

    // Painel financeiro
    const st = U.statusLabel(me.status, localSelected, isTimeUp);
    const stBadge = document.getElementById("p-status-badge");
    stBadge.textContent = st.text;
    stBadge.className = `badge ${st.cls}`;

    document.getElementById("p-valendo-real").textContent = snap.isWinner ? U.formatBRL(snap.maxPerPlayer) : U.formatBRL(snap.questionReal);
    document.getElementById("p-valendo-game").textContent = `(${U.formatGamePrize(snap.questionGame)})`;

    const shownWonGame = isFinished() ? (me.payoutGame || 0) : snap.conqueredGame;
    const shownWonReal = isFinished() ? (me.payoutReal || 0) : snap.conqueredReal;

    document.getElementById("p-won-real").textContent = U.formatBRL(shownWonReal);
    document.getElementById("p-won-game").textContent = U.formatGamePrize(shownWonGame);
    document.getElementById("p-stop-real").textContent = U.formatBRL(snap.stopReal);
    document.getElementById("p-stop-game").textContent = U.formatGamePrize(snap.stopGame);
    document.getElementById("p-wrong-real").textContent = snap.isMillion ? "PERDE TUDO" : U.formatBRL(snap.wrongReal);
    document.getElementById("p-wrong-game").textContent = snap.isMillion ? "R$ 0,00" : U.formatGamePrize(snap.wrongGame);
    document.getElementById("p-pool-caption").textContent =
      `Prêmio máximo individual: ${U.formatBRL(snap.maxPerPlayer)} (total de ${U.formatBRL(poolTotal)} dividido para os 2 participantes)`;

    document.getElementById("p-prize-card").classList.toggle("card-million", snap.isMillion && !isFinished());

    // Renderiza sempre o painel de ajudas utilizadas / estatísticas / histórico
    renderOverview(snap, stats, shownWonReal);

    // Modal Ajuda Virtual (1m30s)
    const modalVirtual = document.getElementById("modal-virtual");
    const myQ = getMyQuestion();
    const shouldShowVirtualModal = Boolean(
      room.status === "question_active" && myQ && me.virtualActive && !me.virtualDismissed && me.virtualTimerEndTs > 0 && !isFinished()
    );
    if (shouldShowVirtualModal) {
      document.getElementById("vm-question-text").textContent = `${myQ.text} (${myQ.options.map((o, i) => CFG.LETTERS[i] + ") " + o).join(" | ")})`;
      document.getElementById("vm-link-google").href = `https://www.google.com/search?q=${encodeURIComponent(myQ.text)}`;
      modalVirtual.classList.add("open");
    } else {
      modalVirtual.classList.remove("open");
      Sound.stopVirtualAlarm();
    }

    const waitView = document.getElementById("p-waiting-view");
    const qView = document.getElementById("p-question-view");
    const revealBanner = document.getElementById("p-reveal-banner");
    const finView = document.getElementById("p-finished-view");

    // Se errou na revelação atual, pisca a alternativa em vermelho por 3s antes de exibir o card final
    const blinkWrongNow = Boolean(
      room.status === "revealed" &&
      me.status === "wrong" &&
      window.__revealBlinkRoundId === room.roundId &&
      Date.now() < (window.__revealBlinkExpiresAt || 0)
    );

    // Fim de jogo individual
    if (isFinished() && !blinkWrongNow) {
      waitView.classList.add("hidden");
      qView.classList.add("hidden");
      revealBanner.classList.add("hidden");
      finView.classList.remove("hidden");

      const isWin = me.status === "winner";
      const isStop = me.status === "stopped";
      finView.className = "result-banner mb-2 " + (isWin || isStop ? "win" : "loss");

      let icon = "🏁", title = "FIM DE JOGO", msg = "";
      if (isWin) {
        icon = "🏆"; title = "PARABÉNS! VOCÊ VENCEU O MILHÃO!";
        msg = `Você acertou todas as perguntas e conquistou ${U.formatBRL(me.payoutReal || 0)} (sua parte do prêmio total de ${U.formatBRL(poolTotal)})!`;
      } else if (isStop) {
        icon = "🛑"; title = "VOCÊ PAROU E GARANTIU SEU PRÊMIO!";
        msg = "Boa estratégia! Você leva o valor já conquistado.";
      } else if (me.finishedReason === "wrong_million") {
        icon = "💔"; title = "QUE PENA! PERGUNTA DE 1 MILHÃO!";
        msg = "Na última pergunta, quem erra perde tudo.";
      } else {
        icon = "❌"; title = "RESPOSTA ERRADA!";
        msg = "Você leva metade do valor já conquistado até aqui.";
      }

      const myRev = getMyReveal();
      finView.innerHTML = `
        <div style="font-size:3rem;">${icon}</div>
        <h2 style="margin:6px 0 0;font-size:1.18rem;text-transform:uppercase;">${title}</h2>
        <div class="result-value">${U.formatBRL(me.payoutReal || 0)}</div>
        <div class="text-muted" style="font-size:0.78rem;">Referência do jogo: ${U.formatGamePrize(me.payoutGame || 0)}</div>
        <p class="mt-2" style="font-size:0.86rem;margin-bottom:0;">${msg}</p>
        ${myRev && myQ && !isStop ? `
          <div class="card-soft mt-2" style="font-size:0.8rem;">
            Gabarito da sua pergunta: <strong class="text-green">${CFG.LETTERS[myRev.correctIndex]}) ${U.escapeHtml(myQ.options[myRev.correctIndex])}</strong>
          </div>
        ` : ""}
      `;
      return;
    }

    finView.classList.add("hidden");

    const isTargeted = myQ && Array.isArray(room.targetSlots) && room.targetSlots.includes(slot);
    if (!isTargeted || room.status === "lobby") {
      waitView.classList.remove("hidden");
      qView.classList.add("hidden");
      revealBanner.classList.add("hidden");
      document.getElementById("p-waiting-msg").textContent =
        me.status === "skipped"
          ? `Você pulou a pergunta anterior e continua no Nível ${stats.currentLevel} (${U.formatBRL(snap.questionReal)})! Na próxima rodada, receberá uma pergunta do seu nível.`
          : `O apresentador irá sortear a pergunta do Nível ${stats.currentLevel} (${U.formatBRL(snap.questionReal)}). Você terá 60 segundos para pensar e depois responder!`;
      return;
    }

    waitView.classList.add("hidden");
    qView.classList.remove("hidden");

    const myRev = getMyReveal();
    const isRevealed = room.status === "revealed" && myRev;
    const isLocked = ["answered", "skipped"].includes(me.status);
    const canAnswer = timerRunning && !isLocked;
    const cardsLeft = typeof me.cardsLeft === "number" ? me.cardsLeft : (me.cardsUsed ? 0 : 2);
    const helpAlreadyUsedRound = Boolean(me.helpUsedThisRound);
    const canUseHelps = canAnswer && !snap.isMillion && !helpAlreadyUsedRound;

    const pm = U.phaseMeta(myQ.phase);
    document.getElementById("p-q-phase-badge").textContent = `${pm.name} • N${myQ.levelIndex + 1}/16 (${U.formatBRL(snap.questionReal)})`;
    document.getElementById("p-q-cat").textContent = myQ.category || "GERAL";
    document.getElementById("p-q-text").textContent = myQ.text;
    const waitingValendo = room.status === "question_active" && room.timerStarted === false;
    document.getElementById("p-timer-label").textContent = isRevealed ? "ENCERRADA" : (waitingValendo ? "AGUARDANDO VALENDO" : (isTimeUp ? "RESPONDA AGORA!" : "TEMPO P/ PENSAR"));

    const timeupBannerEl = document.getElementById("p-timeup-banner");
    const showTimeUp = timerRunning && isTimeUp && !isRevealed && !isLocked;
    timeupBannerEl.classList.toggle("hidden", !showTimeUp);
    if (showTimeUp) {
      const helpRem = Math.max(0, Math.ceil(((room.deadlineTs + 20000) - Date.now()) / 1000));
      timeupBannerEl.textContent = helpRem > 0
        ? `⏰ TEMPO ESGOTADO! Você tem ${helpRem}s extras para pedir ajuda (se disponível), responder ou parar.`
        : `⏰ TEMPO EXTRA DE AJUDA ESGOTADO! Decida agora se responde ou pára.`;
    }

    const elim = Array.isArray(me.eliminatedOptions) ? me.eliminatedOptions : [];
    const optContainer = document.getElementById("p-options-list");
    optContainer.innerHTML = myQ.options.map((opt, idx) => {
      const isElim = elim.includes(idx);
      const isSel = !isRevealed && (isLocked ? me.lockedAnswer === idx : localSelected === idx);
      let cls = "option-btn";
      const previewRight = (myQ && typeof myQ.correctIndex === "number") ? myQ.correctIndex : null;
      if (isElim) cls += " eliminated";
      else if (isRevealed) {
        const blinkActive = window.__revealBlinkRoundId === room.roundId && Date.now() < (window.__revealBlinkExpiresAt || 0);
        const pickedIdx = (typeof me.lockedAnswer === "number") ? me.lockedAnswer : me.selectedIndex;
        if (idx === myRev.correctIndex) {
          cls += " correct";
          if (blinkActive && pickedIdx === idx) cls += " reveal-blink-correct";
        } else if (pickedIdx === idx && idx !== myRev.correctIndex) {
          cls += " wrong";
          if (blinkActive || blinkWrongNow) cls += " reveal-blink-wrong";
        }
      } else if (isSel && previewRight !== null) {
        cls += (idx === previewRight) ? " correct" : " wrong";
      } else if (isSel) {
        cls += " selected";
      }
      return `
        <button type="button" class="${cls}" data-idx="${idx}" ${(!canAnswer || isElim) ? "disabled" : ""}>
          <span class="option-letter">${CFG.LETTERS[idx]}</span>
          <span class="option-text">${U.escapeHtml(opt)}</span>
        </button>
      `;
    }).join("");

    optContainer.querySelectorAll(".option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canAnswer) return;
        const idx = Number(btn.dataset.idx);
        if (elim.includes(idx)) return;
        Sound.unlock();
        Sound.play("select");
        localSelected = idx;
        render();
        sync.updatePlayer(slot, { selectedIndex: idx, status: "answering" }).catch(() => {});
      });
    });

    const cardRes = document.getElementById("p-card-result-banner");
    if (me.cardDrawn) {
      cardRes.classList.remove("hidden");
      cardRes.innerHTML = me.cardDrawn === "X"
        ? `🃏 <strong>CARTA [X]</strong> — Nenhuma resposta errada foi eliminada!`
        : `🃏 <strong>CARTA [${me.cardDrawn}]</strong> — ${me.cardDrawn} resposta(s) errada(s) eliminada(s)!`;
    } else {
      cardRes.classList.add("hidden");
    }

    const vDone = document.getElementById("p-virtual-done-banner");
    if (me.virtualDismissed && room.status === "question_active" && !isLocked) {
      vDone.classList.remove("hidden");
      vDone.innerHTML = `🔎 <strong>Ajuda Virtual utilizada!</strong> Escolha e confirme sua resposta abaixo.`;
    } else {
      vDone.classList.add("hidden");
    }

    document.getElementById("p-million-lock").classList.toggle("hidden", !snap.isMillion);
    document.getElementById("p-million-lock").textContent =
      `⚠️ PERGUNTA DO MILHÃO (ATÉ ${U.formatBRL(snap.maxPerPlayer)}) — SEM PULO E SEM AJUDAS! SE ERRAR, PERDE TUDO!`;

    const btnConfirm = document.getElementById("btn-confirm-answer");
    const canConfirm = canAnswer && localSelected !== null && !elim.includes(localSelected);
    btnConfirm.disabled = !canConfirm;
    btnConfirm.classList.toggle("hidden", isRevealed || isLocked);
    btnConfirm.textContent = localSelected !== null
      ? `✅ CONFIRMAR ALTERNATIVA ${CFG.LETTERS[localSelected]}`
      : (isTimeUp ? "⏰ ESCOLHA UMA ALTERNATIVA PARA RESPONDER" : "SELECIONE UMA ALTERNATIVA");

    const llGrid = document.getElementById("p-lifelines-grid");
    llGrid.classList.toggle("hidden", isRevealed || isLocked);
    document.getElementById("btn-stop").disabled = !canAnswer;

    const btnSkip = document.getElementById("btn-skip");
    document.getElementById("ll-skips-count").textContent = stats.skipsLeft;
    btnSkip.disabled = !canUseHelps || stats.skipsLeft <= 0;
    btnSkip.classList.toggle("hidden", snap.isMillion);

    const btnCards = document.getElementById("btn-cards");
    document.getElementById("ll-cards-label").textContent = cardsLeft > 0 ? `CARTAS (${cardsLeft})` : "USADA";
    btnCards.disabled = !canUseHelps || cardsLeft <= 0;
    btnCards.classList.toggle("hidden", snap.isMillion);

    const vSec = getVirtualDurationSec();
    const btnVirtual = document.getElementById("btn-virtual");
    document.getElementById("ll-virtual-label").textContent = me.virtualUsed ? "USADA" : `VIRTUAL ${U.formatMMSS(vSec)}`;
    btnVirtual.disabled = !canUseHelps || me.virtualUsed;
    btnVirtual.classList.toggle("hidden", snap.isMillion);

    const helpsLockedNote = document.getElementById("p-helps-locked-note");
    helpsLockedNote.classList.toggle("hidden", !(isTimeUp && lockHelpsAfter60 && !snap.isMillion && !isLocked && !isRevealed));

    const lockBanner = document.getElementById("p-locked-banner");
    if (!isRevealed && me.status === "answered") {
      lockBanner.classList.remove("hidden");
      lockBanner.innerHTML = `🔒 RESPOSTA <strong>${CFG.LETTERS[me.lockedAnswer]}</strong> ENVIADA (${me.answeredInSec || "?"}s${me.answeredAfterTime ? " • após os 60s" : ""})! AGUARDANDO REVELAÇÃO...`;
    } else if (!isRevealed && me.status === "skipped") {
      lockBanner.classList.remove("hidden");
      lockBanner.innerHTML = `⏭️ VOCÊ PULOU ESTA PERGUNTA (MANTEVE NÍVEL ${me.levelIndex + 1})! AGUARDANDO O APRESENTADOR...`;
    } else {
      lockBanner.classList.add("hidden");
    }

    if (isRevealed) {
      revealBanner.classList.remove("hidden");
      if (me.status === "correct") {
        revealBanner.className = "result-banner win mb-2";
        revealBanner.innerHTML = `
          <div style="font-size:1.8rem;">🎉</div>
          <div class="fw-800" style="font-size:1.05rem;">VOCÊ ACERTOU!</div>
          <div class="result-value">${U.formatBRL(snap.conqueredReal)}</div>
          <div class="text-muted" style="font-size:0.78rem;">Você avançou para o <strong>Nível ${stats.currentLevel}/${stats.totalLevels}</strong>! Aguardando próximo sorteio...</div>
        `;
      } else if (me.status === "skipped") {
        revealBanner.className = "result-banner mb-2";
        revealBanner.innerHTML = `
          <div class="fw-800">⏭️ PERGUNTA PULADA — NÍVEL ${stats.currentLevel} MANTIDO!</div>
          <div class="text-muted mt-1" style="font-size:0.8rem;">Gabarito da sua pergunta era: <strong class="text-green">${CFG.LETTERS[myRev.correctIndex]}</strong>. Você manteve ${U.formatBRL(snap.conqueredReal)}.</div>
        `;
      } else {
        revealBanner.classList.add("hidden");
      }
    } else {
      revealBanner.classList.add("hidden");
    }
  }

  // ---------------- AÇÕES DO PARTICIPANTE ----------------
  document.getElementById("btn-confirm-answer").addEventListener("click", async () => {
    if (!room || !getMyQuestion() || !me || localSelected === null) return;
    Sound.unlock();
    Sound.stopVirtualAlarm();
    const now = Date.now();
    const elapsedNum = Math.max(0.1, (now - (room.startedAt || now)) / 1000);
    const afterTime = now > (room.deadlineTs || now);

    await sync.updatePlayer(slot, {
      status: "answered",
      selectedIndex: localSelected,
      lockedAnswer: localSelected,
      lockedAt: now,
      answeredInSec: elapsedNum.toFixed(1),
      answeredAfterTime: afterTime,
      virtualActive: false
    });
    Sound.play("lock");
    U.showToast(`Resposta ${CFG.LETTERS[localSelected]} enviada!`, "success");
  });

  document.getElementById("btn-stop").addEventListener("click", async () => {
    if (!room || !me) return;
    const snap = window.getPrizeSnapshot(me.levelIndex, getPoolTotal());
    const ok = await U.confirmDialog({
      title: "🛑 PARAR O JOGO?",
      message: `Você garante o prêmio de<br/><strong style="font-size:1.4rem;color:#fbbf24;">${U.formatBRL(snap.stopReal)}</strong><br/><span style="font-size:0.75rem;color:#cbd5e1;">(${U.formatGamePrize(snap.stopGame)} no jogo)</span><br/><br/>Deseja parar agora?`,
      confirmText: "SIM, QUERO PARAR",
      danger: true
    });
    if (!ok) return;
    Sound.stopVirtualAlarm();
    Sound.play("stop");
    const hist = Array.isArray(me.history) ? me.history.slice() : [];
    const myQ = getMyQuestion();
    if (myQ && room.status === "question_active") {
      hist.push({ round: room.roundNumber || 1, phase: myQ.phase, level: me.levelIndex + 1, q: myQ.text, result: "stopped" });
    }
    await sync.updatePlayer(slot, {
      status: "stopped",
      payoutGame: snap.stopGame,
      payoutReal: snap.stopReal,
      finishedReason: "stopped",
      lockedAnswer: null,
      virtualActive: false,
      history: hist
    });
  });

  document.getElementById("btn-skip").addEventListener("click", async () => {
    if (!room || !me || me.skipsLeft <= 0 || me.levelIndex >= 15) return;
    const ok = await U.confirmDialog({
      title: "⏭️ PULAR PERGUNTA?",
      message: `Você ainda tem <strong>${me.skipsLeft}</strong> pulo(s).<br/>Você continua no <strong>mesmo nível (Nível ${me.levelIndex + 1})</strong> e o jogo sorteará uma nova pergunta para seu nível na próxima rodada.`,
      confirmText: "SIM, PULAR"
    });
    if (!ok) return;
    const stats = U.getPlayerStats(me, room);
    await sync.updatePlayer(slot, {
      status: "skipped",
      skipsLeft: Math.max(0, me.skipsLeft - 1),
      skipsUsedCount: stats.skipsUsed + 1,
      selectedIndex: null,
      lockedAnswer: null,
      virtualActive: false
    });
    U.showToast("Pergunta pulada! Mesmo nível mantido.", "warn");
  });

  const modalCards = document.getElementById("modal-cards");
  document.getElementById("btn-cards").addEventListener("click", () => {
    const cLeft = typeof (me && me.cardsLeft) === "number" ? me.cardsLeft : (me && me.cardsUsed ? 0 : 2);
    if (!me || cLeft <= 0 || me.helpUsedThisRound || me.levelIndex >= 15) return;
    document.querySelectorAll("#cards-deck-grid .playing-card").forEach((c) => {
      c.disabled = false;
      c.className = "playing-card";
      c.innerHTML = "?";
    });
    document.getElementById("cards-modal-desc").innerHTML =
      `Escolha <strong>1 das 4 cartas</strong> abaixo!<br/>• <strong>1, 2 ou 3:</strong> elimina o mesmo número de respostas erradas.<br/>• <strong>X:</strong> nenhuma resposta é eliminada.`;
    modalCards.classList.add("open");
  });

  document.getElementById("btn-close-cards").addEventListener("click", () => modalCards.classList.remove("open"));

  document.querySelectorAll("#cards-deck-grid .playing-card").forEach((cardBtn) => {
    cardBtn.addEventListener("click", async () => {
      const cLeft = typeof (me && me.cardsLeft) === "number" ? me.cardsLeft : (me && me.cardsUsed ? 0 : 2);
      if (!me || cLeft <= 0 || me.helpUsedThisRound || awaitingCardActionId) return;
      Sound.unlock();
      const chosenSlot = Number(cardBtn.dataset.slot);
      document.querySelectorAll("#cards-deck-grid .playing-card").forEach((c) => { c.disabled = true; });
      cardBtn.innerHTML = `<span style="font-size:0.85rem;">...</span>`;
      const actionId = U.uid("act");
      awaitingCardActionId = actionId;
      await sync.updatePlayer(slot, {
        pendingAction: { id: actionId, type: "cards", cardSlot: chosenSlot, ts: Date.now() }
      });
    });
  });

  function revealCardModal(cardValue, chosenSlot) {
    const slotIdx = typeof chosenSlot === "number" ? chosenSlot : 0;
    const btn = document.querySelector(`#cards-deck-grid .playing-card[data-slot="${slotIdx}"]`);
    if (btn) {
      btn.classList.add("flipped");
      if (cardValue === "X") btn.classList.add("card-x");
      if (String(cardValue) === "3") btn.classList.add("card-3");
      const sub = cardValue === "X" ? "NENHUMA ELIMINADA" : `${cardValue} ERRADA(S) FORA`;
      btn.innerHTML = `<span>${cardValue}</span><span class="card-sub">${sub}</span>`;
    }
    document.getElementById("cards-modal-desc").innerHTML = cardValue === "X"
      ? `<strong class="text-red">SAIU A CARTA X!</strong> Nenhuma alternativa foi eliminada. (+20s para responder)`
      : `<strong class="text-gold">SAIU A CARTA ${cardValue}!</strong> ${cardValue} alternativa(s) errada(s) foi(ram) eliminada(s) na sua tela. (+20s para responder)`;
    const bonusTs = Date.now() + 20000;
    sync.updatePlayer(slot, { bonusAnswerEndTs: bonusTs }).catch(() => {});
  }

  document.getElementById("btn-virtual").addEventListener("click", async () => {
    if (!me || me.virtualUsed || me.helpUsedThisRound || me.levelIndex >= 15) return;
    const vSec = getVirtualDurationSec();
    const ok = await U.confirmDialog({
      title: `🔎 AJUDA VIRTUAL (${U.formatMMSS(vSec)})`,
      message: `Você terá <strong>${U.formatMMSS(vSec)} (${vSec}s)</strong> para pesquisar no <strong>Google ou em uma ferramenta de IA</strong> no seu próprio celular.<br/><br/>Ao encerrar o tempo, um <strong>alarme sonoro</strong> tocará aqui e no celular do apresentador para você voltar e responder.<br/><br/>Esta ajuda só pode ser usada <strong>1 vez</strong> na partida. Iniciar agora?`,
      confirmText: `INICIAR ${U.formatMMSS(vSec)}`
    });
    if (!ok) return;

    Sound.unlock();
    Sound.play("virtual");
    try {
      if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    } catch {}

    const now = Date.now();
    await sync.updatePlayer(slot, {
      virtualUsed: true,
      virtualUsedRound: room.roundNumber || 1,
      virtualActive: true,
      virtualExpired: false,
      virtualDismissed: false,
      virtualTimerStartedAt: now,
      virtualTimerEndTs: now + vSec * 1000,
      status: "virtual_help"
    });
  });

  document.getElementById("btn-copy-q-virtual").addEventListener("click", async () => {
    const q = getMyQuestion();
    if (!q) return;
    const full = `${q.text}\n${q.options.map((o, i) => CFG.LETTERS[i] + ") " + o).join("\n")}`;
    await U.copyText(full);
    U.showToast("Pergunta copiada! Cole no Google ou na IA.", "success");
  });

  document.getElementById("btn-vm-return").addEventListener("click", async () => {
    if (!me) return;
    Sound.stopVirtualAlarm();
    const expiredNow = Boolean(me.virtualTimerEndTs && Date.now() >= me.virtualTimerEndTs);
    const bonusEnd = Date.now() + (expiredNow ? 15000 : 20000);
    await sync.updatePlayer(slot, {
      virtualActive: false,
      virtualExpired: expiredNow,
      virtualDismissed: true,
      helpUsedThisRound: true,
      bonusAnswerEndTs: bonusEnd,
      status: localSelected !== null ? "answering" : "reading"
    });
    U.showToast("De volta ao jogo! Escolha e confirme sua resposta.", "info");
  });

  function ensureTimerLoop() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateTimers, 200);
    updateTimers();
  }

  function updateTimers() {
    if (!room || !me) return;

    const numEl = document.getElementById("p-timer-num");
    const fillEl = document.getElementById("p-timer-fill");
    const maxSec = room.maxTimeSec || 60;
    const rem = getRemainingSec();
    const ceil = Math.ceil(rem);
    const pct = Math.max(0, Math.min(100, (rem / maxSec) * 100));

    if (numEl && fillEl) {
      const pLbl = document.getElementById("p-timer-label");
      const inVirt = Boolean(me.virtualActive && !me.virtualDismissed && me.virtualTimerEndTs > 0 && room.status === "question_active");
      if (room.status === "revealed") {
        numEl.textContent = "FIM";
        numEl.className = "timer-num";
        fillEl.style.width = "0%";
      } else if (inVirt) {
        const totalV = getVirtualDurationSec();
        const vRem = Math.max(0, (me.virtualTimerEndTs - Date.now()) / 1000);
        const vPct = Math.max(0, Math.min(100, (vRem / totalV) * 100));
        numEl.textContent = vRem > 0 ? U.formatMMSS(vRem) : "00:00";
        numEl.className = "timer-num" + (vRem <= 15 ? " danger" : vRem <= 30 ? " warn" : "");
        fillEl.style.width = `${vPct}%`;
        fillEl.className = "timer-fill" + (vRem <= 15 ? " danger" : vRem <= 30 ? " warn" : "");
        if (pLbl) pLbl.textContent = vRem > 0 ? "AJUDA VIRTUAL" : "FIM DA AJUDA!";
      } else if (room.status === "question_active" && (room.timerStarted === false || !room.deadlineTs)) {
        numEl.textContent = "LEITURA";
        numEl.className = "timer-num";
        fillEl.style.width = "100%";
        fillEl.className = "timer-fill";
      } else if (rem <= 0 && room.status === "question_active") {
        const extraRem = Math.max(0, Math.ceil(((room.deadlineTs + 20000) - Date.now()) / 1000));
        if (extraRem > 0) {
          numEl.textContent = `+${extraRem}s`;
          numEl.className = "timer-num danger";
          fillEl.style.width = `${Math.max(0, Math.min(100, (extraRem / 20) * 100))}%`;
          fillEl.className = "timer-fill danger";
          if (pLbl) pLbl.textContent = "TEMPO EXTRA (20s)";
        } else {
          numEl.textContent = "0s";
          numEl.className = "timer-num danger";
          fillEl.style.width = "0%";
          fillEl.className = "timer-fill danger";
          if (pLbl) pLbl.textContent = "TEMPO ESGOTADO!";
        }
      } else {
        numEl.textContent = `${ceil}s`;
        numEl.className = "timer-num" + (ceil <= 10 ? " danger" : ceil <= 20 ? " warn" : "");
        fillEl.style.width = `${pct}%`;
        fillEl.className = "timer-fill" + (ceil <= 10 ? " danger" : ceil <= 20 ? " warn" : "");
        if (pLbl) pLbl.textContent = "TEMPO P/ PENSAR";
      }
    }

    // Parada NÃO é mais automática: após os 60s abre contagem de 20s para pedir ajuda;
    // depois o participante decide se responde ou pára (ou o apresentador encerra).
    if (room.status === "question_active" && room.timerStarted !== false && room.deadlineTs > 0 && Date.now() >= room.deadlineTs) {
      const helpEndTs = room.deadlineTs + 20000;
      const hRem = Math.max(0, Math.ceil((helpEndTs - Date.now()) / 1000));
      const tb = document.getElementById("p-timeup-banner");
      if (tb && !["answered", "skipped", "stopped", "wrong", "winner"].includes(me.status)) {
        tb.classList.remove("hidden");
        tb.textContent = hRem > 0
          ? `⏰ TEMPO ESGOTADO! Você tem ${hRem}s extras para pedir ajuda (se disponível), responder ou parar.`
          : `⏰ TEMPO EXTRA DE AJUDA ESGOTADO! Decida agora se responde ou pára.`;
      }
    }
    if (room.status === "question_active" && room.timerStarted !== false && room.deadlineTs > 0 && !["answered", "skipped", "stopped", "wrong", "winner"].includes(me.status)) {
      if (ceil <= 10 && ceil > 0 && ceil !== lastTickSec && !me.virtualActive) {
        lastTickSec = ceil;
        Sound.play("tick");
      }
      if (rem <= 0 && timeUpAlertedRoundId !== room.roundId) {
        timeUpAlertedRoundId = room.roundId;
        if (!me.virtualActive) Sound.play("timeup");
        render();
      }
    }

    if (me.virtualActive && !me.virtualDismissed && me.virtualTimerEndTs > 0 && room.status === "question_active") {
      const totalV = getVirtualDurationSec();
      const vRem = Math.max(0, (me.virtualTimerEndTs - Date.now()) / 1000);
      const formatted = U.formatMMSS(vRem);
      const hscV = document.getElementById("p-hsc-vtimer");
      if (hscV) hscV.textContent = formatted;

      const vBox = document.getElementById("vm-timer-box");
      const vDisp = document.getElementById("vm-timer-display");
      const vLabel = document.getElementById("vm-timer-label");
      const vFill = document.getElementById("vm-timer-fill");
      const vTitle = document.getElementById("vm-title");
      const vBtn = document.getElementById("btn-vm-return");

      if (vDisp) vDisp.textContent = formatted;
      if (vFill) vFill.style.width = `${Math.max(0, Math.min(100, (vRem / totalV) * 100))}%`;

      if (vRem <= 0) {
        if (vBox) vBox.classList.add("expired");
        if (vLabel) vLabel.textContent = "⏰ TEMPO ENCERRADO! VOLTE PARA O JOGO!";
        if (vTitle) vTitle.textContent = "🔔 FIM DA AJUDA VIRTUAL!";
        if (vBtn) vBtn.textContent = "🔔 PARAR ALARME E RESPONDER";
        if (!Sound.isAlarmRinging()) Sound.startVirtualAlarm();
        const nKey = String(me.virtualTimerEndTs);
        if (virtualAlarmNotifiedKey !== nKey) {
          virtualAlarmNotifiedKey = nKey;
          try {
            if ("Notification" in window && Notification.permission === "granted") {
              new Notification("⏰ Fim da Ajuda Virtual (1:30)!", {
                body: "Volte para a tela do Show do Quiz e responda a pergunta!",
                requireInteraction: true
              });
            }
          } catch {}
        }
      } else {
        if (vBox) vBox.classList.remove("expired");
        if (vLabel) vLabel.textContent = "TEMPO RESTANTE PARA PESQUISAR";
        if (vTitle) vTitle.textContent = `🔎 AJUDA VIRTUAL — PESQUISA (${U.formatMMSS(totalV)})`;
        if (vBtn) vBtn.textContent = "✅ VOLTEI! RESPONDER AGORA";
      }
    }
  }
})();
