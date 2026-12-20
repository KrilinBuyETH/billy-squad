// Poly Haven : modeles 3D, textures et HDRI gratuits (licence CC0). Aucune cle necessaire.
// Utilisation :
//   node outils-assets/polyhaven.mjs chercher <models|textures|hdris> [mots...]
//   node outils-assets/polyhaven.mjs prendre <identifiant> [--res 1k] [--format gltf|fbx|blend|usd]
// Les modeles vont dans la collection 3D, les textures et HDRI dans Images.
import path from "node:path";
import fs from "node:fs";
import { collection, fail, telecharger, ecrireSource, indexer, option, sur } from "./lib.mjs";

const API = process.env.POLYHAVEN_API || "https://api.polyhaven.com";
const args = process.argv.slice(2);
const cmd = args.shift();

async function api(chemin) {
  const r = await fetch(API + chemin, { headers: { "user-agent": "ClaudeSquad-assets/1.0" } });
  if (!r.ok) fail("Poly Haven a repondu " + r.status + " pour " + chemin);
  return r.json();
}

if (cmd === "chercher") {
  const type = args.shift();
  if (!["models", "textures", "hdris"].includes(type)) fail("Type attendu : models, textures ou hdris");
  const mots = args.map((m) => m.toLowerCase());
  const tous = await api("/assets?type=" + type);
  const res = Object.entries(tous).filter(([id, a]) => {
    const texte = [id, a.name, ...(a.tags || []), ...(a.categories || [])].join(" ").toLowerCase();
    return mots.every((m) => texte.includes(m));
  }).slice(0, 25);
  if (!res.length) console.log("Aucun resultat pour : " + mots.join(" "));
  for (const [id, a] of res) console.log(id + " | " + a.name + " | " + (a.categories || []).join(",") + " | max " + (a.max_resolution || "?"));
  console.log("\nPour en prendre un : node outils-assets/polyhaven.mjs prendre <identifiant>");
} else if (cmd === "prendre") {
  const id = args.shift();
  const res = option(args, "res", "1k");
  const format = option(args, "format", "gltf");
  if (!id) fail("Il manque l'identifiant (voir : chercher).");
  const info = await api("/info/" + encodeURIComponent(id));
  const fichiers = await api("/files/" + encodeURIComponent(id));
  const estHdri = !!fichiers.hdri && !fichiers[format];
  const coll = collection(estHdri || info.type === 1 ? "Images" : "3D");
  const dossier = path.join(coll, "polyhaven-" + sur(id));
  if (fs.existsSync(dossier)) fail("Deja dans la bibliotheque : " + dossier);
  let entree;
  if (estHdri) {
    const niveaux = fichiers.hdri;
    const r = niveaux[res] || niveaux[Object.keys(niveaux)[0]];
    entree = r.hdr || r.exr || Object.values(r).find((v) => v && v.url);
  } else {
    const parFormat = fichiers[format];
    if (!parFormat) fail("Format " + format + " indisponible. Formats : " + Object.keys(fichiers).join(", "));
    const r = parFormat[res] || parFormat[Object.keys(parFormat)[0]];
    entree = r[format] || Object.values(r).find((v) => v && v.url);
  }
  if (!entree || !entree.url) fail("Aucun fichier trouve pour " + id);
  await telecharger(entree.url, path.join(dossier, path.basename(new URL(entree.url).pathname)));
  for (const [rel, f] of Object.entries(entree.include || {})) {
    const dest = path.resolve(dossier, rel);
    if (!(dest + path.sep).startsWith(path.resolve(dossier) + path.sep)) continue; // on ne sort jamais du dossier
    await telecharger(f.url, dest);
  }
  ecrireSource(dossier, { source: "Poly Haven", licence: "CC0", url: "https://polyhaven.com/a/" + id, auteur: (info.authors && Object.keys(info.authors).join(", ")) || "", note: "Aucune attribution requise (CC0). Si tu utilises l'API de Poly Haven dans un outil, leur conditions demandent la mention « Powered by Poly Haven »." });
  const n = indexer(dossier, "CC0", "Poly Haven");
  console.log("OK : " + n + " fichier(s) dans " + dossier + " (Powered by Poly Haven)");
} else {
  fail("Commandes : chercher <models|textures|hdris> [mots] | prendre <id> [--res 1k] [--format gltf]");
}
