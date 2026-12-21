/**
 * UTILITÁRIOS DE FORMATAÇÃO, SEGURANÇA HTML, PROGRESSO E MODAIS (v3)
 */
window.QuizUtils = {
  escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  formatBRL(value, showDecimals = true) {
    const num = Number(value) || 0;
    return num.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: showDecimals ? 2 : 0
    });
  },

  formatGamePrize(value) {
    const num = Number(value) || 0;
    if (num >= 1000000) return "R$ 1 MILHÃO";
    if (num === 0) return "R$ 0";
    return "R$ " + num.toLocaleString("pt-BR");
  },

  formatMMSS(totalSeconds) {
    const sec = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  },

  getQueryParam(name) {
    try {
      return new URLSearchParams(window.location.search).get(name);
    } catch {
      return null;
    }
  },

  sanitizeRoomCode(code) {
    const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 16);
    return clean || window.QUIZ_CONFIG.DEFAULT_ROOM_CODE;
  },

  uid(prefix = "id") {
    return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  },

  statusLabel(status, selectedIndex, isTimeUp = false) {
    const L = window.QUIZ_CONFIG.LETTERS;
    switch (status) {
      case "waiting":      return { text: "AGUARDANDO", cls: "badge-muted" };
      case "virtual_help": return { text: "🔎 PESQUISANDO (GOOGLE/IA)", cls: "badge-purple" };
      case "reading":      return isTimeUp ? { text: "⏰ RESPONDA AGORA!", cls: "badge-danger" } : { text: "PENSANDO...", cls: "badge-info" };
      case "answering":    return isTimeUp
        ? { text: selectedIndex !== null && selectedIndex !== undefined ? `⏰ CONFIRME ${L[selectedIndex]}!` : "⏰ RESPONDA AGORA!", cls: "badge-danger" }
        : { text: selectedIndex !== null && selectedIndex !== undefined ? `MARCOU ${L[selectedIndex]}` : "PENSANDO...", cls: "badge-warn" };
      case "answered":     return { text: "RESPOSTA ENVIADA", cls: "badge-primary" };
      case "skipped":      return { text: "PULOU (MESMO NÍVEL)", cls: "badge-warn" };
      case "stopped":      return { text: "PAROU (SAIU)", cls: "badge-gold" };
      case "correct":      return { text: "ACERTOU!", cls: "badge-success" };
      case "wrong":        return { text: "ERROU!", cls: "badge-danger" };
      case "winner":       return { text: "CAMPEÃO DO MILHÃO!", cls: "badge-gold" };
      default:             return { text: "PRONTO", cls: "badge-muted" };
    }
  },

  // Status sem spoiler para o Telão/TV (nunca revela A/B/C/D antes da revelação!)
  tvStatusLabel(status, isTimeUp = false, answeredInSec = null) {
    switch (status) {
      case "waiting":      return { text: "AGUARDANDO", cls: "badge-muted" };
      case "virtual_help": return { text: "🔎 PESQUISANDO", cls: "badge-purple" };
      case "reading":
      case "answering":    return isTimeUp ? { text: "⏰ RESPONDA AGORA!", cls: "badge-danger" } : { text: "PENSANDO...", cls: "badge-info" };
      case "answered":     return { text: answeredInSec ? `🔒 TRAVOU (${answeredInSec}s)` : "🔒 RESPOSTA TRAVADA", cls: "badge-primary" };
      case "skipped":      return { text: "⏭️ PULOU (MESMO NÍVEL)", cls: "badge-warn" };
      case "stopped":      return { text: "🛑 PAROU", cls: "badge-gold" };
      case "correct":      return { text: "✅ ACERTOU!", cls: "badge-success" };
      case "wrong":        return { text: "❌ ERROU!", cls: "badge-danger" };
      case "winner":       return { text: "🏆 CAMPEÃO!", cls: "badge-gold" };
      default:             return { text: "PRONTO", cls: "badge-muted" };
    }
  },

  getPlayerStats(p, room) {
    const CFG = window.QUIZ_CONFIG;
    const initialSkips = (room && typeof room.initialSkips === "number") ? room.initialSkips : CFG.DEFAULT_SKIPS;
    const skipsLeft = Math.max(0, Number(p && p.skipsLeft) || 0);
    const skipsUsed = (p && typeof p.skipsUsedCount === "number")
      ? p.skipsUsedCount
      : Math.max(0, initialSkips - skipsLeft);
    const skipsTotal = Math.max(initialSkips, skipsLeft + skipsUsed);
    const hist = Array.isArray(p && p.history) ? p.history : [];
    const correctCount = hist.filter((h) => h.result === "correct" || h.result === "winner").length;
    const levelIndex = Math.max(0, Number(p && p.levelIndex) || 0);
    const isWinner = p && p.status === "winner";
    const currentLevel = isWinner ? CFG.PRIZE_LADDER.length : Math.min(CFG.PRIZE_LADDER.length, levelIndex + 1);
    const cardVal = (p && (p.cardUsedValue || p.cardDrawn)) || null;
    const cardRound = (p && p.cardUsedRound) || null;
    const virtualRound = (p && p.virtualUsedRound) || null;
    return {
      currentLevel,
      totalLevels: CFG.PRIZE_LADDER.length,
      conqueredCount: Math.min(CFG.PRIZE_LADDER.length, levelIndex),
      skipsLeft,
      skipsUsed,
      skipsTotal,
      correctCount,
      roundsPlayed: hist.length,
      cardVal,
      cardRound,
      virtualRound,
      history: hist
    };
  },

  buildLadderBarHtml(levelIndex, isWinner = false, compact = false) {
    const ladder = window.QUIZ_CONFIG.PRIZE_LADDER;
    const idx = Math.max(0, Number(levelIndex) || 0);
    return `<div class="ladder-bar ${compact ? "compact" : ""}" aria-label="Progresso de níveis">` +
      ladder.map((step, i) => {
        const classes = ["ladder-seg", `ph-${step.phase}`];
        if (step.phase === 4) classes.push("is-million");
        if (isWinner || i < idx) classes.push("done");
        else if (i === idx) classes.push("current");
        const title = `Nível ${step.level} (Fase ${step.phase}) — ${this.formatGamePrize(step.game)}`;
        const inner = step.phase === 4 && !compact ? "1M" : (compact ? "" : step.level);
        return `<span class="${classes.join(" ")}" title="${this.escapeHtml(title)}">${inner}</span>`;
      }).join("") +
      `</div>`;
  },

  phaseMeta(phaseId) {
    return window.QUIZ_CONFIG.PHASES.find(p => p.id === Number(phaseId)) || window.QUIZ_CONFIG.PHASES[0];
  },

  shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  },

  showToast(message, type = "info", duration = 3200) {
    let container = document.getElementById("toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "toast-container";
      container.className = "toast-container";
      document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 260);
    }, duration);
  },

  confirmDialog({ title, message, confirmText = "CONFIRMAR", cancelText = "CANCELAR", danger = false }) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay open";
      overlay.innerHTML = `
        <div class="modal-card modal-compact">
          <h3 class="modal-title">${this.escapeHtml(title)}</h3>
          <div class="modal-body">${message}</div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" data-act="cancel">${this.escapeHtml(cancelText)}</button>
            <button type="button" class="btn ${danger ? "btn-danger" : "btn-gold"}" data-act="ok">${this.escapeHtml(confirmText)}</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      const done = (val) => {
        overlay.remove();
        resolve(val);
      };
      overlay.querySelector('[data-act="cancel"]').addEventListener("click", () => done(false));
      overlay.querySelector('[data-act="ok"]').addEventListener("click", () => done(true));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) done(false); });
    });
  },

  async copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }
};
