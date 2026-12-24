// Modèles proposés à CHAQUE compte. Aucun identifiant n'est lu : la liste vient des programmes eux-mêmes, sans envoyer de message à un modèle.
// - Codex : models_cache.json du dossier du compte, écrit par Codex. Absent ou vieux : « codex app-server » (model/list) le fait écrire.
//   Sans ce fichier la liste reste inconnue : non connecté, Codex répond son catalogue général, pas celui du compte.
// - Claude : réponse « initialize » de la CLI (celle du SDK, supportedModels), gardée dans model-lists.json.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { readJson, writeJson } = require("./json-store");
const { killTree } = require("./platform");

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,59}$/; // jamais « - » en tête : ce serait lu comme une option
const LEVEL = /^[a-z][a-z0-9_-]{0,20}$/;
const EFFORTS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh"],
};
const ALIASES = ["opus", "sonnet", "haiku", "fable"];
const ALWAYS = ["default", "best", "opusplan"]; // noms documentés que la liste de Claude ne montre pas
const DAY = 86400000, RETRY = 60000, TIMEOUT = 15000, SOFT = 500, HARD = 2500, MAX_OUT = 8 * 1024 * 1024, MAX_MODELS = 60;

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const bare = (engine, model) => (engine === "claude" ? model.replace(/\[1m\]$/, "") : model);
const levelsIn = (values) => [...new Set((Array.isArray(values) ? values : []).filter((v) => typeof v === "string" && LEVEL.test(v)))];
const nameOf = (value, slug) => (typeof value === "string" && value.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 60)) || slug;

// { engine, known, models : affichés, all : noms acceptés, byModel : efforts, top : modèle par défaut de Codex }
const unknownList = (engine) => ({ engine, known: false, models: engine === "claude" ? ALIASES.map((slug) => ({ slug, display_name: slug === "fable" ? "Fable" : slug })) : [], all: new Set(), byModel: Object.create(null), top: "" });

