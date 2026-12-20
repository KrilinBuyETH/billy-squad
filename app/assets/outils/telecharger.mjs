// Telecharge un fichier (ou un .zip) dans la bibliotheque d'assets, avec sa source et sa licence.
// Utilisation :
//   node outils-assets/telecharger.mjs <url> <collection> <nom> --source "Kenney" --licence "CC0" [--page <url>] [--auteur "Nom"]
// Exemple :
//   node outils-assets/telecharger.mjs https://exemple.com/pack.zip 3D arbres-kenney --source Kenney --licence CC0
// Collections : Roblox, UEFN, Verse, Web, 3D, Images, Sons, Polices
import path from "node:path";
import fs from "node:fs";
import { collection, fail, telecharger, extraire, ecrireSource, indexer, option, sur } from "./lib.mjs";

const args = process.argv.slice(2);
const source = option(args, "source", "");
const licence = option(args, "licence", "");
const page = option(args, "page", "");
const auteur = option(args, "auteur", "");
const [url, coll, nom] = args;
if (!url || !coll || !nom) fail('Utilisation : node outils-assets/telecharger.mjs <url> <collection> <nom> --source "..." --licence "..."');
if (!/^https?:\/\//i.test(url)) fail("L'adresse doit commencer par http:// ou https://");
if (!licence) console.warn("ATTENTION : aucune licence donnee (--licence). Elle sera notee « ? » : demande au joueur avant de publier.");

const dossier = path.join(collection(coll), sur(nom));
if (fs.existsSync(dossier)) fail("Ce nom existe deja dans la bibliotheque : " + dossier);
const fichier = sur(path.basename(new URL(url).pathname) || "fichier");
const brut = path.join(dossier, /\.[A-Za-z0-9]+$/.test(path.basename(new URL(url).pathname)) ? path.basename(new URL(url).pathname) : fichier);
await telecharger(url, brut);
if (/\.zip$/i.test(brut)) {
  if (!extraire(brut, dossier)) fail("Le zip est telecharge mais je n'ai pas pu l'extraire : " + brut);
  fs.rmSync(brut, { force: true });
}
ecrireSource(dossier, { source, licence, url: page || url, auteur });
const n = indexer(dossier, licence, source);
console.log("OK : " + n + " fichier(s) dans " + dossier);
console.log("Copie ceux que tu utilises dans ton projet, puis note-les dans assets/credits.md (source + licence).");
