/**
 * TELÃO / TV / ESPECTADOR (tv.html?sala=XXX) — v3
 * -------------------------------------------------------------------------
 * Regras de segurança e zero spoilers:
 * - NÃO carrega a coleção de perguntas (nunca tem acesso a correctIndex antes de revelar).
 * - Antes de revelar (room.status !== "revealed"):
 *   - NÃO exibe qual alternativa (A/B/C/D) cada jogador selecionou ou travou.
 *   - NÃO risca opções eliminadas pelas Cartas (exibe apenas o selo da carta no card do jogador).
 * - Após revelar (room.status === "revealed"):
 *   - Destaca a opção correta em verde, exibe os selos P1 / P2 nas opções escolhidas
 *     e marca erros em vermelho.
 */
(function () {
  const U = window.QuizUtils;
  const CFG = window.QUIZ_CONFIG;
  const Sound = window.QuizSound;

  const roomCode = U.sanitizeRoomCode(U.getQueryParam("sala") || localStorage.getItem("quiz_last_room") || CFG.DEFAULT_ROOM_CODE);
  localStorage.setItem("quiz_last_room", roomCode);

  // TV começa MUDA por padrão para evitar eco quando o apresentador estiver na mesma sala
  Sound.initMutedKey("quiz_tv_sound_muted", true);
  Sound.setTvOnlyMode(true);

  const sync = window.createSyncEngine(roomCode);

  let room = null;
  let players = { p1: null, p2: null };
  let timerInterval = null;
  let timeUpAlertedRoundId = null;
  let tvAlarmPlaying = false;

  document.getElementById("tv-room-code").textContent = roomCode;
  document.getElementById("tv-mode-label").textContent = sync.mode === "firebase" ? "ONLINE" : "LOCAL";

  const btnSound = document.getElementById("tv-btn-sound");
  function refreshSoundBtn() {
    btnSound.textContent = Sound.isMuted() ? "🔇 SOM TV" : "🔊 SOM TV";
  }
  refreshSoundBtn();
  let openingPlayed = false;
  function playOpeningSequence() {
    if (openingPlayed || Sound.isMuted()) return;
    openingPlayed = true;
    Sound.play("opening", () => {
      Sound.play("valendo");
    });
  }

  btnSound.addEventListener("click", () => {
    Sound.unlock();
    Sound.toggleMute();
    refreshSoundBtn();
    if (!Sound.isMuted()) {
      U.showToast("Som da TV ativado!", "success", 2000);
      if (room && !openingPlayed) {
        playOpeningSequence();
      }
    }
  });

  const btnFull = document.getElementById("tv-btn-fullscreen");
  btnFull.addEventListener("click", () => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
  });
  document.addEventListener("fullscreenchange", () => {
    btnFull.textContent = document.fullscreenElement ? "✕ SAIR TELA CHEIA" : "⛶ TELA CHEIA";
  });

  function isPlayerActiveForGame(p) {
    if (!p) return false;
    return !["stopped", "wrong", "winner"].includes(p.status);
  }

  function isPlayerOnline(p) {
    if (!p || !p.lastSeen) return false;
    return (Date.now() - p.lastSeen) < 45000;
  }

  function getPoolTotal() {
    return (room && Number(room.prizePoolTotal) > 0) ? Number(room.prizePoolTotal) : CFG.DEFAULT_PRIZE_POOL_TOTAL;
  }

  function getQuestionForSlot(slot) {
    if (!room || !room.questionsBySlot) return null;
    return room.questionsBySlot[slot] || null;
  }

  function getRevealForSlot(slot) {
    if (!room || !room.revealedBySlot) return null;
    return room.revealedBySlot[slot] || null;
  }

  function getRemainingSec() {
    if (!room || room.status !== "question_active" || room.timerStarted === false || !room.deadlineTs) return 0;
    const maxSec = Number(room.maxTimeSec) > 0 ? Number(room.maxTimeSec) : CFG.DEFAULT_MAX_TIME_SEC;
    return Math.max(0, Math.min(maxSec, (room.deadlineTs - Date.now()) / 1000));
  }

  function reasonText(r) {
    switch (r) {
      case "winner": return "Venceu a Pergunta de 1 Milhão!";
      case "stopped": return "Parou e garantiu o prêmio.";
      case "wrong_million": return "Errou a Pergunta de 1 Milhão (perdeu tudo).";
      case "wrong": return "Errou (levou metade do conquistado).";
      default: return "Partida encerrada.";
    }
  }

  // ---------------- LISTENERS ----------------
  sync.subscribeRoom((data) => {
    const wasNull = !room;
    const prevStatus = room ? room.status : null;
    const prevRound = room ? room.roundId : null;
    room = data;
    if (wasNull && room) {
      playOpeningSequence();
    }
    U.applyTheme((room && room.uiTheme) || U.getSavedTheme());

    document.getElementById("tv-conn-dot").classList.toggle("on", Boolean(room));

    if (room && room.status === "question_active" && room.roundId !== prevRound) {
      timeUpAlertedRoundId = null;
      Sound.stopVirtualAlarm();
      tvAlarmPlaying = false;
      Sound.play("question");
    }
    if (room && room.status === "revealed" && prevStatus !== "revealed") {
      Sound.stopVirtualAlarm();
      tvAlarmPlaying = false;
      const anyWin = ["p1", "p2"].some((s) => players[s] && players[s].status === "winner");
      const anyOk = ["p1", "p2"].some((s) => players[s] && players[s].status === "correct");
      const anyBad = ["p1", "p2"].some((s) => players[s] && players[s].status === "wrong");
      if (anyWin) Sound.play("winner");
      else if (anyOk) Sound.play("correct");
      else if (anyBad) Sound.play("wrong");
    }

    renderAll();
    ensureTimerLoop();
  });

  ["p1", "p2"].forEach((slot) => {
    sync.subscribePlayer(slot, (data) => {
      players[slot] = data || window.createDefaultPlayer(slot);
      renderAll();
      ensureTimerLoop();
    });
  });

  // ---------------- RENDER CARDS DOS PARTICIPANTES (SEM SPOILER) ----------------
  function renderPlayerCard(slot) {
    const el = document.getElementById(`tv-card-${slot}`);
    if (!el) return;
    const p = players[slot] || window.createDefaultPlayer(slot);
    const poolTotal = getPoolTotal();
    const snap = window.getPrizeSnapshot(p.levelIndex, poolTotal);
    const stats = U.getPlayerStats(p, room);
    const isFin = !isPlayerActiveForGame(p);
    const isTimeUp = room && room.status === "question_active" && getRemainingSec() <= 0;
    const st = U.tvStatusLabel(p.status, isTimeUp, p.answeredInSec);
    const online = isPlayerOnline(p);
    const showWon = isFin ? (p.payoutReal || 0) : snap.conqueredReal;

    const isVirtRunning = Boolean(p.virtualActive && !p.virtualDismissed && p.virtualTimerEndTs > 0 && !isFin);
    const vRem = isVirtRunning ? (p.virtualTimerEndTs - Date.now()) / 1000 : 0;

    let cardPillCls = "tv-help-pill";
    let cardPillTxt = "🃏 Cartas: Disp.";
    if (p.cardsUsed) {
      cardPillCls += " used";
      const cv = stats.cardVal ? ` [${stats.cardVal}]` : "";
      const cr = stats.cardRound ? ` R${stats.cardRound}` : "";
      cardPillTxt = `🃏 Carta${cv}${cr}`;
    } else if (snap.isMillion && !isFin) {
      cardPillCls += " used";
      cardPillTxt = "🃏 Bloq. (1M)";
    }

    let virtPillCls = "tv-help-pill";
    let virtPillTxt = "🔎 Virtual: Disp.";
    if (isVirtRunning) {
      virtPillCls += vRem <= 0 ? " expired-v" : " active-v";
      virtPillTxt = `<span id="tv-vtimer-${slot}">${vRem > 0 ? "🔎 " + U.formatMMSS(vRem) : "⏰ 00:00!"}</span>`;
    } else if (p.virtualUsed) {
      virtPillCls += " used";
      virtPillTxt = `🔎 Virtual${stats.virtualRound ? " R" + stats.virtualRound : ""}`;
    } else if (snap.isMillion && !isFin) {
      virtPillCls += " used";
      virtPillTxt = "🔎 Bloq. (1M)";
    }

    el.className = `tv-player-card ${slot}` + (snap.isMillion && !isFin ? " is-million" : "");
    el.innerHTML = `
      <div class="tv-player-top">
        <div class="flex items-center gap-2 tv-player-name">
          ${U.renderAvatarHtml(p, slot, 64, "tv-avatar")}
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            <span class="online-dot ${online ? "on" : ""}"></span>
            <span style="color:${slot === "p1" ? "#7dd3fc" : "#fde047"};">${slot.toUpperCase()}</span> — ${U.escapeHtml(p.name)}
          </span>
        </div>
        <div class="flex items-center gap-1" style="flex-shrink:0;">
          <span class="badge ${snap.isMillion && !isFin ? "badge-danger" : "badge-gold"}">
            ${snap.isWinner ? "🏆 16/16" : `N${stats.currentLevel}/16 • F${snap.phase}`}
          </span>
          <span class="badge ${st.cls}">${st.text}</span>
        </div>
      </div>

      ${U.buildLadderBarHtml(p.levelIndex, snap.isWinner, true)}

      <div class="tv-player-money">
        <div class="tv-money-tile">
          <div class="tv-money-lbl">${isFin ? "Prêmio Final" : "Já Ganhou"}</div>
          <div class="tv-money-val">${U.formatBRL(showWon)}</div>
        </div>
        <div class="tv-money-tile worth">
          <div class="tv-money-lbl">Valendo</div>
          <div class="tv-money-val">${isFin ? "—" : U.formatBRL(snap.questionReal)}</div>
        </div>
        <div class="tv-money-tile stop">
          <div class="tv-money-lbl">Se Parar</div>
          <div class="tv-money-val">${isFin ? "—" : U.formatBRL(snap.stopReal)}</div>
        </div>
        <div class="tv-money-tile wrong">
          <div class="tv-money-lbl">Se Errar</div>
          <div class="tv-money-val">${isFin ? "—" : (snap.isMillion ? "R$ 0" : U.formatBRL(snap.wrongReal))}</div>
        </div>
      </div>

      <div class="tv-helps-row">
        <span class="tv-help-pill ${stats.skipsLeft <= 0 || (snap.isMillion && !isFin) ? "used" : ""}">⏭️ Pulos: ${stats.skipsLeft}/${stats.skipsTotal}</span>
        <span class="${cardPillCls}">${cardPillTxt}</span>
        <span class="${virtPillCls}">${virtPillTxt}</span>
        <span class="tv-help-pill used" style="background:rgba(255,255,255,0.06);">✓ Acertos: ${stats.correctCount}</span>
      </div>
    `;
  }

  // ---------------- RENDER PALCO PRINCIPAL ----------------
  function buildQuestionOptionsHtml(q, slotsOnThisQ, isRevealed) {
    const firstSlot = slotsOnThisQ[0];
    const rev = isRevealed ? getRevealForSlot(firstSlot) : null;
    const correctIdx = rev ? Number(rev.correctIndex) : -1;

    return q.options.map((opt, idx) => {
      let cls = "tv-opt";
      const pickTags = [];

      if (isRevealed) {
        const pickedBy = slotsOnThisQ.filter((s) => players[s] && players[s].lockedAnswer === idx && players[s].status !== "skipped");
        if (idx === correctIdx) {
          cls += " correct";
        } else if (pickedBy.length > 0) {
          cls += " wrong";
        }
        pickedBy.forEach((s) => {
          pickTags.push(`<span class="tv-pick-pill ${s}">${s.toUpperCase()}</span>`);
        });
        if (idx === correctIdx) {
          pickTags.push(`<span class="badge badge-success" style="background:#fff;color:#14532d;border:none;">✓ CERTA</span>`);
        }
      }

      return `
        <div class="${cls}">
          <span class="tv-opt-letter">${CFG.LETTERS[idx]}</span>
          <span class="flex-1">${U.escapeHtml(opt)}</span>
          ${pickTags.length > 0 ? `<div class="tv-pick-tags">${pickTags.join("")}</div>` : ""}
        </div>
      `;
    }).join("");
  }

  function renderStage() {
    const stage = document.getElementById("tv-stage");
    const roundLbl = document.getElementById("tv-round-label");
    const poolTotal = getPoolTotal();

    if (!room) {
      roundLbl.textContent = "CONECTANDO...";
      stage.innerHTML = `
        <div class="text-center">
          <div class="tv-lobby-logo">?</div>
          <h1 class="tv-lobby-title">SHOW DO QUIZ</h1>
          <p class="text-muted" style="font-size:1.15rem;margin-top:8px;">Aguardando a sala <strong>${U.escapeHtml(roomCode)}</strong> ser aberta pelo apresentador...</p>
        </div>
      `;
      return;
    }

    const p1 = players.p1 || window.createDefaultPlayer("p1");
    const p2 = players.p2 || window.createDefaultPlayer("p2");
    const allFinished = !isPlayerActiveForGame(p1) && !isPlayerActiveForGame(p2);
    const maxEach = poolTotal / CFG.PLAYER_COUNT;

    // Pódio final quando os dois participantes terminaram
    if (allFinished && room.status !== "question_active") {
      roundLbl.textContent = "FIM DE JOGO";
      const sorted = [p1, p2].sort((a, b) => (b.payoutReal || 0) - (a.payoutReal || 0));
      const totalPaid = (p1.payoutReal || 0) + (p2.payoutReal || 0);
      stage.innerHTML = `
        <div class="text-center">
          <div style="font-size:0.95rem;font-weight:900;color:var(--gold);letter-spacing:0.12em;text-transform:uppercase;">🏆 PLACAR FINAL DA PARTIDA 🏆</div>
          <div class="tv-podium-grid">
            ${sorted.map((p, idx) => {
              const st = U.getPlayerStats(p, room);
              return `
                <div class="tv-podium-card ${idx === 0 ? "first" : ""}">
                  <div style="font-size:3rem;">${idx === 0 ? "🥇" : "🥈"}</div>
                  <div style="font-size:clamp(1.2rem,2.2vw,1.9rem);font-weight:900;text-transform:uppercase;">${U.escapeHtml(p.name)}</div>
                  <div class="tv-podium-prize">${U.formatBRL(p.payoutReal || 0)}</div>
                  <div class="text-muted" style="font-size:0.92rem;">${reasonText(p.finishedReason)}</div>
                  <div class="flex justify-center flex-wrap gap-1 mt-2">
                    <span class="badge badge-gold">Nível ${st.currentLevel}/16</span>
                    <span class="badge badge-success">${st.correctCount} acerto(s)</span>
                    <span class="badge badge-info">${st.skipsUsed} pulo(s)</span>
                    <span class="badge badge-muted">${p.cardsUsed ? `Carta [${st.cardVal || "?"}]` : "Cartas não usada"}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
          <div class="card-soft mt-3" style="font-size:1.15rem;font-weight:900;">
            TOTAL DISTRIBUÍDO: <span class="text-gold">${U.formatBRL(totalPaid)}</span> <span class="text-dim" style="font-size:0.9rem;">(de ${U.formatBRL(poolTotal)})</span>
          </div>
        </div>
      `;
      return;
    }

    // Lobby / Aguardando sorteio
    if (room.status === "lobby" || !room.questionsBySlot) {
      roundLbl.textContent = "AGUARDANDO SORTEIO";
      const ratio = maxEach / 1000000;
      stage.innerHTML = `
        <div class="text-center">
          <div class="tv-lobby-logo">?</div>
          <h1 class="tv-lobby-title">SHOW DO QUIZ</h1>
          <p class="text-muted" style="font-size:clamp(1rem,1.6vw,1.35rem);margin:8px 0 0;">
            Prêmio total de <strong class="text-gold">${U.formatBRL(poolTotal)}</strong> — até <strong class="text-gold">${U.formatBRL(maxEach)}</strong> para cada participante!
          </p>
          <div class="badge badge-gold mt-2" style="font-size:0.9rem;padding:6px 16px;">SALA: ${U.escapeHtml(roomCode)} • AGUARDANDO O APRESENTADOR...</div>
          <div class="tv-phase-strip">
            <div class="tv-phase-box"><div class="fw-800 text-green">FASE 1 (1–5)</div><div class="text-muted mt-1">${U.formatBRL(1000 * ratio)} a ${U.formatBRL(5000 * ratio)}</div></div>
            <div class="tv-phase-box"><div class="fw-800 text-blue">FASE 2 (6–10)</div><div class="text-muted mt-1">${U.formatBRL(10000 * ratio)} a ${U.formatBRL(80000 * ratio)}</div></div>
            <div class="tv-phase-box"><div class="fw-800 text-gold">FASE 3 (11–15)</div><div class="text-muted mt-1">${U.formatBRL(100000 * ratio)} a ${U.formatBRL(500000 * ratio)}</div></div>
            <div class="tv-phase-box" style="border-color:#fde047;"><div class="fw-800 text-red">FASE 4 (1M)</div><div class="text-gold fw-800 mt-1">${U.formatBRL(maxEach)} cada</div></div>
          </div>
        </div>
      `;
      return;
    }

    // Pergunta ativa ou revelada
    const isRevealed = room.status === "revealed";
    const targets = room.targetSlots || [];
    const same = Boolean(room.sameQuestion) && targets.length === 2;
    roundLbl.textContent = isRevealed
      ? `RODADA ${room.roundNumber} • RESULTADO!`
      : `RODADA ${room.roundNumber} • AO VIVO`;

    const isTimeUp = !isRevealed && getRemainingSec() <= 0;
    const timeupHtml = isTimeUp
      ? `<div class="timeup-banner" style="font-size:clamp(0.95rem,1.6vw,1.3rem);margin:0;">⏰ TEMPO PARA PENSAR ESGOTADO — AGUARDANDO RESPOSTA(S)!</div>`
      : "";

    if (same || targets.length === 1) {
      const slotsHere = same ? ["p1", "p2"] : [targets[0]];
      const q = getQuestionForSlot(slotsHere[0]);
      if (!q) {
        stage.innerHTML = `<div class="text-center text-dim">Aguardando pergunta...</div>`;
        return;
      }
      const pm = U.phaseMeta(q.phase);
      const snap = window.getPrizeSnapshot(q.levelIndex, poolTotal);
      const targetBadge = same
        ? "MESMA PERGUNTA • P1 e P2"
        : `${slotsHere[0].toUpperCase()} — ${U.escapeHtml((players[slotsHere[0]] && players[slotsHere[0]].name) || "")}`;

      stage.innerHTML = `
        ${timeupHtml}
        <div class="tv-question-card">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <span class="badge badge-gold" style="font-size:0.8rem;padding:4px 12px;">${pm.name} • NÍVEL ${q.levelIndex + 1}/16 • VALENDO ${U.formatBRL(snap.questionReal)}</span>
            <div class="flex gap-1">
              <span class="badge badge-info" style="font-size:0.76rem;">${targetBadge}</span>
              <span class="badge badge-muted" style="font-size:0.76rem;">${U.escapeHtml(q.category || "GERAL")}</span>
            </div>
          </div>
          <p class="tv-question-text">${U.escapeHtml(q.text)}</p>
        </div>
        <div class="tv-options-grid">
          ${buildQuestionOptionsHtml(q, slotsHere, isRevealed)}
        </div>
      `;
    } else {
      // Split-screen: P1 e P2 estão em níveis diferentes (cada um com sua própria pergunta)
      stage.innerHTML = `
        ${timeupHtml}
        <div class="tv-split-grid">
          ${targets.map((s) => {
            const q = getQuestionForSlot(s);
            const p = players[s] || window.createDefaultPlayer(s);
            if (!q) return "";
            const pm = U.phaseMeta(q.phase);
            const snap = window.getPrizeSnapshot(q.levelIndex, poolTotal);
            return `
              <div class="tv-split-col ${s}">
                <div class="flex items-center justify-between flex-wrap gap-1">
                  <span class="badge ${s === "p1" ? "badge-info" : "badge-gold"}" style="font-size:0.74rem;">${s.toUpperCase()} — ${U.escapeHtml(p.name)}</span>
                  <span class="badge badge-muted">${pm.name} • N${q.levelIndex + 1}/16 (${U.formatBRL(snap.questionReal)})</span>
                </div>
                <div class="tv-question-card" style="padding:14px;">
                  <span class="badge badge-muted" style="font-size:0.65rem;">${U.escapeHtml(q.category || "GERAL")}</span>
                  <p class="tv-question-text">${U.escapeHtml(q.text)}</p>
                </div>
                <div class="tv-options-grid">
                  ${buildQuestionOptionsHtml(q, [s], isRevealed)}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }
  }

  function renderAll() {
    renderPlayerCard("p1");
    renderPlayerCard("p2");
    renderStage();
  }

  // ---------------- TIMERS ----------------
  function ensureTimerLoop() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateTimers, 250);
    updateTimers();
  }

  function updateTimers() {
    if (!room) return;
    const valEl = document.getElementById("tv-timer-val");
    const capEl = document.getElementById("tv-timer-caption");
    const rem = getRemainingSec();
    const ceil = Math.ceil(rem);

    if (room.status === "lobby") {
      valEl.textContent = "--";
      valEl.className = "tv-timer-val";
      capEl.textContent = "ESPERA";
    } else if (room.status === "question_active" && (room.timerStarted === false || !room.deadlineTs)) {
      valEl.textContent = "LEITURA";
      valEl.className = "tv-timer-val";
      capEl.textContent = "AGUARDE";
    } else if (room.status === "revealed") {
      valEl.textContent = "FIM";
      valEl.className = "tv-timer-val";
      capEl.textContent = "REVELADA";
    } else if (rem <= 0) {
      const extraEndTs = room.deadlineTs + 20000;
      const extraRem = Math.max(0, Math.ceil((extraEndTs - Date.now()) / 1000));
      const anyInActiveVirtual = (room.targetSlots || []).some((s) => {
        const p = players[s];
        return p && isPlayerActiveForGame(p) && p.virtualActive && !p.virtualDismissed && p.virtualTimerEndTs > Date.now();
      });
      if (extraRem > 0) {
        valEl.textContent = `+${extraRem}s`;
        valEl.className = "tv-timer-val danger";
        capEl.textContent = "EXTRA 20s";
      } else {
        valEl.textContent = "0s!";
        valEl.className = "tv-timer-val danger";
        capEl.textContent = anyInActiveVirtual ? "VIRTUAL" : "TEMPO!";
        if (!anyInActiveVirtual && timeUpAlertedRoundId !== room.roundId) {
          timeUpAlertedRoundId = room.roundId;
          Sound.play("timeup");
          renderAll();
        }
      }
    } else {
      valEl.textContent = `${ceil}s`;
      valEl.className = "tv-timer-val" + (ceil <= 10 ? " danger" : ceil <= 20 ? " warn" : "");
      capEl.textContent = "PENSAR";
    }

    // Atualiza cronômetros da Ajuda Virtual (1:30) nos cards da TV + alarme se TV estiver com som ligado
    const expiredNames = [];
    ["p1", "p2"].forEach((s) => {
      const p = players[s];
      if (!p || !p.virtualActive || !p.virtualTimerEndTs || p.virtualDismissed || !isPlayerActiveForGame(p)) return;
      const vRem = (p.virtualTimerEndTs - Date.now()) / 1000;
      const pill = document.getElementById(`tv-vtimer-${s}`);
      if (pill) {
        pill.textContent = vRem > 0 ? `🔎 ${U.formatMMSS(vRem)}` : "⏰ 00:00!";
        if (vRem <= 0 && pill.parentElement) {
          pill.parentElement.classList.remove("active-v");
          pill.parentElement.classList.add("expired-v");
        }
      }
      if (vRem <= 0) expiredNames.push(p.name);
    });

    const alarmBanner = document.getElementById("tv-virtual-alarm");
    if (expiredNames.length > 0 && room.status === "question_active") {
      alarmBanner.textContent = `⏰ FIM DA AJUDA VIRTUAL (1:30) DE ${expiredNames.join(" E ")}! VOLTE E RESPONDA!`;
      alarmBanner.classList.remove("hidden");
      if (!tvAlarmPlaying) {
        tvAlarmPlaying = true;
        Sound.startVirtualAlarm();
      }
    } else {
      alarmBanner.classList.add("hidden");
      if (tvAlarmPlaying) {
        tvAlarmPlaying = false;
        Sound.stopVirtualAlarm();
      }
    }
  }
})();
