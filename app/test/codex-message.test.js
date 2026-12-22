"use strict";
// Remise d'un message squad dans la fenêtre de Codex : faux terminal, horloge simulée, aucun Codex lancé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tempDir } = require("./helpers");
const { composerText, inComposer } = require("../main/composer");

const RULE = "─".repeat(60);
const composer = (text) => `${RULE}\n› ${text}\n${RULE}\n  modele · dossier`;
const DIALOG = "Would you like to run the following command?\n› 1. Yes, proceed (y)\n  2. No (esc)\n  Press enter to confirm or esc to cancel";
const EMPTY = composer("Ask Codex to do anything");

// node-pty et le bus sont remplacés avant de charger agents.js
let proc = null, hooks = null, peers = {};
const ptyFile = require.resolve("node-pty");
require.cache[ptyFile] = { id: ptyFile, filename: ptyFile, loaded: true, exports: { spawn: () => proc } };
const busModule = require("../main/bus");
const realBus = busModule.createBus;
busModule.createBus = (options) => {
  hooks = options;
  const bus = realBus(options), register = bus.register;
  bus.register = (info) => { const reg = register(info); peers[info.name] = reg.peer; return reg; };
  const notify = bus.notify;
  bus.notify = (team, to, text) => { if (options.watch) options.watch(to, text); notify(team, to, text); };
  return Object.assign(bus, { url: () => "http://127.0.0.1:1/mcp" });
};
const { createAgents } = require("../main/agents");

// Horloge simulée. Celle de node:test perd des minuteries créées pendant l'exécution d'une autre.
function fakeClock() {
  const real = { setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now };
  let now = 1e12, seq = 0;
  const timers = new Map();
  const add = (fn, ms, every) => { timers.set(++seq, { fn, at: now + Math.max(0, ms || 0), every }); return seq; };
  globalThis.setTimeout = (fn, ms, ...args) => add(() => fn(...args), ms, 0);
  globalThis.setInterval = (fn, ms, ...args) => add(() => fn(...args), ms, ms);
  globalThis.clearTimeout = globalThis.clearInterval = (id) => timers.delete(id);
  Date.now = () => now;
  return {
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        const [id, timer] = next;
        now = Math.max(now, timer.at);
        if (timer.every) timer.at += timer.every; else timers.delete(id);
        timer.fn();
      }
      now = end;
    },
    restore() { const { now: dateNow, ...rest } = real; Object.assign(globalThis, rest); Date.now = dateNow; },
  };
}

function setup(t, engine = "codex") {
  const dir = tempDir(t), bin = path.join(dir, "bin"), oldPath = process.env.PATH, oldHome = process.env.CODEX_HOME;
  fs.mkdirSync(bin);
  for (const f of ["codex", "claude", "codex.exe", "claude.exe"]) fs.writeFileSync(path.join(bin, f), "");
  process.env.PATH = bin;
  process.env.CODEX_HOME = path.join(dir, "codex");
  const clock = fakeClock();
  peers = {};
  const p = { writes: [], onKey: () => {}, onData: (cb) => { p.data = cb; }, onExit: (cb) => { p.exit = cb; }, kill() {}, resize() {},
    write(d) { p.writes.push(d); setTimeout(() => p.onKey(d), 20); }, show(text) { p.data("\x1b[2J\x1b[H" + text.replace(/\n/g, "\r\n")); } };
  proc = p;
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: path.join(dir, "data"), emit() {} });
  const view = agents.open({ role: "dev", engine, projectDir: dir, cols: 100, rows: 30 });
  hooks.onConnected(peers.dev);
  const warnings = [];
  hooks.watch = (to, text) => { if (to === "chef") warnings.push(text); };
  t.after(() => { clock.restore(); process.env.PATH = oldPath; if (oldHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldHome; });
  p.show(EMPTY);
  const run = async (ms) => { for (let i = 0; i < ms; i += 100) { clock.tick(100); await new Promise(setImmediate); } };
  return { p, agents, view, warnings, run, push: (text, from = "chef") => peers.dev.queue.push({ from, to: "dev", text, time: Date.now() }),
    enters: () => p.writes.filter((w) => w === "\r").length, pastes: () => p.writes.filter((w) => w.startsWith("\x1b[200~")) };
}
// Codex qui marche : le collage s'affiche, Entrée vide la saisie
const normal = (p) => { p.onKey = (d) => { if (d.startsWith("\x1b[200~")) p.show(composer(d.slice(6, -6))); else if (d === "\r") p.show(EMPTY); }; };

test("saisie Codex : lue sous le trait, jamais dans l'historique", () => {
  assert.equal(composerText(composer("bonjour\n  suite")), "bonjour\n  suite");
  assert.equal(composerText("› [Message de @chef] vieux message\n• Working"), null);
  assert.equal(composerText(DIALOG), null);
});

