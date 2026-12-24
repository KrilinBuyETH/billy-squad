// Recherche dans les conversations locales : tout le travail lourd, dans un fil à part (voir search.js).
// Lecture seule, par morceaux. Seuls des textes déjà masqués quittent ce fichier.
"use strict";
const fs = require("fs");
const path = require("path");
const { parentPort, workerData } = require("worker_threads");
const { maskSecrets, MASK } = require("./secrets");
const { threadIdOf } = require("./usage");

const CHUNK = 1024 * 1024, HEAD = 1024 * 1024;
const MAX_TEXT = 1000000;               // au-delà, la fin du message est ignorée
const EXCERPT = 200, LEAD = 60;
const AROUND = 3, HIT_TEXT = 8000, NEAR_TEXT = 3000;

// ---------- texte ----------
const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ς/g, "σ").replace(/[’‘]/g, "'");
// caractères de contrôle et invisibles retirés : ils pourraient cacher ou couper une clé
const clean = (s) => s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]|(?!\u200d)\p{Cf}/gu, "").replace(/(?<=[\x21-\x7e])\u200d|\u200d(?=[\x21-\x7e])/g, "").normalize("NFC");
const wordsOf = (query) => [...new Set(fold(clean(String(query))).split(/\s+/).filter(Boolean))].slice(0, 12);

function limitText(s) {
  if (s.length <= MAX_TEXT) return s;
  const cut = s.slice(0, MAX_TEXT), end = cut.search(/\s\S*$/); // jamais un jeton coupé en deux
  return end > 0 ? cut.slice(0, end) : "";
}
const visible = (raw) => maskSecrets(clean(limitText(raw)));

// Positions des mots dans le texte d'origine ; null s'il en manque un.
function find(text, words) {
  let folded = "";
  const from = [], to = [];
  let i = 0;
  for (const c of text) {
    const f = fold(c), end = i + c.length;
    if (!f && to.length) to[to.length - 1] = end; // accent séparé : fait partie de la lettre d'avant
    for (let k = 0; k < f.length; k++) { from.push(i); to.push(end); }
    folded += f;
    i = end;
  }
  const marks = [];
  for (const w of words) {
    let at = folded.indexOf(w);
    if (at < 0) return null;
    for (let n = 0; at >= 0 && n < 200; n++, at = folded.indexOf(w, at + w.length)) marks.push([from[at], to[at + w.length - 1]]);
  }
  marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const m of marks) { const last = out[out.length - 1]; if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]); else out.push([...m]); }
  return out;
}

const low = (s, i) => { const c = s.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; }; // milieu d'un emoji
// Fenêtre de texte autour du premier mot trouvé, avec ses repères recalculés.
function view(text, marks, size, lead) {
  let a = 0, b = text.length;
  if (b > size) {
    a = Math.max(0, Math.min((marks.length ? marks[0][0] : 0) - lead, b - size));
    b = a + size;
    if (low(text, a)) a--;
    if (low(text, b)) b--;
  }
  const pre = a > 0 ? "…" : "", shift = pre.length - a;
  return {
    text: pre + text.slice(a, b) + (b < text.length ? "…" : ""), cut: a > 0 || b < text.length,
    marks: marks.filter((m) => m[0] < b && m[1] > a).map((m) => [Math.max(m[0], a) + shift, Math.min(m[1], b) + shift]),
  };
}

// ---------- journaux ----------
const textsOf = (content, types) => (typeof content === "string" ? content : (Array.isArray(content) ? content : []).filter((x) => x && types.includes(x.type) && typeof x.text === "string").map((x) => x.text).join("\n"));
const INJECTED = /^<(?:command-|local-command|bash-|task-notification|teammate|[a-z]+_[a-z_]+>|skill>|user-prompt|INSTRUCTIONS>)|^# AGENTS\.md instructions|^This session is being continued|^\[Request interrupted by user/;

// Texte reçu par l'agent -> { who, from, text } ; null : ajouté par un programme, pas écrit par quelqu'un
function heard(raw) {
  const text = raw.replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/g, "").replace(/<\/?pasted_content[^>]{0,200}>/g, "").trim();
  if (!text || INJECTED.test(text)) return null;
  const m = /^\[Message de @([a-z0-9_-]{1,40})\]\s*/i.exec(text);
  if (!m) return { who: "player", from: null, text };
  return m[1] === "squad" ? null : { who: "mate", from: maskSecrets(m[1]), text: text.slice(m[0].length) };
}
const said = (text) => (text.trim() ? { who: "agent", from: null, text: text.trim() } : null);
const time = (v) => { const at = Date.parse(v); return at > 0 ? at : 0; };

