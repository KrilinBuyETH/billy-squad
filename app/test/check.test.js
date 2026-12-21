"use strict";
const test = require("node:test");
// Contrôles sans Electron : traductions, réglages, lancement, services, zip, consignes, messagerie.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");

const APP = path.join(__dirname, "..");
const req = require;

// 2. i18n fr.json / en.json
const I18N = path.join(APP, "renderer", "i18n");
let fr = null, en = null;
test("fr.json parse", () => { fr = JSON.parse(fs.readFileSync(path.join(I18N, "fr.json"), "utf8")); assert.ok(fr && typeof fr === "object"); });
test("en.json parse", () => { en = JSON.parse(fs.readFileSync(path.join(I18N, "en.json"), "utf8")); assert.ok(en && typeof en === "object"); });
if (fr && en) {
  test("clés présentes en fr, absentes en en", () => {
    const miss = Object.keys(fr).filter((k) => !(k in en));
    assert.deepEqual(miss, [], "manquent en en.json : " + miss.slice(0, 10).join(", ") + (miss.length > 10 ? " …" : ""));
  });
  test("clés présentes en en, absentes en fr", () => {
    const miss = Object.keys(en).filter((k) => !(k in fr));
    assert.deepEqual(miss, [], "manquent en fr.json : " + miss.slice(0, 10).join(", ") + (miss.length > 10 ? " …" : ""));
  });
  test("valeurs non vides (fr et en)", () => {
    const empty = [...Object.entries(fr), ...Object.entries(en)].filter(([, v]) => typeof v !== "string" || v.trim() === "").map(([k]) => k);
    assert.deepEqual(empty, []);
  });
}

// ---------- 3. settings.js ----------
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "billy-test-"));
test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
const { init } = req(path.join(APP, "main", "i18n.js"));
init(() => ({ language: "fr" }), () => "fr");
const { createSettings } = req(path.join(APP, "main", "settings.js"));

// 3. settings.js (dataDir temporaire)
test("setModel par rôle ne touche pas un autre rôle", () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, "set-"));
  const s = createSettings(dir);
  s.setModel("dev", "claude", "opus-5-5");
  s.setModel("chef", "codex", "gpt-5");
  assert.equal(s.model("dev", "claude"), "opus-5-5");
  assert.equal(s.model("chef", "codex"), "gpt-5");
  s.setModel("chef", "claude", "sonnet-5-5");
  assert.equal(s.model("dev", "claude"), "opus-5-5", "dev changé par un set sur chef");
  assert.equal(s.model("dev", "codex"), "", "moteur codex de dev modifié");
  s.setModel("chef", "claude", "");
  assert.equal(s.model("dev", "claude"), "opus-5-5", "dev changé après vidage de chef");
});
test("setModel refuse rôle/moteur inconnus et valeur invalide", () => {
  const s = createSettings(fs.mkdtempSync(path.join(tmpRoot, "set-")));
  assert.throws(() => s.setModel("Dev!", "claude", "x"));
  assert.throws(() => s.setModel("dev", "gemini", "x"));
  assert.throws(() => s.setModel("dev", "claude", "a b;rm"));
});
test("setEffort valide par moteur et isole les rôles", () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, "effort-"));
  const s = createSettings(dir, path.join(dir, "absent.json"));
  assert.equal(s.effort("dev", "claude"), "");
  s.setEffort("dev", "claude", "xhigh");
  s.setEffort("chef", "codex", "low");
  assert.equal(s.effort("dev", "claude"), "xhigh");
  assert.equal(s.effort("chef", "claude"), "");
  assert.equal(s.effort("chef", "codex"), "low");
  assert.throws(() => s.setEffort("dev", "codex", "minimal"));
  assert.throws(() => s.setEffort("dev", "codex", "max"));
  assert.throws(() => s.setEffort("dev", "gemini", "high"));
  s.setEffort("dev", "claude", "");
  assert.equal(s.effort("dev", "claude"), "");
});
test("efforts Codex selon le slug du cache; repli et changement de modèle", () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, "cache-"));
  const cache = path.join(dir, "models_cache.json");
  fs.writeFileSync(cache, JSON.stringify({ models: [
    { slug: "astra", supported_reasoning_levels: ["low", "max", "ultra", "persistent"].map((effort) => ({ effort })) },
    { slug: "sol", supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }] },
  ] }));
  const s = createSettings(dir, cache);
  assert.deepEqual(s.effortChoices("dev", "claude"), ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(s.effortChoices("dev", "codex", "astra"), ["low", "max", "ultra", "persistent"]);
  s.setEffort("dev", "codex", "persistent", "astra");
  assert.equal(s.effort("dev", "codex", "astra"), "persistent");
  assert.equal(s.effort("dev", "codex", "sol"), "");
  s.setModel("dev", "codex", "sol");
  assert.deepEqual(s.effortChoices("dev", "codex"), ["medium", "high"]);
  assert.equal(s.effort("dev", "codex"), "");
  assert.throws(() => s.setEffort("dev", "codex", "ultra"));
  s.setModel("dev", "codex", "inconnu");
  assert.deepEqual(s.effortChoices("dev", "codex"), ["low", "medium", "high", "xhigh"]);
  fs.writeFileSync(cache, "{");
  assert.deepEqual(s.effortChoices("dev", "codex", "astra"), ["low", "medium", "high", "xhigh"]);
});
test("setCodexRight valide sandbox/approval et isole les rôles", () => {
  const s = createSettings(fs.mkdtempSync(path.join(tmpRoot, "rights-")));
  assert.deepEqual(s.codexRight("securite"), { sandboxMode: "", approvalPolicy: "" });
  s.setCodexRight("securite", "sandboxMode", "read-only");
  s.setCodexRight("chef", "approvalPolicy", "never");
  assert.equal(s.codexRight("securite").sandboxMode, "read-only");
  assert.equal(s.codexRight("securite").approvalPolicy, "");
  assert.equal(s.codexRight("chef").approvalPolicy, "never");
  assert.throws(() => s.setCodexRight("dev", "sandboxMode", "readonly"));
  assert.throws(() => s.setCodexRight("dev", "approvalPolicy", "always"));
});
test("setLimit bornes 10000..2000000 et défaut 150000", () => {
  const s = createSettings(fs.mkdtempSync(path.join(tmpRoot, "set-")));
  assert.equal(s.limit(), 150000);
  assert.equal(s.setLimit(200000), 200000);
  assert.equal(s.limit(), 200000);
  assert.throws(() => s.setLimit(5));
  assert.throws(() => s.setLimit(3000000));
});
test("setPref: taille de police bornée, choix refusés", () => {
  const s = createSettings(fs.mkdtempSync(path.join(tmpRoot, "set-")));
  assert.equal(s.prefs().termFontSize, 13);
  assert.throws(() => s.setPref("termFontSize", 99));
  assert.throws(() => s.setPref("theme", "neon"));
  assert.throws(() => s.setPref("__proto__", "x"));
});

