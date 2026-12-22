/**
 * EFEITOS SONOROS + SUPORTE A MP3 (APENAS TV) — v4
 * Mapeamento de MP3 em assets/sounds/:
 * - abertura.mp3
 * - pergunta.mp3
 * - errou.mp3
 * - tempo.mp3
 * - parabens.mp3
 * - sera.mp3
 * - acertou.mp3
 */
window.QuizSound = (function () {
  let ctx = null;
  let storageKey = "quiz_sound_muted";
  let muted = localStorage.getItem(storageKey) === "1";
  let tvOnlyMode = false;
  let silentDevice = false;
  let alarmAudio = null;
  let alarmInterval = null;
  let alarmActive = false;

  const MP3_MAP = {
    opening:  "assets/sounds/abertura.mp3",
    question: "assets/sounds/pergunta.mp3",
    wrong:    "assets/sounds/errou.mp3",
    timeup:   "assets/sounds/tempo.mp3",
    winner:   "assets/sounds/parabens.mp3",
    valendo:  "assets/sounds/sera.mp3",
    correct:  "assets/sounds/acertou.mp3"
  };

  const audioCache = {};

  function getMp3Player(kind) {
    const src = MP3_MAP[kind];
    if (!src) return null;
    if (!audioCache[kind]) {
      const a = new Audio(src);
      a.preload = "auto";
      audioCache[kind] = a;
    }
    return audioCache[kind];
  }

  function tryPlayMp3(kind, onEnded = null) {
    const a = getMp3Player(kind);
    if (!a) return false;
    try {
      a.onended = null;
      if (typeof onEnded === "function") {
        a.onended = () => {
          a.onended = null;
          onEnded();
        };
      }
      a.pause();
      a.currentTime = 0;
      const p = a.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          a.onended = null;
          playSynth(kind);
        });
      }
      return true;
    } catch {
      a.onended = null;
      return false;
    }
  }

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function createAlarmWavUrl() {
    const sampleRate = 16000;
    const durationSec = 1.6;
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    function writeStr(offset, str) {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, numSamples * 2, true);

    const beeps = [
      { start: 0.00, end: 0.22, freq: 987.77 },
      { start: 0.28, end: 0.50, freq: 1318.51 },
      { start: 0.56, end: 0.92, freq: 987.77 }
    ];

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      for (const b of beeps) {
        if (t >= b.start && t <= b.end) {
          const env = Math.min(1, (t - b.start) / 0.015) * Math.min(1, (b.end - t) / 0.025);
          sample = Math.sin(2 * Math.PI * b.freq * t) * 0.55 * env
                 + Math.sin(2 * Math.PI * (b.freq * 2) * t) * 0.12 * env;
          break;
        }
      }
      const s = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, s * 0x7fff, true);
    }

    return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
  }

  function ensureAlarmAudio() {
    if (!alarmAudio) {
      alarmAudio = new Audio(createAlarmWavUrl());
      alarmAudio.loop = true;
      alarmAudio.preload = "auto";
      alarmAudio.volume = 1.0;
    }
    return alarmAudio;
  }

  function tone(freq, duration = 0.16, type = "sine", gainVal = 0.08, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function playSynth(kind) {
    if (muted) return;
    switch (kind) {
      case "opening":
      case "question":
        tone(261.6, 0.16, "triangle", 0.09, 0);
        tone(329.6, 0.16, "triangle", 0.09, 0.12);
        tone(392.0, 0.22, "triangle", 0.1, 0.24);
        tone(523.2, 0.34, "triangle", 0.11, 0.38);
        break;
      case "valendo":
        tone(98.0, 0.45, "sawtooth", 0.06, 0);
        tone(196.0, 0.35, "triangle", 0.09, 0.02);
        tone(392.0, 0.16, "triangle", 0.11, 0.14);
        tone(523.25, 0.18, "triangle", 0.12, 0.28);
        tone(659.25, 0.20, "triangle", 0.12, 0.44);
        tone(783.99, 0.55, "triangle", 0.14, 0.60);
        try { if (navigator.vibrate) navigator.vibrate([120, 60, 180]); } catch {}
        break;
      case "select":
        tone(520, 0.07, "sine", 0.06, 0);
        break;
      case "lock":
        tone(330, 0.1, "square", 0.04, 0);
        tone(440, 0.18, "triangle", 0.08, 0.09);
        break;
      case "tick":
        tone(880, 0.05, "square", 0.03, 0);
        break;
      case "timeup":
        tone(784, 0.18, "triangle", 0.13, 0);
        tone(587.3, 0.22, "triangle", 0.13, 0.2);
        tone(784, 0.35, "triangle", 0.14, 0.44);
        try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch {}
        break;
      case "card":
        tone(400, 0.08, "triangle", 0.07, 0);
        tone(550, 0.08, "triangle", 0.07, 0.08);
        tone(700, 0.16, "triangle", 0.08, 0.16);
        break;
      case "virtual":
        tone(440, 0.1, "sine", 0.07, 0);
        tone(587.3, 0.1, "sine", 0.07, 0.09);
        tone(880, 0.22, "sine", 0.08, 0.18);
        break;
      case "correct":
        tone(523.2, 0.14, "triangle", 0.09, 0);
        tone(659.2, 0.14, "triangle", 0.09, 0.12);
        tone(783.9, 0.16, "triangle", 0.1, 0.24);
        tone(1046.5, 0.35, "triangle", 0.11, 0.38);
        break;
      case "wrong":
        tone(220, 0.24, "sawtooth", 0.06, 0);
        tone(185, 0.28, "sawtooth", 0.06, 0.22);
        tone(146.8, 0.45, "sawtooth", 0.07, 0.46);
        break;
      case "winner":
        [523.2, 659.2, 783.9, 1046.5, 783.9, 1046.5].forEach((f, i) => {
          tone(f, i === 5 ? 0.65 : 0.15, "triangle", 0.11, i * 0.13);
        });
        break;
      case "stop":
        tone(392, 0.16, "triangle", 0.08, 0);
        tone(493.8, 0.25, "triangle", 0.08, 0.16);
        break;
      default:
        break;
    }
  }

  return {
    setTvOnlyMode(enabled) {
      tvOnlyMode = Boolean(enabled);
    },
    setSilentDevice(enabled) {
      silentDevice = Boolean(enabled);
      if (silentDevice) this.stopVirtualAlarm();
    },
    initMutedKey(key, defaultMuted = false) {
      storageKey = key || "quiz_sound_muted";
      const stored = localStorage.getItem(storageKey);
      muted = stored === null ? Boolean(defaultMuted) : stored === "1";
    },
    isMuted() { return muted; },
    isAlarmRinging() { return alarmActive; },
    toggleMute() {
      muted = !muted;
      localStorage.setItem(storageKey, muted ? "1" : "0");
      if (muted) this.stopVirtualAlarm();
      return muted;
    },
    unlock() {
      if (silentDevice) return;
      ensureCtx();
      Object.keys(MP3_MAP).forEach((k) => {
        const a = getMp3Player(k);
        if (a) a.load();
      });
      try {
        const a = ensureAlarmAudio();
        a.muted = true;
        const p = a.play();
        if (p && typeof p.then === "function") {
          p.then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; });
        } else {
          a.pause(); a.currentTime = 0; a.muted = false;
        }
      } catch {}
    },
    play(kind, onEnded = null) {
      if (muted || silentDevice) return;
      if (tvOnlyMode && MP3_MAP[kind]) {
        tryPlayMp3(kind, onEnded);
        return;
      }
      if (!tryPlayMp3(kind, onEnded)) {
        playSynth(kind);
      }
    },
    startVirtualAlarm() {
      if (alarmActive || muted || silentDevice) return;
      alarmActive = true;
      try {
        const a = ensureAlarmAudio();
        a.muted = false;
        a.currentTime = 0;
        a.play().catch(() => {});
      } catch {}

      const fireBurst = () => {
        if (!alarmActive || muted) return;
        tone(987.7, 0.18, "square", 0.09, 0);
        tone(1318.5, 0.18, "square", 0.09, 0.22);
        tone(987.7, 0.28, "square", 0.1, 0.44);
        try { if (navigator.vibrate) navigator.vibrate([350, 150, 350]); } catch {}
      };
      fireBurst();
      alarmInterval = setInterval(fireBurst, 1600);
    },
    stopVirtualAlarm() {
      alarmActive = false;
      if (alarmInterval) {
        clearInterval(alarmInterval);
        alarmInterval = null;
      }
      if (alarmAudio) {
        try { alarmAudio.pause(); alarmAudio.currentTime = 0; } catch {}
      }
    }
  };
})();
