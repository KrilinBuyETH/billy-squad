"use strict";
// Modèle et effort par agent : faux terminal, dossiers temporaires, aucun assistant lancé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { tempDir, readJson } = require("./helpers");

let procs = [], refuse = false, killed = [], hooks = null, peers = {}, sent = [];
const ptyFile = require.resolve("node-pty");
require.cache[ptyFile] = { id: ptyFile, filename: ptyFile, loaded: true, exports: { spawn: (file, args) => {
  if (refuse) throw new Error("lancement impossible");
  const p = { pid: 0, args, onData: (cb) => { p.data = cb; }, onExit: (cb) => { p.exit = cb; }, write: (d) => p.writes.push(d), writes: [], kill() {}, resize() {} };
  procs.push(p);
  return p;
} } };
require("../main/platform").killTree = (p) => killed.push(p);
const busModule = require("../main/bus");
const realBus = busModule.createBus;
busModule.createBus = (options) => {
  hooks = options;
  const bus = realBus(options), register = bus.register;
  bus.register = (info) => { const reg = register(info); peers[info.name] = reg.peer; return reg; };
  return Object.assign(bus, { url: () => "http://127.0.0.1:1/mcp" });
};
const { createAgents } = require("../main/agents");
const { createSettings } = require("../main/settings");
const { readCodexActual, readClaudeActual } = require("../main/agent-model");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const opt = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const conf = (args, key) => { const x = args.find((a) => a.startsWith(key + "=")); return x ? JSON.parse(x.slice(key.length + 1)) : null; };

function setup(t, engine = "claude", accounts = null) {
  const dir = tempDir(t), bin = path.join(dir, "bin"), project = path.join(dir, "projet");
  const old = { PATH: process.env.PATH, CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  fs.mkdirSync(bin); fs.mkdirSync(project);
  for (const f of ["codex", "claude", "codex.exe", "claude.exe"]) fs.writeFileSync(path.join(bin, f), "");
  process.env.PATH = bin;
  process.env.CODEX_HOME = path.join(dir, "codex");
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  const cache = path.join(dir, "models_cache.json");
  fs.writeFileSync(cache, JSON.stringify({ models: [
    { slug: "gpt-a", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "ultra" }] },
    { slug: "gpt-b", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] }] }));
  procs = []; killed = []; peers = {}; sent = []; refuse = false;
  const settings = createSettings(path.join(dir, "data"), cache);
  const make = () => createAgents({ configDir: path.join(dir, "mcp"), dataDir: path.join(dir, "data"), settings, accounts: accounts && accounts(dir), emit: (...a) => sent.push(a) });
  const agents = make();
  t.after(() => { agents.stop(); for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const view = agents.open({ role: "dev", engine, projectDir: project, cols: 100, rows: 30 });
  const ready = () => hooks.onConnected(peers.dev);
  ready();
  // une conversation existe sur le disque
  const session = opt(procs[0].args, "--session-id");
  if (session) { const d = path.join(dir, "claude", "projects", "p"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, session + ".jsonl"), "{}\n"); }
  const show = async (text) => { procs.at(-1).data("\x1b[2J\x1b[H" + text.replace(/\n/g, "\r\n")); await sleep(20); };
  const member = () => readJson(path.join(dir, "data", "projects.json"))[0].members[0];
  return { dir, project, settings, agents, make, view, ready, session, show, member, now: () => agents.list()[0] };
}

test("changement : même case, même conversation, choix transmis et mémorisé, rôle intact", async (t) => {
  const s = setup(t);
  await sleep(1050); // écran calme
  const r = s.agents.setModel(s.view.id, { model: "opus", effort: "high" });
  assert.equal(r.agent.id, s.view.id);
  const args = procs[1].args;
  assert.deepEqual([opt(args, "--model"), opt(args, "--effort"), opt(args, "--resume")], ["opus", "high", s.session]);
  assert.deepEqual(killed, [procs[0]]);
  assert.deepEqual([s.member().model, s.member().effort, s.member().sessionId], ["opus", "high", s.session]);
  assert.deepEqual([s.settings.model("dev", "claude"), s.settings.effort("dev", "claude")], ["", ""]);
  assert.deepEqual(procs.flatMap((p) => p.writes), [], "rien n'est tapé dans le terminal");
  assert.ok(sent.some(([c, id, d]) => c === "term:data" && id === s.view.id && d === "\x1bc"));
});

