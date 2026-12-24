// Comptes Claude et Codex : un dossier de config par compte (CLAUDE_CONFIG_DIR / CODEX_HOME).
// Aucun identifiant n'est lu ni copié : « connecté ? » est demandé au programme lui-même (claude auth status, codex login status).
// Le compte « Principal » (~/.claude, ~/.codex) n'est jamais touché : il n'a pas de dossier à nous.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { norm } = require("./keys");
const { t } = require("./i18n");
const { readJson, writeJson } = require("./json-store");
const { readCodexAccountLimits } = require("./usage");
const { readClaudeAccountLimits } = require("./claude-statusline");

const ENGINES = ["claude", "codex"];
const principalId = (engine) => "principal-" + engine;
const STATUS_TTL = 10000;
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
// forme attendue de accounts.json (une clé absente est permise)
const validData = (j) => isObject(j) && (j.accounts === undefined || Array.isArray(j.accounts)) && (j.projects === undefined || isObject(j.projects));

// Copié du settings.json du compte Principal : liste blanche seulement (env, apiKeyHelper et le reste ne passent jamais).
const COPIED = ["permissions", "model", "hooks"];

const slug = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");

function defaultCheck({ findEngine, baseEnv }) {
  const run = (file, args, env) => new Promise((resolve) => {
    execFile(file, args, { env, timeout: 20000, windowsHide: true }, (err, out, errOut) => resolve(String(out || "") + "\n" + String(errOut || "")));
  });
  // renvoie true / false ; jamais le contenu des identifiants
  return async (engine, home) => {
    const found = findEngine(engine);
    if (!found) return false;
    const env = { ...baseEnv() };
    if (home) env[engine === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"] = home;
    if (engine === "claude") {
      const text = await run(found.file, [...found.prefix, "auth", "status"], env);
      try { return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).loggedIn === true; } catch (e) { return false; }
    }
    const text = await run(found.file, [...found.prefix, "login", "status"], env);
    return /Logged in/.test(text) && !/Not logged in/i.test(text);
  };
}

