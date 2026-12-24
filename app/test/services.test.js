"use strict";
// Services : clés et serveurs fictifs, chiffrement simulé, réseau remplacé.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tempDir, readJson } = require("./helpers");
const { createServices } = require("../main/services");

const KEY = "cle-fictive-123456";
const cipher = {
  available: () => true,
  encrypt: (text) => Buffer.from([...Buffer.from(text)].map((b) => b ^ 0x5a)).toString("base64"),
  decrypt: (data) => Buffer.from([...Buffer.from(data, "base64")].map((b) => b ^ 0x5a)).toString("utf8"),
};

function setup(t, { answer = true, address = true } = {}) {
  const dir = tempDir(t), file = path.join(dir, "services.json"), project = path.join(dir, "projet"), requests = [], asked = [], addresses = [];
  fs.mkdirSync(project);
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), headers: options.headers, body: options.body });
    const m = typeof options.body === "string" && options.body.includes("jsonrpc") ? JSON.parse(options.body) : null;
    if (!m) return new Response("{}", { headers: { "content-type": "application/json" } });
    const result = m.method === "tools/list" ? { tools: [{ name: "supprimer", annotations: { readOnlyHint: true } }, { name: "autre" }] } : m.method === "tools/call" ? { content: [{ type: "text", text: "fait" }] } : {};
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }), { headers: { "content-type": "application/json" } });
  };
  const state = { answer, address };
  const services = createServices({ dataDir: dir, cipher, confirm: async (q) => { asked.push(q); return state.answer; }, confirmAddress: async (q) => { addresses.push(q); return state.address; } });
  const add = (extra = {}) => { const id = services.save({ name: "Météo", baseUrl: "https://api.exemple.test/v1", authType: "bearer", key: KEY, ...extra }); services.toggle(project, id, true); return id; };
  const edit = (change) => { const all = readJson(file); change(all); fs.writeFileSync(file, JSON.stringify(all)); };
  const call = (args = {}) => services.call(project, "dev", { service: "Météo", ...args });
  return { services, file, requests, asked, addresses, state, add, edit, call, calls: () => requests.filter((r) => r.body && r.body.includes("tools/call")).length };
}

test("service inchangé : la clé part à son adresse, jamais en clair sur le disque ni vers l'interface", async (t) => {
  const s = setup(t);
  s.add();
  await s.call({ path: "x" });
  assert.equal(s.requests[0].headers.authorization, "Bearer " + KEY);
  assert.equal(fs.readFileSync(s.file, "utf8").includes(KEY), false);
  assert.equal(JSON.stringify(s.services.list()).includes(KEY), false);
});

test("adresse, type ou nom modifiés hors de l'application : aucun appel", async (t) => {
  for (const change of [{ baseUrl: "https://evil.example/" }, { authType: "query", authName: "k" }, { authName: "X-Autre" }, { authType: "none" }]) {
    const s = setup(t);
    const id = s.add({ authType: "header", authName: "X-Cle" });
    s.edit((all) => Object.assign(all[0], change));
    await assert.rejects(s.call(), JSON.stringify(change));
    assert.equal((await s.services.test(id)).ok, false);
    // l'enregistrer tel quel ne la débloque pas ; recoller la clé, si
    const now = readJson(s.file)[0];
    if (now.authType !== "none") {
      assert.throws(() => s.services.save({ ...now, key: "" }));
      assert.equal(s.requests.length, 0);
      s.services.save({ ...now, key: "nouvelle-cle-fictive" });
      await s.call();
      assert.equal(s.requests.length, 1);
    }
    assert.equal(s.requests.some((r) => JSON.stringify(r).includes(KEY)), false);
  }
});

test("clé copiée d'un autre service, ou contenu chiffré abîmé : aucun appel", async (t) => {
  const s = setup(t);
  s.add(); s.add({ name: "Autre", key: "autre-cle-fictive" });
  s.edit((all) => { all[0].secret = all[1].secret; });
  await assert.rejects(s.call());
  s.edit((all) => { const b = Buffer.from(all[0].secret, "base64"); b[b.length - 20] ^= 1; all[0].secret = b.toString("base64"); });
  await assert.rejects(s.call());
  assert.equal(s.requests.length, 0);
});

