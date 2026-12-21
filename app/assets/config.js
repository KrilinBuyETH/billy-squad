// Réglages de la bibliothèque. L'ancienne application est seulement LUE (ses dossiers liés restent visibles).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { readJson: readStore, writeJson } = require("../main/json-store");

const oldFile = () => path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "Claude Squad", "config.json");
const valid = (v) => !!v && typeof v === "object" && !Array.isArray(v) && (v.assetSources === undefined || Array.isArray(v.assetSources));
const readJson = (file) => readStore(file, {}, valid);
// ancienne application : lecture simple, jamais de copie ni d'avis dans son dossier
const readOld = () => { try { const v = JSON.parse(fs.readFileSync(oldFile(), "utf8")); return valid(v) ? v : {}; } catch (e) { return {}; } };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function createConfig(dataDir) {
  const file = path.join(dataDir, "assets.json");
  const old = readOld;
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
    const assetSources = (cfg.assetSources || []).filter((s) => !s.inherited);
    writeJson(file, { ...readJson(file), assetSources });
  }
  return { load, save, inherited: (id) => oldSources().some((s) => s.id === id) };
}

module.exports = { createConfig };
