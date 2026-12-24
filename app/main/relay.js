// Relais de quota : quand un compte est presque vide, un agent peut continuer sur un autre compte, seulement si le joueur clique.
// « fresh » : l'agent écrit une passation, puis repart dans une conversation neuve. « full » : la conversation entière est copiée.
// Ce fichier décide ; agents.js (host) agit sur les fenêtres.
"use strict";
const { t } = require("./i18n");

const LOW = 10;                       // % restants : on propose
const RECENT = 15 * 60000;            // une offre naît seulement d'une mesure récente
const KNOWN = 24 * 3600000;           // au-delà, la mesure d'un autre compte ne dit plus rien
const WINDOWS = { primary: 5 * 3600000, secondary: 7 * 86400000 };
const POLL = 60000;
const WRITE_LIMIT = 5 * 60000;        // temps laissé pour écrire la passation
const START_LIMIT = 90000;            // temps laissé au nouveau compte pour démarrer
const DONE_SHOWN = 20000;

const engaged = (r) => !!r && ["waiting", "writing", "switching"].includes(r.state);

// La mesure décrit-elle encore la fenêtre en cours ?
const current = (m, key, now) => !!m && Number.isFinite(m.percent) && (m.resetsAt ? m.resetsAt > now : !!m.measuredAt && now - m.measuredAt < WINDOWS[key]);
const leftOf = (m) => Math.max(0, 100 - m.percent);

// Fenêtre la plus vide d'un compte, à LOW % ou moins, ou null. held : offre déjà faite, gardée jusqu'à la remise à zéro
// (un agent arrêté faute de quota ne produit plus de mesure).
function lowQuota(limits, now, held = null) {
  let low = null;
  for (const key of Object.keys(WINDOWS)) {
    const m = limits && limits[key];
    if (!current(m, key, now) || leftOf(m) > LOW) continue;
    const recent = !!m.measuredAt && now - m.measuredAt < RECENT;
    if (!recent && !(held && held.window === key)) continue;
    if (!low || leftOf(m) < low.left) low = { left: leftOf(m), window: key, resetsAt: m.resetsAt || null, measuredAt: m.measuredAt || null, empty: leftOf(m) <= 0 };
  }
  return low;
}

// Ce qu'on sait du quota restant d'un compte : sa fenêtre la plus vide et l'heure où elle se remplit. Inconnu = null, jamais deviné.
function knownLeft(limits, now) {
  let found = { left: null, measuredAt: null, resetsAt: null };
  for (const key of Object.keys(WINDOWS)) {
    const m = limits && limits[key];
    if (!current(m, key, now) || !m.measuredAt || now - m.measuredAt > KNOWN) continue;
    if (found.left === null || leftOf(m) < found.left) found = { left: leftOf(m), measuredAt: m.measuredAt, resetsAt: m.resetsAt || null };
  }
  return found;
}

// Autres comptes du même assistant, du plus libre au moins libre ; inconnus puis déconnectés à la fin.
function rank(accounts, quotas, engine, from, now) {
  const candidates = accounts.filter((a) => a.engine === engine && a.id !== from)
    .map((a) => ({ id: a.id, label: a.label, connected: !!a.connected, ...knownLeft(quotas.get(a.id), now) }))
    .sort((a, b) => b.connected - a.connected || (b.left === null ? -1 : b.left) - (a.left === null ? -1 : a.left));
  const usable = candidates.filter((c) => c.connected && c.left !== 0);
  const best = usable.find((c) => c.left > LOW);
  return { candidates, best: best ? best.id : null, reason: best ? null : usable.some((c) => c.left === null) ? "unknown" : "noOther" };
}

