// Interface de Billy Squad. Tout passe par window.squad (voir app/README.md).
"use strict";

const $ = (id) => document.getElementById(id);
const grid = $("grid");
const tiles = new Map(); // id -> { el, term, fit, status, observer }
const early = new Map(); // sortie reçue avant que la case existe : id -> { data: [], exit }
const closed = new Set(); // ids fermés : on ignore leur sortie tardive
let projectDir = null;
let engines = [];
let roles = [];
let opening = false;

let langKey = "";
let termFontSize = 13; // réglage « taille du texte » (Paramètres)
// Un choix explicite prime sur la détection système. Conserver l'ancien réglage local.
const readerSetting = $("set-reader");
let detectedReader = false;
const savedReader = localStorage.getItem("squad.screenReader");
readerSetting.value = ["0", "1"].includes(savedReader) ? savedReader : "auto";
function readerEnabled() {
  return readerSetting.value === "auto" ? detectedReader : readerSetting.value === "1";
}
function updateReader() {
  for (const tile of tiles.values()) tile.term.options.screenReaderMode = readerEnabled();
}
readerSetting.onchange = () => {
  localStorage.setItem("squad.screenReader", readerSetting.value);
  updateReader();
};
const accessibility = window.squad.accessibility;
if (accessibility) {
  let changed = false;
  accessibility.onChange((enabled) => {
    changed = true;
    detectedReader = enabled;
    updateReader();
  });
  accessibility.get().then((enabled) => {
    if (changed) return;
    detectedReader = enabled;
    updateReader();
  }).catch(showError);
}

const statusText = (s) => (["starting", "ready", "paused", "exited"].includes(s) ? t("status." + s) : s);

// Erreur affichée : message d'abord, puis une action qui résout le problème et les détails techniques (volet fermé).
// err.guide = { kind: "agent", assistant, retry } vient des ouvertures d'agent ; un dossier absent est reconnu à son message.
function showError(err) {
  const raw = String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
  const g = (err && err.guide) || null;
  const actions = $("error-actions");
  actions.textContent = "";
  let text = raw, detail = "";
  const action = (label, run) => {
    const b = document.createElement("button");
    b.className = "btn small";
    b.textContent = label;
    b.onclick = () => { $("error").hidden = true; run(); };
    actions.append(b);
  };
  if (g && g.kind === "agent") {
    text = t("guide.agentError", { assistant: g.assistant });
    detail = raw;
    action(t("guide.retry"), g.retry);
  } else if ([t("errors.agents.folderGone"), t("errors.agents.chooseFolder")].includes(raw)) {
    text = t("guide.folderError");
    detail = raw;
    action(t("guide.otherFolder"), () => $("choose").click());
  }
  $("error-text").textContent = text;
  $("error-detail").textContent = detail;
  $("error-details").hidden = !detail;
  $("error-details").open = false;
  $("error").hidden = false;
}
$("error-close").onclick = () => { $("error").hidden = true; };

// Première raison applicable pour laquelle ouvrir une fenêtre est impossible ("" si possible).
// ids = [[rôle, assistant], …] ; le premier assistant manquant est nommé.
function openBlocker(pairs) {
  if (opening) return t("guide.busy");
  if (!projectDir) return t("guide.needProject");
  if (!roles.length || pairs.some(([role]) => role && !roles.some((r) => r.id === role))) return t("guide.needRole");
  if (pairs.some(([, id]) => !id)) return t("guide.needEngine");
  for (const [, id] of pairs) {
    const e = engines.find((x) => x.id === id);
    if (!e || e.installed === false) return t("guide.needInstall", { assistant: e ? e.label : id });
  }
  return "";
}
window.openBlocker = openBlocker;

function refreshButtons() {
  const open = openBlocker([[$("role").value, $("engine").value]]);
  const duo = openBlocker([["chef", "claude"], ["dev", "codex"]]);
  $("open").disabled = !!open;
  $("duo").disabled = !!duo;
  for (const [id, reason] of [["open-reason", open], ["duo-reason", duo]]) {
    $(id).textContent = reason;
    $(id).hidden = !reason;
  }
  if (window.guideRefresh) window.guideRefresh();
}

