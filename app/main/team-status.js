// État de chaque agent pour l'écran « Mon équipe ». Lu dans le journal de session local et sur l'écran du terminal :
// rien n'est demandé à l'assistant (0 quota). Ce qui n'est pas sûr reste « unknown ».
"use strict";
const fs = require("fs");
const crypto = require("crypto");
const { wantsReport } = require("./tasks");
const { newLines } = require("./usage");

const TAIL = 2 * 1024 * 1024; // conversation reprise : seulement la fin du journal
const SILENT = 15000;         // un assistant qui travaille anime son écran ; au-delà, on ne sait plus
const JOB = 140, ASK = 300, FULL = 6000;

const clean = (s) => String(s || "").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]|\p{Cf}/gu, " ");
const cut = (s, max) => (s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s);
const texts = (content) => (typeof content === "string" ? content : (Array.isArray(content) ? content : []).filter((x) => x && x.type === "text").map((x) => x.text).join("\n"));

// Demande reçue par l'agent -> { from, text } ; null : ligne sans travail (commande locale, message de l'application).
function readPrompt(raw) {
  const text = String(raw || "").replace(/<\/?pasted_content[^>]*>/g, "").trim();
  const m = /^\[Message de @([a-z0-9_-]+)\]\s*/i.exec(text);
  if (!m && (!text || text.startsWith("<") || text.startsWith("This session is being continued"))) return null;
  if (m && m[1] === "squad") return null;
  const body = clean(m ? text.slice(m[0].length) : text);
  const line = body.replace(/^\s*t[âa]che\s*:\s*/i, "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  return { from: m ? m[1] : "player", text: cut(line.replace(/\s+/g, " "), JOB), task: m ? wantsReport(body, /^chef(-\d+)?$/.test(m[1])) : true };
}

// Dernière ligne qui finit par « ? » : l'assistant a rendu la main sur une question.
function readQuestion(message) {
  const full = clean(message).trim();
  const last = full.split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
  if (!/[?？][\s*_)»"”'’`]*$/.test(last)) return null;
  const text = cut(last.replace(/^[-*#>\s]+/, "").replace(/\*\*|__|`/g, "").trim(), ASK);
  return { text, full: cut(full, FULL), cut: full.length > FULL };
}

const newTurn = () => ({ file: null, offset: 0, phase: null, at: 0, startedAt: 0, job: null, message: null, turnId: null, pending: new Map(), prompts: 0, last: "", asked: false, badModel: 0 });

function begin(s, at, raw) {
  const p = raw === undefined ? null : readPrompt(raw);
  // une réponse à sa question, ou un simple message d'un coéquipier : le travail en cours reste le même
  // (Codex annonce le début du tour avant d'écrire le texte reçu)
  if (s.phase !== "working") s.asked = s.phase === "done" && !!s.message && !!readQuestion(s.message);
  const answer = p && p.from === "player" && s.asked;
  if (p && (!s.job || (p.task && !answer))) s.job = { text: p.text, from: p.from };
  if (s.phase !== "working") Object.assign(s, { phase: "working", at });
  s.message = null;
  if (raw !== undefined) { s.prompts++; s.last = String(raw); s.at = at; s.asked = false; s.pending.clear(); }
}
const end = (s, phase, at, message, id) => Object.assign(s, { phase, at, message: message || null, turnId: id || null });

function readClaudeLine(s, j) {
  if (j.isSidechain || !["user", "assistant"].includes(j.type) || !j.message) return;
  const at = Date.parse(j.timestamp) || 0, content = j.message.content;
  if (j.type === "assistant") {
    if (j.isApiErrorMessage) { if (/issue with the selected model/i.test(texts(content))) s.badModel = at; return end(s, "error", at); }
    const stop = j.message.stop_reason;
    if (stop && stop !== "tool_use" && stop !== "pause_turn") {
      const text = texts(content);
      return end(s, "done", at, text || (s.phase === "done" ? s.message : null), j.uuid);
    }
    begin(s, at);
    for (const x of Array.isArray(content) ? content : []) if (x && x.type === "tool_use") s.pending.set(x.id, x.name);
    return;
  }
  const results = (Array.isArray(content) ? content : []).filter((x) => x && x.type === "tool_result");
  for (const x of results) s.pending.delete(x.tool_use_id);
  const text = texts(content);
  if (text.startsWith("[Request interrupted by user")) { s.pending.clear(); return end(s, "interrupted", at); }
  if (results.length || j.isMeta) return;
  if (/^<(command-|local-command|bash-)/.test(text.trim())) return;
  begin(s, at, text);
}

function readCodexLine(s, j) {
  const p = j.payload;
  if (j.type !== "event_msg" || !p) return;
  const at = Date.parse(j.timestamp) || 0;
  if (p.type === "task_started") begin(s, at);
  else if (p.type === "item_completed" && p.item && p.item.type === "UserMessage") begin(s, at, texts(p.item.content));
  else if (p.type === "turn_aborted") end(s, "interrupted", at);
  else if (p.type === "task_complete") p.error ? end(s, "error", at) : end(s, "done", at, p.last_agent_message, p.turn_id);
}

// Lit ce qui a été ajouté au journal depuis la dernière fois.
function readTurn(s, engine, file) {
  if (!file) return s;
  try {
    if (s.file !== file) {
      // conversation vidée : le dernier travail reste affiché, sa question n'a plus de sens
      const kept = s.phase === "working" ? {} : { phase: s.phase, at: s.at };
      Object.assign(s, newTurn(), { job: s.job, prompts: s.prompts, last: s.last, ...kept, file, offset: Math.max(0, fs.statSync(file).size - TAIL) });
    }
    for (const line of newLines(s)) {
      let j;
      try { j = JSON.parse(line); } catch (e) { continue; }
      if (j && typeof j === "object") (engine === "codex" ? readCodexLine : readClaudeLine)(s, j);
    }
  } catch (e) {}
  return s;
}

// Identifiant à usage unique : cette réponse-là, dans ce processus-là.
const questionOf = (s, run) => {
  const q = s.phase === "done" && s.message && s.turnId ? readQuestion(s.message) : null;
  return q && { id: crypto.createHash("sha256").update([run, s.file, s.turnId, s.at].join("\n")).digest("hex").slice(0, 24), ...q };
};

// s = { status, bornAt, dialog, busy, quiet (ms), composer (saisie reconnue), waitingOn } ; turn = readTurn
// -> { state, at (0 = heure du changement constaté), error, ask }
function resolveState(s, turn) {
  const is = (state, at = 0, more = {}) => ({ state, at, error: false, ask: false, waitingOn: [], ...more });
  if (s.status === "paused") return is("paused");
  if (s.status === "exited") return is("stopped");
  if (s.dialog) return is([...turn.pending.values()].includes("AskUserQuestion") ? "waiting" : "permission");
  if (s.status !== "ready") return is("starting");
  // travail d'un processus précédent, coupé avant la fin
  const phase = turn.phase === "working" && turn.at < s.bornAt ? "interrupted" : turn.phase;
  if (phase === "working") return s.busy || s.quiet < SILENT ? is("working", turn.at) : is("unknown");
  if (s.busy) return is("working");
  if (phase === "error") return is("unknown", turn.at, { error: true });
  if (phase === "done" && turn.message && readQuestion(turn.message)) return is("waiting", turn.at, { ask: true });
  if (s.waitingOn.length) return is("idle", turn.at, { waitingOn: s.waitingOn });
  if (phase === "done") return is("finished", turn.at);
  return s.composer ? is("idle", phase ? turn.at : 0) : is("unknown");
}

module.exports = { newTurn, readTurn, resolveState, questionOf, readPrompt, readQuestion, SILENT };
