"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { readJson, writeJson, notices, onDamaged } = require("../main/json-store");
const { createSettings } = require("../main/settings");
const { createProjects } = require("../main/projects");
const { createServices } = require("../main/services");
const { createRoleCatalog } = require("../main/role-catalog");
const { createLinks } = require("../main/links");
const { createConnectors, CATALOG } = require("../main/connectors");
const { createAccounts } = require("../main/accounts");
const { createConfig } = require("../assets/config");
const skills = require("../skills");
const { tempDir, readJson: parse } = require("./helpers");

const copies = (file) => fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith(path.basename(file) + ".illisible-")).map((f) => path.join(path.dirname(file), f));
const LINK = { url: "https://github.com/a/b" };
const cipher = { available: () => true, encrypt: (s) => Buffer.from(s).toString("base64"), decrypt: (s) => Buffer.from(s, "base64").toString() };

const accounts = (d) => createAccounts({ dataDir: d, check: async () => false, principalSettings: () => ({}) });
// source perso = dossier du PC : écrit catalog.json et sources-custom.json sans réseau, renvoie l'id du skill
const addSkill = (d) => {
  const folder = path.join(d, "source");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "SKILL.md"), "---\nname: essai\ndescription: Essai\n---\nTexte");
  skills.addSource(d, { folder });
  const id = skills.list(d).find((k) => k.name === "essai").id;
  skills.approve(d, id, true);
  return id;
};

// un enregistrement par fichier de données : [fichier, forme inattendue, action qui écrit]
const STORES = [
  ["settings.json", "[]", (d) => createSettings(d, path.join(d, "absent")).setPref("theme", "dark")],
  ["projects.json", "{}", (d) => createProjects(d).touch(path.join(d, "Jeu"))],
  ["project-aliases.json", "[]", (d) => createProjects(d).rename(path.join(d, "Jeu"), "Mon jeu")],
  ["services.json", "{}", (d) => createServices({ dataDir: d, cipher, confirm: async () => false }).save({ name: "Test", baseUrl: "https://api.example.com/v1", authType: "bearer", key: "cle-de-test" })],
  ["roles.json", "{}", (d) => createRoleCatalog(d).save({ label: "Relecteur", color: "#112233", instructions: "Relis." })],
  ["links.json", "{}", (d) => createLinks(d).add(LINK)],
  ["connectors.json", "[]", (d) => createConnectors(d).toggle(path.join(d, "Jeu"), CATALOG[0].id, true)],
  ["connectors-custom.json", "{}", (d) => createConnectors(d).addMcp({ label: "Mon outil", cmd: "npx", args: ["-y", "x"] })],
  ["connectors-removed.json", "{}", (d) => createConnectors(d).remove(CATALOG[0].id)],
  ["connector-grants.json", "[]", (d) => createConnectors(d).grant(path.join(d, "Jeu"), "dev", CATALOG[0].id, true)],
  ["accounts.json", "[]", (d) => accounts(d).add("codex", "Perso")],
  ["accounts.json", '{"accounts":{"a":1}}', (d) => accounts(d).add("codex", "Perso")],
  ["assets.json", "[]", (d) => createConfig(d).save({ assetSources: [{ id: "a", path: d }] })],
  ["assets.json", '{"assetSources":{"a":1}}', (d) => createConfig(d).save({ assetSources: [{ id: "a", path: d }] })],
  ["skills/catalog.json", "{}", addSkill],
  ["skills/sources-custom.json", "{}", addSkill],
  ["skills/activation.json", "[]", (d) => skills.setActive(d, path.join(d, "Jeu"), "dev", addSkill(d), true)],
];
for (const [name, wrongShape, act] of STORES) {
  test(`${name} (${wrongShape}) : contenu illisible copié avant écriture`, (t) => {
    for (const broken of ['[{"id":"coupé', "", wrongShape]) {
      const dir = tempDir(t), file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, broken);
      act(dir);
      assert.notEqual(fs.readFileSync(file, "utf8"), broken);
      parse(file);
      assert.deepEqual(copies(file).map((f) => fs.readFileSync(f, "utf8")), [broken]);
      assert.equal(fs.readdirSync(path.dirname(file)).some((f) => f.endsWith(".tmp")), false);
    }
  });
  test(`${name} (${wrongShape}) : fichier absent ou sain, aucune copie`, (t) => {
    const dir = tempDir(t), file = path.join(dir, name);
    act(dir);
    assert.ok(fs.existsSync(file));
    fs.writeFileSync(file, wrongShape === "{}" ? "[]" : "{}");
    act(dir);
    assert.deepEqual(copies(file), []);
  });
}

test("accounts.json abîmé : recréer un compte du même nom n'écrase pas l'ancien dossier", (t) => {
  const dir = tempDir(t);
  const old = accounts(dir).add("claude", "Perso");
  const config = path.join(dir, "accounts", old.id, ".claude.json");
  fs.writeFileSync(config, '{"ancien":true}');
  fs.writeFileSync(path.join(dir, "accounts.json"), "{abîmé");
  assert.notEqual(accounts(dir).add("claude", "Perso").id, old.id);
  assert.equal(fs.readFileSync(config, "utf8"), '{"ancien":true}');
});

test("fichier abîmé entre la lecture et l'écriture : copié aussi", (t) => {
  const file = path.join(tempDir(t), "x.json");
  writeJson(file, { a: 1 });
  readJson(file, {});
  fs.writeFileSync(file, "{abîmé");
  writeJson(file, { a: 2 });
  assert.equal(copies(file).length, 1);
  writeJson(file, { a: 3 });
  assert.equal(copies(file).length, 1);
});

