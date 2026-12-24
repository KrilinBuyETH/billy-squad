// Consommation de chaque agent, lue dans les fichiers de session locaux (rien n'est envoyé nulle part).
const fs = require("fs");
const os = require("os");
const path = require("path");

// home : dossier de config du compte de l'agent (voir accounts.js) ; sans lui, le compte Principal
const claudeHome = (home) => home || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const codexHome = (home) => home || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
const entries = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; } };

function findClaude(sessionId, home) {
  const base = path.join(claudeHome(home), "projects");
  for (const d of entries(base)) {
    const file = path.join(base, d.name, sessionId + ".jsonl");
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// Codex choisit lui-même son identifiant : on reconnaît la session à celui glissé dans les consignes.
// L'identifiant d'une conversation Codex est à la fin du nom de son fichier.
const threadIdOf = (file) => (/([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i.exec(file) || [])[1] || null;

function findCodexById(threadId, home) {
  const walk = (dir, depth) => {
    for (const d of entries(dir)) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { const hit = depth < 3 && walk(full, depth + 1); if (hit) return hit; }
      else if (d.name.endsWith(threadId + ".jsonl")) return full;
    }
    return null;
  };
  return walk(path.join(codexHome(home), "sessions"), 0);
}

function headOf(file) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(256 * 1024);
      return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
    } finally { fs.closeSync(fd); }
  } catch (e) { return ""; }
}

function findCodex(agent) {
  if (agent.threadId) return findCodexById(agent.threadId, agent.home);
  const found = [];
  const walk = (dir, depth) => {
    for (const d of entries(dir)) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      if (!d.name.endsWith(".jsonl")) continue;
      try {
        const st = fs.statSync(full);
        if (st.birthtimeMs >= agent.startedAt - 5000) found.push({ full, born: st.birthtimeMs });
      } catch (e) {}
    }
  };
  walk(path.join(codexHome(agent.home), "sessions"), 0);
  found.sort((a, b) => a.born - b.born);
  for (const f of found) {
    if (headOf(f.full).includes(agent.sessionId)) return f.full;
  }
  return null;
}

// Lit seulement les lignes complètes ajoutées depuis la dernière fois.
function newLines(state) {
  const size = fs.statSync(state.file).size;
  if (size <= state.offset) return [];
  const buf = Buffer.alloc(size - state.offset);
  const fd = fs.openSync(state.file, "r");
  try { fs.readSync(fd, buf, 0, buf.length, state.offset); } finally { fs.closeSync(fd); }
  const end = buf.lastIndexOf(10);
  if (end < 0) return [];
  state.offset += end + 1;
  return buf.toString("utf8", 0, end).split("\n");
}

const KINDS = ["fresh", "cacheWrite", "cacheRead", "output"];
const zero = () => ({ fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, calls: 0 });
const add = (a, b) => { for (const k in a) a[k] += b[k] || 0; return a; };

function readClaude(state, lines) {
  for (const line of lines) {
    let j;
    try { j = JSON.parse(line); } catch (e) { continue; }
    const m = j.type === "assistant" && j.message;
    if (!m || !m.usage) continue;
    const u = m.usage;
    const now = { fresh: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 };
    if (!KINDS.some((k) => now[k])) continue; // messages fabriqués par Claude Code (aucun appel)
    state.messages.set(m.id, now); // une réponse est écrite sur plusieurs lignes : comptée une fois
    state.context = now.fresh + now.cacheWrite + now.cacheRead;
    state.lastCall = Date.parse(j.timestamp) || state.lastCall;
  }
  const t = zero();
  for (const m of state.messages.values()) add(t, { ...m, calls: 1 });
  state.totals = t;
}

function codexLimit(limit, minutes) {
  if (!limit || !Number.isFinite(limit.used_percent)) return null;
  if (limit.window_minutes != null && limit.window_minutes !== minutes) return null;
  const reset = limit.resets_at * 1000;
  return {
    percent: Math.min(100, Math.max(0, limit.used_percent)),
    resetsAt: Number.isFinite(reset) && reset > 0 && reset <= 8.64e15 ? reset : null,
  };
}

function codexLimits(rateLimits) {
  return {
    primary: codexLimit(rateLimits?.primary, 300),
    secondary: codexLimit(rateLimits?.secondary, 10080),
  };
}