test("choix gardé après pause, relance, et réouverture de l'application", async (t) => {
  const s = setup(t);
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "opus", effort: "high" }); s.ready();
  s.agents.pause(s.view.id); s.agents.unpause(s.view.id);
  assert.equal(opt(procs.at(-1).args, "--model"), "opus"); s.ready();
  const again = s.agents.restart(s.view.id);
  assert.equal(opt(procs.at(-1).args, "--effort"), "high");
  s.agents.stopAgent(again.id);
  const other = s.make();
  t.after(() => other.stop());
  other.resume(s.project);
  assert.deepEqual([opt(procs.at(-1).args, "--model"), opt(procs.at(-1).args, "--resume")], ["opus", s.session]);
});

test("en pause : enregistré sans rien lancer, appliqué à la reprise", (t) => {
  const s = setup(t);
  s.agents.pause(s.view.id);
  assert.equal(s.agents.setModel(s.view.id, { model: "haiku", effort: "" }).agent.launched.model, "haiku");
  assert.equal(procs.length, 1);
  s.agents.unpause(s.view.id);
  assert.equal(opt(procs[1].args, "--model"), "haiku");
});

test("retour au réglage du rôle : modèle du rôle, sinon défaut explicite (la reprise garderait l'ancien)", async (t) => {
  const s = setup(t);
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "opus", effort: "max" }); s.ready();
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "", effort: "" }); s.ready();
  assert.deepEqual([opt(procs.at(-1).args, "--model"), opt(procs.at(-1).args, "--effort")], ["default", null]);
  assert.equal("model" in s.member(), false);
  s.settings.setModel("dev", "claude", "sonnet");
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "", effort: "low" });
  assert.deepEqual([opt(procs.at(-1).args, "--model"), opt(procs.at(-1).args, "--effort")], ["sonnet", "low"]);
});

test("valeurs inventées par l'interface : refusées, rien ne bouge", async (t) => {
  const s = setup(t);
  await sleep(1050);
  for (const bad of [null, {}, { model: "opus" }, { model: "--dangerously", effort: "" }, { model: "inconnu", effort: "" }, { model: "opus", effort: "ultra" }, { model: ["opus"], effort: "" }]) {
    assert.throws(() => s.agents.setModel(s.view.id, bad, true));
  }
  assert.equal(procs.length, 1);
  assert.equal(killed.length, 0);
});

test("agent occupé : demande une confirmation, puis obéit", async (t) => {
  const s = setup(t);
  await s.show("* Travail… (esc to interrupt)");
  await sleep(1050);
  assert.deepEqual(s.agents.setModel(s.view.id, { model: "opus", effort: "" }), { busy: true });
  assert.equal(procs.length, 1);
  assert.equal(s.now().choice.model, "");
  s.agents.setModel(s.view.id, { model: "opus", effort: "" }, true);
  assert.equal(procs.length, 2);
});

test("dialogue ouvert ou texte en cours : refus, même confirmé", async (t) => {
  const s = setup(t);
  await s.show("Autoriser ?\n❯ 1. Oui\n  2. Non");
  assert.throws(() => s.agents.setModel(s.view.id, { model: "opus", effort: "" }, true));
  await s.show("❯ ");
  s.agents.write(s.view.id, "bonjour");
  assert.throws(() => s.agents.setModel(s.view.id, { model: "opus", effort: "" }, true));
  assert.equal(procs.length, 1);
});

test("lancement impossible : ancien agent intact, choix non enregistré", async (t) => {
  const s = setup(t);
  await sleep(1050);
  refuse = true;
  assert.throws(() => s.agents.setModel(s.view.id, { model: "opus", effort: "" }), /lancement impossible/);
  assert.deepEqual([killed.length, s.now().status, s.now().choice.model, s.member().model], [0, "ready", "", undefined]);
  s.agents.write(s.view.id, "x");
  assert.deepEqual(procs[0].writes, ["x"]);
});

test("le nouveau quitte avant d'être prêt : ancien réglage remis, conversation gardée", async (t) => {
  const s = setup(t);
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "opus", effort: "" });
  procs[1].exit({ exitCode: 1 });
  assert.equal(procs.length, 3);
  assert.deepEqual([opt(procs[2].args, "--model"), opt(procs[2].args, "--resume"), s.member().model], [null, s.session, undefined]);
  assert.ok(sent.some(([c]) => c === "agents:modelFailed"));
  procs[2].exit({ exitCode: 1 }); // pas de boucle
  assert.equal(procs.length, 3);
  assert.equal(s.now().status, "exited");
});

