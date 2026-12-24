// Billy Squad — processus principal (fenêtre et pont avec l'interface)
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, nativeTheme, Notification, net, screen } = require("electron");
const path = require("path");
const fs = require("fs");

// Nom et données séparés : cette application tourne à côté de l'ancienne sans la toucher
const brand = require("./brand");
app.setName(brand.NAME);
app.setPath("userData", process.env.SQUAD2_DATA || path.join(app.getPath("appData"), brand.DATA_DIR));
app.setAppUserModelId(brand.APP_ID || brand.NAME);

require("./platform").prepareEnvironment(); // Mac : retrouver claude, codex, node…
const { createAgents } = require("./agents");
const { findEngine } = require("./launch");
const { ENGINES } = require("./roles");
const { createRoleCatalog } = require("./role-catalog");
const { createConnectors } = require("./connectors");
const { createServices } = require("./services");
const { safeDirs } = require("./library");
const { createSettings } = require("./settings");
const i18n = require("./i18n");
const { readJson, writeJson, notices, onDamaged } = require("./json-store");

let win = null;
const emit = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };
// fichiers de données illisibles : avis à l'interface (ceux d'avant l'ouverture de la fenêtre sont lus par data:notices)
onDamaged((notice) => emit("data:notice", notice));
ipcMain.handle("data:notices", () => notices());
const settings = createSettings(app.getPath("userData"));
const t = i18n.init(() => settings.prefs(), () => app.getLocale()); // textes visibles du main, à passer aux modules
const { createUpdater, updateMode, windowsPortable } = require("./updater");
const updaterMode = updateMode({
  isPackaged: app.isPackaged,
  platform: process.platform,
  portable: app.isPackaged && process.platform === "win32" && windowsPortable({
    exePath: app.getPath("exe"), portableEnv: process.env.PORTABLE_EXECUTABLE_DIR, exists: fs.existsSync,
  }),
});
const updater = createUpdater({
  mode: updaterMode,
  currentVersion: app.getVersion(),
  getAutoUpdater: () => require("electron-updater").autoUpdater,
  fetchLatest: async (url) => {
    const response = await net.fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: "application/vnd.github+json" } });
    if (!response.ok) throw new Error("GitHub release request failed");
    const release = await response.json();
    return release.tag_name;
  },
  ask: async (message, detail, action, params) => {
    if (!win || win.isDestroyed()) return false;
    const result = await dialog.showMessageBox(win, {
      type: "info", title: t("updates.title"), message: t(message, params), detail: t(detail, params),
      buttons: [t(action), t("updates.later")], defaultId: 1, cancelId: 1, noLink: true,
    });
    return result.response === 0;
  },
  openExternal: (url) => {
    if (new URL(url).protocol === "https:") return shell.openExternal(url);
  },
  notify: (state) => {
    emit("updater:changed", state);
    if (win && !win.isDestroyed()) win.setProgressBar(Number.isFinite(state.progress) ? state.progress / 100 : -1);
  },
});
ipcMain.handle("updater:check", () => updater.check());
ipcMain.handle("updater:status", () => updater.getStatus());
const roles = createRoleCatalog(app.getPath("userData"));
const connectors = createConnectors(app.getPath("userData"));
// bibliothèque partagée avec l'ancienne application (module app/assets/)
const assets = require("../assets").init({ ipcMain, dialog, shell, dataDir: app.getPath("userData"), getWin: () => win, folderOf: (d) => agents.folderOf(d) });
const library = { linked: () => assets.roots().length > 1, assetsDir: assets.assetsDir, toolsDir: assets.toolsDir, readDirs: () => safeDirs(assets.roots(), app.getPath("appData")) };
const services = createServices({
  dataDir: app.getPath("userData"),
  cipher: {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (text) => safeStorage.encryptString(text).toString("base64"),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data, "base64")),
  },
  confirmAddress: async ({ service, url }) => {
    if (!win) return false;
    win.show();
    const r = await dialog.showMessageBox(win, {
      type: "question", title: t("errors.dialog.addressTitle"), message: t("errors.dialog.addressMessage", { service, host: new URL(url).host }),
      detail: url + "\n\n" + t("errors.dialog.addressDetail"),
      buttons: [t("errors.dialog.addressNo"), t("errors.dialog.addressYes")], defaultId: 0, cancelId: 0, noLink: true,
    });
    return r.response === 1;
  },
  confirm: async ({ agent, service, method, url, body, tool }) => {
    if (!win) return false;
    win.show();
    const r = await dialog.showMessageBox(win, {
      type: "warning", title: t("errors.dialog.changeTitle"),
      message: t("errors.dialog.changeMessage", { agent, method, service }),
      detail: url + (body ? "\n\n" + body.slice(0, 1500) + (body.length > 1500 ? t("errors.dialog.bodyMore", { length: body.length }) : "") : ""),
      buttons: [t("errors.dialog.deny"), t("errors.dialog.allowOnce"), ...(tool ? [t("errors.dialog.allowTool")] : [])], defaultId: 0, cancelId: 0, noLink: true,
    });
    return r.response === 2 ? "always" : r.response === 1;
  },
});
const accounts = require("./accounts").createAccounts({ dataDir: app.getPath("userData"), emit, pty: require("node-pty"), findEngine: require("./launch").findEngine, baseEnv: require("./launch").baseEnv, inUse: (id) => agents.usesAccount(id), onLogin: (id) => modelLists.changed(id) });
// liens GitHub de référence : pré-remplis une seule fois avec ce que l app connaît déjà
// livré sans lien pré-rempli : le joueur ajoute les siens (le code d amorçage reste, désactivé)
const linkSeeds = () => {
  const out = [];
  if (!process.env.SQUAD2_SEED_LINKS) return out;
  for (const s of require("../skills").sources(app.getPath("userData"))) if (s.repo) out.push({ title: s.label || s.repo, url: "https://github.com/" + s.repo, note: "skills" + (s.domain ? " · " + s.domain : "") });
  for (const c of connectors.all()) if (c.url) out.push({ title: c.label || c.id, url: c.url, note: "connecteur MCP" });
  for (const k of require("../assets/online").KENNEY) out.push({ title: k.title, url: "https://github.com/" + k.repo, note: "bibliothèque d assets (sons)" });
  return out;
};
const links = require("./links").createLinks(app.getPath("userData"), linkSeeds);
// Un agent attend une action du joueur : notification système seulement si la fenêtre n'a pas le focus (pref notifications).
const alertPlayer = (pref, text) => ({ id, name, title }) => {
  if (settings.prefs()[pref] === false || !win || win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title: t("notify.title"), body: t(text, { name: title || "@" + name }) });
  n.on("click", () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); emit("agents:focus", id); });
  n.show();
};
const onAttention = alertPlayer("notifications", "notify.body");
const onFinished = alertPlayer("notifyDone", "notify.done"); // un agent a terminé ce que le joueur lui a demandé
const lessons = require("./lessons").createLessons(path.join(process.env.SQUAD_ROOT || path.join(app.getPath("documents"), "ClaudeSquad"), "_Cerveau"));
const modelLists = require("./model-lists").createModelLists({ dataDir: app.getPath("userData"), accounts, findEngine: require("./launch").findEngine, baseEnv: require("./launch").baseEnv });
const warming = { done: null }; // listes de modèles demandées au démarrage
const agents = createAgents({ modelLists, onAttention, onFinished, accounts, roles, settings, services, library, links, lessons, connectors, projectsRoot: process.env.SQUAD_ROOT || path.join(app.getPath("documents"), "ClaudeSquad"), configDir: path.join(app.getPath("userData"), "mcp"), dataDir: app.getPath("userData"), emit });
// recherche dans les conversations : lecture seule, sur cet ordinateur
const search = require("./search").createSearch({ scope: agents.searchScope, openAs: agents.openAs, emit });
for (const name of ["start", "cancel", "read", "close"]) ipcMain.handle("search:" + name, (e, ...args) => {
  if (!win || win.isDestroyed() || e.senderFrame !== win.webContents.mainFrame) throw new Error("refusé"); // seulement notre page
  return search[name](...args);
});
require("../skills/ipc").init({ ipcMain, dataDir: app.getPath("userData") });
// catalogue skills + MCP : une demande d agent passe toujours par une boite de confirmation du joueur
const catalog = require("./catalog").createCatalog({
  dataDir: app.getPath("userData"), skills: require("../skills"), connectors, roles,
  relaunch: (dir, role, note) => agents.relaunchWhenIdle(dir, role, note),
  confirm: async ({ agent, role, kind, label, desc, cmd, alerts, pending, reason, engines }) => {
    if (!win) return false;
    win.show();
    const codex = (engines || []).includes("codex");
    const detail = [
      desc, reason && t("errors.dialog.reason", { reason }),
      kind === "mcp" ? t("errors.dialog.mcpWarning", { cmd }) + (pending ? t("errors.dialog.mcpPending") : "") : "",
      alerts && alerts.length ? t("errors.dialog.alerts", { alerts: alerts.join(" ") }) : "",
      t("errors.dialog.relaunch") + (codex ? t("errors.dialog.codexResume") : ""),
    ].filter(Boolean).join("\n\n");
    const r = await dialog.showMessageBox(win, {
      type: "question", title: t("errors.dialog.toolTitle"),
      message: t("errors.dialog.toolMessage", { agent, label, role }), detail,
      buttons: [t("errors.dialog.deny"), t("errors.dialog.allow")], defaultId: 0, cancelId: 0, noLink: true,
    });
    return r.response === 1;
  },
});
agents.setCatalog(catalog);
ipcMain.handle("catalog:list", (_e, dir, role) => catalog.list(dir, role));
ipcMain.handle("catalog:addMcp", (_e, input) => connectors.addMcp(input));
ipcMain.handle("catalog:approveMcp", (_e, id, yes) => connectors.approve(id, !!yes));
ipcMain.handle("catalog:addSkillSource", (_e, input) => require("../skills").addSource(app.getPath("userData"), input));
ipcMain.handle("catalog:toggle", (_e, dir, role, kind, id, on) => catalog.toggle(dir, role, kind, id, on));
ipcMain.handle("catalog:presets", (_e, roleIds) => catalog.presets(roleIds));
ipcMain.handle("catalog:budget", (_e, dir, role) => catalog.budget(dir, role));
ipcMain.handle("catalog:remove", (_e, kind, id) => catalog.remove(kind, id));

