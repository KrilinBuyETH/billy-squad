// Outils communs aux tests : tout se passe dans un dossier temporaire, jamais dans les vraies données.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "billy-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

module.exports = { tempDir, readJson };
