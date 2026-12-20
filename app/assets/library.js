// Bibliothèque d'assets commune à tous les projets (dossier _Assets) + dossiers liés depuis le PC.
// Elle fabrique un index lisible par les agents : _Assets/INDEX.md et _Assets/_index/*.txt
const fs = require("fs");
const path = require("path");

const COLLECTIONS = ["Roblox", "UEFN", "Verse", "Web", "3D", "Images", "Sons", "Polices"];
const KINDS = {
  "3d": ["glb", "gltf", "fbx", "obj", "rbxm", "rbxmx", "blend", "usd", "usdz", "uasset", "umap", "abc"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tga", "psd", "ico", "exr", "hdr"],
  audio: ["mp3", "ogg", "wav", "flac", "m4a", "aac"],
  font: ["ttf", "otf", "woff", "woff2"],
  verse: ["verse"],
  code: ["html", "htm", "css", "js", "mjs", "ts", "tsx", "jsx", "luau", "lua", "py", "json", "vue", "svelte"],
  doc: ["md", "txt", "pdf", "docx"],
};
const EXT_KIND = {};
for (const [k, exts] of Object.entries(KINDS)) for (const e of exts) EXT_KIND[e] = k;
const SKIP_DIRS = new Set(["node_modules", ".git", ".svn", "__pycache__", "Intermediate", "Saved", "DerivedDataCache", "Binaries"]);
const MAX_FILES = 150000;

function init({ ipcMain, dialog, shell, getWin, loadConfig, saveConfig, inherited, folderOf = (d) => d }) {
  const assetsDir = () => path.join(loadConfig().projectsRoot, "_Assets");
  const indexDir = () => path.join(assetsDir(), "_index");
  const sources = () => (loadConfig().assetSources || []);
  const cache = new Map(); // id -> { meta, rows }
  let scanning = null;

  function ensureAssets() {
    const dir = assetsDir();
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const c of COLLECTIONS) fs.mkdirSync(path.join(dir, c), { recursive: true });
      fs.mkdirSync(indexDir(), { recursive: true });
    } catch (e) {}
    return dir;
  }

  function readSourceMd(dir) {
    try {
      const t = fs.readFileSync(path.join(dir, "SOURCE.md"), "utf8");
      const pick = (re) => { const m = re.exec(t); return m ? m[1].trim() : ""; };
      return { licence: pick(/^\s*-?\s*\**Licence\**\s*:\s*(.+)$/im), source: pick(/^\s*-?\s*\**Source\**\s*:\s*(.+)$/im) };
    } catch (e) { return null; }
  }

  async function scanRoot(root, skipRootFiles) {
    const rows = [];
    const stack = [{ dir: root, rel: "", meta: { licence: "", source: "" } }];
    let seen = 0;
    while (stack.length && rows.length < MAX_FILES) {
      const { dir, rel, meta } = stack.pop();
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
      const own = readSourceMd(dir);
      const here = own ? { licence: own.licence || meta.licence, source: own.source || meta.source } : meta;
      for (const d of entries) {
        if (d.name.startsWith(".") || d.name.startsWith("_")) continue;
        const relPath = rel ? rel + "/" + d.name : d.name;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) stack.push({ dir: path.join(dir, d.name), rel: relPath, meta: here });
        } else if (d.isFile()) {
          if (skipRootFiles && !rel) continue;
          if (d.name === "SOURCE.md") continue;
          const ext = path.extname(d.name).slice(1).toLowerCase();
          const kind = EXT_KIND[ext];
          if (!kind) continue;
          let size = 0;
          try { size = fs.statSync(path.join(dir, d.name)).size; } catch (e) {}
          rows.push({ path: relPath, kind, size, licence: here.licence, source: here.source });
        }
        if (++seen % 1500 === 0) await new Promise((r) => setImmediate(r));
      }
    }
    return rows;
  }

  function allSources() {
    return [
      { id: "bibliotheque", name: "Ma bibliothèque", path: assetsDir(), collection: "(tous)", linked: false, skipRootFiles: true },
      ...sources().map((s) => ({ ...s, linked: true })),
    ];
  }

  function writeIndexFile(src, rows) {
    const lines = ["# Index : " + src.name + " | collection : " + src.collection + " | racine : " + src.path + " | fichiers : " + rows.length,
      "# chemin relatif | type | Ko | licence | source"];
    for (const r of rows) lines.push([r.path, r.kind, Math.max(1, Math.round(r.size / 1024)), r.licence || "?", r.source || ""].join(" | "));
    fs.mkdirSync(indexDir(), { recursive: true });
    fs.writeFileSync(path.join(indexDir(), src.id + ".txt"), lines.join("\n") + "\n", "utf8");
  }

  function writeIndexMd(list) {
    const dir = assetsDir();
    const total = list.reduce((n, s) => n + s.count, 0);
    const md = [
      "# Index de la bibliothèque d'assets",
      "",
      "_Fichier généré par Billy Squad : ne le modifie pas. " + total + " fichiers référencés._",
      "",
      "## Comment t'en servir",
      "1. Cherche avec ton outil de recherche (Grep) dans le dossier `" + indexDir() + "` : une ligne par fichier, `chemin | type | Ko | licence | source`.",
      "2. Le chemin complet = **racine** de la source (tableau ci-dessous) + chemin relatif.",
      "3. **Copie** le fichier choisi dans ton projet (ne le référence jamais depuis la bibliothèque) puis note-le dans `assets/credits.md` avec sa licence. Ne modifie jamais la bibliothèque.",
      "4. Rien d'adapté ? Cherche une source gratuite avec les outils `" + path.join(__dirname, "outils") + "`.",
      "",
      "## Sources",
      "",
      "| Source | Collection | Fichiers | Racine |",
      "|---|---|---|---|",
      ...list.map((s) => "| " + s.name + (s.linked ? " (dossier lié)" : "") + " | " + s.collection + " | " + s.count + " | `" + s.path + "` |"),
      "",
      "Types : `3d`, `image`, `audio`, `font`, `verse`, `code`, `doc`. Licence `?` = inconnue : demande au joueur avant de publier.",
      "",
    ];
    fs.writeFileSync(path.join(dir, "INDEX.md"), md.join("\n"), "utf8");
  }

  async function rescan(onlyId) {
    if (scanning) return scanning;
    scanning = (async () => {
      ensureAssets();
      const list = allSources();
      for (const s of list) {
        if (onlyId && s.id !== onlyId && cache.has(s.id)) continue;
        let rows = [];
        try { if (fs.existsSync(s.path)) rows = await scanRoot(s.path, !!s.skipRootFiles); } catch (e) {}
        cache.set(s.id, { meta: s, rows });
        try { writeIndexFile(s, rows); } catch (e) {}
      }
      for (const id of [...cache.keys()]) if (!list.some((s) => s.id === id)) { cache.delete(id); try { fs.rmSync(path.join(indexDir(), id + ".txt"), { force: true }); } catch (e) {} }
      try { writeIndexMd(list.map((s) => ({ ...s, count: (cache.get(s.id) || { rows: [] }).rows.length }))); } catch (e) {}
    })().finally(() => { scanning = null; });
    return scanning;
  }

  const info = () => ({
    path: assetsDir(),
    collections: COLLECTIONS,
    sources: allSources().map((s) => ({ id: s.id, name: s.name, path: s.path, collection: s.collection, linked: s.linked, inherited: !!s.inherited, count: (cache.get(s.id) || { rows: [] }).rows.length })),
    dirs: [assetsDir(), ...sources().map((s) => s.path)],
  });

  const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  function search({ q, kind, source }) {
    const words = norm(q || "").split(/[\s,]+/).filter(Boolean);
    const out = [];
    let total = 0;
    for (const [id, { meta, rows }] of cache) {
      if (source && source !== id) continue;
      for (const r of rows) {
        if (kind && r.kind !== kind) continue;
        if (words.length) { const hay = norm(r.path + " " + (r.source || "")); if (!words.every((w) => hay.includes(w))) continue; }
        total++;
        if (out.length < 200) out.push({ ...r, sourceId: id, sourceName: meta.name, collection: meta.collection, full: path.join(meta.path, r.path) });
      }
    }
    return { total, rows: out };
  }

  const roots = () => [assetsDir(), ...sources().map((s) => s.path)].map((p) => path.resolve(p));
  function insideRoots(p) {
    const full = path.resolve(String(p || ""));
    return roots().some((r) => (full + path.sep).startsWith(r + path.sep));
  }
  const uniqueDest = (dir, name) => {
    let dest = path.join(dir, name);
    let i = 2;
    const { name: base, ext } = path.parse(name);
    while (fs.existsSync(dest)) dest = path.join(dir, base + "-" + i++ + ext);
    return dest;
  };
  const cleanName = (s) => String(s || "").replace(/[^\p{L}\p{N}_ -]/gu, "").trim().slice(0, 60);

  ipcMain.handle("assets:info", async () => { ensureAssets(); if (!cache.size) await rescan(); return info(); });
  ipcMain.handle("assets:rescan", async () => { cache.clear(); await rescan(); return info(); });
  ipcMain.handle("assets:search", (_e, o) => search(o || {}));
  // Mesure un dossier sans bloquer l'application (s'arrête dès qu'il est "gros").
  async function measure(dir, maxFiles, maxBytes) {
    let files = 0, bytes = 0, big = false;
    const stack = [dir];
    let tick = 0;
    while (stack.length && !big) {
      const d = stack.pop();
      let list = [];
      try { list = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { continue; }
      for (const e of list) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) {
          files++;
          try { bytes += (await fs.promises.stat(full)).size; } catch (e2) {}
          if (files > maxFiles || bytes > maxBytes) { big = true; break; }
        }
        if (++tick % 500 === 0) await new Promise((r) => setImmediate(r));
      }
    }
    return { files, bytes, big };
  }
  ipcMain.handle("assets:import", async (_e, collection, folder) => {
    if (!COLLECTIONS.includes(collection)) throw new Error("Collection inconnue");
    const target = path.join(assetsDir(), collection);
    fs.mkdirSync(target, { recursive: true });
    const r = await dialog.showOpenDialog(getWin(), { title: folder ? "Choisis un dossier à importer" : "Choisis des fichiers à importer", properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"] });
    if (r.canceled || !r.filePaths.length) return { n: 0, errors: [] };
    // Un gros dossier (ex. ta base UEFN) copié en entier : très long et énorme sur le disque -> on propose de le LIER.
    for (const p of r.filePaths) {
      let st; try { st = fs.statSync(p); } catch (e) { continue; }
      if (!st.isDirectory()) continue;
      const m = await measure(p, 3000, 1.5 * 1024 ** 3);
      if (m.big) {
        const c = await dialog.showMessageBox(getWin(), {
          type: "question", buttons: ["Lier le dossier (recommandé)", "Copier quand même", "Annuler"], defaultId: 0, cancelId: 2,
          title: "Gros dossier",
          message: "« " + path.basename(p) + " » est très gros (plus de " + m.files.toLocaleString("fr-FR") + " fichiers ou 1,5 Go).",
          detail: "Le copier prendrait longtemps et doublerait l'espace disque. En le LIANT, il reste où il est et les agents peuvent quand même y chercher.",
        });
        if (c.response === 2) return { n: 0, errors: [] };
        if (c.response === 0) return { n: 0, errors: [], link: p };
      }
    }
    let n = 0;
    const errors = [];
    for (const p of r.filePaths) {
      const dest = uniqueDest(target, path.basename(p));
      try {
        await fs.promises.cp(p, dest, {
          recursive: true,
          filter: (src) => { const b = path.basename(src); return b !== "node_modules" && b !== ".git"; },
        });
        n++;
      } catch (e) { errors.push(path.basename(p) + " : " + (e.message || e).toString().slice(0, 120)); }
    }
    cache.clear(); await rescan();
    return { n, errors };
  });
  ipcMain.handle("assets:chooseDir", async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: "Choisis le dossier à lier (il reste où il est)", properties: ["openDirectory"] });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  });
  ipcMain.handle("assets:link", async (_e, { name, dir, collection }) => {
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error("Ce dossier n'existe pas.");
    const nm = cleanName(name) || path.basename(dir);
    const cfg = loadConfig();
    cfg.assetSources = cfg.assetSources || [];
    if (cfg.assetSources.some((s) => path.resolve(s.path) === path.resolve(dir))) throw new Error("Ce dossier est déjà lié.");
    let id = "lien-" + nm.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!id || cfg.assetSources.some((s) => s.id === id)) id += "-" + Date.now().toString(36);
    cfg.assetSources.push({ id, name: nm, path: dir, collection: COLLECTIONS.includes(collection) ? collection : "(libre)" });
    saveConfig(cfg);
    cache.clear(); await rescan();
    return info();
  });
  ipcMain.handle("assets:unlink", async (_e, id) => {
    if (inherited(id)) throw new Error("Ce dossier est lié par l'ancienne application : retire-le là-bas.");
    const cfg = loadConfig();
    cfg.assetSources = (cfg.assetSources || []).filter((s) => s.id !== id);
    saveConfig(cfg);
    cache.delete(id);
    await rescan();
    return info();
  });
  ipcMain.handle("assets:open", (_e, id) => {
    const s = allSources().find((x) => x.id === id) || allSources()[0];
    return shell.openPath(s.path);
  });
  ipcMain.handle("assets:reveal", (_e, p) => { if (insideRoots(p)) shell.showItemInFolder(path.resolve(p)); return true; });
  ipcMain.handle("assets:fileUrl", (_e, p) => (insideRoots(p) ? "file:///" + path.resolve(p).replace(/\\/g, "/").replace(/^\/+/, "") : null));

  // Copie un asset dans le projet et note sa source et sa licence.
  ipcMain.handle("assets:copy", async (_e, key, file) => {
    // projet sans dossier : la clé « sd: » devient son sous-dossier
    const projectDir = key && folderOf(key);
    if (!projectDir || !fs.existsSync(projectDir)) throw new Error("Choisis d'abord le dossier du projet.");
    if (!insideRoots(file) || !fs.existsSync(file)) throw new Error("Fichier hors de la bibliothèque.");
    if (!cache.size) await rescan();
    const full = path.resolve(file);
    let row = null;
    for (const { meta, rows } of cache.values()) row = row || rows.find((r) => path.resolve(meta.path, r.path) === full);
    const target = path.join(projectDir, "assets");
    fs.mkdirSync(target, { recursive: true });
    // un .gltf a besoin de ses textures : on prend son dossier entier
    const whole = path.extname(full).toLowerCase() === ".gltf" && !roots().includes(path.dirname(full));
    const source = whole ? path.dirname(full) : full;
    const dest = uniqueDest(target, path.basename(source));
    await fs.promises.cp(source, dest, { recursive: true });
    const credits = path.join(target, "credits.md");
    if (!fs.existsSync(credits)) fs.writeFileSync(credits, "# Crédits\n\nfichier | source | licence | origine\n", "utf8");
    const cell = (v) => String(v).replace(/[|\r\n]+/g, " ");
    const name = path.relative(target, whole ? path.join(dest, path.basename(full)) : dest).replace(/\\/g, "/");
    fs.appendFileSync(credits, [name, (row && row.source) || "?", (row && row.licence) || "?", full].map(cell).join(" | ") + "\n", "utf8");
    return { file: "assets/" + name, licence: (row && row.licence) || "?" };
  });

  return { ensureAssets, rescan, assetsDir, roots };
}

module.exports = { init, COLLECTIONS };
