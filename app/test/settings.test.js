"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createSettings } = require("../main/settings");
const { tempDir, readJson } = require("./helpers");

// cache des modèles Codex factice : le vrai ~/.codex n'est jamais lu
function setup(t) {
  const dir = tempDir(t), cache = path.join(dir, "models_cache.json");
  fs.writeFileSync(cache, JSON.stringify({ models: [{ slug: "gpt-a", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] }] }));
  return { dir, file: path.join(dir, "settings.json"), s: createSettings(dir, cache) };
}

test("valeurs par défaut sans fichier, et lire n'écrit rien", (t) => {
  const { file, s } = setup(t);
  assert.equal(s.limit(), 150000);
  assert.deepEqual(s.prefs(), { language: "system", theme: "system", viewMode: "grid", notifications: true, notifyDone: true, menuHidden: [], checkUpdatesOnStartup: true, termFontSize: 13 });
  assert.equal(fs.existsSync(file), false);
});

test("changer un réglage garde tous les autres, même inconnus", (t) => {
  const { file, s } = setup(t);
  fs.writeFileSync(file, JSON.stringify({ futur: { a: 1 }, theme: "dark" }));
  s.setLimit(200000);
  s.setModel("dev", "claude", "opus");
  s.setEffort("dev", "claude", "high");
  s.setCodexRight("dev", "approvalPolicy", "never");
  s.setPref("language", "en");
  assert.deepEqual(readJson(file), {
    futur: { a: 1 }, theme: "dark", contextLimit: 200000, models: { dev: { claude: "opus" } },
    efforts: { dev: { claude: "high" } }, codexRights: { dev: { sandboxMode: "", approvalPolicy: "never" } }, language: "en",
  });
});

test("valeurs invalides refusées, fichier intact", (t) => {
  const { file, s } = setup(t);
  s.setLimit(200000);
  const before = fs.readFileSync(file, "utf8");
  for (const bad of [
    () => s.setLimit(9999), () => s.setLimit("abc"), () => s.setModel("../x", "claude", "opus"), () => s.setModel("dev", "autre", "opus"),
    () => s.setModel("dev", "claude", "a b;c"), () => s.setEffort("dev", "claude", "turbo"), () => s.setCodexRight("dev", "sandboxMode", "tout"),
    () => s.setPref("theme", "rose"), () => s.setPref("termFontSize", 99), () => s.setPref("inconnu", 1), () => s.setPref("checkUpdatesOnStartup", "oui"),
  ]) assert.throws(bad);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("changer de modèle retire un effort que le nouveau modèle n'a pas", (t) => {
  const { s } = setup(t);
  s.setEffort("dev", "codex", "medium");
  assert.equal(s.effort("dev", "codex"), "medium");
  s.setModel("dev", "codex", "gpt-a");
  assert.equal(s.effort("dev", "codex"), "");
  assert.deepEqual(s.effortChoices("dev", "codex"), ["low", "high"]);
});

test("fichier avec des valeurs abîmées : retour aux valeurs par défaut", (t) => {
  const { file, s } = setup(t);
  fs.writeFileSync(file, JSON.stringify({ language: "xx", termFontSize: 500, menuHidden: ["team", "pirate"] }));
  const p = s.prefs();
  assert.deepEqual([p.language, p.termFontSize, p.menuHidden], ["system", 13, ["team"]]);
});
