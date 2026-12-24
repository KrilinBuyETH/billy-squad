"use strict";
// Programme muet qui ignore la fin de l'entrée et la demande d'arrêt : il ne doit pas survivre.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tempDir } = require("./helpers");
const { createModelLists } = require("../main/model-lists");

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
async function until(check, ms) { for (const end = Date.now() + ms; Date.now() < end;) { if (check()) return true; await new Promise((r) => setTimeout(r, 30)); } return false; }

function setup(t, answer) {
  const dir = tempDir(t), pidFile = path.join(dir, "pid"), script = path.join(dir, "muet.js");
  fs.writeFileSync(script, `process.on("SIGTERM", () => {}); process.stdin.resume(); setInterval(() => {}, 1000);
    const kid = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    require("fs").writeFileSync(${JSON.stringify(pidFile)}, process.pid + " " + kid.pid);
    ${answer ? 'console.log(JSON.stringify({ type: "control_response", response: { response: { models: [{ value: "opus" }] } } }));' : ""}`);
  const account = { id: "c", engine: "claude", dir, connected: true };
  const lists = createModelLists({ dataDir: dir, accounts: { get: (id) => (id === "c" ? account : null), list: async () => [account] }, findEngine: () => ({ file: process.execPath, prefix: [script] }), baseEnv: () => process.env });
  const pids = () => { try { const p = fs.readFileSync(pidFile, "utf8").split(" ").map(Number); return p.length === 2 && p[1] ? p : null; } catch (e) { return null; } };
  t.after(() => { for (const p of pids() || []) { try { process.kill(p, "SIGKILL"); } catch (e) {} } });
  return { lists, pids };
}

test("fermeture de Billy : programme muet et son enfant fermés, plus aucune demande", async (t) => {
  const { lists, pids } = setup(t, false);
  const asked = lists.ensure("c");
  assert.ok(await until(pids, 5000));
  lists.stop();
  await asked;
  assert.ok(await until(() => !pids().some(alive), 2000));
  await lists.changed("c");
  assert.ok(!pids().some(alive));
});

test("réponse reçue mais programme encore là : fermé de force après le délai", async (t) => {
  const { lists, pids } = setup(t, true);
  await lists.ensure("c");
  assert.equal(lists.get("claude", "c").known, true);
  assert.ok(await until(pids, 2000));
  const all = pids();
  assert.ok(alive(all[0]));
  assert.ok(await until(() => !all.some(alive), 5000));
});
