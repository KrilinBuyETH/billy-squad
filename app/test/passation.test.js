"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CACHE_TTL, clearDue, nudgeDue, taskDoneOk } = require("../main/clear");
const { ROLES, instructions, reminder } = require("../main/roles");

const now = 1e12;

test("vidage : seulement au seuil ou quand le cache est perdu", () => {
  assert.equal(clearDue({ context: 149999, lastCall: now }, now, 150000), false);
  assert.equal(clearDue({ context: 150000, lastCall: now }, now, 150000), true);
  assert.equal(clearDue({ context: 10, lastCall: now - CACHE_TTL }, now, 150000), true);
  assert.equal(clearDue({}, now, 150000), false);
});

test("task_done : refusé si un vidage suit sans passation fraîche", () => {
  assert.equal(taskDoneOk({ due: true, noted: false }), false);
  assert.equal(taskDoneOk({ due: true, noted: true }), true);
  assert.equal(taskDoneOk({ due: false, noted: false }), true);
});

test("demande de passation : jamais au chef ni à un agent occupé", () => {
  const ok = { isChef: false, due: true, status: "ready", sending: false, quietFor: 10, quietNeeded: 10, draft: "", dialog: false, busy: false, lock: false, asked: false, clearAsked: 0 };
  assert.equal(nudgeDue(ok), true);
  for (const change of [{ isChef: true }, { due: false }, { status: "starting" }, { sending: true }, { quietFor: 9 }, { draft: "x" }, { dialog: true }, { busy: true }, { lock: true }, { asked: true }, { clearAsked: now }]) {
    assert.equal(nudgeDue({ ...ok, ...change }), false, JSON.stringify(change));
  }
});

test("consignes : chaque agent sait où est sa passation", () => {
  for (const role of ROLES.filter((r) => r.id !== "chef")) {
    const file = `vault/Journal/${role.id}.md`;
    assert.ok(instructions(role, role.id).includes(file), role.id);
    assert.ok(reminder(role).includes(file), role.id);
  }
  for (const role of ROLES) assert.ok(reminder(role).length <= 700, role.id);
});
