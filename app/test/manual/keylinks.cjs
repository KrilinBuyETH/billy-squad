"use strict";
// Navigation clavier dans xterm avec agent, compte et ouvertures simulés.
// Lancer depuis app/ : npx electron test/manual/keylinks.cjs
const { app, ipcMain } = require("electron");
const { testWindow } = require("./window.cjs");
const fs = require("fs"), os = require("os"), path = require("path");
const APP = path.join(__dirname, "..", "..");
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "billy-keylinks-")));
app.setPath("userData", path.join(tmp, "donnees"));
const DIR = path.join(tmp, "Mon jeu");
fs.mkdirSync(path.join(DIR, "src"), { recursive: true });
fs.writeFileSync(path.join(DIR, "src", "a.bat"), "x");
const opened = [], written = [];
const links = require("../../main/terminal-links").createTerminalLinks({ confirm: async (q) => { opened.push("question " + (q.host || q.target) + " « " + (q.shown || "") + " »"); return false; }, baseOf: () => DIR, shell: {
  openExternal: async (u) => { opened.push("web " + u); }, openPath: async (p) => { opened.push("dossier " + p); return ""; }, showItemInFolder: (p) => opened.push("montre " + p) } });
const texts = (l) => JSON.parse(fs.readFileSync(path.join(APP, "renderer", "i18n", l + ".json"), "utf8"));
const answers = {
  "project:current": () => DIR, "roles:list": () => [{ id: "dev", label: "Dev" }], "engines:list": () => [{ id: "claude", label: "Claude", installed: true }],
  "settings:get": () => ({ language: "fr", systemLocale: "fr", theme: "dark", viewMode: "grid", termFontSize: 13, menuHidden: [] }),
  "i18n:load": (lang) => ({ fr: texts("fr"), lang: texts(lang) }),
  "accounts:list": () => [{ id: "fake", label: "Fake", engine: "claude", connected: false }],
  "accounts:login": () => ({ termId: "login-fake" }), "term:resolveLinks": links.resolve, "term:openLink": links.open,
};
for (const [, c] of fs.readFileSync(path.join(APP, "preload.js"), "utf8").matchAll(/call\("([^"]+)"\)/g)) ipcMain.handle(c, (_e, ...a) => (answers[c] ? answers[c](...a) : []));
ipcMain.on("term:write", (_e, _id, d) => written.push(d));
const assert = require("node:assert/strict");
let win;
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const js = (code) => win.webContents.executeJavaScript(code);
const poll = async (c) => {
  for (let i = 0; i < 80; i++) {
    const value = await js(c);
    if (value) return value;
    await wait(50);
  }
  throw Error("Timeout: " + c);
};
const key = async (key, code, windowsVirtualKeyCode) => {
  const debuggerApi = win.webContents.debugger;
  for (const type of key === "Enter" ? ["rawKeyDown", "char", "keyUp"] : ["rawKeyDown", "keyUp"]) {
    await debuggerApi.sendCommand("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, text: type === "char" ? "\r" : "" });
  }
};
const f7 = () => key("F7", "F7", 118);
const tab = () => key("Tab", "Tab", 9);
const enter = () => key("Enter", "Enter", 13);
const escape = () => key("Escape", "Escape", 27);
const osc = (target, shown) => "\x1b]8;;" + target + "\x07" + shown + "\x1b]8;;\x07";
const webpage = "https://example.test/a";
const misleading = "https://different.test/";
const active = "document.activeElement";
const dialog = "document.querySelector('.term-links-dialog[open]')";
async function checkDialog(title, targets) {
  await poll(dialog + "?.querySelector('li button')");
  assert.deepEqual(await js(`(() => {
    const d = ${dialog}, r = d.getBoundingClientRect();
    return [d.querySelector('h2').textContent, [...d.querySelectorAll('li button')].map(e => e.textContent),
      r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      d.scrollWidth === d.clientWidth];
  })()`), [title, targets, true, true]);
}
app.on("quit", () => fs.rmSync(tmp, { recursive: true, force: true }));
app.whenReady().then(async () => {
  win = await testWindow({ width: 900, height: 600, useContentSize: true, webPreferences: { preload: path.join(APP, "preload.js"), sandbox: true } });
  await win.loadFile(path.join(APP, "renderer", "index.html"));
  await poll("!!window.squadReady");
  await js("document.querySelectorAll('dialog[open]').forEach(d => d.close())");
  win.webContents.send("agents:changed", [
    { id: "a", name: "dev", role: "dev", engine: "claude", projectDir: DIR, status: "ready", color: "#e8833a" },
    { id: "b", name: "other", role: "dev", engine: "claude", projectDir: DIR, status: "ready", color: "#e8833a" },
  ]);
  await poll("tiles.size === 2");
  const content = webpage + " src/a.bat:3:1\r\n" + osc(misleading, "libellé") + "\r\n";
  const fill = (id, value) => js(`new Promise(resolve => tiles.get(${JSON.stringify(id)}).term.write(${JSON.stringify(value)}, resolve))`);
  await fill("a", content);
  await fill("b", "https://excluded.test/");
  await js("tiles.get('a').term.focus()");
  await f7();
  await checkDialog("Liens visibles du terminal", [webpage, "src/a.bat", misleading]);
  await tab();
  assert.equal(await js(active + ".textContent"), webpage);
  await enter();
  await wait(120);
  assert.deepEqual(opened.splice(0), ["web " + webpage]);
  await tab();
  await enter();
  await wait(120);
  assert.deepEqual(opened.splice(0), ["montre " + path.join(DIR, "src/a.bat")]);
  await tab();
  await enter();
  await wait(120);
  assert.deepEqual(opened.splice(0), ["question different.test « libellé »"]);
  await escape();
  assert.equal(await js(active + " === tiles.get('a').term.textarea"), true);
  assert.deepEqual(written, []);
  console.log("OK agent actif, FR, Tab/Entrée, OSC avec libellé et refus, Échap, F7 absent du PTY");

  await js("setLanguage('en', 'en')");
  win.webContents.setZoomFactor(2);
  await wait(350);
  const trigger = "tiles.get('a').el.querySelector('.term-links-trigger')";
  await js(trigger + ".focus()");
  await enter();
  await checkDialog("Visible terminal links", [webpage, "src/a.bat", misleading]);
  await escape();
  assert.equal(await js(active + " === " + trigger), true);
  assert.equal(await js(`(() => {
    const button = ${trigger}, bounds = button.getBoundingClientRect(),
      header = button.closest('.tile-head'), area = header.getBoundingClientRect();
    return header.scrollWidth === header.clientWidth && bounds.x >= area.x && bounds.right <= area.right;
  })()`), true);
  console.log("OK déclencheur agent clavier, EN, 900×600, zoom 200 %, en-tête et dialogue dans leurs limites");

  await js("document.querySelector('#accounts-btn').click()");
  await poll("document.querySelector('#accounts-table button')");
  await js("document.querySelector('#accounts-table button').click()");
  await poll("document.querySelector('#login-box[open] .xterm textarea')");
  win.webContents.send("term:data", "login-fake", osc("https://login.test/", "sign in"));
  await wait(200);
  const login = "document.querySelector('#login-term textarea')";
  // À fort zoom le terminal peut être plus bas dans la fenêtre de connexion.
  await js(login + ".focus()");
  await f7();
  await checkDialog("Visible terminal links", ["https://login.test/"]);
  await tab();
  assert.equal(await js(active + ".textContent"), "https://login.test/");
  await enter();
  await wait(120);
  assert.deepEqual(opened.splice(0), ["question login.test « sign in »"]);
  await escape();
  assert.equal(await js(active + " === " + login), true);
  assert.equal(await js("document.querySelector('#login-box').open"), true);
  assert.deepEqual(written, []);
  console.log("OK compte à 200 %, Tab/Entrée et confirmation, Échap restaure le terminal et conserve la connexion");
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(2), 45000);
