// Fenêtre d'essai cachée : ne prend ni l'écran, ni le clavier du joueur, ni une place dans le Dock.
// SHOW=1 l'affiche, pour regarder un essai à l'œil (exceptionnel).
"use strict";
const { app, BrowserWindow } = require("electron");
const visible = process.env.SHOW === "1";
if (!visible && app.dock) app.dock.hide();

async function testWindow({ webPreferences = {}, ...options }) {
  const win = new BrowserWindow({ ...options, show: visible, webPreferences: { backgroundThrottling: false, ...webPreferences, offscreen: !visible } });
  if (!visible) {
    // la page se croit au premier plan : focus, :focus-visible et événements clavier comme dans une vraie fenêtre
    await win.loadURL("about:blank"); // sans page chargée, la commande ne répond jamais
    win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  }
  return win;
}

module.exports = { testWindow };