test("Codex : effort selon le modèle, options -c, reprise", async (t) => {
  const s = setup(t, "codex");
  await sleep(1050);
  assert.throws(() => s.agents.setModel(s.view.id, { model: "gpt-b", effort: "ultra" }));
  s.agents.setModel(s.view.id, { model: "gpt-a", effort: "ultra" });
  assert.deepEqual([conf(procs[1].args, "model"), conf(procs[1].args, "model_reasoning_effort")], ["gpt-a", "ultra"]);
  assert.deepEqual(s.agents.modelInfo(s.view.id).efforts["gpt-b"], ["low", "high"]);
});

test("modèle, puis compte, puis effort, puis pause : tout est gardé, même conversation", async (t) => {
  let homeB = null;
  const s = setup(t, "claude", (dir) => {
    homeB = path.join(dir, "compte-b");
    return { valid() {}, claudeQuotaFile: () => null, homes: () => [null, homeB], projectAccounts: () => ({}),
      resolve: (_e, id) => (id === "b" ? { id: "b", label: "B", dir: homeB } : { id: "principal-claude", label: "Principal", dir: null }) };
  });
  const last = () => { const p = procs.at(-1); return [opt(p.args, "--model"), opt(p.args, "--effort"), opt(p.args, "--resume")]; };
  await sleep(1050);
  s.agents.setModel(s.view.id, { model: "opus", effort: "" }); s.ready();
  const b = s.agents.setAccount(s.view.id, "b"); s.ready();
  assert.deepEqual([b.account.id, ...last()], ["b", "opus", null, s.session]);
  await sleep(1050);
  const r = s.agents.setModel(b.id, { model: "opus", effort: "max" }); s.ready();
  assert.deepEqual([r.agent.account.id, ...last()], ["b", "opus", "max", s.session]);
  s.agents.pause(b.id); s.agents.unpause(b.id); s.ready();
  assert.deepEqual([s.now().account.id, ...last()], ["b", "opus", "max", s.session]);
  assert.deepEqual([s.member().account, s.member().model, s.member().effort], ["b", "opus", "max"]);
});

test("avant l'ouverture : choix vérifié, transmis, propre à cet agent ; valeur d'un autre assistant refusée", (t) => {
  const s = setup(t);
  const open = (engine, choice) => s.agents.open({ role: "testeur", engine, projectDir: s.project, choice });
  for (const [engine, choice] of [["codex", { model: "opus", effort: "" }], ["claude", { model: "gpt-a", effort: "" }], ["codex", { model: "gpt-b", effort: "ultra" }], ["claude", "opus"]]) assert.throws(() => open(engine, choice));
  assert.equal(procs.length, 1);
  assert.equal(s.agents.list().length, 1);
  const a = open("codex", { model: "gpt-a", effort: "ultra" });
  assert.deepEqual([conf(procs[1].args, "model"), conf(procs[1].args, "model_reasoning_effort"), a.choice], ["gpt-a", "ultra", { model: "gpt-a", effort: "ultra" }]);
  assert.equal(s.settings.model("testeur", "codex"), "");
  const b = open("codex", null);
  assert.deepEqual([conf(procs[2].args, "model"), b.choice.model], [null, ""]);
  assert.deepEqual(s.agents.modelChoices("dev", "codex", s.project).models.map((m) => m.slug), ["gpt-a", "gpt-b"]);
});

test("mesure Claude : statusline, affichée dès qu'elle change", (t) => {
  const file = path.join(tempDir(t), "m.json");
  const script = path.join(__dirname, "..", "main", "claude-statusline.js");
  spawnSync(process.execPath, [script, "", file], { input: JSON.stringify({ model: { id: "claude-x", display_name: "X 1" }, effort: { level: "low" } }) });
  assert.deepEqual(readClaudeActual(file), { model: "claude-x", name: "X 1", effort: "low" });
  assert.equal(readClaudeActual(file + "absent"), null);
});

test("mesure Codex : seulement les tours ajoutés depuis la relance", (t) => {
  const file = path.join(tempDir(t), "r.jsonl");
  const turn = (model, effort) => JSON.stringify({ type: "turn_context", payload: { model, effort } }) + "\n";
  fs.writeFileSync(file, turn("ancien", "low"));
  const state = { file: null, offset: 0, skip: { file, size: fs.statSync(file).size } };
  assert.equal(readCodexActual(state, file), null);
  fs.appendFileSync(file, turn("gpt-a", "high") + '{"type":"turn_con');
  assert.deepEqual(readCodexActual(state, file), { model: "gpt-a", name: "gpt-a", effort: "high" });
  assert.equal(readCodexActual(state, file), null);
});
