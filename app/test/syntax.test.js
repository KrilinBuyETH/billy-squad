"use strict";
// node --check sur chaque fichier de l'app, plusieurs à la fois (fichier à part : tourne en même temps que les autres tests).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { promisify } = require("util");
const execFile = promisify(require("child_process").execFile);

const APP = path.join(__dirname, "..");
function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist"].includes(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (/\.(c|m)?js$/.test(ent.name)) out.push(full);
  }
  return out;
}

test("syntaxe de tous les fichiers .js et .mjs", async () => {
  const todo = walk(APP), failed = [];
  assert.ok(todo.length > 50);
  const worker = async () => {
    for (let f; (f = todo.pop()); ) await execFile(process.execPath, ["--check", f]).catch((e) => failed.push(path.relative(APP, f) + " : " + e.stderr));
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, os.availableParallelism() >> 1)) }, worker));
  assert.deepEqual(failed, []);
});
