// Leçons du cerveau : les agents écrivent (write_lesson) et cherchent (search_lessons) dans _Cerveau/Lecons.
// Garde-fous : écriture seulement sous <_Cerveau>/Lecons, jamais d'écrasement, secrets refusés,
// 1 leçon par minute et par agent, chemin jamais fourni par l'agent (seulement une catégorie nettoyée).
"use strict";

const fs = require("fs");
const path = require("path");

const MIN_GAP_MS = 60 * 1000;
const MAX_TITLE = 100, MAX_PROBLEM = 1500, MAX_SOLUTION = 2000, MAX_TAGS = 6;
const MAX_FILES = 2000, MAX_READ = 64 * 1024, MAX_RESULTS = 5;

const strip = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const slug = (s) => strip(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
const word = (s, max) => String(s || "").replace(/[\x00-\x1f]/g, " ").replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, max);

// motifs de secrets courants : clés d'API, jetons, mots de passe, clés privées, longues chaînes opaques
const SECRET = [
  /sk-[A-Za-z0-9_-]{16,}/, /gh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /AKIA[0-9A-Z]{12,}/,
  /AIza[0-9A-Za-z_-]{20,}/, /xox[abprs]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+\/-]{16,}/i, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\b(api[_ -]?key|secret|token|passw(or)?d|mot de passe|mdp)\b\s*[:=]\s*\S{6,}/i,
  /\b[A-Fa-f0-9]{32,}\b/, /\b[A-Za-z0-9+]{40,}={0,2}(?![A-Za-z0-9])/,
];
const hasSecret = (text) => SECRET.some((re) => re.test(text));

function createLessons(brainDir, { now = () => Date.now() } = {}) {
  const root = path.join(brainDir, "Lecons");
  const last = new Map(); // agent -> heure de sa dernière leçon

  function write(me, args = {}) {
    const title = String(args.title || "").replace(/\s+/g, " ").trim();
    const problem = String(args.problem || "").trim();
    const solution = String(args.solution || "").trim();
    if (!title || !problem || !solution) throw new Error("title, problem et solution sont obligatoires.");
    if (title.length > MAX_TITLE) throw new Error(`Titre trop long (${MAX_TITLE} car. max).`);
    if (problem.length > MAX_PROBLEM) throw new Error(`problem trop long (${MAX_PROBLEM} car. max).`);
    if (solution.length > MAX_SOLUTION) throw new Error(`solution trop long (${MAX_SOLUTION} car. max).`);
    const tags = (Array.isArray(args.tags) ? args.tags : String(args.tags || "").split(/[ ,]+/))
      .map((t) => slug(String(t).replace(/^#/, ""))).filter(Boolean).slice(0, MAX_TAGS);
    const all = [title, problem, solution, tags.join(" "), String(args.project || "")].join("\n");
    if (hasSecret(all)) throw new Error("Leçon refusée : elle ressemble à un secret (clé, jeton, mot de passe). Retire-le et réessaie.");
    const file = slug(title);
    if (!file) throw new Error("Titre inutilisable : utilise des lettres ou chiffres.");
    const category = word(args.category, 30) || "General";
    if (/^\.+$/.test(category)) throw new Error("Catégorie invalide.");

    const who = `${me.team}/${me.name}`;
    const t = now();
    if (last.has(who) && t - last.get(who) < MIN_GAP_MS) {
      throw new Error(`Une leçon par minute : réessaie dans ${Math.ceil((MIN_GAP_MS - (t - last.get(who))) / 1000)} s.`);
    }

    const dir = path.join(root, category);
    const target = path.join(dir, file + ".md");
    if (path.relative(root, target).split(path.sep).includes("..") || path.dirname(target) !== dir) throw new Error("Chemin refusé.");
    fs.mkdirSync(dir, { recursive: true });
    // ni lien symbolique ni sortie du dossier Lecons
    if (fs.lstatSync(dir).isSymbolicLink() || fs.lstatSync(root).isSymbolicLink()) throw new Error("Dossier refusé (lien symbolique).");
    const project = word(args.project, 40);
    const head = ["#lecon", ...tags.map((x) => "#" + x)].join(" ");
    const text = `# ${title}\nTags : ${head}   ·   ${project ? `Projet : ${project}   ·   ` : ""}Agent : @${me.name}\n\n**Problème :** ${problem}\n**Solution :** ${solution}\n\nCerveau : [[00-Accueil]]\n`;
    try { fs.writeFileSync(target, text, { encoding: "utf8", flag: "wx" }); } // wx : jamais d'écrasement
    catch (e) {
      if (e.code === "EEXIST") throw new Error(`Une leçon « ${category}/${file}.md » existe déjà : choisis un autre titre (ou précise-le). Cherche avec search_lessons.`);
      throw new Error("Écriture impossible : " + e.code);
    }
    last.set(who, t);
    return `Leçon enregistrée : Lecons/${category}/${file}.md`;
  }

  function files(dir, depth, out) {
    if (depth > 3 || out.length >= MAX_FILES) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of ents) {
      if (out.length >= MAX_FILES) return;
      if (ent.isSymbolicLink() || ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) files(full, depth + 1, out);
      else if (ent.isFile() && /\.md$/i.test(ent.name)) out.push(full);
    }
  }

  function search(args = {}) {
    const words = strip(args.query || "").split(/[^a-z0-9]+/).filter((w) => w.length > 1).slice(0, 8);
    if (!words.length) throw new Error("Donne un ou plusieurs mots à chercher.");
    const list = [];
    files(root, 0, list);
    if (!list.length) return "Aucune leçon.";
    const hits = [];
    for (const f of list) {
      let body;
      try {
        const fd = fs.openSync(f, "r");
        try { const buf = Buffer.alloc(MAX_READ); body = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, MAX_READ, 0)); } finally { fs.closeSync(fd); }
      } catch (e) { continue; }
      const rel = path.relative(root, f).split(path.sep).join("/");
      const title = (body.match(/^#\s+(.+)/m) || [, path.basename(f, ".md")])[1].trim();
      const head = strip(rel + " " + title), text = strip(body);
      let score = 0;
      for (const w of words) { if (head.includes(w)) score += 3; if (text.includes(w)) score += 1; }
      if (score) hits.push({ score, rel, title, body });
    }
    if (!hits.length) return "Aucune leçon trouvée.";
    hits.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));
    return hits.slice(0, MAX_RESULTS).map((h) => {
      const rest = h.body.replace(/^#.*\n/, "").replace(/^Tags :.*\n/m, "").replace(/\s+/g, " ").trim().slice(0, 400);
      return `${h.title}  [Lecons/${h.rel}]\n${rest}`;
    }).join("\n\n");
  }

  return { write, search, root };
}

module.exports = { createLessons, hasSecret };
