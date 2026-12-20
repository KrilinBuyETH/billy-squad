// Vidage de contexte et passation : fonctions pures, sans Electron (testées par tests/check.mjs).
// Règle : seulement quand le contexte dépasse le seuil (ou le cache est perdu) il y aura un /clear.
// Alors, et seulement alors, l'agent doit écrire sa passation avant task_done.
const CACHE_TTL = 60 * 60000; // au-delà, le cache est perdu : vider ne coûte rien de plus

// u = { context, lastCall } (usageOf) ; limit = seuil en jetons (settings.limit)
function clearDue(u, now, limit) {
  return (u.context || 0) >= limit || (u.lastCall > 0 && now - u.lastCall >= CACHE_TTL);
}

// Demander la passation : seuil atteint, agent au repos, rien en cours, une seule fois par conversation.
// s = { isChef, due, status, sending, quietFor, quietNeeded, draft, dialog, busy, lock, asked, clearAsked }
function nudgeDue(s) {
  return !s.isChef && s.due && s.status === "ready" && !s.sending && s.quietFor >= s.quietNeeded
    && !s.draft && !s.dialog && !s.busy && !s.lock && !s.asked && !s.clearAsked;
}

// task_done : une passation fraîche n'est exigée que si un /clear va suivre.
function taskDoneOk({ due, noted }) {
  return !due || !!noted;
}

module.exports = { CACHE_TTL, clearDue, nudgeDue, taskDoneOk };
