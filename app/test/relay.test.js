"use strict";
// Relais de quota et alerte « a fini » : comptes, quotas et terminal fictifs, aucun assistant lancé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tempDir, readJson } = require("./helpers");

let procs = [], killed = [], hooks = null, peers = {}, refuse = false;
const ptyFile = require.resolve("node-pty");
require.cache[ptyFile] = { id: ptyFile, filename: ptyFile, loaded: true, exports: { spawn: (file, args, o) => {
  if (refuse) throw new Error("lancement impossible");
  const p = { pid: 0, args, env: o.env, onData: (cb) => { p.data = cb; }, onExit: (cb) => { p.exit = cb; }, write: (d) => p.writes.push(d), writes: [], kill() {}, resize() {} };
  procs.push(p);
  return p;
} } };
require("../main/platform").killTree = (p) => killed.push(p);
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
const { createRelay, lowQuota, knownLeft, rank } = require("../main/relay");
const { createFinished } = require("../main/finished");

const MIN = 60000, NOW = 1e12;
const m = (percent, age = MIN, reset = 60 * MIN) => ({ percent, measuredAt: NOW - age, resetsAt: NOW + reset });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 14000) { for (const end = Date.now() + ms; Date.now() < end;) { if (check()) return; await sleep(50); } assert.fail("attente trop longue : " + check); }

test("quota bas : 10 % ou moins, mesure récente, fenêtre pas encore remise à zéro", () => {
  assert.equal(lowQuota({ primary: m(89), secondary: m(50) }, NOW), null);
  assert.deepEqual(lowQuota({ primary: m(90), secondary: m(97) }, NOW), { left: 3, window: "secondary", resetsAt: NOW + 60 * MIN, measuredAt: NOW - MIN, empty: false });
  assert.equal(lowQuota({ primary: m(100) }, NOW).empty, true);
  assert.equal(lowQuota({ primary: m(95, 20 * MIN) }, NOW), null);
  assert.equal(lowQuota({ primary: { percent: 95, resetsAt: NOW + MIN } }, NOW), null, "date inconnue");
  assert.equal(lowQuota({ primary: m(95, 20 * MIN) }, NOW, { window: "primary" }).left, 5, "offre gardée");
  assert.equal(lowQuota({ primary: m(95, 20 * MIN, -MIN) }, NOW, { window: "primary" }), null, "remise à zéro");
  assert.equal(lowQuota(undefined, NOW), null);
});

test("choix du compte : le plus libre, connecté, même assistant ; inconnu jamais deviné", () => {
  const all = [["a", true], ["b", true], ["c", true], ["d", false], ["e", true]].map(([id, connected]) => ({ id, label: id, engine: "claude", connected })).concat({ id: "x", label: "x", engine: "codex", connected: true });
  const q = new Map([["a", { primary: m(95) }], ["b", { primary: m(40), secondary: m(70) }], ["c", { primary: m(50) }], ["d", { primary: m(0) }], ["x", { primary: m(0) }]]);
  const r = rank(all, q, "claude", "a", NOW);
  assert.deepEqual([r.best, r.reason, r.candidates.map((c) => [c.id, c.left])], ["c", null, [["c", 50], ["b", 30], ["e", null], ["d", 100]]]);
  assert.deepEqual([rank(all.slice(0, 1), q, "claude", "a", NOW).reason, rank([all[0], all[4]], q, "claude", "a", NOW).reason], ["noOther", "unknown"]);
  assert.equal(rank([all[0], all[1]], new Map([["b", { primary: m(100) }]]), "claude", "a", NOW).reason, "noOther");
  assert.deepEqual(knownLeft({ primary: m(40, MIN, 5 * MIN), secondary: m(94, MIN, 90 * MIN) }, NOW), { left: 6, measuredAt: NOW - MIN, resetsAt: NOW + 90 * MIN });
  assert.deepEqual(r.candidates.map((c) => c.resetsAt), [NOW + 60 * MIN, NOW + 60 * MIN, null, NOW + 60 * MIN]);
  assert.equal(knownLeft({ primary: m(10, 30 * 60 * MIN) }, NOW).left, null);
});

