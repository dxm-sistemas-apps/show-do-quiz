/**
 * REGRAS, ESCADA DE PRÊMIOS E CONSTANTES DO JOGO (v3)
 */
window.QUIZ_CONFIG = {
  DEFAULT_ROOM_CODE: "QUIZ01",
  PLAYER_COUNT: 2,
  DEFAULT_PRIZE_POOL_TOTAL: 1000, // Prêmio TOTAL dividido para os 2 participantes (até R$ 500,00 cada)
  DEFAULT_MAX_TIME_SEC: 60,       // Tempo para PENSAR na resposta (não elimina ao zerar!)
  DEFAULT_VIRTUAL_HELP_SEC: 90,   // Ajuda Virtual: 1 min e 30 seg (Google ou IA)
  DEFAULT_SKIPS: 3,               // Quantidade de pulos por participante
  DEFAULT_LOCK_HELPS_AFTER_60: true, // Após 60s, bloqueia pulo/cartas/virtual (mantém responder e parar)

  PHASES: [
    { id: 1, name: "FASE 1", label: "R$ 1 MIL A R$ 5 MIL", realLabel: "R$ 0,50 A R$ 2,50", color: "#22c55e" },
    { id: 2, name: "FASE 2", label: "R$ 10 MIL A R$ 80 MIL", realLabel: "R$ 5,00 A R$ 40,00", color: "#38bdf8" },
    { id: 3, name: "FASE 3", label: "R$ 100 MIL A R$ 500 MIL", realLabel: "R$ 50,00 A R$ 250,00", color: "#f59e0b" },
    { id: 4, name: "FASE 4", label: "R$ 1 MILHÃO", realLabel: "R$ 500,00 CADA", color: "#ef4444" }
  ],

  // Escada completa: 16 degraus (índices 0 a 15)
  PRIZE_LADDER: [
    { level: 1,  phase: 1, game: 1000 },
    { level: 2,  phase: 1, game: 2000 },
    { level: 3,  phase: 1, game: 3000 },
    { level: 4,  phase: 1, game: 4000 },
    { level: 5,  phase: 1, game: 5000 },
    { level: 6,  phase: 2, game: 10000 },
    { level: 7,  phase: 2, game: 20000 },
    { level: 8,  phase: 2, game: 40000 },
    { level: 9,  phase: 2, game: 60000 },
    { level: 10, phase: 2, game: 80000 },
    { level: 11, phase: 3, game: 100000 },
    { level: 12, phase: 3, game: 200000 },
    { level: 13, phase: 3, game: 300000 },
    { level: 14, phase: 3, game: 400000 },
    { level: 15, phase: 3, game: 500000 },
    { level: 16, phase: 4, game: 1000000 }
  ],

  LETTERS: ["A", "B", "C", "D"],
  CARDS_DECK: ["X", "1", "2", "3"]
};

/**
 * Calcula todos os valores (fictício e real proporcional) para um participante no nível levelIndex (0..15).
 * O prêmio total do jogo (ex.: R$ 1.000,00) é DIVIDIDO entre os 2 participantes (até R$ 500,00 cada).
 */
