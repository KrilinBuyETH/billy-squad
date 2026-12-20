// Petits outils communs aux scripts de la bibliotheque d'assets.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function racine() {
  const r = process.env.SQUAD_ASSETS || path.resolve(process.cwd(), "..", "_Assets");
  if (!fs.existsSync(r)) { console.error("ERREUR : bibliotheque introuvable (" + r + "). Lance l'application Billy Squad une fois."); process.exit(1); }
  return r;
}

export function fail(msg) { console.error("ERREUR : " + msg); process.exit(1); }

export function sur(nom) {
  return String(nom).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "asset";
}

export function collection(nom) {
  const r = racine();
  const trouve = fs.readdirSync(r, { withFileTypes: true }).find((d) => d.isDirectory() && !d.name.startsWith("_") && d.name.toLowerCase() === String(nom).toLowerCase());
  if (!trouve) fail("Collection inconnue : " + nom + ". Disponibles : " + fs.readdirSync(r, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name).join(", "));
  return path.join(r, trouve.name);
}

export async function telecharger(url, dest) {
  const r = await fetch(url, { headers: { "user-agent": "ClaudeSquad-assets/1.0" } });
  if (!r.ok) fail("Telechargement impossible (" + r.status + ") : " + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  return dest;
}

export function extraire(zip, dossier) {
  fs.mkdirSync(dossier, { recursive: true });
  const essais = process.platform === "win32"
    ? [["tar", ["-xf", zip, "-C", dossier]], ["powershell", ["-NoProfile", "-Command", "Expand-Archive -LiteralPath '" + zip.replace(/'/g, "''") + "' -DestinationPath '" + dossier.replace(/'/g, "''") + "' -Force"]]]
    : [["unzip", ["-o", "-q", zip, "-d", dossier]], ["tar", ["-xf", zip, "-C", dossier]]];
  for (const [cmd, args] of essais) {
    const r = spawnSync(cmd, args, { stdio: "ignore" });
    if (r.status === 0) return true;
  }
  return false;
}

export function ecrireSource(dossier, { source, licence, url, auteur, note }) {
  const lignes = ["# Source de cet asset", "", "- Source : " + (source || "?"), "- Licence : " + (licence || "?")];
  if (url) lignes.push("- Page : " + url);
  if (auteur) lignes.push("- Auteur : " + auteur);
  lignes.push("- Telecharge le : " + new Date().toISOString().slice(0, 10));
  if (note) lignes.push("", note);
  lignes.push("");
  fs.mkdirSync(dossier, { recursive: true });
  fs.writeFileSync(path.join(dossier, "SOURCE.md"), lignes.join("\n"), "utf8");
}

const TYPES = { "3d": "glb gltf fbx obj rbxm rbxmx blend usd usdz uasset", image: "png jpg jpeg gif webp svg bmp tga exr hdr", audio: "mp3 ogg wav flac m4a", font: "ttf otf woff woff2", verse: "verse" };
function genre(ext) { for (const [k, v] of Object.entries(TYPES)) if (v.split(" ").includes(ext)) return k; return null; }

// Ajoute les nouveaux fichiers a l'index tout de suite (l'application le refait en entier au prochain lancement)
export function indexer(dossier, licence, source) {
  const r = racine();
  const out = [];
  (function parcourir(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else {
        const g = genre(path.extname(e.name).slice(1).toLowerCase());
        if (g) out.push(path.relative(r, p).split(path.sep).join("/") + " | " + g + " | " + Math.max(1, Math.round(fs.statSync(p).size / 1024)) + " | " + (licence || "?") + " | " + (source || ""));
      }
    }
  })(dossier);
  try {
    fs.mkdirSync(path.join(r, "_index"), { recursive: true });
    fs.appendFileSync(path.join(r, "_index", "bibliotheque.txt"), out.join("\n") + (out.length ? "\n" : ""), "utf8");
  } catch (e) {}
  return out.length;
}

export function option(args, nom, defaut) {
  const i = args.indexOf("--" + nom);
  if (i < 0) return defaut;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}
export const _os = os;