function machine({ low = m(95) } = {}) {
  const a = { id: "1", name: "dev", title: "dev", engine: "claude", status: "ready", account: { id: "a", label: "A" } };
  const s = { a, now: NOW, busy: null, note: false, log: [], emitted: [], quota: low };
  s.relay = createRelay({
    clock: () => s.now, emit: (_c, list) => s.emitted.push(list),
    accounts: { codexQuotas: async () => [], claudeQuotas: async () => [{ id: "a", primary: s.quota }, { id: "b", primary: s.other || m(10) }], list: async () => ["a", "b", "off"].map((id) => ({ id, label: id.toUpperCase(), engine: "claude", connected: id !== "off" })),
      valid: (_e, id) => { if (!["a", "b", "off"].includes(id)) throw new Error("inconnu"); return { id, label: id.toUpperCase() }; } },
    host: { agents: () => [a], busy: () => s.busy, ask: () => s.log.push("ask"), unask: () => s.log.push("unask"), noteReady: () => s.note, back: () => { s.log.push("back"); return true; }, settled: () => s.log.push("settled"),
      move: (_a, to, mode) => { if (s.moveError) throw new Error(s.moveError); s.log.push(mode + ":" + to); a.status = "starting"; } },
  });
  s.state = () => (s.relay.list()[0] || {}).state;
  return s;
}

test("déroulé : attendre la fin, écrire, basculer, terminé ; jamais sans demande", async () => {
  const s = machine();
  await s.relay.poll();
  s.relay.tick();
  const [e] = s.relay.list();
  assert.deepEqual([e.state, e.left, e.best, e.from.id, e.to, s.log.length], ["offer", 5, "b", "a", null, 0]);
  s.busy = "busy";
  await s.relay.start("1", "b");
  assert.deepEqual([s.state(), s.relay.list()[0].why, s.relay.holding("1")], ["waiting", "busy", true]);
  await assert.rejects(s.relay.start("1", "b"));
  s.busy = null; s.relay.tick();
  assert.deepEqual([s.state(), s.log, s.relay.list()[0].deadline], ["writing", ["ask"], NOW + 5 * MIN]);
  s.note = true; s.busy = "busy"; s.relay.tick();
  assert.equal(s.state(), "writing", "réponse pas terminée");
  s.busy = null; s.relay.tick();
  assert.deepEqual([s.state(), s.log.at(-1)], ["switching", "fresh:b"]);
  s.a.status = "ready"; s.a.account = { id: "b", label: "B" }; s.relay.tick();
  assert.deepEqual([s.state(), s.relay.active("1")], ["done", false]);
  s.now += 21000; s.relay.tick();
  assert.equal(s.relay.list().length, 0);
});

test("refus : même compte, inconnu, déconnecté, vide, agent pas prêt", async () => {
  const s = machine({ low: m(100) });
  await assert.rejects(s.relay.start("1", "b"), "pas d'offre");
  await s.relay.poll();
  for (const id of ["a", "zzz", "off", "b", undefined]) await assert.rejects(s.relay.start("1", id), String(id));
  s.a.status = "paused";
  await assert.rejects(s.relay.full("1", "b"));
  assert.deepEqual(s.log, []);
  s.a.status = "ready"; s.other = m(100); await s.relay.poll();
  await assert.rejects(s.relay.full("1", "b"), "compte visé vide");
  s.other = null; await s.relay.poll(); s.busy = "dialog";
  await s.relay.full("1", "b");
  assert.deepEqual(s.log, ["full:b"], "question sur la limite : pas bloquante si le compte est vide");
});

test("trop long, annulation, échec, démarrage bloqué", async () => {
  const s = machine();
  await s.relay.poll();
  await s.relay.start("1", "b");
  s.now += 5 * MIN; s.relay.tick();
  assert.deepEqual([s.state(), s.relay.holding("1")], ["late", false]);
  s.busy = "dialog";
  await s.relay.full("1", "b");
  assert.deepEqual([s.state(), s.relay.list()[0].why], ["waiting", "dialog"]);
  s.relay.cancel("1");
  assert.equal(s.state(), "offer");
  s.busy = null; s.moveError = "copie impossible";
  await s.relay.full("1", "b");
  assert.deepEqual([s.state(), s.relay.list()[0].error], ["failed", "copie impossible"]);
  s.moveError = null;
  await s.relay.full("1", "b");
  s.now += 91000; s.relay.tick();
  assert.deepEqual([s.state(), s.log.at(-1)], ["failed", "back"]);
  s.a.status = "ready";
  s.relay.dismiss("1");
  assert.equal(s.relay.list().length, 0);
  await s.relay.poll();
  assert.equal(s.relay.list().length, 0, "refusée : ne revient pas");
  s.quota = m(100); await s.relay.poll();
  assert.equal(s.state(), "offer", "quota maintenant vide : nouvelle information");
});

