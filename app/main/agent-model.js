// Modèle et effort choisis pour UN agent (menu de son en-tête). Vide = réglage du rôle.
// Jamais de « /model » ni « /effort » dans le terminal : Claude les enregistre comme défauts du joueur (vérifié, 2.1.357).
const fs = require("fs");
const { MODEL, permits, levelsFor } = require("./model-lists");
const { t } = require("./i18n");

const EFFORT = /^[a-z][a-z0-9_-]{0,20}$/;
const MAX_READ = 4 * 1024 * 1024;

// Choix mémorisé (projects.json) : une valeur abîmée est ignorée, l'agent doit toujours pouvoir s'ouvrir.
function cleanChoice(c) {
  const model = c && typeof c.model === "string" && MODEL.test(c.model) ? c.model : "";
  const effort = c && typeof c.effort === "string" && EFFORT.test(c.effort) ? c.effort : "";
  return { model, effort };
}

// list : liste du compte de l'agent (model-lists.js). Le réglage du rôle est commun à tous les comptes : il peut ne pas y être.
function roleValues(settings, role, engine) {
  return {
    model: (settings && settings.model(role.id, engine)) || (role.model || {})[engine] || "",
    effort: (settings && (settings.efforts()[role.id] || {})[engine]) || "",
  };
}

// Valeurs passées au lancement, choix gardé et ce que le compte ne propose pas ({ model, effort }, ou null).
// Modèle refusé : réglage du rôle s'il est proposé, sinon modèle par défaut du compte.
function settle(settings, role, engine, choice, list) {
  const own = cleanChoice(choice), base = roleValues(settings, role, engine), refused = { model: "", effort: "" };
  if (!permits(list, own.model)) { refused.model = own.model; own.model = ""; }
  let model = own.model || base.model;
  if (!permits(list, model)) { refused.model = refused.model || model; model = ""; }
  const known = levelsFor(list, model);
  if (own.effort && !known.includes(own.effort)) { refused.effort = own.effort; own.effort = ""; }
  // effort du rôle : prévu pour le modèle du rôle, il ne vaut une alerte que là
  if (!own.effort && base.effort && !known.includes(base.effort) && !own.model) refused.effort = refused.effort || base.effort;
  const effort = own.effort || (known.includes(base.effort) ? base.effort : "");
  return { choice: own, launched: { model, effort }, refused: refused.model || refused.effort ? refused : null };
}

const modelsFor = (list, current = "") => (current && !list.models.some((m) => m.slug === current) ? list.models.concat({ slug: current, display_name: current }) : list.models);

// Demande de l'interface : seules les valeurs proposées au compte (ou le choix déjà en place) sont acceptées.
function checkChoice(settings, role, engine, wanted, current, list) {
  if (!wanted || typeof wanted !== "object" || typeof wanted.model !== "string" || typeof wanted.effort !== "string") throw new Error(t("errors.settings.invalidModel"));
  const { model, effort } = wanted;
  if (model && !(MODEL.test(model) && modelsFor(list, current.model).some((m) => m.slug === model))) throw new Error(t("errors.settings.invalidModel"));
  const base = roleValues(settings, role, engine).model;
  if (effort && !levelsFor(list, model || (permits(list, base) ? base : "")).includes(effort)) throw new Error(t("errors.settings.invalidEffort"));
  return { model, effort };
}

// Contenu du menu. known = false : liste du compte pas encore connue.
function choiceInfo(settings, role, engine, choice, list) {
  const wanted = roleValues(settings, role, engine), { launched } = settle(settings, role, engine, null, list);
  const models = modelsFor(list, choice.model);
  const efforts = { "": levelsFor(list, launched.model) };
  for (const m of models) efforts[m.slug] = levelsFor(list, m.slug);
  return { engine, known: list.known, models, efforts, role: launched, roleRefused: launched.model === wanted.model ? "" : wanted.model, chosen: { ...choice } };
}

// L'assistant tourne-t-il avec un autre modèle que celui demandé ? Un alias (opus…) vaut pour toute sa famille.
function otherModel(engine, asked, actual) {
  if (!asked || !actual) return false;
  if (engine === "codex") return asked !== actual;
  const strip = (x) => x.replace(/\[1m\]$/, "").toLowerCase(), a = strip(asked), b = strip(actual);
  if (["default", "best", "opusplan"].includes(a)) return false;
  return a.startsWith("claude-") ? !b.startsWith(a) && !a.startsWith(b) : !b.includes(a);
}

const text = (v) => (typeof v === "string" && v ? v.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 60) : "");

// Claude : dernière mesure écrite par claude-statusline.js pour cet agent.
function readClaudeActual(file) {
  try {
    if (fs.statSync(file).size > 65536) return null;
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return text(j.model) ? { model: text(j.model), name: text(j.name) || text(j.model), effort: text(j.effort) } : null;
  } catch (e) { return null; }
}

// Codex : chaque tour note son modèle dans le journal. On ne lit que ce qui est ajouté depuis le lancement.
function readCodexActual(state, file) {
  let last = null;
  try {
    const size = fs.statSync(file).size;
    if (state.file !== file) {
      state.offset = state.skip && state.skip.file === file ? state.skip.size : 0;
      state.file = file;
    }
    // gros journal : seulement la fin, l'application ne doit pas se figer
    state.offset = Math.max(state.offset, size - MAX_READ);
    while (size > state.offset) {
      const buf = Buffer.alloc(Math.min(size - state.offset, MAX_READ));
      const fd = fs.openSync(file, "r");
      let read;
      try { read = fs.readSync(fd, buf, 0, buf.length, state.offset); } finally { fs.closeSync(fd); }
      if (!read) break;
      const end = buf.lastIndexOf(10, read - 1);
      if (end < 0) { if (read === MAX_READ) { state.offset += read; continue; } break; } // ligne géante : passée ; ligne en cours : plus tard
      state.offset += end + 1;
      for (const line of buf.toString("utf8", 0, end).split("\n")) {
        if (!line.includes('"turn_context"')) continue;
        try {
          const j = JSON.parse(line);
          if (j.type === "turn_context" && text(j.payload.model)) last = { model: text(j.payload.model), name: text(j.payload.model), effort: text(j.payload.effort) };
        } catch (e) {}
      }
    }
  } catch (e) {}
  return last;
}

module.exports = { cleanChoice, settle, otherModel, checkChoice, choiceInfo, readClaudeActual, readCodexActual };
