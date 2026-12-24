// Comment on lance Claude Code et Codex (options vérifiées avec --help : claude 2.1.346, codex 0.175.0)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { t } = require("./i18n");

const HOME = os.homedir();
const IS_WIN = process.platform === "win32";

function findInPath(file) {
  const dirs = [path.join(HOME, ".local", "bin"), ...(process.env.PATH || process.env.Path || "").split(path.delimiter)];
  if (IS_WIN && process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm"));
  for (const d of dirs) {
    if (!d) continue;
    const full = path.join(d, file);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

// On lance les programmes directement (sans PowerShell) : quand l'agent quitte, la fenêtre s'arrête,
// et un message ne peut jamais être tapé par erreur dans un terminal Windows.
function findEngine(engine) {
  if (engine === "claude") {
    const exe = findInPath(IS_WIN ? "claude.exe" : "claude");
    return exe ? { file: exe, prefix: [] } : null;
  }
  if (!IS_WIN) {
    const exe = findInPath("codex");
    return exe ? { file: exe, prefix: [] } : null;
  }
  // Windows : « codex.cmd » (npm) abîme les arguments, on passe par node + codex.js
  const shim = findInPath("codex.cmd");
  const script = shim && path.join(path.dirname(shim), "node_modules", "@openai", "codex", "bin", "codex.js");
  const node = findInPath("node.exe");
  if (script && node && fs.existsSync(script)) return { file: node, prefix: [script] };
  const exe = findInPath("codex.exe");
  return exe ? { file: exe, prefix: [] } : null;
}

const findNode = () => findInPath(IS_WIN ? "node.exe" : "node");

function baseEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    // variables d'une session Claude parente (si l'appli est lancée depuis un agent)
    if (/^CLAUDECODE$|^CLAUDE_CODE_(?!GIT_BASH_PATH|OAUTH)/i.test(k)) continue;
    env[k] = v;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

// forme attendue par les règles d'autorisation de Claude : //c/Users/...
const claudePath = (p) => "//" + p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_m, d) => d.toLowerCase()).replace(/^\/+/, "");

function buildLaunch({ engine, name, title, instructions, readDir, sessionId, resumeId, fork, readDirs = [], extraEnv = {}, servers = [], busUrl, token, configDir, model = "", effort = "", codexRights = {}, deny = [], rappel = "", claudeQuotaFile = null, watchModel = false }, resolveEngine = findEngine) {
  const found = resolveEngine(engine);
  if (!found) {
    throw new Error(t(engine === "claude" ? "errors.launch.claudeMissing" : "errors.launch.codexMissing"));
  }
  const env = { ...baseEnv(), ...extraEnv };
  let args, cleanup = () => {}, sessionFile = null, modelFile = null;

  if (engine === "claude") {
    fs.mkdirSync(configDir, { recursive: true });
    const file = path.join(configDir, `mcp-${name}-${token.slice(0, 8)}.json`);
    const mcpServers = {};
    for (const s of servers) mcpServers[s.name] = { command: s.command, args: s.args };
    mcpServers.squad = { type: "http", url: busUrl, headers: { Authorization: "Bearer " + token } };
    fs.writeFileSync(file, JSON.stringify({ mcpServers }), { mode: 0o600 });
    // après un /clear, Claude change de conversation : un hook nous donne la nouvelle
    sessionFile = path.join(configDir, `session-${name}-${token.slice(0, 8)}.json`);
    const slash = (p) => p.replace(/\\/g, "/");
    const hook = { type: "command", command: `node "${slash(path.join(__dirname, "session-hook.js"))}" "${slash(sessionFile)}"` };
    cleanup = () => { fs.rmSync(file, { force: true }); fs.rmSync(sessionFile, { force: true }); };
    // règle de parole rappelée après /clear, /compact ou une reprise (rappel-hook.js lit ce fichier, ≤ 700 car.)
    const rappelFile = path.join(configDir, `rappel-${name}-${token.slice(0, 8)}.txt`);
    if (rappel) fs.writeFileSync(rappelFile, String(rappel).slice(0, 700));
    const rappelHook = { type: "command", command: `node "${slash(path.join(__dirname, "rappel-hook.js"))}" "${slash(rappelFile)}"` };
    const beforeCleanup = cleanup;
    cleanup = () => { beforeCleanup(); fs.rmSync(rappelFile, { force: true }); };
    const sessionSettings = { crossSessionInbound: "refuse", hooks: { SessionStart: [{ matcher: "clear", hooks: [hook, rappelHook] }, { matcher: "compact|resume", hooks: [rappelHook] }] } };
    if (watchModel) {
      // modèle et effort vraiment utilisés, notés par claude-statusline.js
      modelFile = path.join(configDir, `model-${name}-${token.slice(0, 8)}.json`);
      const withoutModel = cleanup;
      cleanup = () => { withoutModel(); fs.rmSync(modelFile, { force: true }); };
    }
    if (claudeQuotaFile || modelFile) {
      sessionSettings.statusLine = { type: "command", command: `node "${slash(path.join(__dirname, "claude-statusline.js"))}" "${slash(claudeQuotaFile || "")}"${modelFile ? ` "${slash(modelFile)}"` : ""}` };
    }
    args = [
      "--mcp-config", file,
      "--allowedTools", "mcp__squad",
      // lecture sans question des skills, de la bibliothèque et des dossiers liés
      // (accord du joueur ; --add-dir demanderait de faire confiance au dossier)
      ...[readDir, ...readDirs].filter(Boolean).map((d) => `Read(${claudePath(d)}/**)`),
      // la messagerie intégrée de Claude pourrait écrire à des sessions hors de l'équipe
      "--disallowedTools", "SendMessage", "ListAgents", ...deny,
      // et les autres sessions Claude du PC ne peuvent rien lui envoyer
      "--settings", JSON.stringify(sessionSettings),
      "--name", title || name,
      ...(model ? ["--model", model] : []),
      ...(effort ? ["--effort", effort] : []),
      // « fork » : reprend une ancienne conversation dans une copie, l'originale n'est pas touchée.
      // snapshot off : nos consignes d'équipe remplacent celles enregistrées à l'époque.
      ...(resumeId ? ["--resume", resumeId, "--system-prompt-snapshot", "off", ...(fork ? ["--fork-session", "--session-id", sessionId] : [])]
        : sessionId ? ["--session-id", sessionId] : []),
      "--append-system-prompt", instructions,
    ];
  } else {
    env.SQUAD_TOKEN = token;
    const set = (key, value) => ["-c", `${key}=${JSON.stringify(value)}`];
    args = [
      ...(resumeId ? ["resume", resumeId] : []),
      // sans le serveur partagé de Codex, sinon nos réglages et le jeton sont ignorés
      "--no-daemon",
      "--no-alt-screen",
      // sinon Codex ouvre sur « Mettre à jour ? » avec « oui » déjà sélectionné
      ...set("check_for_update_on_startup", false),
      ...set("mcp_servers.squad.url", busUrl),
      ...set("mcp_servers.squad.bearer_token_env_var", "SQUAD_TOKEN"),
      ...set("mcp_servers.squad.default_tools_approval_mode", "approve"),
      // laisse le temps au joueur de répondre à une demande de confirmation
      ...set("mcp_servers.squad.tool_timeout_sec", 600),
      ...set("developer_instructions", instructions),
      ...(model ? set("model", model) : []),
      ...(effort ? set("model_reasoning_effort", effort) : []),
      ...(codexRights.sandboxMode ? set("sandbox_mode", codexRights.sandboxMode) : []),
      ...(codexRights.approvalPolicy ? set("approval_policy", codexRights.approvalPolicy) : []),
      ...servers.flatMap((s) => [...set(`mcp_servers.${s.name}.command`, s.command), ...set(`mcp_servers.${s.name}.args`, s.args)]),
    ];
  }
  return { file: found.file, args: [...found.prefix, ...args], env, cleanup, sessionFile, modelFile };
}

module.exports = { buildLaunch, findEngine, findNode, baseEnv };