// 3b. buildLaunch (faux exécutables, aucun processus)
const { buildLaunch } = req(path.join(APP, "main", "launch.js"));
const configDir = fs.mkdtempSync(path.join(tmpRoot, "launch-"));
const launchBase = { name: "test", title: "Test", instructions: "Consignes", busUrl: "http://127.0.0.1:1234", token: "123456789", configDir, sessionId: "session-test" };
const fakeExe = (engine) => ({ file: path.join(tmpRoot, engine + ".exe"), prefix: [] });
const slash = (value) => value.replace(/\\/g, "/");
const hookFor = (file, target) => ({ type: "command", command: `node "${slash(path.join(APP, "main", file))}" "${slash(target)}"` });
const hook = hookFor("session-hook.js", path.join(configDir, "session-test-12345678.json"));
const rappelHook = hookFor("rappel-hook.js", path.join(configDir, "rappel-test-12345678.txt"));
const originalClaude = [
  "--mcp-config", path.join(configDir, "mcp-test-12345678.json"),
  "--allowedTools", "mcp__squad", "--disallowedTools", "SendMessage", "ListAgents",
  "--settings", JSON.stringify({ crossSessionInbound: "refuse", hooks: { SessionStart: [
    { matcher: "clear", hooks: [hook, rappelHook] }, { matcher: "compact|resume", hooks: [rappelHook] },
  ] } }),
  "--name", "Test", "--session-id", "session-test", "--append-system-prompt", "Consignes",
];
const originalCodex = [
  "--no-daemon", "--no-alt-screen",
  "-c", "check_for_update_on_startup=false",
  "-c", 'mcp_servers.squad.url="http://127.0.0.1:1234"',
  "-c", 'mcp_servers.squad.bearer_token_env_var="SQUAD_TOKEN"',
  "-c", 'mcp_servers.squad.default_tools_approval_mode="approve"',
  "-c", "mcp_servers.squad.tool_timeout_sec=600",
  "-c", 'developer_instructions="Consignes"',
];
test("buildLaunch Claude : args originaux par défaut, --effort exact si choisi", () => {
  const base = buildLaunch({ ...launchBase, engine: "claude" }, fakeExe);
  try {
    assert.equal(base.file, fakeExe("claude").file);
    assert.deepEqual(base.args, originalClaude);
  } finally { base.cleanup(); }
  const explicit = buildLaunch({ ...launchBase, engine: "claude", model: "opus", effort: "max", codexRights: { sandboxMode: "read-only", approvalPolicy: "never" } }, fakeExe);
  try {
    const expected = [...originalClaude];
    expected.splice(expected.indexOf("--session-id"), 0, "--model", "opus", "--effort", "max");
    assert.deepEqual(explicit.args, expected);
  } finally { explicit.cleanup(); }
});
test("buildLaunch Codex : args originaux par défaut, options exactes si choisies", () => {
  const base = buildLaunch({ ...launchBase, engine: "codex" }, fakeExe);
  assert.equal(base.file, fakeExe("codex").file);
  assert.deepEqual(base.args, originalCodex);
  const blank = buildLaunch({ ...launchBase, engine: "codex", effort: "", codexRights: { sandboxMode: "", approvalPolicy: "" } }, fakeExe);
  assert.deepEqual(blank.args, originalCodex);
  const explicit = buildLaunch({ ...launchBase, engine: "codex", model: "astra", effort: "persistent", codexRights: { sandboxMode: "read-only", approvalPolicy: "never" } }, fakeExe);
  assert.deepEqual(explicit.args, [...originalCodex, "-c", 'model="astra"', "-c", 'model_reasoning_effort="persistent"', "-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"']);
});

// 4. services.js target() / hide()
// services.js n'exporte que createServices : on compile le fichier en ajoutant un export temporaire en mémoire, sans modifier la source.
const svcFile = path.join(APP, "main", "services.js");
const svcSrc = fs.readFileSync(svcFile, "utf8") + "\nmodule.exports.__internals = { target, hide, checkBase };";
const svcMod = new Module(svcFile, null);
svcMod.filename = svcFile;
svcMod.paths = Module._nodeModulePaths(path.dirname(svcFile));
svcMod._compile(svcSrc, svcFile);
const { target, hide } = svcMod.exports.__internals;

test("target : chemin relatif sous la base", () => {
  assert.equal(target("https://api.example.com/v1", "items?x=1").href, "https://api.example.com/v1/items?x=1");
  assert.equal(target("https://api.example.com/v1/", "/a/b").href, "https://api.example.com/v1/a/b");
});
test("target : sortie de la base refusée (../, autre origine, URL absolue)", () => {
  assert.throws(() => target("https://api.example.com/v1", "../../secret"));
  assert.throws(() => target("https://api.example.com/v1", "https://evil.example/x"));
  // « //hôte/x » : les / de tête sont retirés -> reste sous la base (pas une sortie)
  assert.equal(target("https://api.example.com/v1", "//evil.example/x").href, "https://api.example.com/v1/evil.example/x");
  assert.throws(() => target("https://api.example.com/v1", "..%2f..%2fsecret"));
  assert.throws(() => target("https://api.example.com/v1", "a\\..\\b"));
});
test("target : base http refusée hors localhost, URL avec identifiants refusée", () => {
  assert.throws(() => target("http://api.example.com/v1", "x"));
  assert.doesNotThrow(() => target("http://localhost:8080/v1", "x"));
  assert.throws(() => target("https://user:pw@api.example.com/v1", "x"));
  assert.throws(() => target("https://api.example.com/v1?k=1", "x"));
});
test("hide : masque la clé en clair, encodée URL, base64 et JSON", () => {
  const key = "sk-secret+/=123";
  const raw = `a ${key} b ${encodeURIComponent(key)} c ${Buffer.from(key).toString("base64").replace(/=+$/, "")} d ${JSON.stringify(key).slice(1, -1)}`;
  const out = hide(raw, key);
  assert.ok(!out.includes(key), "clé brute visible");
  assert.ok(!out.includes(encodeURIComponent(key)), "clé encodée URL visible");
  assert.ok(!out.includes(Buffer.from(key).toString("base64").replace(/=+$/, "")), "clé base64 visible");
  assert.ok(out.includes("[clé masquée]"));
});
test("hide : sans clé, texte inchangé", () => {
  assert.equal(hide("rien à cacher", ""), "rien à cacher");
  assert.equal(hide("rien à cacher", undefined), "rien à cacher");
});

// 5. skills/zip.js (zip fabriqué en mémoire)
const { entries } = req(path.join(APP, "skills", "zip.js"));

// Petit écrivain de zip pour le test (CRC non vérifié par zip.js).
function makeZip(items) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const it of items) {
    const name = Buffer.from(it.name, "utf8");
    const data = it.data || Buffer.alloc(0);
    const packed = it.method === 8 ? zlib.deflateRawSync(data) : data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(it.method || 0, 8);
    lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, packed]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(it.method || 0, 10);
    ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE((it.mode || 0o100644) * 65536 >>> 0, 38); ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("zip : fichiers stockés et déflatés relus à l'identique", () => {
  const buf = makeZip([
    { name: "a.txt", data: Buffer.from("bonjour"), method: 0 },
    { name: "dossier/b.md", data: Buffer.from("# titre\n".repeat(50)), method: 8 },
  ]);
  const files = entries(buf);
  assert.deepEqual(files.map((f) => f.name), ["a.txt", "dossier/b.md"]);
  assert.equal(files[0].read().toString(), "bonjour");
  assert.equal(files[1].read().toString(), "# titre\n".repeat(50));
});
test("zip : dossiers et liens symboliques ignorés", () => {
  const buf = makeZip([
    { name: "dir/", data: Buffer.alloc(0), mode: 0o040755 },
    { name: "lien", data: Buffer.from("cible"), mode: 0o120777 },
    { name: "ok.txt", data: Buffer.from("x") },
  ]);
  assert.deepEqual(entries(buf).map((f) => f.name), ["ok.txt"]);
});
test("zip : chemin ../ rendu tel quel, rien écrit (l'appelant décide)", () => {
  const buf = makeZip([{ name: "../../evil.txt", data: Buffer.from("x") }]);
  const files = entries(buf);
  assert.equal(files[0].name, "../../evil.txt");
  assert.ok(!fs.existsSync(path.resolve(tmpRoot, "..", "..", "evil.txt")));
});
test("zip : fichier > 2 Mo refusé à la lecture", () => {
  const buf = makeZip([{ name: "gros.bin", data: Buffer.alloc(2 * 1024 * 1024 + 1, 1) }]);
  const f = entries(buf)[0];
  assert.throws(() => f.read(), /trop gros/);
});
test("zip : non-zip refusé", () => {
  assert.throws(() => entries(Buffer.from("ceci n'est pas un zip du tout")), /illisible/);
});

// 7. connectors.js remove / removed / restore
const { createConnectors, CATALOG } = req(path.join(APP, "main", "connectors.js"));
const cdir = fs.mkdtempSync(path.join(tmpRoot, "conn-"));
const conn = createConnectors(cdir);
const PROJ = path.join(tmpRoot, "projet-test");
const builtinId = CATALOG[0].id;
test("remove d'un builtin : absent de all(), présent dans removed()", () => {
  assert.ok(conn.all().some((c) => c.id === builtinId), "précondition : builtin présent");
  conn.remove(builtinId);
  assert.ok(!conn.all().some((c) => c.id === builtinId), "encore dans all()");
  assert.ok(conn.removed().some((c) => c.id === builtinId), "absent de removed()");
  assert.ok(!conn.list(PROJ).some((c) => c.id === builtinId), "encore dans list()");
});
test("remove d'un builtin : pas de doublon à la 2e suppression", () => {
  conn.remove(builtinId);
  const raw = JSON.parse(fs.readFileSync(path.join(cdir, "connectors-removed.json"), "utf8"));
  assert.equal(raw.filter((x) => x === builtinId).length, 1);
});
test("restore : revient dans all()/list(), plus dans removed()", () => {
  conn.restore(builtinId);
  assert.ok(conn.all().some((c) => c.id === builtinId), "pas revenu dans all()");
  assert.ok(conn.list(PROJ).some((c) => c.id === builtinId), "pas revenu dans list()");
  assert.ok(!conn.removed().some((c) => c.id === builtinId), "encore dans removed()");
});

// 8. role-catalog : skills
const rc = req(path.join(APP, "main", "role-catalog.js"));
const roles = req(path.join(APP, "main", "roles.js"));
test("EXTRA (métiers ajoutés) : tous skills vides", () => {
  assert.ok(Array.isArray(rc.EXTRA) && rc.EXTRA.length > 0, "EXTRA vide ou absent");
  const bad = rc.EXTRA.filter((r) => Array.isArray(r.skills) ? r.skills.length > 0 : r.skills !== undefined).map((r) => r.id);
  assert.deepEqual(bad, [], "rôles avec skills non vide");
});
test("ROLES (rôles de base) : aucun skills non vide", () => {
  const bad = roles.ROLES.filter((r) => r.skills && r.skills.length).map((r) => r.id);
  assert.deepEqual(bad, []);
});

// 9. skills/index.js sources() / list() (sources.json = [])
const sk = req(path.join(APP, "skills", "index.js"));
test("sources.json est bien []", () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(APP, "skills", "sources.json"), "utf8")), []);
});
test("sources() et list() sans erreur sur dataDir vide", () => {
  const sdir = fs.mkdtempSync(path.join(tmpRoot, "skills-"));
  assert.deepEqual(sk.sources(sdir), []);
  assert.deepEqual(sk.list(sdir), []);
});

