"use strict";
// Écran « Mon équipe » : états, réponses, équipes enregistrées. Journaux et terminal fictifs, aucun assistant lancé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { Terminal } = require("@xterm/headless");
const { tempDir, readJson } = require("./helpers");

let procs = [], hooks = null, peers = {}, refuse = null;
const ptyFile = require.resolve("node-pty");
require.cache[ptyFile] = { id: ptyFile, filename: ptyFile, loaded: true, exports: { spawn: (file, args, o) => {
  if (refuse && refuse(args)) throw new Error("lancement impossible");
  const p = { pid: 0, args, env: o.env, writes: [], onData: (cb) => { p.data = cb; }, onExit: (cb) => { p.exit = cb; }, write: (d) => { p.writes.push(d); if (p.onWrite) p.onWrite(d); }, kill() {}, resize() {} };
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
const { newTurn, readTurn, resolveState, questionOf, readPrompt, readQuestion } = require("../main/team-status");
const { cleanReply } = require("../main/team-reply");
const { readComposer } = require("../main/composer");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 14000) { for (const end = Date.now() + ms; Date.now() < end;) { const v = check(); if (v) return v; await sleep(50); } assert.fail("attente trop longue : " + check); }
const RULE = "─".repeat(60), TITLED = "─".repeat(45) + " dev Boutique ─";
const box = (engine, inner) => `\x1b[2J\x1b[H${engine === "codex" ? RULE : TITLED}\r\n${engine === "codex" ? "›" : "❯"} ${inner}\r\n${RULE}\r\n  modele`;
const HINT = "\x1b[2mTry \"how does app.js work?\"\x1b[22m";
const DIALOG = "\x1b[2J\x1b[HDo you want to run this?\r\n❯ 1. Yes\r\n  2. No\r\nEnter to confirm";

// ---------- lignes de journal, mêmes formes que Claude 2.1.358 et Codex 0.179.0 ----------
const stamp = (at) => new Date(at).toISOString();
let seq = 0;
const C = {
  user: (text, at = Date.now(), more = {}) => ({ type: "user", uuid: "u" + ++seq, timestamp: stamp(at), message: { role: "user", content: text }, ...more }),
  say: (text, at = Date.now(), stop = "end_turn") => ({ type: "assistant", uuid: "a" + ++seq, timestamp: stamp(at), message: { role: "assistant", stop_reason: stop, content: [{ type: "text", text }] } }),
  tool: (name, id, at = Date.now()) => ({ type: "assistant", uuid: "a" + ++seq, timestamp: stamp(at), message: { role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input: {} }] } }),
  result: (id, at = Date.now()) => ({ type: "user", uuid: "u" + ++seq, timestamp: stamp(at), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
};
const X = {
  start: (at = Date.now()) => ({ type: "event_msg", timestamp: stamp(at), payload: { type: "task_started", turn_id: "t" } }),
  user: (text, at = Date.now()) => ({ type: "event_msg", timestamp: stamp(at), payload: { type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text }] } } }),
  done: (text, error = null, at = Date.now()) => ({ type: "event_msg", timestamp: stamp(at), payload: { type: "task_complete", turn_id: "t" + ++seq, last_agent_message: text, error } }),
};
const append = (file, ...lines) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, lines.map((l) => JSON.stringify(l) + "\n").join("")); };
const base = { status: "ready", bornAt: 0, dialog: false, busy: false, quiet: 60000, composer: true, waitingOn: [] };

