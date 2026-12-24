// Réponse du joueur à une question texte, tapée dans le terminal de l'agent. Seul chemin de l'écran « Mon équipe » vers le clavier.
// Tout est revérifié ici : sans preuve positive (saisie lisible et vide, question toujours là, aucun dialogue), rien n'est tapé.
"use strict";
const { inComposer } = require("./composer");

const MAX = 4000;
const CALM = 1000;       // écran stable avant de coller
const WAIT_CALM = 4000;
const SHOW = 4000;       // temps laissé au collage pour apparaître
const CONFIRM = 8000;    // temps laissé au journal pour montrer la réponse
const STEP = 100;
const LEAVE = /^(exit|quit|:q!?|:wq?!?|:qa!?|logout)$/i; // ces mots ferment l'assistant

// -> { text } prêt à taper, ou { reason }
function cleanReply(raw) {
  if (typeof raw !== "string") return { reason: "empty" };
  if (raw.length > MAX * 2) return { reason: "long" };
  const text = raw.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]|\p{Cf}/gu, "").trim();
  if (!text) return { reason: "empty" };
  if (text.length > MAX) return { reason: "long" };
  if (/^[/!#&]/.test(text) || text === "?" || LEAVE.test(text)) return { reason: "command" };
  return { text };
}

const squash = (s) => String(s || "").replace(/\s+/g, "");
const pasted = (shown, text) => /^\[Pasted (text #\d+( \+\d+ lines?)?|Content \d+ chars)\]$/.test(String(shown).trim()) || squash(shown) === squash(text);

// h (agents.js) : question() id actuel ou null ; block(own) raison de ne pas toucher à la fenêtre (own : notre propre envoi ne compte pas) ; screen() { settled, dialog, composer, raw } ;
// alive() même processus ; typed() le joueur a touché au clavier ; hold(bool, texte resté dans la saisie) ; mark() début du collage ; write(data) ; prompts() { n, last }
async function sendReply(h, questionId, raw, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now) {
  const no = (reason) => ({ sent: false, reason });
  const { text, reason } = cleanReply(raw);
  if (reason) return no(reason);
  if (!h.alive()) return no("gone");
  const refuse = (own) => (!h.alive() ? "gone" : h.block(own) || (typeof questionId !== "string" || h.question() !== questionId ? "changed" : null));
  const first = refuse(false);
  if (first) return no(first);
  h.hold(true); // posé avant toute attente : ni double clic, ni message d'un coéquipier entre-temps
  let left = false;
  try {
    // écran à jour et calme, puis saisie reconnue et vide
    for (const limit = now() + WAIT_CALM; !h.screen().settled(CALM);) {
      if (now() >= limit) return no("busy");
      await wait(STEP);
      if (!h.alive()) return no("gone");
    }
    const ready = refuse(true);
    if (ready) return no(ready);
    const before = h.screen();
    if (before.dialog) return no("dialog");
    if (!before.composer) return no("unsure");
    if (!before.composer.empty) return no("draft");
    const count = h.prompts().n;
    left = true;
    h.mark();
    h.write(`\x1b[200~${text} \x1b[201~`); // l'espace finale ferme le menu ouvert par « @mot »
    let shown = false;
    for (const limit = now() + SHOW; now() < limit && !shown;) {
      await wait(STEP);
      if (!h.alive() || h.typed()) return no("unconfirmed");
      const s = h.screen();
      if (s.dialog) return no("unconfirmed");
      shown = s.settled(2 * STEP) && !!s.composer && !s.composer.empty && (pasted(s.composer.text, text) || (text.length > 200 && inComposer(s.raw, text)));
    }
    // dernier contrôle, juste avant Entrée, sans attente entre les deux
    if (!shown || h.question() !== questionId || h.block(true)) return no("unconfirmed");
    h.write("\r");
    for (const limit = now() + CONFIRM; now() < limit;) {
      await wait(STEP);
      if (!h.alive()) return no("unconfirmed");
      const p = h.prompts();
      if (p.n > count && squash(p.last).includes(squash(text))) { left = false; return { sent: true }; }
    }
    return no("unconfirmed");
  } finally { h.hold(false, left ? text.length : 0); }
}

module.exports = { sendReply, cleanReply, MAX };
