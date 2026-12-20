// Un seul endroit pour le nom du produit, la licence et le dépôt (dépôt : main/repo.js).
// Le renderer reçoit ces valeurs par IPC (about:info) ; les textes traduits passent par i18n.
const path = require("path");
const pkg = require(path.join(__dirname, "..", "package.json")); // name/version/license : présents dans l'application installée
const { REPOSITORY, APP_ID } = require("./repo");

const NAME = "Billy Squad";
const DATA_DIR = "BillySquad"; // dossier de données (séparé d'une ancienne installation)
const REPO_URL = REPOSITORY.owner && REPOSITORY.repo ? `https://github.com/${REPOSITORY.owner}/${REPOSITORY.repo}` : "";

module.exports = { NAME, DATA_DIR, APP_ID, LICENSE: pkg.license || "Apache-2.0", REPO_URL, VERSION_FALLBACK: pkg.version };
