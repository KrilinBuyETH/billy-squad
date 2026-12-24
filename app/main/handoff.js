// Passation d'un relais : écrite par l'agent dans le projet, lue une seule fois avec prudence, puis gardée hors du projet.
// Le dossier du projet est partagé : tout ce qui n'est pas un simple fichier à sa place est refusé.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MIN_CHARS = 40;          // en dessous, ce n'est pas une passation
const MAX_BYTES = 64 * 1024;
const KEEP = 7 * 86400000;     // les copies plus anciennes sont effacées

// Contenu du fichier s'il est récent, ordinaire et vraiment dans le projet ; sinon null.
function readNote(file, root, since) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const rel = path.relative(fs.realpathSync(root), fs.realpathSync(path.dirname(file)));
    if (rel !== path.relative(root, path.dirname(file))) return null; // un dossier du chemin est un lien
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1 || st.size > MAX_BYTES || st.mtimeMs < since) return null;
    const buffer = Buffer.alloc(MAX_BYTES + 1), size = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.toString("utf8", 0, size);
    return size <= MAX_BYTES && text.trim().length >= MIN_CHARS ? text : null;
  } catch (e) { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Copies trop anciennes effacées, au démarrage de Billy et à chaque nouvelle copie.
function purgeNotes(dataDir) {
  const root = path.join(dataDir, "passations");
  let names = [];
  try { names = fs.readdirSync(root); } catch (e) { return; } // aucune copie
  for (const old of names) {
    if (!/-[0-9a-f]{12}$/.test(old)) continue; // pas une de nos copies
    try { if (Date.now() - fs.lstatSync(path.join(root, old)).mtimeMs > KEEP) fs.rmSync(path.join(root, old), { recursive: true, force: true }); } catch (e) {}
  }
}

// Copie privée, un dossier par relais : le nouvel agent ne reçoit le droit de lire que celui-là.
function keepNote(dataDir, name, text) {
  const root = path.join(dataDir, "passations");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  purgeNotes(dataDir);
  const dir = path.join(root, `${name}-${crypto.randomBytes(6).toString("hex")}`), file = path.join(dir, "passation.md");
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(file, text, { mode: 0o600 });
  return { dir, file };
}

// L'original quitte le projet, sauf s'il a changé depuis la copie.
function dropOriginal(file, root, text) {
  try { if (readNote(file, root, 0) === text) fs.unlinkSync(file); } catch (e) { console.error("passation :", e.message); }
}

module.exports = { readNote, keepNote, dropOriginal, purgeNotes, MAX_BYTES };
