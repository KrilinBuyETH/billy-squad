// Le dépôt est défini dans main/repo.js (pas dans package.json : la clé build n'existe pas dans l'application installée).
const semver = require("semver");
const path = require("path");
const { NAME } = require("./brand");
const { REPOSITORY } = require("./repo");

function updateMode({ isPackaged, platform, portable }) {
  if (!isPackaged) return "disabled";
  if (platform === "win32" && !portable) return "auto";
  if (platform === "darwin" || platform === "win32") return "manual";
  return "disabled";
}

// Le ZIP n'inclut pas le désinstalleur créé lors de l'installation NSIS.
function windowsPortable({ exePath, portableEnv, exists }) {
  return !!portableEnv || !exists(path.join(path.dirname(exePath), `Uninstall ${NAME}.exe`));
}

function validRepository(repo) {
  return repo?.provider === "github" && typeof repo.owner === "string" && typeof repo.repo === "string"
    && /^[a-z0-9][a-z0-9-]*$/i.test(repo.owner) && /^[a-z0-9_][a-z0-9_.-]*$/i.test(repo.repo)
    && repo.owner !== "OWNER" && repo.repo !== "REPO";
}

function newerVersion(current, candidate) {
  const version = semver.valid(candidate);
  return !!version && !!semver.valid(current) && semver.gt(version, current);
}

function createUpdater({ mode, currentVersion, repo = REPOSITORY, getAutoUpdater, fetchLatest, ask, openExternal, notify = () => {} }) {
  const enabled = mode !== "disabled" && validRepository(repo);
  let state = { key: mode === "disabled" ? "updates.disabled" : enabled ? "updates.idle" : "updates.unconfigured", params: {}, busy: false, enabled };
  let busy = false;
  let autoUpdater;
  let downloadedVersion;

  function status(key, params = {}, progress) {
    state = { key, params, progress, busy, enabled };
    notify(state);
    return state;
  }

  function automatic() {
    if (autoUpdater) return autoUpdater;
    autoUpdater = getAutoUpdater();
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    // Les promesses de vérification/téléchargement signalent aussi les erreurs.
    autoUpdater.on("error", () => { if (!busy) status("updates.error"); });
    autoUpdater.on("download-progress", ({ percent }) => {
      if (busy && state.key === "updates.downloading" && Number.isFinite(percent)) {
        const progress = Math.round(Math.max(0, Math.min(100, percent)));
        status("updates.downloading", { percent: progress }, progress);
      }
    });
    return autoUpdater;
  }

  async function runCheck() {
    status("updates.checking");
    const owner = encodeURIComponent(repo.owner);
    const name = encodeURIComponent(repo.repo);
    let candidate;
    if (mode === "auto") {
      const result = await automatic().checkForUpdates();
      if (!result || result.isUpdateAvailable === false) return status("updates.current");
      candidate = result.updateInfo?.version;
    } else {
      candidate = await fetchLatest(`https://api.github.com/repos/${owner}/${name}/releases/latest`);
    }
    if (!semver.valid(candidate)) throw new Error("Invalid release version");
    if (!newerVersion(currentVersion, candidate)) return status("updates.current");
    const version = semver.valid(candidate);
    status("updates.available", { version });
    if (mode === "manual") {
      if (await ask("updates.available", "updates.manualDetail", "updates.openReleases", { version })) {
        await openExternal(`https://github.com/${owner}/${name}/releases`);
      }
      return;
    }
    if (downloadedVersion !== version) {
      if (!(await ask("updates.available", "updates.downloadDetail", "updates.download", { version }))) return;
      status("updates.downloading", { percent: 0 }, 0);
      await autoUpdater.downloadUpdate();
      downloadedVersion = version;
    }
    status("updates.downloaded", { version });
    if (await ask("updates.downloaded", "updates.installDetail", "updates.install", { version })) {
      autoUpdater.quitAndInstall(false, true);
    }
  }

  async function check() {
    if (busy) return state;
    if (mode === "disabled") return status("updates.disabled");
    if (!validRepository(repo)) return status("updates.unconfigured");
    busy = true;
    try {
      await runCheck();
    } catch (e) {
      status("updates.error");
    } finally {
      busy = false;
      status(state.key, state.params);
    }
    return state;
  }
  return { check, getStatus: () => state };
}

module.exports = { REPOSITORY, updateMode, windowsPortable, newerVersion, createUpdater };
