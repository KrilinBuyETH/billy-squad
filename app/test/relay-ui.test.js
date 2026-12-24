"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { relayGroups, relayChoice, relayResetDate } = require("../renderer/relay");
const entry = (agentId, id = "shared") => ({
  agentId, from: { id }, best: "free",
  candidates: [
    { id, connected: true, left: 8 },
    { id: "free", connected: true, left: 72 },
    { id: "unknown", connected: true, left: null },
    { id: "empty", connected: true, left: 0 },
    { id: "offline", connected: false, left: 99 },
  ],
});

test("relais : un avis par compte et tous les agents visibles restent accessibles", () => {
  const groups = relayGroups([entry("a"), entry("b"), entry("c", "other"), entry("d")], (id) => id !== "d");
  assert.equal(groups.size, 2);
  assert.deepEqual(groups.get("shared").map((e) => e.agentId), ["a", "b"]);
  assert.equal(groups.get("other")[0].agentId, "c");
});

test("relais : le compte vide reste visible sans pouvoir être choisi", () => {
  const e = entry("a");
  assert.deepEqual(relayChoice(e).choices.map((c) => c.id), ["free", "unknown", "empty"]);
  assert.equal(relayChoice(e).target.id, "free");
  e.best = null;
  assert.equal(relayChoice(e).target, undefined);
  assert.equal(relayChoice(e, "unknown").target.id, "unknown");
  assert.equal(relayChoice(e, "empty").target, undefined);
});

test("relais : distinguer les comptes presque vides, inconnus, épuisés et absents", () => {
  const e = entry("a");
  e.best = null;
  e.candidates = [{ id: "low", connected: true, left: 10 }];
  assert.equal(relayChoice(e).hint, "low");
  assert.equal(relayChoice(e).target, undefined);
  assert.equal(relayChoice(e, "low").target.left, 10);
  e.candidates.push({ id: "unknown", connected: true, left: null });
  assert.equal(relayChoice(e).hint, "manual");
  e.candidates = [{ id: "flat", connected: true, left: 0 }];
  assert.equal(relayChoice(e).hint, "allEmpty");
  assert.equal(relayChoice(e, "flat").target, undefined);
  e.candidates[0].connected = false;
  assert.equal(relayChoice(e).hint, "noOther");
});

test("relais : heure locale uniquement pour un retour connu et futur", () => {
  const now = Date.parse("2026-12-24T11:00:00Z");
  const reset = now + 3600000;
  for (const locale of ["fr", "en"]) {
    assert.equal(relayResetDate(reset, now, locale), new Date(reset).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }));
    for (const ms of [null, undefined, now, now - 1, NaN, Infinity, 1e17]) assert.equal(relayResetDate(ms, now, locale), "");
  }
});

test("relais : mêmes textes et paramètres en français et anglais", () => {
  const fields = (lang) => Object.entries(require("../renderer/i18n/" + lang + ".json"))
    .filter(([k]) => k.startsWith("relay.") || k === "settings.notifyDone")
    .map(([k, v]) => [k, (v.match(/\{\w+\}/g) || []).sort()]).sort();
  assert.ok(fields("fr").length > 20);
  assert.deepEqual(fields("fr"), fields("en"));
});

test("prévenir à la fin : activé par défaut, indépendant des demandes de réponse", async () => {
  const controls = new Map();
  const $ = (id) => {
    if (!controls.has(id)) controls.set(id, { style: { setProperty() {} }, showModal() {} });
    return controls.get(id);
  };
  const prefs = { notifications: false };
  const settings = { get: async () => prefs, set: async (k, v) => { prefs[k] = v; return prefs; } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../renderer/settings.js"), "utf8"), {
    window: { squad: { settings } }, $, showError: assert.fail,
  });
  await $("settings-btn").onclick();
  assert.equal($("set-notify-done").checked, true);
  await $("set-notify-done").onchange({ target: { checked: false } });
  assert.deepEqual(prefs, { notifications: false, notifyDone: false });
  await $("set-notify").onchange({ target: { checked: true } });
  assert.equal($("set-notify-done").checked, false);
});
