// Un seul endroit pour le nom du produit, la licence et le dépôt (lus dans package.json).
// Le renderer reçoit ces valeurs par IPC (about:info) ; les textes traduits passent par i18n.
const path = require("path");
const pkg = require(path.join(__dirname, "..", "package.json"));

const NAME = "Billy Squad";
const DATA_DIR = "BillySquad"; // dossier de données (séparé d'une ancienne installation)
const publish = (pkg.build && pkg.build.publish) || {};
const REPO_URL = publish.owner && publish.repo ? `https://github.com/${publish.owner}/${publish.repo}` : "";

module.exports = { NAME, DATA_DIR, APP_ID: pkg.build && pkg.build.appId, LICENSE: pkg.license || "Apache-2.0", REPO_URL, VERSION_FALLBACK: pkg.version };