function claudeMessage(j) {
  if (j.isSidechain || j.isMeta || j.isCompactSummary || j.isApiErrorMessage) return null;
  let msg = null, at = j.timestamp;
  if (j.type === "attachment") { // tapé pendant que l'agent travaillait
    const q = j.attachment;
    if (!q || q.type !== "queued_command" || q.isMeta || (q.origin && q.origin.kind !== "human") || (q.commandMode && q.commandMode !== "prompt")) return null;
    msg = heard(textsOf(q.prompt, ["text"]));
    at = q.timestamp || at;
  } else if (!j.message) return null;
  else if (j.type === "assistant") msg = j.message.model === "<synthetic>" ? null : said(textsOf(j.message.content, ["text"]));
  else if (j.type === "user") {
    if ((j.origin && j.origin.kind !== "human") || (Array.isArray(j.message.content) && j.message.content.some((x) => x && x.type === "tool_result"))) return null;
    msg = heard(textsOf(j.message.content, ["text"]));
  }
  return msg && { ...msg, at: time(at) };
}
function codexMessage(j) {
  const p = j.payload;
  if (j.type !== "response_item" || !p || p.type !== "message") return null;
  const msg = p.role === "user" ? heard(textsOf(p.content, ["input_text", "text"])) : p.role === "assistant" ? said(textsOf(p.content, ["output_text", "text"])) : null;
  return msg && { ...msg, at: time(j.timestamp) };
}
const messageOf = (engine, j) => (engine === "claude" ? claudeMessage : codexMessage)(j);

const B = (s) => Buffer.from(s);
const K = { user: B('"type":"user"'), assistant: B('"type":"assistant"'), text: B('"type":"text"'), result: B('"type":"tool_result"'), queued: B('"type":"queued_command"'), api: B('{"type":"api-'), name: B('{"type":"agent-name"'), message: B('"type":"message"') };
const starts = (line, key) => line.length >= key.length && line.compare(key, 0, key.length, 0, key.length) === 0;
// Tri avant lecture complète : l'essentiel d'un journal est fait de sorties d'outils.
function mayTalk(engine, line) {
  if (engine === "codex") return line.includes(K.message);
  if (starts(line, K.api)) return false;
  if (line.includes(K.assistant)) return line.includes(K.text);
  return line.includes(K.user) ? !line.includes(K.result) : line.includes(K.queued);
}
// ---------- preuve ----------
// Le dossier ne suffit pas : le joueur y lance aussi Claude ou Codex sans Billy. Est de Billy une conversation où les consignes
// de Billy ou ses outils sont notés par l'assistant lui-même, dans leur champ. Titre et texte écrit ou collé ne prouvent rien.
const BRIEF = /Tu es @([a-z0-9_-]{1,40}), dans une équipe/, TOOL = "mcp__squad__";
const P = { brief: B("Tu es @"), tool: B(TOOL) };
const list = (v) => (Array.isArray(v) ? v : []);
const mayProve = (line) => line.includes(P.brief) || line.includes(P.tool);
// { name } si cette ligne prouve que la conversation est de Billy (name : null si l'agent n'y est pas nommé), sinon null
function proofOf(engine, j) {
  let briefs = [], tools = [];
  if (engine === "codex") {
    const p = j.payload;
    if (j.type === "response_item" && p && p.type === "message" && p.role === "developer") briefs = [textsOf(p.content, ["input_text"])];
  } else if (j.type === "api-request-shape") briefs = list(j.shape && j.shape.system).map((x) => x && x.text);
  else if (j.type === "attachment" && j.attachment) {
    if (j.attachment.type === "prompt_snapshot") briefs = list(j.attachment.systemPrompt);
    if (j.attachment.type === "deferred_tools_delta") tools = list(j.attachment.addedNames);
  } else if (j.type === "assistant" && j.message) tools = list(j.message.content).filter((x) => x && x.type === "tool_use").map((x) => x.name);
  for (const s of briefs) { const m = typeof s === "string" && BRIEF.exec(s); if (m) return { name: m[1] }; }
  return tools.some((n) => typeof n === "string" && n.startsWith(TOOL)) ? { name: null } : null;
}
// Lit une conversation jusqu'à sa preuve. Rien n'en sort : ni texte, ni compteur, ni journal.
function isBilly(f, maxLine, late) {
  let open, ok = false;
  try { open = openSafe(f); } catch (e) { return false; }
  try {
    eachLine(open.fd, 0, Math.min(open.st.size, f.size), maxLine, (line) => {
      const j = mayProve(line) && parse(line);
      ok = !!(j && proofOf(f.engine, j));
      return !ok;
    }, () => { if (late()) throw new Error("temps"); });
  } catch (e) {} finally { fs.closeSync(open.fd); }
  return ok;
}
const parse = (line) => { try { const j = JSON.parse(line.toString("utf8")); return j && typeof j === "object" ? j : null; } catch (e) { return null; } };

