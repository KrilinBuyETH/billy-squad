"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { scan, linkTargets, createBrain } = require("../main/brain.js");
const { tempDir } = require("./helpers");

function vault(t) {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, "Lecons"));
  fs.mkdirSync(path.join(dir, "Projets"));
  fs.writeFileSync(path.join(dir, "00-Accueil.md"), "Voir [[Lecons/UEFN]] et [[Projet-Lune|la lune]] et [[absente]] et [[00-Accueil]].\n```\n[[code]]\n```");
  fs.writeFileSync(path.join(dir, "Lecons", "UEFN.md"), "retour [[00-accueil#titre]] et [[Projet-Lune]] [[Projet-Lune]]");
  fs.writeFileSync(path.join(dir, "Projets", "Projet-Lune.md"), "rien");
  fs.writeFileSync(path.join(dir, "Projets", "note.txt"), "[[x]]");
  return dir;
}

test("linkTargets : alias, titre, blocs de code ignorés", () => {
  assert.deepEqual(linkTargets("[[a|b]] [[c#d]] [[e.md]] `[[f]]` ```\n[[g]]\n```"), ["a", "c", "e"]);
});

test("scan : nœuds, liens résolus, doublons et auto-liens exclus, manquants comptés", (t) => {
  const dir = vault(t);
  const r = scan(dir);
  assert.equal(r.exists, true);
  assert.deepEqual(r.nodes.map((n) => n.id).sort(), ["00-Accueil", "Lecons/UEFN", "Projets/Projet-Lune"]);
  const pairs = r.links.map((l) => l.source + ">" + l.target).sort();
  assert.deepEqual(pairs, ["00-Accueil>Lecons/UEFN", "00-Accueil>Projets/Projet-Lune", "Lecons/UEFN>00-Accueil", "Lecons/UEFN>Projets/Projet-Lune"]);
  assert.equal(r.missing, 1);
  assert.equal(r.nodes.find((n) => n.id === "Lecons/UEFN").group, "Lecons");
});

test("scan : dossier absent -> exists false, aucune erreur", () => {
  const r = scan(path.join(os.tmpdir(), "brain-absent-" + Date.now()));
  assert.equal(r.exists, false);
  assert.deepEqual(r.nodes, []);
});

test("createBrain : lecture seule, seules les notes listées sont lisibles/ouvrables", async (t) => {
  const dir = vault(t);
  const before = fs.readdirSync(dir, { recursive: true }).sort();
  const opened = [];
  const brain = createBrain(dir, { openPath: async (p) => { opened.push(p); return ""; } });
  assert.throws(() => brain.read("00-Accueil"), /inconnue/); // avant scan
  brain.scan();
  assert.match(brain.read("Lecons/UEFN"), /retour/);
  assert.throws(() => brain.read("../../etc/passwd"), /inconnue/);
  assert.throws(() => brain.read("Projets/note"), /inconnue/);
  await brain.open("Projets/Projet-Lune");
  assert.equal(opened[0], path.join(dir, "Projets", "Projet-Lune.md"));
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), before);
});
