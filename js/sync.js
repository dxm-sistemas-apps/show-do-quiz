/**
 * CAMADA DE SINCRONIZAÇÃO HÍBRIDA (v5)
 * -------------------------------------------------------------------------
 * - Modo FIREBASE: usa Cloud Firestore em tempo real (celulares, notebooks e TV).
 *   * Banco Oficial do App: /rooms/_MASTER_BANK_/questions
 *   * Área de Estudo com prazo no servidor (request.time < deadline):
 *     - Metadados: /rooms/_MASTER_BANK_/study/meta
 *     - Perguntas: /rooms/_MASTER_BANK_/study/questions_pack
 * - Modo LOCAL: usa BroadcastChannel + localStorage (teste em abas do mesmo PC).
 */
window.createSyncEngine = function (roomCode) {
  const MASTER_ROOM_ID = "_MASTER_BANK_";
  const code = window.QuizUtils.sanitizeRoomCode(roomCode);
  const canUseFirebase = window.isFirebaseConfigured() && typeof firebase !== "undefined" && typeof firebase.firestore === "function";

  function sortQuestions(list) {
    return (list || []).slice().sort((a, b) =>
      (Number(a.phase) - Number(b.phase)) ||
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")) ||
      String(a.id || "").localeCompare(String(b.id || ""))
    );
  }

  function cleanQuestionPayload(q) {
    const id = String(q.id || window.QuizUtils.uid("q"));
    return {
      id,
      phase: Number(q.phase),
      category: String(q.category || "GERAL").trim().toUpperCase() || "GERAL",
      text: String(q.text || "").trim(),
      options: Array.isArray(q.options) ? q.options.slice(0, 4).map((o) => String(o).trim()) : ["", "", "", ""],
      correctIndex: Number(q.correctIndex) || 0,
      hint: q.hint ? String(q.hint).trim() : "",
      createdAt: q.createdAt || new Date().toISOString(),
      updatedAt: Date.now()
    };
  }

  function buildStudyQuestions(list, showAnswers, showHints) {
    return sortQuestions(list || []).map((q) => {
      const item = {
        id: String(q.id || window.QuizUtils.uid("q")),
        phase: Number(q.phase),
        category: String(q.category || "GERAL").trim().toUpperCase() || "GERAL",
        text: String(q.text || "").trim(),
        options: Array.isArray(q.options) ? q.options.slice(0, 4).map((o) => String(o).trim()) : ["", "", "", ""]
      };
      if (showAnswers) item.correctIndex = Number(q.correctIndex) || 0;
      if (showHints && q.hint) item.hint = String(q.hint).trim();
      return item;
    });
  }

  const LS_MASTER_META = "quizMilhao_v4_master_meta";
  const LS_MASTER_Q = "quizMilhao_v4_master_questions";
  const LS_STUDY_META = "quizMilhao_v5_study_meta";
  const LS_STUDY_PACK = "quizMilhao_v5_study_pack";

  function readLS(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function writeLS(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }
  function removeLS(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  function normalizeStudyMeta(raw) {
    if (!raw) return null;
    const deadlineMs = window.QuizUtils.readTimestampMs(raw.deadline, raw.deadlineMs);
    const gameDateMs = window.QuizUtils.readTimestampMs(raw.gameDate, raw.gameDateMs);
    return {
      exists: raw.exists !== false,
      hasPack: Boolean(raw.hasPack),
      enabled: Boolean(raw.enabled),
      deadlineMs: deadlineMs || 0,
      gameDateMs: gameDateMs || 0,
      showAnswers: raw.showAnswers !== false,
      showHints: Boolean(raw.showHints),
      message: String(raw.message || ""),
      count: Number(raw.count) || 0,
      signature: String(raw.signature || ""),
      publishedAt: Number(raw.publishedAt) || 0,
      deletedAt: Number(raw.deletedAt) || 0,
      updatedAt: Number(raw.updatedAt) || 0
    };
  }

  if (canUseFirebase) {
    if (!firebase.apps || !firebase.apps.length) {
      firebase.initializeApp(window.FIREBASE_CONFIG);
    }
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(code);
    const playersCol = roomRef.collection("players");
    const questionsCol = roomRef.collection("questions");
    const masterRoomRef = db.collection("rooms").doc(MASTER_ROOM_ID);
    const masterQuestionsCol = masterRoomRef.collection("questions");
    const studyMetaRef = masterRoomRef.collection("study").doc("meta");
    const studyPackRef = masterRoomRef.collection("study").doc("questions_pack");

    async function replaceCollection(colRef, list) {
      const snap = await colRef.get();
      const incoming = (list || []).map(cleanQuestionPayload);
      const keepIds = new Set(incoming.map((q) => q.id));
      const ops = [];

      snap.docs.forEach((doc) => {
        if (!keepIds.has(doc.id)) ops.push({ type: "del", ref: doc.ref });
      });
      incoming.forEach((q) => {
        ops.push({ type: "set", ref: colRef.doc(q.id), data: q });
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = db.batch();
        ops.slice(i, i + 400).forEach((op) => {
          if (op.type === "del") batch.delete(op.ref);
          else batch.set(op.ref, op.data);
        });
        await batch.commit();
      }
      return incoming;
    }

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
            cb(sortQuestions(list));
          },
          (err) => { console.error("[Firestore questions]", err); }
        );
      },

      async saveQuestion(q) {
        const payload = cleanQuestionPayload(q);
        await questionsCol.doc(payload.id).set(payload, { merge: true });
        return payload.id;
      },

      async deleteQuestion(id) {
        await questionsCol.doc(id).delete();
      },

      async bulkDeleteQuestions(ids) {
        const uniq = Array.from(new Set(ids || [])).filter(Boolean);
        for (let i = 0; i < uniq.length; i += 400) {
          const batch = db.batch();
          uniq.slice(i, i + 400).forEach((id) => batch.delete(questionsCol.doc(id)));
          await batch.commit();
        }
      },

      async bulkSaveQuestions(list) {
        const incoming = (list || []).map(cleanQuestionPayload);
        for (let i = 0; i < incoming.length; i += 400) {
          const batch = db.batch();
          incoming.slice(i, i + 400).forEach((q) => {
            batch.set(questionsCol.doc(q.id), q, { merge: true });
          });
          await batch.commit();
        }
      },

      async replaceRoomQuestions(list) {
        return await replaceCollection(questionsCol, list);
      },

      async clearAllQuestions() {
        const snap = await questionsCol.get();
        const docs = snap.docs;
        for (let i = 0; i < docs.length; i += 400) {
          const batch = db.batch();
          docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      },

      // --- BANCO OFICIAL DO APP ---
      async getMasterBank() {
        try {
          const metaSnap = await masterRoomRef.get();
          if (!metaSnap.exists) return null;
          const meta = metaSnap.data() || {};
          if (!meta.exists) return null;
          const qSnap = await masterQuestionsCol.get();
          const list = [];
          qSnap.forEach((doc) => list.push({ id: doc.id, ...doc.data() }));
          const sorted = sortQuestions(list);
          writeLS(LS_MASTER_META, meta);
          writeLS(LS_MASTER_Q, sorted);
          return { meta, questions: sorted };
        } catch (err) {
          console.error("[Firestore masterBank get]", err);
          return null;
        }
      },

      async saveMasterBank(list, signature) {
        const saved = await replaceCollection(masterQuestionsCol, list);
        const now = Date.now();
        const meta = {
          exists: true,
          count: saved.length,
          savedAt: now,
          version: now,
          signature: signature || ""
        };
        await masterRoomRef.set(meta);
        writeLS(LS_MASTER_META, meta);
        writeLS(LS_MASTER_Q, sortQuestions(saved));
        return { meta, questions: sortQuestions(saved) };
      },

      async clearMasterBank() {
        const snap = await masterQuestionsCol.get();
        const docs = snap.docs;
        for (let i = 0; i < docs.length; i += 400) {
          const batch = db.batch();
          docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
        await masterRoomRef.delete().catch(() => {});
        removeLS(LS_MASTER_META);
        removeLS(LS_MASTER_Q);
      },

      // --- ÁREA DE ESTUDO COM PRAZO NO SERVIDOR (request.time < deadline) ---
      subscribeStudyMeta(cb) {
        return studyMetaRef.onSnapshot(
          (snap) => cb(snap.exists ? normalizeStudyMeta(snap.data()) : null),
          (err) => {
            console.error("[Firestore studyMeta]", err);
            cb(null);
          }
        );
      },

      async getStudyMeta() {
        try {
          const snap = await studyMetaRef.get({ source: "server" });
          return snap.exists ? normalizeStudyMeta(snap.data()) : null;
        } catch {
          try {
            const snap2 = await studyMetaRef.get();
            return snap2.exists ? normalizeStudyMeta(snap2.data()) : null;
          } catch {
            return null;
          }
        }
      },

      async getStudyPack() {
        try {
          // Sempre consulta o SERVIDOR para validar request.time < meta.deadline!
          const snap = await studyPackRef.get({ source: "server" });
          if (!snap.exists) return { ok: false, reason: "missing" };
          const d = snap.data() || {};
          return { ok: true, data: { ...d, questions: sortQuestions(d.questions || []) } };
        } catch (err) {
          if (err && (err.code === "permission-denied" || String(err.message || "").includes("permission"))) {
            return { ok: false, reason: "denied" };
          }
          console.error("[Firestore studyPack]", err);
          return { ok: false, reason: "error", message: err && err.message ? err.message : "Erro de conexão." };
        }
      },

      async publishStudyPack(metaInput, questionsList) {
        const showAnswers = metaInput.showAnswers !== false;
        const showHints = Boolean(metaInput.showHints);
        const deadlineMs = Number(metaInput.deadlineMs) || 0;
        const gameDateMs = Number(metaInput.gameDateMs) || 0;
        const packed = buildStudyQuestions(questionsList, showAnswers, showHints);
        const approxBytes = new Blob([JSON.stringify(packed)]).size;
        if (approxBytes > 920000) {
          throw new Error("O conjunto de perguntas ultrapassou ~920 KB (limite de 1 documento do Firestore). Reduza a quantidade de perguntas.");
        }
        const now = Date.now();
        const metaPayload = {
          exists: true,
          hasPack: true,
          enabled: Boolean(metaInput.enabled),
          deadlineMs,
          deadline: deadlineMs > 0 ? firebase.firestore.Timestamp.fromMillis(deadlineMs) : null,
          gameDateMs,
          gameDate: gameDateMs > 0 ? firebase.firestore.Timestamp.fromMillis(gameDateMs) : null,
          showAnswers,
          showHints,
          message: String(metaInput.message || "").trim().slice(0, 500),
          count: packed.length,
          signature: String(metaInput.signature || ""),
          publishedAt: now,
          updatedAt: now
        };
        await studyPackRef.set({
          questions: packed,
          count: packed.length,
          showAnswers,
          showHints,
          signature: metaPayload.signature,
          publishedAt: now
        });
        await studyMetaRef.set(metaPayload);
        return normalizeStudyMeta(metaPayload);
      },

      async updateStudyMeta(patch) {
        const payload = { ...patch, updatedAt: Date.now() };
        if (Object.prototype.hasOwnProperty.call(patch, "deadlineMs")) {
          const ms = Number(patch.deadlineMs) || 0;
          payload.deadline = ms > 0 ? firebase.firestore.Timestamp.fromMillis(ms) : null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "gameDateMs")) {
          const ms = Number(patch.gameDateMs) || 0;
          payload.gameDate = ms > 0 ? firebase.firestore.Timestamp.fromMillis(ms) : null;
        }
        await studyMetaRef.set(payload, { merge: true });
      },

      async deleteStudyPack() {
        await studyPackRef.delete().catch(() => {});
        const now = Date.now();
        await studyMetaRef.set({
          exists: true,
          hasPack: false,
          enabled: false,
          count: 0,
          signature: "",
          deletedAt: now,
          updatedAt: now
        }, { merge: true });
      }
    };
  }

  // --- FALLBACK: MODO LOCAL (BroadcastChannel + localStorage) ---
  const KEY_ROOM = `quizMilhao_v1_${code}_room`;
  const KEY_P = (slot) => `quizMilhao_v1_${code}_player_${slot}`;
  const KEY_Q = `quizMilhao_v1_${code}_questions`;
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`quizMilhao_v1_${code}`) : null;
  const studyChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("quizMilhao_v5_study") : null;

  const listeners = { room: new Set(), p1: new Set(), p2: new Set(), questions: new Set(), studyMeta: new Set() };

  function notify(topic) {
    if (topic === "room") {
      const d = readLS(KEY_ROOM, null);
      listeners.room.forEach((cb) => cb(d));
    } else if (topic === "p1" || topic === "p2") {
      const d = readLS(KEY_P(topic), null);
      listeners[topic].forEach((cb) => cb(d));
    } else if (topic === "questions") {
      const list = sortQuestions(readLS(KEY_Q, []));
      listeners.questions.forEach((cb) => cb(list));
    } else if (topic === "studyMeta") {
      const m = normalizeStudyMeta(readLS(LS_STUDY_META, null));
      listeners.studyMeta.forEach((cb) => cb(m));
    }
  }

  function broadcast(topic) {
    notify(topic);
    if (topic === "studyMeta") {
      if (studyChannel) studyChannel.postMessage({ topic, ts: Date.now() });
    } else if (channel) {
      channel.postMessage({ topic, ts: Date.now() });
    }
  }

  if (channel) {
    channel.addEventListener("message", (ev) => {
      if (ev.data && ev.data.topic) notify(ev.data.topic);
    });
  }
  if (studyChannel) {
    studyChannel.addEventListener("message", (ev) => {
      if (ev.data && ev.data.topic === "studyMeta") notify("studyMeta");
    });
  }

  window.addEventListener("storage", (ev) => {
    if (ev.key === KEY_ROOM) notify("room");
    else if (ev.key === KEY_P("p1")) notify("p1");
    else if (ev.key === KEY_P("p2")) notify("p2");
    else if (ev.key === KEY_Q) notify("questions");
    else if (ev.key === LS_STUDY_META) notify("studyMeta");
  });

  function deepMerge(target, patch) {
    const out = { ...(target || {}) };
    Object.keys(patch || {}).forEach((k) => { out[k] = patch[k]; });
    return out;
  }

  return {
    mode: "local",
    roomCode: code,

    subscribeRoom(cb) {
      listeners.room.add(cb);
      cb(readLS(KEY_ROOM, null));
      return () => listeners.room.delete(cb);
    },

    async setRoom(data) {
      writeLS(KEY_ROOM, { ...data, updatedAt: Date.now() });
      broadcast("room");
    },

    async updateRoom(patch) {
      const curr = readLS(KEY_ROOM, {});
      writeLS(KEY_ROOM, deepMerge(curr, { ...patch, updatedAt: Date.now() }));
      broadcast("room");
    },

    subscribePlayer(slot, cb) {
      listeners[slot].add(cb);
      cb(readLS(KEY_P(slot), null));
      return () => listeners[slot].delete(cb);
    },

    async setPlayer(slot, data) {
      writeLS(KEY_P(slot), data);
      broadcast(slot);
    },

    async updatePlayer(slot, patch) {
      const curr = readLS(KEY_P(slot), {});
      writeLS(KEY_P(slot), deepMerge(curr, patch));
      broadcast(slot);
    },

    subscribeQuestions(cb) {
      listeners.questions.add(cb);
      cb(sortQuestions(readLS(KEY_Q, [])));
      return () => listeners.questions.delete(cb);
    },

    async saveQuestion(q) {
      const list = readLS(KEY_Q, []);
      const payload = cleanQuestionPayload(q);
      const idx = list.findIndex((item) => item.id === payload.id);
      if (idx >= 0) list[idx] = { ...list[idx], ...payload };
      else list.push(payload);
      writeLS(KEY_Q, list);
      broadcast("questions");
      return payload.id;
    },

    async deleteQuestion(id) {
      const list = readLS(KEY_Q, []).filter((item) => item.id !== id);
      writeLS(KEY_Q, list);
      broadcast("questions");
    },

    async bulkDeleteQuestions(ids) {
      const delSet = new Set(ids || []);
      const list = readLS(KEY_Q, []).filter((item) => !delSet.has(item.id));
      writeLS(KEY_Q, list);
      broadcast("questions");
    },

    async bulkSaveQuestions(items) {
      const list = readLS(KEY_Q, []);
      const map = new Map(list.map((i) => [i.id, i]));
      (items || []).forEach((q) => {
        const p = cleanQuestionPayload(q);
        const prev = map.get(p.id) || {};
        map.set(p.id, { ...prev, ...p, createdAt: prev.createdAt || p.createdAt });
      });
      writeLS(KEY_Q, Array.from(map.values()));
      broadcast("questions");
    },

    async replaceRoomQuestions(list) {
      const incoming = (list || []).map(cleanQuestionPayload);
      writeLS(KEY_Q, incoming);
      broadcast("questions");
      return incoming;
    },

    async clearAllQuestions() {
      writeLS(KEY_Q, []);
      broadcast("questions");
    },

    async getMasterBank() {
      const meta = readLS(LS_MASTER_META, null);
      if (!meta || !meta.exists) return null;
      const list = sortQuestions(readLS(LS_MASTER_Q, []));
      return { meta, questions: list };
    },

    async saveMasterBank(list, signature) {
      const saved = sortQuestions((list || []).map(cleanQuestionPayload));
      const now = Date.now();
      const meta = {
        exists: true,
        count: saved.length,
        savedAt: now,
        version: now,
        signature: signature || ""
      };
      writeLS(LS_MASTER_META, meta);
      writeLS(LS_MASTER_Q, saved);
      return { meta, questions: saved };
    },

    async clearMasterBank() {
      removeLS(LS_MASTER_META);
      removeLS(LS_MASTER_Q);
    },

    subscribeStudyMeta(cb) {
      listeners.studyMeta.add(cb);
      cb(normalizeStudyMeta(readLS(LS_STUDY_META, null)));
      return () => listeners.studyMeta.delete(cb);
    },

    async getStudyMeta() {
      return normalizeStudyMeta(readLS(LS_STUDY_META, null));
    },

    async getStudyPack() {
      const meta = normalizeStudyMeta(readLS(LS_STUDY_META, null));
      if (!meta || !meta.enabled || !meta.deadlineMs || Date.now() >= meta.deadlineMs) {
        return { ok: false, reason: "denied" };
      }
      const pack = readLS(LS_STUDY_PACK, null);
      if (!pack || !Array.isArray(pack.questions)) return { ok: false, reason: "missing" };
      return { ok: true, data: { ...pack, questions: sortQuestions(pack.questions) } };
    },

    async publishStudyPack(metaInput, questionsList) {
      const showAnswers = metaInput.showAnswers !== false;
      const showHints = Boolean(metaInput.showHints);
      const packed = buildStudyQuestions(questionsList, showAnswers, showHints);
      const now = Date.now();
      const metaPayload = {
        exists: true,
        hasPack: true,
        enabled: Boolean(metaInput.enabled),
        deadlineMs: Number(metaInput.deadlineMs) || 0,
        gameDateMs: Number(metaInput.gameDateMs) || 0,
        showAnswers,
        showHints,
        message: String(metaInput.message || "").trim().slice(0, 500),
        count: packed.length,
        signature: String(metaInput.signature || ""),
        publishedAt: now,
        updatedAt: now
      };
      writeLS(LS_STUDY_PACK, {
        questions: packed,
        count: packed.length,
        showAnswers,
        showHints,
        signature: metaPayload.signature,
        publishedAt: now
      });
      writeLS(LS_STUDY_META, metaPayload);
      broadcast("studyMeta");
      return normalizeStudyMeta(metaPayload);
    },

    async updateStudyMeta(patch) {
      const curr = readLS(LS_STUDY_META, {});
      writeLS(LS_STUDY_META, { ...curr, ...patch, updatedAt: Date.now() });
      broadcast("studyMeta");
    },

    async deleteStudyPack() {
      removeLS(LS_STUDY_PACK);
      const curr = readLS(LS_STUDY_META, {});
      writeLS(LS_STUDY_META, {
        ...curr,
        exists: true,
        hasPack: false,
        enabled: false,
        count: 0,
        signature: "",
        deletedAt: Date.now(),
        updatedAt: Date.now()
      });
      broadcast("studyMeta");
    }
  };
};
