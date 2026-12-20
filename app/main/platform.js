// Ce qui change entre Windows et Mac.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

// Une application Mac lancée hors du Terminal reçoit un PATH presque vide : on reprend celui du shell
// et on ajoute les dossiers habituels (claude, codex, node, npx, uvx).
function prepareEnvironment() {
  if (process.platform !== "darwin") return;
  const home = os.homedir();
  let shellPath = "";
  try {
    const out = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "__SQ__%s__SQ__" "$PATH"'],
      { timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).toString();
    shellPath = (/__SQ__([\s\S]*?)__SQ__/.exec(out) || [])[1] || "";
  } catch (e) {}
  const extra = [".local/bin", ".claude/local", ".npm-global/bin", ".volta/bin", ".cargo/bin"].map((d) => path.join(home, d))
    .concat("/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin");
  process.env.PATH = [...new Set([...shellPath.split(":"), ...(process.env.PATH || "").split(":"), ...extra].filter(Boolean))].join(":");
  if (!process.env.LANG) process.env.LANG = "fr_FR.UTF-8"; // accents dans les terminaux
  // node-pty : ce petit programme arrive parfois sans le droit d'exécution (« posix_spawnp failed »)
  try {
    fs.chmodSync(path.join(path.dirname(require.resolve("node-pty/package.json")), "prebuilds", "darwin-" + process.arch, "spawn-helper"), 0o755);
  } catch (e) {}
}

// Ferme l'agent ET ce qu'il a lancé : pty.kill() seul peut laisser Codex ou un connecteur tourner.
function killTree(proc) {
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true }); } catch (e) {}
  } else if (proc.pid > 1) {
    const all = [proc.pid];
    try {
      const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="]).toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
      for (let i = 0; i < all.length; i++) for (const [pid, parent] of rows) if (parent === all[i] && !all.includes(pid)) all.push(pid);
    } catch (e) {}
    // le terminal est chef de son groupe : « -pid » vise aussi ceux dont le parent a déjà quitté
    for (const pid of [-proc.pid, ...all.reverse()]) { try { process.kill(pid, "SIGKILL"); } catch (e) {} }
  }
  try { proc.kill(); } catch (e) {}
}

module.exports = { prepareEnvironment, killTree };