test("alerte « a fini » : une seule, après un vrai travail et un repos stable", () => {
  const f = createFinished(), rest = (outputAt, waitingFor = false, idle = true) => ({ idle, outputAt, waitingFor });
  assert.equal(f.update("a", rest(0), 1e6), false, "rien demandé par le joueur");
  f.asked("a", 0);
  assert.equal(f.update("a", rest(30000, false, false), 60000), false, "occupé");
  assert.equal(f.update("a", rest(30000), 33000), false, "pas encore calme");
  assert.equal(f.update("a", rest(30000, true), 60000), false, "coéquipier au travail");
  assert.equal(f.update("a", rest(30000), 60000), true);
  assert.equal(f.update("a", rest(30000), 90000), false);
  f.asked("a", 0);
  assert.equal(f.update("a", rest(5000), 60000), false, "réponse courte");
});

test("passation : simple fichier récent du projet seulement ; original retiré s'il n'a pas changé", { skip: process.platform === "win32" }, (t) => {
  const { readNote, dropOriginal, MAX_BYTES } = require("../main/handoff");
  const root = tempDir(t), out = tempDir(t), file = path.join(root, "vault", "Journal", "passation-dev.md"), text = "x".repeat(50);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const put = (value) => { fs.rmSync(file, { force: true }); fs.writeFileSync(file, value); };
  put(text);
  assert.equal(readNote(file, root, 0), text);
  assert.equal(readNote(file, root, Date.now() + 5000), null, "ancien");
  dropOriginal(file, root, "autre");
  assert.equal(fs.existsSync(file), true);
  put("court"); assert.equal(readNote(file, root, 0), null);
  put("x".repeat(MAX_BYTES)); assert.equal(readNote(file, root, 0).length, MAX_BYTES);
  put("x".repeat(MAX_BYTES + 1)); assert.equal(readNote(file, root, 0), null, "trop gros");
  const other = path.join(out, "f.md"); fs.writeFileSync(other, text);
  fs.rmSync(file); fs.symlinkSync(other, file); assert.equal(readNote(file, root, 0), null, "lien");
  fs.rmSync(file); fs.linkSync(other, file); assert.equal(readNote(file, root, 0), null, "lien physique");
  fs.rmSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(out, "passation-dev.md"), text); fs.symlinkSync(out, path.dirname(file));
  assert.equal(readNote(file, root, 0), null, "dossier lié");
});

// ---------- avec le vrai agents.js ----------
function team(t, names) {
  const dir = tempDir(t), bin = path.join(dir, "bin"), project = path.join(dir, "projet"), data = path.join(dir, "data");
  const old = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  fs.mkdirSync(bin); fs.mkdirSync(project);
  for (const f of ["claude", "claude.exe"]) fs.writeFileSync(path.join(bin, f), "");
  process.env.PATH = bin;
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  procs = []; killed = []; peers = {}; refuse = false;
  const accounts = createAccounts({ dataDir: data, check: async () => true, principalSettings: () => ({}) });
  const b = accounts.add("claude", "Deux").id;
  let used = 95;
  const recent = () => ({ percent: used, measuredAt: Date.now(), resetsAt: Date.now() + 60 * MIN });
  accounts.codexQuotas = async () => [];
  accounts.claudeQuotas = async () => [{ id: "principal-claude", primary: recent() }, { id: b, primary: { ...recent(), percent: 10 } }];
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: data, settings: createSettings(data, path.join(dir, "none.json")), accounts, emit() {} });
  t.after(() => { agents.stop(); for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const talk = (id, text, home = path.join(dir, "claude")) => { const d = path.join(home, "projects", "p"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, id + ".jsonl"), text); };
  const opened = names.map((role) => {
    const view = agents.open({ role, engine: "claude", projectDir: project, choice: { model: "opus", effort: "high" } });
    const proc = procs.at(-1), session = proc.args[proc.args.indexOf("--session-id") + 1];
    talk(session, "{}\n");
    hooks.onConnected(peers[view.name]);
    return { id: view.id, name: view.name, proc, session };
  });
  return { dir, project, agents, accounts, b, opened, setUsed: (v) => { used = v; }, now: (id) => agents.list().find((a) => a.id === id), entry: (id) => agents.relay.list().find((e) => e.agentId === id),
    member: (name) => readJson(path.join(data, "projects.json"))[0].members.find((x) => x.name === name) };
}
const arg = (p, name) => (p.args.includes(name) ? p.args[p.args.indexOf(name) + 1] : null);

