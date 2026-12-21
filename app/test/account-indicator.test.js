"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const { accountQuotaIndicator } = require("../renderer/accounts.js");

test("rond 5 h : remplissage primaire, hebdomadaire et heure de reset locale", () => {
  const resetsAt = Date.parse("2026-12-20T21:00:00Z");
  const state = accountQuotaIndicator({
    primary: { percent: 57, resetsAt },
    secondary: { percent: 8, resetsAt: resetsAt + 604800000 },
  }, "fr");
  assert.deepEqual(state, {
    fill: 57, primary: "57 %", secondary: "8 %",
    reset: new Date(resetsAt).toLocaleTimeString("fr", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  });
});

test("aucune donnée et limite 5 h à zéro sont distinguées", () => {
  assert.deepEqual(accountQuotaIndicator(undefined, "en"), { fill: null, primary: "—", secondary: "—", reset: "—" });
  assert.deepEqual(accountQuotaIndicator({ primary: { percent: 0 } }, "en"), { fill: 0, primary: "0 %", secondary: "—", reset: "—" });
  assert.deepEqual(accountQuotaIndicator({ secondary: { percent: 8 } }, "fr"), { fill: null, primary: "—", secondary: "8 %", reset: "—" });
});

test("valeurs aberrantes bornées, date invalide ignorée", () => {
  const state = accountQuotaIndicator({ primary: { percent: 150, resetsAt: Infinity }, secondary: { percent: -8 } }, "en");
  assert.deepEqual(state, { fill: 100, primary: "100 %", secondary: "0 %", reset: "—" });
});
