// Liens cliqués dans un terminal. Le texte vient d'un programme : il n'est jamais fiable, tout est revérifié ici.
// - web : http et https seulement ;
// - dossier : ouvert dans l'explorateur ; fichier : montré dans son dossier, jamais lancé ;
// - texte différent de la cible, identifiant dans l'adresse ou chemin hors du projet : le joueur confirme d'abord ;
// - chemins réseau refusés avant tout accès au disque (Windows enverrait les identifiants du joueur au serveur).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_LENGTH = 4096, MAX_ITEMS = 64;
const NETWORK = /^[\\/]{2}/; // \\serveur, //serveur, \\?\, \\.\
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])[ .]*(\.|$)/i;

// confirm({ kind: "web" | "path", target, host, shown }) → Promise<boolean>
function createTerminalLinks({ shell, confirm = async () => false, baseOf = () => null, platform = process.platform, home = os.homedir(), hostname = os.hostname(), lstat = fs.promises.lstat, readlink = fs.promises.readlink }) {
  const win = platform === "win32";
  const P = win ? path.win32 : path.posix;

  // Contrôle sans disque : local, absolu, sans flux caché ni périphérique.
  const allowed = (p) => !NETWORK.test(p) && (win
    ? /^[a-z]:\\/i.test(p) && !p.slice(2).includes(":") && !p.split("\\").some((part) => DEVICE.test(part))
    : p.startsWith("/"));

  // Texte -> chemin absolu ; null si refusé. Aucun accès au disque.
  function toPath(text, base) {
    if (typeof text !== "string" || !text || text.length > MAX_LENGTH || /[\x00-\x1f\x7f]/.test(text)) return null;
    let p = text;
    if (/^file:/i.test(p)) {
      try {
        const url = new URL(p);
        if (url.host && ![String(hostname).toLowerCase(), "localhost"].includes(url.host.toLowerCase())) return null;
        if (/%2f|%5c/i.test(url.pathname)) return null;
        p = decodeURIComponent(url.pathname);
        if (win) p = p.replace(/^\/(?=[a-z]:)/i, "");
      } catch (e) { return null; }
    } else if (/^[a-z][a-z0-9+.-]+:/i.test(p)) return null; // autre protocole
    if (/[\x00-\x1f\x7f]/.test(p) || NETWORK.test(p)) return null;
    if (/^~(?=[\\/]|$)/.test(p)) p = P.join(home, p.slice(1));
    const full = win ? /^[a-z]:[\\/]/i.test(p) : p.startsWith("/");
    if (!full) {
      if (win && /^[a-z]:/i.test(p)) return null; // « C:dossier » : relatif au lecteur
      if (!base || !P.isAbsolute(base)) return null;
      p = P.resolve(base, p);
    }
    p = P.normalize(p);
    return allowed(p) ? p : null;
  }

  // Suit les liens un par un (un lien local peut mener à un serveur) : { path, dir } ou null.
  async function inspect(start) {
    let p = start;
    for (let hops = 0; hops < 20; hops++) {
      const root = P.parse(p).root;
      const parts = p.slice(root.length).split(P.sep).filter(Boolean);
      let current = root, next = null, stat = null;
      if (!parts.length) stat = await lstat(root);
      for (let i = 0; i < parts.length; i++) {
        const parent = current;
        current = P.join(current, parts[i]);
        stat = await lstat(current);
        if (!stat.isSymbolicLink()) continue;
        const target = (await readlink(current)).replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
        if (NETWORK.test(target)) return null;
        next = P.resolve(parent, target, ...parts.slice(i + 1));
        if (!allowed(next)) return null;
        break;
      }
      if (next) { p = next; continue; }
      if (stat.isDirectory()) return { path: current, dir: true };
      return stat.isFile() ? { path: current, dir: false } : null;
    }
    return null;
  }
  const find = async (p) => { try { return await inspect(p); } catch (e) { return null; } };

  // Pour souligner : "dir", "file" ou null pour chaque texte.
  async function resolve(id, texts) {
    if (!Array.isArray(texts)) return [];
    const base = baseOf(id), out = [];
    for (const text of texts.slice(0, MAX_ITEMS)) { // un par un : un lecteur lent n'occupe qu'une place
      const p = toPath(text, base), found = p && await find(p);
      out.push(found ? (found.dir ? "dir" : "file") : null);
    }
    return out;
  }

  // Dossier que le système lancerait au lieu de l'ouvrir : .app et autres paquets du Mac, dossier spécial « nom.{CLSID} ».
  async function launchable(dir) {
    const name = P.basename(dir);
    if (win) return /\.\{[0-9a-f-]+\}$/i.test(name);
    if (platform !== "darwin") return false;
    return !!P.extname(name) || !!(await find(P.join(dir, "Contents")));
  }

  let asking = false; // une seule question à la fois
  async function accepted(question) {
    if (asking) return false;
    asking = true;
    try { return (await confirm(question)) === true; } finally { asking = false; }
  }

  // Le texte affiché est-il bien cette adresse ? (protocole et « / » final facultatifs)
  function sameAddress(shown, url) {
    const text = String(shown || "").trim();
    if (!text || /\s/.test(text)) return false;
    try { return new URL(/^https?:\/\//i.test(text) ? text : url.protocol + "//" + text).href.replace(/\/$/, "") === url.href.replace(/\/$/, ""); } catch (e) { return false; }
  }

  // Emplacement réel (liens suivis) dans le dossier réel du projet ?
  async function inProject(target, base) {
    const root = base && P.isAbsolute(base) && await find(P.normalize(base));
    if (!root || !root.dir) return false;
    const rel = P.relative(root.path, target);
    return rel !== ".." && !rel.startsWith(".." + P.sep) && !P.isAbsolute(rel);
  }

  // shown : texte affiché dans le terminal. Renvoie { ok: true } ou { error: "blocked" | "missing" | "failed" | "cancelled" }.
  async function open(id, text, shown) {
    try {
      if (typeof text === "string" && /^https?:/i.test(text)) {
        if (text.length > MAX_LENGTH || /[\x00-\x20\x7f]/.test(text)) return { error: "blocked" };
        let url;
        try { url = new URL(text); } catch (e) { return { error: "blocked" }; }
        if (!["http:", "https:"].includes(url.protocol)) return { error: "blocked" };
        if ((url.username || url.password || !sameAddress(shown, url))
          && !(await accepted({ kind: "web", target: url.href, host: url.host, shown: String(shown || "").slice(0, 200) }))) return { error: "cancelled" };
        await shell.openExternal(url.href);
        return { ok: true };
      }
      const p = toPath(text, baseOf(id));
      if (!p) return { error: "blocked" };
      const found = await find(p);
      if (!found) return { error: "missing" };
      if (!(await inProject(found.path, baseOf(id)))) {
        if (!(await accepted({ kind: "path", target: found.path }))) return { error: "cancelled" };
        // le chemin a pu changer pendant la question
        const again = await find(p);
        if (!again || again.path !== found.path || again.dir !== found.dir) return { error: "missing" };
      }
      if (!found.dir || await launchable(found.path)) { shell.showItemInFolder(found.path); return { ok: true }; }
      // séparateur final : sans lui, Windows peut lancer « outil.exe » placé à côté du dossier « outil »
      const problem = await shell.openPath(found.path.endsWith(P.sep) ? found.path : found.path + P.sep);
      return problem ? { error: "failed" } : { ok: true };
    } catch (e) { return { error: "failed" }; }
  }

  return { toPath, resolve, open };
}

module.exports = { createTerminalLinks };
