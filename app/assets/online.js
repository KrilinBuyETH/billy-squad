// Sources gratuites SANS clé : Poly Haven, Iconify, packs Kenney. L'ajout passe par les outils de outils/.
"use strict";
const path = require("path");
const { spawn } = require("child_process");

const POLY = "https://api.polyhaven.com";
const ICON = "https://api.iconify.design";
const KENNEY = [
  { key: "interface-sounds", title: "Kenney – Interface Sounds (clics, boutons, confirmations)", repo: "Calinou/kenney-interface-sounds", page: "https://kenney.nl/assets/interface-sounds" },
  { key: "ui-audio", title: "Kenney – UI Audio (boutons, interrupteurs)", repo: "Loppansson/kenney-ui-audio-for-godot", page: "https://kenney.nl/assets/ui-audio" },
  { key: "impact-sounds", title: "Kenney – Impact Sounds (impacts, chocs)", repo: "Loppansson/kenney-impact-sounds-for-godot", page: "https://kenney.nl/assets/impact-sounds" },
];

async function getJson(url) {
  const r = await fetch(url, { headers: { "user-agent": "ClaudeSquad-assets/1.0" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("Le site a répondu " + r.status);
  return r.json();
}

function init({ ipcMain, assetsDir, toolsDir, rescan }) {
  const polyCache = {};

  async function search({ source, q }) {
    q = String(q || "").trim();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text) => words.every((w) => text.toLowerCase().includes(w));
    if (String(source).startsWith("polyhaven:")) {
      const type = source.split(":")[1];
      if (!["models", "textures", "hdris"].includes(type)) throw new Error("Type inconnu");
      const all = polyCache[type] || (polyCache[type] = await getJson(POLY + "/assets?type=" + type));
      return Object.entries(all)
        .filter(([id, a]) => matches([id, a.name, ...(a.tags || []), ...(a.categories || [])].join(" ")))
        .slice(0, 40).map(([id, a]) => ({
          key: id, title: a.name || id, licence: "CC0", sub: (a.categories || []).join(", "), page: "https://polyhaven.com/a/" + id,
          thumb: "https://cdn.polyhaven.com/asset_img/thumbs/" + encodeURIComponent(id) + ".png?width=256&height=256",
        }));
    }
    if (source === "icones") {
      const r = await getJson(ICON + "/search?query=" + encodeURIComponent(q || "star") + "&limit=48");
      return (r.icons || []).map((icon) => {
        const [prefix, name] = icon.split(":");
        const set = r.collections && r.collections[prefix];
        const licence = (set && set.license && (set.license.spdx || set.license.title)) || "?";
        return { key: icon, title: icon, licence, sub: (set && set.name) || prefix, icon: true, thumb: ICON + "/" + prefix + "/" + name + ".svg" };
      });
    }
    if (source === "kenney") {
      return KENNEY.filter((k) => matches(k.title)).map((k) => ({ key: k.key, title: k.title, licence: "CC0", sub: "Pack complet, sans conditions", page: k.page }));
    }
    throw new Error("Source pas disponible.");
  }

  function runTool(script, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(toolsDir, script), ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", SQUAD_ASSETS: assetsDir() }, cwd: assetsDir(), windowsHide: true,
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(out.trim().replace(/^ERREUR : /, "").slice(0, 300) || "Échec"))));
    });
  }

  async function add({ source, key }) {
    key = String(key || "");
    if (!key || key.startsWith("-")) throw new Error("Choix invalide.");
    let out;
    if (String(source).startsWith("polyhaven:")) out = await runTool("polyhaven.mjs", ["prendre", key]);
    else if (source === "icones") out = await runTool("icones.mjs", ["prendre", key]);
    else if (source === "kenney") {
      const k = KENNEY.find((x) => x.key === key);
      if (!k) throw new Error("Pack inconnu");
      out = await runTool("telecharger.mjs", ["https://github.com/" + k.repo + "/archive/HEAD.zip", "Sons", "kenney-" + k.key, "--source", "Kenney (" + k.page + ")", "--licence", "CC0"]);
    } else throw new Error("Source pas disponible.");
    await rescan();
    return out;
  }

  ipcMain.handle("online:search", (_e, o) => search(o || {}));
  ipcMain.handle("online:add", (_e, o) => add(o || {}));
}

module.exports = { init, KENNEY };