function readCodex(state, lines) {
  for (const line of lines) {
    if (!line.includes('"token_count"')) continue;
    let p, at;
    try { const j = JSON.parse(line); p = j.payload; at = Date.parse(j.timestamp); } catch (e) { continue; }
    const total = p && p.info && p.info.total_token_usage;
    if (total) {
      const cacheRead = total.cached_input_tokens || 0;
      const cacheWrite = total.cache_write_input_tokens || 0;
      const before = state.totals || zero();
      const now = { fresh: (total.input_tokens || 0) - cacheRead - cacheWrite, cacheWrite, cacheRead, output: total.output_tokens || 0 };
      // Codex répète parfois la même ligne : un appel = un total qui change
      now.calls = before.calls + (KINDS.some((k) => now[k] !== before[k]) ? 1 : 0);
      state.totals = now;
      state.lastCall = at || state.lastCall;
      state.context = (p.info.last_token_usage || {}).input_tokens || 0;
      state.contextMax = p.info.model_context_window || null;
    }
    const limits = codexLimits(p?.rate_limits);
    if (limits.primary) state.quota = limits.primary;
    if (limits.secondary) state.quotaSecondary = limits.secondary;
  }
}

// Recherche depuis la fin : les sessions de longue durée peuvent être très volumineuses.
// Les lignes tronquées ou autres événements ne fournissent aucune mesure.
async function lastCodexLimits(file, fallbackAt) {
  const found = { primary: null, secondary: null };
  const complete = () => found.primary && found.secondary;
  function collect(line) {
    if (!line.includes('"token_count"')) return;
    try {
      const event = JSON.parse(line);
      if (event.payload?.type !== "token_count") return;
      const measuredAt = Date.parse(event.timestamp);
      // La date du fichier sert uniquement au classement des sessions.
      const at = measuredAt || fallbackAt;
      const limits = codexLimits(event.payload.rate_limits);
      for (const key of ["primary", "secondary"]) {
        if (!found[key] && limits[key]) {
          if (measuredAt > 0) limits[key].measuredAt = measuredAt;
          found[key] = { at, limit: limits[key] };
        }
      }
    } catch (e) {}
  }
  try {
    const fd = await fs.promises.open(file, "r");
    try {
      let position = (await fd.stat()).size;
      let pending = Buffer.alloc(0);
      while (position > 0 && !complete()) {
        const size = Math.min(position, 64 * 1024);
        position -= size;
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await fd.read(buffer, 0, size, position);
        const block = Buffer.concat([buffer.subarray(0, bytesRead), pending]);
        let end = block.length;
        while (end > 0 && !complete()) {
          const newline = block.lastIndexOf(10, end - 1);
          if (newline < 0) break;
          collect(block.toString("utf8", newline + 1, end));
          end = newline;
        }
        pending = block.subarray(0, end);
      }
      if (position === 0 && !complete()) collect(pending.toString("utf8"));
    } finally { await fd.close(); }
  } catch (e) { return null; }
  return found;
}

// Par compte, uniquement les fichiers .jsonl de sessions (jamais auth.json).
// Le cache évite de relire les sessions inchangées à chaque rafraîchissement.
async function readCodexAccountLimits(home, cache = new Map()) {
  const result = { primary: null, secondary: null };
  if (!home) return result;
  const base = path.join(home, "sessions");
  try { if (!fs.lstatSync(base).isDirectory()) return result; } catch (e) { return result; }
  const seen = new Set();
  const latest = { primary: null, secondary: null };
  async function walk(dir, depth) {
    for (const entry of entries(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3) await walk(file, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        seen.add(file);
        let st;
        try { st = await fs.promises.stat(file); } catch (e) { continue; }
        let saved = cache.get(file);
        if (!saved || saved.size !== st.size || saved.mtime !== st.mtimeMs) {
          const limits = await lastCodexLimits(file, st.mtimeMs);
          if (!limits) continue;
          saved = { size: st.size, mtime: st.mtimeMs, limits };
          cache.set(file, saved);
        }
        for (const key of ["primary", "secondary"]) {
          const observation = saved.limits[key];
          if (observation && (!latest[key] || observation.at > latest[key].at)) latest[key] = observation;
        }
      }
    }
  }
  await walk(base, 0);
  for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
  for (const key of ["primary", "secondary"]) result[key] = latest[key]?.limit || null;
  return result;
}

