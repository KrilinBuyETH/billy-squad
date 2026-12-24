"use strict";
// Essai réel du bouton modèle et effort : vraie interface, faux agents, données temporaires. Ne touche pas à Billy installé.
// Lancer depuis app/ : npx electron test/manual/ui-model.cjs [dossier-captures]
const { app, ipcMain } = require("electron");
const { testWindow } = require("./window.cjs");
const fs = require("fs");
const os = require("os");
const path = require("path");
const APP = path.join(__dirname, "..", "..");
const shots = process.argv[2] && !process.argv[2].endsWith(".cjs") ? process.argv[2] : process.argv[3];
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "billy-ui-model-"));
app.setPath("userData", userData);

const DIR = "/Projet/Essai";
let run = 0, win = null;
let agents = [];
const prefs = { language: "fr", systemLocale: "fr", theme: "dark", viewMode: "grid", termFontSize: 13, menuHidden: [], notifications: true, checkUpdatesOnStartup: false };
const calls = { restart: 0, kill: 0, open: 0, resize: [], write: [] };
const info = { engine: "claude", models: ["opus", "sonnet", "haiku"].map((slug) => ({ slug, display_name: slug })), role: { model: "sonnet", effort: "" },
  efforts: { "": ["low", "medium", "high"], opus: ["low", "high", "max"], sonnet: ["low", "medium", "high"], haiku: ["low"] } };
