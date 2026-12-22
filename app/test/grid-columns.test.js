"use strict";
// « Réorganiser » : le nombre de colonnes suit la largeur. Le calcul est lu dans windows.js (script de page, sans export).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const source = fs.readFileSync(path.join(__dirname, "..", "renderer", "windows.js"), "utf8");
const part = source.slice(source.indexOf("  function smallest("), source.indexOf("  // Disposition complète"));
const { smallest, columns } = new Function(`const SEP = 8, MIN_W = 300, MIN_H = 180;\n${part}\nreturn { smallest, columns };`)();

test("grille : place suffisante, mêmes colonnes qu'avant (1, 2 puis 3)", () => {
  const big = { w: 1400, h: 900 };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map((n) => columns(n, big)), [1, 2, 2, 2, 3, 3, 3]);
});

test("grille : moins de colonnes quand une fenêtre passerait sous 300 px", () => {
  assert.equal(columns(5, { w: 900, h: 900 }), 2);
  assert.equal(columns(5, { w: 600, h: 900 }), 1);
  assert.equal(columns(2, { w: 607, h: 900 }), 1);
  assert.equal(columns(2, { w: 608, h: 900 }), 2);
  for (let n = 1; n <= 12; n++) for (let w = 200; w <= 3000; w += 7) {
    const c = columns(n, { w, h: 700 });
    assert.ok(c >= 1 && c <= n && (c === 1 || smallest(w, c) >= 300), `${n} fenêtres, ${w} px`);
  }
});

test("grille : plus de colonnes si les rangées sont trop basses et que la largeur suffit", () => {
  assert.equal(columns(9, { w: 2400, h: 400 }), 5);
  assert.equal(columns(9, { w: 1000, h: 400 }), 3);
});
