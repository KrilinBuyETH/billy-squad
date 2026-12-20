// Genere une image avec Codex (OpenAI) en utilisant TON abonnement ChatGPT : aucune cle API.
// Claude ne sait pas dessiner d'images : cet outil passe par Codex pour ca.
// Prerequis (une seule fois) : installer Codex (npm install -g @openai/codex) puis se connecter (codex login).
// Utilisation :
//   node outils-assets/image-codex.mjs "<description de l'image>" <nom> [--collection Images] [--taille 1024x1024] [--fond transparent]
// Le resultat est range dans la bibliotheque : Images/<nom>/<nom>.png (avec un SOURCE.md).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { collection, fail, ecrireSource, indexer, option, sur } from "./lib.mjs";

const args = process.argv.slice(2);
const coll = option(args, "collection", "Images");
const taille = option(args, "taille", "");
const fond = option(args, "fond", "");
const [description, nom] = args;
if (!description || !nom) fail('Utilisation : node outils-assets/image-codex.mjs "<description>" <nom> [--collection Images] [--taille 1024x1024] [--fond transparent]');

const win = process.platform === "win32";
const essai = spawnSync("codex", ["--version"], { shell: win, encoding: "utf8" });
if (essai.status !== 0) fail("Codex n'est pas installe. Demande au joueur : bouton « Comptes » de l'application › Installer Codex.");
const st = spawnSync("codex", ["login", "status"], { shell: win, encoding: "utf8" });
const texte = String((st.stdout || "") + (st.stderr || ""));
if (st.status !== 0 || /not logged in/i.test(texte)) fail("Codex n'est pas connecte. Demande au joueur : bouton « Comptes » de l'application › Connecter Codex (compte ChatGPT).");

const dossier = path.join(collection(coll), sur(nom));
if (fs.existsSync(dossier)) fail("Ce nom existe deja dans la bibliotheque : " + dossier);

const travail = fs.mkdtempSync(path.join(os.tmpdir(), "squad-image-"));
const fichier = sur(nom) + ".png";
const debut = Date.now() - 2000;
const prompt = [
  "Use your built-in image generation tool to create one image.",
  "Description: " + description,
  taille ? "Size: " + taille + "." : "",
  fond ? "Background: " + fond + "." : "",
  "Then copy the generated image file into the current directory as ./" + fichier + " (PNG).",
  "Reply with the single word DONE when the file is in place. Do not create any other file.",
].filter(Boolean).join("\n");

console.log("Generation en cours avec Codex (cela peut prendre une a deux minutes)...");
const r = spawnSync("codex", ["exec", "-s", "workspace-write", "--skip-git-repo-check", "--ephemeral", "-"], {
  cwd: travail, input: prompt, shell: win, encoding: "utf8", timeout: 10 * 60 * 1000, maxBuffer: 50 * 1024 * 1024,
});

let trouve = path.join(travail, fichier);
if (!fs.existsSync(trouve)) {
  // Codex range ses images dans son propre dossier : on prend la plus recente creee pendant l'appel
  const base = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "generated_images");
  let meilleur = null;
  (function parcourir(d) {
    let liste = [];
    try { liste = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of liste) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (/\.(png|jpe?g|webp)$/i.test(e.name)) { const m = fs.statSync(p).mtimeMs; if (m >= debut && (!meilleur || m > meilleur.m)) meilleur = { p, m }; }
    }
  })(base);
  if (meilleur) trouve = meilleur.p;
}
if (!fs.existsSync(trouve)) {
  const fin = String((r.stdout || "") + (r.stderr || "")).trim().split(/\r?\n/).slice(-6).join("\n");
  fail("Aucune image n'a ete produite. Quota Codex atteint ou generation refusee ?\n" + fin);
}
fs.mkdirSync(dossier, { recursive: true });
const dest = path.join(dossier, fichier.replace(/\.png$/, "") + path.extname(trouve).toLowerCase().replace(".jpeg", ".jpg"));
fs.copyFileSync(trouve, dest);
fs.rmSync(travail, { recursive: true, force: true });
ecrireSource(dossier, {
  source: "Genere par IA (OpenAI, via Codex et le compte ChatGPT du joueur)",
  licence: "Genere par IA - droits d'usage selon les conditions d'OpenAI (a verifier avant publication)",
  note: "Description demandee : " + description,
});
indexer(dossier, "Genere par IA", "Codex");
console.log("OK : " + dest);
console.log("Regarde l'image avec ton outil de lecture d'images, puis copie-la dans ton projet et note-la dans assets/credits.md.");
