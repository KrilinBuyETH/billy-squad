// Recherche dans les conversations Claude et Codex des projets de Billy. Lecture seule, sur cet ordinateur, aucun index écrit.
// Le travail se fait dans search-worker.js ; ici : une recherche à la fois, plafonds, et des références opaques.
// L'interface ne reçoit ni ne fournit jamais le chemin d'une conversation.
"use strict";
const path = require("path");
const crypto = require("crypto");
const { Worker } = require("worker_threads");
const { norm } = require("./keys");
const { wordsOf } = require("./search-worker");

const LIMITS = { results: 300, perFile: 30, time: 60000, line: 16 * 1024 * 1024, passage: 64 * 1024 * 1024 };
const MAX_QUERY = 200, GRACE = 3000, READ_TIME = 15000;

// scope() -> { homes: [{ engine, dir, label }], projects: [{ dir, name, cwd, sub?, members: { id: nom }, own: [id sûrs] }], names: [] }
// openAs(engine, id) -> identifiant du terminal où cette conversation est ouverte, ou null
function createSearch({ scope, openAs = () => null, emit = () => {}, limits: own = {} }) {
  const limits = { ...LIMITS, ...own };
  let current = null;       // recherche en cours ou dernière : { id, words, refs, finish }
  const reading = new Set();

  const spawn = (kind, job) => new Worker(path.join(__dirname, "search-worker.js"), {
    workerData: { billySearch: { kind, job } }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 768 },
  });

  function start(query, options) {
    const { project, engine, agent } = options && typeof options === "object" ? options : {};
    if (typeof query !== "string" || query.length > MAX_QUERY) return { error: typeof query === "string" ? "long" : "short" };
    const words = wordsOf(query);
    if ((words.join("").match(/[\p{L}\p{N}]/gu) || []).length < 2) return { error: "short" };
    close();
    const all = scope(), one = typeof project === "string" && project ? norm(project) : null;
    const job = {
      words, limits, names: all.names, agent: typeof agent === "string" && agent ? agent : null,
      homes: all.homes.filter((h) => !engine || h.engine === engine),
      projects: all.projects.filter((p) => !one || norm(p.dir) === one),
    };
    const id = crypto.randomUUID(), refs = new Map();
    let state = { files: 0, totalFiles: 0, bytes: 0, totalBytes: 0, skipped: 0, more: 0 }, over = false;
    const worker = spawn("search", job);
    const finish = (reason) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      worker.terminate();
      emit("search:update", { id, ...state, results: [], done: true, reason });
    };
    const timer = setTimeout(() => finish("time"), limits.time + GRACE);
    worker.on("message", ({ results, done, reason, ...now }) => {
      if (over) return;
      state = now;
      if (done) return finish(reason);
      emit("search:update", { id, ...state, done: false, reason: null, results: results.map(({ spot, ...r }) => {
        const ref = crypto.randomBytes(16).toString("hex");
        refs.set(ref, { spot, project: r.project, agent: r.agent, account: r.account, engine: r.engine });
        return { ref, ...r, agentId: openAs(r.engine, spot.id) };
      }) });
    });
    worker.on("error", (e) => { console.error("recherche :", e.code || e.name); finish("error"); });
    worker.on("exit", () => finish("error"));
    current = { id, words, refs, finish };
    return { id };
  }

  // Arrêter : les résultats déjà donnés restent lisibles.
  const cancel = (id) => { if (current && current.id === id) current.finish("cancelled"); };

  function read(ref) {
    const hit = current && typeof ref === "string" ? current.refs.get(ref) : null;
    if (!hit) return Promise.resolve({ error: "gone" });
    const { spot, ...about } = hit;
    for (const w of reading) w.terminate(); // un seul passage à la fois
    return new Promise((resolve) => {
      const worker = spawn("passage", { spot, words: current.words, limits });
      reading.add(worker);
      const end = (out) => { clearTimeout(timer); reading.delete(worker); worker.terminate(); resolve(out ? { ...about, agentId: openAs(spot.engine, spot.id), ...out } : { error: "gone" }); };
      const timer = setTimeout(() => end(null), READ_TIME);
      worker.on("message", end);
      worker.on("error", () => end(null));
      worker.on("exit", () => end(null));
    });
  }

  // Écran fermé ou application quittée : tout s'arrête, les références sont oubliées.
  function close() {
    if (current) current.finish("cancelled");
    current = null;
    for (const w of reading) w.terminate();
  }

  return { start, cancel, read, close };
}

module.exports = { createSearch, LIMITS };
