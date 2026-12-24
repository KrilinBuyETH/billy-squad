// Lecture et écriture des fichiers de données JSON, sans perte :
// - un fichier illisible (abîmé, verrouillé, mauvaise forme) est copié à côté dès sa lecture, et toujours avant d'être remplacé ;
// - l'écriture passe par un fichier temporaire puis un renommage : jamais de fichier à moitié écrit.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const unreadable = new Set(); // fichiers présents dont la dernière lecture a échoué
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// Windows bloque parfois un fichier un court instant (antivirus, autre lecteur) : quelques essais.
function retry(action) {
  for (let n = 0; ; n++) {
    try { return action(); }
    catch (e) {
      if (n >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

// Copie « <fichier>.illisible-<date>-<hasard> ». Le même contenu n'est copié qu'une fois, même après un redémarrage.
// Si la copie échoue, l'erreur remonte.
function backup(file) {
  let raw;
  try { raw = retry(() => fs.readFileSync(file)); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
  const dir = path.dirname(file), prefix = path.basename(file) + ".illisible-";
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(prefix)) continue;
    try { if (fs.readFileSync(path.join(dir, name)).equals(raw)) return path.join(dir, name); } catch (e) {}
  }
  const copy = `${file}.illisible-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
  return copy;
}

// Avis pour l'interface : { file, copy } ; copy = null si la copie a échoué. Un seul avis par fichier et par copie.
const damaged = new Map(); // fichier -> { raw, copy }
let listener = null;
const notices = () => [...damaged].map(([file, d]) => ({ file, copy: d.copy }));
const onDamaged = (fn) => { listener = fn; };

function keepDamaged(file, raw) {
  const last = damaged.get(file);
  if (last && last.copy && last.raw.equals(raw) && fs.existsSync(last.copy)) return;
  let copy = null;
  try { copy = backup(file); } catch (e) {} // nouvel essai à la prochaine lecture, et obligatoire avant d'écrire
  damaged.set(file, { raw, copy });
  if (listener && (!last || last.copy !== copy)) listener({ file, copy });
}

// valid(valeur) : forme attendue. Fichier absent ou illisible : fallback.
// Contenu abîmé : copié dès la lecture.
function readJson(file, fallback, valid = isObject) {
  let raw = null;
  try {
    raw = retry(() => fs.readFileSync(file));
    const value = JSON.parse(raw.toString("utf8"));
    if (!valid(value)) throw new Error("forme inattendue");
    unreadable.delete(file);
    return value;
  } catch (e) {
    if (e.code === "ENOENT") unreadable.delete(file); else unreadable.add(file);
    if (raw) keepDamaged(file, raw);
    return fallback;
  }
}

function writeJson(file, value, { mode } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!unreadable.has(file)) readJson(file, null, () => true); // abîmé depuis la dernière lecture ?
  if (unreadable.has(file)) backup(file); // copie sûre exigée avant de remplacer
  const tmp = `${file}.${process.pid}-${crypto.randomBytes(3).toString("hex")}.tmp`;
  try {
    const fd = fs.openSync(tmp, "wx", mode);
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    retry(() => fs.renameSync(tmp, file));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  unreadable.delete(file);
}

// Dernière lecture ratée ? { copy } : copie gardée, ou null si elle a échoué. Fichier lisible ou absent : null.
const problemOf = (file) => (unreadable.has(file) ? { copy: (damaged.get(file) || {}).copy || null } : null);

module.exports = { readJson, writeJson, notices, onDamaged, problemOf };
