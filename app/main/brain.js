// Graphe du cerveau : lit les notes .md du dossier _Cerveau (lecture seule) et en tire nœuds + liens [[...]].
// Rien n'est écrit dans le cerveau. Aucun réseau. Une note n'est lisible/ouvrable que si elle a été listée par scan().
"use strict";

const fs = require("fs");
const path = require("path");
const { tOr } = require("./i18n");
const { "errors.brain.unknown": unknownNote } = require("../renderer/i18n/fr.json");

const MAX_NOTES = 3000;
const MAX_BYTES = 512 * 1024;   // taille lue par note (le reste est ignoré pour les liens et l'aperçu)
const MAX_DEPTH = 8;
const SKIP = new Set(["node_modules", ".git", ".obsidian", ".trash"]);

const strip = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const posix = (p) => p.split(path.sep).join("/");

// [[cible]], [[cible|alias]], [[cible#titre]], [[dossier/cible]] ; ignore les blocs de code.
function linkTargets(text) {
  const out = [];
  const body = String(text).replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const re = /\[\[([^\[\]\n]+?)\]\]/g;
  let m;
  while ((m = re.exec(body))) {
    const target = m[1].split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
    if (target) out.push(target);
  }
  return out;
}

function walk(root, dir, depth, out) {
  if (depth > MAX_DEPTH || out.length >= MAX_NOTES) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of entries) {
    if (out.length >= MAX_NOTES) return;
    if (ent.isSymbolicLink()) continue;
    if (SKIP.has(ent.name) || ent.name.startsWith(".")) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(root, full, depth + 1, out);
    else if (ent.isFile() && /\.md$/i.test(ent.name)) out.push(full);
  }
}

function readHead(file) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(MAX_BYTES);
      const n = fs.readSync(fd, buf, 0, MAX_BYTES, 0);
      return buf.toString("utf8", 0, n);
    } finally { fs.closeSync(fd); }
  } catch (e) { return ""; }
}

// scan(dir) -> { dir, exists, nodes: [{ id, name, group, links, size }], links: [{ source, target }], missing }
// id = chemin relatif (sans .md, séparateur "/"). Une cible [[x]] se résout par chemin, sinon par nom unique ou premier nom trouvé.
function scan(dir) {
  const root = path.resolve(dir);
  const result = { dir: root, exists: false, nodes: [], links: [], missing: 0 };
  let st;
  try { st = fs.statSync(root); } catch (e) { return result; }
  if (!st.isDirectory()) return result;
  result.exists = true;

  const files = [];
  walk(root, root, 0, files);
  files.sort();
  const notes = files.map((file) => {
    const rel = posix(path.relative(root, file)).replace(/\.md$/i, "");
    const parts = rel.split("/");
    return { id: rel, name: parts[parts.length - 1], group: parts.length > 1 ? parts[0] : "", file, text: readHead(file) };
  });

  const byPath = new Map();
  const byName = new Map();
  for (const n of notes) {
    byPath.set(strip(n.id), n);
    const key = strip(n.name);
    if (!byName.has(key)) byName.set(key, n);
  }
  const resolve = (target) => {
    const key = strip(target.replace(/\\/g, "/").replace(/^\/+/, ""));
    if (byPath.has(key)) return byPath.get(key);
    const last = key.split("/").pop();
    if (key.includes("/")) {
      for (const [p, n] of byPath) if (p.endsWith("/" + key)) return n;
    }
    return byName.get(last) || null;
  };

  const seen = new Set();
  const degree = new Map(notes.map((n) => [n.id, 0]));
  for (const n of notes) {
    for (const target of linkTargets(n.text)) {
      const to = resolve(target);
      if (!to) { result.missing++; continue; }
      if (to.id === n.id) continue;
      const key = n.id + "\u0000" + to.id;
      if (seen.has(key)) continue;
      seen.add(key);
      result.links.push({ source: n.id, target: to.id });
      degree.set(n.id, degree.get(n.id) + 1);
      degree.set(to.id, degree.get(to.id) + 1);
    }
  }
  result.nodes = notes.map((n) => ({ id: n.id, name: n.name, group: n.group, links: degree.get(n.id), size: n.text.length }));
  return result;
}

// createBrain(dir) : scan() relit le disque à chaque appel ; read/open ne servent que les notes listées au dernier scan.
function createBrain(dir, shell) {
  let known = new Map(); // id -> chemin absolu
  const full = (id) => {
    const rel = String(id || "");
    if (!known.has(rel)) throw new Error(tOr("errors.brain.unknown", unknownNote));
    return known.get(rel);
  };
  return {
    dir,
    scan() {
      const result = scan(dir);
      known = new Map(result.nodes.map((n) => [n.id, path.join(result.dir, ...n.id.split("/")) + ".md"]));
      // le vrai nom de fichier peut avoir une extension en majuscules : on revérifie sur le disque
      for (const [id, p] of known) if (!fs.existsSync(p)) known.set(id, p.replace(/\.md$/, ".MD"));
      return result;
    },
    read(id) {
      const text = readHead(full(id));
      return text.length >= MAX_BYTES ? text + "\n…" : text;
    },
    async open(id) {
      const err = await shell.openPath(full(id));
      if (err) throw new Error(err);
      return true;
    },
  };
}

module.exports = { createBrain, scan, linkTargets, MAX_NOTES };
