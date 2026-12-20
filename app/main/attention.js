// Un agent attend-il VRAIMENT une action du joueur ? (autorisation, confiance, choix numéroté)
// Fonctions pures, sans Electron : testées par tests/check.mjs.

// Une question attend une réponse : on ne tape surtout pas Entrée.
// Seul le DERNIER curseur ❯/› de l'écran compte : plus haut, c'est l'ancien texte du joueur.
function hasDialog(screen) {
  const lines = String(screen || "").split("\n").filter((l) => l.trim());
  if (/enter (to )?(confirm|continue|select|submit)/i.test(lines.slice(-3).join("\n"))) return true;
  const cursor = lines.filter((l) => /^[\s│|]*[❯›]/.test(l)).pop() || "";
  return /[❯›]\s*\d+\.\s/.test(cursor);
}

// Suivi des attentes : une alerte par attente, jamais de répétition tant que la même question reste.
function createAttention() {
  const waiting = new Set();
  return {
    // -> "start" (nouvelle attente), "end" (levée) ou null (rien de nouveau)
    update(id, isWaiting) {
      if (isWaiting && !waiting.has(id)) { waiting.add(id); return "start"; }
      if (!isWaiting && waiting.delete(id)) return "end";
      return null;
    },
    forget: (id) => waiting.delete(id),
    isWaiting: (id) => waiting.has(id),
  };
}

module.exports = { hasDialog, createAttention };