// Appelle onLine(octets, position) pour chaque ligne ; s'arrête si elle rend false. Rend le nombre de lignes trop longues.
function eachLine(fd, start, end, maxLine, onLine, onBytes = () => {}) {
  const chunk = Buffer.allocUnsafe(CHUNK);
  let pos = start, lineAt = start, parts = [], held = 0, skipped = 0, over = false;
  const give = (piece) => {
    if (over || held + piece.length > maxLine) { skipped++; return true; }
    return onLine(parts.length ? Buffer.concat([...parts, piece]) : piece, lineAt) !== false;
  };
  while (pos < end) {
    const n = fs.readSync(fd, chunk, 0, Math.min(CHUNK, end - pos), pos);
    if (!n) break;
    const data = chunk.subarray(0, n);
    let i = 0;
    for (let e; (e = data.indexOf(10, i)) >= 0; i = e + 1) {
      if (!give(data.subarray(i, e))) return skipped;
      parts = []; held = 0; over = false;
      lineAt = pos + e + 1;
    }
    if (i < n && !over) {
      held += n - i;
      if (held > maxLine) { over = true; parts = []; } else parts.push(Buffer.from(data.subarray(i)));
    }
    pos += n;
    onBytes(n);
  }
  if (held) give(Buffer.alloc(0));
  return skipped;
}

// ---------- fichiers ----------
const entries = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; } };

// Ouvre une conversation si c'est un vrai fichier, à sa place : ni lien symbolique, ni lien dur, ni dossier détourné.
function openSafe({ root, rel }) {
  const file = path.join(root, rel);
  const seen = fs.lstatSync(file);
  if (!seen.isFile() || seen.nlink > 1 || !file.endsWith(".jsonl")) throw new Error("fichier refusé");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1 || st.ino !== seen.ino || st.dev !== seen.dev || fs.realpathSync(path.dirname(file)) !== path.dirname(file)) throw new Error("fichier refusé");
    return { fd, st };
  } catch (e) { fs.closeSync(fd); throw e; }
}
// Dossier réel des conversations d'un compte ; null s'il manque ou si c'est un lien.
function rootOf({ engine, dir }) {
  try {
    const root = path.join(fs.realpathSync(dir), engine === "claude" ? "projects" : "sessions");
    return fs.lstatSync(root).isDirectory() ? root : null;
  } catch (e) { return null; }
}

const place = (dir) => path.resolve(dir).normalize("NFC").toLowerCase();
const placesOf = (dir) => { const out = [place(dir)]; try { out.push(place(fs.realpathSync(dir))); } catch (e) {} return [...new Set(out)]; };
const folderNames = (dir) => {
  const dirs = [path.resolve(dir)];
  try { dirs.push(fs.realpathSync(dir)); } catch (e) {}
  return new Set(dirs.flatMap((d) => [d.normalize("NFC"), d.normalize("NFD")]).map((d) => d.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase()));
};

function firstLine(fd, size) {
  let out = null;
  eachLine(fd, 0, Math.min(size, HEAD), HEAD, (line) => { out = parse(line); return false; });
  return out;
}

