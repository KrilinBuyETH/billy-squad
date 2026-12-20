// Quels dossiers d'assets les agents peuvent lire sans question (accord du joueur).
// Jamais un dossier qui contient le profil Windows ou les réglages des applications, ni un dossier à l'intérieur de ceux-ci.
const fs = require("fs");
const os = require("os");
const path = require("path");

const inside = (child, parent) => (path.resolve(child).toLowerCase() + path.sep).startsWith(path.resolve(parent).toLowerCase().replace(/[\\/]+$/, "") + path.sep);

// Fichiers de clés : jamais lisibles par un agent (ni leur dossier, ni un dossier qui les contient).
const KEY_FILES = ["freesound.json", "epidemic.json", "jamendo.json"];
const defaultKeysDir = () => path.join(os.homedir(), "Documents", "ClaudeSquad");

function holdsKeys(d, keysDir) {
  return inside(keysDir, d) || KEY_FILES.some((k) => fs.existsSync(path.join(d, k)));
}

function safeDirs(dirs, appData, keysDir = defaultKeysDir()) {
  return [...new Set(dirs)].filter((d) => typeof d === "string" && !/[()]/.test(d) && fs.existsSync(d) &&
    !inside(os.homedir(), d) && !inside(appData, d) && !inside(d, appData) && !holdsKeys(d, keysDir));
}

module.exports = { safeDirs, holdsKeys, KEY_FILES };
