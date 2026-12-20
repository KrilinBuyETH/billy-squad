// Icones SVG gratuites (des milliers de jeux d'icones) via Iconify. Aucune cle necessaire.
// Utilisation :
//   node outils-assets/icones.mjs chercher <mots> [--set mdi] [--limite 24]
//   node outils-assets/icones.mjs prendre <jeu:nom> [--couleur "#ffffff"]
// ATTENTION : chaque jeu d'icones a SA licence (MIT, Apache, CC BY...). Elle est notee dans SOURCE.md.
import path from "node:path";
import fs from "node:fs";
import { collection, fail, ecrireSource, indexer, option, sur } from "./lib.mjs";

const API = process.env.ICONIFY_API || "https://api.iconify.design";
const args = process.argv.slice(2);
const cmd = args.shift();

async function json(chemin) {
  const r = await fetch(API + chemin, { headers: { "user-agent": "ClaudeSquad-assets/1.0" } });
  if (!r.ok) fail("Iconify a repondu " + r.status + " pour " + chemin);
  return r.json();
}
const licenceDe = (c) => (c && c.license ? (c.license.title || c.license.spdx || "?") + (c.license.spdx && c.license.title ? " (" + c.license.spdx + ")" : "") : "?");

if (cmd === "chercher") {
  const set = option(args, "set", "");
  const limite = Math.max(32, Number(option(args, "limite", "32")) || 32);
  const q = args.join(" ").trim();
  if (!q) fail("Donne des mots a chercher (en anglais de preference).");
  const r = await json("/search?query=" + encodeURIComponent(q) + "&limit=" + limite + (set ? "&prefix=" + encodeURIComponent(set) : ""));
  console.log(r.icons.length + " resultat(s) :");
  for (const ic of r.icons.slice(0, 40)) { const p = ic.split(":")[0]; console.log(ic + "   [" + licenceDe(r.collections && r.collections[p]) + "]"); }
  console.log("\nPour en prendre un : node outils-assets/icones.mjs prendre <jeu:nom>");
} else if (cmd === "prendre") {
  const couleur = option(args, "couleur", "");
  const [jeu, nom] = String(args[0] || "").split(":");
  if (!jeu || !nom) fail("Format attendu : jeu:nom (ex. mdi:home)");
  const svgUrl = API + "/" + encodeURIComponent(jeu) + "/" + encodeURIComponent(nom) + ".svg" + (couleur ? "?color=" + encodeURIComponent(couleur) : "");
  const r = await fetch(svgUrl, { headers: { "user-agent": "ClaudeSquad-assets/1.0" } });
  const svg = await r.text();
  if (!r.ok || !/<svg/i.test(svg)) fail("Icone introuvable : " + jeu + ":" + nom);
  let licence = "?";
  try { const s = await json("/search?query=" + encodeURIComponent(nom) + "&prefix=" + encodeURIComponent(jeu) + "&limit=32"); licence = licenceDe(s.collections && s.collections[jeu]); } catch (e) {}
  const dossier = path.join(collection("Web"), "icones", sur(jeu));
  fs.mkdirSync(dossier, { recursive: true });
  const fichier = path.join(dossier, sur(nom) + ".svg");
  fs.writeFileSync(fichier, svg, "utf8");
  ecrireSource(dossier, { source: "Iconify (jeu « " + jeu + " »)", licence, url: "https://icon-sets.iconify.design/" + jeu + "/", note: "La licence est celle du jeu d'icones. Si elle demande une attribution (CC BY...), cite l'auteur dans assets/credits.md." });
  indexer(dossier, licence, "Iconify " + jeu);
  console.log("OK : " + fichier + " | licence : " + licence);
} else {
  fail("Commandes : chercher <mots> [--set jeu] | prendre <jeu:nom>");
}