// Projet sans dossier : sa clé interne (« sd:… ») ne s'affiche jamais. projects.js remplit `projectInfo`.
const loginIds = new Set(); // terminaux de connexion de compte : pas de case
const projectInfo = new Map();
const noFolder = (dir) => !!(projectInfo.get(String(dir).toLowerCase()) || {}).noFolder || /^sd:/i.test(String(dir || ""));
function shown(dir) {
  if (!dir) return "";
  const info = projectInfo.get(String(dir).toLowerCase()) || {};
  if (info.alias) return info.alias;
  return noFolder(dir) ? info.name || t("project.folderless") : dir;
}

function setProject(dir) {
  projectDir = dir || null;
  $("project").textContent = projectDir ? (noFolder(projectDir) ? t("project.folderlessName", { name: shown(projectDir) }) : shown(projectDir)) : t("header.noFolder");
  $("project").title = projectDir && !noFolder(projectDir) ? projectDir : "";
  refreshButtons();
  layout();
}

// Seules les fenêtres du projet choisi sont affichées ; les autres continuent de tourner.
function layout() {
  let n = 0;
  for (const t of tiles.values()) {
    t.el.hidden = !!projectDir && t.dir.toLowerCase() !== projectDir.toLowerCase();
    if (!t.el.hidden) n++;
  }
  grid.style.setProperty("--cols", n <= 1 ? 1 : n <= 4 ? 2 : 3);
  $("home-project-step").hidden = !!projectDir;
  $("empty").hidden = n > 0;
  document.dispatchEvent(new Event("squad:view"));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Icône + mot : le mot disparaît dans les fenêtres étroites (l'infobulle reste).
function iconLabel(button, icon, word) {
  button.title = word;
  button.replaceChildren(icon, el("span", "word", " " + word));
}

function setStatus(tile, status) {
  tile.status.textContent = statusText(status);
  tile.status.className = "status " + status;
  tile.restart.hidden = status !== "exited";
  tile.state = status;
  tile.pause.hidden = !canPause() || status === "exited";
  if (status === "paused") iconLabel(tile.pause, "▶", t("agent.resume"));
  else iconLabel(tile.pause, "⏸", t("agent.pause"));
  tile.el.classList.toggle("paused", status === "paused");
}

function sendSize(id) {
  const tile = tiles.get(id);
  if (!tile || !tile.el.offsetParent) return; // case masquée : pas de mesure possible
  tile.fit.fit();
  window.squad.term.resize(id, tile.term.cols, tile.term.rows);
}

// Fenêtre active : celle qui a le clavier ou le dernier clic. Les autres s'estompent si plusieurs fenêtres sont ouvertes.
function setActiveTile(box) {
  for (const t of tiles.values()) t.el.classList.toggle("active", t.el === box);
  grid.classList.toggle("many", [...tiles.values()].filter((t) => !t.el.hidden).length > 1);
}

function createTile(agent) {
  const role = roles.find((r) => r.id === agent.role);
  const engine = engines.find((e) => e.id === agent.engine);

  const box = el("section", "tile");
  box.style.setProperty("--role", agent.color || (role && role.color) || "#e8833a");
  if (engine && engine.color) box.style.setProperty("--engine", engine.color);

  const tileName = agent.title || "@" + (agent.name || agent.role);
  box.setAttribute("aria-label", t("tile.label", { name: tileName }));
  const head = el("div", "tile-head");
  // titre fixe donné par le principal (ex. « chef thumbnails ») ; l'adresse @nom sert à la messagerie
  const name = el("span", "tile-name", agent.title || "@" + (agent.name || agent.role));
  name.title = "@" + (agent.name || agent.role);
  // libellé court à l'écran, nom complet dans l'infobulle et pour les lecteurs d'écran
  const engineName = (engine && engine.label) || agent.engine;
  const badge = el("span", "badge", agent.engine === "claude" ? "Claude" : engineName);
  badge.title = engineName;
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", engineName);
  const status = el("span", "status");
  const waitBadge = el("span", "wait-badge"); // visible seulement quand l'agent attend une action du joueur
  const usage = el("button", "usage");
  const restart = el("button", "btn small");
  restart.hidden = true;
  const pause = el("button", "btn small");
  pause.hidden = true;
  const zoom = el("button", "icon-btn zoom", "⤢");
  const stop = el("button", "btn small");
  stop.hidden = !window.squad.agents.stop;
  const close = el("button", "icon-btn", "✕");
  head.title = noFolder(agent.projectDir) ? "" : agent.projectDir || "";
  // les boutons restent groupés ; le compteur a sa propre ligne
  const buttons = el("span", "tile-buttons");
  const model = window.agentModel.create(agent.id); // modèle et effort (agent-model.js)
  buttons.append(model, restart, pause, stop, zoom, close);
  const grip = el("span", "tile-grip", "⠿");
  const focusHint = el("span", "term-focus-hint");
  head.append(grip, name, badge, status, waitBadge, focusHint, buttons, usage);

  const body = el("div", "term");
  box.append(head, body);
  grid.append(box);
  box.addEventListener("focusin", () => setActiveTile(box));
  box.addEventListener("pointerdown", () => setActiveTile(box), true);

  const term = new Terminal({
    fontFamily: "Cascadia Mono, Consolas, Menlo, monospace",
    fontSize: termFontSize,
    cursorBlink: true,
    scrollback: 5000,
    screenReaderMode: readerEnabled(),
    theme: { background: "#100e0b", foreground: "#f1e9df", cursor: "#f2a65a" },
  });
  const unbindTheme = bindTerminalTheme(term);
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(body);
  const unbindLinks = attachTerminalLinks(term, body, agent.id, close);
  if (term.textarea) term.textarea.setAttribute("aria-keyshortcuts", "F6 F7");
  term.onData((data) => window.squad.term.write(agent.id, data));
  term.attachCustomKeyEventHandler((e) => {
    // Avant les exceptions de plateforme, y compris au relâchement.
    if (e.key === "F6" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "keydown") {
        const tab = grid.classList.contains("tabs-mode") && $("tabbar").querySelector('[aria-selected="true"]');
        (tab || zoom).focus();
      }
      return false;
    }
    // Sur Mac, Cmd+C / Cmd+V passent par le menu : Ctrl+C et Ctrl+V vont au terminal.
    if (navigator.platform.startsWith("Mac")) return true;
    if (e.type !== "keydown" || !e.ctrlKey || e.altKey) return true;
    if (e.code === "KeyC" && term.hasSelection()) {
      e.preventDefault();
      navigator.clipboard.writeText(term.getSelection()).catch(showError);
      term.clearSelection();
      return false;
    }
    if (e.key.toLowerCase() === "v") return false; // laisse le collage normal du navigateur
    return true;
  });

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => sendSize(agent.id));
  });

  // textes qui changent avec la langue
  const relabel = () => {
    usage.title = t("agent.usageHint");
    restart.textContent = t("agent.restart");
    const inTabs = grid.classList.contains("tabs-mode");
    focusHint.textContent = t(inTabs ? "tile.focusTab" : "tile.focusControls");
    if (term.textarea) term.textarea.setAttribute("aria-label", t("tile.terminal", { name: tileName }) + ". " + focusHint.textContent);
    if (inTabs) iconLabel(zoom, "▦", t("view.grid"));
    else zoom.textContent = "⤢";
    zoom.title = t(inTabs ? "agent.zoomBackHint" : "agent.zoomHint");
    iconLabel(stop, "■", t("agent.stop"));
    stop.title = t("agent.stopHint");
    close.title = t("agent.removeHint");
    zoom.setAttribute("aria-label", (inTabs ? t("view.grid") : zoom.title) + " — " + tileName);
    if (inTabs) {
      zoom.removeAttribute("aria-keyshortcuts");
      zoom.removeAttribute("aria-description");
    } else {
      zoom.title += "\n" + t("grid.shortcuts");
      zoom.setAttribute("aria-description", t("grid.shortcuts"));
      zoom.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown");
    }
    stop.setAttribute("aria-label", t("agent.stop") + " — " + tileName);
    close.setAttribute("aria-label", t("agent.remove") + " — " + tileName);
    grip.title = t("agent.swapHint");
    waitBadge.textContent = "⚠ " + t("tile.waiting");
    window.agentModel.update(tile, tile.agent);
    if (tile.state) setStatus(tile, tile.state);
  };
  const tile = { el: box, name: agent.name || agent.role, dir: agent.projectDir || "", term, fit, status, usage, restart, pause, model, agent, observer, state: "", relabel, unbindTheme, unbindLinks };
  relabel();
  tiles.set(agent.id, tile);
  observer.observe(body);

  // Tuiles -> vue Onglets sur cette fenêtre ; Onglets -> retour aux tuiles (tabs.js).
  zoom.onclick = () => window.toggleTabs(agent.id);

  // Relance avec la même conversation.
  restart.onclick = () => guarded(async () => {
    const again = await window.squad.agents.restart(agent.id, { cols: term.cols, rows: term.rows });
    closed.delete(again.id);
    ensureTile(again);
    layout();
    sendSize(again.id);
  });

  pause.onclick = () => guarded(async () => {
    if (tile.state !== "paused") return window.squad.agents.pause(agent.id);
    term.reset(); // même id : la conversation reprise se redessine
    await window.squad.agents.resume(agent.id, { cols: term.cols, rows: term.rows });
    sendSize(agent.id);
  });

  const who = "@" + (agent.name || agent.role);
  stop.onclick = async () => {
    if (!(await confirmStop(t("agent.confirmStop", { who }), t("agent.stop")))) return;
    guarded(async () => { await window.squad.agents.stop(agent.id); removeTile(agent.id); });
  };

  close.onclick = async () => {
    if (!(await confirmStop(t("agent.confirmRemove", { who }), t("agent.remove")))) return;
    window.squad.term.kill(agent.id);
    removeTile(agent.id);
    document.dispatchEvent(new CustomEvent("squad:agent-removed", { detail: { dir: tile.dir, name: tile.name } }));
  };

  const pending = early.get(agent.id);
  early.delete(agent.id);
  if (pending) {
    for (const data of pending.data) term.write(data);
    if (pending.exit !== undefined) writeExit(tile, pending.exit);
  }
  return tile;
}