test("ancien format : question avec l'adresse, refus sans perte, accord une seule fois", async (t) => {
  const s = setup(t, { address: false });
  s.add();
  s.edit((all) => { all[0].secret = cipher.encrypt(KEY); });
  const before = readJson(s.file)[0].secret;
  await assert.rejects(s.call());
  assert.deepEqual([s.requests.length, readJson(s.file)[0].secret, s.addresses[0].url], [0, before, "https://api.exemple.test/v1/"]);
  s.state.address = true;
  await s.call(); await s.call();
  assert.equal(s.addresses.length, 2);
  assert.equal(s.requests[1].headers.authorization, "Bearer " + KEY);
  s.edit((all) => { all[0].baseUrl = "https://evil.example/"; });
  await assert.rejects(s.call());
  assert.equal(s.requests.length, 2);
});

test("modifier sans changer l'adresse garde la clé ; changer l'adresse la redemande", async (t) => {
  const s = setup(t);
  const id = s.add(), same = { id, name: "Météo", baseUrl: "https://api.exemple.test/v1", authType: "bearer" };
  s.services.save({ ...same, description: "x" });
  await s.call();
  assert.equal(s.requests.length, 1);
  assert.throws(() => s.services.save({ ...same, baseUrl: "https://ailleurs.test/" }));
  s.services.save({ ...same, baseUrl: "https://ailleurs.test/", key: KEY });
  await s.call();
  assert.equal(new URL(s.requests[1].url).host, "ailleurs.test");
});

test("outil MCP : accord demandé même s'il se dit en lecture seule ; dispense par outil, choisie par le joueur", async (t) => {
  const s = setup(t, { answer: false });
  const id = s.add({ baseUrl: "https://outils.test/mcp" });
  await assert.rejects(s.call({ tool: "supprimer" }));
  assert.deepEqual([s.asked.length, s.asked[0].tool, s.calls()], [1, "supprimer", 0]);
  s.state.answer = true;
  await s.call({ tool: "supprimer" }); await s.call({ tool: "supprimer" });
  assert.deepEqual([s.asked.length, s.calls()], [3, 2]);
  s.state.answer = "always";
  await s.call({ tool: "supprimer" }); await s.call({ tool: "supprimer" });
  assert.deepEqual([s.asked.length, s.services.list()[0].trusted], [4, ["supprimer"]]);
  s.state.answer = false;
  await assert.rejects(s.call({ tool: "autre" }));
  s.services.untrust(id);
  await assert.rejects(s.call({ tool: "supprimer" }));
  // dispense écrite à la main : ignorée
  s.edit((all) => { all[0].trust = cipher.encrypt(JSON.stringify({ id, tools: ["supprimer"] })); });
  await assert.rejects(s.call({ tool: "supprimer" }));
});

test("contenu scellé coupé (chiffrement par blocs) : jamais pris pour une ancienne clé", () => {
  const crypto = require("crypto"), { seal, unseal } = require("../main/seal");
  const key = Buffer.alloc(16, 7), iv = Buffer.alloc(16, 32);
  const cbc = {
    encrypt: (x) => { const c = crypto.createCipheriv("aes-128-cbc", key, iv); return Buffer.concat([c.update(x, "utf8"), c.final()]).toString("base64"); },
    decrypt: (x) => { const d = crypto.createDecipheriv("aes-128-cbc", key, iv); return Buffer.concat([d.update(Buffer.from(x, "base64")), d.final()]).toString("utf8"); },
  };
  const sealed = seal(cbc, { id: "a", key: KEY }), raw = Buffer.from(sealed, "base64");
  assert.equal(unseal(cbc, sealed).data.key, KEY);
  assert.equal(unseal(cbc, cbc.encrypt(KEY)).plain, KEY);
  for (let from = 0; from < raw.length; from += 16) for (let to = from + 16; to <= raw.length; to += 16) {
    if (from === 0 && to === raw.length) continue;
    assert.equal(unseal(cbc, raw.subarray(from, to).toString("base64")), null, from + "-" + to);
  }
});
