// Clé de projet : le chemin du dossier, ou « sd:xxxxxx » pour un projet sans dossier (voir projects.js).
const path = require("path");
const isKey = (d) => typeof d === "string" && /^sd:[a-z0-9]{6,12}$/.test(d);
// forme comparable (minuscules) d'une clé de projet
const norm = (d) => (isKey(d) ? d : path.resolve(d).toLowerCase());
module.exports = { isKey, norm };
