"use strict";
// Modèles par compte : caches et réponses fictifs, faux terminal, aucun assistant lancé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tempDir, readJson } = require("./helpers");

let procs = [], hooks = null, peers = {};
const ptyFile = require.resolve("node-pty");
require.cache[ptyFile] = { id: ptyFile, filename: ptyFile, loaded: true, exports: { spawn: (file, args, o) => {
  const p = { pid: 0, args, env: o.env, onData: (cb) => { p.data = cb; }, onExit: (cb) => { p.exit = cb; }, write() {}, kill() {}, resize() {} };
  procs.push(p);
  return p;
} } };
require("../main/platform").killTree = () => {};
const busModule = require("../main/bus"), realBus = busModule.createBus;
busModule.createBus = (options) => {
  hooks = options;
  const bus = realBus(options), register = bus.register;
  bus.register = (info) => { const reg = register(info); peers[info.name] = reg.peer; return reg; };
  return Object.assign(bus, { url: () => "http://127.0.0.1:1/mcp" });
};
const { createAgents } = require("../main/agents");
const { createAccounts } = require("../main/accounts");
const { createSettings } = require("../main/settings");
const { createModelLists, permits, levelsFor, MODEL } = require("../main/model-lists");
const { otherModel } = require("../main/agent-model");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check) { for (const end = Date.now() + 5000; Date.now() < end;) { const v = check(); if (v) return v; await sleep(50); } assert.fail("attente trop longue : " + check); }
const opt = (p, name) => (p.args.includes(name) ? p.args[p.args.indexOf(name) + 1] : null);
const conf = (p, key) => { const x = p.args.find((a) => a.startsWith(key + "=")); return x ? JSON.parse(x.slice(key.length + 1)) : null; };
const codex = (...models) => JSON.stringify({ models: models.map(([slug, efforts, priority = 1, visibility = "list"]) => ({ slug, priority, visibility, supported_reasoning_levels: efforts.map((effort) => ({ effort })) })) });
const claude = (...values) => values.map(([value, resolvedModel, supportedEffortLevels = ["low", "high", "max"]]) => ({ value, resolvedModel, displayName: "Nom " + value, supportedEffortLevels, secret: "x" }));
const ALL = ["low", "medium", "high", "xhigh", "max"];

function setup(t) {
  const dir = tempDir(t), bin = path.join(dir, "bin"), project = path.join(dir, "Projet"), data = path.join(dir, "data");
  const old = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  for (const d of [bin, project, path.join(dir, "codex")]) fs.mkdirSync(d);
  for (const f of ["claude", "claude.exe", "codex", "codex.exe"]) fs.writeFileSync(path.join(bin, f), "");
  process.env.PATH = bin; process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude"); process.env.CODEX_HOME = path.join(dir, "codex");
  procs = []; peers = {};
  const sent = [], asked = [], answers = {}, on = { connected: true, now: Date.now() };
  const accounts = createAccounts({ dataDir: data, check: async () => on.connected, principalSettings: () => ({}) });
  accounts.codexQuotas = async () => []; accounts.claudeQuotas = async () => [];
  const asker = (engine) => async (found, env) => {
    const home = env[engine === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"];
    asked.push([engine, home]);
    const answer = answers[home];
    if (engine === "codex" && answer) fs.writeFileSync(path.join(home, "models_cache.json"), answer);
    return answer || null;
  };
  const make = () => createModelLists({ dataDir: data, accounts, findEngine: () => ({ file: "x", prefix: [] }), baseEnv: () => ({ ...process.env }), askers: { claude: asker("claude"), codex: asker("codex") }, now: () => on.now });
  const lists = make(), settings = createSettings(data, path.join(dir, "none.json"));
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: data, settings, accounts, modelLists: lists, emit: (...a) => sent.push(a) });
  t.after(() => { agents.stop(); for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const account = (engine, label, list) => { const { id } = accounts.add(engine, label), home = accounts.get(id).dir; if (engine === "codex" && list) fs.writeFileSync(path.join(home, "models_cache.json"), list); return { id, home }; };
  const refusals = () => sent.filter(([c]) => c === "agents:modelRefused").map(([, r]) => r);
  return { dir, project, data, accounts, lists, make, settings, agents, account, asked, answers, on, refusals, view: (id) => agents.list().find((a) => a.id === id) };
}
const slugs = (list) => list.models.map((m) => m.slug);

test("Codex : chaque compte a sa liste et ses efforts, jamais ceux d'un autre", (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(process.env.CODEX_HOME, "models_cache.json"), codex(["luna", ALL]));
  const big = s.account("codex", "Grand", codex(["sol", [...ALL, "ultra"], 2], ["astra", [...ALL, "ultra", "persistent"], 1], ["cache", ALL, 0, "hide"]));
  const empty = s.account("codex", "Vide"), broken = s.account("codex", "Abime", "{");
  assert.deepEqual(slugs(s.lists.get("codex", "principal-codex")), ["luna"]);
  const list = s.lists.get("codex", big.id);
  assert.deepEqual([slugs(list), list.top, permits(list, "cache"), permits(list, "luna")], [["sol", "astra"], "astra", true, false]);
  assert.deepEqual([levelsFor(list, "astra").at(-1), levelsFor(list, "").includes("ultra"), levelsFor(list, "").includes("persistent")], ["persistent", true, false]);
  for (const id of [empty.id, broken.id, "absent"]) assert.deepEqual([s.lists.get("codex", id).known, slugs(s.lists.get("codex", id))], [false, []]);
  assert.equal(s.lists.get("claude", big.id).known, false, "mauvais assistant");
  // menu avant ouverture : compte du projet, ou compte donné
  s.accounts.setProject(s.project, "codex", big.id);
  const info = s.agents.modelChoices("dev", "codex", s.project);
  assert.deepEqual([info.models.map((m) => m.slug), info.account, info.efforts.astra.includes("persistent")], [["sol", "astra"], { id: big.id, label: "Grand" }, true]);
  assert.deepEqual(s.agents.modelChoices("dev", "codex", s.project, "principal-codex").models.map((m) => m.slug), ["luna"]);
  assert.deepEqual([s.agents.modelChoices("dev", "codex", s.project, empty.id).known, s.agents.modelChoices("dev", "codex", s.project, empty.id).models], [false, []]);
});