// 10. projects.js archiver / restaurer / oublier
const { createProjects } = req(path.join(APP, "main", "projects.js"));
const pdir = fs.mkdtempSync(path.join(tmpRoot, "proj-"));
const pj = createProjects(pdir);
const PD = path.join(tmpRoot, "monprojet");
const member = { name: "dev", role: "dev", engine: "claude", sessionId: "sess-1" };
test("archive : absent de all() et hidden() (pas de retour par le scan), members gardés", () => {
  pj.remember(PD, member);
  assert.equal(pj.all().length, 1);
  pj.archive(PD);
  assert.equal(pj.all().length, 0);
  assert.ok(pj.hidden(PD), "le scan reverrait le projet");
  assert.equal(pj.archivedList().length, 1);
  assert.deepEqual(pj.get(PD).members.map((m) => m.sessionId), ["sess-1"]);
});
test("restore : revient identique", () => {
  const before = JSON.stringify(pj.get(PD).members);
  pj.restore(PD);
  assert.equal(pj.all().length, 1);
  assert.equal(pj.archivedList().length, 0);
  assert.equal(JSON.stringify(pj.get(PD).members), before);
});
test("archiveMember : session gardée, drapeau réversible", () => {
  pj.archiveMember(PD, "dev", true);
  assert.equal(pj.get(PD).members[0].archived, true);
  assert.equal(pj.get(PD).members[0].sessionId, "sess-1");
  pj.archiveMember(PD, "dev", false);
  assert.equal(pj.get(PD).members[0].archived, undefined);
});
test("hide garde les members ; forget les vide", () => {
  pj.hide(PD);
  assert.equal(pj.all().length, 0);
  assert.equal(pj.get(PD).members.length, 1);
  pj.forget(PD);
  assert.equal(pj.get(PD).members.length, 0);
  assert.equal(pj.archivedList().length, 0);
});