const configFile = () => path.join(app.getPath("userData"), "config.json");
const readConfig = () => readJson(configFile(), {});
const writeConfig = (cfg) => writeJson(configFile(), cfg);

ipcMain.handle("project:current", () => {
  const p = readConfig().project;
  return p && fs.existsSync(p) ? p : null;
});
async function chooseProject() {
  const res = await dialog.showOpenDialog(win, { title: t("errors.dialog.pickFolder"), properties: ["openDirectory", "createDirectory"] });
  if (res.canceled) return null;
  writeConfig({ ...readConfig(), project: res.filePaths[0] });
  return res.filePaths[0];
}
ipcMain.handle("project:choose", chooseProject);
ipcMain.handle("projects:list", () => agents.projectList());
ipcMain.handle("projects:create", async () => {
  const dir = await chooseProject();
  if (!dir) return null;
  agents.touchProject(dir);
  return agents.projectList().find((p) => path.resolve(p.dir) === path.resolve(dir)) || null;
});
ipcMain.handle("projects:createNoFolder", (_e, name) => agents.createNoFolder(name));
ipcMain.handle("accounts:list", () => accounts.list());
ipcMain.handle("accounts:codexQuotas", () => accounts.codexQuotas());
ipcMain.handle("accounts:claudeQuotas", () => accounts.claudeQuotas());
ipcMain.handle("accounts:add", (_e, engine, label) => accounts.add(engine, label));
ipcMain.handle("accounts:remove", (_e, id) => accounts.remove(id));
ipcMain.handle("accounts:rename", (_e, id, label) => accounts.rename(id, label));
ipcMain.handle("accounts:login", (_e, id, size) => accounts.login(id, size));
// change le compte du projet ; renvoie les comptes du projet et les agents ouverts qui ne l'utilisent pas encore
ipcMain.handle("accounts:setProject", (_e, dir, engine, id) => ({ accounts: accounts.setProject(dir, engine, id), stale: agents.staleIn(dir) }));
ipcMain.handle("accounts:project", (_e, dir) => accounts.projectAccounts(dir));
// la liste de modèles du compte est lue avant tout lancement : un modèle non proposé est dit, pas découvert après
ipcMain.handle("accounts:setAgent", (_e, agentId, id, size) => agents.setAccountWhenReady(agentId, id, size));
ipcMain.handle("projects:resume", async (_e, dir, size) => {
  const result = await agents.resumeWhenReady(dir, size, Promise.race([warming.done, new Promise((r) => setTimeout(r, 8000))]));
  writeConfig({ ...readConfig(), project: dir });
  return result;
});
ipcMain.handle("projects:archive", (_e, dir) => agents.archiveProject(dir));
ipcMain.handle("projects:restore", (_e, dir) => agents.restoreProject(dir));
ipcMain.handle("projects:hide", (_e, dir) => agents.hideProject(dir));
ipcMain.handle("projects:archiveMember", (_e, dir, name, on) => agents.archiveMember(dir, name, on !== false));
ipcMain.handle("projects:forget", (_e, dir) => agents.forgetProject(dir));
ipcMain.handle("projects:rename", (_e, dir, value) => agents.renameProject(dir, value));
ipcMain.handle("agents:pause", (_e, id) => agents.pause(id));
ipcMain.handle("agents:resume", (_e, id, size) => agents.unpause(id, size));
ipcMain.handle("agents:stop", (_e, id) => agents.stopAgent(id));
ipcMain.handle("projects:pause", (_e, dir) => agents.pauseProject(dir));
ipcMain.handle("projects:stop", (_e, dir) => agents.stopProject(dir));
ipcMain.handle("agents:modelChoices", async (_e, role, engine, dir, accountId) => {
  await agents.listsFor(engine, accountId, dir);
  return agents.modelChoices(role, engine, dir, accountId);
});
ipcMain.handle("agents:modelInfo", async (_e, id) => {
  const a = agents.list().find((x) => x.id === id);
  if (a) await modelLists.ensure(a.account.id);
  return agents.modelInfo(id);
});
ipcMain.handle("agents:setModel", (_e, id, choice, force) => agents.setModel(id, choice, force === true));
ipcMain.handle("relay:list", () => agents.relay.list());
// écran « Mon équipe » : états, réponse à une question texte, équipes enregistrées
ipcMain.handle("team:status", () => agents.teamStatus());
ipcMain.handle("team:reply", (_e, agentId, questionId, text) => agents.reply(agentId, questionId, text));
for (const name of ["list", "readIssue", "save", "rename", "remove", "plan", "launch"]) ipcMain.handle("team:" + name, (_e, ...args) => agents.teams[name](...args));
for (const name of ["start", "full", "cancel", "dismiss"]) ipcMain.handle("relay:" + name, async (_e, agentId, accountId) => {
  if (accountId && accounts.get(accountId)) await modelLists.ensure(accountId);
  return agents.relay[name](agentId, accountId);
});
ipcMain.handle("agents:restart", (_e, id, size) => agents.restart(id, size));
ipcMain.handle("roles:list", () => roles.list());
// affichage seulement : titre/note des liens pré-remplis traduits s'ils sont encore ceux d'origine (links.json n'est jamais modifié)
const plain = (s) => String(s).replace(/['’]/g, " ");
const shownLink = (l) => {
  const out = { ...l };
  const k = require("../assets/online").KENNEY.find((x) => l.url === "https://github.com/" + x.repo);
  if (k && l.title === k.title) out.title = t("links.seed.kenney." + k.key);
  const c = connectors.all().find((x) => x.url && x.url === l.url && x.label === l.title);
  if (c) out.title = connectors.shown(c).label;
  const note = String(l.note || "");
  if (note === "skills" || note.startsWith("skills · ")) out.note = t("links.seed.skills") + note.slice("skills".length);
  else if (note === "connecteur MCP") out.note = t("links.seed.mcp");
  else if (plain(note) === plain("bibliothèque d assets (sons)")) out.note = t("links.seed.assets");
  return out;
};
ipcMain.handle("links:list", () => links.list().map(shownLink));
ipcMain.handle("links:add", (_e, v) => links.add(v));
ipcMain.handle("links:update", (_e, id, v) => links.update(id, v));
ipcMain.handle("links:remove", (_e, id) => links.remove(id));
// Graphe du cerveau (lecture seule) : dossier _Cerveau à côté des projets.
const brain = require("./brain").createBrain(path.join(process.env.SQUAD_ROOT || path.join(app.getPath("documents"), "ClaudeSquad"), "_Cerveau"), shell);
ipcMain.handle("brain:scan", () => brain.scan());
ipcMain.handle("brain:read", (_e, id) => brain.read(id));
ipcMain.handle("brain:open", (_e, id) => brain.open(id));
ipcMain.handle("roleEditor:save", (_e, role) => roles.save(role));
ipcMain.handle("roleEditor:remove", (_e, id) => roles.remove(id));
ipcMain.handle("roleEditor:tools", () => roles.tools());
// Vérification des outils (Node.js, Claude Code, Codex) : rien ne s'installe sans clic + confirmation
const tools = require("./tools").createTools({ findNode: require("./launch").findNode, findEngine });
ipcMain.handle("tools:check", () => tools.check());
ipcMain.handle("tools:install", async (_e, id) => {
  const cmd = tools.installCommand(id);
  if (!cmd || !win || win.isDestroyed()) throw new Error(t("tools.errorInstall"));
  const label = tools.check().find((x) => x.id === id).label;
  const ask = await dialog.showMessageBox(win, {
    type: "question", title: t("tools.requiredTitle"), message: t("tools.confirm", { name: label }), detail: t("tools.confirmDetail", { command: cmd.shown }),
    buttons: [t("tools.install"), t("pause.cancel")], defaultId: 1, cancelId: 1, noLink: true,
  });
  if (ask.response !== 0) return { id, cancelled: true, tools: tools.check() };
  return tools.install(id);
});
ipcMain.handle("tools:openNode", () => shell.openExternal("https://nodejs.org/"));
ipcMain.handle("engines:list", () => ENGINES.map((e) => ({ ...e, installed: !!findEngine(e.id) })));
ipcMain.handle("agents:open", (_e, opts) => agents.openWhenReady(opts));
ipcMain.handle("agents:list", () => agents.list());
ipcMain.handle("connectors:list", (_e, dir) => connectors.list(dir));
ipcMain.handle("connectors:restore", (_e, id) => connectors.restore(id));
ipcMain.handle("connectors:removed", () => connectors.removed());
ipcMain.handle("connectors:toggle", (_e, dir, id, on) => connectors.toggle(dir, id, on));
ipcMain.handle("services:list", (_e, dir) => services.list(dir));
ipcMain.handle("services:save", (_e, service) => services.save(service));
ipcMain.handle("services:toggle", (_e, dir, id, on) => services.toggle(dir, id, on));
ipcMain.handle("services:remove", (_e, id) => services.remove(id));
ipcMain.handle("services:untrust", (_e, id) => services.untrust(id));
ipcMain.handle("services:test", (_e, id) => services.test(id));
ipcMain.handle("usage:get", () => agents.usage());
// Réglages d'affichage : thème appliqué ici, langue et taille du texte appliquées par l'interface
const prefsNow = () => ({ ...settings.prefs(), systemLocale: app.getLocale() });
nativeTheme.themeSource = settings.prefs().theme;
// À propos : nom, version, licence, dépôt (lien fixe, jamais fourni par l'interface)
ipcMain.handle("about:info", () => ({ name: brand.NAME, version: app.getVersion() || brand.VERSION_FALLBACK, license: brand.LICENSE, repo: brand.REPO_URL }));
ipcMain.handle("about:openRepo", () => { if (/^https:\/\//.test(brand.REPO_URL)) return shell.openExternal(brand.REPO_URL); });
ipcMain.handle("settings:get", () => prefsNow());
ipcMain.handle("settings:set", (_e, key, value) => {
  settings.setPref(key, value);
  if (key === "theme") nativeTheme.themeSource = value;
  emit("settings:changed", prefsNow());
  return prefsNow();
});
// textes de l'interface : le français sert toujours de repli
ipcMain.handle("i18n:load", (_e, lang) => {
  const read = (l) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n", l + ".json"), "utf8")); } catch (e) { return {}; } };
  return { fr: read("fr"), lang: /^[a-z]{2}$/.test(lang) && lang !== "fr" ? read(lang) : {} };
});
ipcMain.handle("usage:getLimit", () => settings.limit());
ipcMain.handle("usage:setLimit", (_e, n) => settings.setLimit(n));
ipcMain.handle("models:list", () => settings.models());
// Réglages de rôle : communs à tous les projets, mais montrés avec les listes des comptes du projet ouvert.
const roleLists = async (dir) => {
  const [claude, codex] = await Promise.all(["claude", "codex"].map(async (engine) => { const { id } = accounts.resolve(engine, null, dir); await modelLists.ensure(id); return modelLists.get(engine, id); }));
  return { claude, codex };
};
ipcMain.handle("models:choices", async (_e, dir) => settings.modelCatalog(await roleLists(dir)));
const defaultRoleModel = (role, engine) => roles.find(role)?.model?.[engine] || "";
ipcMain.handle("models:set", async (_e, role, engine, model, dir) => settings.setModel(role, engine, model, defaultRoleModel(role, engine), (await roleLists(dir))[engine]));
ipcMain.handle("efforts:list", () => settings.efforts());
ipcMain.handle("efforts:choices", async (_e, dir) => settings.effortCatalog(await roleLists(dir)));
ipcMain.handle("efforts:set", async (_e, role, engine, effort, dir) => settings.setEffort(role, engine, effort, defaultRoleModel(role, engine), (await roleLists(dir))[engine]));
ipcMain.handle("codexRights:list", () => settings.codexRights());
ipcMain.handle("codexRights:set", (_e, role, key, value) => settings.setCodexRight(role, key, value));
// liens cliqués dans un terminal : chemins relatifs au dossier du projet de l'agent (terminal de connexion : aucun)
const terminalLinks = require("./terminal-links").createTerminalLinks({ shell, confirm: async ({ kind, target, host, shown }) => {
  if (!win) return false;
  const web = kind === "web";
  const r = await dialog.showMessageBox(win, {
    type: "warning", title: t("errors.dialog.linkTitle"),
    message: web ? t("errors.dialog.linkWeb", { host }) : t("errors.dialog.linkPath"),
    detail: (web && shown ? t("errors.dialog.linkShown", { shown }) + "\n" : "") + (target.length > 600 ? target.slice(0, 600) + "…" : target),
    buttons: [t("errors.dialog.linkCancel"), t("errors.dialog.linkOpen")], defaultId: 0, cancelId: 0, noLink: true,
  });
  return r.response === 1;
}, baseOf: (id) => {
  const agent = agents.list().find((a) => a.id === id);
  return agent ? agents.folderOf(agent.projectDir) : null;
} });
ipcMain.handle("term:resolveLinks", (_e, id, texts) => terminalLinks.resolve(id, texts));
ipcMain.handle("term:openLink", (_e, id, text, shown) => terminalLinks.open(id, text, shown));
ipcMain.on("term:write", (_e, id, data) => (accounts.isLogin(id) ? accounts.write(id, data) : agents.write(id, data)));
ipcMain.on("term:resize", (_e, id, cols, rows) => (accounts.isLogin(id) ? accounts.resize(id, cols, rows) : agents.resize(id, cols, rows)));
ipcMain.on("term:kill", (_e, id) => (accounts.isLogin(id) ? accounts.close(id) : agents.kill(id))); // ✕ : retiré aussi de l'équipe mémorisée

// Lecteur d'écran détecté par le système
ipcMain.handle("accessibility:get", () => app.isAccessibilitySupportEnabled());
app.on("accessibility-support-changed", (_e, enabled) => emit("accessibility:changed", !!enabled));

function createWindow() {
  // jamais plus grand que la zone de travail de l'écran où l'on se trouve (sinon le bord droit sort de l'écran)
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  win = new BrowserWindow({
    width: Math.min(1500, area.width), height: Math.min(920, area.height), minWidth: Math.min(900, area.width), minHeight: Math.min(600, area.height),
    title: brand.NAME, backgroundColor: "#16130f", autoHideMenuBar: true,
    ...(process.platform === "darwin" && {
      titleBarStyle: "hiddenInset", vibrancy: "sidebar", trafficLightPosition: { x: 16, y: 12 },
      transparent: true, backgroundColor: "#00000000",
    }),
    webPreferences: { preload: path.join(__dirname, "..", "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const page = path.join(__dirname, "..", "renderer", "index.html");
  if (fs.existsSync(page)) win.loadFile(page);
  else win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent("<h2 style='color:#eee;font-family:sans-serif'>" + brand.NAME + " : l'interface n'est pas encore là.</h2>"));
  // la fenêtre ne quitte jamais notre page ; les liens web s'ouvrent dans le navigateur
  require("./permissions").apply(win.webContents.session);
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.on("closed", () => { win = null; });
}

app.whenReady().then(async () => {
  await agents.start();
  createWindow();
  warming.done = modelLists.warm().catch((e) => console.error("modèles :", e.message));
  setTimeout(() => { if (settings.prefs().checkUpdatesOnStartup) updater.check(); }, 10000);
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => { search.close(); modelLists.stop(); agents.stop(); });
