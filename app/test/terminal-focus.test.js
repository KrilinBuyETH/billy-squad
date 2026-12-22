"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "../renderer", file), "utf8");
const app = read("app.js");

// Exécute les gestionnaires du renderer sans Electron, compte, ni processus terminal.
async function fixture(viewMode, projectDir = '') {
  const handlers = {}, frames = [], tiles = new Map();
  const document = {
    activeElement: null,
    addEventListener(type, handler) { handlers[type] = handler; },
    dispatchEvent(e) { handlers[e.type](e); },
  };
  function el(tag, className, text) {
    const classes = new Set();
    return {
      dataset: {}, hidden: false, children: [], style: { setProperty() {} },
      classList: {
        toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
        add: name => classes.add(name), contains: name => classes.has(name), remove: name => classes.delete(name),
      },
      set textContent(value) { this.text = value; this.children = []; },
      get textContent() { return this.text ?? text; },
      append(...nodes) { this.children.push(...nodes); },
      contains(node) { return this.children.includes(node); },
      removeAttribute(key) { delete this[key]; },
      setAttribute(key, value) { this[key] = value; },
      querySelector(selector) {
        if (selector === ".tile-name" || selector === ".badge") return this;
        return this.children.find(b => b["aria-selected"] === "true");
      },
      focus() { document.activeElement = this; },
    };
  }
  const nodes = {}, $ = id => nodes[id] ??= el();
  function ensureTile({ id }) {
    if (!tiles.has(id)) tiles.set(id, { name: id, el: el("section", "", id), term: el(), relabel() {} });
  }
  const context = vm.createContext({
    document, $, el, tiles, ensureTile, grid: $("grid"), zoom: $("zoom"),
    projectDir, localStorage: { getItem() { return this.value; }, setItem(k, v) { this.value = v; } }, closed: new Set(), navigator: { platform: "MacIntel" },
    window: {
      addEventListener(type, cb) { handlers[type] = cb; }, removeEventListener() {},
      squad: {
      settings: { get: async () => ({ viewMode }), onChange() {} },
      agents: { open: async ({ role }) => ({ id: role }) },
    } },
    term: { attachCustomKeyEventHandler(handler) { handlers.key = handler; } },
    layout: () => handlers["squad:view"]({}), Event, CustomEvent,
    ResizeObserver: class { observe() {} }, getComputedStyle: () => ({ getPropertyValue() {} }),
    requestAnimationFrame: f => frames.push(f), sendSize() {}, iconLabel() {}, statusText() {},
    t: (key, vars) => vars?.names ?? key, showError(e) { throw e; },
  });
  vm.runInContext(read("tab-order.js"), context);
  vm.runInContext(read("tabs.js"), context);
  vm.runInContext(app.slice(app.indexOf("  term.attachCustomKeyEventHandler"), app.indexOf("  let frame = 0;")), context);
  vm.runInContext(app.slice(app.indexOf("async function openAgent("), app.indexOf("async function guarded(")), context);
  await new Promise(resolve => setImmediate(resolve));
  return { ...context, handlers, frames };
}

for (const mode of ["tabs", "grid"]) {
  test(mode + " — arrivée automatique, ouverture explicite et sortie F6", async () => {
    const f = await fixture(mode);
    const { document, $, tiles, handlers } = f;
    $("header").focus();
    f.ensureTile({ id: "chef" });
    f.layout();
    assert.equal(document.activeElement, $("header"));
    await f.openAgent("chef", "fake");
    const chef = tiles.get("chef");
    assert.equal(document.activeElement, chef.term);
    f.ensureTile({ id: "dev" });
    f.layout();
    assert.equal(document.activeElement, chef.term);
    assert.equal($("tabs-status").textContent, "dev");
    if (mode === "tabs") assert.equal(chef.el.classList.contains("tab-on"), true);
    await f.openAgent("dev", "fake");
    assert.equal(document.activeElement, tiles.get("dev").term);
    for (const type of ["keydown", "keyup"]) {
      const e = { type, key: "F6", preventDefault() { this.prevented = true; }, stopPropagation() {} };
      assert.equal(handlers.key(e), false);
      assert.equal(e.prevented, true);
    }
    while (f.frames.length) f.frames.shift()();
    if (mode === "tabs") {
      assert.equal(document.activeElement.dataset.id, "dev");
      assert.equal(document.activeElement["aria-selected"], "true");
    } else assert.equal(document.activeElement, $("zoom"));
    assert.equal(handlers.key({ type: "keydown", key: "F5" }), true);
  });
}

