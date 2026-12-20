// Projets mémorisés : pour chacun, son équipe et l'identifiant de conversation de chaque membre.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { isKey, norm } = require("./keys");
const { t } = require("./i18n");

function createProjects(dataDir) {
  const file = path.join(dataDir, "projects.json");
  const same = (a, b) => norm(a) === norm(b);

  // relu à chaque fois : une autre fenêtre de l'application peut l'avoir modifié
  function read() {
    try { const all = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(all) ? all : []; } catch (e) { return []; }
  }
  function write(all) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + ".tmp", JSON.stringify(all, null, 2));
    fs.renameSync(file + ".tmp", file); // jamais de fichier à moitié écrit
  }
  function change(dir, edit) {
    const all = read();
    let p = all.find((x) => same(x.dir, dir));
    // une clé « sd: » n'existe que par createNoFolder : jamais recréée ici
    if (!p && isKey(dir)) return { dir, members: [] };
    if (!p) all.push(p = { dir: path.resolve(dir), name: path.basename(path.resolve(dir)) || dir, lastUsed: 0, members: [] });
    edit(p);
    write(all);
    return p;
  }

  // Projet sans dossier : clé à lui, dossier de travail = dossier mère, fichiers dans <mère>\_SansDossier\<nom>
  function createNoFolder(name, root) {
    const clean = String(name || "").replace(/[\x00-\x1f]/g, " ").trim().slice(0, 60);
    if (!clean) throw new Error(t("errors.projects.nameMissing"));
    if (!root) throw new Error(t("errors.projects.rootMissing"));
    const all = read();
    // nom de dossier : sans caractère interdit sous Windows, sans point/espace final, sans nom réservé
    let base = clean.replace(/[<>:"\/\\|?*]/g, "-").replace(/[. ]+$/g, "").replace(/^\.+/, "").trim() || "projet";
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base += "-projet";
    const used = new Set(all.filter((x) => x.sub).map((x) => path.basename(x.sub).toLowerCase()));
    let folder = base;
    for (let n = 1; used.has(folder.toLowerCase()) || fs.existsSync(path.join(root, "_SansDossier", folder)); ) folder = `${base}-${++n}`;
    const sub = path.join(root, "_SansDossier", folder);
    fs.mkdirSync(sub, { recursive: true });
    const p = { dir: "sd:" + crypto.randomBytes(4).toString("hex"), name: clean, noFolder: true, workDir: root, sub, lastUsed: Date.now(), members: [] };
    write(all.concat(p));
    return p;
  }

  // Nom affiché (alias) : seulement l'affichage. Le dossier, les clés et les données ne changent pas.
  const aliasFile = path.join(dataDir, "project-aliases.json");
  const readAliases = () => {
    try { const v = JSON.parse(fs.readFileSync(aliasFile, "utf8")); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  };
  const alias = (dir) => readAliases()[norm(dir)] || "";
  function rename(dir, value) {
    const clean = String(value || "").replace(/[\x00-\x1f]/g, " ").trim().slice(0, 60);
    const all = readAliases();
    if (clean) all[norm(dir)] = clean; else delete all[norm(dir)];
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(aliasFile, JSON.stringify(all, null, 2));
    return clean;
  }
  const displayName = (dir) => alias(dir) || ((read().find((x) => same(x.dir, dir)) || {}).name) || path.basename(dir) || dir;

  return {
    createNoFolder,
    alias,
    rename,
    displayName,
    // visibles seulement : ni masqués, ni archivés
    all: () => read().filter((x) => !x.hidden && !x.archived).sort((a, b) => b.lastUsed - a.lastUsed),
    archivedList: () => read().filter((x) => x.archived && !x.hidden).sort((a, b) => b.lastUsed - a.lastUsed),
    // masqué ou archivé : le scan du dossier des projets ne doit pas les faire revenir
    hidden: (dir) => read().some((x) => (x.hidden || x.archived) && same(x.dir, dir)),
    // Archiver : équipe et conversations GARDÉES, seulement retiré de la liste. Restaurer : revient identique.
    archive: (dir) => change(dir, (p) => { p.archived = true; }),
    restore: (dir) => change(dir, (p) => { delete p.archived; delete p.hidden; }),
    // Masquer : retiré de la liste, conversations gardées (revient si on l'utilise de nouveau)
    hide: (dir) => change(dir, (p) => { p.hidden = true; }),
    // Archiver une conversation : la session (sessionId/threadId) reste dans members
    archiveMember: (dir, name, on) => change(dir, (p) => { for (const m of p.members) if (m.name === name) { if (on) m.archived = true; else delete m.archived; } }),
    get: (dir) => read().find((x) => same(x.dir, dir)) || null,
    touch: (dir) => change(dir, (p) => { p.lastUsed = Date.now(); delete p.hidden; }),
    // member = { name, role, engine, sessionId, threadId }
    remember: (dir, member) => change(dir, (p) => {
      p.lastUsed = Date.now();
      delete p.hidden;
      p.members = p.members.filter((m) => m.name !== member.name).concat(member);
    }),
    remove: (dir, name) => change(dir, (p) => { p.members = p.members.filter((m) => m.name !== name); }),
    usesAccount: (id) => read().some((p) => p.members.some((m) => m.account === id)),
    // Oublier : efface la mémoire de l équipe (conversations à reprendre perdues). Les fichiers du projet ne sont pas touchés.
    forget: (dir) => change(dir, (p) => { p.hidden = true; delete p.archived; p.members = []; }),
  };
}

module.exports = { createProjects };