test("copie dès la lecture : une seule par contenu, même après un redémarrage, et un seul avis", (t) => {
  const file = path.join(tempDir(t), "x.json"), seen = [];
  onDamaged((n) => seen.push(n));
  t.after(() => onDamaged(null));
  fs.writeFileSync(file, "{abîmé");
  for (let n = 0; n < 3; n++) assert.deepEqual(readJson(file, { vide: 1 }), { vide: 1 });
  assert.equal(fs.readFileSync(file, "utf8"), "{abîmé");
  assert.deepEqual(copies(file).map((f) => fs.readFileSync(f, "utf8")), ["{abîmé"]);
  assert.deepEqual(seen, [{ file, copy: copies(file)[0] }]);
  assert.deepEqual(notices().filter((n) => n.file === file), seen);

  const key = require.resolve("../main/json-store"), loaded = require.cache[key];
  delete require.cache[key];
  const again = require("../main/json-store");
  require.cache[key] = loaded;
  again.readJson(file, {});
  assert.equal(copies(file).length, 1);
  assert.deepEqual(again.notices(), [{ file, copy: copies(file)[0] }]);

  fs.writeFileSync(file, "{autre");
  readJson(file, {});
  assert.equal(copies(file).length, 2);
  assert.equal(seen.length, 2);
});

test("copie impossible à la lecture : avis sans copie, puis nouvel essai", (t) => {
  const file = path.join(tempDir(t), "x.json"), seen = [];
  onDamaged((n) => seen.push(n.copy));
  t.after(() => onDamaged(null));
  fs.writeFileSync(file, "{abîmé");
  const mock = t.mock.method(fs, "copyFileSync", () => { throw Object.assign(new Error("plein"), { code: "ENOSPC" }); });
  readJson(file, {});
  readJson(file, {});
  mock.mock.restore();
  assert.deepEqual(seen, [null]);
  readJson(file, {});
  assert.deepEqual(seen, [null, copies(file)[0]]);
});

test("fichier sain ou absent : aucun avis", (t) => {
  const file = path.join(tempDir(t), "x.json");
  readJson(file, {});
  writeJson(file, { a: 1 });
  readJson(file, {});
  assert.equal(notices().some((n) => n.file === file), false);
});

// connecteurs : une mauvaise forme à l'intérieur est aussi détectée, dès l'affichage
for (const [name, broken, read] of [
  ["connectors.json", '{"jeu":"blender"}', (c, d) => c.list(d)],
  ["connector-grants.json", '{"jeu":{"dev":"blender"}}', (c, d) => c.grants(d, "dev")],
  ["connector-grants.json", '{"jeu":["blender"]}', (c, d) => c.grants(d, "dev")],
  ["connectors-removed.json", "[1]", (c) => c.removed()],
]) {
  test(`${name} ${broken} : copié à la lecture, puis retrait possible sans perte`, (t) => {
    const dir = tempDir(t), file = path.join(dir, name), c = createConnectors(dir);
    fs.writeFileSync(file, broken);
    assert.deepEqual(read(c, path.join(dir, "Jeu")).filter((x) => x.on !== false), []);
    assert.deepEqual(copies(file).map((f) => fs.readFileSync(f, "utf8")), [broken]);
    c.remove(CATALOG[0].id);
    parse(file);
    assert.equal(copies(file).length, 1);
  });
}

test("ancienne application : config.json abîmé lu seulement, rien ajouté dans son dossier", (t) => {
  const dir = tempDir(t), old = path.join(dir, "Claude Squad"), before = process.env.APPDATA;
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, "config.json"), "{abîmé");
  process.env.APPDATA = dir;
  t.after(() => { if (before === undefined) delete process.env.APPDATA; else process.env.APPDATA = before; });
  assert.deepEqual(createConfig(path.join(dir, "neuf")).load().assetSources, []);
  assert.deepEqual(fs.readdirSync(old), ["config.json"]);
});

test("copie impossible : erreur, fichier d'origine intact", (t) => {
  const file = path.join(tempDir(t), "x.json");
  fs.writeFileSync(file, "{abîmé");
  const mock = t.mock.method(fs, "copyFileSync", () => { throw Object.assign(new Error("plein"), { code: "ENOSPC" }); });
  assert.throws(() => writeJson(file, { a: 1 }), /plein/);
  mock.mock.restore();
  assert.equal(fs.readFileSync(file, "utf8"), "{abîmé");
});

test("renommage impossible : ancien fichier intact, aucun .tmp laissé", (t) => {
  const dir = tempDir(t), file = path.join(dir, "x.json");
  writeJson(file, { a: 1 });
  const mock = t.mock.method(fs, "renameSync", () => { throw Object.assign(new Error("refusé"), { code: "EPERM" }); });
  assert.throws(() => writeJson(file, { a: 2 }), /refusé/);
  assert.equal(mock.mock.callCount(), 6);
  mock.mock.restore();
  assert.deepEqual(parse(file), { a: 1 });
  assert.deepEqual(fs.readdirSync(dir), ["x.json"]);
});

test("blocage passager à la lecture : nouvel essai, données lues", (t) => {
  const file = path.join(tempDir(t), "x.json"), real = fs.readFileSync;
  writeJson(file, { a: 1 });
  let left = 2;
  const mock = t.mock.method(fs, "readFileSync", (...args) => { if (left-- > 0) throw Object.assign(new Error("occupé"), { code: "EBUSY" }); return real(...args); });
  assert.deepEqual(readJson(file, {}), { a: 1 });
  mock.mock.restore();
});