test("liste inconnue : demandée une fois au programme du compte, seulement s'il est connecté", async (t) => {
  const s = setup(t), a = s.account("codex", "Neuf"), c = s.account("claude", "Perso");
  s.on.connected = false;
  await s.lists.ensure(a.id);
  assert.deepEqual([s.asked, s.lists.get("codex", a.id).known], [[], false], "non connecté : rien demandé");
  s.on.connected = true; s.on.now += 61000;
  s.accounts.list = async () => [a, c].map((x) => ({ id: x.id, connected: true }));
  s.answers[a.home] = codex(["astra", ALL]);
  s.answers[c.home] = claude(["default", "claude-opus-5-5"], ["opus", "claude-opus-5-5"], ["claude-haiku-4-5-20251001", "claude-haiku-4-5-20251001", []], ["mauvais nom", "x"]);
  await Promise.all([s.lists.ensure(a.id), s.lists.ensure(a.id), s.lists.ensure(c.id)]);
  assert.deepEqual(s.asked, [["codex", a.home], ["claude", c.home]]);
  assert.deepEqual(slugs(s.lists.get("codex", a.id)), ["astra"]);
  const list = s.lists.get("claude", c.id);
  assert.deepEqual([slugs(list), permits(list, "claude-opus-5-5"), permits(list, "opus[1m]"), permits(list, "opusplan"), permits(list, "sonnet")], [["opus", "claude-haiku-4-5-20251001"], true, true, true, false]);
  assert.deepEqual(levelsFor(list, "claude-haiku-4-5-20251001"), [], "modèle sans effort");
  // gardée après un redémarrage, sans champ inconnu ; fichier abîmé = inconnue
  const file = path.join(s.data, "model-lists.json");
  assert.equal(fs.readFileSync(file, "utf8").includes("secret"), false);
  assert.deepEqual(slugs(s.make().get("claude", c.id)), ["opus", "claude-haiku-4-5-20251001"]);
  fs.writeFileSync(file, "{");
  const unknown = s.make().get("claude", c.id);
  assert.deepEqual([unknown.known, slugs(unknown)], [false, ["opus", "sonnet", "haiku", "fable"]]);
  // vieille d'un jour : renouvelée ; réponse vide : l'ancienne reste
  s.on.now += 2 * 86400000; delete s.answers[c.home];
  await s.lists.ensure(c.id); await sleep(20);
  assert.deepEqual([s.asked.length, s.lists.get("claude", c.id).known], [3, true]);
});

