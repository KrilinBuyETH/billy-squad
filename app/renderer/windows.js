// Grille à découpes : chaque nœud coupe un espace en deux (côte à côte « h » ou empilé « v ») ;
// les fenêtres sont les feuilles. Un séparateur ou le bord d'une fenêtre ne change que le ratio
// d'une découpe, donc les voisines s'adaptent : pas de trou, pas de chevauchement, pas de scroll.
// Ajout : la plus grande fenêtre est coupée en deux. Retrait : la voisine prend la place.
// Les autres découpes gardent leur ratio. « Réinitialiser » reconstruit tout.
// Le terminal se réajuste tout seul (ResizeObserver de app.js), sans relancer l'agent.
"use strict";

(() => {
  const GAP = 8, SEP = 8, MIN_W = 300, MIN_H = 180, ANIM_MS = 200;
  const EDGES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  let busy = false; // un geste est en cours : on ne replace rien
  let tree = null; // { id } = fenêtre ; { dir: "h"|"v", ratio, a, b } = découpe
  let treeKey = null; // projet auquel l'arbre appartient
  let savedFull = null; // disposition relue au démarrage ; annulée dès qu'on touche la grille
  let rectsByNode = new Map(); // découpe -> rectangle où elle s'applique
  const sepElements = new Map(); // découpe -> séparateur affiché (gardé stable pendant un glisser)

  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const storeKey = () => "dispo:" + String(projectDir || "").toLowerCase();
  const visible = () => [...tiles.entries()].filter(([, t]) => !t.el.hidden);
  const rect = (t) => ({ x: t.el.offsetLeft, y: t.el.offsetTop, w: t.el.offsetWidth, h: t.el.offsetHeight });
  const same = (a, b) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

  function apply(t, r) {
    Object.assign(t.el.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
  }

  function handles(t) {
    if (t.el.querySelector(".handle")) return;
    for (const edge of EDGES) {
      const h = el("div", "handle " + edge);
      h.dataset.edge = edge;
      t.el.append(h);
    }
  }

  // ---------- arbre ----------
  function chain(nodes, dir) {
    if (nodes.length === 1) return nodes[0];
    const mid = Math.ceil(nodes.length / 2);
    return { dir, ratio: mid / nodes.length, a: chain(nodes.slice(0, mid), dir), b: chain(nodes.slice(mid), dir) };
  }

  // Plus petite part quand chain() coupe « size » en n cases.
  function smallest(size, n) {
    if (n <= 1) return size;
    const mid = Math.ceil(n / 2), free = size - SEP;
    return Math.min(smallest(free * mid / n, mid), smallest(free * (n - mid) / n, n - mid));
  }

  // Nombre de colonnes : 1, 2 (jusqu'à 4 fenêtres) ou 3, moins si une fenêtre passait sous MIN_W,
  // plus si les rangées sont trop basses et que la largeur le permet.
  function columns(n, { w, h }) {
    const fits = (c) => c <= n && smallest(w, c) >= MIN_W;
    let cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
    while (cols > 1 && !fits(cols)) cols--;
    while (smallest(h, Math.ceil(n / cols)) < MIN_H && fits(cols + 1)) cols++;
    return cols;
  }

  // Disposition complète : grille dont le nombre de colonnes suit la place disponible.
  function auto(ids) {
    if (!ids.length) return null;
    const cols = columns(ids.length, root());
    const rows = [];
    for (let i = 0; i < ids.length; i += cols) rows.push(chain(ids.slice(i, i + cols).map((id) => ({ id })), "h"));
    return chain(rows, "v");
  }

  function leaves(node, out = []) {
    if (node.id !== undefined) out.push(node.id);
    else { leaves(node.a, out); leaves(node.b, out); }
    return out;
  }

  function findLeaf(node, id) {
    if (!node) return null;
    if (node.id !== undefined) return node.id === id ? node : null;
    return findLeaf(node.a, id) || findLeaf(node.b, id);
  }

  // Chemin de la racine à la feuille : [[découpe, "a"|"b"], ...]
  function pathTo(node, id, path = []) {
    if (!node) return null;
    if (node.id !== undefined) return node.id === id ? path : null;
    return pathTo(node.a, id, [...path, [node, "a"]]) || pathTo(node.b, id, [...path, [node, "b"]]);
  }

  // Taille minimale d'un sous-arbre dans une dimension ("w" ou "h").
  function minSize(node, dim) {
    if (node.id !== undefined) return dim === "w" ? MIN_W : MIN_H;
    const a = minSize(node.a, dim), b = minSize(node.b, dim);
    return (node.dir === "h") === (dim === "w") ? a + b + SEP : Math.max(a, b);
  }

  // Calcule le rectangle de chaque fenêtre, et celui de chaque découpe.
  function rects(node, r, out) {
    if (node.id !== undefined) { out.set(node.id, r); return out; }
    rectsByNode.set(node, r);
    if (node.dir === "h") {
      const w1 = Math.max(0, (r.w - SEP) * node.ratio);
      rects(node.a, { x: r.x, y: r.y, w: w1, h: r.h }, out);
      rects(node.b, { x: r.x + w1 + SEP, y: r.y, w: Math.max(0, r.w - w1 - SEP), h: r.h }, out);
    } else {
      const h1 = Math.max(0, (r.h - SEP) * node.ratio);
      rects(node.a, { x: r.x, y: r.y, w: r.w, h: h1 }, out);
      rects(node.b, { x: r.x, y: r.y + h1 + SEP, w: r.w, h: Math.max(0, r.h - h1 - SEP) }, out);
    }
    return out;
  }

  // Bornes du ratio d'une découpe, d'après les tailles minimales. null : pas la place de bouger.
  function limits(node) {
    const r = rectsByNode.get(node);
    if (!r) return null;
    const dim = node.dir === "h" ? "w" : "h";
    const total = (dim === "w" ? r.w : r.h) - SEP;
    if (total <= 0) return null;
    const lo = minSize(node.a, dim) / total, hi = 1 - minSize(node.b, dim) / total;
    return lo > hi ? null : { lo, hi, total };
  }

  // Place la séparation d'une découpe à « px » (taille du côté a), sans passer sous les minimums.
  function setSplit(node, px) {
    const l = limits(node);
    if (!l) return; // pas de place pour les minimums : on garde le ratio
    node.ratio = Math.min(l.hi, Math.max(l.lo, px / l.total));
  }

  // Ajout : la plus grande fenêtre est coupée en deux, la nouvelle prend la moitié.
  function addLeaf(id) {
    if (!tree) { tree = { id }; return; }
    const area = rects(tree, root(), new Map());
    let big = null, bigArea = -1;
    for (const [leafId, r] of area) if (r.w * r.h > bigArea) { bigArea = r.w * r.h; big = leafId; }
    const leaf = findLeaf(tree, big);
    const r = area.get(big);
    const dir = r.w >= r.h ? "h" : "v";
    const old = { id: big };
    delete leaf.id;
    Object.assign(leaf, { dir, ratio: 0.5, a: old, b: { id } });
  }

  // Retrait : le frère de la fenêtre prend la place de la découpe qui la contenait.
  function removeLeaf(id) {
    const path = pathTo(tree, id);
    if (!path || !path.length) { tree = null; return; }
    const [parent, side] = path[path.length - 1];
    const sibling = side === "a" ? parent.b : parent.a;
    if (path.length === 1) { tree = sibling; return; }
    const [grand, gside] = path[path.length - 2];
    grand[gside] = sibling;
  }

  function root() {
    return { x: GAP, y: GAP, w: Math.max(0, grid.clientWidth - 2 * GAP), h: Math.max(0, grid.clientHeight - 2 * GAP) };
  }

  // ---------- rendu ----------
  function render(animate) {
    rectsByNode = new Map();
    if (!tree) { drawSeps(); return; }
    const out = rects(tree, root(), new Map());
    const list = visible();
    const moving = animate && !reduced();
    if (moving) for (const [, t] of list) t.el.classList.add("anim");
    for (const [id, t] of list) {
      const r = out.get(id);
      if (!r) continue;
      handles(t);
      apply(t, r);
    }
    drawSeps();
    if (moving) setTimeout(() => { for (const [, t] of list) t.el.classList.remove("anim"); }, ANIM_MS + 40);
  }

  function drawSeps() {
    const keep = new Set(rectsByNode.keys());
    for (const [node, el0] of sepElements) if (!keep.has(node)) { el0.remove(); sepElements.delete(node); }
    for (const [node, r] of rectsByNode) {
      let s = sepElements.get(node);
      if (!s) {
        s = el("div", "sep " + (node.dir === "h" ? "sep-v" : "sep-h"));
        s._node = node;
        s.tabIndex = 0;
        s.setAttribute("role", "separator");
        s.setAttribute("aria-orientation", node.dir === "h" ? "vertical" : "horizontal");
        s.setAttribute("aria-keyshortcuts", (node.dir === "h" ? "ArrowLeft ArrowRight" : "ArrowUp ArrowDown") + " Home End Enter Escape");
        sepElements.set(node, s);
        grid.append(s);
      }
      if (node.dir === "h") {
        const w1 = (r.w - SEP) * node.ratio;
        Object.assign(s.style, { left: r.x + w1 + "px", top: r.y + "px", width: SEP + "px", height: r.h + "px" });
      } else {
        const h1 = (r.h - SEP) * node.ratio;
        Object.assign(s.style, { left: r.x + "px", top: r.y + h1 + "px", width: r.w + "px", height: SEP + "px" });
      }
      describe(s, node);
    }
  }

  // Sauvegarde : les feuilles portent le nom stable de la fenêtre (@chef…), pas l’identifiant de session.
  function byName(node, toName) {
    if (!node) return null;
    if (node.id !== undefined) { const t = tiles.get(node.id); return { id: toName ? (t ? t.name : node.id) : node.id }; }
    return { ...node, a: byName(node.a, toName), b: byName(node.b, toName) };
  }
  // Relecture : nom -> fenêtre ouverte portant ce nom ; les noms absents sont retirés.
  function fromNames(saved) {
    const names = new Map();
    for (const [id, t] of visible()) if (!names.has(t.name)) names.set(t.name, id);
    const walk = (n) => {
      if (!n) return null;
      if (n.id !== undefined) return names.has(n.id) ? { id: names.get(n.id) } : null;
      const a = walk(n.a), b = walk(n.b);
      return !a ? b : !b ? a : { ...n, a, b };
    };
    return walk(saved);
  }

  function persist() {
    if (tree && projectDir) localStorage.setItem(storeKey(), JSON.stringify(byName(tree, true)));
  }

  // Met l'arbre d'accord avec les fenêtres visibles, puis affiche.
  // Ajout/retrait : on garde les découpes non concernées. Premier affichage : mémoire du projet, sinon auto.
  function place(animate = false) {
    if (busy || !grid.clientWidth) return;
    const ids = visible().map(([id]) => id);
    const key = storeKey();
    if (!tree || treeKey !== key) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(key)); } catch (e) { saved = null; }
      savedFull = saved;
      tree = null;
      treeKey = key;
    }
    // Fenêtres relancées : on reprend la disposition enregistrée si elle colle aux fenêtres ouvertes.
    const cand = savedFull && ids.length ? prune(fromNames(savedFull), ids) : null;
    if (cand && same(leaves(cand), ids)) {
      tree = cand;
    } else {
      if (ids.length) savedFull = null;
      if (!tree) tree = auto(ids);
      else {
        const old = leaves(tree);
        const gone = old.filter((id) => !ids.includes(id));
        const added = ids.filter((id) => !old.includes(id));
        if (gone.length || added.length) {
          for (const id of gone) removeLeaf(id);
          for (const id of added) addLeaf(id);
          if (!tree) tree = auto(ids);
          animate = animate || old.length > 0;
        }
      }
    }
    persist();
    render(animate);
  }

  // Retire les feuilles absentes d'un arbre (copie). Renvoie null s'il ne reste rien.
  function prune(node, keep) {
    if (!node) return null;
    if (node.id !== undefined) return keep.includes(node.id) ? node : null;
    const a = prune(node.a, keep), b = prune(node.b, keep);
    return !a ? b : !b ? a : { ...node, a, b };
  }

  // ---------- gestes ----------
  // Bord d'une fenêtre : découpes qui le portent (la plus proche d'abord).
  function edgeTargets(id, edge) {
    const path = (pathTo(tree, id) || []).slice().reverse();
    const pick = (dir, side) => { const f = path.find(([n, s]) => n.dir === dir && s === side); return f && f[0]; };
    const out = [];
    if (edge.includes("e")) out.push(pick("h", "a"));
    if (edge.includes("w")) out.push(pick("h", "b"));
    if (edge.includes("s")) out.push(pick("v", "a"));
    if (edge.includes("n")) out.push(pick("v", "b"));
    return out.filter(Boolean);
  }

  function startEdge(event, id, edge) {
    event.preventDefault();
    savedFull = null;
    const items = edgeTargets(id, edge).map((node) => {
      const dim = node.dir === "h" ? "w" : "h";
      const r = rectsByNode.get(node);
      return { node, dim, start: node.ratio * ((dim === "w" ? r.w : r.h) - SEP) };
    });
    if (!items.length) return;
    const from = { x: event.clientX, y: event.clientY };
    const holder = event.target;
    holder.setPointerCapture(event.pointerId);
    busy = true;
    const move = (e) => {
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      for (const it of items) setSplit(it.node, it.start + (it.dim === "w" ? dx : dy));
      render(false);
    };
    const stop = () => {
      holder.removeEventListener("pointermove", move);
      holder.removeEventListener("pointerup", stop);
      holder.removeEventListener("pointercancel", stop);
      busy = false;
      persist();
    };
    holder.addEventListener("pointermove", move);
    holder.addEventListener("pointerup", stop);
    holder.addEventListener("pointercancel", stop);
  }

  function startSep(event, node) {
    event.preventDefault();
    savedFull = null;
    const dim = node.dir === "h" ? "w" : "h";
    const r = rectsByNode.get(node);
    const start = node.ratio * ((dim === "w" ? r.w : r.h) - SEP);
    const from = dim === "w" ? event.clientX : event.clientY;
    const holder = event.target;
    holder.setPointerCapture(event.pointerId);
    busy = true;
    holder.classList.add("active");
    const move = (e) => {
      setSplit(node, start + ((dim === "w" ? e.clientX : e.clientY) - from));
      render(false);
    };
    const stop = () => {
      holder.removeEventListener("pointermove", move);
      holder.removeEventListener("pointerup", stop);
      holder.removeEventListener("pointercancel", stop);
      holder.classList.remove("active");
      busy = false;
      persist();
    };
    holder.addEventListener("pointermove", move);
    holder.addEventListener("pointerup", stop);
    holder.addEventListener("pointercancel", stop);
  }

  // Chemin de la racine jusqu’à une découpe précise : [[découpe, "a"|"b"], ...]
  function pathToNode(cur, target, path = []) {
    if (!cur) return null;
    if (cur === target) return path;
    if (cur.id !== undefined) return null;
    return pathToNode(cur.a, target, [...path, [cur, "a"]]) || pathToNode(cur.b, target, [...path, [cur, "b"]]);
  }
  // Nombre d’éléments d’une rangée : une fenêtre ou un sous-arbre d’une autre direction compte pour 1.
  function items(n, dir) { return n.id !== undefined || n.dir !== dir ? 1 : items(n.a, dir) + items(n.b, dir); }
  // Égalise toute la rangée (ou colonne) de même direction : chaque élément reçoit la même place.
  function equalize(n, dir) {
    if (n.id !== undefined || n.dir !== dir) return;
    const ia = items(n.a, dir), ib = items(n.b, dir);
    n.ratio = ia / (ia + ib);
    equalize(n.a, dir);
    equalize(n.b, dir);
  }
  // Double-clic sur un séparateur : toute la rangée ou colonne alignée est égalisée.
  function balance(node) {
    savedFull = null;
    const path = pathToNode(tree, node) || [];
    let top = node;
    for (let i = path.length - 1; i >= 0 && path[i][0].dir === node.dir; i--) top = path[i][0];
    equalize(top, node.dir);
    persist();
    render(true);
  }

  function tileUnder(x, y, meId) {
    const hit = visible().find(([id, t]) => {
      if (id === meId) return false;
      const r = t.el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    return hit ? hit[0] : null;
  }

  // ---------- dépôt sur un bord ----------
  // Glisser sur la bande extérieure (25 %) d'une fenêtre : la fenêtre glissée s'insère de ce côté
  // (aperçu bleu). Le centre reste l'échange.
  const EDGE_BAND = 0.25;
  let dropBand = null;

  // Aperçu = rectangle exact que la fenêtre glissée occupera après le dépôt (arbre candidat).
  function showBand(plan, src) {
    if (!dropBand) { dropBand = el("div", "drop-band"); dropBand.hidden = true; grid.append(dropBand); }
    const saved = rectsByNode;
    rectsByNode = new Map();
    const r = rects(plan, root(), new Map()).get(src);
    rectsByNode = saved;
    if (!r) return hideBand();
    Object.assign(dropBand.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    dropBand.hidden = false;
  }
  function hideBand() { if (dropBand) dropBand.hidden = true; }

  // Zone sous le pointeur : "c" (centre = échange) ou le bord le plus proche "n|e|s|w" si la distance est < 25 %.
  function zoneAt(x, y, t) {
    const r = t.el.getBoundingClientRect();
    const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
    const d = { w: fx, e: 1 - fx, n: fy, s: 1 - fy };
    let edge = "w";
    for (const k of ["e", "n", "s"]) if (d[k] < d[edge]) edge = k;
    return d[edge] < EDGE_BAND ? edge : "c";
  }

  // Arbre résultant du dépôt de « src » sur le bord « edge » de « target », ou null si refusé.
  // Travaille sur une copie : l'arbre réel ne change qu'au relâchement.
  function planEdge(src, target, edge) {
    if (src === target || !tiles.has(src) || !tiles.has(target)) return null;
    const cand = structuredClone(tree);
    const path = pathTo(cand, src);
    if (!path || !path.length) return null;
    const [parent, side] = path[path.length - 1];
    const sibling = side === "a" ? parent.b : parent.a;
    if (sibling.id === target) return null; // frère direct : pas de dépôt
    let next = cand;
    if (path.length === 1) next = sibling;
    else { const [grand, gside] = path[path.length - 2]; grand[gside] = sibling; }
    const leaf = findLeaf(next, target);
    if (!leaf) return null;
    const dir = edge === "e" || edge === "w" ? "h" : "v";
    const first = edge === "e" || edge === "s"; // la cible reste à gauche / en haut
    delete leaf.id;
    Object.assign(leaf, {
      dir, ratio: 0.5,
      a: first ? { id: target } : { id: src },
      b: first ? { id: src } : { id: target },
    });
    // Minimums vérifiés sur le résultat réel (le départ agrandit son ancien frère).
    const root0 = root();
    if (minSize(next, "w") > root0.w + 0.5 || minSize(next, "h") > root0.h + 0.5) return null;
    const saved = rectsByNode;
    rectsByNode = new Map();
    const area = rects(next, root0, new Map());
    rectsByNode = saved;
    const ok = (r) => r && r.w >= MIN_W - 0.5 && r.h >= MIN_H - 0.5;
    if (!ok(area.get(src)) || !ok(area.get(target))) return null;
    return next;
  }

  // Échange de place (centre) ou dépôt sur un bord : on glisse la poignée ⠿ sur une autre fenêtre.
  function startSwap(event, id, tile) {
    event.preventDefault();
    savedFull = null;
    const start = rect(tile), from = { x: event.clientX, y: event.clientY };
    const holder = event.target;
    let moved = false, over = null, zone = null, plan = null;
    const overTile = () => (over ? visible().find(([k]) => k === over)?.[1] : null);
    holder.setPointerCapture(event.pointerId);
    const move = (e) => {
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!moved) { moved = true; busy = true; tile.el.classList.add("swapping"); }
      apply(tile, { ...start, x: start.x + dx, y: start.y + dy });
      const under = tileUnder(e.clientX, e.clientY, id);
      const t = under ? visible().find(([k]) => k === under)?.[1] : null;
      const z = t ? zoneAt(e.clientX, e.clientY, t) : null;
      if (under !== over || z !== zone) {
        overTile()?.el.classList.remove("swap-target");
        hideBand();
        over = under; zone = z; plan = null;
        if (t && z === "c") t.el.classList.add("swap-target");
        if (t && z !== "c") {
          plan = planEdge(id, under, z);
          if (plan) showBand(plan, id);
        }
      }
    };
    const stop = (e) => {
      holder.removeEventListener("pointermove", move);
      holder.removeEventListener("pointerup", stop);
      holder.removeEventListener("pointercancel", stop);
      tile.el.classList.remove("swapping");
      overTile()?.el.classList.remove("swap-target");
      hideBand();
      busy = false;
      if (!moved) return;
      if (plan) {
        // Bord : seulement au relâchement (pas si le geste est annulé).
        if (e && e.type === "pointerup") { tree = plan; persist(); }
      } else if (over && zone === "c") {
        const a = findLeaf(tree, id), b = findLeaf(tree, over);
        if (a && b) [a.id, b.id] = [b.id, a.id];
        persist();
      }
      render(true); // revient à sa place, prend celle de la cible, ou s'insère sur le bord, animé
    };
    holder.addEventListener("pointermove", move);
    holder.addEventListener("pointerup", stop);
    holder.addEventListener("pointercancel", stop);
  }

  grid.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || grid.classList.contains("tabs-mode")) return;
    const sep = event.target.closest(".sep");
    if (sep) return startSep(event, sep._node);
    const box = event.target.closest(".tile");
    const entry = box && visible().find(([, t]) => t.el === box);
    if (!entry) return;
    const [id, tile] = entry;
    const handle = event.target.closest(".handle");
    if (handle && handle.dataset.edge) return startEdge(event, id, handle.dataset.edge);
    if (event.target.closest(".tile-grip")) return startSwap(event, id, tile);
  });

  grid.addEventListener("dblclick", (event) => {
    const sep = event.target.closest(".sep");
    if (sep) return balance(sep._node);
    if (!event.target.closest(".tile-head") || event.target.closest("button")) return;
    event.target.closest(".tile").querySelector(".zoom").click();
  });

  // ---------- clavier ----------
  // Rien n'est écouté dans un terminal : on en sort avec F6 (app.js), le focus arrive sur la barre de la fenêtre.
  // Barre : Alt+flèche échange avec la voisine, Alt+Maj+flèche va au séparateur de ce côté.
  // Séparateur : flèches (Maj = grand pas), Début / Fin = limites, Entrée = égaliser, Échap = retour à la fenêtre.
  const STEP = 16, BIG_STEP = 64;
  const SIDES = { ArrowLeft: "w", ArrowRight: "e", ArrowUp: "n", ArrowDown: "s" };
  let cameFrom = null; // bouton quitté pour aller sur un séparateur

  const names = (node) => leaves(node).map((id) => tiles.get(id)?.name || "").filter(Boolean).join(", ");
  function say(text) { const live = $("tabs-status"); if (live) live.textContent = text; }

  function describe(s, node) {
    const l = limits(node), pct = (x) => String(Math.round(x * 100));
    s.setAttribute("aria-valuenow", pct(node.ratio));
    s.setAttribute("aria-valuemin", pct(l ? l.lo : node.ratio));
    s.setAttribute("aria-valuemax", pct(l ? l.hi : node.ratio));
    s.setAttribute("aria-label", t("grid.separator", { a: names(node.a), b: names(node.b) }));
    s.title = t("grid.separatorHint");
  }

  // Fenêtre voisine d'un côté : la plus proche, puis celle qui partage le plus long bord.
  function neighbour(id, side) {
    const area = rects(tree, root(), new Map()), me = area.get(id);
    if (!me) return null;
    const flat = side === "w" || side === "e";
    let best = null;
    for (const [other, r] of area) {
      if (other === id) continue;
      const gap = side === "w" ? me.x - r.x - r.w : side === "e" ? r.x - me.x - me.w : side === "n" ? me.y - r.y - r.h : r.y - me.y - me.h;
      const shared = flat ? Math.min(me.y + me.h, r.y + r.h) - Math.max(me.y, r.y) : Math.min(me.x + me.w, r.x + r.w) - Math.max(me.x, r.x);
      if (gap < 0 || shared <= 0) continue;
      if (!best || gap < best.gap - 0.5 || (Math.abs(gap - best.gap) <= 0.5 && shared > best.shared + 0.5)) best = { id: other, gap, shared };
    }
    return best && best.id;
  }

  function swapKey(id, side) {
    const other = neighbour(id, side);
    if (!other) return;
    savedFull = null;
    const a = findLeaf(tree, id), b = findLeaf(tree, other);
    [a.id, b.id] = [b.id, a.id];
    persist();
    render(true);
    say(t("grid.swapped", { a: tiles.get(id).name, b: tiles.get(other).name }));
  }

  function sepKey(event, node) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const side = SIDES[event.key], across = side && (side === "w" || side === "e") === (node.dir === "h");
    if (event.key === "Enter") balance(node);
    else if (event.key === "Escape") {
      const back = cameFrom && cameFrom.isConnected ? cameFrom : tiles.get(leaves(node.a)[0])?.el.querySelector(".zoom");
      if (back) back.focus();
    } else if (across || event.key === "Home" || event.key === "End") {
      const l = limits(node);
      const step = (event.shiftKey ? BIG_STEP : STEP) * (side === "w" || side === "n" ? -1 : 1);
      if (l) {
        savedFull = null;
        setSplit(node, event.key === "Home" ? 0 : event.key === "End" ? l.total : node.ratio * l.total + step);
        persist();
        render(false);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  grid.addEventListener("keydown", (event) => {
    if (busy || !tree || grid.classList.contains("tabs-mode")) return;
    const sep = event.target.closest(".sep");
    if (sep) return sepKey(event, sep._node);
    const side = SIDES[event.key];
    if (!side || !event.altKey || event.ctrlKey || event.metaKey) return;
    // seulement depuis un bouton de la barre : ni le terminal, ni un champ de texte
    if (!event.target.closest(".tile-head") || !event.target.closest("button")) return;
    const entry = visible().find(([, x]) => x.el.contains(event.target));
    if (!entry) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.shiftKey) return swapKey(entry[0], side);
    const node = edgeTargets(entry[0], side)[0];
    if (!node) return;
    cameFrom = event.target;
    sepElements.get(node)?.focus();
  });

  // Réinitialiser : reconstruction complète en grille automatique.
  $("arrange").onclick = () => {
    localStorage.removeItem(storeKey());
    savedFull = null;
    grid.scrollTop = 0;
    tree = null;
    place(true);
  };

  document.addEventListener("squad:view", () => {
    $("arrange").hidden = !visible().length;
    place();
  });
  document.addEventListener("squad:lang", drawSeps);
  // Un seul recalcul par image : pas de scintillement pendant le redimensionnement de la fenêtre.
  let frame = 0;
  new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => place()); }).observe(grid);
})();
