"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const { accountQuotaIndicator, bestQuota, quotaSummary } = require("../renderer/accounts.js");

test("rond 5 h : remplissage primaire, hebdomadaire et heure de reset locale", () => {
  const resetsAt = Date.parse("2026-12-20T21:00:00Z");
  const state = accountQuotaIndicator({
    primary: { percent: 57, resetsAt },
    secondary: { percent: 8, resetsAt: resetsAt + 604800000 },
  }, "fr", resetsAt - 1);
  assert.deepEqual(state, {
    fill: 43, primary: "43 %", secondary: "92 %",
    reset: new Date(resetsAt).toLocaleTimeString("fr", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  });
});

test("aucune donnée et limite 5 h à zéro sont distinguées", () => {
  assert.deepEqual(accountQuotaIndicator(undefined, "en"), { fill: null, primary: "—", secondary: "—", reset: "—" });
  assert.deepEqual(accountQuotaIndicator({ primary: { percent: 0 } }, "en"), { fill: 100, primary: "100 %", secondary: "—", reset: "—" });
  assert.deepEqual(accountQuotaIndicator({ secondary: { percent: 8 } }, "fr"), { fill: null, primary: "—", secondary: "92 %", reset: "—" });
});

test("valeurs aberrantes bornées, date invalide ignorée", () => {
  const state = accountQuotaIndicator({ primary: { percent: 150, resetsAt: Infinity }, secondary: { percent: -8 } }, "en");
  assert.deepEqual(state, { fill: 0, primary: "0 %", secondary: "100 %", reset: "—" });
});

const now = Date.parse("2026-12-24T11:00:00Z");
const limit = (percent, measuredAt = now, resetsAt = now + 3600000) => ({ percent, measuredAt, resetsAt });
const pair = (p, s) => ({ primary: limit(p), secondary: limit(s) });
function summary(limits, locale = "fr") {
  const messages = require("../renderer/i18n/" + locale + ".json");
  return quotaSummary(limits, now, locale, (key, args) => messages[key].replace(/\{(\w+)\}/g, (_, name) => args[name]));
}

test("menus en français et anglais : deux marges restantes, sans inverser 0 et 100", () => {
  assert.equal(summary(pair(40, 65)), "5 h : 60 % restants · semaine : 35 % restants");
  assert.equal(summary(pair(0, 99.9), "en"), "5 h: 100% left · week: 0.1% left");
  assert.equal(summary(), "quota inconnu");
  assert.equal(summary(pair(null, NaN), "en"), "quota unknown");
});

test("remise à zéro passée ou atteinte : masquer uniquement la fenêtre concernée", () => {
  const limits = { primary: limit(100, now, now), secondary: limit(70) };
  assert.equal(summary(limits), "5 h : quota inconnu · semaine : 30 % restants");
  assert.deepEqual(accountQuotaIndicator(limits, "fr", now), { fill: null, primary: "—", secondary: "30 %", reset: "—" });
  limits.secondary.resetsAt = now - 1;
  assert.equal(summary(limits), "quota inconnu");
});

test("épuisement, retour connu ou inconnu, âge distinct par fenêtre", () => {
  const primary = limit(100, now - 900000);
  const secondary = limit(100, null, null);
  const date = (ms) => new Date(ms).toLocaleString("fr", { dateStyle: "short", timeStyle: "short" });
  assert.equal(summary({ primary, secondary }), "5 h : épuisé · retour le " + date(primary.resetsAt)
    + " (mesure du " + date(primary.measuredAt) + ") · semaine : épuisé (date inconnue)");
});

test("meilleure marge garantie parmi les comptes connectés, ex æquo inclus", () => {
  const data = new Map([["a", pair(1, 90)], ["b", pair(40, 65)], ["c", pair(65, 20)],
    ["d", pair(0, null)], ["e", pair(0, 0)], ["f", pair(0, 100)]]);
  const list = [...data.keys()].map((id) => ({ id, connected: id !== "e" }));
  assert.deepEqual([...bestQuota(list, data, now)], ["b", "c"]);
  assert.deepEqual([...bestQuota(list.slice(3), data, now)], []);
});

test("résumé et détail d’usage : même quota restant, mesure périmée masquée", async () => {
  const vm = require("node:vm");
  const { quotaLeft, quotaRemainingText } = require("../renderer/accounts.js");
  const source = require("node:fs").readFileSync(require.resolve("../renderer/usage.js"), "utf8");
  for (const locale of ["fr", "en"]) {
    const messages = require("../renderer/i18n/" + locale + ".json");
    const labels = [];
    let refresh, click;
    const usage = { classList: { toggle() {} } };
    const box = { showModal() { this.open = true; } };
    const table = { insertRow: () => ({ insertCell() { const cell = {}; labels.push(cell); return cell; } }) };
    const quota = { percent: 40 };
    vm.runInNewContext(source, {
      quotaLeft, quotaRemainingText, currentLanguage: () => locale,
      window: { squad: { usage: { get: async () => [{ id: "agent", quota }] } } },
      tiles: new Map([["agent", { usage }]]), grid: { addEventListener(_, fn) { click = fn; } },
      document: { addEventListener() {} }, setInterval(fn) { refresh = fn; },
      $: (id) => ({ "usage-box": box, "usage-table": table })[id] || {},
      t: (key, vars) => messages[key].replace(/\{(\w+)\}/g, (_, name) => vars[name]),
    });
    await refresh();
    await click({ target: { closest: () => usage } });
    const text = locale === "fr" ? "60 % restants" : "60% left";
    assert.ok(usage.textContent.endsWith(text));
    assert.equal(labels.at(-1).textContent, text);
    quota.resetsAt = 1;
    await refresh();
    assert.ok(usage.textContent.endsWith(messages["accounts.quotaNoData"]));
    assert.equal(labels.at(-1).textContent, messages["accounts.quotaNoData"]);
  }
});