test("changement de compte : modèle non proposé dit au joueur, retour explicite au modèle par défaut", async (t) => {
  const s = setup(t);
  const big = s.account("codex", "Grand", codex(["astra", [...ALL, "ultra"]])), small = s.account("codex", "Petit", codex(["luna", ALL, 2], ["mini", ALL, 1]));
  const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project, account: big.id, choice: { model: "astra", effort: "ultra" } });
  assert.deepEqual([v.launched, v.refused], [{ model: "astra", effort: "ultra" }, null]);
  assert.throws(() => s.agents.setModel(v.id, { model: "luna", effort: "" }, true), /invalidModel|starting/);
  const moved = s.agents.setAccount(v.id, small.id);
  assert.deepEqual([moved.choice, moved.launched.model, moved.refused], [{ model: "", effort: "" }, "", { model: "astra", effort: "ultra", account: "Petit" }]);
  assert.equal(conf(procs.at(-1), "model"), null);
  assert.deepEqual(s.refusals().map((r) => [r.name, r.model, r.account]), [["dev", "astra", "Petit"]]);
  // compte à liste inconnue : on ne juge pas
  const unknown = s.account("codex", "Neuf");
  const again = s.agents.open({ role: "ui-ux", engine: "codex", projectDir: s.project, account: big.id, choice: { model: "astra", effort: "" } });
  assert.equal(s.agents.setAccount(again.id, unknown.id).launched.model, "astra");
  assert.equal(s.refusals().length, 1);
});

test("conversation Codex reprise sur un autre compte : son ancien modèle n'est pas gardé en silence", async (t) => {
  const s = setup(t);
  const big = s.account("codex", "Grand", codex(["astra", ALL])), small = s.account("codex", "Petit", codex(["luna", ALL, 2], ["mini", ALL, 1]));
  const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project, account: big.id });
  hooks.onConnected(peers.dev);
  // conversation notée par Codex dans le dossier du compte
  const thread = "01234567-89ab-7def-8123-456789abcdef", day = path.join(big.home, "sessions", "2026", "12", "24");
  fs.mkdirSync(day, { recursive: true });
  const session = /Identifiant de session : ([0-9a-f-]+)/.exec(procs[0].args.join("\n").replace(/\\n/g, "\n"))[1];
  fs.writeFileSync(path.join(day, `rollout-2026-12-24T10-00-00-${thread}.jsonl`), [
    { type: "session_meta", payload: { id: thread, cwd: s.project, timestamp: new Date().toISOString(), base_instructions: { text: "Identifiant de session : " + session } } },
    { type: "turn_context", payload: { model: "astra", effort: "low" } }].map((x) => JSON.stringify(x)).join("\n") + "\n");
  s.agents.pause(v.id); s.agents.unpause(v.id);
  const resumed = procs.at(-1).args.includes("resume");
  const moved = s.agents.setAccount(v.id, small.id);
  assert.equal(resumed, true, "conversation retrouvée");
  assert.deepEqual([moved.launched.model, moved.refused], ["mini", { model: "astra", effort: "", account: "Petit" }]);
});

test("réglage du rôle non proposé au compte : dit au joueur, réglage gardé pour les autres comptes", (t) => {
  const s = setup(t);
  const big = s.account("codex", "Grand", codex(["astra", [...ALL, "ultra"]])), small = s.account("codex", "Petit", codex(["luna", ALL]));
  s.settings.setModel("dev", "codex", "astra", "", s.lists.get("codex", big.id));
  s.settings.setEffort("dev", "codex", "ultra", "", s.lists.get("codex", big.id));
  assert.throws(() => s.settings.setEffort("dev", "codex", "persistent", "", s.lists.get("codex", big.id)));
  const a = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project, account: small.id });
  assert.deepEqual([a.launched, a.refused], [{ model: "", effort: "" }, { model: "astra", effort: "ultra", account: "Petit" }]);
  const info = s.agents.modelInfo(a.id);
  assert.deepEqual([info.role.model, info.roleRefused], ["", "astra"]);
  const b = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project, account: big.id });
  assert.deepEqual([b.launched, b.refused], [{ model: "astra", effort: "ultra" }, null]);
});

test("équipe : modèle vérifié avec la liste du compte choisi", async (t) => {
  const s = setup(t), T = s.agents.teams;
  const big = s.account("codex", "Grand", codex(["astra", ALL])), small = s.account("codex", "Petit", codex(["luna", ALL]));
  const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project, account: big.id, choice: { model: "astra", effort: "" } });
  const { id } = T.save(s.project, "A");
  s.agents.kill(v.id);
  assert.deepEqual((await T.plan(s.project, id)).agents[0].problems, []);
  assert.deepEqual((await T.plan(s.project, id, { dev: { account: small.id } })).agents[0].problems, ["model"]);
  assert.deepEqual((await T.plan(s.project, id, { dev: { account: small.id, model: "luna" } })).agents[0].problems, []);
});