window.getPrizeSnapshot = function (levelIndex, prizePoolTotal) {
  const ladder = window.QUIZ_CONFIG.PRIZE_LADDER;
  const poolTotal = Number(prizePoolTotal) > 0 ? Number(prizePoolTotal) : window.QUIZ_CONFIG.DEFAULT_PRIZE_POOL_TOTAL;
  const maxPerPlayer = poolTotal / window.QUIZ_CONFIG.PLAYER_COUNT;
  const ratio = maxPerPlayer / 1000000;

  if (levelIndex >= ladder.length) {
    return {
      levelIndex: ladder.length,
      isWinner: true,
      isMillion: false,
      phase: 4,
      maxPerPlayer,
      poolTotal,
      questionGame: 1000000,
      questionReal: maxPerPlayer,
      conqueredGame: 1000000,
      conqueredReal: maxPerPlayer,
      stopGame: 1000000,
      stopReal: maxPerPlayer,
      wrongGame: 1000000,
      wrongReal: maxPerPlayer
    };
  }

  const idx = Math.max(0, Math.min(ladder.length - 1, Number(levelIndex) || 0));
  const current = ladder[idx];
  const isMillion = idx === ladder.length - 1;
  const conqueredGame = idx === 0 ? 0 : ladder[idx - 1].game;
  const stopGame = conqueredGame;
  const wrongGame = isMillion ? 0 : conqueredGame / 2;

  return {
    levelIndex: idx,
    isWinner: false,
    isMillion,
    phase: current.phase,
    maxPerPlayer,
    poolTotal,
    questionGame: current.game,
    questionReal: current.game * ratio,
    conqueredGame,
    conqueredReal: conqueredGame * ratio,
    stopGame,
    stopReal: stopGame * ratio,
    wrongGame,
    wrongReal: wrongGame * ratio
  };
};

window.createDefaultPlayer = function (slot, name, skips) {
  return {
    slot,
    name: name || (slot === "p1" ? "PARTICIPANTE 1" : "PARTICIPANTE 2"),
    avatarUrl: null,
    connected: false,
    lastSeen: 0,
    levelIndex: 0,
    skipsLeft: typeof skips === "number" ? skips : window.QUIZ_CONFIG.DEFAULT_SKIPS,
    skipsUsedCount: 0,
    cardsLeft: 2,
    cardsUsedCount: 0,
    cardsUsed: false,
    cardUsedRound: null,
    cardUsedValue: null,
    helpUsedThisRound: false,
    bonusAnswerEndTs: 0,
    virtualUsed: false,
    virtualUsedRound: null,
    status: "waiting", // waiting | reading | answering | virtual_help | answered | skipped | stopped | wrong | correct | winner
    roundId: null,
    selectedIndex: null,
    lockedAnswer: null,
    lockedAt: 0,
    answeredInSec: null,
    answeredAfterTime: false,
    cardDrawn: null,
    cardSlot: null,
    eliminatedOptions: [],
    // Ajuda Virtual: pesquisa no Google/IA por 1 min e 30 seg (90s)
    virtualActive: false,
    virtualTimerStartedAt: 0,
    virtualTimerEndTs: 0,
    virtualExpired: false,
    virtualDismissed: false,
    pendingAction: null,
    lastHandledActionId: null,
    payoutGame: 0,
    payoutReal: 0,
    finishedReason: null,
    history: []
  };
};

window.createDefaultRoom = function (roomCode) {
  return {
    code: String(roomCode || window.QUIZ_CONFIG.DEFAULT_ROOM_CODE).toUpperCase(),
    status: "lobby", // lobby | question_active | revealed
    prizePoolTotal: window.QUIZ_CONFIG.DEFAULT_PRIZE_POOL_TOTAL,
    maxTimeSec: window.QUIZ_CONFIG.DEFAULT_MAX_TIME_SEC,
    virtualTimeSec: window.QUIZ_CONFIG.DEFAULT_VIRTUAL_HELP_SEC,
    initialSkips: window.QUIZ_CONFIG.DEFAULT_SKIPS,
    lockHelpsAfterTimer: window.QUIZ_CONFIG.DEFAULT_LOCK_HELPS_AFTER_60,
    roundNumber: 0,
    roundId: null,
    sameQuestion: true,
    targetSlots: [],
    timerStarted: false,
    startedAt: 0,
    deadlineTs: 0,
    questionsBySlot: null, // { p1: {...}, p2: {...} } — SEM correctIndex!
    revealedBySlot: null,  // { p1: { questionId, correctIndex }, p2: {...} } — preenchido só ao revelar!
    usedQuestionIds: [],
    updatedAt: Date.now()
  };
};
