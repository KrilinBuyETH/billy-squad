// Alerte « a fini » : une par demande du joueur, quand l'agent est vraiment au repos après un vrai travail.
"use strict";
const WORK = 20000; // plus court : le joueur est sûrement encore devant
const CALM = 8000;  // repos stable

function createFinished() {
  const jobs = new Map(); // agent -> heure de la demande
  return {
    asked: (id, now) => jobs.set(id, now),
    forget: (id) => jobs.delete(id),
    // s = { idle, outputAt, waitingFor } ; waitingFor : messages à lire ou travail confié à un coéquipier
    update(id, s, now) {
      const since = jobs.get(id);
      if (since === undefined || !s.idle || s.waitingFor || now - Math.max(s.outputAt, since) < CALM) return false;
      jobs.delete(id);
      return s.outputAt - since >= WORK;
    },
  };
}

module.exports = { createFinished, WORK, CALM };