test("saisie Codex : reconnaît notre message entier, replié, coupé ou réécrit par un menu", () => {
  const m = "[Message de @chef] demande a @dev";
  assert.ok(inComposer(composer(m), m));
  assert.ok(inComposer(composer("[Pasted Content 5059 chars]"), m));
  assert.ok(inComposer(composer("[Message de @chef] demande a dev.md"), m));
  assert.ok(inComposer(composer("[Message de @chef] ok dev.md"), "[Message de @chef] ok @dev"));
  assert.ok(inComposer(composer("ligne\n  ligne\n  ligne"), "[Message de @chef] " + "ligne\n".repeat(40)));
  assert.ok(!inComposer(EMPTY, m));
  assert.ok(!inComposer(composer("un texte du joueur"), m));
  assert.ok(!inComposer(`› ${m}\n• Working\n${EMPTY}`, m));
});

test("Codex : court, long, multi-lignes et fin en @mot : une Entrée, espace final", async (t) => {
  const s = setup(t);
  normal(s.p);
  await s.run(3000);
  const texts = ["OK", "mot ".repeat(1500).trim(), "a\nb\nc", "vois avec @dev"];
  for (const text of texts) { s.push(text); await s.run(5000); }
  assert.deepEqual(s.pastes(), texts.map((x) => `\x1b[200~[Message de @chef] ${x} \x1b[201~`));
  assert.equal(s.enters(), texts.length);
});

test("Codex : deux messages d'affilée partent séparément, dans l'ordre", async (t) => {
  const s = setup(t);
  normal(s.p);
  await s.run(3000);
  s.push("un"); s.push("deux");
  await s.run(8000);
  assert.deepEqual(s.p.writes.map((w) => (w === "\r" ? "E" : /un|deux/.exec(w)[0])), ["un", "E", "deux", "E"]);
});

test("Codex : Entrée avalée une fois, relancée après une espace, sans second collage", async (t) => {
  const s = setup(t);
  let n = 0, text = "";
  s.p.onKey = (d) => {
    if (d.startsWith("\x1b[200~")) text = d.slice(6, -6);
    s.p.show(d === "\r" && ++n === 2 ? EMPTY : composer(text));
  };
  await s.run(3000);
  s.push("vois avec @dev");
  await s.run(15000);
  assert.deepEqual(s.p.writes.slice(1), ["\r", " ", "\r"]);
});

test("Codex : Entrée sans effet, trois essais puis plus rien tant que la saisie est pleine", async (t) => {
  const s = setup(t);
  let text = "";
  s.p.onKey = (d) => { if (d.startsWith("\x1b[200~")) text = d.slice(6, -6); s.p.show(composer(text)); };
  await s.run(3000);
  s.push("bloque"); s.push("suivant");
  await s.run(60000);
  assert.equal(s.enters(), 3);
  assert.equal(s.warnings.filter((w) => /pas envoyé/.test(w)).length, 1);
  assert.equal(s.pastes().length, 1);
  // le joueur envoie lui-même : le suivant part
  normal(s.p);
  s.p.show(EMPTY);
  await s.run(8000);
  assert.equal(s.pastes().length, 2);
  assert.equal(s.enters(), 4);
});

test("Codex : dialogue ouvert avant ou juste après le collage, aucune Entrée avant la réponse", async (t) => {
  const s = setup(t);
  await s.run(3000);
  s.p.show(DIALOG);
  s.push("un");
  await s.run(20000);
  assert.deepEqual(s.p.writes, []);
  s.p.onKey = (d) => { if (d.startsWith("\x1b[200~")) s.p.show(DIALOG); };
  s.p.show(EMPTY);
  await s.run(20000);
  assert.equal(s.pastes().length, 1);
  assert.equal(s.enters(), 0);
  assert.equal(s.agents.list()[0].waiting, true); // l'alerte « attend le joueur » reste visible
  s.p.show(composer("[Message de @chef] un"));
  s.p.onKey = (d) => { if (d === "\r") s.p.show(EMPTY); };
  await s.run(5000);
  assert.equal(s.enters(), 1);
  assert.equal(s.pastes().length, 1);
});

test("Codex : le joueur tape après le collage, son texte n'est jamais envoyé à sa place", async (t) => {
  const s = setup(t);
  await s.run(3000);
  s.p.onKey = (d) => { if (d.startsWith("\x1b[200~")) s.p.show(composer("[Message de @chef] un")); };
  s.push("un");
  while (!s.pastes().length) await s.run(100);
  s.agents.write(s.view.id, "x");
  await s.run(40000);
  assert.equal(s.enters(), 0);
  assert.equal(s.warnings.length, 1);
});

test("Codex : pause avant l'envoi, le message revient dans la file", async (t) => {
  const s = setup(t);
  await s.run(3000);
  s.p.onKey = () => s.p.show(DIALOG);
  s.push("un");
  await s.run(3000);
  assert.equal(peers.dev.queue.length, 0);
  s.agents.pause(s.view.id);
  assert.deepEqual(peers.dev.queue.map((m) => m.text), ["un"]);
});

test("Claude : séquence inchangée (collage sans espace, une seule Entrée)", async (t) => {
  const s = setup(t, "claude");
  await s.run(3000);
  s.p.onKey = (d) => { if (d.startsWith("\x1b[200~")) s.p.show(composer("[Message de @chef] vois @dev")); };
  s.push("vois @dev");
  await s.run(10000);
  assert.deepEqual(s.p.writes, ["\x1b[200~[Message de @chef] vois @dev\x1b[201~", "\r"]);
});
