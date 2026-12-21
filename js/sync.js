/**
 * CAMADA DE SINCRONIZAÇÃO HÍBRIDA
 * -------------------------------------------------------------------------
 * - Modo FIREBASE: usa Cloud Firestore em tempo real (3 celulares em qualquer rede).
 * - Modo LOCAL: usa BroadcastChannel + localStorage (teste imediato em abas do PC).
 */
window.createSyncEngine = function (roomCode) {
  const code = window.QuizUtils.sanitizeRoomCode(roomCode);
  const canUseFirebase = window.isFirebaseConfigured() && typeof firebase !== "undefined" && typeof firebase.firestore === "function";

  if (canUseFirebase) {
    if (!firebase.apps || !firebase.apps.length) {
      firebase.initializeApp(window.FIREBASE_CONFIG);
    }
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(code);
    const playersCol = roomRef.collection("players");
    const questionsCol = roomRef.collection("questions");

    return {
      mode: "firebase",
      roomCode: code,

      subscribeRoom(cb) {
        return roomRef.onSnapshot(
          (snap) => cb(snap.exists ? snap.data() : null),
          (err) => { console.error("[Firestore room]", err); window.QuizUtils.showToast("Erro de conexão com a sala no Firebase.", "danger"); }
        );
      },

      async setRoom(data) {
        await roomRef.set({ ...data, updatedAt: Date.now() });
      },

      async updateRoom(patch) {
        await roomRef.set({ ...patch, updatedAt: Date.now() }, { merge: true });
      },

      subscribePlayer(slot, cb) {
        return playersCol.doc(slot).onSnapshot(
          (snap) => cb(snap.exists ? snap.data() : null),
          (err) => console.error("[Firestore player]", slot, err)
        );
      },

      async setPlayer(slot, data) {
        await playersCol.doc(slot).set(data);
      },

      async updatePlayer(slot, patch) {
        await playersCol.doc(slot).set(patch, { merge: true });
      },

      subscribeQuestions(cb) {
        return questionsCol.onSnapshot(
          (snap) => {
            const list = [];
            snap.forEach((doc) => list.push({ id: doc.id, ...doc.data() }));
            list.sort((a, b) => (a.phase - b.phase) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
            cb(list);
          },
          (err) => { console.error("[Firestore questions]", err); }
        );
      },

      async saveQuestion(q) {
        const id = q.id || window.QuizUtils.uid("q");
        const payload = { ...q, id, updatedAt: Date.now() };
        if (!payload.createdAt) payload.createdAt = new Date().toISOString();
        await questionsCol.doc(id).set(payload, { merge: true });
        return id;
      },

      async deleteQuestion(id) {
        await questionsCol.doc(id).delete();
      },

      async bulkSaveQuestions(list) {
        const chunks = [];
        for (let i = 0; i < list.length; i += 400) {
          chunks.push(list.slice(i, i + 400));
        }
        for (const chunk of chunks) {
          const batch = db.batch();
          chunk.forEach((q) => {
            const id = q.id || window.QuizUtils.uid("q");
            const payload = { ...q, id, updatedAt: Date.now() };
            if (!payload.createdAt) payload.createdAt = new Date().toISOString();
            batch.set(questionsCol.doc(id), payload, { merge: true });
          });
          await batch.commit();
        }
      },

      async clearAllQuestions() {
        const snap = await questionsCol.get();
        const docs = snap.docs;
        for (let i = 0; i < docs.length; i += 400) {
          const batch = db.batch();
          docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
    };
  }

  // --- FALLBACK: MODO LOCAL (BroadcastChannel + localStorage) ---
  const KEY_ROOM = `quizMilhao_v1_${code}_room`;
  const KEY_P = (slot) => `quizMilhao_v1_${code}_player_${slot}`;
  const KEY_Q = `quizMilhao_v1_${code}_questions`;
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`quizMilhao_v1_${code}`) : null;

  const listeners = { room: new Set(), p1: new Set(), p2: new Set(), questions: new Set() };

  function readJSON(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function notify(topic) {
    if (topic === "room") {
      const d = readJSON(KEY_ROOM, null);
      listeners.room.forEach((cb) => cb(d));
    } else if (topic === "p1" || topic === "p2") {
      const d = readJSON(KEY_P(topic), null);
      listeners[topic].forEach((cb) => cb(d));
    } else if (topic === "questions") {
      const list = readJSON(KEY_Q, []);
      list.sort((a, b) => (a.phase - b.phase) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      listeners.questions.forEach((cb) => cb(list));
    }
  }

  function broadcast(topic) {
    notify(topic);
    if (channel) channel.postMessage({ topic, ts: Date.now() });
  }

  if (channel) {
    channel.addEventListener("message", (ev) => {
      if (ev.data && ev.data.topic) notify(ev.data.topic);
    });
  }

  window.addEventListener("storage", (ev) => {
    if (ev.key === KEY_ROOM) notify("room");
    else if (ev.key === KEY_P("p1")) notify("p1");
    else if (ev.key === KEY_P("p2")) notify("p2");
    else if (ev.key === KEY_Q) notify("questions");
  });

  function deepMerge(target, patch) {
    const out = { ...(target || {}) };
    Object.keys(patch || {}).forEach((k) => {
      out[k] = patch[k];
    });
    return out;
  }

  return {
    mode: "local",
    roomCode: code,

    subscribeRoom(cb) {
      listeners.room.add(cb);
      cb(readJSON(KEY_ROOM, null));
      return () => listeners.room.delete(cb);
    },

    async setRoom(data) {
      writeJSON(KEY_ROOM, { ...data, updatedAt: Date.now() });
      broadcast("room");
    },

    async updateRoom(patch) {
      const curr = readJSON(KEY_ROOM, {});
      writeJSON(KEY_ROOM, deepMerge(curr, { ...patch, updatedAt: Date.now() }));
      broadcast("room");
    },

    subscribePlayer(slot, cb) {
      listeners[slot].add(cb);
      cb(readJSON(KEY_P(slot), null));
      return () => listeners[slot].delete(cb);
    },

    async setPlayer(slot, data) {
      writeJSON(KEY_P(slot), data);
      broadcast(slot);
    },

    async updatePlayer(slot, patch) {
      const curr = readJSON(KEY_P(slot), {});
      writeJSON(KEY_P(slot), deepMerge(curr, patch));
      broadcast(slot);
    },

    subscribeQuestions(cb) {
      listeners.questions.add(cb);
      const list = readJSON(KEY_Q, []);
      list.sort((a, b) => (a.phase - b.phase) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      cb(list);
      return () => listeners.questions.delete(cb);
    },

    async saveQuestion(q) {
      const list = readJSON(KEY_Q, []);
      const id = q.id || window.QuizUtils.uid("q");
      const payload = { ...q, id, updatedAt: Date.now(), createdAt: q.createdAt || new Date().toISOString() };
      const idx = list.findIndex((item) => item.id === id);
      if (idx >= 0) list[idx] = { ...list[idx], ...payload };
      else list.push(payload);
      writeJSON(KEY_Q, list);
      broadcast("questions");
      return id;
    },

    async deleteQuestion(id) {
      const list = readJSON(KEY_Q, []).filter((item) => item.id !== id);
      writeJSON(KEY_Q, list);
      broadcast("questions");
    },

    async bulkSaveQuestions(items) {
      const list = readJSON(KEY_Q, []);
      const map = new Map(list.map((i) => [i.id, i]));
      items.forEach((q) => {
        const id = q.id || window.QuizUtils.uid("q");
        const prev = map.get(id) || {};
        map.set(id, { ...prev, ...q, id, updatedAt: Date.now(), createdAt: q.createdAt || prev.createdAt || new Date().toISOString() });
      });
      writeJSON(KEY_Q, Array.from(map.values()));
      broadcast("questions");
    },

    async clearAllQuestions() {
      writeJSON(KEY_Q, []);
      broadcast("questions");
    }
  };
};
