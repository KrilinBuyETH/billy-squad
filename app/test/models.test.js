"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createSettings, MODEL } = require("../main/settings.js");
const { modelSelection, OTHER_MODEL } = require("../renderer/roles.js");
const { tempDir } = require("./helpers");

const fixture = (run) => (t) => {
  const dir = tempDir(t), cache = path.join(dir, "models_cache.json");
  run(createSettings(dir, cache), cache);
};

test("Claude : alias disponibles, Fable inclus", fixture((settings) => {
  const catalog = settings.modelCatalog();
  assert.deepEqual(catalog.claude.map((model) => model.slug), ["opus", "sonnet", "haiku", "fable"]);
  assert.equal(catalog.pattern, MODEL.source);
  assert.deepEqual(modelSelection(catalog.claude, "fable"), { choice: "fable", custom: "" });
}));

test("Codex : cache, slugs visibles uniquement, nom d'affichage, doublons", fixture((settings, cache) => {
  fs.writeFileSync(cache, JSON.stringify({ models: [
    { slug: "astra", display_name: "GPT Astra", visibility: "list", supported_reasoning_levels: [{ effort: "ultra" }] },
    { slug: "hidden", display_name: "Hidden", visibility: "hide", supported_reasoning_levels: [{ effort: "high" }] },
    { slug: "unknown", display_name: "No visibility" },
    { slug: "sol", visibility: "list" },
    { slug: "bad name", visibility: "list" },
    { slug: "astra", display_name: "Duplicate", visibility: "list" },
  ] }));
  const { codex } = settings.modelCatalog();
  assert.deepEqual(codex, [{ slug: "astra", display_name: "GPT Astra" }, { slug: "sol", display_name: "sol" }]);
  assert.deepEqual(modelSelection(codex, "astra"), { choice: "astra", custom: "" });
  assert.deepEqual(modelSelection(codex, "hidden"), { choice: OTHER_MODEL, custom: "hidden" });
  settings.setModel("dev", "codex", "astra");
  assert.deepEqual(settings.effortChoices("dev", "codex"), ["ultra"]);
  settings.setModel("dev", "codex", "hidden");
  assert.deepEqual(settings.effortChoices("dev", "codex"), ["high"]);
}));

test("Codex : cache absent ou invalide, défaut et saisie libre disponibles", fixture((settings, cache) => {
  assert.deepEqual(settings.modelCatalog().codex, []);
  assert.deepEqual(modelSelection([], ""), { choice: "", custom: "" });
  assert.deepEqual(modelSelection([], "gpt-custom"), { choice: OTHER_MODEL, custom: "gpt-custom" });
  fs.writeFileSync(cache, "{");
  assert.deepEqual(settings.modelCatalog().codex, []);
}));

test("modèle hors liste conservé tel quel, validation et isolation des rôles", fixture((settings) => {
  settings.setModel("dev", "claude", "claude-fable-5-2");
  settings.setModel("chef", "codex", "gpt-custom");
  const catalog = settings.modelCatalog();
  assert.deepEqual(modelSelection(catalog.claude, settings.model("dev", "claude")), { choice: OTHER_MODEL, custom: "claude-fable-5-2" });
  assert.deepEqual(modelSelection(catalog.codex, settings.model("chef", "codex")), { choice: OTHER_MODEL, custom: "gpt-custom" });
  settings.setModel("chef", "codex", "");
  assert.equal(settings.model("dev", "claude"), "claude-fable-5-2");
  assert.throws(() => settings.setModel("dev", "claude", "invalid name"));
  assert.throws(() => settings.setModel("dev", "codex", OTHER_MODEL));
}));
