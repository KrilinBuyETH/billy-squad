// Modèle et effort choisis pour UN agent (menu de son en-tête). Vide = réglage du rôle.
// Jamais de « /model » ni « /effort » dans le terminal : Claude les enregistre comme défauts du joueur (vérifié, 2.1.357).
const fs = require("fs");
const { MODEL, EFFORTS } = require("./settings");
const { t } = require("./i18n");

const EFFORT = /^[a-z][a-z0-9_-]{0,20}$/;
const MAX_READ = 4 * 1024 * 1024;

// Choix mémorisé (projects.json) : une valeur abîmée est ignorée, l'agent doit toujours pouvoir s'ouvrir.
function cleanChoice(c) {
  const model = c && typeof c.model === "string" && MODEL.test(c.model) ? c.model : "";
  const effort = c && typeof c.effort === "string" && EFFORT.test(c.effort) ? c.effort : "";
  return { model, effort };
}

const levels = (settings, engine, model) => (settings ? settings.effortsFor(engine, model) : EFFORTS[engine] || []);

function roleValues(settings, role, engine) {
  const fallback = (role.model || {})[engine] || "";
  return {
    model: (settings && settings.model(role.id, engine)) || fallback,
    effort: (settings && settings.effort(role.id, engine, fallback)) || "",
  };
}

// Valeurs passées au lancement. Un effort que le modèle ne connaît pas n'est pas transmis.
function resolveChoice(settings, role, engine, choice) {
  const own = cleanChoice(choice), base = roleValues(settings, role, engine);
  const model = own.model || base.model;
  const known = levels(settings, engine, model);
  return { model, effort: [own.effort, base.effort].find((x) => x && known.includes(x)) || "" };
}

function modelsFor(settings, engine, current = "") {
  const list = settings ? settings.modelCatalog()[engine] || [] : [];
  return current && !list.some((m) => m.slug === current) ? list.concat({ slug: current, display_name: current }) : list;
}

// Demande de l'interface : seules les valeurs du catalogue (ou le choix déjà en place) sont acceptées.
function checkChoice(settings, role, engine, wanted, current) {
  if (!wanted || typeof wanted !== "object" || typeof wanted.model !== "string" || typeof wanted.effort !== "string") throw new Error(t("errors.settings.invalidModel"));
  const { model, effort } = wanted;
  if (model && !(MODEL.test(model) && modelsFor(settings, engine, current.model).some((m) => m.slug === model))) throw new Error(t("errors.settings.invalidModel"));
  const used = model || roleValues(settings, role, engine).model;
  if (effort && !levels(settings, engine, used).includes(effort)) throw new Error(t("errors.settings.invalidEffort"));
  return { model, effort };
}

// Contenu du menu.
function choiceInfo(settings, role, engine, choice) {
  const base = roleValues(settings, role, engine);
  const models = modelsFor(settings, engine, choice.model);
  const efforts = { "": levels(settings, engine, base.model) };
  for (const m of models) efforts[m.slug] = levels(settings, engine, m.slug);
  return { engine, models, efforts, role: base, chosen: { ...choice } };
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

module.exports = { cleanChoice, resolveChoice, checkChoice, choiceInfo, readClaudeActual, readCodexActual };