test("demande : auteur, tâche, messages de l'application et commandes ignorés", () => {
  assert.deepEqual(readPrompt("Corrige le panier\nvite"), { from: "player", text: "Corrige le panier", task: true });
  assert.deepEqual(readPrompt('<pasted_content id="ab">\n[Message de @chef] Tâche : relire\nsuite\n</pasted_content id="ab">'), { from: "chef", text: "relire", task: true });
  assert.equal(readPrompt("[Message de @chef] FYI : fini").task, false);
  assert.equal(readPrompt("[Message de @ui-ux] merci").task, false);
  for (const x of ["", "[Message de @squad] Tâche : x", "<task-notification>x", "This session is being continued from"]) assert.equal(readPrompt(x), null, x);
  assert.equal(readPrompt("a\u202eb\x1b[2J" + "x".repeat(300)).text.length, 140);
  assert.equal(/[\x1b\u202e]/.test(readPrompt("a\u202eb\x1b[2J").text), false);
});

test("question : seulement si le message finit par une question", () => {
  assert.equal(readQuestion("Fait.\n\n**Quel texte afficher ?**").text, "Quel texte afficher ?");
  assert.equal(readQuestion("Quel texte ?\nJ'ai mis « Vide »."), null);
  assert.equal(readQuestion(""), null);
  assert.deepEqual([readQuestion("x".repeat(7000) + "\nOK ?").cut, readQuestion("OK ?").cut], [true, false]);
});

test("journal de Claude : travail, outils, fin, question, coupure, erreur, sous-agent", (t) => {
  const file = path.join(tempDir(t), "s.jsonl"), s = newTurn(), now = Date.now();
  const state = (more) => { readTurn(s, "claude", file); return resolveState({ ...base, ...more }, s); };
  assert.equal(state().state, "idle");
  assert.equal(state({ composer: false }).state, "unknown");
  append(file, C.user("Corriger le panier", now - 9000), C.tool("Bash", "1", now - 8000));
  assert.deepEqual([state({ quiet: 100 }).state, state({ quiet: 100 }).at, s.job.text], ["working", now - 9000, "Corriger le panier"]);
  assert.equal(state().state, "unknown", "écran muet : pas inventé");
  assert.equal(state({ busy: true }).state, "working");
  assert.equal(state({ dialog: true }).state, "permission");
  assert.equal(state({ bornAt: now }).state, "idle", "travail d'un processus précédent");
  append(file, C.result("1"), { ...C.say("Sous-agent ?"), isSidechain: true });
  assert.equal(state({ quiet: 0 }).state, "working");
  append(file, C.say("Fini.", now - 5000));
  assert.deepEqual([state().state, state().at], ["finished", now - 5000]);
  assert.deepEqual(state({ waitingOn: ["ui-ux"] }).waitingOn, ["ui-ux"]);
  append(file, C.user("<command-name>/usage</command-name>"), C.user("meta", now, { isMeta: true }));
  assert.equal(state().state, "finished", "commande locale");
  append(file, C.user("[Message de @chef] Tâche : relire"), C.say("Quel ton ?"));
  assert.deepEqual([state().state, state().ask, s.job], ["waiting", true, { text: "relire", from: "chef" }]);
  const first = questionOf(s, "p1");
  assert.notEqual(first.id, questionOf(s, "p2").id, "autre processus");
  append(file, C.user("court"), C.say("Quel ton ?"));
  readTurn(s, "claude", file);
  assert.notEqual(questionOf(s, "p1").id, first.id, "même question reposée");
  assert.equal(s.job.text, "relire", "la réponse n'est pas un nouveau travail");
  append(file, C.tool("AskUserQuestion", "2"));
  assert.deepEqual([state({ dialog: true }).state, state({ dialog: true }).ask], ["waiting", false], "choix : terminal seulement");
  append(file, C.user([{ type: "text", text: "[Request interrupted by user]" }]));
  assert.equal(state().state, "idle");
  append(file, C.user("suite"), { ...C.say("API Error", now, "stop_sequence"), isApiErrorMessage: true });
  assert.deepEqual([state().state, state().error], ["unknown", true]);
  for (const [status, wanted] of [["paused", "paused"], ["exited", "stopped"], ["starting", "starting"]]) assert.equal(state({ status }).state, wanted);
  assert.equal(state({ status: "starting", dialog: true }).state, "permission");
});