const emptyState = () => ({ file: null, offset: 0, messages: new Map(), totals: null, base: zero(), context: 0, contextMax: null, quota: null });

// agent = { engine, name, projectDir, startedAt, sessionId, usage }
function usageOf(agent) {
  const s = agent.usage || (agent.usage = emptyState());
  try {
    if (!s.file) s.file = agent.engine === "claude" ? findClaude(agent.sessionId, agent.home) : findCodex(agent);
    if (s.file) (agent.engine === "claude" ? readClaude : readCodex)(s, newLines(s));
  } catch (e) {}
  const t = add(add(zero(), s.base), s.totals || zero());
  const result = { ...t, input: t.fresh, total: t.fresh + t.cacheWrite + t.cacheRead + t.output, context: s.context, lastCall: s.lastCall || 0, contextMax: s.contextMax, quota: s.quota };
  if (agent.engine === "codex") result.quotaSecondary = s.quotaSecondary || null;
  return result;
}

// Après un /clear : nouvelle conversation, les totaux déjà dépensés restent comptés.
function nextConversation(agent) {
  usageOf(agent);
  const s = agent.usage;
  agent.usage = { ...emptyState(), base: add(add(zero(), s.base), s.totals || zero()), quota: s.quota };
  if (agent.engine === "codex") agent.usage.quotaSecondary = s.quotaSecondary;
}

// La conversation Codex la plus récente de cet agent (/clear en ouvre une autre).
// « seen » évite de relire les fichiers déjà examinés.
function newerCodex(agent, seen) {
  const found = [];
  const walk = (dir, depth) => {
    for (const d of entries(dir)) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      if (!d.name.endsWith(".jsonl") || seen.has(full)) continue;
      try {
        const born = fs.statSync(full).birthtimeMs;
        if (born >= agent.startedAt - 5000) found.push({ full, born });
      } catch (e) {}
    }
  };
  walk(path.join(codexHome(agent.home), "sessions"), 0);
  found.sort((a, b) => b.born - a.born);
  for (const f of found) {
    const head = headOf(f.full);
    // pas encore écrit : on repassera
    if (!head.includes(agent.sessionId)) { if (head.length > 100000) seen.add(f.full); continue; }
    if (!head.slice(0, head.indexOf("\n")).includes('"subagent"')) return f.full;
    seen.add(f.full);
  }
  return null;
}

// Compte changé : la conversation (même identifiant) est copiée dans le dossier du nouveau compte pour être reprise.
// Seuls les fichiers de conversation sont copiés (jamais d'identifiants) ; l'original reste. from : dossiers des autres comptes (null = Principal).
function carryOver(engine, id, from, to) {
  if (!id) return false;
  const target = engine === "claude" ? path.join(claudeHome(to), "projects") : path.join(codexHome(to), "sessions");
  for (const h of from) {
    const home = h || undefined;
    if (path.resolve(engine === "claude" ? claudeHome(home) : codexHome(home)) === path.resolve(engine === "claude" ? claudeHome(to) : codexHome(to))) continue;
    const file = engine === "claude" ? findClaude(id, home) : findCodexById(id, home);
    if (!file) continue;
    const base = engine === "claude" ? path.join(claudeHome(home), "projects") : path.join(codexHome(home), "sessions");
    const dest = path.join(target, path.relative(base, file));
    try {
      if (fs.existsSync(dest) && fs.statSync(dest).mtimeMs >= fs.statSync(file).mtimeMs) return true; // déjà à jour
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(file, dest);
      // Claude range aussi les sous-agents et résultats d'outils dans un dossier du même nom
      const extra = file.slice(0, -6);
      if (engine === "claude" && fs.existsSync(extra) && fs.statSync(extra).isDirectory()) fs.cpSync(extra, dest.slice(0, -6), { recursive: true });
      return true;
    } catch (e) {}
  }
  return false;
}

module.exports = { claudeHome, codexHome, newLines, carryOver, usageOf, nextConversation, newerCodex, findClaude, findCodex, findCodexById, threadIdOf, readCodexAccountLimits };
