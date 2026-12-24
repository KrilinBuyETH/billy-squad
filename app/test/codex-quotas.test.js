"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readCodexAccountLimits, usageOf } = require("../main/usage.js");
const { createAccounts } = require("../main/accounts.js");

const THREAD = "01234567-abcd-1234-9876-fedcba987654";
const RESET = 1797000000;
const event = (primary, secondary, timestamp = "2026-12-01T10:00:00Z") => JSON.stringify({
  timestamp, type: "event_msg", payload: {
    type: "token_count", info: null,
    rate_limits: {
      primary: { window_minutes: 300, used_percent: primary, resets_at: RESET },
      secondary: { window_minutes: 10080, used_percent: secondary, resets_at: RESET + 604800 },
    },
  },
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "billy-codex-quotas-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function session(home, lines, name = `rollout-${THREAD}`) {
  const dir = path.join(home, "sessions", "2026", "12", "01");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name + ".jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

const first = Date.parse("2026-12-01T10:00:00Z");
const next = first + 3600000;
const expected = (primary, secondary, at = first, weekAt = at) => ({
  primary: { percent: primary, measuredAt: at, resetsAt: RESET * 1000 },
  secondary: { percent: secondary, measuredAt: weekAt, resetsAt: (RESET + 604800) * 1000 },
});

test("token_count : limites 5 h et semaine avec remise à zéro, agent et compte", async (t) => {
  const home = fixture(t);
  session(home, [event(12.5, 43)]);
  const limits = await readCodexAccountLimits(home);
  assert.deepEqual(limits, expected(12.5, 43));
  const usage = usageOf({ engine: "codex", home, threadId: THREAD });
  assert.deepEqual(usage.quota, { percent: 12.5, resetsAt: RESET * 1000 });
  assert.deepEqual(usage.quotaSecondary, { percent: 43, resetsAt: (RESET + 604800) * 1000 });
});

test("aucune donnée : ignore les fichiers hors sessions et les JSONL sans token_count", async (t) => {
  const home = fixture(t);
  assert.deepEqual(await readCodexAccountLimits(home), { primary: null, secondary: null });
  fs.writeFileSync(path.join(home, "auth.json"), event(80, 90));
  fs.writeFileSync(path.join(home, "history.jsonl"), event(80, 90));
  session(home, ["{", JSON.stringify({ payload: { type: "message" } })]);
  assert.deepEqual(await readCodexAccountLimits(home), { primary: null, secondary: null });
});

test("pourcentages bornés de 0 à 100 et cache actualisé après ajout d'une ligne", async (t) => {
  const home = fixture(t);
  const file = session(home, [event(-4, 125)]);
  const cache = new Map();
  assert.deepEqual(await readCodexAccountLimits(home, cache), expected(0, 100));
  fs.appendFileSync(file, event(55, 62, "2026-12-01T11:00:00Z") + "\n");
  assert.deepEqual(await readCodexAccountLimits(home, cache), expected(55, 62, next));
});

test("dernière mesure par limite dans plusieurs sessions, y compris au-delà d'un bloc de lecture", async (t) => {
  const home = fixture(t);
  session(home, [event(21, 54), JSON.stringify({ padding: "x".repeat(150000) })], "older");
  const recent = JSON.parse(event(36, 90, "2026-12-01T11:00:00Z"));
  delete recent.payload.rate_limits.secondary;
  const file = session(home, [JSON.stringify(recent)], "recent");
  fs.appendFileSync(file, '{"payload":{"type":"token_count"');
  assert.deepEqual(await readCodexAccountLimits(home), expected(36, 54, next, first));
});

test("comptes isolés : Principal ~/.codex et CODEX_HOME propre, aucun contrôle d'authentification", async (t) => {
  const home = fixture(t);
  t.mock.method(os, "homedir", () => home);
  let checks = 0;
  const accounts = createAccounts({ dataDir: path.join(home, "appdata"), check: async () => { checks++; return true; } });
  const custom = accounts.add("codex", "Perso");
  const empty = accounts.add("codex", "Vide");
  session(path.join(home, ".codex"), [event(10, 20)]);
  session(accounts.get(custom.id).dir, [event(70, 80)]);
  const limits = await accounts.codexQuotas();
  assert.deepEqual(limits, [
    { id: "principal-codex", ...expected(10, 20) },
    { id: custom.id, ...expected(70, 80) },
    { id: empty.id, primary: null, secondary: null },
  ]);
  assert.equal(checks, 0);
});

test("sans date de mesure, la modification du journal ne date pas les quotas", async (t) => {
  const home = fixture(t);
  session(home, [event(12, 34, "invalide")]);
  const limits = await readCodexAccountLimits(home);
  assert.equal(limits.primary.percent, 12);
  assert.ok(!("measuredAt" in limits.primary));
  assert.ok(!("measuredAt" in limits.secondary));
});