// Conversations à lire, la plus récente d'abord. projects = [{ dir, cwd, sub?, members: { id: nom }, own: [id] }]
function collect({ homes, projects }) {
  const byPlace = new Map(), names = new Set();
  for (const p of projects) {
    for (const key of placesOf(p.cwd)) byPlace.set(key, [...(byPlace.get(key) || []), p]);
    for (const n of folderNames(p.cwd)) names.add(n);
  }
  // Claude raccourcit les chemins de plus de 200 caractères et ajoute une empreinte
  const long = [...names].filter((n) => n.length > 200).map((n) => n.slice(0, 200) + "-");
  const found = new Map(); // même conversation copiée d'un compte à l'autre : la plus récente suffit
  const keep = ({ engine, label: account }, id, root, rel, check) => {
    let open;
    try { open = openSafe({ root, rel }); } catch (e) { return; }
    try {
      const { size, mtimeMs, ino } = open.st, key = engine + id.toLowerCase(), old = found.get(key);
      if (size && (!old || old.mtime < mtimeMs) && check(open.fd, size)) found.set(key, { engine, id, root, rel, size, mtime: mtimeMs, ino, account });
    } catch (e) {} finally { fs.closeSync(open.fd); }
  };
  for (const home of homes) {
    const root = rootOf(home);
    if (!root) continue;
    if (home.engine === "claude") {
      for (const d of entries(root)) {
        const n = d.name.toLowerCase();
        if (!d.isDirectory() || !(names.has(n) || long.some((x) => n.startsWith(x)))) continue;
        for (const f of entries(path.join(root, d.name))) if (/^[0-9a-f-]{36}\.jsonl$/i.test(f.name)) keep(home, f.name.slice(0, -6), root, path.join(d.name, f.name), () => true);
      }
      continue;
    }
    const walk = (rel, depth) => {
      for (const d of entries(path.join(root, rel))) {
        const next = path.join(rel, d.name), id = threadIdOf(d.name);
        if (d.isDirectory()) { if (depth < 3) walk(next, depth + 1); }
        else if (id) keep(home, id, root, next, (fd, size) => {
          const j = firstLine(fd, size), p = j && j.type === "session_meta" && j.payload;
          return !!p && typeof p.cwd === "string" && byPlace.has(place(p.cwd)) && !(p.source && typeof p.source === "object" && p.source.subagent) && p.thread_source !== "subagent";
        });
      }
    };
    walk("", 0);
  }
  return { files: [...found.values()].sort((a, b) => b.mtime - a.mtime), byPlace };
}

