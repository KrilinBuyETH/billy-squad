// Réglages de l'application : seuil d'alerte du contexte et modèle de chaque rôle.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { t } = require("./i18n");
const { readJson, writeJson } = require("./json-store");

const DEFAULT_LIMIT = 150000;
const MODEL = /^[A-Za-z0-9._\[\]-]{1,60}$/;
const EFFORTS = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh"],
};
const SANDBOX_MODES = ["read-only", "workspace-write", "danger-full-access"];
const APPROVAL_POLICIES = ["on-request", "never"];

// Seul le catalogue des modèles est lu dans ~/.codex.
function readCodexModels(cacheFile) {
  try {
    const file = cacheFile || path.join(os.homedir(), ".codex", "models_cache.json");
    const cache = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(cache.models) ? cache.models : [];
  } catch (e) { return []; }
}

function modelCatalog(cacheFile) {
  const claude = ["opus", "sonnet", "haiku", "fable"].map((slug) => ({ slug, display_name: slug === "fable" ? "Fable" : slug }));
  const codex = [];
  const seen = new Set();
  for (const model of readCodexModels(cacheFile)) {
    if (!model || model.visibility !== "list" || typeof model.slug !== "string" || !MODEL.test(model.slug) || seen.has(model.slug)) continue;
    seen.add(model.slug);
    codex.push({ slug: model.slug, display_name: typeof model.display_name === "string" && model.display_name.trim() ? model.display_name : model.slug });
  }
  return { claude, codex, pattern: MODEL.source };
}

function effortCatalog(cacheFile) {
  const byModel = Object.create(null);
  for (const model of readCodexModels(cacheFile)) {
    if (!model || typeof model.slug !== "string" || !Array.isArray(model.supported_reasoning_levels)) continue;
    const levels = model.supported_reasoning_levels.map((level) => level?.effort);
    const values = [...new Set(levels.filter((value) => typeof value === "string" && /^[a-z][a-z0-9_-]*$/.test(value)))];
    if (values.length) byModel[model.slug] = values;
  }
  return { ...EFFORTS, byModel };
}
function effortLevels(engine, model, cacheFile) {
  if (!Object.hasOwn(EFFORTS, engine)) return [];
  if (engine !== "codex" || !model) return EFFORTS[engine];
  return effortCatalog(cacheFile).byModel[model] || EFFORTS.codex;
}

function createSettings(dataDir, cacheFile) {
  const file = path.join(dataDir, "settings.json");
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
  function setModel(role, engine, value, defaultModel = "") {
    value = String(value || "").trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(role) || !["claude", "codex"].includes(engine)) throw new Error(t("errors.settings.unknownRoleEngine"));
    if (value && !MODEL.test(value)) throw new Error(t("errors.settings.invalidModel"));
    const data = read();
    const all = data.models || {};
    all[role] = { ...all[role], [engine]: value };
    const configured = data.efforts?.[role]?.[engine];
    if (configured && !effortLevels(engine, value || defaultModel, cacheFile).includes(configured)) {
      delete data.efforts[role][engine];
      if (!Object.keys(data.efforts[role]).length) delete data.efforts[role];
    }
    write({ ...data, models: all });
    return all;
  }
  const efforts = () => read().efforts || {};
  const effortChoices = (role, engine, defaultModel = "") => effortLevels(engine, model(role, engine) || defaultModel, cacheFile);
  const effort = (role, engine, defaultModel = "") => {
    const value = (efforts()[role] || {})[engine] || "";
    return effortChoices(role, engine, defaultModel).includes(value) ? value : "";
  };
  function setEffort(role, engine, value, defaultModel = "") {
    value = String(value || "").trim();
    if (!/^[a-z0-9_-]{1,30}$/.test(role) || !Object.hasOwn(EFFORTS, engine)) throw new Error(t("errors.settings.unknownRoleEngine"));
    if (value && !effortChoices(role, engine, defaultModel).includes(value)) throw new Error(t("errors.settings.invalidEffort"));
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
  return { limit, setLimit, models, model, setModel, modelCatalog: () => modelCatalog(cacheFile), efforts, effort, setEffort, effortChoices, effortCatalog: () => effortCatalog(cacheFile), effortsFor: (engine, model) => effortLevels(engine, model, cacheFile), codexRights, codexRight, setCodexRight, prefs, setPref };
}

module.exports = { createSettings, MODEL, EFFORTS, SANDBOX_MODES, APPROVAL_POLICIES };