function focusAgent(id) {
  const tile = tiles.get(id);
  if (!tile) return;
  if (!projectDir || tile.dir.toLowerCase() !== projectDir.toLowerCase()) setProject(tile.dir);
  document.dispatchEvent(new CustomEvent("squad:focus-agent", { detail: id }));
  tile.el.scrollIntoView({ block: "nearest" });
  tile.term.focus();
}

function ensureTile(agent) {
  if (closed.has(agent.id)) return;
  const tile = tiles.get(agent.id) || createTile(agent);
  setStatus(tile, agent.status);
  tile.agent = agent;
  window.agentModel.update(tile, agent);
  tile.waiting = !!agent.waiting;
  tile.el.classList.toggle("waiting", tile.waiting);
}

function removeTile(id) {
  closed.add(id);
  early.delete(id);
  const tile = tiles.get(id);
  if (!tile) return;
  tile.observer.disconnect();
  tile.unbindTheme();
  tile.unbindLinks();
  tile.term.dispose();
  tile.el.remove();
  tiles.delete(id);
  layout();
}

function syncAgents(list) {
  const ids = new Set(list.map((a) => a.id));
  for (const a of list) if (a.status === "starting") closed.delete(a.id);
  for (const id of [...tiles.keys()]) if (!ids.has(id)) removeTile(id);
  for (const agent of list) ensureTile(agent);
  layout();
}