test("journal de Codex : mêmes états", (t) => {
  const file = path.join(tempDir(t), "s.jsonl"), s = newTurn();
  const state = (more) => { readTurn(s, "codex", file); return resolveState({ ...base, ...more }, s).state; };
  append(file, X.start(), X.user("[Message de @chef] Tâche : tester"));
  assert.deepEqual([state({ quiet: 0 }), s.job], ["working", { text: "tester", from: "chef" }]);
  append(file, X.done("Sur quel compte ?"));
  assert.deepEqual([state(), questionOf(s, "p").text], ["waiting", "Sur quel compte ?"]);
  append(file, X.start(), X.user("Deux"), X.done("Fini."));
  assert.deepEqual([state(), s.job.text], ["finished", "tester"]);
  append(file, X.start(), X.done(null, { message: "limite" }));
  assert.equal(state(), "unknown");
});

test("saisie : exemple grisé = vide ; texte, dialogue et écran inconnu reconnus", async () => {
  const read = async (text, engine = "claude") => { const s = new Terminal({ cols: 100, rows: 12, allowProposedApi: true }); await new Promise((r) => s.write(text, r)); return readComposer(s, engine); };
  for (const e of ["claude", "codex"]) {
    assert.deepEqual(await read(box(e, HINT), e), { text: "", empty: true });
    assert.deepEqual(await read(box(e, ""), e), { text: "", empty: true });
    assert.equal((await read(box(e, "\x1b[7mT\x1b[27m\x1b[2mry\x1b[22m"), e)).empty, true, "curseur sur l'exemple");
    assert.deepEqual(await read(box(e, "bonjour"), e), { text: "bonjour", empty: false });
    assert.equal((await read(box(e, "\x1b[7mb\x1b[27m"), e)).empty, false);
  }
  assert.equal(await read(DIALOG), null);
  assert.equal(await read("Continue? (y/n)"), null);
  assert.equal(await read(box("claude", HINT), "codex"), null);
  assert.equal(await read(`${RULE}\r\n! ls\r\n${RULE}`), null, "mode commande");
});

test("texte de la réponse : commandes refusées, caractères cachés retirés avant le contrôle", () => {
  for (const x of ["", "  \n", null, 3, "\x1b"]) assert.equal(cleanReply(x).reason, "empty");
  for (const x of ["/clear", " !ls", "#x", "&x", "?", "exit", "QUIT", ":q", "\u200b/clear", "\ufeff!ls", "\x1b/clear", "\u202e/x"]) assert.equal(cleanReply(x).reason, "command", JSON.stringify(x));
  assert.equal(cleanReply("x".repeat(4001)).reason, "long");
  assert.equal(cleanReply("oui\x1b[201~\r\nnon\t!").text, "oui[201~\nnon !");
  assert.equal(cleanReply("Le « exit » ?").text, "Le « exit » ?");
});

