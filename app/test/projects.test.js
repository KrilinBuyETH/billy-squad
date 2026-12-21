"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { isKey, norm } = require("../main/keys");
const { createProjects } = require("../main/projects");
const { tempDir, readJson } = require("./helpers");

test("clés : reconnaît « sd: », refuse le reste", () => {
  assert.ok(isKey("sd:0a1b2c3d"));
  for (const bad of ["sd:", "sd:abc", "sd:ABCDEF12", "sd:../../x", "C:\\projet", "", null, undefined, 42]) assert.equal(isKey(bad), false, String(bad));
});

test("clés : même dossier = même clé (casse, chemin relatif, barre finale)", () => {
  const dir = path.resolve("Un", "Projet");
  assert.equal(norm(dir), norm(dir.toUpperCase()));
  assert.equal(norm(dir), norm(path.join("Un", "Autre", "..", "Projet")));
  assert.equal(norm(dir), norm(dir + path.sep));
  assert.equal(norm("sd:0a1b2c3d"), "sd:0a1b2c3d");
});

test("un dossier écrit de deux façons reste un seul projet", (t) => {
  const data = tempDir(t), p = createProjects(data);
  const dir = path.join(data, "Jeu");
  p.remember(dir, { name: "dev", sessionId: "s1" });
  p.remember(dir.toUpperCase(), { name: "chef", sessionId: "s2" });
  assert.equal(readJson(path.join(data, "projects.json")).length, 1);
  assert.deepEqual(p.get(dir).members.map((m) => m.name).sort(), ["chef", "dev"]);
});

test("remember remplace un membre sans toucher aux autres", (t) => {
  const data = tempDir(t), p = createProjects(data), dir = path.join(data, "Jeu");
  p.remember(dir, { name: "dev", sessionId: "s1" });
  p.remember(dir, { name: "chef", sessionId: "s2" });
  p.remember(dir, { name: "dev", sessionId: "s3" });
  assert.deepEqual(Object.fromEntries(p.get(dir).members.map((m) => [m.name, m.sessionId])), { dev: "s3", chef: "s2" });
});

test("archiver, masquer, restaurer : les conversations sont gardées", (t) => {
  const data = tempDir(t), p = createProjects(data), dir = path.join(data, "Jeu");
  p.remember(dir, { name: "dev", sessionId: "s1" });
  const members = p.get(dir).members;
  for (const action of ["archive", "hide"]) {
    p[action](dir);
    assert.equal(p.all().length, 0);
    assert.ok(p.hidden(dir));
    p.restore(dir);
    assert.equal(p.all().length, 1);
    assert.deepEqual(p.get(dir).members, members);
  }
});

test("projet sans dossier : deux noms identiques ne partagent pas leurs fichiers", (t) => {
  const data = tempDir(t), root = path.join(data, "racine"), p = createProjects(data);
  const a = p.createNoFolder("Idée", root), b = p.createNoFolder("Idée", root);
  assert.ok(isKey(a.dir) && isKey(b.dir));
  assert.notEqual(a.dir, b.dir);
  assert.notEqual(a.sub, b.sub);
  assert.ok(fs.existsSync(a.sub) && fs.existsSync(b.sub));
});

test("projet sans dossier : le nom ne permet pas de sortir de _SansDossier", (t) => {
  const data = tempDir(t), root = path.join(data, "racine"), p = createProjects(data);
  for (const name of ["../../evil", "..", "CON", "a/b\\c", "fin. "]) {
    assert.equal(path.dirname(p.createNoFolder(name, root).sub), path.join(root, "_SansDossier"), name);
  }
  assert.throws(() => p.createNoFolder("  ", root));
});

test("une clé « sd: » inconnue n'est jamais recréée", (t) => {
  const data = tempDir(t), p = createProjects(data);
  p.touch("sd:0a1b2c3d");
  assert.equal(p.get("sd:0a1b2c3d"), null);
});

test("renommer ne change que l'affichage", (t) => {
  const data = tempDir(t), p = createProjects(data), dir = path.join(data, "Jeu");
  p.remember(dir, { name: "dev", sessionId: "s1" });
  const before = fs.readFileSync(path.join(data, "projects.json"), "utf8");
  p.rename(dir, "Mon jeu");
  assert.equal(p.displayName(dir), "Mon jeu");
  assert.equal(fs.readFileSync(path.join(data, "projects.json"), "utf8"), before);
  p.rename(dir, "");
  assert.equal(p.displayName(dir), "Jeu");
});
