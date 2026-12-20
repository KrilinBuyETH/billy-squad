// Bibliothèque d'assets : à brancher une fois depuis main/ (canaux « assets:* » et « online:* »).
"use strict";
const path = require("path");
const library = require("./library");
const online = require("./online");
const { createConfig } = require("./config");

const toolsDir = path.join(__dirname, "outils");

function init({ ipcMain, dialog, shell, dataDir, getWin, folderOf }) {
  const config = createConfig(dataDir);
  const lib = library.init({ ipcMain, dialog, shell, getWin, loadConfig: config.load, saveConfig: config.save, inherited: config.inherited, folderOf });
  online.init({ ipcMain, assetsDir: lib.assetsDir, toolsDir, rescan: () => lib.rescan("bibliotheque") });
  lib.ensureAssets();
  return { assetsDir: lib.assetsDir, roots: lib.roots, toolsDir };
}

module.exports = { init };
