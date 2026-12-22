"use strict";
// Essai réel de la grille : colonnes selon la largeur, déplacement et redimensionnement au clavier : vraie interface, faux agents, données temporaires. Ne touche pas à Billy installé.
// Lancer depuis app/ : npx electron test/manual/ui-grid.cjs [dossier-captures]
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const APP = path.join(__dirname, "..", "..");
const shots = process.argv[2] && !process.argv[2].endsWith(".cjs") ? process.argv[2] : process.argv[3];
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "billy-ui-grid-"));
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
  "project:current": () => DIR, "accessibility:get": () => true,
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
const key = async (keyCode, modifiers = []) => { for (const type of ["keyDown", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode, modifiers }); await wait(120); };
const state = () => js(`(() => {
  const list = [...tiles.values()].filter((t) => !t.el.hidden).map((t) => ({ name: t.name, x: t.el.offsetLeft, y: t.el.offsetTop, w: t.el.offsetWidth, h: t.el.offsetHeight }));
  const f = document.activeElement, sep = f.classList.contains("sep");
  return { list, cols: new Set(list.filter((t) => t.y === list[0].y).map((t) => t.x)).size, minW: Math.min(...list.map((t) => t.w)), minH: Math.min(...list.map((t) => t.h)),
    sep: sep && { role: f.getAttribute("role"), o: f.getAttribute("aria-orientation"), now: +f.getAttribute("aria-valuenow"), min: +f.getAttribute("aria-valuemin"), max: +f.getAttribute("aria-valuemax"), label: f.getAttribute("aria-label") },
    focus: [...tiles.values()].find((t) => t.el.contains(f))?.name || null, term: !!f.closest(".term"), said: document.querySelector("#tabs-status").textContent, dispo: localStorage.getItem("dispo:" + projectDir.toLowerCase()), width: grid.clientWidth, height: grid.clientHeight };
})()`);
const focusZoom = (name) => js(`[...tiles.values()].find((t) => t.name === ${JSON.stringify(name)}).el.querySelector(".zoom").focus()`);
const at = (s, name) => { const t = s.list.find((x) => x.name === name); return [t.x, t.y]; };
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
  const names = ["chef", "dev", "web", "testeur", "design", "son", "qa", "docs", "ux"];
  let s = null;

  // 1. Réorganiser : colonnes selon la largeur
  team(names.slice(0, 5));
  await load();
  const arrange = async (count, width, height) => {
    win.setContentSize(width, height); await wait(250);
    team(names.slice(0, count)); emit("agents:changed", agents); await wait(350);
    await js("document.querySelector('#arrange').click()"); await wait(350);
    s = await state();
    console.log(`   ${count} agents, grille ${s.width}x${s.height} : ${s.cols} colonne(s), min ${s.minW}x${s.minH}`);
    const possible = Math.min(count, Math.floor((s.width - 8) / 308));
    check(`${count} agents en ${width} px : aucune fenêtre sous 300 px`, s.minW >= 300 || s.cols === 1, s);
    check(`${count} agents en ${width} px : colonnes possibles`, s.cols <= possible || s.cols === 1, s.cols);
    return s.cols;
  };
  await arrange(5, 1500, 800); eq("5 agents, large : 3 colonnes", s.cols, 3);
  await arrange(5, 900, 700); check("5 agents, étroit : moins de 3 colonnes", s.cols < 3, s.cols);
  await arrange(9, 1700, 520); check("9 agents, large et bas : plus de 3 colonnes si la largeur le permet", s.cols > 3 || s.width < 4 * 308 + 8, s);
  await arrange(1, 1300, 800); eq("1 agent : plein", s.cols, 1);
  await arrange(4, 1300, 800); eq("4 agents : 2 colonnes", s.cols, 2);

  // 2. clavier : échange
  const first = s;
  await focusZoom("chef"); await key("Right", ["alt"]); await wait(250); s = await state();
  eq("Alt+→ : chef et dev échangés", [at(s, "chef"), at(s, "dev")], [at(first, "dev"), at(first, "chef")]);
  eq("focus gardé, annonce", [s.focus, s.said.includes("chef") && s.said.includes("dev")], ["chef", true]);
  check("échange enregistré", s.dispo !== first.dispo, s.dispo);
  await key("Down", ["alt"]); await wait(250); s = await state();
  eq("Alt+↓ : chef descend", at(s, "chef"), at(first, "testeur"));
  const edge = s.dispo;
  await key("Right", ["alt"]); s = await state();
  eq("Alt+→ au bord : rien", s.dispo, edge);

  // 3. clavier : séparateur
  await key("Left", ["alt", "shift"]); s = await state();
  check("Alt+Maj+← : séparateur vertical focalisé", s.sep && s.sep.role === "separator" && s.sep.o === "vertical" && s.sep.min < 50 && s.sep.now === 50 && s.sep.max > 50, s.sep);
  check("séparateur nommé", s.sep && s.sep.label.includes("chef"), s.sep);
  const w0 = s.list.find((t) => t.name === "chef").w;
  await key("Left"); s = await state();
  const w1 = s.list.find((t) => t.name === "chef").w;
  check("← : 16 px", Math.abs(w1 - w0 - 16) <= 1 && s.sep, [w0, w1]);
  await key("Left", ["shift"]); s = await state();
  check("Maj+← : 64 px", Math.abs(s.list.find((t) => t.name === "chef").w - w1 - 64) <= 1, s.list);
  await key("Up"); eq("↑ sans effet sur un séparateur vertical", (await state()).dispo, s.dispo);
  await key("Home"); s = await state(); eq("Début : limite, 300 px gardés", [s.sep.now === s.sep.min, s.minW], [true, 300]);
  await key("End"); s = await state(); eq("Fin : limite, 300 px gardés", [s.sep.now === s.sep.max, s.minW], [true, 300]);
  if (shots) await shot("separateur");
  await key("Return"); await wait(250); s = await state(); eq("Entrée : égalisé, focus gardé", s.sep && s.sep.now, 50);
  await key("Escape"); s = await state(); eq("Échap : retour à la fenêtre", [s.focus, s.term], ["chef", false]);

  // 4. rien n'est pris au terminal
  await js(`[...tiles.values()].find((t) => t.name === "chef").term.focus()`);
  const before = await state(); calls.write.length = 0;
  await key("Right", ["alt"]); await key("Left", ["alt", "shift"]); await key("Return"); await key("Up"); s = await state();
  eq("terminal : disposition et focus inchangés", [s.dispo, s.term], [before.dispo, true]);
  eq("terminal : les quatre touches arrivent", calls.write.length, 4);
  await key("F6"); await key("Up", ["alt"]); await wait(250); s = await state();
  check("F6 puis Alt+↑ : la fenêtre monte", at(s, "chef")[1] < at(before, "chef")[1], s.list);

  // 5. relecture après redémarrage, API lecteur d'écran
  const kept = s; run++; agents = names.slice(0, 4).map(agent); await load(); s = await state();
  eq("disposition retrouvée", s.list.map((t) => [t.name, t.x, t.y, t.w]).sort(), kept.list.map((t) => [t.name, t.x, t.y, t.w]).sort());
  eq("accessibility.get", await js("window.squad.accessibility.get()"), true);
  await js("window.seen = null; window.squad.accessibility.onChange((v) => { window.seen = v; }); 0");
  emit("accessibility:changed", false); await wait(100); eq("accessibility.onChange", await js("window.seen"), false);
  console.log(failed ? failed + " échec(s)" : "Tout est bon");
}).catch((e) => { failed++; console.error(e); }).finally(() => { win.destroy(); try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log("à effacer :", userData); } process.exit(failed ? 1 : 0); });
