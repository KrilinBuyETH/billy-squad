"use strict";
// Ordre des onglets : gardé par nom stable et par projet, nouvel agent à la fin.
const test = require("node:test");
const assert = require("node:assert/strict");
const order = require("../renderer/tab-order.js");

const tile = (id, name) => [id, { name }];
const names = (list) => list.map(([, t]) => t.name);

test("onglets : clé par projet, sans tenir compte des majuscules, distincte de la disposition", () => {
  assert.equal(order.key("/A/Projet"), order.key("/a/projet"));
  assert.notEqual(order.key("/a"), order.key("/b"));
  assert.ok(!order.key("/a").startsWith("dispo:"));
});

test("onglets : contenu enregistré illisible = ordre vide", () => {
  for (const bad of [null, "", "{", "{}", "3", "null"]) assert.deepEqual(order.parse(bad), []);
  assert.deepEqual(order.parse('["dev",3,"chef","dev",""]'), ["dev", "chef"]);
});

test("onglets : ordre retrouvé après redémarrage avec d'autres identifiants", () => {
  const saved = order.parse(JSON.stringify(order.move([], ["chef", "dev", "testeur"], "testeur", 0)));
  assert.deepEqual(names(order.sort([tile("n1", "chef"), tile("n2", "dev"), tile("n3", "testeur")], saved)), ["testeur", "chef", "dev"]);
});

test("onglets : nouvel agent à la fin, même pas encore enregistré", () => {
  assert.deepEqual(order.merge(["dev", "chef"], ["chef", "web", "dev"]), ["dev", "chef", "web"]);
  assert.deepEqual(names(order.sort([tile(1, "web"), tile(2, "chef"), tile(3, "dev")], ["dev", "chef"])), ["dev", "chef", "web"]);
});

test("onglets : déplacement à gauche, à droite, aux bouts et hors limites", () => {
  const l = ["a", "b", "c", "d"];
  assert.deepEqual(order.move(l, l, "a", 2), ["b", "c", "a", "d"]);
  assert.deepEqual(order.move(l, l, "d", 0), ["d", "a", "b", "c"]);
  assert.deepEqual(order.move(l, l, "b", 99), ["a", "c", "d", "b"]);
  assert.deepEqual(order.move(l, l, "b", 1), l);
  assert.deepEqual(order.move(l, l, "absent", 0), l);
});

test("onglets : un agent arrêté garde sa place quand les autres bougent", () => {
  assert.deepEqual(order.move(["a", "arrete", "b", "c"], ["a", "b", "c"], "c", 0), ["c", "arrete", "a", "b"]);
});

// Deux lignes de trois onglets de 100 px : 0 1 2 / 3 4 5
const BOXES = [0, 1, 2, 3, 4, 5].map((i) => ({ left: (i % 3) * 100, right: (i % 3) * 100 + 100, top: i < 3 ? 0 : 40, bottom: i < 3 ? 33 : 73 }));

test("onglets : dépôt d'une ligne à l'autre, avec x et y", () => {
  assert.deepEqual(order.dropAt(BOXES, 0, 110, 60), { index: 3, next: 4, prev: 3 }); // ligne 1 -> entre 3 et 4
  assert.deepEqual(order.dropAt(BOXES, 5, 110, 10), { index: 1, next: 1, prev: 0 }); // ligne 2 -> entre 0 et 1
  assert.deepEqual(order.dropAt(BOXES, 0, 999, 60), { index: 5, next: -1, prev: 5 }); // tout au bout
  assert.deepEqual(order.dropAt(BOXES, 4, 999, 10), { index: 3, next: -1, prev: 2 }); // fin de la ligne 1
  assert.deepEqual(order.dropAt(BOXES, 4, -50, -200), { index: 0, next: 0, prev: -1 }); // au-dessus de la barre
  assert.deepEqual(order.dropAt(BOXES, 1, 10, 500), { index: 2, next: 3, prev: -1 }); // sous la barre : dernière ligne
});

test("onglets : lâcher à sa place donne sa propre position", () => {
  for (const i of [0, 1, 2, 3, 4, 5]) assert.equal(order.dropAt(BOXES, i, (i % 3) * 100 + 50, i < 3 ? 10 : 60).index, i);
  assert.deepEqual(order.dropAt([...BOXES.slice(0, 3), BOXES[3]], 3, 50, 60), { index: 3, next: -1, prev: -1 }); // seul sur sa ligne
});