test("passation puis conversation neuve : chef et deux agents du même rôle, messages et réglages gardés", async (t) => {
  const s = team(t, ["chef", "dev", "dev"]);
  const files = s.opened.map((o) => path.join(s.project, "vault", "Journal", `passation-${o.name}.md`));
  assert.equal(new Set(files).size, 3);
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  for (const f of files) { fs.writeFileSync(f, "ancienne passation, ".repeat(5)); fs.utimesSync(f, new Date(1e12), new Date(1e12)); }
  await s.agents.relay.poll();
  for (const o of s.opened) await s.agents.relay.start(o.id, s.b);
  s.opened.forEach((o) => peers[o.name].queue.push({ from: "ami", to: o.name, text: "message en attente", time: Date.now() }));
  await until(() => s.opened.every((o) => o.proc.writes.includes("\r")));
  s.opened.forEach((o, i) => {
    assert.ok(o.proc.writes[0].includes(files[i]), o.name);
    assert.equal(o.proc.writes.some((w) => w.includes("message en attente")), false);
  });
  await sleep(1500);
  assert.equal(procs.length, 3, "passation pas fraîche : pas de bascule");
  files.forEach((f, i) => fs.writeFileSync(f, `Passation de l'agent ${i} : ` + "à faire. ".repeat(10)));
  await until(() => procs.length === 6);
  const copies = [];
  for (const o of s.opened) {
    const p = procs.slice(3).find((x) => arg(x, "--session-id") === s.member(o.name).sessionId); // par sa conversation : « dev » se trouve aussi dans « dev-2 », et l'ordre des bascules varie
    assert.deepEqual([arg(p, "--resume"), arg(p, "--model"), arg(p, "--effort")], [null, "opus", "high"]);
    assert.notEqual(arg(p, "--session-id"), o.session);
    assert.equal(p.env.CLAUDE_CONFIG_DIR, s.accounts.get(s.b).dir);
    assert.deepEqual([s.now(o.id).account.id, s.entry(o.id).state, s.member(o.name).before], [s.b, "switching", { account: "principal-claude", id: o.session }]);
    assert.equal(peers[o.name].queue.length, 2);
    const copy = /Lis ta passation : (.+?passation\.md) /.exec(peers[o.name].queue[0].text)[1];
    copies.push(copy);
    assert.ok(copy.startsWith(path.join(s.dir, "data", "passations", o.name + "-")) && fs.readFileSync(copy, "utf8").startsWith("Passation de l'agent"));
    if (process.platform !== "win32") assert.equal(fs.statSync(copy).mode & 0o777, 0o600);
    assert.deepEqual(p.args.filter((x) => x.startsWith("Read(") && x.includes("passations")).map((x) => x.includes(path.basename(path.dirname(copy)))), [true], "droit de lire sa seule copie");
    hooks.onConnected(peers[o.name]);
    assert.ok(fs.existsSync(path.join(s.dir, "claude", "projects", "p", o.session + ".jsonl")), "ancienne conversation gardée");
  }
  assert.equal(killed.length, 3); assert.ok(s.opened.every((o) => killed.includes(o.proc)));
  await until(() => procs.slice(3).every((p) => p.writes.some((w) => w.includes("message en attente"))));
  assert.ok(procs.slice(3).every((p) => p.writes[0].includes("Lis ta passation")), "passation lue avant le reste");
  assert.equal(new Set(copies).size, 3);
  assert.deepEqual(files.map((f) => fs.existsSync(f)), [false, false, false], "originaux retirés du projet");
  s.opened.forEach((o) => assert.equal(s.entry(o.id).state, "done"));
});