let choicesFor = null; // réponse imposée (liste de compte inconnue…)
const asked = [], opened = [];
let openFails = false, slow = 0;
let reply = "ok";
const agent = (name) => ({ choice: { model: "", effort: "" }, launched: { model: "", effort: "" }, actual: null,  id: `s${run}-${name}`, name, role: "dev", engine: "claude", projectDir: DIR, status: "ready", color: "#e8833a" });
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
  "agents:modelChoices": (role, engine) => choicesFor ? { ...choicesFor, engine } : engine === "codex"
    ? { engine, models: [{ slug: "gpt-a", display_name: "GPT-A" }], role: { model: "", effort: "" }, chosen: { model: "", effort: "" }, efforts: { "": ["low"], "gpt-a": ["low", "medium", "high", "ultra"] } }
    : { ...info, chosen: { model: "", effort: "" } },
  "agents:modelInfo": async () => (await wait(slow), { ...info, chosen: { ...agents[0].choice }, status: "ready" }),
  "agents:setModel": async (id, choice, force) => {
    await wait(slow);
    asked.push([choice, force]);
    if (reply === "busy" && !force) return { busy: true };
    if (reply === "error") throw new Error("changement refusé");
    Object.assign(agents[0], { choice, launched: choice, actual: null });
    return { agent: agents[0] };
  },
  "models:list": () => ({ dev: { codex: "gpt-a" } }), "efforts:list": () => ({ dev: { codex: "ultra" } }), "codexRights:list": () => ({}),
  "models:choices": () => ({ claude: [{ slug: "opus", display_name: "Opus 5.6" }], codex: [{ slug: "gpt-a", display_name: "GPT-A" }], known: { claude: true, codex: true }, pattern: "^[a-z-]+$" }),
  "efforts:choices": () => ({ claude: ["low", "max"], codex: ["low"], byModel: { "gpt-a": ["low", "max", "ultra"] }, claudeByModel: { opus: ["low", "max"] } }),
  "agents:restart": () => { calls.restart++; }, "agents:open": (opts) => { opened.push(opts); if (openFails) throw new Error("ouverture impossible"); const a = agent("neuf"); agents.push(a); setTimeout(() => emit("agents:changed", agents), 50); return a; },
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
  win = await testWindow({ width: 1300, height: 800, webPreferences: { preload: path.join(APP, "preload.js") } });
  win.webContents.on("console-message", (e) => { if (e.level === "error") console.log("console :", e.message); });
  team(["chef", "dev", "web", "testeur"]);
  await load();
  const B = ".tile .agent-model";
  const look = () => js(`(() => { const b = document.querySelector("${B}"), m = document.querySelector(".agent-model-menu"); return {
    text: b.querySelector(".agent-model-text").textContent, title: b.title, aria: b.getAttribute("aria-label"), open: b.getAttribute("aria-expanded"), menu: !!m,
    items: m ? [...m.querySelectorAll("button")].map((x) => (x.getAttribute("aria-checked") === "true" ? "*" : "") + x.dataset.key) : [],
    inside: !m || (() => { const r = m.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })(),
    focus: document.activeElement.dataset.key || (document.activeElement === b ? "bouton" : document.activeElement.tagName) }; })()`);
  const change = (values) => { Object.assign(agents[0], values); emit("agents:changed", agents); return wait(250); };
  await wait(700); console.log("   dialogue ouvert : " + await js(`[...document.querySelectorAll("dialog[open]")].map((d) => d.id).join() || "aucun"`));
  await js(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`); await wait(200);
  let s = await look();
  eq("rien de connu : « Modèle »", [s.text, s.title.split("\n")[0]], ["Modèle", "Modèle et effort : par défaut"]);
  eq("bouton nommé", s.aria, "@chef — Modèle et effort : par défaut");
  await change({ actual: { model: "claude-opus-5-6", name: "Opus 5.6", effort: "high" } });
  s = await look(); eq("valeurs mesurées", s.text, "Opus 5.6 · Élevé");

  await change({ actual: { model: "x", name: "Haiku 5.5", effort: "future" } });
  eq("niveau inconnu affiché brut", (await look()).text, "Haiku 5.5 · future");
  await change({ actual: { model: "x", name: "Haiku 5.5", effort: "" } });
  eq("effort inconnu : juste le modèle", (await look()).text, "Haiku 5.5");
  await change({ actual: { model: "claude-opus-5-6", name: "Opus 5.6", effort: "high" } });

  await click(await center(B)); s = await look();
  eq("menu ouvert, choix du rôle coché, focus dedans", [s.open, s.focus, s.items], ["true", "model:", ["*model:", "model:opus", "model:sonnet", "model:haiku", "*effort:", "effort:low", "effort:medium", "effort:high", "apply"]]);
  check("menu entier dans la fenêtre", s.inside, s);
  await shot("modele-menu");
  await key("Escape"); s = await look();
  eq("Échap : fermé, focus au bouton", [s.menu, s.open, s.focus], [false, "false", "bouton"]);
  await key("Space"); await wait(200); await key("Down"); await key("Space"); s = await look();
  eq("clavier : opus choisi, efforts du modèle", [s.focus, s.items.slice(4)], ["model:opus", ["*effort:", "effort:low", "effort:high", "effort:max", "apply"]]);
  await key("End"); await key("Up"); await key("Space");
  eq("rien envoyé avant Appliquer", asked, []);
  await key("End"); await key("Space"); await wait(300); s = await look();
  eq("une seule demande", asked, [[{ model: "opus", effort: "max" }, false]]);
  eq("affiché, focus au bouton", [s.text, s.focus, s.menu], ["Opus · Maximum", "bouton", false]);
  await key("Space"); await wait(200); await key("Tab"); s = await look();
  check("Tab ferme et avance", !s.menu && s.focus !== "bouton", s);

  // réponse lente : le focus du joueur n'est jamais repris
  slow = 500;
  await js(`document.querySelector("${B}").focus()`); await key("Space"); await key("Tab"); await wait(600); s = await look();
  check("Tab pendant l'ouverture : pas de menu, focus laissé", !s.menu && s.focus !== "bouton", s);
  await js(`document.querySelector("${B}").focus()`); await key("Space"); await key("Escape"); await wait(600); s = await look();
  eq("Échap pendant l'ouverture : pas de menu", [s.menu, s.focus], [false, "bouton"]);
  await key("Space"); await wait(600); await js(`document.querySelector('[data-key="effort:high"]').click()`); await js(`document.querySelector('[data-key="apply"]').click()`);
  await wait(100); await js(`document.querySelector(".tile .zoom").focus()`); await wait(700);
  check("parti pendant l'application : focus laissé", await js(`document.activeElement === document.querySelector(".tile .zoom")`), null);
  slow = 0; asked.length = 0;

  // occupé : question d'abord, « non » ne change rien
  const applyLow = async () => { await js(`document.querySelector("${B}").click()`); await wait(250); await js(`document.querySelector('[data-key="effort:low"]').click()`); await js(`document.querySelector('[data-key="apply"]').click()`); await wait(300); };
  reply = "busy"; asked.length = 0; await applyLow();
  check("occupé : confirmation", await js(`document.querySelector("#confirm").open`), null); await shot("modele-occupe");
  await key("Escape"); await wait(300);
  eq("refusé : pas de relance", asked.map((x) => x[1]), [false]);
  await applyLow(); await js(`document.querySelector("#confirm-yes").click()`); await wait(300);
  eq("accepté : relance forcée", asked.map((x) => x[1]), [false, false, true]);
  reply = "error"; const before = (await look()).text;
  await js(`document.querySelector("${B}").click()`); await wait(250); await js(`document.querySelector('[data-key="model:haiku"]').click()`); await js(`document.querySelector('[data-key="apply"]').click()`); await wait(300);
  eq("erreur affichée, réglage inchangé", [await js(`!document.querySelector("#error").hidden && document.querySelector("#error-text").textContent.includes("changement refusé")`), (await look()).text], [true, before]);
  await js(`document.querySelector("#error").hidden = true`);

  // tuiles étroites : en-tête intact, commandes atteignables
  const heads = () => js(`[...document.querySelectorAll(".tile")].filter((t) => t.offsetParent).map((t) => { const r = t.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(t.querySelector(".tile-head").getBoundingClientRect().height),
    ok: [...t.querySelectorAll(".tile-head button, .tile-head select")].filter((b) => b.offsetParent && b.offsetWidth).every((b) => { const x = b.getBoundingClientRect(); return x.left >= r.left && x.right <= r.right + 1; }) }; })`);
  await change({ actual: { model: "x", name: "Un modèle au nom vraiment très long 5.6", effort: "medium" } });
  let h = await heads(); check("4 tuiles : boutons dans la tuile", h.every((x) => x.ok), h); await shot("modele-4");
  win.setContentSize(900, 600); await wait(600);
  h = await heads(); console.log("   en-têtes étroits " + JSON.stringify(h)); check("étroit : boutons dans la tuile", h.every((x) => x.ok), h);
  check("texte coupé, infobulle complète", (await look()).title.includes("très long 5.6, effort Moyen") && await js(`(() => { const x = document.querySelector(".tile .agent-model-text"); return x.scrollWidth > x.clientWidth; })()`), null);
  await js(`document.querySelector("${B}").click()`); await wait(250); s = await look(); check("étroit : menu entier", s.inside, s); await shot("modele-etroit"); await key("Escape");
  win.webContents.setZoomFactor(2); await wait(600);
  h = await heads(); check("zoom 200 % : boutons dans la tuile", h.every((x) => x.ok), h);
  await js(`document.querySelector("${B}").click()`); await wait(250); s = await look(); check("zoom 200 % : menu entier", s.inside, s);
  await key("End"); check("zoom 200 % : Appliquer atteignable", await js(`(() => { const r = document.activeElement.getBoundingClientRect(); return document.activeElement.dataset.key === "apply" && r.top >= 0 && r.bottom <= innerHeight; })()`), null);
  await shot("modele-zoom"); await key("Escape"); win.webContents.setZoomFactor(1); win.setContentSize(1300, 800); await wait(400);

  await js(`tiles.values().next().value.term.focus()`); await js("document.querySelector('#view-toggle').click()"); await wait(400);
  check("vue Onglets : bouton visible", await js(`!!document.querySelector(".tile.tab-on .agent-model").offsetWidth`), null); await shot("modele-onglets");
  await js(`window.squad.settings.set("language", "en")`); await wait(500);
  check("anglais", (await look()).aria.startsWith("@chef — Model and effort"), await look());
  eq("aucun agent ouvert ou tué par l'interface", [calls.open, calls.restart, calls.kill], [0, 0, 0]);

  // barre du haut : prochain agent
  await js(`window.squad.settings.set("language", "fr")`); await wait(400);
  const N = "#next-model-button", nextText = () => js(`document.querySelector("${N} .agent-model-text").textContent`);
  const pick = async (...keys) => { await js(`document.querySelector("${N}").click()`); await wait(250); for (const k of keys) await js(`document.querySelector('[data-key="${k}"]').click()`); await wait(150); };
  const select = (id, value) => js(`(() => { const x = document.getElementById("${id}"); x.value = "${value}"; x.dispatchEvent(new Event("change")); })()`).then(() => wait(250));
  await select("role", "dev"); await select("engine", "claude");
  eq("départ : réglage du rôle", await nextText(), "Sonnet (rôle)");
  await click(await center(N)); s = await look(); check("barre : menu entier", s.menu && s.inside, s); await shot("barre-menu"); await key("Escape");
  await pick("model:opus", "effort:max", "apply"); eq("choix affiché", await nextText(), "Opus · Maximum"); await shot("barre-choix");
  await select("engine", "codex"); eq("autre assistant : choix effacé", await nextText(), "Modèle");
  await pick("model:gpt-a", "effort:ultra", "apply"); await pick("model:"); eq("autre modèle : effort retiré", (await look()).items.at(-1) + (await look()).items.find((x) => x.startsWith("*effort")), "apply*effort:"); await key("Escape");
  await select("engine", "claude"); await pick("model:opus", "effort:max", "apply");
  openFails = true; await js(`document.querySelector("#open").click()`); await wait(400);
  eq("échec : choix gardé", [opened.at(-1).choice, await nextText()], [{ model: "opus", effort: "max" }, "Opus · Maximum"]);
  openFails = false; await js(`document.querySelector("#error-actions button, #error button").click()`); await wait(600);
  eq("Réessayer : même choix, puis réglage du rôle", [opened.length, opened.at(-1).choice, await nextText()], [2, { model: "opus", effort: "max" }, "Sonnet (rôle)"]);
  const bar = () => js(`(() => { const h = document.querySelector("header"), out = [...h.querySelectorAll("button, select")].filter((b) => b.offsetWidth).filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1; }).map((b) => b.id); return { out, h: h.offsetHeight, wide: document.documentElement.scrollWidth <= innerWidth }; })()`);
  await pick("model:opus", "effort:max", "apply");
  win.setContentSize(900, 600); await wait(500); let hb = await bar(); console.log("   barre 900x600 " + JSON.stringify(hb)); check("barre 900×600 : rien ne déborde", !hb.out.length && hb.wide, hb); await shot("barre-900");
  win.webContents.setZoomFactor(2); await wait(500); hb = await bar(); check("barre zoom 200 % : rien ne déborde", !hb.out.length && hb.wide, hb); await shot("barre-zoom");
  await js(`document.querySelector("${N}").click()`); await wait(250); check("barre zoom 200 % : menu entier", (await look()).inside, null); await key("Escape");
  win.webContents.setZoomFactor(1);
  // très petite zone (640×360) : le menu grandit après un choix, tout reste visible
  win.setMinimumSize(300, 200); win.setContentSize(640, 360); await wait(400);
  await select("engine", "codex"); await pick("model:gpt-a");
  for (const k of ["End", "Up", "Home"]) { await key(k); check("640×360, " + k + " : focus visible dans le menu", await js(`(() => { const r = document.activeElement.getBoundingClientRect(), m = document.querySelector(".agent-model-menu").getBoundingClientRect(); return m.top >= 0 && m.bottom <= innerHeight && r.top >= m.top && r.bottom <= m.bottom; })()`), null); }
  await shot("barre-640"); await key("Escape");

  // modèles par compte : liste inconnue, modèle du rôle non proposé, refus annoncé
  win.setContentSize(1300, 800); await wait(400);
  const none = { model: "", effort: "" }, notes = () => js(`[...document.querySelectorAll(".agent-model-menu .agent-model-note, .agent-model-menu .agent-model-title")].map((x) => x.textContent)`);
  choicesFor = { known: false, models: [], efforts: { "": ["low"] }, role: none, roleRefused: "", chosen: none, account: { id: "codex-neuf", label: "Neuf" } };
  await pick(); let seen = await notes();
  check("Codex inconnu : dit, aucun modèle d'un autre compte", seen[0] === "La liste des modèles n’est pas encore disponible. Vérifie que ce compte Codex est connecté." && seen[1] === "Modèles du compte « Neuf »" && (await look()).items.filter((x) => x.includes("model:")).length === 1, seen);
  await shot("compte-inconnu"); await key("Escape");
  choicesFor = { ...choicesFor, known: true, models: [{ slug: "luna", display_name: "GPT-Luna" }], efforts: { "": ["low"], luna: ["low", "max"] }, roleRefused: "gpt-astra" };
  await pick(); seen = await notes(); check("modèle du rôle non proposé : dit", seen[0].includes("gpt-astra"), seen); await shot("compte-role"); await key("Escape");
  const refused = { model: "gpt-astra", effort: "", account: "Petit" };
  await change({ refused, launched: none, actual: null });
  emit("agents:modelRefused", { id: agents[0].id, name: "chef", launched: "", ...refused }); emit("agents:modelRefused", { id: "x", name: "web", launched: "", model: "fable", effort: "", account: "Petit", used: "Opus 5.6" }); await wait(300);
  const alert = await js(`document.querySelector("#error").hidden ? "" : document.querySelector("#error-text").textContent`);
  check("refus : les deux agents annoncés", alert.includes("@chef : gpt-astra n’est pas disponible sur le compte « Petit ». Modèle utilisé : par défaut.") && alert.includes("@web : L’agent utilise Opus 5.6 à la place de fable."), alert);
  check("refus : bouton marqué et expliqué", await js(`(() => { const b = document.querySelector("${B}"); return b.classList.contains("agent-model-warn") && b.title.includes("Petit") && b.getAttribute("aria-label").includes("Petit"); })()`), await look());
  await shot("compte-refus");
  // réglages de rôle : efforts du modèle choisi
  await js(`document.querySelector("#error").hidden = true; document.querySelector("#roles-btn").click()`); await wait(600);
  const levels = await js(`[...document.querySelectorAll("#roles-table tr")].at(-1).cells[2].querySelectorAll("select")[1].innerText`);
  check("rôle : efforts du modèle du compte (ultra compris)", levels.includes("Ultra élevé") && (await js(`document.querySelector("#roles").innerText`)).includes("Cette liste dépend des comptes du projet."), levels); await shot("compte-roles");
  await js('document.querySelector("#roles-close").click()');
  win.setContentSize(900, 600);
  win.webContents.setZoomFactor(2);
  choicesFor = { ...choicesFor, role: { model: "", effort: "xhigh" }, efforts: { "": ["low", "medium", "high", "xhigh", "max", "ultra", "future"] } };
  await select("engine", "claude");
  const effortOptions = () => js(`[...document.querySelectorAll('.agent-model-menu [data-key^="effort:"] > span:last-child')].map(n => n.textContent)`);
  await pick();
  eq("création FR : six niveaux et valeur inconnue", (await effortOptions()).slice(1), ["Faible", "Moyen", "Élevé", "Très élevé", "Maximum", "Ultra élevé", "future"]);
  check("création FR : niveau du rôle, menu à 200 %", (await effortOptions())[0].includes("Très élevé") && (await look()).inside, await effortOptions());
  const showEfforts = async (language) => {
    await js(`(() => {
      const field = document.querySelector('[data-key="effort:xhigh"]');
      field.focus();
      field.scrollIntoView({ block: "center" });
    })()`);
    check("six niveaux visibles à 200 % " + language, await js(`(() => {
      const box = document.querySelector(".agent-model-menu").getBoundingClientRect();
      return [...document.querySelectorAll('.agent-model-menu [data-key^="effort:"]')].slice(1, 7).every(item => {
        const rect = item.getBoundingClientRect();
        return rect.top >= box.top && rect.bottom <= box.bottom && item.scrollWidth <= item.clientWidth;
      });
    })()`), null);
    await shot("efforts-" + language + "-900x600-200");
  };
  await showEfforts("fr");
  await key("Escape");
  await js('window.squad.settings.set("language", "en")');
  await wait(400);
  await pick();
  eq("création EN : six niveaux et valeur inconnue", (await effortOptions()).slice(1), ["Low", "Medium", "High", "Very high", "Maximum", "Ultra high", "future"]);
  check("création EN : niveau du rôle, menu à 200 %", (await effortOptions())[0].includes("Very high") && (await look()).inside, await effortOptions());
  await showEfforts("en");
  await key("Escape");
  for (const language of ["fr", "en"]) {
    await js(`window.squad.settings.set("language", "${language}")`);
    await wait(400);
    await js('document.querySelector("#roles-btn").click()');
    await wait(400);
    const roleEffort = await js(`(() => {
      const field = [...document.querySelectorAll("#roles-table tr")].at(-1).cells[2].querySelectorAll("select")[1];
      field.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = field.getBoundingClientRect();
      return { displayed: field.selectedOptions[0].text, value: field.value, visible: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight };
    })()`);
    eq("rôles à 200 % " + language, roleEffort, { displayed: language === "fr" ? "Ultra élevé" : "Ultra high", value: "ultra", visible: true });
    await js('document.querySelector("#roles-close").click()');
    await js('document.querySelector("#settings-btn").click()');
    await wait(400);
    check("paramètres " + language + " : entrée Skills absente", await js(`document.querySelector("#settings-dialog").open && ![...document.querySelectorAll("#set-menu label")].some(n => n.textContent.includes(t("header.skills")))`), null);
    await js('document.querySelector("#settings-dialog").close()');
    await js('document.querySelector("#catalog-btn").click()');
    await wait(250);
    check("catalogue " + language + " : ajout de MCP visible, ajout de skill masqué", await js(`document.querySelector("#catalog-add-mcp").getClientRects().length > 0 && !document.querySelector("#catalog-add-skill").getClientRects().length`), null);
    await js('document.querySelector("#catalog-close").click()');
  }
  console.log(failed ? failed + " échec(s)" : "Tout est bon");
}).catch((e) => { failed++; console.error(e); }).finally(() => { win.destroy(); try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log("à effacer :", userData); } process.exit(failed ? 1 : 0); });
