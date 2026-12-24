"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const script = path.join(__dirname, "..", "main", "claude-statusline.js");
const { parseClaudeLimits, readClaudeAccountLimits } = require(script);
const { createAccounts } = require("../main/accounts.js");
const { buildLaunch } = require("../main/launch.js");

const firstReset = Date.parse("2026-12-20T21:00:00Z");
const secondReset = Date.parse("2026-12-27T16:00:00Z");
const rateLimits = (first = 57, second = 8) => ({
  five_hour: { used_percentage: first, resets_at: firstReset / 1000 },
  seven_day: { used_percentage: second, resets_at: secondReset / 1000 },
});
const expected = (first = 57, second = 8) => ({
  primary: { percent: first, resetsAt: firstReset },
  secondary: { percent: second, resetsAt: secondReset },
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "billy-claude-quotas-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function statusline(file, data) {
  return execFileSync(process.execPath, [script, file], { input: JSON.stringify(data), encoding: "utf8" });
}

test("rate_limits Claude : valeurs 5 h et semaine, epoch secondes converti en millisecondes", () => {
  assert.deepEqual(parseClaudeLimits(rateLimits()), expected());
  assert.deepEqual(parseClaudeLimits(rateLimits(-12, 132)), expected(0, 100));
  assert.deepEqual(parseClaudeLimits(), { primary: null, secondary: null });
  assert.deepEqual(parseClaudeLimits({ five_hour: { used_percentage: 0 } }), {
    primary: { percent: 0, resetsAt: null }, secondary: null,
  });
});

test("statusline : seulement les quatre valeurs utiles, aucune mesure avant une réponse", (t) => {
  const file = path.join(fixture(t), "quotas.json");
  assert.equal(statusline(file, { model: { display_name: "Claude" } }), "");
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(readClaudeAccountLimits(file), { primary: null, secondary: null });
  assert.equal(statusline(file, { rate_limits: rateLimits(), session_id: "do-not-store", context_window: { used_percentage: 25 } }), "");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), expected());
  assert.deepEqual(readClaudeAccountLimits(file), expected());
  statusline(file, {});
  assert.deepEqual(readClaudeAccountLimits(file), expected());
  assert.equal(execFileSync(process.execPath, [script, file], { input: "{", encoding: "utf8" }), "");
  assert.deepEqual(readClaudeAccountLimits(file), expected());
});

test("mesures isolées par compte Claude, suppression du compte, aucun contrôle d'authentification", (t) => {
  const dir = fixture(t);
  let checks = 0;
  const accounts = createAccounts({ dataDir: dir, principalSettings: () => ({}), check: async () => { checks++; return true; } });
  const custom = accounts.add("claude", "Perso");
  accounts.add("codex", "Autre");
  statusline(accounts.claudeQuotaFile("principal-claude"), { rate_limits: rateLimits() });
  statusline(accounts.claudeQuotaFile(custom.id), { rate_limits: rateLimits(15, 20) });
  function dated(id, limits) {
    const measuredAt = Math.trunc(fs.statSync(accounts.claudeQuotaFile(id)).mtimeMs);
    return { id, primary: { ...limits.primary, measuredAt }, secondary: { ...limits.secondary, measuredAt } };
  }
  assert.deepEqual(accounts.claudeQuotas(), [
    dated("principal-claude", expected()),
    dated(custom.id, expected(15, 20)),
  ]);
  assert.equal(checks, 0);
  accounts.remove(custom.id);
  assert.equal(fs.existsSync(accounts.claudeQuotaFile(custom.id)), false);
  const addedAgain = accounts.add("claude", "Perso");
  assert.deepEqual(accounts.claudeQuotas().find((a) => a.id === addedAgain.id), { id: addedAgain.id, primary: null, secondary: null });
});

test("buildLaunch : statusline limitée à Claude, réglages et hooks existants conservés", (t) => {
  const dir = fixture(t);
  const claudeQuotaFile = path.join(dir, "quota perso.json");
  const options = { name: "test", instructions: "test", configDir: dir, token: "123456789", busUrl: "http://localhost", claudeQuotaFile };
  const fake = () => ({ file: "fake", prefix: [] });
  const launch = buildLaunch({ ...options, engine: "claude" }, fake);
  try {
    const config = JSON.parse(launch.args[launch.args.indexOf("--settings") + 1]);
    const slash = (value) => value.replaceAll("\\", "/");
    assert.deepEqual(config.statusLine, { type: "command", command: `node "${slash(script)}" "${slash(claudeQuotaFile)}"` });
    assert.equal(config.crossSessionInbound, "refuse");
    assert.equal(config.hooks.SessionStart.length, 2);
    assert.equal(config.hooks.SessionStart[0].matcher, "clear");
    statusline(claudeQuotaFile, { rate_limits: rateLimits() });
  } finally { launch.cleanup(); }
  assert.deepEqual(readClaudeAccountLimits(claudeQuotaFile), expected());
  const codex = buildLaunch({ ...options, engine: "codex" }, fake);
  assert.ok(!codex.args.includes("--settings"));
  assert.ok(!codex.args.some((arg) => arg.includes("claude-statusline")));
});
