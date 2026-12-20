// Vérification des outils au démarrage : Node.js, Claude Code, Codex CLI.
// Rien ne s'installe seul : le joueur clique « Installer », une confirmation montre la commande exacte.
// Commandes officielles (vérifiées le 2026-12-20) :
//   Claude Code : code.claude.com/docs/en/setup   — script PowerShell (Windows), curl | bash (Mac/Linux)
//   Codex CLI   : github.com/openai/codex README  — install.ps1 (Windows), install.sh (Mac/Linux)
// Pas de sudo, pas d'administrateur. Les identifiants de connexion ne sont jamais lus.
const { spawn, execFileSync } = require("child_process");

const TOOLS = {
  node: { label: "Node.js", url: "https://nodejs.org/", required: false },
  claude: { label: "Claude Code", required: true, login: true },
  codex: { label: "Codex CLI", required: true, login: true },
};

// Commande d'installation par outil et par plateforme : { file, args, shown } ; null = pas d'installation automatique.
function installCommand(id, platform) {
  const win = platform === "win32";
  if (id === "claude") {
    return win
      ? { file: "powershell.exe", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"], shown: "irm https://claude.ai/install.ps1 | iex" }
      : { file: "/bin/sh", args: ["-c", "curl -fsSL https://claude.ai/install.sh | bash"], shown: "curl -fsSL https://claude.ai/install.sh | bash" };
  }
  if (id === "codex") {
    return win
      ? { file: "powershell.exe", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://chatgpt.com/codex/install.ps1 | iex"], shown: "powershell -ExecutionPolicy ByPass -c \"irm https://chatgpt.com/codex/install.ps1 | iex\"" }
      : { file: "/bin/sh", args: ["-c", "curl -fsSL https://chatgpt.com/codex/install.sh | sh"], shown: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" };
  }
  return null; // Node.js : page de téléchargement, pas de commande
}

// Windows : un installeur ajoute son dossier au PATH utilisateur du registre, mais pas à celui de l'app déjà lancée.
// On relit ce PATH (lecture seule de HKCU\\Environment\\Path, aucun identifiant) et on l'ajoute au processus.
function refreshWindowsPath(read = readUserPath) {
  const extra = read();
  if (!extra.length) return false;
  const cur = (process.env.PATH || process.env.Path || "").split(";").filter(Boolean);
  const lower = new Set(cur.map((d) => d.toLowerCase()));
  const add = extra.filter((d) => !lower.has(d.toLowerCase()));
  if (!add.length) return false;
  process.env.PATH = [...cur, ...add].join(";");
  return true;
}
function readUserPath() {
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", "Path"], { timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).toString();
    const m = /Path\s+REG_(?:EXPAND_)?SZ\s+(.*)/i.exec(out);
    if (!m) return [];
    return m[1].trim().split(";").filter(Boolean).map((d) => d.replace(/%([^%]+)%/g, (_x, v) => process.env[v] || process.env[v.toUpperCase()] || ""));
  } catch (e) { return []; }
}

// findNode / findEngine : retournent un chemin ou null. run : lance une commande (remplaçable en test).
function createTools({ platform = process.platform, findNode, findEngine, run = defaultRun, timeoutMs = 10 * 60 * 1000, refreshPath = platform === "win32" ? refreshWindowsPath : () => false }) {
  let installing = null;

  function check() {
    return Object.keys(TOOLS).map((id) => {
      const meta = TOOLS[id];
      const found = id === "node" ? findNode() : findEngine(id);
      return {
        id, label: meta.label, required: meta.required, installed: !!found,
        canInstall: !!installCommand(id, platform), url: meta.url || null,
        command: (installCommand(id, platform) || {}).shown || null,
        needsLogin: !!meta.login,
      };
    });
  }

  // Le texte « command » est renvoyé pour la confirmation ; l'interface ne choisit jamais la commande.
  async function install(id) {
    if (!TOOLS[id]) throw new Error("unknown tool");
    const cmd = installCommand(id, platform);
    if (!cmd) throw new Error("no install command");
    if (installing) throw new Error("busy");
    installing = id;
    try {
      const result = await run(cmd, timeoutMs);
      if (result.code === 0) refreshPath(); // le nouvel outil est-il dans un dossier ajouté au PATH ?
      return { id, ok: result.code === 0, code: result.code, output: result.output, tools: check() };
    } finally {
      installing = null;
    }
  }
  return { check, install, installCommand: (id) => installCommand(id, platform), busy: () => installing };
}

function defaultRun(cmd, timeoutMs) {
  return new Promise((resolve) => {
    let output = "";
    let done = false;
    const finish = (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ code, output: output.slice(-2000) }); } };
    let child;
    try {
      child = spawn(cmd.file, cmd.args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    } catch (e) { return resolve({ code: -1, output: String(e.message || e) }); }
    const add = (b) => { output += b.toString(); if (output.length > 8000) output = output.slice(-4000); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", (e) => { output += String(e.message || e); finish(-1); });
    child.on("close", (code) => finish(code === null ? -1 : code));
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} output += "\n(timeout)"; finish(-1); }, timeoutMs);
  });
}

module.exports = { createTools, refreshWindowsPath, installCommand, TOOLS };