test("F6 dans les deux langues et contraste des badges en clair et sombre", () => {
  for (const lang of ["fr", "en"]) {
    const labels = JSON.parse(read("i18n/" + lang + ".json"));
    for (const key of ["tile.focusTab", "tile.focusControls"]) assert.match(labels[key], /F6/);
  }
  function luminance(hex) {
    const rgb = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
    return rgb.match(/../g).reduce((sum, pair, i) => {
      const c = parseInt(pair, 16) / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    }, 0);
  }
  const css = read("mac.css");
  assert.match(css, /:is\(\.tab-wait, \.wait-badge\).*var\(--wait-ink\)/);
  const values = name => [...css.matchAll(new RegExp("--" + name + ": #([a-f0-9]+);", "gi"))].map(m => luminance(m[1]));
  for (const i of [0, 1]) {
    const a = values("accent2")[i], b = values("wait-ink")[i];
    assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5);
  }
});

test("dépôt à 40 px accepté, hors marge annulé même sans dernier pointermove", async () => {
  const f = await fixture("tabs", "fictif");
  for (const id of ["chef", "dev"]) f.ensureTile({ id });
  f.layout();
  const bar = f.$("tabbar");
  bar.getBoundingClientRect = () => ({ top: 0, bottom: 38, left: 0, right: 200 });
  bar.querySelectorAll = () => bar.children.slice(0, 2);
  const event = y => ({ pointerId: 1, button: 0, clientX: 180, clientY: y });
  for (const y of [338, 79, 78]) {
    const [first, second] = bar.children;
    first.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 33 });
    second.getBoundingClientRect = () => ({ left: 100, right: 200, top: 0, bottom: 33 });
    first.setPointerCapture = () => {};
    first.onpointerdown({ ...event(10), clientX: 10 });
    f.handlers.pointermove(event(338));
    const marker = bar.children[2];
    marker.remove = () => bar.children.pop();
    assert.equal(marker.hidden, true);
    f.handlers.pointermove(event(20));
    assert.equal(marker.hidden, false);
    f.handlers.pointerup(event(y));
    assert.equal(bar.children[0].dataset.id, y === 78 ? "dev" : "chef");
  }
});

test("onglets liés, flèches cycliques et Alt+flèche sans perte du focus", async () => {
  const f = await fixture("tabs", "fictif");
  for (const id of ["chef", "dev", "web"]) f.ensureTile({ id });
  f.layout();
  const bar = f.$("tabbar");
  const current = () => bar.children.find(b => b.tabIndex === 0);
  const press = (key, altKey = false) => current().onkeydown({ key, altKey, preventDefault() {} });
  current().focus();
  for (const [key, id] of [["ArrowLeft", "web"], ["Home", "chef"], ["End", "web"], ["ArrowRight", "chef"]]) {
    press(key);
    const panel = f.tiles.get(id).el;
    assert.equal(bar.children.filter(b => b.tabIndex === 0).length, 1);
    assert.equal(f.document.activeElement, current());
    assert.equal(current()["aria-controls"], panel.id);
    assert.equal(panel.role, "tabpanel");
    assert.equal(panel["aria-labelledby"], current().id);
  }
  press("ArrowRight", true);
  assert.equal(bar.children[1].dataset.id, "chef");
  assert.equal(f.document.activeElement, current());
});

test("lecteur d’écran : détection tardive, réglage prioritaire, mise à jour des terminaux", async () => {
  let notify, resolve;
  const setting = {}, options = {};
  const accessibility = {
    get: () => new Promise(r => { resolve = r; }),
    onChange(cb) { notify = cb; },
  };
  const ctx = vm.createContext({
    $: () => setting, tiles: new Map([["dev", { term: { options } }]]),
    localStorage: { getItem() {}, setItem() {} }, window: { squad: { accessibility } },
    showError: assert.fail,
  });
  vm.runInContext(app.slice(app.indexOf("const readerSetting"), app.indexOf("const statusText")), ctx);
  notify(true);
  resolve(false);
  await new Promise(r => setImmediate(r));
  assert.equal(options.screenReaderMode, true);
  setting.value = "0";
  setting.onchange();
  notify(true);
  assert.equal(options.screenReaderMode, false);
  setting.value = "1";
  setting.onchange();
  notify(false);
  assert.equal(options.screenReaderMode, true);
  setting.value = "auto";
  setting.onchange();
  assert.equal(options.screenReaderMode, false);
});
