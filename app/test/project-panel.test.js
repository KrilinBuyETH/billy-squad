"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Exécute les vrais panneaux avec un DOM minimal, sans Electron ni comptes.
function setup(name) {
  function el(tag, cls, text = "") {
    return {
      tag, value: "", hidden: true, options: [], children: [],
      set textContent(v) { text = v; this.children = []; },
      get textContent() { return text; },
      append(...nodes) { this.children.push(...nodes); },
      add(o) { this.options.push(o); },
      reset() {}, focus() {}, addEventListener() {},
      dataset: {}, attributes: {},
      setAttribute(k, v) { this.attributes[k] = v; },
      removeAttribute(k) { delete this.attributes[k]; },
      showModal() { this.open = true; }, close() { this.open = false; },
    };
  }
  const nodes = {}, listeners = {}, calls = [], requests = [], errors = [];
  const $ = id => nodes[id] ??= el(id);
  const api = {
    list(dir, role) {
      return new Promise((resolve, reject) => requests.push({ dir, role, resolve, reject }));
    },
    async toggle(...args) { calls.push(args); },
    async removed() { return []; }
  };
  const ctx = vm.createContext({
    window: { squad: { [name]: api } }, $, el, Option: function () {},
    document: { addEventListener(type, cb) { (listeners[type] ??= []).push(cb); } },
    roles: [], t: key => key, shown: dir => dir, projectDir: "A", showError: e => errors.push(e)
  });
  $("role").value = "dev";
  for (const file of ["project-panel", name]) {
    const src = fs.readFileSync(path.join(__dirname, "../renderer", file + ".js"), "utf8");
    vm.runInContext(src, ctx, { filename: file });
  }
  function change(dir) {
    ctx.projectDir = dir;
    for (const cb of listeners["squad:view"]) cb();
  }
  const list = $(name + "-list"), title = $(name + "-project");
  const check = () => list.children[0].children[0];
  return { $, ctx, api, requests, calls, errors, change, list, title, check, open: $(name + "-btn").onclick };
}

const item = on => [{ id: "x", name: "X", label: "X", kind: "skill", on, state: on ? "on" : "off" }];
const tick = () => new Promise(resolve => setImmediate(resolve));

for (const name of ["catalog", "services", "connectors"]) {
  test(name + " – changement rapide A → B → C, réponses inversées et erreur tardive", async () => {
    const p = setup(name);
    const opening = p.open();
    p.change("B");
    p.change("C");
    p.change("C");
    assert.deepEqual(p.requests.map(r => r.dir), ["A", "B", "C"]);
    p.requests[2].resolve(item(true));
    await tick();
    p.requests[1].resolve(item(false));
    p.requests[0].reject(new Error("ancienne liste"));
    await opening;
    await tick();
    assert.equal(p.title.textContent, "C");
    assert.equal(p.check().checked, true);
    assert.deepEqual(p.errors, []);
  });

  test(name + " – cible liée à la ligne, anciennes cases retirées pendant le chargement", async () => {
    const p = setup(name);
    const opening = p.open();
    p.requests[0].resolve(item(false));
    await opening;
    const input = p.check();
    input.checked = true;
    p.ctx.projectDir = "B"; // changement juste avant la notification de vue
    p.$("catalog-role").value = "chef";
    const pending = input.onchange();
    assert.deepEqual(p.calls, [name === "catalog" ? ["A", "dev", "skill", "x", true] : ["A", "x", true]]);
    p.change("B");
    assert.equal(p.list.children.length, 0);
    assert.notEqual(p.title.textContent, "A");
    p.requests[1].resolve(item(false));
    await pending;
    await tick();
    assert.equal(p.requests.length, 2);
    assert.equal(p.title.textContent, "B");
    assert.equal(p.check().checked, false);
  });
}


test("Catalogue – les choix restent dans le dialogue et sont réinitialisés après Passer", async () => {
  const p = setup("catalog");
  p.ctx.roles.push({ id: "dev" });
  p.ctx.roleLabel = r => r.id;
  p.api.presets = async () => ({ dev: { skills: ["x"] } });
  p.api.list = async () => item(false);
  const roles = p.$("picker-roles");
  roles.querySelectorAll = () => [roles.children[0].children[0]];
  const choice = () => p.$("picker-items").children[0].children[0];
  await p.ctx.window.openCatalogPicker("A");
  choice().checked = false;
  choice().onchange();
  await roles.children[0].children[0].onchange();
  assert.equal(choice().checked, false);
  p.$("picker-skip").onclick();
  p.change("B");
  await p.ctx.window.openCatalogPicker("B");
  assert.equal(choice().checked, true);
});

test("Services – annonce du test, erreur reliée au champ, puis sauvegarde", async () => {
  const p = setup("services");
  p.api.list = async () => item(false);
  await p.open();
  const [, text, actions] = p.list.children[0].children;
  const result = text.children.at(-1);
  assert.equal(result.attributes.role, "status");
  for (const ok of [false, true]) {
    p.api.test = async () => ({ ok, message: "résultat" });
    await actions.children[0].onclick();
    assert.equal(result.textContent, (ok ? "✓ " : "⚠ ") + "résultat");
  }
  const form = p.$("service-form"), field = p.$("service-url"), note = p.$("services-note");
  p.api.save = async () => { throw new Error("errors.services.httpsRequired"); };
  await form.onsubmit();
  assert.equal(field.attributes["aria-describedby"], "services-note");
  assert.equal(field.attributes["aria-invalid"], "true");
  assert.equal(note.textContent, "errors.services.httpsRequired");
  p.api.save = async () => {};
  await form.onsubmit();
  assert.equal(field.attributes["aria-invalid"], undefined);
  assert.equal(field.attributes["aria-describedby"], undefined);
  assert.equal(note.textContent, "services.added");
  const html = fs.readFileSync(path.join(__dirname, "../renderer/index.html"), "utf8");
  assert.match(html, /id="services-note"[^>]*role="status"/);
  assert.ok(html.indexOf('src="project-panel.js"') < html.indexOf('src="catalog.js"'));
});

test("Catalogue – un ancien budget ne rétablit pas le rôle précédent", async () => {
  const p = setup("catalog");
  let finish;
  p.api.budget = (_, role) => role === "dev" ? new Promise(resolve => { finish = resolve; }) : null;
  const opening = p.open();
  p.requests[0].resolve(item(true));
  await tick();
  p.$("catalog-role").value = "chef";
  const updated = p.$("catalog-role").onchange();
  p.requests[1].resolve(item(false));
  await updated;
  finish({ unlisted: 3 });
  await opening;
  assert.equal(p.list.children.length, 1);
  assert.equal(p.check().checked, false);
});
