// Écran « Cerveau » : graphe 3D des notes de _Cerveau (nœud = note .md, lien = [[...]]). Lecture seule, sans réseau, sans bibliothèque :
// disposition par forces + projection en perspective sur un canvas 2D. Clic = aperçu de la note (bouton pour l'ouvrir) ; recherche par nom.
"use strict";

(() => {
  const api = window.squad && window.squad.brain;
  if (!api) return;

  // Textes propres à cet écran (les fichiers i18n restent aux autres chantiers).
  const TEXT = {
    fr: {
      button: "🧠 Cerveau", title: "Cerveau : graphe des notes", search: "Rechercher une note…", close: "Fermer", reload: "Actualiser",
      count: "{n} notes · {l} liens", missing: "{n} liens vers une note introuvable ignorés.",
      empty: "Aucune note .md trouvée dans {dir}.", none: "Aucune note ne correspond.", open: "Ouvrir la note", links: "{n} liens", root: "(racine)",
      help: "Glisser le fond : tourner · glisser un point : le déplacer (double-clic : le relâcher) · molette : zoom · clic : aperçu de la note",
    },
    en: {
      button: "🧠 Brain", title: "Brain: note graph", search: "Search a note…", close: "Close", reload: "Refresh",
      count: "{n} notes · {l} links", missing: "{n} links to a missing note ignored.",
      empty: "No .md note found in {dir}.", none: "No note matches.", open: "Open note", links: "{n} links", root: "(root)",
      help: "Drag background: rotate · drag a dot: move it (double-click: release) · wheel: zoom · click: note preview",
    },
  };
  const tx = (key, vars) => {
    const lang = typeof window.currentLanguage === "function" && window.currentLanguage() === "en" ? "en" : "fr";
    let s = TEXT[lang][key];
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split("{" + k + "}").join(String(v));
    return s;
  };

  const panel = $("brain");
  const canvas = $("brain-canvas");
  const ctx = canvas.getContext("2d");
  const search = $("brain-search");
  const noteBox = $("brain-note");
  const PALETTE = ["#e8833a", "#5fb3b3", "#c792ea", "#82aaff", "#c3e88d", "#ffcb6b", "#f07178", "#89ddff"];

  let nodes = [];
  let edges = [];
  let byId = new Map();
  let colors = new Map();
  let selected = null;
  let hovered = null;
  let query = "";
  let yaw = 0.6, pitch = 0.3, zoom = 1;
  let alpha = 1;           // énergie de la simulation (refroidit puis se fige)
  let spin = true;         // rotation lente tant que le joueur n'a pas touché au graphe
  let raf = 0;
  let dragging = null;
  let scan = null;
  let size = { w: 0, h: 0, dpr: 1 };
  const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const msg = (text) => { $("brain-msg").textContent = text || ""; };
  const label = () => {
    $("brain-title").textContent = tx("title");
    $("brain-btn").textContent = tx("button");
    $("brain-close").textContent = tx("close");
    $("brain-reload").textContent = tx("reload");
    $("brain-note-open").textContent = tx("open");
    search.placeholder = tx("search");
    search.setAttribute("aria-label", tx("search"));
    canvas.setAttribute("aria-label", tx("help"));
    canvas.title = tx("help");
  };

  // ---------- données ----------
  function load(data) {
    scan = data;
    const groups = [...new Set(data.nodes.map((n) => n.group))].sort();
    colors = new Map(groups.map((g, i) => [g, PALETTE[i % PALETTE.length]]));
    const R = 140 + Math.cbrt(data.nodes.length) * 40;
    nodes = data.nodes.map((n, i) => {
      // départ sur une sphère (spirale de Fibonacci) : stable, sans hasard
      const k = (i + 0.5) / Math.max(1, data.nodes.length);
      const phi = Math.acos(1 - 2 * k);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      return { ...n, x: R * Math.sin(phi) * Math.cos(theta), y: R * Math.cos(phi), z: R * Math.sin(phi) * Math.sin(theta), vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sr: 0, depth: 0 };
    });
    byId = new Map(nodes.map((n) => [n.id, n]));
    edges = data.links.map((l) => ({ a: byId.get(l.source), b: byId.get(l.target) })).filter((e) => e.a && e.b);
    for (const n of nodes) n.nb = new Set();
    for (const e of edges) { e.a.nb.add(e.b); e.b.nb.add(e.a); }
    alpha = 1;
    selected = null;
    hovered = null;
    noteBox.hidden = true;
    $("brain-count").textContent = tx("count", { n: nodes.length, l: edges.length });
    msg(!data.exists || !nodes.length ? tx("empty", { dir: data.dir }) : data.missing ? tx("missing", { n: data.missing }) : "");
  }

  // ---------- simulation (répulsion + ressorts + gravité douce) ----------
  function step() {
    const n = nodes.length;
    if (!n || alpha < 0.005) return;
    const rep = 5200, spring = 0.04, rest = 70, gravity = 0.012;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
        let d2 = dx * dx + dy * dy + dz * dz + 0.01;
        if (d2 > 160000) continue;        // trop loin : sans effet
        const f = (rep / d2) * alpha, d = Math.sqrt(d2);
        dx *= f / d; dy *= f / d; dz *= f / d;
        a.vx += dx; a.vy += dy; a.vz += dz;
        b.vx -= dx; b.vy -= dy; b.vz -= dz;
      }
    }
    for (const e of edges) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, dz = e.b.z - e.a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
      const f = ((d - rest) * spring * alpha) / d;
      e.a.vx += dx * f; e.a.vy += dy * f; e.a.vz += dz * f;
      e.b.vx -= dx * f; e.b.vy -= dy * f; e.b.vz -= dz * f;
    }
    for (const a of nodes) {
      if (a.pinned) { a.vx = a.vy = a.vz = 0; continue; } // nœud attrapé ou posé à la main : il ne bouge plus tout seul
      a.vx -= a.x * gravity * alpha; a.vy -= a.y * gravity * alpha; a.vz -= a.z * gravity * alpha;
      a.vx *= 0.82; a.vy *= 0.82; a.vz *= 0.82;
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
    }
    alpha *= 0.985;
  }

  // ---------- projection et dessin ----------
  function project() {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cam = 620;
    const scale = Math.min(size.w, size.h) / 620;
    for (const n of nodes) {
      const x1 = n.x * cy + n.z * sy, z1 = -n.x * sy + n.z * cy;
      const y2 = n.y * cp - z1 * sp, z2 = n.y * sp + z1 * cp;
      const persp = (cam / (cam + z2 + 300)) * zoom; // zoom > 1 : le graphe grossit
      n.depth = z2;
      n.sx = size.w / 2 + x1 * persp * scale * 1.6;
      n.sy = size.h / 2 + y2 * persp * scale * 1.6;
      n.sr = (3 + Math.min(9, Math.sqrt(n.links) * 2.2)) * persp * 1.6 * Math.max(0.7, scale);
    }
  }

  const matches = (n) => !query || n.name.toLowerCase().includes(query) || n.id.toLowerCase().includes(query);

  function draw() {
    const css = getComputedStyle(document.body);
    const fg = css.getPropertyValue("--text").trim() || "#eee";
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    if (!nodes.length) return;
    project();
    const focus = selected || hovered;
    const dim = (n) => (query && !matches(n)) || (focus && n !== focus && !focus.nb.has(n));
    ctx.lineWidth = 1;
    for (const e of edges) {
      const hot = focus && (e.a === focus || e.b === focus);
      const faded = (query && !(matches(e.a) || matches(e.b))) || (focus && !hot);
      ctx.strokeStyle = hot ? "rgba(242,166,90,0.9)" : "rgba(168,153,138," + (faded ? 0.06 : 0.28) + ")";
      ctx.beginPath(); ctx.moveTo(e.a.sx, e.a.sy); ctx.lineTo(e.b.sx, e.b.sy); ctx.stroke();
    }
    const order = [...nodes].sort((a, b) => b.depth - a.depth); // le plus loin d'abord
    for (const n of order) {
      const faded = dim(n);
      ctx.globalAlpha = faded ? 0.2 : 1;
      ctx.fillStyle = colors.get(n.group) || PALETTE[0];
      ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr, 0, Math.PI * 2); ctx.fill();
      if (n.pinned && n !== selected && n !== hovered) {
        ctx.lineWidth = 1; ctx.strokeStyle = fg; ctx.globalAlpha = faded ? 0.15 : 0.6;
        ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 2, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = faded ? 0.2 : 1;
      }
      if (n === selected || n === hovered || (query && matches(n))) {
        ctx.lineWidth = 2; ctx.strokeStyle = fg;
        ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 3, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.font = "12px system-ui, sans-serif";
    ctx.textAlign = "center";
    for (const n of order) {
      const show = n === selected || n === hovered || (query && matches(n)) || (focus && focus.nb.has(n)) || (nodes.length <= 60 && !dim(n));
      if (!show) continue;
      ctx.globalAlpha = dim(n) ? 0.35 : 1;
      ctx.fillStyle = fg;
      ctx.fillText(n.name, n.sx, n.sy - n.sr - 6);
    }
    ctx.globalAlpha = 1;
  }

  function frame() {
    raf = 0;
    if (panel.hidden) return;
    step();
    if (spin && !dragging && !reduced) yaw += 0.0025;
    draw();
    raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && !panel.hidden) raf = requestAnimationFrame(frame); };

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    size = { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr };
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
  }

  // ---------- interactions ----------
  // Déplace un nœud sous la souris en gardant sa profondeur : on inverse la projection de project().
  function moveNode(n, sx, sy) {
    const cy = Math.cos(yaw), sy_ = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const scale = Math.min(size.w, size.h) / 620;
    const z2 = n.depth;
    const persp = (620 / (620 + z2 + 300)) * zoom;
    const k = persp * scale * 1.6;
    const x1 = (sx - size.w / 2) / k, y2 = (sy - size.h / 2) / k;
    const y = y2 * cp + z2 * sp, z1 = -y2 * sp + z2 * cp;
    n.x = x1 * cy - z1 * sy_; n.z = x1 * sy_ + z1 * cy; n.y = y;
    n.vx = n.vy = n.vz = 0;
    n.pinned = true;
    alpha = Math.max(alpha, 0.3); // les voisins suivent
  }
  const pick = (x, y) => {
    let best = null, bestD = Infinity;
    for (const n of nodes) {
      if (query && !matches(n)) continue;
      const d = Math.hypot(n.sx - x, n.sy - y);
      if (d <= n.sr + 10 && (d < bestD || (d === bestD && best && n.depth < best.depth))) { best = n; bestD = d; }
    }
    return best;
  };
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  canvas.addEventListener("pointerdown", (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointeur synthétique : pas de capture, le glisser marche quand même */ }
    const [x, y] = local(e);
    dragging = { x, y, x0: x, y0: y, moved: false, node: pick(x, y) }; // node : nœud sous la souris (le glisser le déplace), sinon la vue tourne
    spin = false;
    canvas.classList.add("drag");
  });
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = local(e);
    if (dragging) {
      // glisser seulement au-delà de 5 px depuis le point d'appui : en dessous, c'est un clic (le graphe ne bouge pas)
      if (!dragging.moved && Math.hypot(x - dragging.x0, y - dragging.y0) > 5) dragging.moved = true;
      if (dragging.moved && dragging.node) {
        moveNode(dragging.node, x, y);
      } else if (dragging.moved) {
        yaw += (x - dragging.x) * 0.008;
        pitch = Math.max(-1.5, Math.min(1.5, pitch + (y - dragging.y) * 0.008));
      }
      dragging.x = x; dragging.y = y;
    } else {
      const h = pick(x, y);
      if (h !== hovered) { hovered = h; canvas.classList.toggle("hover", !!h); }
    }
    wake();
  });
  const endDrag = (e) => {
    if (!dragging) return;
    const clicked = !dragging.moved;
    if (dragging.moved && dragging.node) alpha = Math.max(alpha, 0.3);
    dragging = null;
    canvas.classList.remove("drag");
    if (clicked && e.type === "pointerup") {
      const [x, y] = local(e);
      select(pick(x, y)).catch(showError);
    }
    wake();
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("pointerleave", () => { if (!dragging && hovered) { hovered = null; canvas.classList.remove("hover"); wake(); } });
  // double-clic sur un nœud posé à la main : on le relâche, la simulation le reprend
  canvas.addEventListener("dblclick", (e) => {
    const [x, y] = local(e);
    const n = pick(x, y);
    if (!n || !n.pinned) return;
    n.pinned = false;
    alpha = Math.max(alpha, 0.6);
    wake();
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom = Math.max(0.3, Math.min(5, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    spin = false;
    wake();
  }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowLeft") yaw -= 0.1; else if (k === "ArrowRight") yaw += 0.1;
    else if (k === "ArrowUp") pitch = Math.max(-1.5, pitch - 0.1); else if (k === "ArrowDown") pitch = Math.min(1.5, pitch + 0.1);
    else if (k === "+" || k === "=") zoom = Math.min(4, zoom * 1.1); else if (k === "-") zoom = Math.max(0.35, zoom / 1.1);
    else return;
    e.preventDefault(); spin = false; wake();
  });

  // Aperçu en lecture seule dans le panneau latéral ; la note s'ouvre dans l'éditeur du système via le bouton.
  async function select(n) {
    selected = n;
    if (!n) { noteBox.hidden = true; wake(); return; }
    $("brain-note-title").textContent = n.name;
    $("brain-note-meta").textContent = (n.group || tx("root")) + " · " + tx("links", { n: n.links });
    $("brain-note-text").textContent = "";
    noteBox.hidden = false;
    resize();
    wake();
    const text = await api.read(n.id);
    if (selected === n) $("brain-note-text").textContent = text;
  }
  $("brain-note-open").onclick = () => { if (selected) api.open(selected.id).catch(showError); };

  search.addEventListener("input", () => { query = search.value.trim().toLowerCase(); wake(); });
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const hit = nodes.find(matches);
    if (!hit) { msg(tx("none")); return; }
    msg("");
    select(hit).catch(showError);
  });

  async function reload() {
    $("error").hidden = true;
    msg("");
    load(await api.scan());
    resize();
    wake();
  }

  $("brain-btn").hidden = false;
  $("brain-btn").onclick = async () => {
    panel.hidden = false;
    label();
    resize();
    spin = true;
    try { await reload(); } catch (e) { showError(e); }
    search.focus();
  };
  $("brain-reload").onclick = () => reload().catch(showError);
  $("brain-close").onclick = () => { panel.hidden = true; };
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") panel.hidden = true; });
  window.addEventListener("resize", () => { if (!panel.hidden) { resize(); wake(); } });
  document.addEventListener("squad:lang", () => { label(); if (scan) $("brain-count").textContent = tx("count", { n: nodes.length, l: edges.length }); });
  label();
})();