function pendingFor(id) {
  if (!early.has(id)) early.set(id, { data: [] });
  return early.get(id);
}

function writeExit(tile, code) {
  if (tile.state === "paused") return; // arrêt voulu par la pause
  tile.term.write("\r\n\x1b[90m" + t("agent.exitCode", { code }) + "\x1b[0m\r\n");
  setStatus(tile, "exited");
}

async function openAgent(role, engine, choice = null) {
  const agent = await window.squad.agents.open({ role, engine, projectDir, cols: 80, rows: 24, choice });
  closed.delete(agent.id);
  ensureTile(agent);
  layout();
  sendSize(agent.id);
  // Seule une ouverture demandée par le joueur doit activer le terminal.
  if (tiles.get(agent.id)?.el.hidden !== false) return;
  document.dispatchEvent(new CustomEvent("squad:focus-agent", { detail: agent.id }));
  if (!grid.classList.contains("tabs-mode")) tiles.get(agent.id).term.focus();
}

async function guarded(action) {
  opening = true;
  refreshButtons();
  $("error").hidden = true;
  try { await action(); } catch (e) { showError(e); }
  opening = false;
  refreshButtons();
  document.dispatchEvent(new Event("squad:view")); // réactive les boutons du menu
}

$("choose").onclick = async () => {
  try {
    const dir = await window.squad.project.choose();
    if (dir) setProject(dir);
  } catch (e) { showError(e); }
};
// Ouverture avec récupération : en cas d'échec, l'erreur propose de relancer seulement cette ouverture.
function openRecoverable(role, engine, choice = null) {
  return openAgent(role, engine, choice).then(() => { if (choice) window.agentModel.used(choice); }).catch((e) => {
    const eng = engines.find((x) => x.id === engine);
    e.guide = { kind: "agent", assistant: eng ? eng.label : engine, retry: () => guarded(() => openRecoverable(role, engine, choice)) };
    throw e;
  });
}
window.openRecoverable = openRecoverable;
$("open").onclick = () => guarded(() => openRecoverable($("role").value, $("engine").value, window.agentModel.next()));
$("duo").onclick = () => guarded(async () => {
  await openRecoverable("chef", "claude"); // si seul le dev échoue, le chef reste ouvert
  await openRecoverable("dev", "codex");
});
$("engine").onchange = refreshButtons;