// 11. guide-auto.js : montrer le guide seul ou non
const ga = req(path.join(APP, "renderer", "guide-auto.js"));
const auto = (saved, ctx = { hasTiles: false, hasChief: false }) => ga.autoAction(ga.normalize(saved), ctx);
test("premier lancement : dialogue auto", () => assert.equal(auto({}), "dialog"));
test("déjà vu (seen) : plus rien tout seul", () => assert.equal(auto({ seen: true, step: 1, done: false }), "none"));
test("ancien état step>1 ou done => seen", () => {
  assert.equal(ga.normalize({ step: 2 }).seen, true);
  assert.equal(ga.normalize({ done: true }).seen, true);
  assert.equal(auto({ step: 3 }, { hasTiles: true, hasChief: true }), "none");
});
test("fenêtres déjà ouvertes : pas de dialogue", () => assert.equal(auto({}, { hasTiles: true, hasChief: false }), "none"));
test("seen=false step 3 avec chef : bandeau une fois", () => assert.equal(ga.autoAction({ step: 3, done: false, seen: false }, { hasTiles: true, hasChief: true }), "banner"));

// 12. aucun projet choisi (dir = null) : pas de TypeError
test("connectors.list/grants/launchFor(null) : listes vides", () => {
  const c = createConnectors(fs.mkdtempSync(path.join(tmpRoot, "nul-")));
  const l = c.list(null);
  assert.ok(Array.isArray(l) && l.every((x) => x.on === false));
  assert.deepEqual(c.grants(null, "dev"), []);
  assert.deepEqual(c.launchFor(null), []);
});
test("connectors.toggle(null) : message clair, pas un TypeError", () => {
  const c = createConnectors(fs.mkdtempSync(path.join(tmpRoot, "nul-")));
  assert.throws(() => c.toggle(null, CATALOG[0].id, true), (e) => !(e instanceof TypeError) && /dossier/i.test(e.message));
});
test("skills.active(null) vide ; setActive(null) message clair", () => {
  const d = fs.mkdtempSync(path.join(tmpRoot, "nul-"));
  assert.deepEqual(sk.active(d, null, "dev"), []);
  assert.throws(() => sk.setActive(d, null, "dev", "x", true), (e) => !(e instanceof TypeError) && /dossier/i.test(e.message));
});