// ---------- recherche ----------
function search(job, post, now = Date.now) {
  const { words, limits, agent = null } = job, names = new Set(job.names), limitAt = now() + limits.time;
  const { files: all, byPlace } = collect(job);
  // conversations retenues par Billy : preuve déjà faite. Les autres sont lues d'abord, au plus la moitié du temps ; sans preuve, exclues.
  const own = new Set(job.projects.flatMap((p) => p.own || [])), proveAt = now() + limits.time / 2;
  let unproved = false;
  const files = all.filter((f) => own.has(f.id) || (now() > proveAt ? (unproved = true, false) : isBilly(f, limits.line, () => now() > proveAt && (unproved = true))));
  const state = { files: 0, totalFiles: files.length, bytes: 0, totalBytes: files.reduce((n, f) => n + f.size, 0), skipped: 0, more: 0 };
  const seen = new Set();
  let total = 0, last = now(), reason = "end";
  const tell = (results = [], done = false) => { last = now(); post({ ...state, results, done, reason: done ? reason : null }); };
  tell();

  // « dev MonProjet » (titre donné par Billy) -> dev ; un titre choisi par le joueur n'est pas un nom d'agent
  const known = (title) => { const n = String(title || "").split(" ")[0]; return names.has(n) || names.has(n.replace(/-\d+$/, "")) ? n : null; };

  for (const f of files) {
    if (now() > limitAt) { reason = "time"; break; }
    if (total >= limits.results) { reason = "results"; break; }
    let project = null, candidates = null, name = null, brief = null, count = 0, extra = 0, stopped = false;
    const near = [], raws = [], hits = [], before = state.bytes;
    // un projet sans dossier partage son dossier de travail : reconnu par sa conversation, ou par son dossier de fichiers cité
    const locate = (cwd) => {
      const list = byPlace.get(place(cwd)) || [];
      project = list.find((p) => Object.hasOwn(p.members, f.id)) || null;
      candidates = list.filter((p) => p.sub).sort((a, b) => b.sub.length - a.sub.length).map((p) => ({ p, key: B(JSON.stringify(p.sub).slice(1, -1)) }));
      if (!project && !candidates.length) project = list[0] || null;
      return !!project || candidates.length > 0;
    };
    let open;
    try { open = openSafe(f); } catch (e) { state.skipped++; state.files++; state.bytes += f.size; continue; }
    try {
      state.skipped += eachLine(open.fd, 0, Math.min(open.st.size, f.size), limits.line, (line, at) => {
        if (f.engine === "codex" && !candidates) { const j = parse(line); return !!(j && j.payload && typeof j.payload.cwd === "string" && locate(j.payload.cwd)); }
        const cited = () => { if (candidates && !project) { const c = candidates.find((x) => line.includes(x.key)); if (c) project = c.p; } };
        cited();
        if (starts(line, K.name)) { const j = parse(line); name = (j && known(j.agentName)) || name; return true; }
        const tells = !brief && line.includes(P.brief), talks = mayTalk(f.engine, line);
        if (!tells && !talks) return true;
        const j = parse(line);
        if (!j) return true;
        if (tells) brief = (proofOf(f.engine, j) || {}).name || null;
        if (!talks) return true;
        if (f.engine === "claude" && !candidates && typeof j.cwd === "string" && !locate(j.cwd)) return false; // autre dossier au nom proche
        cited();
        const msg = messageOf(f.engine, j);
        if (!msg) return true;
        if (!name && msg.who === "player") { const m = /^Tu es l'agent ([a-z0-9_-]{1,30})/i.exec(msg.text); if (m) name = known(m[1].toLowerCase()); }
        const start = near.length ? near[0] : at;
        const hasMore = count > near.length;
        count++;
        near.push(at);
        if (near.length > AROUND) near.shift();
        const raw = fold(clean(limitText(msg.text)));
        if (!words.every((w) => raw.includes(w))) return true;
        // masqué à la fin, et seulement les plus récents : un mot courant se trouve dans des milliers de messages
        raws.push({ msg, spot: { at, start, before: hasMore } });
        if (raws.length > limits.perFile * 4) { raws.shift(); extra++; }
        return true;
      }, (n) => {
        state.bytes += n;
        if (now() > limitAt) { stopped = true; throw new Error("temps"); }
        if (now() - last > 200) tell();
      });
    } catch (e) { if (!stopped) state.skipped++; }
    finally { fs.closeSync(open.fd); }
    state.files++;
    if (!stopped) state.bytes = before + f.size;
    name = (project && Object.hasOwn(project.members, f.id) && project.members[f.id]) || brief || name;
    if (candidates && project && (!agent || name === agent)) {
      let left = raws.length;
      while (left && hits.length < limits.perFile) {
        const { msg, spot } = raws[--left];
        // cherché de nouveau dans le texte masqué : un mot caché dans une clé ne doit rien révéler
        const text = visible(msg.text), marks = find(text, words), key = msg.at + "\n" + msg.who + "\n" + msg.text.slice(0, 2000);
        if (!marks || seen.has(key)) continue; // conversation reprise : ses anciens messages sont recopiés
        seen.add(key);
        const v = view(text.replace(/\n/g, " "), marks, EXCERPT, LEAD);
        hits.unshift({ who: msg.who, from: msg.from, at: msg.at, excerpt: v.text, marks: v.marks, spot });
      }
      extra = hits.length === limits.perFile ? extra + left : 0;
    }
    if (candidates && project && hits.length && (!agent || name === agent)) {
      const room = Math.min(hits.length, limits.results - total);
      state.more += extra + hits.length - room;
      total += room;
      const { engine, id, root, rel, ino } = f;
      tell(hits.slice(hits.length - room).reverse().map(({ spot, ...h }) => ({ ...h, project: { dir: project.dir, name: project.name }, agent: name, account: f.account, engine, spot: { ...spot, engine, id, root, rel, ino } })));
    }
    if (stopped) { reason = "time"; break; }
  }
  if (reason === "end" && unproved) reason = "time";
  if (reason === "end" && total >= limits.results && state.more) reason = "results";
  tell([], true);
}

// ---------- passage ----------
function passage({ spot, words, limits }) {
  const open = openSafe(spot), items = [];
  let hit = -1, after = false, at = -1;
  try {
    if (open.st.ino !== spot.ino || open.st.size <= spot.at) return null;
    eachLine(open.fd, spot.start, Math.min(open.st.size, spot.at + limits.passage), limits.line, (line, pos) => {
      at = pos;
      if (hit < 0 && pos > spot.at) return false; // la ligne trouvée n'est plus là
      const msg = mayTalk(spot.engine, line) ? messageOf(spot.engine, parse(line) || {}) : null;
      if (!msg) return true;
      if (hit >= 0 && items.length > hit + AROUND) { after = true; return false; }
      const text = visible(msg.text), marks = find(text, words) || [], mine = pos === spot.at;
      if (mine) { if (!marks.length) return false; hit = items.length; }
      const v = view(text, mine ? marks : [], mine ? HIT_TEXT : NEAR_TEXT, HIT_TEXT / 4);
      items.push({ who: msg.who, from: msg.from, at: msg.at, text: v.text, marks: v.marks, hit: mine, cut: v.cut });
      return true;
    });
  } finally { fs.closeSync(open.fd); }
  return hit < 0 ? null : { items, before: spot.before, after };
}

if (parentPort && workerData && workerData.billySearch) {
  const { kind, job } = workerData.billySearch;
  if (kind === "search") search(job, (m) => parentPort.postMessage(m));
  else { let out = null; try { out = passage(job); } catch (e) {} parentPort.postMessage(out); }
}

module.exports = { search, passage, wordsOf, find, view, fold, clean, MASK };