function createAccounts({ dataDir, emit = () => {}, pty = null, findEngine = null, baseEnv = null, inUse = () => false, check = null, principalSettings = null, onLogin = () => {} }) {
  const file = path.join(dataDir, "accounts.json");
  const root = path.join(dataDir, "accounts");
  const checker = check || defaultCheck({ findEngine, baseEnv });
  const statusCache = new Map(); // id -> { at, value }
  const quotaCaches = new Map(); // id -> cache des fichiers de session Codex
  const logins = new Map();      // termId -> pty

  const read = () => {
    const j = readJson(file, {}, validData);
    return { accounts: j.accounts || [], projects: j.projects || {} };
  };
  const write = (data) => writeJson(file, data);

  const principal = (engine) => ({ id: principalId(engine), label: "Principal", engine, principal: true, dir: null });
  const all = () => [...ENGINES.map(principal), ...read().accounts.map((a) => ({ ...a, principal: false }))];
  const get = (id) => all().find((a) => a.id === id) || null;

  async function connected(a) {
    const hit = statusCache.get(a.id);
    if (hit && Date.now() - hit.at < STATUS_TTL) return hit.value;
    let value = false;
    try { value = !!(await checker(a.engine, a.dir)); } catch (e) {}
    statusCache.set(a.id, { at: Date.now(), value });
    return value;
  }
  const view = async (a) => ({ id: a.id, label: a.label, engine: a.engine, principal: a.principal, connected: await connected(a) });
  const list = async () => Promise.all(all().map(view));

  // Indépendant de list/connected : ces mesures locales ne lancent aucun programme.
  const codexQuotas = () => Promise.all(all().filter((a) => a.engine === "codex").map(async (a) => {
    let cache = quotaCaches.get(a.id);
    if (!cache) { cache = new Map(); quotaCaches.set(a.id, cache); }
    const home = a.principal ? path.join(os.homedir(), ".codex") : a.dir;
    return { id: a.id, ...await readCodexAccountLimits(home, cache) };
  }));

  // Fichier de mesures appartenant à Billy Squad, distinct du dossier Claude et des réglages.
  const claudeQuotaFile = (id) => typeof id === "string" && /^[a-z0-9-]+$/.test(id) ? path.join(dataDir, "claude-quotas", `${id}.json`) : null;
  const claudeQuotas = () => all().filter((a) => a.engine === "claude").map((a) => {
    const file = claudeQuotaFile(a.id);
    const limits = readClaudeAccountLimits(file);
    // Claude écrit les deux fenêtres ensemble. La date du fichier est une approximation.
    if (limits.primary || limits.secondary) {
      try {
        const measuredAt = Math.trunc(fs.statSync(file).mtimeMs);
        if (measuredAt > 0) {
          for (const limit of Object.values(limits)) if (limit) limit.measuredAt = measuredAt;
        }
      } catch { /* Fichier supprimé entre les deux lectures, date inconnue. */ }
    }
    return { id: a.id, ...limits };
  });

  // Dossier d'un compte nouveau : seulement ce qui ne contient aucun secret.
  function seed(a) {
    fs.mkdirSync(a.dir, { recursive: true });
    const skipped = [];
    if (a.engine === "claude") {
      // premier lancement : pas de questions d'accueil dans la fenêtre de l'agent
      fs.writeFileSync(path.join(a.dir, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
      let src = {};
      try { src = principalSettings ? principalSettings() : JSON.parse(fs.readFileSync(path.join(os.homedir(), ".claude", "settings.json"), "utf8")); } catch (e) { src = {}; }
      const out = {};
      for (const k of Object.keys(src || {})) (COPIED.includes(k) ? (out[k] = src[k]) : skipped.push(k));
      if (Object.keys(out).length) fs.writeFileSync(path.join(a.dir, "settings.json"), JSON.stringify(out, null, 2));
    }
    // Codex : config.toml vide (nos réglages passent par -c au lancement)
    return skipped;
  }

  // Même règle pour ajouter et renommer : 40 caractères, pas vide, pas « Principal », pas de doublon par assistant.
  function cleanName(engine, label, selfId) {
    const name = String(label || "").replace(/[\x00-\x1f]/g, " ").trim().slice(0, 40);
    if (!name) throw new Error(t("errors.accounts.nameMissing"));
    if (name.toLowerCase() === "principal" || all().some((a) => a.id !== selfId && a.engine === engine && a.label.toLowerCase() === name.toLowerCase())) throw new Error(t("errors.accounts.nameTaken"));
    return name;
  }

  function add(engine, label) {
    if (!ENGINES.includes(engine)) throw new Error(t("errors.accounts.unknownEngine"));
    const name = cleanName(engine, label, null);
    const data = read();
    let id = `${engine}-${slug(name) || "compte"}`;
    // dossier déjà là sans être dans la liste (accounts.json abîmé) : jamais réutilisé ni écrasé
    const taken = (x) => all().some((a) => a.id === x) || fs.existsSync(path.join(root, x));
    for (let n = 1; taken(id);) id = `${engine}-${slug(name) || "compte"}-${++n}`;
    const account = { id, label: name, engine, dir: path.join(root, id) };
    const skipped = seed(account);
    write({ ...data, accounts: data.accounts.concat(account) });
    emit("accounts:changed");
    return { id, label: name, engine, principal: false, connected: false, skipped };
  }

  // Renommer ne change que le nom affiché : id, dossier, conversations et mesures restent liés.
  async function rename(id, label) {
    const a = get(id);
    if (!a) throw new Error(t("errors.accounts.notFound"));
    if (a.principal) throw new Error(t("errors.accounts.mainNoRename"));
    const name = cleanName(a.engine, label, id);
    if (name === a.label) return view(a);
    const data = read();
    write({ ...data, accounts: data.accounts.map((x) => (x.id === id ? { ...x, label: name } : x)) });
    emit("accounts:changed");
    return view({ ...a, label: name });
  }

  function remove(id) {
    const a = get(id);
    if (!a) throw new Error(t("errors.accounts.notFound"));
    if (a.principal) throw new Error(t("errors.accounts.mainProtected"));
    const data = read();
    if (inUse(id) || Object.values(data.projects).some((p) => p && p[a.engine] === id)) throw new Error(t("errors.accounts.inUse"));
    write({ ...data, accounts: data.accounts.filter((x) => x.id !== id) });
    statusCache.delete(id);
    quotaCaches.delete(id);
    if (a.engine === "claude") {
      const quota = claudeQuotaFile(id);
      if (quota) { try { fs.rmSync(quota, { force: true }); } catch (e) {} }
    }
    // seulement notre propre dossier de données
    const inside = path.relative(root, a.dir);
    if (inside && !inside.startsWith("..") && !path.isAbsolute(inside)) fs.rmSync(a.dir, { recursive: true, force: true });
    emit("accounts:changed");
  }

  // Terminal de connexion : même canaux term:* que les agents, identifiant « login-xxxx ».
  function login(id, { cols = 100, rows = 24 } = {}) {
    const a = get(id);
    if (!a) throw new Error(t("errors.accounts.notFound"));
    if (!pty || !findEngine) throw new Error(t("errors.accounts.loginUnavailable"));
    const found = findEngine(a.engine);
    if (!found) throw new Error(t(a.engine === "claude" ? "errors.launch.claudeMissing" : "errors.launch.codexMissing"));
    const env = { ...baseEnv() };
    if (a.dir) env[a.engine === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"] = a.dir;
    const args = a.engine === "claude" ? ["auth", "login"] : ["login"];
    const termId = "login-" + crypto.randomBytes(4).toString("hex");
    const proc = pty.spawn(found.file, [...found.prefix, ...args], { name: "xterm-256color", cols, rows, cwd: os.homedir(), env });
    logins.set(termId, proc);
    proc.onData((d) => emit("term:data", termId, d));
    proc.onExit(({ exitCode }) => {
      logins.delete(termId);
      statusCache.delete(id);
      onLogin(id);
      emit("term:exit", termId, exitCode);
      emit("accounts:changed");
    });
    return { termId };
  }

  const isLogin = (id) => logins.has(id);
  const write_ = (id, data) => { const p = logins.get(id); if (p) p.write(data); };
  const resize = (id, cols, rows) => { const p = logins.get(id); if (p && cols > 0 && rows > 0) { try { p.resize(cols, rows); } catch (e) {} } };
  const close = (id) => { const p = logins.get(id); if (p) { try { p.kill(); } catch (e) {} } };

  function setProject(dir, engine, id) {
    if (!ENGINES.includes(engine)) throw new Error(t("errors.accounts.unknownEngine"));
    if (id) {
      const a = get(id);
      if (!a || a.engine !== engine) throw new Error(t("errors.accounts.engineMismatch"));
    }
    const data = read();
    const key = norm(dir);
    const mine = { ...(data.projects[key] || {}) };
    if (!id || id === principalId(engine)) delete mine[engine]; else mine[engine] = id;
    if (Object.keys(mine).length) data.projects[key] = mine; else delete data.projects[key];
    write(data);
    emit("accounts:changed");
    return projectAccounts(dir);
  }
  const projectAccounts = (dir) => ({ ...(read().projects[norm(dir)] || {}) });

  // Compte réel d'un agent : sa propre exception, sinon celui du projet, sinon Principal.
  function resolve(engine, override, dir) {
    for (const id of [override, dir && projectAccounts(dir)[engine]]) {
      const a = id && get(id);
      if (a && a.engine === engine) return { id: a.id, label: a.label, dir: a.dir };
    }
    const p = principal(engine);
    return { id: p.id, label: p.label, dir: null };
  }
  const valid = (engine, id) => { const a = get(id); if (!a || a.engine !== engine) throw new Error(t("errors.accounts.engineMismatch")); return a; };

  // dossiers de config de tous les comptes d'un assistant (null = Principal)
  const homes = (engine) => [null, ...read().accounts.filter((a) => a.engine === engine).map((a) => a.dir)];

  const labels = (engine) => all().filter((a) => a.engine === engine).map((a) => ({ dir: a.dir, label: a.label }));

  return { homes, labels, list, codexQuotas, claudeQuotas, claudeQuotaFile, add, rename, remove, login, setProject, projectAccounts, resolve, valid, isLogin, write: write_, resize, close, get };
}

module.exports = { createAccounts, COPIED, principalId };
