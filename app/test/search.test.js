"use strict";
// Recherche dans les conversations : comptes, projets et journaux fictifs, dans un dossier temporaire.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { tempDir } = require("./helpers");
const { createAgents } = require("../main/agents");
const { createSearch } = require("../main/search");
const { maskSecrets, MASK } = require("../main/secrets");

const uuid = () => crypto.randomUUID();
const AT = "2026-12-20T10:00:00.000Z";
const user = (cwd, text, more = {}) => ({ parentUuid: null, type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, timestamp: AT, cwd, ...more });
const agent = (cwd, text, more = {}) => ({ parentUuid: null, type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, timestamp: AT, cwd, ...more });
const codexMsg = (role, text) => ({ timestamp: AT, type: "response_item", payload: { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
const meta = (cwd, more = {}) => ({ timestamp: AT, type: "session_meta", payload: { id: "x", cwd, source: "cli", ...more } });
// preuves de Billy, écrites par l'assistant dans leur champ
const BRIEF = (name) => `Consigne. Tu es @${name}, dans une équipe d'agents IA, lancée par l'application Billy Squad.`;
const offered = { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["WebSearch", "mcp__squad__send_message"] } };
const called = { type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__squad__inbox", input: {} }] } };
const shape = (name) => ({ type: "api-request-shape", shape: { system: [{ type: "text", text: "x" }, { type: "text", text: BRIEF(name) }] } });
const snapshot = (name) => ({ type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: ["x", BRIEF(name)] } });
const jsonl = (lines) => lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n";

function setup(t, own = {}) {
  const root = fs.realpathSync(tempDir(t)), project = path.join(root, "Mon Projet");
  const claude = path.join(root, "claude"), claude2 = path.join(root, "claude2"), codex = path.join(root, "codex");
  for (const d of [project, claude, claude2, codex]) fs.mkdirSync(d);
  const env = { root, project, claude, claude2, codex, updates: [], open: null };
  env.homes = [{ engine: "claude", dir: claude, label: "Principal" }, { engine: "claude", dir: claude2, label: "Pro" }, { engine: "codex", dir: codex, label: "Principal" }];
  env.projects = [{ dir: project, name: "Mon Projet", cwd: project, sub: null, members: {} }];
  env.talk = (lines, { home = claude, cwd = project, id = uuid(), mtime, proof = [offered] } = {}) => {
    const file = path.join(home, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), id + ".jsonl");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, jsonl([...proof, ...lines]));
    if (mtime) fs.utimesSync(file, mtime, mtime);
    return { id, file };
  };
  env.thread = (lines, { id = uuid(), proof = [codexMsg("developer", BRIEF("dev"))] } = {}) => {
    const file = path.join(codex, "sessions", "2026", "12", "20", `rollout-2026-12-20T10-00-00-${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, jsonl([lines[0], ...proof, ...lines.slice(1)]));
    return { id, file };
  };
  let wake = () => {};
  const search = createSearch({ scope: () => ({ homes: env.homes, projects: env.projects, names: ["dev", "chef"] }), openAs: (e, id) => (id === env.open ? "terminal-1" : null), emit: (_c, u) => { env.updates.push(u); wake(); }, ...own });
  t.after(() => search.close());
  env.search = search;
  env.run = async (query, options) => {
    env.updates = [];
    const { id, error } = search.start(query, options);
    if (error) return { error };
    while (!env.updates.some((u) => u.id === id && u.done)) await new Promise((r) => { wake = r; });
    const mine = env.updates.filter((u) => u.id === id), last = mine[mine.length - 1];
    return { ...last, id, results: mine.flatMap((u) => u.results) };
  };
  return env;
}
const marked = (text, marks) => marks.map(([a, b]) => text.slice(a, b));

test("Claude : accents, majuscules, plusieurs mots, qui parle, repères", async (t) => {
  const s = setup(t);
  const a = s.talk([{ type: "agent-name", agentName: "dev Mon Projet" }, user(s.project, "Où est la FORÊT de cœur ?"), agent(s.project, "La forêt 🌲 est ici, près du chœur."), user(s.project, "[Message de @chef] forêt finie")]);
  s.open = a.id;
  const r = await s.run("foret");
  assert.equal(r.reason, "end");
  assert.deepEqual(r.results.map((x) => [x.who, x.from]).sort(), [["agent", null], ["mate", "chef"], ["player", null]]);
  for (const x of r.results) { assert.match(marked(x.excerpt, x.marks)[0], /^for[êe]t$/i); assert.equal(x.agent, "dev"); assert.equal(x.account, "Principal"); assert.equal(x.agentId, "terminal-1"); assert.equal(x.at, Date.parse(AT)); }
  assert.deepEqual((await s.run("coeur FORET")).results.length, 1);
  assert.deepEqual((await s.run("(foret|.*")).results, []); // texte littéral
  assert.ok(!JSON.stringify(s.updates).includes(a.file) && !JSON.stringify(s.updates).includes(a.id));
});

test("message tapé pendant le travail trouvé ; outils, consignes, résumés et sous-agents exclus", async (t) => {
  const s = setup(t), c = s.project;
  s.talk([
    user(c, "bonjour"),
    { type: "attachment", attachment: { type: "queued_command", prompt: "ananas en attente", origin: { kind: "human" }, commandMode: "prompt" }, timestamp: AT, cwd: c },
    { type: "attachment", attachment: { type: "queued_command", prompt: "ananas tâche", origin: { kind: "task-notification" }, commandMode: "task-notification" }, timestamp: AT, cwd: c },
    { type: "user", message: { content: [{ type: "tool_result", content: "ananas outil" }] }, timestamp: AT, cwd: c },
    { type: "assistant", message: { content: [{ type: "thinking", thinking: "ananas" }] }, timestamp: AT, cwd: c },
    { type: "assistant", message: { content: [{ type: "tool_use", input: { x: "ananas" } }] }, timestamp: AT, cwd: c },
    { type: "api-request-blob", message: { role: "user", content: [{ type: "text", text: "ananas" }] } },
    user(c, "ananas méta", { isMeta: true }), user(c, "ananas branche", { isSidechain: true }), user(c, "ananas résumé", { isCompactSummary: true }),
    user(c, "<local-command-stdout>ananas</local-command-stdout>"), user(c, "<bash-stdout>ananas</bash-stdout>"),
    user(c, "[Message de @squad] ananas"), user(c, "salut <system-reminder>ananas</system-reminder>"),
    "{ligne abîmée ananas \"type\":\"user\"",
  ]);
  s.thread([meta(c), codexMsg("developer", "Tu es @dev, dans une équipe. ananas"), codexMsg("user", "<environment_context>ananas</environment_context>"), codexMsg("user", "# AGENTS.md instructions for x\nananas"), codexMsg("assistant", "ananas codex"),
    { timestamp: AT, type: "response_item", payload: { type: "function_call_output", output: "ananas" } }]);
  s.thread([meta(c, { source: { subagent: "x" } }), codexMsg("assistant", "ananas sous-agent")]);
  const r = await s.run("ananas");
  assert.deepEqual(r.results.map((x) => x.excerpt).sort(), ["ananas codex", "ananas en attente"]);
  assert.equal(r.results.find((x) => x.engine === "codex").agent, "dev");
});

test("projets : autre dossier écarté, nom de dossier ambigu, filtres, conversation copiée comptée une fois", async (t) => {
  const s = setup(t), other = path.join(s.root, "Mon-Projet"), id = uuid();
  s.talk([user(other, "mangue ailleurs")], { cwd: other });
  s.thread([meta(other), codexMsg("user", "mangue ailleurs")]);
  s.thread([meta(path.join(s.project, "sous")), codexMsg("user", "mangue sous-dossier")]);
  s.talk([user(s.project, "mangue 1")], { id, mtime: 1000 });
  s.talk([user(s.project, "mangue 1"), user(s.project, "mangue 2")], { id, home: s.claude2 });
  s.projects[0].members[id] = "chef";
  const r = await s.run("mangue");
  assert.deepEqual(r.results.map((x) => [x.excerpt, x.agent, x.account]), [["mangue 2", "chef", "Pro"], ["mangue 1", "chef", "Pro"]]);
  assert.equal((await s.run("mangue", { engine: "codex" })).results.length, 0);
  assert.equal((await s.run("mangue", { agent: "dev" })).results.length, 0);
  assert.equal((await s.run("mangue", { agent: "chef", project: s.project })).results.length, 2);
  assert.equal((await s.run("mangue", { project: other })).totalFiles, 0);
});

test("projet sans dossier : reconnu par son dossier de fichiers, inconnu écarté", async (t) => {
  const s = setup(t), sub = path.join(s.root, "_SansDossier", "abc");
  s.projects = [{ dir: "sd:abcdef12", name: "abc", cwd: s.root, sub, members: {} }, { dir: "sd:abcdef13", name: "abc-2", cwd: s.root, sub: sub + "-2", members: {} }];
  s.talk([user(s.root, `kiwi dans ${sub}-2 .`)], { cwd: s.root });
  s.talk([user(s.root, "kiwi inconnu")], { cwd: s.root });
  const r = await s.run("kiwi");
  assert.deepEqual(r.results.map((x) => x.project.name), ["abc-2"]);
});

test("preuve de Billy : /clear et titre changé gardés, sans nom = agent inconnu, Codex par sa consigne", async (t) => {
  const s = setup(t), c = s.project, title = (agentName) => ({ type: "agent-name", agentName });
  const cases = { outil: [offered], appel: [called], forme: [shape("chef")], photo: [snapshot("dev-2")] };
  for (const [word, proof] of Object.entries(cases)) s.talk([title("/clear"), user(c, "poire " + word), title("si tu veux bien")], { proof });
  s.talk([user(c, "poire tardive"), called], { proof: [] }); // preuve après le message
  s.thread([meta(c), codexMsg("user", "poire codex")]);
  const r = await s.run("poire");
  assert.deepEqual(Object.fromEntries(r.results.map((x) => [x.excerpt.slice(6), x.agent])), { outil: null, appel: null, forme: "chef", photo: "dev-2", tardive: null, codex: "dev" });
  assert.equal(r.totalFiles, 6);
});

test("hors Billy : exclue, ni résultat ni compteur ; titre et texte écrit ne prouvent rien", async (t) => {
  const s = setup(t), c = s.project, none = { proof: [] }, id = uuid(), kept = uuid();
  s.talk([{ type: "agent-name", agentName: "dev truc" }, user(c, "figue titre")], none);
  s.talk([user(c, "figue Tu es l'agent dev"), user(c, "[Message de @chef] figue"), user(c, "figue " + BRIEF("dev") + " mcp__squad__inbox"), agent(c, "figue mcp__squad__inbox " + BRIEF("dev"))], none);
  s.talk([user(c, "figue sortie"), { type: "user", message: { content: [{ type: "tool_result", content: [{ type: "tool_reference", tool_name: "mcp__squad__inbox" }, { type: "text", text: JSON.stringify(shape("dev")) }] }] }, cwd: c },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "mcp__squad__inbox " + BRIEF("dev") } }] }, cwd: c },
    { type: "attachment", attachment: { type: "queued_command", prompt: "figue " + BRIEF("dev"), commandMode: "prompt" }, cwd: c }, "{abîmée mcp__squad__ figue"], none);
  s.thread([meta(c), codexMsg("user", "figue " + BRIEF("dev")), codexMsg("assistant", "figue mcp__squad__ " + BRIEF("dev")), codexMsg("developer", "figue autre consigne")], none);
  s.talk([user(c, "figue importée")], { ...none, id });
  s.projects[0].members[id] = "chef"; // importée d'avant Billy : connue, mais sans preuve
  let r = await s.run("figue");
  assert.deepEqual(r.results, []);
  assert.deepEqual([r.reason, r.files, r.totalFiles, r.bytes, r.totalBytes, r.skipped, r.more], ["end", 0, 0, 0, 0, 0, 0]);
  assert.ok(s.updates.every((u) => !u.totalFiles && !u.totalBytes && !u.skipped));
  s.talk([user(c, "figue gardée")], { ...none, id: kept });
  s.projects[0].own = [kept]; // lancée par Billy
  r = await s.run("figue");
  assert.deepEqual(r.results.map((x) => x.excerpt), ["figue gardée"]);
});

const SECRETS = {
  anthropic: "sk-ant-api03-" + "aB3_".repeat(8), stripe: "sk_live_" + "a1B2".repeat(6), github: "ghp_" + "a1B2".repeat(9), gitlab: "glpat-" + "a1B2".repeat(5), npm: "npm_" + "a1B2".repeat(9),
  hf: "hf_" + "aBcD".repeat(8), google: "ya29.a0" + "AbC-".repeat(8), aws: "AKIA" + "ABCD1234".repeat(2), slack: "xoxb-123456789012-abcdefghij", telegram: "123456789:AAH" + "aB3-".repeat(8),
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.SflKxwRJSMeKKF2QT4", hex: "0123456789abcdef".repeat(2), base64: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYzT4qLm9vB2" };
test("agents : conversation d'avant un relais connue, importée jamais tenue pour sûre", (t) => {
  const dir = tempDir(t), data = path.join(dir, "data"), project = path.join(dir, "projet");
  for (const d of [data, project]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([{ dir: project, name: "projet", lastUsed: 1, members: [
    { name: "chef", role: "chef", engine: "claude", sessionId: "s-chef", before: { account: "x", id: "s-avant" } },
    { name: "dev", role: "dev", engine: "claude", sessionId: "s-importee", imported: true },
    { name: "ui", role: "ui", engine: "codex", threadId: "t-ui" }] }]));
  const agents = createAgents({ configDir: path.join(dir, "mcp"), dataDir: data, emit() {} });
  t.after(() => agents.stop());
  const [p] = agents.searchScope().projects.filter((x) => x.dir === project);
  assert.deepEqual(p.members, { "s-avant": "chef", "s-chef": "chef", "s-importee": "dev", "t-ui": "ui" });
  assert.deepEqual(p.own.sort(), ["s-avant", "s-chef", "t-ui"]);
});

test("masquage : chaque motif, sous plusieurs formes ; texte ordinaire intact", () => {
  for (const [name, key] of Object.entries(SECRETS)) for (const text of [key, `voici ${key} fin`, `"${key}"`, `X=${key}`]) assert.ok(!maskSecrets(text).includes(key.slice(-12)), name + " : " + maskSecrets(text));
  for (const text of ['{"password": "zorglub 42"}', "DB_PASSWORD=zorglub", "AWS_SECRET_ACCESS_KEY=zorglub", "mot de passe : azerty zorglub", "le mot de passe est zorglub", "postgres://bob:zorglub@hote/db", "https://x.fr/?a=1&api_key=zorglub",
    "Cookie: a=1; sid=zorglub", "Authorization: Basic zorglub", "https://hooks.slack.com/services/T0/zorglub", "https://discord.com/api/webhooks/12/zorglub", "**Mot de passe** : `zorglub`", "password = 'zorglub'",
    "-----BEGIN RSA PRIVATE KEY-----\nzorglub\n-----END RSA PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nabc\nzorglub", 'token: "zorglub"', "API Key: zorglub", "clé API : zorglub"]) assert.ok(!maskSecrets(text).includes("zorglub"), text + " -> " + maskSecrets(text));
  for (const text of ["Le fichier /Users/moi/Documents/projet-2-app/app/main/search-worker.js est prêt", "identifiant b53aa90d-2885-462a-a8bb-a15446f6ddfa", "tokens : 45 000 utilisés", "un secret bien gardé", "https://github.com/moi/depot"]) assert.equal(maskSecrets(text), text);
});

const masks = (texts) => { for (const x of texts) assert.ok(!/zorglub/.test(maskSecrets(x)), x + " -> " + maskSecrets(x)); };
test("masquage : --password valeur", () => {
  masks(["outil --password zorglub", "outil --password=zorglub --verbose", "outil --db-password 'zorglub 42' fin", "--api-key zorglub"]);
  assert.equal(maskSecrets("outil --password zorglub --verbose"), `outil --password ${MASK} --verbose`);
  for (const x of ["outil --token-limit 4000", "outil --password --verbose"]) assert.equal(maskSecrets(x), x);
});
test("masquage : -pvaleur", () => {
  masks(["mysql -u root -pzorglub base", "mysqldump -h x -pzorglub", "sshpass -p zorglub ssh x", "docker login -u moi -p zorglub", "outil -pzorglub42"]);
  for (const x of ["mkdir -p dossier/a", "docker run -p 8080:80 image", "find . -print", "docker run -p8080:80 image", "mysql -p base"]) assert.equal(maskSecrets(x), x);
});
test("masquage : curl -u nom:valeur", () => {
  masks(["curl -u moi:zorglub https://x.fr", "curl -sS -umoi:zorglub x", "curl -su moi:zorglub x", "curl --user 'moi:zorglub 42' x", 'curl -X POST -U "moi:zorglub" x', "curl --proxy-user=moi:zorglub x", "curl https://x.fr \\\n  -u moi:zorglub"]);
  assert.equal(maskSecrets("curl -u moi:zorglub https://x.fr"), `curl -u ${MASK} https://x.fr`);
  for (const x of ["curl -s https://x.fr/a", "curl -u moi https://x.fr", "sudo -u moi ls"]) assert.equal(maskSecrets(x), x);
});
test("masquage : --pass valeur", () => {
  masks(["outil --pass zorglub", "outil --pass=zorglub", "outil --db-pass 'zorglub 42'", "openssl rsa -passin pass:zorglub"]);
  for (const x of ["outil --pass --verbose", "outil --passes 3", "outil --bypass-cache oui"]) assert.equal(maskSecrets(x), x);
});
test("masquage : | password | valeur |", () => {
  masks(["| password | zorglub |", "|**Mot de passe**|zorglub 42|", "| a | b |\n| API key | `zorglub` |"]);
  assert.equal(maskSecrets("| nom | valeur |\n| taille | grande |"), "| nom | valeur |\n| taille | grande |");
});
test("masquage : password: puis valeur à la ligne", () => {
  masks(["password:\nzorglub", "password: \n  zorglub 42", "**Mot de passe :**\n\n`zorglub`", "password:\n```\nzorglub\n```", "token:\nzorglub", "- mdp :\n  - zorglub"]);
  assert.equal(maskSecrets("password:\nzorglub\nsuite"), `password:\n${MASK}\nsuite`);
});

test("secret : masqué dans l'extrait et le passage, introuvable, même coupé par un caractère invisible", async (t) => {
  const s = setup(t);
  s.talk([user(s.project, "avant password: zorglub9"), ...Object.values(SECRETS).map((k) => agent(s.project, "repère " + k + " fin")), user(s.project, "repère sk-ant-\u200bapi03-" + "aB3x".repeat(8)), user(s.project, "repère sk-\u200dant-api03-" + "aB3x".repeat(8)), user(s.project, "après password: zorglub9")]);
  const r = await s.run("repere"), all = JSON.stringify(r.results) + JSON.stringify(await Promise.all([s.search.read(r.results[0].ref)])) + JSON.stringify(await s.search.read(r.results[r.results.length - 1].ref));
  assert.equal(r.results.length, Object.keys(SECRETS).length + 2);
  for (const k of [...Object.values(SECRETS), "zorglub9", "aB3xaB3x"]) assert.ok(!all.includes(k.slice(-10)), k);
  assert.ok(all.includes("avant password: " + MASK) && all.includes("après password: " + MASK));
  for (const q of ["zorglub9", "sk-ant-api03", "AKIAABCD", MASK]) { const x = await s.run(q); assert.ok(x.error || !x.results.length, q); }
});

test("passage : contexte, repères, coupe, puis fichier remplacé, référence inconnue ou libérée", async (t) => {
  const s = setup(t);
  const { file } = s.talk([...[1, 2, 3, 4, 5].map((n) => user(s.project, "avant " + n)), agent(s.project, "x".repeat(9000).replace(/x{9}/g, "mot x mot ") + " citron " + "fin ".repeat(5000)), ...[1, 2, 3, 4].map((n) => user(s.project, "suite " + n))]);
  let r = await s.run("citron");
  const p = await s.search.read(r.results[0].ref);
  assert.deepEqual(p.items.map((x) => x.hit), [false, false, false, true, false, false, false]);
  assert.equal(p.items[0].text, "avant 3"); assert.equal(p.items[6].text, "suite 3");
  assert.ok(p.before && p.after && p.items[3].cut && p.items[3].text.length < 8010);
  assert.deepEqual(marked(p.items[3].text, p.items[3].marks), ["citron"]);
  for (const bad of ["x", null, {}, file]) assert.deepEqual(await s.search.read(bad), { error: "gone" });
  s.search.cancel(r.id);
  assert.ok((await s.search.read(r.results[0].ref)).items); // Arrêter garde les résultats
  const text = fs.readFileSync(file);
  fs.rmSync(file); fs.writeFileSync(path.join(path.dirname(file), "autre"), "x"); fs.writeFileSync(file, jsonl([user(s.project, "remplacé")]) + text);
  assert.deepEqual(await s.search.read(r.results[0].ref), { error: "gone" });
  r = await s.run("citron");
  s.search.close();
  assert.deepEqual(await s.search.read(r.results[0].ref), { error: "gone" });
});

test("liens symboliques, liens durs et autres fichiers refusés", { skip: process.platform === "win32" }, async (t) => {
  const s = setup(t), out = path.join(s.root, "dehors.jsonl"), dir = path.join(s.claude, "projects", s.project.replace(/[^a-zA-Z0-9]/g, "-"));
  const { file } = s.talk([user(s.project, "prune ok")]);
  fs.writeFileSync(out, jsonl([user(s.project, "prune dehors")]));
  fs.symlinkSync(out, path.join(dir, uuid() + ".jsonl"));
  fs.linkSync(out, path.join(dir, uuid() + ".jsonl"));
  for (const n of ["auth.json", "notes.jsonl"]) fs.writeFileSync(path.join(dir, n), jsonl([user(s.project, "prune " + n)]));
  fs.mkdirSync(path.join(s.root, "vrai")); fs.copyFileSync(out, path.join(s.root, "vrai", uuid() + ".jsonl"));
  fs.mkdirSync(path.join(s.claude2, "projects")); fs.symlinkSync(path.join(s.root, "vrai"), path.join(s.claude2, "projects", path.basename(dir)));
  fs.symlinkSync(path.join(s.root, "vrai"), path.join(s.codex, "sessions"));
  const r = await s.run("prune");
  assert.deepEqual(r.results.map((x) => x.excerpt), ["prune ok"]);
  fs.renameSync(dir, dir + "2"); fs.symlinkSync(dir + "2", dir); // dossier détourné après la recherche
  assert.deepEqual(await s.search.read(r.results[0].ref), { error: "gone" });
  assert.ok(file);
});

test("plafonds, demandes refusées, nouvelle recherche et arrêt", async (t) => {
  const s = setup(t, { limits: { results: 5, perFile: 3, line: 5000 } });
  for (let n = 0; n < 3; n++) s.talk([user(s.project, "raisin " + "z".repeat(6000)), ...Array.from({ length: 10 }, (_, i) => user(s.project, `raisin ${n} ${i}`))], { mtime: 1000 + n });
  const r = await s.run("raisin");
  assert.equal(r.results.length, 5); assert.equal(r.reason, "results"); assert.ok(r.more > 0 && r.skipped > 0);
  assert.equal(r.results[0].excerpt, "raisin 2 9");
  for (const q of ["a", " ", "..", null, {}, 3]) assert.deepEqual(s.search.start(q), { error: "short" });
  assert.deepEqual(s.search.start("a".repeat(201)), { error: "long" });
  s.updates = [];
  const one = s.search.start("raisin"), two = s.search.start("raisin");
  assert.deepEqual(s.updates.map((u) => [u.id, u.reason]), [[one.id, "cancelled"]]);
  s.search.cancel(one.id); s.search.cancel(two.id); s.search.cancel(two.id);
  assert.equal(s.updates.filter((u) => u.id === two.id && u.done).length, 1);
});

test("textes hostiles : temps de masquage proportionnel", () => {
  for (const s of ["a", "eyJ", "sk-", "password", "-----BEGIN PRIVATE KEY-----", "a://", "token ", "?key", "\"", "Aa1/", "bearer ", "--password ", "| password ", "|", "password:\n", " -p", "mysql ", "mysql -p", "curl ", "curl -u", "curl -u a:", " --pass ", "--"]) {
    const text = s.repeat(Math.ceil(1e6 / s.length)), from = Date.now();
    maskSecrets(text);
    assert.ok(Date.now() - from < 3000, s + " : " + (Date.now() - from) + " ms");
  }
});
