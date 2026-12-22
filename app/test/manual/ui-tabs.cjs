"use strict";
// Essai réel de la vue Onglets : vraie interface, faux agents, données temporaires. Ne touche pas à Billy installé.
// Lancer depuis app/ : npx electron test/manual/ui-tabs.cjs [dossier-captures]
// UI_PART=lignes : seulement l'essai avec beaucoup d'onglets. Laisser la fenêtre au premier plan (perdre le focus annule un glisser).
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const APP = path.join(__dirname, "..", "..");
const shots = process.argv[2] && !process.argv[2].endsWith(".cjs") ? process.argv[2] : process.argv[3];
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "billy-ui-tabs-"));
app.setPath("userData", userData);

const DIR = "/Projet/Essai";
let run = 0, win = null;
let agents = [];
const prefs = { language: "fr", systemLocale: "fr", theme: "dark", viewMode: "grid", termFontSize: 13, menuHidden: [], notifications: true, checkUpdatesOnStartup: false };
const calls = { restart: 0, kill: 0, open: 0, resize: [], write: [] };
const agent = (name) => ({ id: `s${run}-${name}`, name, role: "dev", engine: "claude", projectDir: DIR, status: "ready", color: "#e8833a" });
const team = (names) => { run++; agents = names.map(agent); };
const emit = (channel, ...args) => win.webContents.send(channel, ...args);

