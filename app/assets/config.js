// Réglages de la bibliothèque. L'ancienne application est seulement LUE (ses dossiers liés restent visibles).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const oldFile = () => path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "Claude Squad", "config.json");
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { return {}; } };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function createConfig(dataDir) {
  const file = path.join(dataDir, "assets.json");
  const old = () => readJson(oldFile());
  const oldSources = () => (old().assetSources || []).filter((s) => s && s.id && s.path);
  function load() {
    const own = readJson(file);
    const inherited = oldSources().map((s) => ({ ...s, inherited: true }));
    const mine = (own.assetSources || []).filter((s) => !inherited.some((o) => o.id === s.id || same(o.path, s.path)));
    return {
      projectsRoot: own.projectsRoot || old().projectsRoot || path.join(os.homedir(), "Documents", "ClaudeSquad"),
      assetSources: inherited.concat(mine),
    };
  }
  function save(cfg) {
    fs.mkdirSync(dataDir, { recursive: true });
    const assetSources = (cfg.assetSources || []).filter((s) => !s.inherited);
    fs.writeFileSync(file, JSON.stringify({ ...readJson(file), assetSources }, null, 2));
  }
  return { load, save, inherited: (id) => oldSources().some((s) => s.id === id) };
}

module.exports = { createConfig };
