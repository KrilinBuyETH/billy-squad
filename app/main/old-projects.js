// Les projets déjà présents dans Documents\ClaudeSquad. TOUT est en lecture seule.
const fs = require("fs");
const os = require("os");
const path = require("path");

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { return {}; } };
const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch (e) { return 0; } };

// squad.json du projet : type, et rôles propres (ex. jeu Roblox)
function squadOf(dir) {
  const s = readJson(path.join(dir, "squad.json"));
  const roles = (Array.isArray(s.roles) ? s.roles : []).filter((r) => r && /^[a-z0-9_-]{1,30}$/.test(r.id));
  return { type: s.type || "", label: s.label || "", icone: s.icone || "", roles };
}

function scan(root) {
  let list = [];
  try { list = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return []; }
  return list.filter((d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."))
    .map((d) => path.join(root, d.name))
    .filter((dir) => fs.existsSync(path.join(dir, "CLAUDE.md")));
}

function head(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(256 * 1024);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
  } finally { fs.closeSync(fd); }
}

// Quel rôle avait cette conversation ? (nom d'agent, ou « Tu es l'agent dev » envoyé au démarrage)
function roleOf(text) {
  for (const line of text.split("\n")) {
    let j;
    try { j = JSON.parse(line); } catch (e) { continue; }
    if (j.agentName) return String(j.agentName);
    if (j.type === "user" && j.message && !j.isMeta) {
      const c = j.message.content;
      const said = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => x.text || "").join(" ") : "";
      const m = /^\s*Tu es l'agent ([a-z0-9_-]+)/i.exec(said);
      if (m) return m[1].toLowerCase();
    }
  }
  return null;
}

// La dernière conversation Claude de chaque rôle : [{ name, role, engine, sessionId, imported, at }]
function claudeMembers(dir) {
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  const folder = path.join(home, "projects", path.resolve(dir).replace(/[^a-zA-Z0-9]/g, "-"));
  let files = [];
  try { files = fs.readdirSync(folder).filter((f) => /^[0-9a-f-]{36}\.jsonl$/i.test(f)); } catch (e) { return []; }
  const byRole = new Map();
  for (const f of files.map((f) => ({ f, at: mtime(path.join(folder, f)) })).sort((a, b) => b.at - a.at).slice(0, 200)) {
    let role = null;
    try { role = roleOf(head(path.join(folder, f.f))); } catch (e) {}
    if (!role || byRole.has(role) || !/^[a-z0-9_-]{1,30}$/.test(role)) continue;
    byRole.set(role, { name: role, role, engine: "claude", sessionId: f.f.slice(0, -6), imported: true, at: f.at });
  }
  return [...byRole.values()].sort((a, b) => (a.role === "chef" ? -1 : b.role === "chef" ? 1 : a.role.localeCompare(b.role)));
}

module.exports = { scan, squadOf, claudeMembers, mtime };
