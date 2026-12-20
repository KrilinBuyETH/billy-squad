// Lecture d'un zip en mémoire. Rien n'est écrit ni exécuté ici : on rend les fichiers, l'appelant choisit.
"use strict";
const zlib = require("zlib");

const MAX_FILE = 2 * 1024 * 1024;

function entries(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("Archive illisible (ce n'est pas un zip).");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("Archive trop grosse (zip64 non géré).");

  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Archive abîmée.");
    const method = buf.readUInt16LE(p + 10);
    const packed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const skip = buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const mode = buf.readUInt32LE(p + 38) >>> 16;
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + skip;

    if (name.endsWith("/")) continue;
    if ((mode & 0xf000) === 0xa000) continue; // lien symbolique : ignoré
    out.push({
      name,
      size,
      read() {
        if (size > MAX_FILE) throw new Error("Fichier trop gros : " + name);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + packed);
        if (method === 0) return raw;
        if (method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE });
        throw new Error("Compression non gérée : " + name);
      },
    });
  }
  return out;
}

module.exports = { entries };