test("Claude remplace ou refuse le modèle : signalé une fois, dès que c'est mesuré", async (t) => {
  assert.deepEqual([["opus", "claude-opus-5-6"], ["opus", "claude-sonnet-5-6"], ["claude-opus-5-5", "claude-opus-5-5[1m]"], ["claude-opus-5-5", "claude-opus-5-6"], ["best", "claude-opus-5-6"], ["", "x"]].map(([a, b]) => otherModel("claude", a, b)), [false, true, false, true, false, false]);
  const s = setup(t);
  const v = s.agents.open({ role: "dev", engine: "claude", projectDir: s.project, choice: { model: "fable", effort: "" } });
  hooks.onConnected(peers.dev);
  const mcp = path.join(s.dir, "mcp"), measure = path.join(mcp, fs.readdirSync(mcp).find((x) => x.startsWith("rappel-dev-")).replace("rappel", "model").replace(".txt", ".json"));
  fs.writeFileSync(measure, JSON.stringify({ model: "claude-opus-5-6", name: "Opus 5.6" }));
  await until(() => s.refusals().length);
  await sleep(1200);
  assert.deepEqual(s.refusals().map((r) => [r.model, r.used]), [["fable", "Opus 5.6"]]);
  assert.equal(s.view(v.id).refused.used, "Opus 5.6");
  // refus au premier message
  const session = opt(procs[0], "--session-id"), dir = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "p"), file = path.join(dir, session + ".jsonl");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: "1", timestamp: new Date().toISOString(), message: { role: "user", content: "Bonjour" } }) + "\n");
  await sleep(1500);
  fs.appendFileSync(file, JSON.stringify({ type: "assistant", uuid: "2", isApiErrorMessage: true, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: "There's an issue with the selected model (fable)." }] } }) + "\n");
  await until(() => s.refusals().some((r) => r.failed));
});

test("équipes illisibles : signalées avec leur copie ; copie ratée = erreur", (t) => {
  const s = setup(t), T = s.agents.teams, file = path.join(s.data, "teams.json");
  assert.equal(T.readIssue(), false);
  fs.mkdirSync(s.data, { recursive: true });
  fs.writeFileSync(file, "{abîmé");
  assert.deepEqual([T.readIssue(), T.list(s.project)], [true, []]);
  assert.equal(fs.readdirSync(s.data).filter((x) => x.startsWith("teams.json.illisible-")).length, 1);
  const copy = fs.copyFileSync;
  fs.writeFileSync(file, "{encore abîmé");
  fs.copyFileSync = () => { throw new Error("disque plein"); };
  try { assert.throws(() => T.readIssue(), /copyFailed/); } finally { fs.copyFileSync = copy; }
  assert.equal(T.readIssue(), true);
  fs.writeFileSync(file, "{}");
  assert.equal(T.readIssue(), false);
});

// Demande de liste qui attend qu'on la libère.
function slowLists(s) {
  const waits = [];
  s.lists.ensure = (id) => new Promise((free) => waits.push({ id, free }));
  return waits;
}

test("reconnexion pendant une demande : l'ancienne réponse est jetée, l'ancienne liste oubliée", async (t) => {
  const s = setup(t), c = s.account("claude", "Perso"), x = s.account("codex", "Neuf", codex(["ancien", ALL]));
  const asks = [];
  s.accounts.list = async () => [c, x].map(({ id }) => ({ id, connected: true }));
  const ask = () => new Promise((answer) => asks.push(answer));
  const lists = createModelLists({ dataDir: s.data, accounts: s.accounts, findEngine: () => ({}), baseEnv: () => ({}), askers: { claude: ask, codex: async () => null }, now: () => s.on.now });
  const first = lists.ensure(c.id);
  await until(() => asks.length === 1);
  const again = lists.changed(c.id);
  asks[0](claude(["opus", "claude-opus-5-6"]));
  await until(() => asks.length === 2);
  assert.equal(lists.get("claude", c.id).known, false, "réponse d'avant la reconnexion");
  asks[1](claude(["haiku", "claude-haiku-5-5"]));
  await Promise.all([first, again]);
  assert.deepEqual(slugs(lists.get("claude", c.id)), ["haiku"]);
  // nouvelle connexion dont la demande échoue : rien de l'ancien abonnement, même après un redémarrage
  const failed = lists.changed(c.id);
  await until(() => asks.length === 3);
  asks[2](null);
  await failed;
  assert.deepEqual([lists.get("claude", c.id).known, s.make().get("claude", c.id).known], [false, false]);
  assert.equal(lists.get("codex", x.id).known, true);
  s.on.now += 60000;
  await lists.changed(x.id);
  assert.equal(lists.get("codex", x.id).known, false, "fichier Codex d'avant la reconnexion");
});

