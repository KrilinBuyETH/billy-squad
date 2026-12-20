// Branchement de l'écran Skills (canaux « skills:* »). À appeler une fois depuis main/.
"use strict";
const skills = require("./index");

function init({ ipcMain, dataDir }) {
  for (const name of ["sources", "list", "download", "read", "approve", "active", "setActive", "addSource"]) {
    ipcMain.handle("skills:" + name, (_e, ...args) => skills[name](dataDir, ...args));
  }
}

module.exports = { init };