// ---------- avec le vrai agents.js ----------
function team(t) {
  const dir = tempDir(t), bin = path.join(dir, "bin"), project = path.join(dir, "Projet"), data = path.join(dir, "data");
  const old = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  fs.mkdirSync(bin); fs.mkdirSync(project);
  for (const f of ["claude", "claude.exe", "codex", "codex.exe"]) fs.writeFileSync(path.join(bin, f), "");
  process.env.PATH = bin; process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude"); process.env.CODEX_HOME = path.join(dir, "codex");
  procs = []; peers = {}; refuse = null;
  const events = [];
  const accounts = createAccounts({ dataDir: data, check: async () => true, principalSettings: () => ({}) });
  accounts.codexQuotas = async () => []; accounts.claudeQuotas = async () => [];
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: data, settings: createSettings(data, path.join(dir, "none.json")), accounts, emit: (c, v) => events.push([c, v]) });
  t.after(() => { agents.stop(); for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  function open(role, options = {}) {
    const view = agents.open({ role, engine: "claude", projectDir: project, ...options }), proc = procs.at(-1);
    const session = proc.args[proc.args.indexOf("--session-id") + 1], file = path.join(dir, "claude", "projects", "p", session + ".jsonl");
    return { id: view.id, name: view.name, proc, file, ready: () => hooks.onConnected(peers[view.name]) };
  }
  return { dir, data, project, agents, accounts, events, open, status: (id) => agents.teamStatus().find((x) => x.agentId === id), file: path.join(data, "teams.json") };
}
const arg = (p, name) => (p.args.includes(name) ? p.args[p.args.indexOf(name) + 1] : null);

// Assistant fictif : affiche le collage, note la réponse au journal après Entrée.
function alive(o, { show = (x) => x, note = true } = {}) {
  let typed = "";
  o.proc.onWrite = (d) => {
    if (d === "\r") { o.proc.data(box("claude", HINT)); if (note) append(o.file, C.user(typed.trim())); return; }
    const m = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(d);
    if (m) { typed = m[1]; o.proc.data(box("claude", show(typed.trim()))); }
  };
}

test("réponse : envoyée une seule fois, à la bonne question ; doute = rien tapé", async (t) => {
  const s = team(t), o = s.open("dev"), other = s.open("ui-ux");
  append(o.file, C.user("Corriger le panier"), C.say("Quel texte ?"));
  append(other.file, C.user("Relire"), C.say("Lequel ?"));
  o.ready(); other.ready();
  o.proc.data(box("claude", HINT)); other.proc.data(box("claude", HINT));
  const q = (await until(() => { const x = s.status(o.id); return x.canReply && x; })).question;
  const q2 = (await until(() => { const x = s.status(other.id); return x.canReply && x; })).question;
  assert.equal(s.events.filter(([c]) => c === "team:changed").length > 0, true);
  const refused = async (x, reason, id = q.id, text = "Vide") => assert.deepEqual(await s.agents.reply(x.id, id, text), { sent: false, reason });
  await refused(o, "changed", q2.id); await refused(o, "changed", null); await refused(o, "command", q.id, "/clear");
  await refused({ id: "zzz" }, "gone");
  // autorisation ouverte, écran inconnu, brouillon : rien n'est tapé
  o.proc.data(DIALOG); await sleep(50); await refused(o, "dialog");
  assert.deepEqual([s.status(o.id).state, s.status(o.id).canReply], ["permission", false]);
  o.proc.data("\x1b[2J\x1b[HContinue? (y/n)"); await sleep(50); await refused(o, "unsure");
  o.proc.data(box("claude", "brouillon")); await sleep(50); await refused(o, "draft");
  assert.deepEqual(o.proc.writes, []);
  // envoi : double clic compris
  o.proc.data(box("claude", HINT)); await sleep(50); alive(o);
  const both = await Promise.all([s.agents.reply(o.id, q.id, "Panier vide @dev"), s.agents.reply(o.id, q.id, "Panier vide @dev")]);
  assert.deepEqual(both, [{ sent: true }, { sent: false, reason: "busy" }]);
  assert.deepEqual(o.proc.writes, ["\x1b[200~Panier vide @dev \x1b[201~", "\r"]);
  await refused(o, "changed");
  assert.equal(s.status(o.id).job.text, "Corriger le panier");
  // une autorisation s'ouvre pendant le collage : pas d'Entrée
  other.proc.onWrite = () => other.proc.data(DIALOG);
  await refused(other, "unconfirmed", q2.id);
  assert.equal(other.proc.writes.includes("\r"), false);
  other.proc.onWrite = null; other.proc.data(box("claude", "Vide")); await sleep(50);
  await refused(other, "draft", q2.id);
  other.proc.data(box("claude", HINT));
  await until(() => s.status(other.id).canReply);
});

test("réponse : le joueur tape pendant l'envoi, collage modifié, arrêt, non confirmée", async (t) => {
  const s = team(t), all = ["dev", "ui-ux", "chef", "marketing"].map((r) => s.open(r));
  for (const o of all) { append(o.file, C.user("Travail"), C.say("Lequel ?")); o.ready(); o.proc.data(box("claude", HINT)); }
  const ids = new Map();
  for (const o of all) ids.set(o, (await until(() => { const x = s.status(o.id); return x.canReply && x; })).question.id);
  const [typing, altered, dead, silent] = all;
  typing.proc.onWrite = (d) => { if (d.startsWith("\x1b[200")) { typing.proc.data(box("claude", "Vide")); s.agents.write(typing.id, "x"); } };
  alive(altered, { show: (x) => x + " autre" });
  dead.proc.onWrite = () => dead.proc.exit({ exitCode: 1 });
  alive(silent, { note: false });
  const results = await Promise.all(all.map((o) => s.agents.reply(o.id, ids.get(o), "Vide")));
  assert.deepEqual(results.map((r) => r.reason), Array(4).fill("unconfirmed"));
  assert.deepEqual(all.map((o) => o.proc.writes.filter((w) => w === "\r").length), [0, 0, 0, 1]);
});

test("réponse : Entrée partie mais journal en retard = jamais renvoyée ; collage pas affiché = saisie gardée pour lui", async (t) => {
  const s = team(t), late = s.open("dev"), frozen = s.open("ui-ux"), ids = [];
  for (const o of [late, frozen]) { append(o.file, C.user("Travail"), C.say("Lequel ?")); o.ready(); o.proc.data(box("claude", HINT)); }
  for (const o of [late, frozen]) ids.push((await until(() => { const x = s.status(o.id); return x.canReply && x; })).question.id);
  alive(late, { note: false }); // frozen : aucun affichage après le collage
  const results = await Promise.all([s.agents.reply(late.id, ids[0], "Vide"), s.agents.reply(frozen.id, ids[1], "Vide")]);
  assert.deepEqual(results.map((r) => r.reason), ["unconfirmed", "unconfirmed"]);
  // journal en retard : saisie vide à l'écran, mais la question est déjà utilisée
  await sleep(1200);
  assert.equal(s.status(late.id).canReply, false);
  assert.deepEqual(await s.agents.reply(late.id, ids[0], "Vide"), { sent: false, reason: "changed" });
  assert.equal(late.proc.writes.filter((w) => w === "\r").length, 1);
  // écran figé : la saisie vide affichée date d'avant le collage
  assert.equal(s.status(frozen.id).canReply, false);
  assert.deepEqual(await s.agents.reply(frozen.id, ids[1], "Vide"), { sent: false, reason: "draft" });
  frozen.proc.data(box("claude", "Vide")); await sleep(50);
  assert.equal(s.status(frozen.id).canReply, false);
  frozen.proc.data(box("claude", HINT));
  await until(() => s.status(frozen.id).canReply);
});

test("équipe : un agent montré ouvert qui s'arrête avant le clic oblige à remontrer le plan", async (t) => {
  const s = team(t), T = s.agents.teams, dev = s.open("dev"); s.open("ui-ux");
  const { id } = T.save(s.project, "A"), plan = await T.plan(s.project, id), count = procs.length;
  assert.equal(plan.agents[0].open, true);
  dev.proc.exit({ exitCode: 1 });
  const done = T.launch(s.project, id, null, null, plan.stamp);
  assert.deepEqual([done.changed, done.agents.length, procs.length], [true, 0, count]);
  assert.equal(T.launch(s.project, id, null, null, (await T.plan(s.project, id)).stamp).agents.length, 1);
});

test("teams.json : un nom, un rôle ou un identifiant qui n'est pas un texte est refusé", (t) => {
  const s = team(t); s.open("dev");
  s.agents.teams.save(s.project, "A");
  const all = readJson(s.file), key = Object.keys(all)[0], [saved] = all[key], [good] = saved.agents;
  all[key] = [{ ...saved, id: [saved.id] }, { ...saved, agents: [{ ...good, name: ["dev"] }, { ...good, name: "b", role: ["dev"] }, { ...good, name: "ok" }] }];
  fs.writeFileSync(s.file, JSON.stringify(all));
  const list = s.agents.teams.list(s.project);
  assert.deepEqual(list.map((x) => [x.id, x.agents.map((a) => a.name)]), [[saved.id, ["ok"]]]);
});

test("démarrage : copies de passation de plus de 7 jours effacées, le reste gardé", (t) => {
  const dir = tempDir(t), data = path.join(dir, "data"), root = path.join(data, "passations");
  const [old, recent, foreign] = ["dev-0123456789ab", "dev-ba9876543210", "notes"].map((x) => path.join(root, x));
  for (const d of [old, recent, foreign]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "passation.md"), "x"); }
  const day = 86400000;
  for (const [d, age] of [[old, 8], [recent, 6], [foreign, 30]]) fs.utimesSync(d, new Date(Date.now() - age * day), new Date(Date.now() - age * day));
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: data, settings: createSettings(data, path.join(dir, "none.json")), emit() {} });
  t.after(() => agents.stop());
  assert.deepEqual([old, recent, foreign].map((d) => fs.existsSync(d)), [false, true, true]);
});

