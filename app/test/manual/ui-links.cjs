"use strict";
// Essai réel des liens du terminal : vraie interface, vraies souris et xterm, faux agent, faux shell (rien ne s'ouvre), dossier temporaire.
// Lancer depuis app/ : npx electron test/manual/ui-links.cjs
const { app, ipcMain } = require("electron");
const { testWindow } = require("./window.cjs");
const fs = require("fs"), os = require("os"), path = require("path");
const APP = path.join(__dirname, "..", "..");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "billy-ui-links-")));
app.setPath("userData", path.join(tmp, "donnees"));
const DIR = path.join(tmp, "Mon jeu");
fs.mkdirSync(path.join(DIR, "src"), { recursive: true });
fs.writeFileSync(path.join(DIR, "src", "a.bat"), "x");
const opened = [], written = [];
const links = require("../../main/terminal-links").createTerminalLinks({ confirm: async (q) => { opened.push("question " + (q.host || q.target) + " « " + (q.shown || "") + " »"); return true; }, baseOf: () => DIR, shell: {
  openExternal: async (u) => { opened.push("web " + u); }, openPath: async (p) => { opened.push("dossier " + p); return ""; }, showItemInFolder: (p) => opened.push("montre " + p) } });
const texts = (l) => JSON.parse(fs.readFileSync(path.join(APP, "renderer", "i18n", l + ".json"), "utf8"));
const answers = {
  "project:current": () => DIR, "roles:list": () => [{ id: "dev", label: "Dev" }], "engines:list": () => [{ id: "claude", label: "Claude", installed: true }],
  "settings:get": () => ({ language: "fr", systemLocale: "fr", theme: "dark", viewMode: "grid", termFontSize: 13, menuHidden: [] }),
  "i18n:load": () => ({ fr: texts("fr"), lang: {} }), "term:resolveLinks": links.resolve, "term:openLink": links.open,
};
for (const [, c] of fs.readFileSync(path.join(APP, "preload.js"), "utf8").matchAll(/call\("([^"]+)"\)/g)) ipcMain.handle(c, (_e, ...a) => (answers[c] ? answers[c](...a) : []));
ipcMain.on("term:write", (_e, _id, d) => written.push(d));
// rendu hors écran : les mouvements de souris arrivent même si une autre fenêtre est devant
let win, failed = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), js = (c) => win.webContents.executeJavaScript(c);
const check = (label, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) failed++; console.log((ok ? "OK    " : "ECHEC ") + label + (ok ? "" : " obtenu " + JSON.stringify(a) + " attendu " + JSON.stringify(b))); };
const send = (type, p, more = {}) => win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: "left", clickCount: 1, ...more });
// case (colonne, ligne) de l'écran -> pixels
const at = (col, row) => js(`(() => { const T = tiles.get("a"), r = T.el.querySelector(".xterm-screen").getBoundingClientRect(); return { x: r.x + (${col} + .5) * r.width / T.term.cols, y: r.y + (${row} + .5) * r.height / T.term.rows }; })()`);
const screen = async (data) => { win.webContents.send("term:data", "a", "\x1b[?1000l\x1b[?1002l\x1b[?1006l\x1b[2J\x1b[H" + data); await wait(250); };
async function click(col, row, modifiers = []) {
  opened.length = written.length = 0;
  const p = await at(col, row);
  send("mouseMove", { x: p.x + 60, y: p.y + 60 }, { button: undefined }); await wait(80);
  send("mouseMove", p, { button: undefined }); await wait(250);
  send("mouseDown", p, { modifiers }); await wait(30); send("mouseUp", p, { modifiers }); await wait(250);
  return [...opened];
}
async function drag(row, from, to) {
  opened.length = written.length = 0;
  const a = await at(from, row), b = await at(to, row);
  send("mouseMove", a, { button: undefined }); await wait(250);
  send("mouseDown", a); await wait(30);
  for (let i = 1; i <= 5; i++) { send("mouseMove", { x: a.x + (b.x - a.x) * i / 5, y: a.y }, { modifiers: ["leftButtonDown"] }); await wait(30); }
  send("mouseUp", b); await wait(200);
}
const note = () => js(`(() => { const n = document.querySelector(".term-link-note"); return n.hidden ? "" : n.textContent; })()`);
const mouseMode = "\x1b[?1000h\x1b[?1002h\x1b[?1006h";
const src = path.join(DIR, "src");
app.whenReady().then(async () => {
  win = await testWindow({ width: 1200, height: 800, webPreferences: { preload: path.join(APP, "preload.js"), sandbox: true } });
  await win.loadFile(path.join(APP, "renderer", "index.html"));
  for (let i = 0; i < 50 && !(await js("!!window.squadReady")); i++) await wait(100);
  await js(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`);
  win.webContents.send("agents:changed", [{ id: "a", name: "dev", role: "dev", engine: "claude", projectDir: DIR, status: "ready", color: "#e8833a" }]);
  await wait(800);
  for (const [mode, on] of [["souris libre", ""], ["souris captée", mouseMode]]) {
    await screen(on + "voir https://a.fr/x.\r\n" + src + " ici\r\nsrc/a.bat:3:1\r\nrien/x.js\r\n\x1b]8;;https://b.fr/\x07doc\x1b]8;;\x07 \x1b]8;;javascript:alert(1)\x07piege\x1b]8;;\x07");
    check(mode + " : web", await click(8, 0), ["web https://a.fr/x"]);
    check(mode + " : le programme ne reçoit pas ce clic", written, []);
    check(mode + " : Ctrl+clic", await click(8, 0, ["control"]), ["web https://a.fr/x"]);
    check(mode + " : dossier avec espace", await click(5, 1), ["dossier " + src + path.sep]);
    check(mode + " : fichier montré", await click(2, 2), ["montre " + path.join(src, "a.bat")]);
    check(mode + " : chemin absent, rien", await click(2, 3), []);
    check(mode + " : lien OSC 8", await click(1, 4), ["question b.fr « doc »", "web https://b.fr/"]);
    check(mode + " : OSC 8 javascript refusé", await click(6, 4), []);
    check(mode + " : message", /^Lien refusé/.test(await note()), true);
    if (on) { await click(1, 0); check(mode + " : clic hors lien transmis au programme", written.length > 0, true); }
  }
  await screen("voir https://a.fr/x suite");
  await drag(0, 5, 12);
  check("glisser sur un lien : sélection, rien d'ouvert", [opened, /^h?ttps:\//.test(await js(`tiles.get("a").term.getSelection()`))], [[], true]);
  await screen(mouseMode + "voir https://a.fr/x suite");
  await drag(0, 5, 12);
  check("glisser, souris captée : appui, glisser et relâché transmis, rien d'ouvert", [opened, /\x1b\[<0;6;1M/.test(written.join("")), /\x1b\[<32;/.test(written.join("")), /\x1b\[<0;\d+;1m/.test(written.join(""))], [[], true, true, true]);
  const cols = await js(`tiles.get("a").term.cols`), long = "https://a.fr/" + "z".repeat(cols * 2);
  await screen(long);
  check("adresse sur plusieurs lignes, clic sur la 2e", await click(3, 1), ["web " + long]);
  // dossier supprimé entre le survol et le clic
  fs.mkdirSync(path.join(DIR, "tmp")); await screen("./tmp"); opened.length = 0;
  const p = await at(3, 0); send("mouseMove", { x: p.x + 50, y: p.y + 50 }, { button: undefined }); await wait(80); send("mouseMove", p, { button: undefined }); await wait(300);
  fs.rmdirSync(path.join(DIR, "tmp")); send("mouseDown", p); send("mouseUp", p); await wait(300);
  check("chemin disparu : message", [opened, await note()], [[], "Introuvable, déplacé ou supprimé : ./tmp"]);
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, (await win.webContents.capturePage()).toPNG());
  console.log(failed ? failed + " échec(s)" : "TOUT OK"); app.exit(failed ? 1 : 0);
}).catch((e) => { console.log("ECHEC", e); app.exit(1); });
app.on("quit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} });
setTimeout(() => { console.log("ECHEC délai"); app.exit(2); }, 55000);
