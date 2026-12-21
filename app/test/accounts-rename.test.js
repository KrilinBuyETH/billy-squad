"use strict";
const test = require("node:test");
// Test statique du renommage de comptes (main/accounts.js), dossier temporaire, aucun vrai compte.
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { createAccounts } = require("../main/accounts.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-rename-"));
let events = 0;
const accounts = createAccounts({ dataDir: dir, principalSettings: () => ({}), check: async () => true, emit: (n) => { if (n === "accounts:changed") events++; } });
const stored = () => JSON.parse(fs.readFileSync(path.join(dir, "accounts.json"), "utf8")).accounts;
const throws = (f) => { try { f(); } catch (e) { return e.message; } return null; };
const rejects = async (p) => { try { await p; } catch (e) { return e.message; } return null; };

const perso = accounts.add("claude", "Perso");
const pro = accounts.add("claude", "Pro");
const cx = accounts.add("codex", "Perso");

test("renomme : label change, id et dossier inchangés", async () => {
  const before = stored().find((a) => a.id === perso.id);
  const e0 = events;
  const v = await accounts.rename(perso.id, "  Mon compte  ");
  const after = stored().find((a) => a.id === perso.id);
  assert.equal(v.label, "Mon compte"); assert.equal(after.label, "Mon compte");
  assert.equal(after.id, before.id); assert.equal(after.dir, before.dir);
  assert.ok(fs.existsSync(after.dir)); assert.equal(events, e0 + 1);
});
test("40 caractères max + caractères de contrôle remplacés", async () => {
  const v = await accounts.rename(pro.id, "x".repeat(60));
  assert.equal(v.label.length, 40);
  const v2 = await accounts.rename(pro.id, "A\nB\tC");
  assert.equal(v2.label, "A B C");
});
test("vide refusé", async () => { assert.ok(await rejects(accounts.rename(pro.id, "   "))); });
test("« Principal » refusé comme nom (toute casse)", async () => {
  assert.ok(await rejects(accounts.rename(pro.id, "principal"))); assert.ok(await rejects(accounts.rename(pro.id, "PRINCIPAL")));
});
test("compte Principal non renommable", async () => {
  const list = await accounts.list();
  const main = list.find((a) => a.principal && a.engine === "claude");
  assert.ok(await rejects(accounts.rename(main.id, "Autre")));
  assert.ok(await rejects(accounts.rename(list.find((a) => a.principal && a.engine === "codex").id, "Autre")));
});
test("doublon dans le même assistant refusé (insensible à la casse)", async () => {
  assert.ok(await rejects(accounts.rename(pro.id, "mon COMPTE")));
});
test("même nom dans un autre assistant autorisé", async () => {
  const v = await accounts.rename(cx.id, "Mon compte");
  assert.equal(v.label, "Mon compte");
});
test("changement de casse seule sur soi-même autorisé", async () => {
  const v = await accounts.rename(perso.id, "MON COMPTE");
  assert.equal(v.label, "MON COMPTE");
});
test("même nom exact = no-op sans erreur ni événement", async () => {
  const e0 = events; const v = await accounts.rename(perso.id, "MON COMPTE");
  assert.equal(v.label, "MON COMPTE"); assert.equal(events, e0);
});
test("compte inconnu refusé", async () => { assert.ok(await rejects(accounts.rename("claude-nope", "X"))); });
test("après renommage : resolve/get gardent l'id, add garde la règle", async () => {
  assert.ok(accounts.get(perso.id)); assert.equal(accounts.get(perso.id).label, "MON COMPTE");
  assert.ok(throws(() => accounts.add("claude", "mon compte")));
  const ok = accounts.add("claude", "Nouveau"); assert.equal(ok.label, "Nouveau");
});
test("autres comptes intacts dans accounts.json", async () => {
  const s = stored(); assert.equal(s.length, 4); assert.ok(s.find((a) => a.id === cx.id));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