test("équipe : enregistrer, ouvrir seulement les manquants, compte absent jamais remplacé", async (t) => {
  const s = team(t), T = () => s.agents.teams, two = s.accounts.add("claude", "Perso").id;
  assert.throws(() => T().save(s.project, "Vide"), /noAgents/);
  const dev = s.open("dev", { account: two, choice: { model: "opus", effort: "high" } }), ui = s.open("ui-ux"), cx = s.open("chef", { engine: "codex" });
  const saved = T().save(s.project, " Boutique ");
  assert.deepEqual(saved.agents[0], { name: "dev", role: "dev", engine: "claude", model: "opus", effort: "high", account: two, accountLabel: "Perso" });
  assert.deepEqual([saved.name, saved.agents.length, saved.agents[1].account], ["Boutique", 3, null]);
  assert.throws(() => T().save(s.project, "BOUTIQUE"), /nameTaken/);
  assert.throws(() => T().save(s.project, "\u200b "), /nameMissing/);
  assert.equal(T().rename(s.project, saved.id, "Magasin").agents.length, 3);
  const raw = fs.readFileSync(s.file, "utf8");
  for (const secret of [path.basename(dev.file, ".jsonl"), s.dir, "token", "session"]) assert.equal(raw.includes(secret), false, secret);
  if (process.platform !== "win32") assert.equal(fs.statSync(s.file).mode & 0o777, 0o600);

  assert.deepEqual([(await T().plan(s.project, saved.id)).missing, (await T().plan(s.project, saved.id)).ready], [0, false]);
  s.agents.stopAgent(dev.id); s.agents.kill(cx.id);
  // compte effacé malgré tout
  const accountsFile = path.join(s.data, "accounts.json"), before = fs.readFileSync(accountsFile, "utf8");
  fs.writeFileSync(accountsFile, JSON.stringify({ accounts: [], projects: {} }));
  let plan = await T().plan(s.project, saved.id);
  assert.deepEqual([plan.missing, plan.ready, plan.agents[0].problems, plan.agents[0].accountLabel], [2, false, ["account"], "Perso"]);
  const count = procs.length;
  assert.deepEqual(T().launch(s.project, saved.id, null, null, plan.stamp).problems, [{ key: "dev", name: "dev", problem: "account" }]);
  assert.equal(procs.length, count, "rien lancé");
  const pick = { dev: { account: "principal-claude" } };
  assert.equal(T().launch(s.project, saved.id, pick, null, plan.stamp).changed, true, "plan différent de celui montré");
  plan = await T().plan(s.project, saved.id, pick);
  assert.equal(plan.ready, true);
  fs.writeFileSync(accountsFile, before);
  plan = await T().plan(s.project, saved.id);
  const done = T().launch(s.project, saved.id, undefined, { cols: 90, rows: 20 }, plan.stamp);
  assert.deepEqual([done.agents.map((a) => a.name).sort(), done.errors, procs.length], [["chef", "dev"], [], count + 2]);
  const again = procs.find((p, i) => i >= count && arg(p, "--model"));
  assert.deepEqual([arg(again, "--model"), arg(again, "--effort"), again.env.CLAUDE_CONFIG_DIR], ["opus", "high", s.accounts.get(two).dir]);
  assert.equal(T().launch(s.project, saved.id, undefined, null, plan.stamp).agents.length, 0, "double clic");
  assert.equal(s.agents.list().some((a) => a.id === ui.id), true, "agent actif intact");
  // processus terminé : relancé dans sa case ; échec dit pour cet agent seulement
  ui.proc.exit({ exitCode: 1 });
  plan = await T().plan(s.project, saved.id);
  assert.equal(plan.missing, 1);
  refuse = () => true;
  assert.deepEqual(T().launch(s.project, saved.id, undefined, null, plan.stamp).errors, [{ name: "ui-ux", message: "lancement impossible" }]);
  refuse = null;
  assert.equal(T().launch(s.project, saved.id, undefined, null, plan.stamp).agents[0].id, ui.id);
  assert.deepEqual(T().remove(s.project, saved.id), []);
  assert.throws(() => T().remove(s.project, saved.id), /unknown/);
});

