// Textes visibles venant du processus principal (erreurs, messages affichés au joueur).
// Mêmes fichiers que l'interface : renderer/i18n/<langue>.json. Le français sert de repli.
// Les messages techniques et les journaux restent en l'état (non traduits).
"use strict";
const fs = require("fs");
const path = require("path");

const SUPPORTED = ["fr", "en"];
const DIR = path.join(__dirname, "..", "renderer", "i18n");
const cache = {};

function load(lang) {
  if (!SUPPORTED.includes(lang)) return {}; // le nom de langue ne sert jamais à construire un chemin sans contrôle
  if (!cache[lang]) {
    try { cache[lang] = JSON.parse(fs.readFileSync(path.join(DIR, lang + ".json"), "utf8")); } catch (e) { cache[lang] = {}; }
  }
  return cache[lang];
}

// getPrefs() renvoie { language } ; getLocale() la langue du système (ex. "en-US").
function createT(getPrefs, getLocale) {
  const current = () => {
    const choice = getPrefs().language;
    if (SUPPORTED.includes(choice)) return choice;
    const sys = String(getLocale() || "fr").slice(0, 2).toLowerCase();
    return SUPPORTED.includes(sys) ? sys : "fr";
  };
  // t("clé", { nom: valeur }) : remplace {nom}. Clé inconnue : la clé elle-même.
  return (key, vars) => {
    const lang = load(current());
    const fr = load("fr");
    let text = lang[key] !== undefined ? lang[key] : fr[key] !== undefined ? fr[key] : key;
    if (vars) for (const [k, v] of Object.entries(vars)) text = text.split("{" + k + "}").join(String(v));
    return text;
  };
}

// t partagé : les modules font require("./i18n").t ; main.js appelle init() au démarrage.
let shared = (key) => key;
function init(getPrefs, getLocale) { shared = createT(getPrefs, getLocale); return shared; }
const t = (key, vars) => shared(key, vars);
// tOr : texte traduit si la clé existe, sinon le texte d'origine
const tOr = (key, fallback) => { const v = shared(key); return v === key ? fallback : v; };

module.exports = { createT, init, t, tOr };
