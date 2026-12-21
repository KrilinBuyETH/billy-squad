"use strict";
const test = require("node:test");
// Test statique du total des quotas (fonction pure totalQuotas, renderer/accounts.js).
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const APP = path.join(__dirname, "..");
const { totalQuotas } = require("../renderer/accounts.js");
const NOW = 1_000_000_000_000, FUT = NOW + 3600e3;
const acc = (id, engine, label = id) => ({ id, engine, label });
const lim = (p, s, r = FUT) => ({ primary: p == null ? undefined : { percent: p, resetsAt: r }, secondary: s == null ? undefined : { percent: s, resetsAt: r } });

test("0 compte : rien", () => assert.deepEqual(totalQuotas([], new Map(), NOW), []));
test("comptes sans mesure : caché", () => assert.deepEqual(totalQuotas([acc("c1", "claude")], new Map(), NOW), []));
test("moyenne de la marge restante, par assistant", () => {
  const r = totalQuotas([acc("c1", "claude"), acc("c2", "claude"), acc("x1", "codex")],
    new Map([["c1", lim(20, 10)], ["c2", lim(60, 30)], ["x1", lim(5, 50)]]), NOW);
  assert.equal(r.length, 2);
  assert.equal(r[0].engine, "claude"); assert.equal(r[0].left5h, 60); assert.equal(r[0].leftWeek, 80);
  assert.equal(r[1].engine, "codex"); assert.equal(r[1].left5h, 95); assert.equal(r[1].leftWeek, 50);
});
test("compte le plus chargé", () => {
  const r = totalQuotas([acc("c1", "claude", "Perso"), acc("c2", "claude", "Pro")], new Map([["c1", lim(20, 10)], ["c2", lim(60, 90)]]), NOW);
  assert.deepEqual(r[0].worst, { name: "Pro", percent: 90, window: "secondary" });
  assert.equal(r[0].level, "orange");
});
test("seuils orange 80 / rouge 95", () => {
  const lv = (p) => totalQuotas([acc("c1", "claude")], new Map([["c1", lim(p, 0)]]), NOW)[0].level;
  assert.equal(lv(79.9), "ok"); assert.equal(lv(80), "orange"); assert.equal(lv(94.9), "orange"); assert.equal(lv(95), "red");
});
test("sans mesure : exclu de la moyenne, jamais 0 %, compté 'x/y'", () => {
  const r = totalQuotas([acc("c1", "claude"), acc("c2", "claude"), acc("c3", "claude")], new Map([["c1", lim(40, 40)]]), NOW);
  assert.equal(r[0].left5h, 60); assert.equal(r[0].measured, 1); assert.equal(r[0].total, 3);
});
test("mesure périmée (remise à zéro passée) exclue", () => {
  const r = totalQuotas([acc("c1", "claude"), acc("c2", "claude")], new Map([["c1", lim(90, 90, NOW - 1)], ["c2", lim(10, 10)]]), NOW);
  assert.equal(r[0].left5h, 90); assert.equal(r[0].measured, 1);
  assert.equal(totalQuotas([acc("c1", "claude")], new Map([["c1", lim(90, 90, NOW - 1)]]), NOW).length, 0);
});
test("une fenêtre seulement mesurée : l'autre = null", () => {
  const r = totalQuotas([acc("c1", "codex")], new Map([["c1", lim(30, null)]]), NOW);
  assert.equal(r[0].left5h, 70); assert.equal(r[0].leftWeek, null);
});
test("4+ comptes : toujours une ligne par assistant", () => {
  const a = ["a", "b", "c", "d", "e"].map((i) => acc(i, "claude"));
  const m = new Map(a.map((x, i) => [x.id, lim(i * 10, i * 5)]));
  const r = totalQuotas(a, m, NOW);
  assert.equal(r.length, 1); assert.equal(r[0].measured, 5); assert.equal(r[0].left5h, 80);
});
test("valeurs invalides ignorées, bornées 0-100", () => {
  const r = totalQuotas([acc("c1", "claude")], new Map([["c1", { primary: { percent: NaN }, secondary: { percent: 250 } }]]), NOW);
  assert.equal(r[0].left5h, null); assert.equal(r[0].leftWeek, 0);
});
test("i18n fr/en : mêmes clés accounts.total*", () => {
  const keys = (l) => Object.keys(JSON.parse(fs.readFileSync(path.join(APP, "renderer", "i18n", l + ".json"), "utf8"))).filter((k) => k.startsWith("accounts.total")).sort();
  assert.deepEqual(keys("fr"), keys("en")); assert.ok(keys("fr").length >= 6);
});
test("index.html : #quota-total avant #open", () => {
  const h = fs.readFileSync(path.join(APP, "renderer", "index.html"), "utf8");
  assert.ok(h.indexOf('id="quota-total"') > 0 && h.indexOf('id="quota-total"') < h.indexOf('id="open"'));
});
