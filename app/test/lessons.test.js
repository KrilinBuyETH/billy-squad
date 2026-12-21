"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createLessons, hasSecret } = require("../main/lessons");
const { scan } = require("../main/brain");
const { createBus } = require("../main/bus");
const { tempDir } = require("./helpers");

const me = { name: "dev", team: "t1" };
const L = { title: "Piège du test", problem: "Le truc casse.", solution: "Faire autrement." };
function setup(t) {
  const brain = tempDir(t), clock = { t: 1e6 };
  return { brain, clock, next: () => { clock.t += 61000; }, l: createLessons(brain, { now: () => clock.t }) };
}
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test("écrit sous Lecons/<catégorie>, reliée à 00-Accueil", (t) => {
  const { brain, l } = setup(t);
  fs.writeFileSync(path.join(brain, "00-Accueil.md"), "# Accueil\n");
  assert.match(l.write(me, { ...L, category: "Web", tags: ["a", "#b"] }), /Lecons\/Web\/piege-du-test\.md/);
  const text = fs.readFileSync(path.join(brain, "Lecons", "Web", "piege-du-test.md"), "utf8");
  assert.ok(text.startsWith("# Piège du test\nTags : #lecon #a #b"));
  assert.ok(text.includes(L.problem) && text.includes(L.solution));
  assert.deepEqual(scan(brain).links, [{ source: "Lecons/Web/piege-du-test", target: "00-Accueil" }]);
});

test("jamais d'écrasement : l'ancienne leçon reste identique à l'octet", (t) => {
  const { brain, l, next } = setup(t);
  const file = path.join(brain, "Lecons", "General", "piege-du-test.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "écrit à la main\r\n");
  const before = fs.readFileSync(file);
  assert.throws(() => l.write(me, L), /existe déjà/);
  // même nom de fichier avec un titre différent (accents, casse, ponctuation)
  next();
  assert.throws(() => l.write(me, { ...L, title: "PIEGE du... test !" }), /existe déjà/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(walk(brain).length, 1);
});

test("ajouter des leçons n'enlève aucun fichier", (t) => {
  const { brain, l, next } = setup(t);
  for (let i = 1; i <= 5; i++) { l.write(me, { ...L, title: "Leçon " + i }); next(); assert.equal(walk(brain).length, i); }
});

test("une leçon par minute et par agent ; un refus ne consomme pas le tour", (t) => {
  const { l, next } = setup(t);
  assert.throws(() => l.write(me, { ...L, title: "" }), /obligatoires/);
  l.write(me, L);
  assert.throws(() => l.write(me, { ...L, title: "Autre" }), /par minute/);
  l.write({ ...me, name: "dev2" }, { ...L, title: "Autre" });
  next();
  l.write(me, { ...L, title: "Encore" });
});

test("aucune écriture hors de Lecons", (t) => {
  const { brain, l, next } = setup(t);
  for (const category of ["../..", "..\\x", "a/../../b", "C:\\Windows", "/etc", "."]) {
    try { l.write(me, { ...L, title: "../../evil " + category, category }); } catch (e) {}
    next();
  }
  const files = walk(brain);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(f.startsWith(path.join(brain, "Lecons") + path.sep), f);
});

test("secrets refusés, texte normal accepté, rien d'écrit en cas de refus", (t) => {
  // assemblés ici pour ne pas déclencher les détecteurs de secrets de GitHub
  const fake = ["sk" + "-abcdefghijklmnopqrstuvwx", "ghp" + "_abcdefghijklmnopqrstuvwx", "password: " + "hunter2xx", "f".repeat(32)];
  for (const s of fake) assert.ok(hasSecret(s), s);
  for (const s of ["Utiliser pcall autour du DataStore", "chemin app/renderer/styles.css", "token expiré après 1 h"]) assert.ok(!hasSecret(s), s);
  const { brain, l } = setup(t);
  assert.throws(() => l.write(me, { ...L, solution: fake[0] }), /secret/);
  assert.equal(walk(brain).length, 0);
});

test("tailles limitées : refus, jamais de texte coupé en silence", (t) => {
  const { l } = setup(t);
  for (const [key, n] of [["title", 101], ["problem", 1501], ["solution", 2001]]) assert.throws(() => l.write(me, { ...L, [key]: "x ".repeat(n) + "x" }), /trop long/);
});

test("recherche sans accents ni casse, hors-sujet exclu", (t) => {
  const { l, next } = setup(t);
  assert.equal(l.search({ query: "pcall" }), "Aucune leçon.");
  l.write(me, { title: "DataStore et pcall", problem: "erreur réseau", solution: "pcall", category: "Roblox" });
  next();
  l.write(me, { ...L, title: "Autre sujet" });
  const found = l.search({ query: "RESEAU" });
  assert.ok(found.includes("DataStore et pcall") && !found.includes("Autre sujet"));
  assert.equal(l.search({ query: "zzzz" }), "Aucune leçon trouvée.");
});

test("bus : outils listés, appelés, erreurs en isError", async (t) => {
  const { l } = setup(t);
  const bus = createBus({ lessons: l });
  const url = await bus.start();
  const reg = bus.register({ name: "dev", role: "dev", engine: "claude", team: "t1", projectDir: "x" });
  const call = async (name, args) => (await (await fetch(url, { method: "POST", headers: { authorization: "Bearer " + reg.token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result;
  const list = (await (await fetch(url, { method: "POST", headers: { authorization: "Bearer " + reg.token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) })).json()).result.tools.map((x) => x.name);
  assert.ok(list.includes("write_lesson") && list.includes("search_lessons"));
  assert.ok(!(await call("write_lesson", L)).isError);
  assert.ok((await call("write_lesson", { ...L, title: "B" })).isError);
  assert.match((await call("search_lessons", { query: "piege" })).content[0].text, /Piège du test/);
  bus.stop();
});