test("nom de modèle : commence par une lettre ou un chiffre", () => {
  assert.deepEqual(["-x", "--model", ".x", "[1m]", "", "a".repeat(61)].filter((m) => MODEL.test(m)), []);
  assert.deepEqual(["opus[1m]", "claude-opus-5-6", "5x", "a".repeat(60)].filter((m) => !MODEL.test(m)), []);
});

test("compte supprimé pendant l'attente : refusé, jamais remplacé par un autre", async (t) => {
  const s = setup(t), waits = slowLists(s), gone = s.account("codex", "Parti"), gone2 = s.account("codex", "Parti 2");
  const opening = s.agents.openWhenReady({ role: "dev", engine: "codex", projectDir: s.project, account: gone.id });
  s.accounts.remove(gone.id); waits[0].free();
  await assert.rejects(opening, /accountGone/);
  assert.equal(procs.length, 0);
  await assert.rejects(s.agents.openWhenReady({ role: "dev", engine: "codex", projectDir: s.project, account: gone.id }), /accountGone/, "déjà supprimé");
  // agent ouvert : il garde son compte
  const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project });
  const moving = s.agents.setAccountWhenReady(v.id, gone2.id);
  s.accounts.remove(gone2.id); waits[1].free();
  await assert.rejects(moving, /accountGone/);
  assert.deepEqual([procs.length, s.view(v.id).account.id], [1, "principal-codex"]);
  // compte du projet, retiré du projet puis supprimé
  const own = s.account("codex", "Projet");
  s.accounts.setProject(s.project, "codex", own.id);
  const byProject = s.agents.openWhenReady({ role: "ui-ux", engine: "codex", projectDir: s.project });
  s.accounts.setProject(s.project, "codex", null); s.accounts.remove(own.id); waits[2].free();
  await assert.rejects(byProject, /accountGone/);
  assert.equal(procs.length, 1);
});

test("deux changements de compte rapprochés : le dernier demandé gagne", async (t) => {
  for (const order of [[0, 1], [1, 0]]) {
    const s = setup(t), waits = slowLists(s), a = s.account("codex", "A"), b = s.account("codex", "B");
    const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project });
    const asks = [s.agents.setAccountWhenReady(v.id, a.id), s.agents.setAccountWhenReady(v.id, b.id)];
    for (const i of order) { waits[i].free(); await sleep(5); }
    const [first, last] = await Promise.all(asks);
    assert.deepEqual([first, last.account.id, s.agents.list().map((x) => x.account.id), procs.length], [null, b.id, [b.id], 2]);
  }
});

test("projet en pause ou arrêté pendant l'attente : rien n'est ouvert", async (t) => {
  const s = setup(t), waits = slowLists(s), a = s.account("codex", "A");
  const run = async (action, halt) => { const p = action(); halt(); waits.at(-1).free(); await assert.rejects(p, /haltedMeanwhile/); };
  const opening = () => s.agents.openWhenReady({ role: "dev", engine: "codex", projectDir: s.project });
  await run(opening, () => s.agents.pauseProject(s.project));
  await run(opening, () => s.agents.stopProject(s.project));
  await run(opening, () => s.agents.archiveProject(s.project));
  await run(() => s.agents.resumeWhenReady(s.project, {}, s.lists.ensure("x")), () => s.agents.pauseProject(s.project));
  assert.equal(procs.length, 0);
  const v = s.agents.open({ role: "dev", engine: "codex", projectDir: s.project });
  await run(() => s.agents.setAccountWhenReady(v.id, a.id), () => s.agents.pause(v.id));
  assert.deepEqual([procs.length, s.view(v.id).status], [1, "paused"]);
  await run(() => s.agents.setAccountWhenReady(v.id, a.id), () => s.agents.stopProject(s.project));
  // un autre projet n'est pas concerné ; application fermée : rien
  const other = path.join(s.dir, "Autre"), p = opening();
  fs.mkdirSync(other); s.agents.pauseProject(other); waits.at(-1).free();
  assert.equal((await p).account.id, "principal-codex");
  await run(() => s.agents.openWhenReady({ role: "ui-ux", engine: "codex", projectDir: s.project }), () => s.agents.stop());
  assert.equal(procs.length, 2);
});
