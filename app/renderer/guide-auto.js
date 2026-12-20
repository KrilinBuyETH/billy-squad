// Calcul pur : le guide doit-il s'afficher tout seul au démarrage ?
// seen = le guide a déjà été montré automatiquement une fois (ou fermé) : on ne le remontre plus seul.
// L'état sauvé avant l'ajout de « seen » est reconnu : étape > 1 ou done = déjà vu.
"use strict";

(() => {
  function normalize(saved) {
    const s = { step: 1, done: false, ...(saved || {}) };
    if (typeof s.seen !== "boolean") s.seen = s.done === true || s.step > 1;
    return s;
  }
  // -> "dialog" (ouvrir le guide), "banner" (bandeau étape 3) ou "none"
  function autoAction(state, { hasTiles, hasChief }) {
    if (state.seen || state.done) return "none";
    if (!hasTiles && state.step < 3) return "dialog";
    if (state.step === 3 && hasChief) return "banner";
    return "none";
  }
  const api = { normalize, autoAction };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.guideAuto = api;
})();