// 13. attention.js (attend le joueur) et tasks.js (rapports)
const att = req(path.join(APP, "main", "attention.js"));
const { createTasks, wantsReport } = req(path.join(APP, "main", "tasks.js"));
test("hasDialog : autorisation numérotée / Enter to confirm oui, écran normal ou « fini » non", () => {
  assert.equal(att.hasDialog("Do you want to proceed?\n❯ 1. Yes\n  2. No"), true);
  assert.equal(att.hasDialog("Press Enter to confirm"), true);
  assert.equal(att.hasDialog("Tâche finie, rapport envoyé.\n❯ "), false);
  assert.equal(att.hasDialog("❯ 1. ancien texte\nautre chose\n❯ salut"), false);
});
test("attention : une alerte par attente, pas de répétition, nouvelle attente = nouvelle alerte", () => {
  const a = att.createAttention();
  assert.equal(a.update("x", true), "start");
  assert.equal(a.update("x", true), null);
  assert.equal(a.update("x", true), null);
  assert.equal(a.update("x", false), "end");
  assert.equal(a.update("x", false), null);
  assert.equal(a.update("x", true), "start");
});
test("tasks : A->B crée la tâche, B->A la rend", () => {
  const k = createTasks();
  assert.equal(k.sent("t", "chef", "dev"), "assigned");
  assert.deepEqual(k.owed("t", "dev"), ["chef"]);
  assert.equal(k.sent("t", "dev", "chef"), "returned");
  assert.deepEqual(k.owed("t", "dev"), []);
  assert.deepEqual(k.gate("t", "dev"), { ok: true });
});
test("tasks : task_done refusé 2 fois puis laissé passer avec signalement", () => {
  const k = createTasks();
  k.sent("t", "chef", "dev");
  assert.deepEqual(k.gate("t", "dev"), { block: true, requesters: ["chef"] });
  assert.equal(k.gate("t", "dev").block, true);
  const third = k.gate("t", "dev");
  assert.equal(third.ok, true);
  assert.deepEqual(third.abandoned, ["chef"]);
  assert.deepEqual(k.gate("t", "dev"), { ok: true });
});
test("tasks : rappel après 90 s calme, une seule fois", () => {
  const k = createTasks();
  k.sent("t", "chef", "dev", 1000);
  assert.deepEqual(k.due(1000 + 89000, () => 100000), []);
  assert.deepEqual(k.due(1000 + 91000, () => 10000), []);
  assert.deepEqual(k.due(1000 + 91000, () => 95000), [{ team: "t", worker: "dev", requester: "chef" }]);
  assert.deepEqual(k.due(1000 + 200000, () => 95000), []);
});
test("tasks : équipes séparées et forget", () => {
  const k = createTasks();
  k.sent("t1", "chef", "dev");
  assert.deepEqual(k.owed("t2", "dev"), []);
  k.forget("t1", "dev");
  assert.equal(k.size(), 0);
});
test("bus : task_done refusé sans rapport, accepté après send_message", async () => {
  const { createBus } = req(path.join(APP, "main", "bus.js"));
  const done = [];
  const bus = createBus({ onDone: () => { done.push(1); return "OK"; } });
  const url = await bus.start();
  const chef = bus.register({ name: "chef", role: "chef", engine: "claude", team: "t", projectDir: "x" });
  const dev = bus.register({ name: "dev", role: "dev", engine: "codex", team: "t", projectDir: "x" });
  const call = async (token, name, args = {}) => {
    const r = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return (await r.json()).result;
  };
  await call(chef.token, "send_message", { to: "dev", message: "fais X" });
  const refused = await call(dev.token, "task_done");
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Rapport non rendu à @chef/);
  await call(dev.token, "send_message", { to: "chef", message: "rapport" });
  const ok = await call(dev.token, "task_done");
  assert.ok(!ok.isError, ok.content[0].text);
  assert.equal(done.length, 1);
  bus.tasksTick(Date.now() + 1e6, () => 1e6);
  bus.stop();
});