function createRelay({ host, accounts, emit = () => {}, clock = Date.now }) {
  const offers = new Map();    // compte presque vide -> { left, window, …, candidates, best, reason }
  const records = new Map();   // agent -> relais demandé par le joueur
  const dismissed = new Set(); // offres refusées
  let quotas = new Map(), polledAt = -Infinity, polling = null, last = "[]";

  // les heures de remise à zéro bougent de quelques secondes d'une mesure à l'autre
  const offerKey = (id, from, o) => [id, from, o.window, Math.round((o.resetsAt || 0) / 600000), o.empty].join("|");
  const available = (a) => a.status === "ready" || a.status === "starting";

  function entry(a, r, o) {
    const from = r ? r.from : { id: a.account.id, label: a.account.label };
    const base = { agentId: a.id, name: a.name, title: a.title, engine: a.engine, from, ...o };
    return r ? { ...base, state: r.state, to: r.to, why: r.why || null, deadline: r.deadline || null, error: r.error || null }
      : { ...base, state: "offer", to: null, why: null, deadline: null, error: null };
  }
  function list() {
    const out = [];
    for (const a of host.agents()) {
      const r = records.get(a.id);
      if (r) { out.push(entry(a, r, r.offer)); continue; }
      const o = available(a) && offers.get(a.account.id);
      if (o && !dismissed.has(offerKey(a.id, a.account.id, o))) out.push(entry(a, null, o));
    }
    return out;
  }
  function publish() {
    const now = list(), text = JSON.stringify(now);
    if (text === last) return;
    last = text;
    emit("relay:changed", now);
  }

  async function poll() {
    const now = clock();
    const measured = [...await accounts.codexQuotas(), ...await accounts.claudeQuotas()];
    quotas = new Map(measured.map((q) => [q.id, q]));
    const low = new Map();
    for (const a of host.agents()) {
      if (!available(a) || low.has(a.account.id)) continue;
      const found = lowQuota(quotas.get(a.account.id), now, offers.get(a.account.id));
      if (found) low.set(a.account.id, { engine: a.engine, ...found });
    }
    // l'état de connexion lance l'assistant : demandé seulement s'il y a une offre à montrer
    const all = low.size ? await accounts.list() : [];
    offers.clear();
    for (const [id, { engine, ...o }] of low) offers.set(id, { ...o, ...rank(all, quotas, engine, id, now) });
    for (const r of records.values()) { const o = offers.get(r.from.id); if (o) r.offer = o; }
    publish();
  }

  function begin(a) {
    const r = records.get(a.id);
    if (engaged(r)) throw new Error(t("errors.relay.active", { name: a.name }));
    const offer = r ? r.offer : offers.get(a.account.id);
    if (!offer) throw new Error(t("errors.relay.gone"));
    return { r, offer };
  }
  async function request(agentId, accountId, mode) {
    const find = () => { const a = host.agents().find((x) => x.id === agentId); if (!a || a.status !== "ready") throw new Error(t("errors.relay.notReady")); return a; };
    let a = find();
    begin(a);
    const target = accounts.valid(a.engine, accountId);
    if (target.id === a.account.id) throw new Error(t("errors.relay.same"));
    const seen = (await accounts.list()).find((x) => x.id === target.id);
    if (!seen || !seen.connected) throw new Error(t("errors.relay.disconnected", { account: target.label }));
    if (knownLeft(quotas.get(target.id), clock()).left === 0) throw new Error(t("errors.relay.targetEmpty", { account: target.label }));
    // la vérification a pris du temps : tout est relu
    a = find();
    const { offer } = begin(a);
    if (mode === "fresh" && offer.empty) throw new Error(t("errors.relay.empty"));
    records.set(a.id, { mode, state: "waiting", why: null, from: { id: a.account.id, label: a.account.label }, to: { id: target.id, label: target.label }, offer });
    advance(a, records.get(a.id));
    publish();
  }

  const fail = (r, error) => Object.assign(r, { state: "failed", error, deadline: null, why: null });
  function move(a, r) {
    try {
      host.move(a, r.to.id, r.mode);
      Object.assign(r, { state: "switching", why: null, deadline: clock() + START_LIMIT });
    } catch (e) { fail(r, e.message); }
  }
  // ancien compte remis ; s'il ne repart pas, l'agent est arrêté et le joueur doit le savoir
  const goBack = (a, r, error) => { const ok = host.back(a); fail(r, ok ? error : t("errors.relay.stopped")); return ok; };
  function advance(a, r) {
    const now = clock();
    if (r.state === "waiting") {
      // compte vide : l'assistant affiche souvent une question sur la limite, elle ne bloque pas la reprise complète
      const why = host.busy(a);
      r.why = why === "dialog" && r.mode === "full" && r.offer.empty ? null : why;
      if (r.why) return;
      if (r.mode === "full") return move(a, r);
      Object.assign(r, { state: "writing", askedAt: now, deadline: now + WRITE_LIMIT });
      host.ask(a);
    } else if (r.state === "writing") {
      if (host.noteReady(a, r.askedAt) && !host.busy(a)) return move(a, r);
      if (now >= r.deadline) { host.unask(a); Object.assign(r, { state: "late", deadline: null }); }
    } else if (r.state === "switching") {
      if (a.status === "ready") { host.settled(a); Object.assign(r, { state: "done", deadline: null, until: now + DONE_SHOWN }); }
      else if (now >= r.deadline) goBack(a, r, t("errors.relay.slow", { account: r.to.label }));
    }
  }

  function tick() {
    const now = clock();
    for (const [id, r] of records) {
      const a = host.agents().find((x) => x.id === id);
      // fermé ou en pause : plus rien à relayer
      if (a && a.status === "exited" && r.state === "failed") continue; // le message reste lisible
      if (!a || !available(a) || (r.state === "done" && now >= r.until)) {
        if (a) host.unask(a);
        records.delete(id);
        continue;
      }
      advance(a, r);
    }
    if (!polling && now - polledAt >= POLL && host.agents().some(available)) {
      polledAt = now;
      polling = poll().catch((e) => console.error("quotas :", e.message)).finally(() => { polling = null; });
    }
    publish();
  }

  function cancel(agentId) {
    const r = records.get(agentId), a = host.agents().find((x) => x.id === agentId);
    if (!r || !a) return;
    if (r.state === "switching") {
      if (a.status === "ready") throw new Error(t("errors.relay.tooLate"));
      if (!goBack(a, r, null)) return publish();
    } else if (!["waiting", "writing", "late"].includes(r.state)) return;
    host.unask(a);
    records.delete(agentId);
    publish();
  }
  function dismiss(agentId) {
    const r = records.get(agentId), a = host.agents().find((x) => x.id === agentId);
    if (engaged(r)) throw new Error(t("errors.relay.active", { name: a ? a.name : agentId }));
    if (r) records.delete(agentId);
    const o = a && offers.get(a.account.id);
    if (o) dismissed.add(offerKey(a.id, a.account.id, o));
    publish();
  }

  return {
    list, tick, poll, cancel, dismiss,
    start: (agentId, accountId) => request(agentId, accountId, "fresh"),
    full: (agentId, accountId) => request(agentId, accountId, "full"),
    // agents.js : relais en cours (rien d'autre ne touche à la fenêtre), messages des coéquipiers retenus, retour forcé
    active: (id) => engaged(records.get(id)),
    holding: (id) => ["waiting", "writing"].includes((records.get(id) || {}).state),
    reverted: (id, ok) => { const r = records.get(id); if (r) { fail(r, ok ? t("errors.relay.crashed", { account: r.to.label }) : t("errors.relay.stopped")); publish(); } },
  };
}

module.exports = { createRelay, lowQuota, knownLeft, rank };