test("teams.json falsifié : champs inconnus, noms dangereux, réglages hors catalogue", async (t) => {
  const s = team(t); s.open("dev");
  const id = s.agents.teams.save(s.project, "A").id, all = readJson(s.file), key = Object.keys(all)[0], good = all[key][0].agents[0];
  all[key][0].agents = [{ ...good, model: "--evil", projectDir: "/", token: "x" }, { ...good }, { ...good, name: "../../x" }, { ...good, name: "b", engine: "sh" }, { ...good, name: "c", role: "inconnu" }, { ...good, name: "d", model: "pas-au-catalogue" }, { ...good, name: "e", effort: "enorme" }, { ...good, name: "f", account: "claude-absent", accountLabel: "Principal" }, 3];
  all["__proto__x"] = "abîmé";
  fs.writeFileSync(s.file, JSON.stringify(all));
  const [x] = s.agents.teams.list(s.project);
  assert.deepEqual(x.agents.map((a) => a.name), ["dev", "c", "d", "e", "f"]);
  assert.deepEqual(Object.keys(x.agents[0]).sort(), ["account", "accountLabel", "effort", "engine", "model", "name", "role"]);
  const plan = await s.agents.teams.plan(s.project, id);
  assert.deepEqual(plan.agents.map((a) => a.problems), [[], ["role"], ["model"], ["effort"], ["account"]]);
  const count = procs.length;
  assert.equal(s.agents.teams.launch(s.project, id, null, null, plan.stamp).problems.length, 4);
  assert.equal(procs.length, count);
  const skip = Object.fromEntries(["c", "d", "e", "f"].map((k) => [k, { skip: true }]));
  assert.equal((await s.agents.teams.plan(s.project, id, skip)).missing, 0);
  await assert.rejects(s.agents.teams.plan("/ailleurs", id));
  for (const dir of [undefined, "__proto__", "constructor"]) assert.deepEqual(s.agents.teams.list(dir), []);
  fs.writeFileSync(s.file, " ".repeat(600 * 1024));
  assert.throws(() => s.agents.teams.list(s.project), /errors\.team\.file/);
});