test("wantsReport : chef oui, préfixe Tâche oui, FYI/Info/Merci jamais, agent hors chef non", () => {
  assert.equal(wantsReport("fais X", true), true);
  assert.equal(wantsReport("Tâche : fais X", false), true);
  assert.equal(wantsReport("TACHE: fais X", false), true);
  assert.equal(wantsReport("fais X", false), false);
  assert.equal(wantsReport("FYI : le build est cassé", true), false);
  assert.equal(wantsReport("Info: ok", true), false);
  assert.equal(wantsReport("merci beaucoup", true), false);
  assert.equal(wantsReport("Mercredi on voit", true), true);
});
test("tasks : sent(create=false) ne crée rien", () => {
  const k = createTasks();
  assert.equal(k.sent("t", "dev", "dev2", 1, false), "none");
  assert.equal(k.size(), 0);
});
test("bus : message agent->agent hors chef sans « Tâche » ne bloque pas task_done", async () => {
  const { createBus } = req(path.join(APP, "main", "bus.js"));
  const bus = createBus({ onDone: () => "OK" });
  const url = await bus.start();
  const a = bus.register({ name: "a", role: "dev", engine: "claude", team: "t", projectDir: "x" });
  const b = bus.register({ name: "b", role: "dev", engine: "codex", team: "t", projectDir: "x" });
  const call = async (token, name, args = {}) => (await (await fetch(url, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result;
  await call(a.token, "send_message", { to: "b", message: "regarde ce fichier" });
  assert.ok(!(await call(b.token, "task_done")).isError);
  await call(a.token, "send_message", { to: "b", message: "Tâche : relis le fichier" });
  assert.equal((await call(b.token, "task_done")).isError, true);
  bus.stop();
});

// 14. nom Billy Squad, licence Apache-2.0
test("package.json : name, productName, license, appId, artifactName", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8"));
  assert.equal(pkg.name, "billy-squad");
  assert.equal(pkg.productName, "Billy Squad");
  assert.equal(pkg.license, "Apache-2.0");
  assert.equal(pkg.build.appId, "com.billysquad.app");
  assert.ok(pkg.build.mac.artifactName.startsWith("Billy-Squad-"));
});
test("LICENSE Apache 2.0 complet + NOTICE du bon propriétaire", () => {
  const lic = fs.readFileSync(path.join(APP, "..", "LICENSE"), "utf8");
  assert.match(lic, /Apache License\s+Version 2\.0, January 2004/);
  assert.ok(lic.includes("END OF TERMS AND CONDITIONS"));
  assert.ok(fs.readFileSync(path.join(APP, "..", "NOTICE"), "utf8").includes("Copyright 2026 KrilinBuyETH"));
});
test("brand.js : nom, dossier de données, version/licence", () => {
  const b = req(path.join(APP, "main", "brand.js"));
  assert.equal(b.NAME, "Billy Squad");
  assert.equal(b.DATA_DIR, "BillySquad");
  assert.equal(b.LICENSE, "Apache-2.0");
});
test("plus de « Claude Squad 2 » visible (i18n, index.html, main.js, roles.js)", () => {
  for (const f of ["renderer/i18n/fr.json", "renderer/i18n/en.json", "renderer/index.html", "main/main.js", "main/roles.js"]) {
    assert.ok(!fs.readFileSync(path.join(APP, f), "utf8").includes("Claude Squad 2"), f);
  }
});

// 15. règle de rapport (roles.js)
const rl = req(path.join(APP, "main", "roles.js"));
test("instructions non-chef : rapport une seule fois, pas de recopie", () => {
  for (const id of ["dev", "dev2", "testeur"]) {
    const txt = rl.instructions({ id, mission: "m" }, id);
    assert.ok(txt.includes("Rapport = UNE seule fois, dans send_message au demandeur"), id);
    assert.ok(txt.includes("« Rapport envoyé à @nom. »"), id);
    assert.ok(txt.includes("vault/Journal/" + id + ".md reste le seul autre endroit"), id);
  }
});
test("instructions chef : variante chef, pas la règle sous-agent", () => {
  const txt = rl.instructions({ id: "chef", mission: "m" }, "chef");
  assert.ok(txt.includes("ne répète pas mot pour mot"));
  assert.ok(!txt.includes("Rapport envoyé à @nom"));
});
test("rappel (reminder) ≤ 700 caractères et contient l'idée, chef et non-chef", () => {
  for (const id of ["chef", "dev", "dev2", "testeur", "custom"]) {
    const r = rl.reminder({ id });
    assert.ok(r.length <= 700, id + " : " + r.length);
  }
  assert.ok(rl.reminder({ id: "dev" }).includes("Rapport envoyé à @nom"));
  assert.ok(rl.reminder({ id: "chef" }).includes("sans répéter leurs rapports"));
});

// 16. échelle z-index (styles.css)
test("variables --z-* ordonnées, plus de z-index géant en dur, menu > terminaux", () => {
  const css = fs.readFileSync(path.join(APP, "renderer", "styles.css"), "utf8");
  const z = Object.fromEntries([...css.matchAll(/--z-(\w+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  assert.ok(z.term < z.bar && z.bar < z.menu && z.menu < z.panel && z.panel < z.dialog, JSON.stringify(z));
  const hard = [...css.matchAll(/z-index:\s*(\d+)/g)].map((m) => Number(m[1])).filter((n) => n >= 1000);
  assert.deepEqual(hard, [], "z-index en dur ≥ 1000");
  assert.match(css, /header \{[^}]*z-index: var\(--z-menu\)/);
  assert.match(css, /#grid \{[^}]*isolation: isolate/);
});

// 17. vidage et passation (clear.js, roles.js reminder/economy)
const clr = req(path.join(APP, "main", "clear.js"));
const T0 = 1_000_000_000;
test("clearDue : seuil de contexte, branche cache perdu, pas d'appel = pas de vidage", () => {
  assert.equal(clr.clearDue({ context: 149999, lastCall: T0 }, T0, 150000), false);
  assert.equal(clr.clearDue({ context: 150000, lastCall: T0 }, T0, 150000), true);
  assert.equal(clr.clearDue({ context: 320000, lastCall: T0 }, T0, 150000), true);
  assert.equal(clr.clearDue({ context: 1000, lastCall: T0 - clr.CACHE_TTL }, T0, 150000), true);
  assert.equal(clr.clearDue({ context: 1000, lastCall: 0 }, T0, 150000), false);
});
test("taskDoneOk : sous seuil = OK sans journal ; au seuil = journal exigé", () => {
  assert.equal(clr.taskDoneOk({ due: false, noted: false }), true, "sous seuil sans journal");
  assert.equal(clr.taskDoneOk({ due: true, noted: false }), false, "seuil sans passation");
  assert.equal(clr.taskDoneOk({ due: true, noted: true }), true, "seuil avec passation fraîche");
});
test("nudgeDue : table de vérité (chaque exclusion isolée)", () => {
  const ok = { isChef: false, due: true, status: "ready", sending: false, quietFor: 5000, quietNeeded: 4000, draft: 0, dialog: false, busy: false, lock: false, asked: false, clearAsked: 0 };
  assert.equal(clr.nudgeDue(ok), true, "cas nominal");
  const cases = { isChef: true, due: false, status: "paused", sending: true, quietFor: 100, draft: 3, dialog: true, busy: true, lock: true, asked: true, clearAsked: 123 };
  for (const [k, v] of Object.entries(cases)) assert.equal(clr.nudgeDue({ ...ok, [k]: v }), false, k);
});
test("reminder : « lis … passation » pour chaque non-chef, chef sans chemin de fichier, ≤ 700 car., règle de parole complète", () => {
  const rl2 = req(path.join(APP, "main", "roles.js"));
  for (const id of ["dev", "dev2", "testeur", "a".repeat(30)]) {
    const r = rl2.reminder({ id });
    assert.ok(r.length <= 700, id + " : " + r.length);
    assert.ok(r.includes(`lis vault/Journal/${id}.md (ta passation)`), id);
    assert.ok(r.includes("Caveman ne coupe jamais l'important"), id + " : règle de parole tronquée");
  }
  const chef = rl2.reminder({ id: "chef" });
  assert.ok(chef.length <= 700, "chef : " + chef.length);
  assert.ok(!chef.includes("vault/Journal/chef"), "chef : chemin de passation inexistant");
  assert.ok(chef.includes("ne concerne pas le chef"));
  assert.ok(chef.includes("Caveman ne coupe jamais l'important"));
});
test("economy : passation seulement si l'app la demande ; chef sans obligation de journal", () => {
  const rl2 = req(path.join(APP, "main", "roles.js"));
  const dev = rl2.instructions({ id: "dev", mission: "m" }, "dev");
  assert.ok(dev.includes("SEULEMENT si l'app te la demande"));
  assert.ok(!dev.includes("état noté dans vault/Journal"));
  const chef = rl2.instructions({ id: "chef", mission: "m" }, "chef");
  assert.ok(!chef.includes("SEULEMENT si l'app te la demande"));
});
