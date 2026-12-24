// Reçoit le JSON de la statusline Claude Code. Seuls les limites d'abonnement, le modèle et l'effort sont conservés.
"use strict";
const fs = require("fs");
const path = require("path");

function limit(percent, resetsAt) {
  if (!Number.isFinite(percent)) return null;
  return {
    percent: Math.min(100, Math.max(0, percent)),
    resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 && resetsAt <= 8.64e15 ? resetsAt : null,
  };
}

function parseClaudeLimits(rateLimits) {
  const primary = rateLimits?.five_hour;
  const secondary = rateLimits?.seven_day;
  return {
    primary: limit(primary?.used_percentage, primary?.resets_at * 1000),
    secondary: limit(secondary?.used_percentage, secondary?.resets_at * 1000),
  };
}

function readClaudeAccountLimits(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      primary: limit(saved.primary?.percent, saved.primary?.resetsAt),
      secondary: limit(saved.secondary?.percent, saved.secondary?.resetsAt),
    };
  } catch (e) { return { primary: null, secondary: null }; }
}

function saveLimits(file, data) {
  if (!file) return;
  const limits = parseClaudeLimits(data?.rate_limits);
  // Avant la première réponse, Claude peut ne transmettre aucune mesure.
  if (!limits.primary && !limits.secondary) return;
  save(file, limits);
}

function save(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

// Modèle et effort de cet agent (lus par agent-model.js).
function saveModel(file, data) {
  if (!file || !data?.model?.id) return;
  save(file, { model: data.model.id, name: data.model.display_name || "", effort: data.effort?.level || "" });
}

if (require.main === module) {
  // Une statusline indisponible ne doit jamais interrompre Claude Code.
  let data = null;
  try { data = JSON.parse(fs.readFileSync(0, "utf8")); } catch (e) {}
  try { saveLimits(process.argv[2], data); } catch (e) {}
  try { saveModel(process.argv[3], data); } catch (e) {}
}

module.exports = { parseClaudeLimits, readClaudeAccountLimits };
