"use strict";
// Depuis app/ : npx electron test/manual/ui-team.cjs. Fenêtre cachée et IPC simulé, aucun assistant lancé.
const { app, ipcMain } = require("electron");
const { testWindow } = require("./window.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.join(__dirname, "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "billy-ui-team-"));
app.setPath("userData", temp);

const dev = { key: "dev", name: "dev", role: "dev", engine: "codex", open: true, problems: [] };
const qa = { key: "qa", name: "qa", role: "test", engine: "claude", model: "model", effort: "xhigh", open: false, problems: [] };
const launches = [];
const modelAccounts = [];
let online = true;
let damaged = false;
let empty = false;
let replies = 0;
const question = id => ({
  agentId: "dev", name: "dev", engine: "codex", projectDir: "/Projet/Essai", state: "waiting",
  canReply: true, question: { id, text: "Question " + id }
});
const permission = { agentId: "qa", name: "qa", projectDir: "/Projet/Essai", state: "permission" };
const teams = ["simple", "compte", "réglage", "ouverte", "modifiée", "rôle", "connexion", "modèles"].map(id => ({
  id, name: id, agents: [dev, { ...qa, open: id === "ouverte" }]
}));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const answers = {
  "project:current": () => "/Projet/Essai",
  "settings:get": () => ({ language: "fr", systemLocale: "fr", viewMode: "grid", menuHidden: [] }),
  "i18n:load": lang => ({ fr: require("../../renderer/i18n/fr.json"), lang: require("../../renderer/i18n/" + lang + ".json") }),
  "roles:list": () => [{ id: "dev", label: "Dev" }, { id: "test", label: "Test" }],
  "engines:list": () => [{ id: "claude", label: "Claude", installed: true }, { id: "codex", label: "Codex", installed: true }],
  "agents:modelChoices": (role, engine, dir, account) => {
    modelAccounts.push(account);
    return { models: [{ slug: "model", display_name: "Modèle" }], efforts: { model: ["xhigh", "ultra", "future"] } };
  },
  "accounts:list": () => [{ id: "pro", engine: "claude", label: "Pro", connected: true }],
  "team:status": () => [question("A"), permission],
  "team:reply": () => { replies++; return { sent: true }; },
  "team:list": () => damaged || empty ? [] : teams,
  "team:readIssue": () => {
    if (damaged === "copyFailed") throw Error(require("../../renderer/i18n/fr.json")["errors.team.copyFailed"]);
    return damaged;
  },
  "team:plan": async (dir, id, choices) => {
    await sleep(25);
    const agents = teams.find(t => t.id === id).agents;
    const member = { ...agents[1] };
    if (id === "compte" && !choices.qa?.account) member.problems = ["account"];
    if (id === "réglage") {
      member.skip = choices.qa?.skip;
      if (choices.qa?.effort) member.effort = choices.qa.effort;
      member.problems = ["effort"];
      member.account = "perso";
    }
    if (id === "modèles") {
      member.account = choices.qa?.account || "supprimé";
      member.problems = choices.qa?.account ? ["model"] : ["account", "model"];
    }
    if (id === "rôle") member.roleChanged = true;
    if (id === "connexion") member.connected = online;
    return { stamp: "plan-" + id + (choices.qa?.account || ""), missing: member.open ? 0 : 1, ready: !member.open && !member.problems.length, agents: [dev, member] };
  },
  "team:launch": async (dir, id, choices, size, stamp) => {
    launches.push({ id, choices, stamp });
    await sleep(35);
    const changed = id === "modifiée";
    if (!changed) teams.find(t => t.id === id).agents[1].open = true;
    return { changed, agents: [], errors: [], problems: [] };
  }
};
const preload = path.join(root, "preload.js");
const channels = new Set([...fs.readFileSync(preload, "utf8").matchAll(/call\("([^"]+)"\)/g)].map(m => m[1]));
for (const channel of channels) ipcMain.handle(channel, (_event, ...args) => answers[channel] ? answers[channel](...args) : []);

let win;
app.whenReady().then(async () => {
  win = await testWindow({ width: 900, height: 600, webPreferences: { preload } });
  const js = code => win.webContents.executeJavaScript(code).catch(error => {
    throw Error(code, { cause: error });
  });
  async function until(code) {
    for (let i = 0; i < 80; i++) {
      if (await js(code)) return;
      await sleep(50);
    }
    throw Error("État attendu : " + code);
  }
  await win.loadFile(path.join(root, "renderer/index.html"));
  await until("!!window.squadReady");
  await js('document.querySelectorAll("dialog[open]").forEach(d => d.close())');
  await js(`window.saved = id => document.querySelector('.team-saved[data-key="' + id + '"]');
    window.openButton = id => saved(id)?.querySelector(".team-line .primary");
    document.querySelector("#team-btn").click()`);
  await until('openButton("ouverte")?.disabled');
  assert.equal(await js('openButton("ouverte").textContent'), "Équipe déjà ouverte");
  assert.equal(await js('openButton("simple").textContent'), "Ouvrir l’équipe");
  await js('openButton("simple").click(); openButton("simple").click()');
  await until('openButton("simple").disabled');
  assert.equal(launches.length, 1);
  assert.equal(launches[0].stamp, "plan-simple");
  assert(await js('saved("simple").querySelector(".team-plan").hidden'));
  await js('saved("simple").querySelector("[aria-expanded]").click()');
  await until('saved("simple").querySelectorAll(".team-member").length === 2');
  const details = await js('saved("simple").querySelector(".team-plan").textContent');
  for (const word of ["Codex", "Claude", "Test"]) assert(details.includes(word), word);
  await js('for (const id of ["compte", "réglage", "rôle"]) openButton(id).click()');
  await until('saved("compte").querySelector("select") && ["compte","réglage","rôle"].every(id => !saved(id).querySelector(".team-plan").hidden)');
  await until('!!saved("réglage").querySelector("select")');
  assert.equal(launches.length, 1);
  await js('const pick = saved("compte").querySelector("select"); pick.value = "pro"; pick.dispatchEvent(new Event("change"))');
  await until('!saved("compte").querySelector("select")');
  assert.equal(launches.length, 1);
  await js('openButton("compte").click()');
  await until('openButton("compte").disabled');
  assert.equal(launches[1].choices.qa.account, "pro");
  assert.equal(launches[1].stamp, "plan-comptepro");
  await js('openButton("modifiée").click()');
  await until('!saved("modifiée").querySelector(".team-plan").hidden');
  assert.equal(launches.length, 3);
  assert.equal(await js('saved("modifiée").querySelector("[role=status]").textContent'), require("../../renderer/i18n/fr.json")["team.reviewAgain"]);
  assert(modelAccounts.includes("perso"));
  await js('openButton("modèles").click()');
  await until('!!saved("modèles").querySelector("select")');
  await js('const account = saved("modèles").querySelector("select"); account.value = "pro"; account.dispatchEvent(new Event("change"))');
  await until('saved("modèles").querySelector("select")?.options[1]?.value === "" && saved("modèles").textContent.includes("Modèle")');
  assert.equal(modelAccounts.at(-1), "pro");
  assert.equal(launches.length, 3);

  // L’empreinte du main reste identique lorsque seul le compte se déconnecte.
  await js('saved("connexion").querySelector("[aria-expanded]").click()');
  await until('saved("connexion").querySelectorAll(".team-member").length === 2');
  online = false;
  await js('openButton("connexion").click()');
  await until('saved("connexion").querySelector(".team-plan").innerText.includes("Compte déconnecté")');
  assert.equal(launches.length, 3, "déconnexion entre l’aperçu et le clic");

  await js(`document.querySelector("#team-dialog").scrollTop = 0;
    document.querySelector("#team-questions .primary").click();
    window.draft = document.activeElement;
    draft.value = "Mon brouillon";
    draft.setSelectionRange(4, 9)`);
  win.webContents.send("team:changed", [question("B"), permission]);
  await until('document.querySelector("#team-dialog").innerText.includes("Question remplacée")');
  assert(await js('document.activeElement === draft && draft.selectionStart === 4 && draft.selectionEnd === 9'));
  assert.equal(await js('draft.value'), "Mon brouillon");
  assert.equal(await js('document.querySelector("#team-number").textContent'), "2");
  assert.equal(await js('document.querySelector("#team-count").textContent'), "2");
  assert.equal(await js('document.querySelector("#team-questions").childElementCount'), 2);
  assert(await js('draft.closest("article").querySelector(".team-editor button").hidden'));
  await js('draft.closest("article").querySelector(".team-editor button").click()');
  win.webContents.send("team:changed", []);
  await until('document.querySelector("#team-number").textContent === "0"');
  assert(await js('document.querySelector("#team-questions").childElementCount === 0 && draft.value === "Mon brouillon"'));
  win.webContents.send("team:changed", [question("B"), permission]);
  await until('document.querySelector("#team-number").textContent === "2"');
  await js(`const old = draft.closest("article");
    [...old.querySelectorAll("button")].find(b => b.textContent === "Effacer ce brouillon").click()`);
  assert(await js('!draft.isConnected && document.querySelector("#team-questions").innerText.includes("Question B")'));
  assert.equal(replies, 0);
  assert.equal(launches.length, 3);

  async function reopen() {
    await js(`new Promise(resolve => {
      const dialog = document.querySelector("#team-dialog");
      dialog.addEventListener("close", () => resolve(true), { once: true });
      dialog.close();
    })`);
    await js('document.querySelector("#team-btn").click()');
  }
  damaged = true;
  await reopen();
  await until('document.querySelector("#team-dialog").innerText.includes("Équipes illisibles, une copie a été gardée")');
  assert(await js('document.querySelector("#team-unsaved").hidden'));
  damaged = "copyFailed";
  await reopen();
  await until('document.querySelector("#team-alert").textContent.includes("Billy n’a pas pu lire ni sauvegarder le fichier des équipes.")');
  assert(await js('document.querySelector("#team-unsaved").hidden && !document.querySelector("#team-dialog").innerText.includes("une copie a été gardée")'));
  damaged = false;
  empty = true;
  await reopen();
  await until('!document.querySelector("#team-unsaved").hidden');
  assert(await js('!document.querySelector("#team-dialog").innerText.includes("Équipes illisibles")'));
  empty = false;
  await reopen();
  await until('openButton("ouverte")?.disabled');
  assert(await js('!document.querySelector("#team-dialog").innerText.includes("Équipes illisibles")'));
  await js('openButton("réglage").click()');
  await until('saved("réglage").querySelector("select")?.options.length === 5');
  win.webContents.setZoomFactor(2);
  for (const [language, effort, ultra, include, attention, open] of [
    ["fr", "Très élevé", "Ultra élevé", "Inclure à nouveau", "Attend ta réponse", "Équipe déjà ouverte"],
    ["en", "Very high", "Ultra high", "Include again", "Waiting for your reply", "Team already open"],
  ]) {
    await js(`setLanguage(${JSON.stringify(language)})`);
    await until(`saved("réglage").querySelector("select")?.options[2]?.text === ${JSON.stringify(effort)}`);
    const labels = await js(`[...saved("réglage").querySelector("select").options].slice(2).map(o => [o.value, o.text])`);
    assert.deepEqual(labels, [["xhigh", effort], ["ultra", ultra], ["future", "future"]]);
    assert(await js(`saved("réglage").querySelector(".team-plan").innerText.includes(${JSON.stringify(effort)})`));
    assert(await js(`document.querySelector("#team-btn").getAttribute("aria-label").includes(${JSON.stringify(attention)})`));
    assert.equal(await js('openButton("ouverte").textContent'), open);
    assert(await js(`(() => {
      const field = saved("réglage").querySelector("select");
      field.scrollIntoView({ block: "nearest" });
      const rect = field.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
    })()`));
    await js(`[...saved("réglage").querySelectorAll(".team-member button")].find(b => b.textContent === t("team.skip")).click()`);
    await until(`[...saved("réglage").querySelectorAll(".team-member button")].some(b => b.textContent === ${JSON.stringify(include)})`);
    await js(`[...saved("réglage").querySelectorAll(".team-member button")].find(b => b.textContent === t("team.include")).click()`);
    await until('saved("réglage").querySelector("select")?.options.length === 5');
  }
  await js(`const effort = saved("réglage").querySelector("select"); effort.value = "ultra"; effort.dispatchEvent(new Event("change"))`);
  await until('saved("réglage").querySelector(".team-plan").innerText.includes("Ultra high")');
  console.log("OK · niveaux FR/EN, choix brut, libellés de Mon équipe et zoom 200 %");
  console.log("OK · ouverture directe, compte, rôle, réglage, double clic, plan modifié, déconnexion, brouillon, fichier illisible");
}).catch(err => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => {
  win?.destroy();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  app.exit(process.exitCode || 0);
});