const texts = (l) => JSON.parse(fs.readFileSync(path.join(APP, "renderer", "i18n", l + ".json"), "utf8"));
const answers = {
  "project:current": () => DIR,
  "roles:list": () => [{ id: "chef", label: "Chef" }, { id: "dev", label: "Dev" }],
  "engines:list": () => [{ id: "claude", label: "Claude", installed: true, color: "#c60" }, { id: "codex", label: "Codex", installed: true }],
  "agents:list": () => [], // les agents arrivent après le démarrage, comme lors d'une reprise
  "settings:get": () => prefs,
  "settings:set": (key, value) => { prefs[key] = value; emit("settings:changed", { ...prefs }); return prefs; },
  "i18n:load": (lang) => ({ fr: texts("fr"), lang: lang === "en" ? texts("en") : {} }),
  "agents:restart": () => { calls.restart++; }, "agents:open": () => { calls.open++; },
};
const channels = new Set([...fs.readFileSync(path.join(APP, "preload.js"), "utf8").matchAll(/call\("([^"]+)"\)/g)].map((m) => m[1]));
for (const c of channels) ipcMain.handle(c, (_e, ...args) => (answers[c] ? answers[c](...args) : []));
ipcMain.on("term:resize", (_e, ...a) => calls.resize.push(a));
ipcMain.on("term:write", (_e, id, data) => calls.write.push([id, data]));
ipcMain.on("term:kill", () => calls.kill++);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (code) => win.webContents.executeJavaScript(code);
const mouse = (type, x, y) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1, modifiers: type === "mouseMove" ? ["leftButtonDown"] : [] });
const key = async (keyCode, modifiers = []) => { for (const type of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers }); await wait(150); };
const click = async (p) => { mouse("mouseDown", p.x, p.y); mouse("mouseUp", p.x, p.y); await wait(350); };
const center = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, l: r.x }; })()`);
const tab = (name) => center(`#tabbar [data-id$="-${name}"]`);
const state = () => js(`({
  tabs: [...document.querySelectorAll("#tabbar .tab")].map((b) => b.dataset.id.replace(/^s\\d+-/, "")),
  on: document.querySelector("#tabbar .tab.on")?.dataset.id.replace(/^s\\d+-/, "") || null,
  mode: document.querySelector("#grid").classList.contains("tabs-mode") ? "tabs" : "grid",
  focus: [...tiles.values()].find((t) => t.el.contains(document.activeElement))?.name || null,
  focusTab: document.activeElement.dataset.id?.replace(/^s\\d+-/, "") || null,
  marker: !!document.querySelector("#tabbar .tab-marker:not([hidden])"),
  rects: Object.fromEntries([...tiles.values()].map((t) => [t.name, ["left", "top", "width", "height"].map((k) => t.el.style[k]).join(" ")])),
  dispo: localStorage.getItem("dispo:" + projectDir.toLowerCase()),
  fits: [...tiles.values()].filter((t) => t.el.offsetParent).every((t) => { const p = t.fit.proposeDimensions(); return p && p.cols === t.term.cols && p.rows === t.term.rows; }),
  dims: [...tiles.values()].filter((t) => t.el.offsetParent).map((t) => [t.name, t.fit.proposeDimensions(), t.term.cols, t.term.rows]),
  zoomTitle: document.querySelector(".zoom").title,
})`);
let failed = 0;
const check = (label, ok, info) => { if (!ok) failed++; console.log(Math.round(performance.now()) + " ms " + (ok ? "OK    " : "ECHEC ") + label + (ok ? "" : " " + JSON.stringify(info))); };
const eq = (label, a, b) => check(label, JSON.stringify(a) === JSON.stringify(b), { obtenu: a, attendu: b });
const shot = async (name) => { await wait(150); if (shots) fs.writeFileSync(path.join(shots, name + ".png"), (await win.webContents.capturePage()).toPNG()); };
async function load() {
  await win.loadFile(path.join(APP, "renderer", "index.html"));
  for (let i = 0; i < 50 && !(await js("!!window.squadReady")); i++) await wait(100);
  await wait(500);
  const problem = await js(`window.squadReady ? "" : "interface pas prête : " + document.querySelector("#error-text").textContent`);
  if (problem) throw new Error(problem);
  await js(`document.querySelectorAll("dialog[open]").forEach((d) => d.close()); document.querySelector("#error").hidden = true`);
  emit("agents:changed", agents);
  await wait(500);
}

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1300, height: 800, show: true, webPreferences: { preload: path.join(APP, "preload.js"), backgroundThrottling: false } });
  win.webContents.on("console-message", (e) => { if (e.level === "error") console.log("console :", e.message); });
  team(["chef", "dev", "web", "testeur"]);
  await load();
  const drag = async (name, to, then = "drop", toY = null) => {
    const from = await tab(name), y = toY ?? from.y;
    mouse("mouseDown", from.x, from.y);
    for (let i = 1; i <= 8; i++) { mouse("mouseMove", from.x + ((to - from.x) * i) / 8, from.y + ((y - from.y) * i) / 8); await wait(20); }
    if (then === "hold") return;
    if (then === "escape") await key("Escape");
    mouse("mouseUp", to, y); await wait(300);
  };
  let s = null;
  if (process.env.UI_PART !== "lignes") {
  s = await state();
  const before = s;
  eq("départ en grille", s.mode, "grid");
  check("infobulle en grille", s.zoomTitle.startsWith("Ouvrir en onglets"), s.zoomTitle);

  // 1. bouton agrandir
  await click(await js(`(() => { const r = [...tiles.values()].find((t) => t.name === "web").el.querySelector(".zoom").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  s = await state();
  eq("⤢ : vue Onglets, onglet et clavier sur web", [s.mode, s.on, s.focus], ["tabs", "web", "web"]);
  check("terminal ajusté", s.fits, s);
  eq("infobulle en onglets", s.zoomTitle, "Revenir à la grille");
  await shot("onglets");
  await click(await center(".tile.tab-on .zoom"));
  s = await state();
  eq("⤢ : retour grille, clavier sur web", [s.mode, s.focus], ["grid", "web"]);
  eq("disposition intacte", [s.rects, s.dispo], [before.rects, before.dispo]);
  check("terminaux ajustés", s.fits, s);
  await shot("grille");

  // 2. glisser
  await js("document.querySelector('#view-toggle').click()"); await wait(300);
  await click(await tab("dev"));
  s = await state(); eq("clic simple : change d'onglet", [s.on, s.focus, s.tabs], ["dev", "dev", ["chef", "dev", "web", "testeur"]]);
  const first = await tab("chef");
  await drag("testeur", (await tab("testeur")).x + 20, "hold");
  s = await state(); eq("pas de repère si l'ordre ne change pas", s.marker, false);
  mouse("mouseUp", 900, first.y); await wait(200);
  await drag("testeur", first.l + 5, "hold");
  s = await state(); check("repère visible pendant le glisser", s.marker, s); await shot("glisser");
  emit("agents:changed", agents = agents.map((a) => (a.name === "chef" ? { ...a, waiting: true } : a))); await wait(150);
  mouse("mouseUp", first.l + 5, first.y); await wait(300);
  s = await state(); eq("dépôt au début (malgré un changement d'état), onglet actif inchangé", [s.tabs, s.on, s.marker, s.focus], [["testeur", "chef", "dev", "web"], "dev", false, "dev"]);
  calls.write.length = 0;
  await drag("testeur", (await tab("web")).l + 200, "escape");
  s = await state(); eq("Échap annule", [s.tabs, s.on, s.marker], [["testeur", "chef", "dev", "web"], "dev", false]);
  check("Échap n'arrive pas au terminal", !calls.write.some(([, d]) => d === "\x1b"), calls.write);
  await click(await tab("chef")); s = await state(); eq("clic après annulation", s.on, "chef");

  // clavier
  await js(`document.querySelector('#tabbar [data-id$="-chef"]').focus()`);
  await key("Right", ["alt"]); await key("Right", ["alt"]); await key("Right", ["alt"]);
  s = await state(); eq("Alt+→ jusqu'au bout, focus gardé", [s.tabs, s.focusTab], [["testeur", "dev", "web", "chef"], "chef"]);
  eq("déplacement annoncé", await js(`document.querySelector("#tabs-status").textContent`), "@chef, position 4 sur 4");
  await key("Left", ["alt"]);
  s = await state(); eq("Alt+←", s.tabs, ["testeur", "dev", "chef", "web"]);
  eq("disposition des tuiles non touchée", s.dispo, before.dispo);

  // nouvel agent, redémarrage avec d'autres identifiants
  emit("agents:changed", agents = [agent("neuf"), ...agents]); await wait(400);
  s = await state(); eq("nouvel agent à la fin", s.tabs, ["testeur", "dev", "chef", "web", "neuf"]);
  const dispo = s.dispo;
  team(["chef", "dev", "neuf", "testeur", "web"]);
  await load();
  s = await state(); eq("ordre gardé après redémarrage", s.tabs, ["testeur", "dev", "chef", "web", "neuf"]);
  eq("disposition gardée après redémarrage", s.dispo, dispo);
  const old = agents; // relance : l'agent disparaît puis revient avec un autre identifiant
  emit("agents:changed", old.filter((a) => a.name !== "dev")); await wait(200);
  emit("agents:changed", agents = [...old.filter((a) => a.name !== "dev"), { ...old.find((a) => a.name === "dev"), id: "s9-dev" }]); await wait(300);
  s = await state(); eq("agent relancé : même place", s.tabs, ["testeur", "dev", "chef", "web", "neuf"]);
  await js(`document.dispatchEvent(new CustomEvent("squad:agent-removed", { detail: { dir: projectDir, name: "neuf" } }))`);
  eq("agent retiré : place oubliée", await js(`JSON.parse(localStorage.getItem("onglets:" + projectDir.toLowerCase()))`), ["testeur", "dev", "chef", "web"]);

  // langue : l'onglet actif reste
  await click(await tab("chef"));
  await js(`window.squad.settings.set("language", "en")`); await wait(500);
  s = await state(); eq("changement de langue : onglet et infobulle", [s.on, s.zoomTitle], ["chef", "Back to grid"]);
  } else prefs.viewMode = "tabs";

  // beaucoup d'onglets : plusieurs lignes, aucun débordement
  const LONG = "un-nom-vraiment-tres-long-qui-ne-tient-pas-dans-un-onglet-normal";
  const box = () => js(`(() => {
    const bar = document.querySelector("#tabbar"), tabs = [...bar.querySelectorAll(".tab")], r = bar.getBoundingClientRect(), g = grid.getBoundingClientRect(), m = document.querySelector("main").getBoundingClientRect();
    return { rows: new Set(tabs.map((b) => b.offsetTop)).size, gridTop: g.top - r.bottom, gridBottom: m.bottom - g.bottom, gridH: g.height,
      inside: tabs.every((b) => { const q = b.getBoundingClientRect(); return q.left >= r.left && q.right <= Math.min(r.right, innerWidth) && q.bottom <= r.bottom; }),
      overflow: [bar.scrollWidth - bar.clientWidth, bar.scrollHeight - bar.clientHeight, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth] };
  })()`);
  const fitsAll = (label, o, s) => check(label, o.inside && o.overflow.every((v) => v <= 0) && Math.abs(o.gridTop) < 1 && Math.abs(o.gridBottom) < 1 && s.fits, { o, dims: s.dims });
  await js(`localStorage.removeItem("onglets:" + projectDir.toLowerCase())`).catch(() => {});
  team(["chef", ...Array.from({ length: 18 }, (_, i) => "agent" + i), LONG]);
  await load();
  let o = await box(); s = await state();
  check("plusieurs lignes", o.rows > 1, o); fitsAll("large : tout visible, terminal ajusté", o, s); await shot("lignes-large");
  const cut = await js(`(() => { const b = document.querySelector('#tabbar [data-id$="-${LONG}"]'), n = b.querySelector(".tab-name"); return { cut: n.scrollWidth > n.clientWidth, title: b.title.includes("${LONG}"), dots: getComputedStyle(n).textOverflow }; })()`);
  eq("nom long coupé, complet en infobulle", cut, { cut: true, title: true, dots: "ellipsis" });
  // glisser de la ligne 1 à la ligne 2, avant le 2e onglet de cette ligne
  const target = await js(`(() => { const tabs = [...document.querySelectorAll("#tabbar .tab")], top = tabs[0].offsetTop; const i = tabs.findIndex((b) => b.offsetTop > top) + 1; const r = tabs[i].getBoundingClientRect(); return { name: tabs[i].dataset.id.replace(/^s\\d+-/, ""), x: r.left + 8, y: r.top + r.height / 2, top: tabs[i].offsetTop }; })()`);
  await drag("chef", target.x, "hold", target.y);
  s = await state(); const markTop = await js(`document.querySelector(".tab-marker").offsetTop`);
  eq("repère sur la bonne ligne", [s.marker, markTop], [true, target.top]); await shot("glisser-lignes");
  mouse("mouseUp", target.x, target.y); await wait(300);
  s = await state(); eq("déposé sur l'autre ligne", s.tabs.indexOf("chef"), s.tabs.indexOf(target.name) - 1);
  // clavier : revient sur la ligne du dessus
  await js(`document.querySelector('#tabbar [data-id$="-chef"]').focus()`);
  const row = () => js(`document.querySelector('#tabbar [data-id$="-chef"]').offsetTop`);
  const at = s.tabs.indexOf("chef"), rowBefore = await row();
  await key("Left", ["alt"]); await key("Left", ["alt"]);
  s = await state(); check("Alt+← passe à la ligne du dessus", s.tabs.indexOf("chef") === at - 2 && (await row()) < rowBefore && s.focusTab === "chef", s.tabs);
  // petite fenêtre (minimum de l'app : 900 x 600)
  const wide = o;
  win.setContentSize(900, 600); await wait(500);
  o = await box(); s = await state();
  check("petite fenêtre : plus de lignes", o.rows > wide.rows && o.gridH > 100, o); fitsAll("petite fenêtre : aucun débordement, terminal ajusté", o, s); await shot("lignes-petit");
  emit("agents:changed", agents = agents.slice(0, 3)); await wait(500);
  o = await box(); s = await state();
  eq("moins d'agents : une ligne", o.rows, 1); fitsAll("terminal réagrandi", o, s);
  eq("aucun agent ouvert, relancé ou tué", [calls.open, calls.restart, calls.kill], [0, 0, 0]);
  console.log(failed ? failed + " échec(s)" : "Tout est bon");
}).catch((e) => { failed++; console.error(e); }).finally(() => { win.destroy(); try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log("à effacer :", userData); } process.exit(failed ? 1 : 0); });
