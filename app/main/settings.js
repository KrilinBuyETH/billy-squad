// Réglages de l'application : seuil d'alerte du contexte et modèle de chaque rôle.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { t } = require("./i18n");
const { readJson, writeJson } = require("./json-store");
const { codexList, unknownList, levelsFor, MODEL, EFFORTS } = require("./model-lists");

const DEFAULT_LIMIT = 150000;
const SANDBOX_MODES = ["read-only", "workspace-write", "danger-full-access"];
const APPROVAL_POLICIES = ["on-request", "never"];

// Sans liste donnée (compte inconnu de l'appelant) : celle du compte Codex Principal, seul fichier lu dans ~/.codex.
function principalList(engine, cacheFile) {
  if (engine !== "codex") return unknownList(engine);
  try { return codexList(JSON.parse(fs.readFileSync(cacheFile || path.join(os.homedir(), ".codex", "models_cache.json"), "utf8"))); }
  catch (e) { return unknownList("codex"); }
}
const effortLevels = (engine, model, list) => (Object.hasOwn(EFFORTS, engine) ? levelsFor(list, model) : []);

function createSettings(dataDir, cacheFile) {
  const file = path.join(dataDir, "settings.json");
  // lists = { claude, codex } : listes des comptes concernés (model-lists.js)
  const list = (engine) => principalList(engine, cacheFile);
  const both = (lists) => lists || { claude: list("claude"), codex: list("codex") };
  const modelCatalog = (lists) => { const { claude, codex } = both(lists); return { claude: claude.models, codex: codex.models, known: { claude: claude.known, codex: codex.known }, pattern: MODEL.source }; };
  const effortCatalog = (lists) => { const { claude, codex } = both(lists); return { claude: levelsFor(claude, ""), codex: levelsFor(codex, ""), byModel: codex.byModel, claudeByModel: claude.byModel }; };
  const read = () => readJson(file, {});
  const write = (all) => writeJson(file, all);
  const limit = () => read().contextLimit || DEFAULT_LIMIT;
  function setLimit(n) {
    n = Math.round(Number(n));
    if (!(n >= 10000 && n <= 2000000)) throw new Error(t("errors.settings.threshold"));
    write({ ...read(), contextLimit: n });
    return n;
  }
  const models = () => read().models || {};
  const model = (role, engine) => (models()[role] || {})[engine] || "";
  // modèle vide = celui par défaut de l'assistant
  function setModel(role, engine, value, defaultModel = "", known = list(engine)) {
    value = String(value || "").trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(role) || !["claude", "codex"].includes(engine)) throw new Error(t("errors.settings.unknownRoleEngine"));
    if (value && !MODEL.test(value)) throw new Error(t("errors.settings.invalidModel"));
    const data = read();
    const all = data.models || {};
    all[role] = { ...all[role], [engine]: value };
    const configured = data.efforts?.[role]?.[engine];
    if (configured && !effortLevels(engine, value || defaultModel, known).includes(configured)) {
      delete data.efforts[role][engine];
      if (!Object.keys(data.efforts[role]).length) delete data.efforts[role];
    }
    write({ ...data, models: all });
    return all;
  }
  const efforts = () => read().efforts || {};
  const effortChoices = (role, engine, defaultModel = "", known = list(engine)) => effortLevels(engine, model(role, engine) || defaultModel, known);
  const effort = (role, engine, defaultModel = "") => {
    const value = (efforts()[role] || {})[engine] || "";
    return effortChoices(role, engine, defaultModel).includes(value) ? value : "";
  };
  function setEffort(role, engine, value, defaultModel = "", known = list(engine)) {
    value = String(value || "").trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(role) || !Object.hasOwn(EFFORTS, engine)) throw new Error(t("errors.settings.unknownRoleEngine"));
    if (value && !effortChoices(role, engine, defaultModel, known).includes(value)) throw new Error(t("errors.settings.invalidEffort"));
    const all = efforts();
    all[role] = { ...all[role], [engine]: value };
    if (!value) delete all[role][engine];
    if (!Object.keys(all[role]).length) delete all[role];
    write({ ...read(), efforts: all });
    return all;
  }
  const codexRights = () => read().codexRights || {};
  const codexRight = (role) => ({ sandboxMode: "", approvalPolicy: "", ...(codexRights()[role] || {}) });
  function setCodexRight(role, key, value) {
    value = String(value || "").trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(role)) throw new Error(t("errors.settings.unknownRoleEngine"));
    const choices = { sandboxMode: SANDBOX_MODES, approvalPolicy: APPROVAL_POLICIES };
    if (!Object.hasOwn(choices, key) || (value && !choices[key].includes(value))) throw new Error(t("errors.settings.invalidCodexRight"));
    const all = codexRights();
    all[role] = { ...codexRight(role), [key]: value };
    if (!all[role].sandboxMode && !all[role].approvalPolicy) delete all[role];
    write({ ...read(), codexRights: all });
    return all;
  }
  // Préférences d'affichage : langue, thème, taille du texte des terminaux
  const CHOICES = { language: ["system", "fr", "en"], theme: ["system", "light", "dark"], viewMode: ["grid", "tabs"] };
  const MENU = ["team", "tools", "extensions", "help", "connectors", "catalog", "services", "skills", "assets", "links", "accounts"]; // entrées de la barre du haut masquables
  const FONT = { min: 9, max: 28, def: 13 };
  function prefs() {
    const r = read();
    return {
      language: CHOICES.language.includes(r.language) ? r.language : "system",
      theme: CHOICES.theme.includes(r.theme) ? r.theme : "system",
      viewMode: CHOICES.viewMode.includes(r.viewMode) ? r.viewMode : "grid",
      notifications: r.notifications !== false, // alertes « attend ta réponse » : activées par défaut
      notifyDone: r.notifyDone !== false, // alertes « a fini » : activées par défaut
      menuHidden: Array.isArray(r.menuHidden) ? r.menuHidden.filter((x) => MENU.includes(x)) : [],
      checkUpdatesOnStartup: r.checkUpdatesOnStartup !== false,
      termFontSize: Number.isInteger(r.termFontSize) && r.termFontSize >= FONT.min && r.termFontSize <= FONT.max ? r.termFontSize : FONT.def,
    };
  }
  function setPref(key, value) {
    if (key === "termFontSize") {
      value = Math.round(Number(value));
      if (!(value >= FONT.min && value <= FONT.max)) throw new Error(t("errors.settings.fontSize", { min: FONT.min, max: FONT.max }));
    } else if (key === "notifications" || key === "notifyDone") {
      value = !!value;
    } else if (key === "checkUpdatesOnStartup") {
      if (typeof value !== "boolean") throw new Error(t("errors.settings.unknown"));
    } else if (key === "menuHidden") {
      if (!Array.isArray(value)) throw new Error(t("errors.settings.unknown"));
      value = [...new Set(value.filter((x) => MENU.includes(x)))];
    } else if (!Object.hasOwn(CHOICES, key) || !CHOICES[key].includes(value)) throw new Error(t("errors.settings.unknown"));
    write({ ...read(), [key]: value });
    return prefs();
  }
  return { limit, setLimit, models, model, setModel, list, modelCatalog, efforts, effort, setEffort, effortChoices, effortCatalog, codexRights, codexRight, setCodexRight, prefs, setPref };
}

module.exports = { createSettings, MODEL, EFFORTS, SANDBOX_MODES, APPROVAL_POLICIES };
