"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const path = require("node:path");

const { REPOSITORY, updateMode, windowsPortable, newerVersion, createUpdater } = require("../main/updater.js");
const { build } = require("../package.json");
const { createSettings } = require("../main/settings.js");
const { tempDir } = require("./helpers");

function fixture({ mode = "auto", version = "1.1.0", decisions = [], fail = false, repository } = {}) {
  const calls = [];
  const states = [];
  const auto = new EventEmitter();
  auto.checkForUpdates = async () => {
    calls.push("check");
    assert.equal(auto.autoDownload, false);
    assert.equal(auto.autoInstallOnAppQuit, false);
    if (fail) throw new Error("offline");
    return { updateInfo: { version } };
  };
  auto.downloadUpdate = async () => {
    calls.push("download");
    auto.emit("download-progress", { percent: 42 });
    return ["fake.exe"];
  };
  auto.quitAndInstall = (...args) => calls.push(["install", ...args]);
  const updater = createUpdater({
    mode, currentVersion: "1.0.0", repo: repository,
    getAutoUpdater: () => { calls.push("auto"); return auto; },
    fetchLatest: async (url) => { calls.push(url); if (fail) throw new Error("offline"); return version; },
    ask: async (_message, _detail, action) => { calls.push(action); return decisions.shift() === true; },
    openExternal: async (url) => calls.push(url),
    notify: (state) => states.push(state),
  });
  return { updater, calls, states };
}

test("configuration de publication unique et dépôt public sans token", () => {
  assert.deepEqual(REPOSITORY, build.publish);
  assert.deepEqual(REPOSITORY, {
    provider: "github", owner: "KrilinBuyETH", repo: "billy-squad", private: false,
  });
});

test("modes par plateforme, type de distribution et développement", () => {
  assert.equal(updateMode({ isPackaged: false, platform: "win32", portable: false }), "disabled");
  assert.equal(updateMode({ isPackaged: true, platform: "win32", portable: false }), "auto");
  assert.equal(updateMode({ isPackaged: true, platform: "win32", portable: true }), "manual");
  assert.equal(updateMode({ isPackaged: true, platform: "darwin" }), "manual");
  assert.equal(updateMode({ isPackaged: true, platform: "linux" }), "disabled");
  const exePath = path.join("app", "Billy Squad.exe");
  assert.equal(windowsPortable({ exePath, exists: (file) => file === path.join("app", "Uninstall Billy Squad.exe") }), false);
  assert.equal(windowsPortable({ exePath, exists: () => false }), true);
  assert.equal(windowsPortable({ exePath, portableEnv: "portable", exists: () => true }), true);
});

test("comparaison des versions", () => {
  assert.equal(newerVersion("1.2.9", "v1.2.10"), true);
  assert.equal(newerVersion("1.2.9", "1.2.9"), false);
  assert.equal(newerVersion("1.2.9", "1.2.8"), false);
  assert.equal(newerVersion("1.2.9", "invalid"), false);
  assert.equal(newerVersion("1.2.9-beta.1", "1.2.9"), true);
  assert.equal(newerVersion("1.2.9", "1.2.9-beta.1"), false);
});

test("préférence de vérification au démarrage : oui par défaut, enregistrée", (t) => {
  const dir = tempDir(t), settings = createSettings(dir);
  assert.equal(settings.prefs().checkUpdatesOnStartup, true);
  settings.setPref("checkUpdatesOnStartup", false);
  assert.equal(createSettings(dir).prefs().checkUpdatesOnStartup, false);
  settings.setPref("checkUpdatesOnStartup", true);
  assert.equal(createSettings(dir).prefs().checkUpdatesOnStartup, true);
});

test("développement et dépôt placeholder : aucun accès réseau", async () => {
  for (const options of [{ mode: "disabled" }, { repository: { provider: "github", owner: "OWNER", repo: "REPO" } }]) {
    const { updater, calls } = fixture(options);
    assert.equal((await updater.check()).enabled, false);
    assert.deepEqual(calls, []);
  }
});

test("NSIS : version identique ou ancienne, aucun téléchargement", async () => {
  for (const version of ["1.0.0", "0.9.9"]) {
    const { updater, calls } = fixture({ version });
    assert.equal((await updater.check()).key, "updates.current");
    assert.deepEqual(calls, ["auto", "check"]);
  }
});

test("NSIS : refus de télécharger, aucune installation", async () => {
  const { updater, calls } = fixture({ decisions: [false] });
  assert.equal((await updater.check()).key, "updates.available");
  assert.deepEqual(calls, ["auto", "check", "updates.download"]);
});

test("NSIS : téléchargement accepté, progression, refus d'installation", async () => {
  const { updater, calls, states } = fixture({ decisions: [true, false] });
  const result = await updater.check();
  assert.equal(result.key, "updates.downloaded");
  assert.equal(result.busy, false);
  assert.ok(states.some((s) => s.progress === 42));
  assert.deepEqual(calls, ["auto", "check", "updates.download", "download", "updates.install"]);
});

test("NSIS : installation uniquement après le second clic", async () => {
  const { updater, calls } = fixture({ decisions: [true, true] });
  await updater.check();
  assert.deepEqual(calls, ["auto", "check", "updates.download", "download", "updates.install", ["install", false, true]]);
});

test("Mac et ZIP : Releases seulement après clic", async () => {
  for (const decision of [true, false]) {
    const { updater, calls } = fixture({ mode: "manual", version: "v1.2.0", decisions: [decision] });
    await updater.check();
    const repositoryPath = `${REPOSITORY.owner}/${REPOSITORY.repo}`;
    const expected = [`https://api.github.com/repos/${repositoryPath}/releases/latest`, "updates.openReleases"];
    if (decision) expected.push(`https://github.com/${repositoryPath}/releases`);
    assert.deepEqual(calls, expected);
  }
});

test("erreur réseau : statut discret, aucun dialogue ni installation", async () => {
  for (const mode of ["auto", "manual"]) {
    const { updater, calls } = fixture({ mode, fail: true });
    const result = await updater.check();
    assert.equal(result.key, "updates.error");
    assert.equal(result.busy, false);
    assert.ok(!calls.includes("updates.download") && !calls.includes("updates.openReleases"));
  }
});