function codexList(raw) {
  const out = { ...unknownList("codex"), known: true };
  let best = Infinity;
  for (const m of isObject(raw) && Array.isArray(raw.models) ? raw.models : []) {
    if (!isObject(m) || typeof m.slug !== "string" || !MODEL.test(m.slug)) continue;
    const levels = levelsIn((Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map((x) => x && x.effort));
    if (levels.length) out.byModel[m.slug] = levels;
    out.all.add(m.slug);
    if (m.visibility !== "list" || out.models.some((x) => x.slug === m.slug)) continue;
    out.models.push({ slug: m.slug, display_name: nameOf(m.display_name, m.slug) });
    const rank = Number.isFinite(m.priority) ? m.priority : 1e9; // le plus petit : celui que Codex prend par défaut
    if (rank < best) { best = rank; out.top = m.slug; }
  }
  return out.models.length ? out : { ...unknownList("codex"), byModel: out.byModel }; // rien à proposer : inconnue, efforts gardés
}

// Seuls ces champs de la réponse de Claude sont gardés.
const claudeEntries = (models) => (Array.isArray(models) ? models : []).slice(0, MAX_MODELS).filter((m) => isObject(m) && typeof m.value === "string" && MODEL.test(m.value)).map((m) => ({
  value: m.value, displayName: nameOf(m.displayName, m.value),
  resolvedModel: typeof m.resolvedModel === "string" && MODEL.test(m.resolvedModel) ? m.resolvedModel : "", supportedEffortLevels: levelsIn(m.supportedEffortLevels),
}));
function claudeList(models) {
  const out = { ...unknownList("claude"), known: true, models: [] };
  for (const m of claudeEntries(models)) {
    for (const slug of [m.value, m.resolvedModel].filter(Boolean)) {
      out.all.add(bare("claude", slug));
      if (!out.byModel[slug]) out.byModel[slug] = m.supportedEffortLevels;
    }
    if (m.value !== "default" && !out.models.some((x) => x.slug === m.value)) out.models.push({ slug: m.value, display_name: m.displayName });
  }
  return out.models.length ? out : unknownList("claude");
}

// Liste inconnue : on ne juge pas. Vide = modèle par défaut du compte.
const permits = (list, model) => !model || !list.known || list.all.has(bare(list.engine, model)) || (list.engine === "claude" && ALWAYS.includes(bare("claude", model)));

function levelsFor(list, model) {
  const { engine, known, byModel, models } = list;
  if (engine === "claude") return byModel[model] || byModel[bare(engine, model)] || (!model && byModel.default) || EFFORTS.claude;
  if (model) return byModel[model] || EFFORTS.codex;
  // modèle par défaut : les niveaux habituels, et ceux que tous les modèles du compte acceptent
  const first = (known && byModel[models[0].slug]) || [];
  return [...new Set([...EFFORTS.codex, ...first.filter((x) => models.every((m) => (byModel[m.slug] || []).includes(x)))])];
}

// Lance un programme, envoie des lignes JSON et attend la réponse que `pick` reconnaît. null si rien d'utile.
// live = { procs, closed } : programmes encore ouverts, fermés de force à la fermeture de Billy.
function ask({ file, args, env, cwd, first, pick, live }) {
  if (live.closed) return Promise.resolve(null);
  return new Promise((resolve) => {
    let p, buf = "", size = 0, over = false;
    const end = (value) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (p) {
        try { p.stdin.end(); } catch (e) {}
        // un programme muet peut ignorer la fin de l'entrée, puis la demande d'arrêt
        setTimeout(() => { if (live.procs.has(p)) { try { p.kill(); } catch (e) {} } }, SOFT).unref();
        setTimeout(() => { if (live.procs.delete(p)) killTree(p); }, HARD).unref();
      }
      resolve(value);
    };
    const timer = setTimeout(() => end(null), TIMEOUT);
    const send = (line) => p.stdin.write(JSON.stringify(line) + "\n");
    try { p = spawn(file, args, { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }); } catch (e) { return end(null); }
    if (p.pid) live.procs.add(p);
    p.on("exit", () => live.procs.delete(p));
    p.on("error", () => end(null));
    p.on("close", () => end(null));
    p.stdin.on("error", () => {});
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => {
      if (over) return;
      size += d.length;
      if (size > MAX_OUT) return end(null);
      buf += d;
      for (let i; !over && (i = buf.indexOf("\n")) >= 0;) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let j;
        try { j = JSON.parse(line); } catch (e) { continue; }
        const value = isObject(j) ? pick(j, send) : undefined;
        if (value !== undefined) end(value);
      }
    });
    send(first);
  });
}
const askClaude = (found, env, cwd, live) => ask({ file: found.file, env, cwd, live,
  args: [...found.prefix, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--safe-mode", "--strict-mcp-config", "--no-session-persistence"],
  first: { type: "control_request", request_id: "models", request: { subtype: "initialize" } },
  pick: (j) => (j.type !== "control_response" ? undefined : (isObject(j.response) && isObject(j.response.response) && j.response.response.models) || null) });
const askCodex = (found, env, cwd, live) => ask({ file: found.file, env, cwd, live, args: [...found.prefix, "app-server"],
  first: { id: 1, method: "initialize", params: { clientInfo: { name: "billy-squad", version: "1" } } },
  pick: (j, send) => {
    if (j.id === 1) { if (j.error) return null; send({ method: "initialized" }); send({ id: 2, method: "model/list", params: { limit: 100 } }); }
    return j.id === 2 ? !j.error : undefined;
  } });

function createModelLists({ dataDir, accounts, findEngine, baseEnv, askers = { claude: askClaude, codex: askCodex }, now = Date.now }) {
  const file = path.join(dataDir, "model-lists.json");
  const parsed = new Map(), running = new Map(), tried = new Map();
  const logins = new Map(); // id -> { n, at } : dernière connexion, ce qui date d'avant ne vaut plus
  const loginOf = (id) => logins.get(id) || { n: 0, at: 0 };
  const live = { procs: new Set(), closed: false };
  let saved = null;
  const claudeSaved = () => saved || (saved = readJson(file, {}));

  const cacheOf = (a) => path.join(a.dir || process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "models_cache.json");
  function readCodex(a) {
    const cache = cacheOf(a);
    try {
      const st = fs.statSync(cache), hit = parsed.get(cache), mark = st.mtimeMs + ":" + st.size;
      if (hit && hit.mark === mark) return hit;
      if (st.size > MAX_OUT) throw new Error("trop gros");
      const next = { mark, at: st.mtimeMs, list: codexList(JSON.parse(fs.readFileSync(cache, "utf8"))) };
      parsed.set(cache, next);
      return next;
    } catch (e) { return { at: 0, list: unknownList("codex") }; }
  }
  function entry(id) {
    const a = accounts.get(id);
    if (!a) return null;
    if (a.engine === "codex") {
      const seen = readCodex(a);
      return { a, ...(seen.at < loginOf(id).at ? { at: 0, list: unknownList("codex") } : seen) };
    }
    const own = Object.hasOwn(claudeSaved(), id) ? claudeSaved()[id] : null;
    return { a, at: isObject(own) && Number.isFinite(own.at) ? own.at : 0, list: isObject(own) ? claudeList(own.models) : unknownList("claude") };
  }
  // Lecture immédiate. Jamais la liste d'un autre compte.
  const get = (engine, id) => { const e = entry(id); return e && e.a.engine === engine ? e.list : unknownList(engine); };

  function store(next) {
    saved = next;
    for (const key of Object.keys(saved)) if (!accounts.get(key)) delete saved[key];
    try { writeJson(file, saved, { mode: 0o600 }); } catch (e) { console.error("modèles :", e.message); }
  }
  async function load(id) {
    const e = entry(id), { n } = loginOf(id);
    if (!e) return; // compte retiré
    const { a } = e;
    const found = findEngine(a.engine), seen = found && (await accounts.list()).find((x) => x.id === id);
    if (!seen || !seen.connected) return; // non connecté : la réponse ne serait pas celle du compte
    const env = { ...baseEnv(), ...(a.dir ? { [a.engine === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]: a.dir } : {}) };
    const answer = await askers[a.engine](found, env, dataDir, live);
    if (a.engine === "codex" || n !== loginOf(id).n || !accounts.get(id) || !claudeList(answer).known) return;
    store({ ...claudeSaved(), [id]: { at: now(), models: claudeEntries(answer) } });
  }
  // Reconnexion pendant la demande : sa réponse est celle de l'ancien abonnement, on redemande.
  async function loadLatest(id) {
    for (let n = null; n !== loginOf(id).n;) {
      n = loginOf(id).n;
      try { await load(id); } catch (e) { console.error("modèles :", e.message); }
    }
  }
  function refresh(id) {
    if (!running.has(id)) {
      tried.set(id, now());
      running.set(id, loadLatest(id).finally(() => running.delete(id)));
    }
    return running.get(id);
  }
  // Liste inconnue : attend la réponse. Connue mais vieille d'un jour : renouvelée derrière.
  async function ensure(id) {
    const e = entry(id);
    if (!e || (e.list.known && now() - e.at < DAY)) return;
    if (!running.has(id) && now() - (tried.get(id) ?? -Infinity) < RETRY) return;
    const work = refresh(id);
    if (!e.list.known) await work;
  }
  async function warm() { for (const { id } of await accounts.list()) await ensure(id); }
  // Nouvelle connexion : l'abonnement a pu changer, l'ancienne liste est oubliée même si la nouvelle demande échoue.
  function changed(id) {
    if (!accounts.get(id)) return undefined;
    logins.set(id, { n: loginOf(id).n + 1, at: now() });
    if (Object.hasOwn(claudeSaved(), id)) { const { [id]: old, ...rest } = claudeSaved(); store(rest); }
    return refresh(id);
  }
  // Fermeture de Billy : plus aucune demande, rien ne reste ouvert.
  function stop() {
    live.closed = true;
    for (const p of live.procs) killTree(p);
    live.procs.clear();
  }
  return { get, ensure, warm, changed, stop };
}

module.exports = { createModelLists, codexList, claudeList, unknownList, permits, levelsFor, MODEL, EFFORTS };