async function start() {
  if (!window.squad) throw new Error(t("error.startup"));

  // Langue et taille du texte avant tout affichage ; les changements ultérieurs s'appliquent en direct.
  const applyPrefs = async (p) => {
    if (p.termFontSize !== termFontSize) {
      termFontSize = p.termFontSize;
      for (const [id, tile] of tiles) { tile.term.options.fontSize = termFontSize; sendSize(id); }
    }
    const key = p.language + "|" + p.systemLocale;
    if (langKey === key) return;
    langKey = key;
    await setLanguage(p.language, p.systemLocale);
  };
  await applyPrefs(await window.squad.settings.get());
  window.squad.settings.onChange((p) => applyPrefs(p).catch(showError));
  document.addEventListener("squad:lang", () => {
    setProject(projectDir);
    for (const tile of tiles.values()) tile.relabel();
    document.dispatchEvent(new Event("squad:view")); // menu des projets et boutons Pause
    for (const e of engines) {
      const o = [...$("engine").options].find((x) => x.value === e.id);
      if (o) o.text = e.installed === false ? t("header.engineUnavailable", { name: e.label }) : e.label;
    }
  });

  // Abonnements une seule fois, avant toute ouverture, pour ne perdre aucune ligne.
  window.squad.term.onData((id, data) => {
    if (closed.has(id) || loginIds.has(id)) return;
    const tile = tiles.get(id);
    if (tile) tile.term.write(data);
    else pendingFor(id).data.push(data);
  });
  window.squad.term.onExit((id, code) => {
    if (closed.has(id) || loginIds.has(id)) return;
    const tile = tiles.get(id);
    if (tile) writeExit(tile, code);
    else pendingFor(id).exit = code;
  });
  window.squad.messages.onMessage(({ from, to, text }) => {
    const line = "✉ @" + from + " → @" + to + " : " + text;
    $("activity").textContent = line;
    $("activity").title = line;
    $("activity").hidden = false;
  });

  // clic sur une notification système : on ramène l'agent au premier plan
  if (window.squad.agents.onFocus) window.squad.agents.onFocus(focusAgent);

  [roles, engines] = await Promise.all([window.squad.roles(), window.squad.engines()]);
  for (const r of roles) {
    const option = new Option(roleLabel(r), r.id);
    option.title = roleDesc(r);
    $("role").add(option);
  }
  for (const e of engines) {
    const option = new Option(e.installed === false ? t("header.engineUnavailable", { name: e.label }) : e.label, e.id);
    option.disabled = e.installed === false;
    $("engine").add(option);
  }
  const firstInstalled = engines.find((e) => e.installed !== false);
  if (firstInstalled) $("engine").value = firstInstalled.id;
  // après une installation d'outil : relire la liste et refaire le menu moteur (garde le choix s'il est encore possible)
  window.refreshEngines = async () => {
    engines = await window.squad.engines();
    const keep = $("engine").value;
    $("engine").length = 0;
    for (const e of engines) {
      const option = new Option(e.installed === false ? t("header.engineUnavailable", { name: e.label }) : e.label, e.id);
      option.disabled = e.installed === false;
      $("engine").add(option);
    }
    const ok = engines.find((e) => e.id === keep && e.installed !== false) || engines.find((e) => e.installed !== false);
    if (ok) $("engine").value = ok.id;
    if (window.guideRefresh) window.guideRefresh();
  };

  setProject(await window.squad.project.current());
  window.squad.agents.onChange(syncAgents);
  syncAgents(await window.squad.agents.list());
  window.squadReady = true;
  document.dispatchEvent(new Event("squad:ready"));
}

// Les agents déjà ouverts utilisent aussi les modules chargés après app.js (pause, onglets…).
document.addEventListener("DOMContentLoaded", () => start().catch(showError), { once: true });

// Un seul écran (Skills, Assets…) ouvert à la fois.
document.querySelector("header").addEventListener("click", (e) => {
  if (!e.target.closest("button[id$='-btn']")) return;
  for (const panel of document.querySelectorAll(".panel")) panel.hidden = true;
  $("service-key").value = "";
}, true);
