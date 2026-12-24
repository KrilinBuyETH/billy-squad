// Suivi des tâches entre agents : A envoie un message à B = B doit un rapport à A.
// Le rapport est rendu quand B envoie un message à A. Fonctions pures, sans Electron.
const key = (team, requester, worker) => [team, requester, worker].join("\u0001");

// Un message crée-t-il une tâche (un rapport attendu) ? Oui si le chef l'écrit, ou s'il commence par « Tâche ».
// Jamais s'il commence par FYI, Info ou Merci. Sans accents ni casse.
function wantsReport(text, fromChef) {
  const head = String(text || "").normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  if (/^(fyi|info|merci)(?![a-z])/.test(head)) return false;
  return !!fromChef || /^tache(?![a-z])/.test(head);
}

function createTasks({ quietMs = 90000, maxRefusals = 2 } = {}) {
  const pending = new Map(); // clé -> { team, requester, worker, since, reminded, refusals }

  return {
    // from envoie un message à to. -> "returned" (c'était la réponse attendue) ou "assigned" (nouvelle tâche)
    sent(team, from, to, now = Date.now(), create = true) {
      const back = key(team, to, from);
      if (pending.has(back)) { pending.delete(back); return "returned"; }
      if (!create) return "none";
      const k = key(team, from, to);
      if (!pending.has(k)) pending.set(k, { team, requester: from, worker: to, since: now, reminded: false, refusals: 0 });
      return "assigned";
    },
    owed: (team, worker) => [...pending.values()].filter((p) => p.team === team && p.worker === worker).map((p) => p.requester),
    // travail confié par requester et pas encore rendu
    given: (team, requester) => [...pending.values()].some((p) => p.team === team && p.requester === requester),
    givenTo: (team, requester) => [...pending.values()].filter((p) => p.team === team && p.requester === requester).map((p) => p.worker),
    // task_done de worker : { ok:true } ou { block:true, requesters } ; après maxRefusals refus on laisse passer (abandoned)
    gate(team, worker) {
      const mine = [...pending.values()].filter((p) => p.team === team && p.worker === worker);
      if (!mine.length) return { ok: true };
      if (mine.some((p) => p.refusals < maxRefusals)) {
        for (const p of mine) p.refusals++;
        return { block: true, requesters: mine.map((p) => p.requester) };
      }
      for (const p of mine) pending.delete(key(p.team, p.requester, p.worker));
      return { ok: true, abandoned: mine.map((p) => p.requester) };
    },
    // Rappels dus : tâche en attente depuis quietMs ET agent calme depuis quietMs. Une seule fois par tâche.
    due(now, quietFor) {
      const out = [];
      for (const p of pending.values()) {
        if (p.reminded || now - p.since < quietMs || quietFor(p.team, p.worker) < quietMs) continue;
        p.reminded = true;
        out.push({ team: p.team, worker: p.worker, requester: p.requester });
      }
      return out;
    },
    // un agent disparaît : ses tâches (données ou reçues) n'ont plus de sens
    forget(team, name) {
      for (const [k, p] of pending) if (p.team === team && (p.worker === name || p.requester === name)) pending.delete(k);
    },
    size: () => pending.size,
  };
}

module.exports = { createTasks, wantsReport };
