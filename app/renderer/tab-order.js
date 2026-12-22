// Ordre des onglets d'un projet : liste de noms stables (@chef, dev…), jamais d'identifiant de session.
// Un nom absent (agent arrêté, pas encore relancé) garde sa place ; un nom inconnu va à la fin.
// Fonctions pures, sans rapport avec la disposition des tuiles (windows.js).
"use strict";

const tabOrder = {
  key: (dir) => "onglets:" + String(dir || "").toLowerCase(),

  // Contenu enregistré -> liste de noms propre (vide si illisible).
  parse(text) {
    let list = null;
    try { list = JSON.parse(text); } catch (e) { list = null; }
    return Array.isArray(list) ? [...new Set(list.filter((n) => typeof n === "string" && n))] : [];
  },

  // Ajoute les noms encore inconnus à la fin.
  merge: (order, names) => [...new Set([...order, ...names])],

  // Trie des éléments [id, { name }] selon l'ordre ; les inconnus restent à la fin, dans leur ordre d'arrivée.
  sort(entries, order) {
    const rank = ([, tile]) => { const i = order.indexOf(tile.name); return i < 0 ? order.length : i; };
    return [...entries].sort((a, b) => rank(a) - rank(b));
  },

  // Met « name » à la position « index » parmi les onglets affichés ; les noms absents ne bougent pas.
  move(order, shownNames, name, index) {
    const all = tabOrder.merge(order, shownNames);
    const present = new Set(shownNames);
    if (!present.has(name)) return all;
    const next = all.filter((n) => present.has(n) && n !== name);
    next.splice(Math.max(0, Math.min(next.length, index)), 0, name);
    return all.map((n) => (present.has(n) ? next.shift() : n));
  },

  // Dépôt de l'onglet « from » au point (x, y), onglets sur une ou plusieurs lignes.
  // boxes = rectangles { left, right, top, bottom } dans l'ordre. index = place parmi les autres onglets ;
  // next / prev = onglet voisin sur la ligne visée (-1 si aucun).
  dropAt(boxes, from, x, y) {
    const far = (b) => Math.max(b.top - y, y - b.bottom, 0);
    const nearest = boxes.reduce((best, b) => (far(b) < far(best) ? b : best), boxes[0]);
    const row = boxes.map((b, i) => i).filter((i) => Math.abs(boxes[i].top - nearest.top) < 2);
    const others = row.filter((i) => i !== from);
    const left = others.filter((i) => (boxes[i].left + boxes[i].right) / 2 < x);
    const start = row[0] - (from < row[0] ? 1 : 0); // autres onglets sur les lignes au-dessus
    return { index: start + left.length, next: others[left.length] ?? -1, prev: left[left.length - 1] ?? -1 };
  },
};

if (typeof module !== "undefined") module.exports = tabOrder;
