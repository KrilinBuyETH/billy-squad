// Thème des terminaux : sombre (celui donné au Terminal) ou clair, selon le thème choisi dans Paramètres.
// Le choix passe par nativeTheme (côté principal), qui pilote prefers-color-scheme.
"use strict";

const lightTerminalTheme = {
  background: "#ffffff", foreground: "#1d1d1f", cursor: "#005bb8", cursorAccent: "#ffffff",
  selectionBackground: "#c6e1ff", selectionForeground: "#1d1d1f",
  black: "#242426", red: "#8f222a", green: "#195630", yellow: "#704600",
  blue: "#004989", magenta: "#74336e", cyan: "#15555c", white: "#505056",
  brightBlack: "#626268", brightRed: "#b52e31", brightGreen: "#23713d", brightYellow: "#864600",
  brightBlue: "#005bb8", brightMagenta: "#984482", brightCyan: "#006d78", brightWhite: "#707076",
};

const terminalScheme = matchMedia("(prefers-color-scheme: dark)");

// À appeler après new Terminal. Renvoie la fonction à appeler avant dispose().
function bindTerminalTheme(term) {
  const darkTheme = { ...term.options.theme };
  const applyTheme = () => { term.options.theme = terminalScheme.matches ? darkTheme : lightTerminalTheme; };
  applyTheme();
  terminalScheme.addEventListener("change", applyTheme);
  return () => terminalScheme.removeEventListener("change", applyTheme);
}