test("nouveau compte en panne, ou retour demandé : ancien compte, ancienne conversation, message gardé", async (t) => {
  const s = team(t, ["dev"]), [o] = s.opened;
  s.setUsed(100);
  await s.agents.relay.poll();
  await assert.rejects(s.agents.relay.start(o.id, s.b));
  const copy = path.join(s.accounts.get(s.b).dir, "projects", "p", o.session + ".jsonl");
  const go = async (n) => { await s.agents.relay.full(o.id, s.b); await until(() => procs.length === n); };
  const isBack = () => {
    assert.deepEqual([arg(procs.at(-1), "--resume"), procs.at(-1).env.CLAUDE_CONFIG_DIR, s.now(o.id).account.id], [o.session, path.join(s.dir, "claude"), "principal-claude"]);
    assert.deepEqual([s.member("dev").sessionId, s.member("dev").account, s.member("dev").before, s.member("dev").model], [o.session, undefined, undefined, "opus"]);
    assert.deepEqual(peers.dev.queue.map((x) => x.text), ["gardé"]);
  };
  await s.agents.relay.full(o.id, s.b);
  peers.dev.queue.push({ from: "ami", to: "dev", text: "gardé", time: Date.now() });
  await until(() => procs.length === 2);
  assert.equal(arg(procs[1], "--resume"), o.session);
  assert.equal(fs.existsSync(copy), true);
  assert.throws(() => s.agents.setAccount(o.id, s.b));
  procs[1].exit({ exitCode: 1 });
  assert.equal(procs.length, 3);
  isBack();
  assert.equal(s.entry(o.id).state, "failed");
  // une version plus récente de la conversation remplace la copie laissée là-bas
  hooks.onConnected(peers.dev);
  peers.dev.queue.length = 0;
  await sleep(20);
  fs.writeFileSync(path.join(s.dir, "claude", "projects", "p", o.session + ".jsonl"), "{}\n{}\n");
  s.agents.relay.dismiss(o.id);
  s.setUsed(95); await s.agents.relay.poll();
  await s.agents.relay.full(o.id, s.b);
  peers.dev.queue.push({ from: "ami", to: "dev", text: "gardé", time: Date.now() });
  await until(() => procs.length === 4);
  assert.equal(fs.readFileSync(copy, "utf8"), "{}\n{}\n");
  s.agents.relay.cancel(o.id);
  assert.deepEqual([procs.length, killed.at(-1) === procs[3]], [5, true]);
  isBack();
  // lancement impossible : l'ancien n'est pas touché
  hooks.onConnected(peers.dev); peers.dev.queue.length = 0;
  const alive = killed.length;
  refuse = true;
  await s.agents.relay.full(o.id, s.b);
  await until(() => s.entry(o.id).state === "failed");
  assert.deepEqual([killed.length, s.now(o.id).status, s.now(o.id).account.id, s.member("dev").sessionId], [alive, "ready", "principal-claude", o.session]);
  // retour impossible aussi : le nouveau compte est arrêté, l'ancien reste enregistré
  refuse = false;
  await s.agents.relay.full(o.id, s.b);
  await until(() => s.entry(o.id).state === "switching");
  const lost = procs.at(-1);
  refuse = true;
  s.agents.relay.cancel(o.id);
  assert.equal(killed.at(-1), lost);
  lost.exit({ exitCode: 1 });
  assert.deepEqual([s.now(o.id).status, s.member("dev").sessionId, s.member("dev").account], ["exited", o.session, undefined]);
  await sleep(1100);
  assert.deepEqual([s.entry(o.id).state, s.now(o.id).account.id], ["failed", "principal-claude"]);
  assert.equal(s.entry(o.id).error, "errors.relay.stopped");
  refuse = false;
  s.agents.restart(o.id);
  assert.deepEqual([arg(procs.at(-1), "--resume"), procs.at(-1).env.CLAUDE_CONFIG_DIR], [o.session, path.join(s.dir, "claude")], "conversation retrouvée");
});

test("passation inutile : original retiré du projet, copie privée ; ancienne passation du joueur gardée", async (t) => {
  const s = team(t, ["dev", "ui-ux", "chef", "marketing"]), root = path.join(s.dir, "data", "passations");
  const fileOf = (o) => path.join(s.project, "vault", "Journal", `passation-${o.name}.md`);
  const text = (o) => `Passation de ${o.name} : ` + "à faire. ".repeat(10);
  const [cancelled, paused, closed, old] = s.opened;
  fs.mkdirSync(path.dirname(fileOf(old)), { recursive: true });
  fs.writeFileSync(fileOf(old), text(old)); fs.utimesSync(fileOf(old), new Date(1e12), new Date(1e12));
  await s.agents.relay.poll();
  for (const o of s.opened) await s.agents.relay.start(o.id, s.b);
  await until(() => s.opened.every((o) => o.proc.writes.includes("\r")));
  // annulé d'abord, écrit ensuite par l'agent
  s.agents.relay.cancel(cancelled.id); s.agents.relay.cancel(old.id);
  for (const o of [cancelled, paused, closed]) fs.writeFileSync(fileOf(o), text(o));
  s.agents.pause(paused.id); s.agents.kill(closed.id);
  await until(() => [cancelled, paused, closed].every((o) => !fs.existsSync(fileOf(o))));
  assert.equal(fs.existsSync(fileOf(old)), true, "pas écrite pour ce relais");
  for (const o of [cancelled, paused, closed]) {
    const dir = fs.readdirSync(root).filter((x) => x.startsWith(o.name + "-"));
    assert.equal(dir.length, 1);
    assert.equal(fs.readFileSync(path.join(root, dir[0], "passation.md"), "utf8"), text(o));
  }
  assert.equal(procs.length, 4, "aucune bascule");
});
