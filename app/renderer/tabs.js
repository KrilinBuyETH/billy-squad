// Vue « Onglets » : une seule fenêtre agent en grand, une barre d'onglets au-dessus.
// Les autres agents continuent de tourner (leurs terminaux restent vivants, seulement masqués).
// La tuile de l'onglet actif porte la classe « tab-on » ; la disposition des tuiles (windows.js) n'est pas touchée.
// Les onglets se déplacent à la souris (Échap annule) ou au clavier (Alt+← / Alt+→) ; ordre gardé par projet (tab-order.js).
// Signal ⚠ : seulement quand l'écran de l'agent montre une question qui attend le joueur (autorisation, confiance…).
"use strict";

(() => {
  const api = window.squad && window.squad.settings;
  if (!api) return;
  const DRAG_START = 5, DROP_MARGIN = 40; // pixels
  const bar = $("tabbar");
  const toggle = $("view-toggle");
  const marker = el("span", "tab-marker"); // endroit où l'onglet glissé va se poser
  let mode = "grid";
  let active = null; // id de l'onglet affiché
  let wanted = null; // fenêtre dont le bouton ⤢ a demandé le changement de vue
  let known = null; // toutes les fenêtres, même celles des projets masqués
  const unseen = new Set();
  let signature = "";
  let drag = null; // appui ou glisser en cours : { id, button, pointerId, from, x, y, moved, index }
  let skipClick = false; // le clic qui suit un glisser ne change pas d'onglet

  // ---------- ordre ----------
  const openTiles = () => [...tiles.entries()].filter(([, t]) => !t.el.hidden); // ordre d'ouverture
  const readOrder = (dir) => tabOrder.parse(localStorage.getItem(tabOrder.key(dir)));
  const saveOrder = (dir, order) => localStorage.setItem(tabOrder.key(dir), JSON.stringify(order));
  const shownTiles = () => (projectDir ? tabOrder.sort(openTiles(), readOrder(projectDir)) : openTiles());

  // Nouvel agent : son nom s'ajoute à la fin de l'ordre du projet.
  function rememberNew() {
    if (!projectDir) return;
    const order = readOrder(projectDir);
    const next = tabOrder.merge(order, openTiles().map(([, t]) => t.name));
    if (next.length !== order.length) saveOrder(projectDir, next);
  }

  function moveTab(id, index) {
    const tile = tiles.get(id);
    if (!tile || !projectDir) return;
    saveOrder(projectDir, tabOrder.move(readOrder(projectDir), shownTiles().map(([, t]) => t.name), tile.name, index));
    // lu par les lecteurs d'écran
    const list = shownTiles();
    $("tabs-status").textContent = t("tabs.moved", { name: tile.el.querySelector(".tile-name").textContent, n: list.findIndex(([k]) => k === id) + 1, total: list.length });
  }

  // L'attente est détectée par le principal (attention.js) : même règle pour la tuile, l'onglet et la notification.
  const waiting = (tile) => !!tile.waiting;

  function select(id, focus = true) {
    unseen.delete(id);
    active = id;
    for (const [k, t] of tiles) {
      t.el.classList.toggle("tab-on", k === id);
      if (t.el.hidden) {
        t.el.removeAttribute("role");
        t.el.removeAttribute("aria-labelledby");
      }
    }
    renderBar(true);
    const tile = tiles.get(id);
    if (!tile) return;
    // le terminal masqué n'a pas de taille : on le remesure dès qu'il est affiché
    // Un F6 immédiat ne doit pas être annulé par un focus différé.
    if (focus) tile.term.focus();
    requestAnimationFrame(() => requestAnimationFrame(() => sendSize(id)));
  }

  function renderBar(force) {
    if (drag) return; // la barre ne change pas sous la souris ; elle est redessinée à la fin du geste
    const list = shownTiles();
    const sig = mode + "|" + active + "|" + list.map(([id, t]) => id + ":" + t.state + ":" + (waiting(t) ? 1 : 0) + ":" + t.el.querySelector(".tile-name").textContent).join(",");
    if (!force && sig === signature) return;
    signature = sig;
    bar.hidden = mode !== "tabs" || !list.length;
    const focused = bar.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    bar.textContent = "";
    for (const [id, tile] of list) {
      const name = tile.el.querySelector(".tile-name").textContent;
      const badge = tile.el.querySelector(".badge");
      const engine = badge.title || badge.textContent;
      const engineLabel = badge.textContent === "Claude Code" ? "Claude" : badge.textContent;
      const b = el("button", "tab" + (id === active ? " on" : ""));
      b.type = "button";
      b.classList.toggle("unseen", unseen.has(id));
      b.dataset.id = id;
      b.id = "agent-tab-" + id;
      b.tabIndex = id === active ? 0 : -1;
      tile.el.id = "agent-panel-" + id;
      if (mode === "tabs") {
        b.setAttribute("aria-controls", tile.el.id);
        tile.el.setAttribute("role", "tabpanel");
        tile.el.setAttribute("aria-labelledby", b.id);
      }
      b.title = name + " — " + engine + "\n" + t("tabs.moveHint"); // nom complet : il peut être coupé dans l'onglet
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", id === active ? "true" : "false");
      b.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
      const tileStyle = getComputedStyle(tile.el);
      b.style.setProperty("--role", tileStyle.getPropertyValue("--role"));
      b.style.setProperty("--engine", tileStyle.getPropertyValue("--engine"));
      const dot = el("span", "dot " + (tile.state || ""));
      dot.title = statusText(tile.state);
      b.append(dot, el("span", "tab-name", name), el("span", "tab-engine", engineLabel));
      if (waiting(tile)) {
        const w = el("span", "tab-wait", "⚠");
        w.title = t("tabs.waiting");
        b.append(w);
      }
      b.setAttribute("aria-label", [name, engine, statusText(tile.state), unseen.has(id) ? t("tabs.new") : "", waiting(tile) ? t("tabs.waiting") : ""].filter(Boolean).join(", "));
      b.onclick = (e) => { if (!(skipClick && e.detail)) select(id); }; // detail 0 = clavier
      b.onpointerdown = (e) => press(e, id, b);
      b.onkeydown = (e) => moveByKey(e, id);
      bar.append(b);
    }
    fitGrid();
    if (focused) [...bar.children].find((b) => b.dataset.id === focused)?.focus();
  }

  // ---------- glisser un onglet ----------
  function press(event, id, button) {
    skipClick = false;
    if (event.button !== 0 || drag) return;
    drag = { id, button, pointerId: event.pointerId, from: { x: event.clientX, y: event.clientY }, x: event.clientX, y: event.clientY, moved: false, index: -1 };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancelDrag);
    window.addEventListener("blur", cancelDrag);
    window.addEventListener("keydown", onEscape, true);
  }

  function onMove(event) {
    if (event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.moved) {
      if (!projectDir || Math.hypot(drag.x - drag.from.x, drag.y - drag.from.y) < DRAG_START) return;
      drag.moved = true;
      drag.button.setPointerCapture(drag.pointerId);
      drag.button.classList.add("dragging");
      bar.classList.add("reordering");
      bar.append(marker);
    }
    showMarker();
  }

  // Position visée sur la ligne la plus proche du pointeur ; le trait se met sur cette ligne.
  function showMarker() {
    const r = bar.getBoundingClientRect();
    if (drag.x < r.left - DROP_MARGIN || drag.x > r.right + DROP_MARGIN ||
        drag.y < r.top - DROP_MARGIN || drag.y > r.bottom + DROP_MARGIN) {
      drag.index = -1;
      marker.hidden = true;
      return;
    }
    const all = [...bar.querySelectorAll(".tab")], from = all.indexOf(drag.button);
    const { index, next, prev } = tabOrder.dropAt(all.map((b) => b.getBoundingClientRect()), from, drag.x, drag.y);
    drag.index = index;
    const side = all[next] || all[prev];
    marker.hidden = !side || index === from; // lâcher ici ne changerait rien
    if (!marker.hidden) Object.assign(marker.style, {
      left: (all[next] ? side.offsetLeft - 3 : side.offsetLeft + side.offsetWidth + 1) + "px", top: side.offsetTop + "px", height: side.offsetHeight + "px",
    });
  }

  function endDrag(drop) {
    if (!drag) return;
    const { id, button, moved, index } = drag;
    drag = null;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", cancelDrag);
    window.removeEventListener("blur", cancelDrag);
    window.removeEventListener("keydown", onEscape, true);
    if (!moved) { setTimeout(() => renderBar()); return; } // simple clic : il passe d'abord
    skipClick = true;
    button.classList.remove("dragging");
    bar.classList.remove("reordering");
    marker.remove();
    if (drop) moveTab(id, index);
    renderBar(true);
    const tile = tiles.get(active);
    if (tile && mode === "tabs") tile.term.focus();
  }
  function onUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    // Le dernier pointermove peut avoir précédé la sortie de la barre.
    if (drag.moved) {
      drag.x = event.clientX;
      drag.y = event.clientY;
      showMarker();
    }
    endDrag(drag.index >= 0);
  }
  const cancelDrag = () => endDrag(false);
  // Échap annule le glisser et n'arrive pas au terminal (il interromprait l'agent).
  function onEscape(event) {
    if (event.key !== "Escape" || !drag || !drag.moved) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancelDrag();
  }

  function moveByKey(event, id) {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (event.ctrlKey || event.metaKey || event.shiftKey || drag) return;
    if (!event.altKey) {
      if (!step && event.key !== "Home" && event.key !== "End") return;
      event.preventDefault();
      const list = shownTiles();
      const i = list.findIndex(([k]) => k === id);
      if (i < 0) return;
      const to = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : (i + step + list.length) % list.length;
      select(list[to][0], false);
      bar.querySelector('[aria-selected="true"]')?.focus();
      return;
    }
    if (!step) return;
    event.preventDefault();
    const list = shownTiles();
    const to = list.findIndex(([k]) => k === id) + step;
    if (to < 0 || to >= list.length) return;
    moveTab(id, to);
    renderBar(true); // le focus reste sur l'onglet déplacé
  }

  // La barre prend autant de lignes qu'il faut ; la grille garde le reste, puis chaque terminal se remesure (ResizeObserver de app.js).
  const fitGrid = () => grid.style.setProperty("--tabs-h", bar.offsetHeight + "px");
  new ResizeObserver(() => requestAnimationFrame(fitGrid)).observe(bar);

  // ---------- vue ----------
  // Une annonce de fenêtre ne vaut pas une demande de focus.
  function sync(focus = false) {
    rememberNew();
    const list = shownTiles();
    const ids = new Set(list.map(([id]) => id));
    if (drag && !ids.has(drag.id)) cancelDrag();
    const fresh = known ? list.filter(([id]) => !known.has(id)) : [];
    known = new Set(tiles.keys());
    for (const id of unseen) if (!known.has(id)) unseen.delete(id);
    if (fresh.length) {
      $("tabs-status").textContent = t("tabs.opened", { names: fresh.map(([, tile]) => tile.name).join(", ") });
      if (mode === "tabs") for (const [id] of fresh) unseen.add(id);
    }
    if (mode !== "tabs") { renderBar(true); return; }
    const want = ids.has(active) ? active : (list[0] || [null])[0];
    if (want !== active || !tiles.get(want)?.el.classList.contains("tab-on")) select(want, focus);
    else renderBar();
  }

  function setMode(m) {
    cancelDrag();
    const next = m === "tabs" ? "tabs" : "grid";
    const changed = next !== mode;
    const target = wanted;
    wanted = null;
    mode = next;
    iconLabel(toggle, mode === "tabs" ? "▭" : "▦", t("view.label", { mode: t("view." + mode) }));
    toggle.setAttribute("aria-pressed", mode === "tabs" ? "true" : "false");
    $("arrange").classList.toggle("in-tabs", mode === "tabs");
    grid.classList.toggle("tabs-mode", mode === "tabs");
    for (const tile of tiles.values()) tile.relabel(); // l'infobulle de ⤢ dépend de la vue
    signature = "";
    if (mode === "tabs") {
      if (changed) active = target;
      sync(!!target);
      return;
    }
    for (const [id, tile] of tiles) {
      tile.el.classList.remove("tab-on");
      tile.el.removeAttribute("role");
      tile.el.removeAttribute("aria-labelledby");
      requestAnimationFrame(() => sendSize(id));
    }
    bar.hidden = true;
    document.dispatchEvent(new Event("squad:view")); // la grille se replace
    if (tiles.has(target)) tiles.get(target).term.focus();
  }

  function switchMode(id) {
    wanted = id;
    api.set("viewMode", mode === "tabs" ? "grid" : "tabs").catch((e) => { wanted = null; showError(e); });
  }

  // Bouton ⤢ d'une fenêtre (app.js) : tuiles -> onglet de cette fenêtre, onglets -> tuiles.
  window.toggleTabs = switchMode;
  toggle.onclick = () => switchMode(null);
  document.addEventListener("squad:view", () => sync());
  document.addEventListener("squad:lang", () => setMode(mode));
  document.addEventListener("squad:focus-agent", (e) => { if (mode === "tabs" && tiles.has(e.detail)) select(e.detail); });
  // Agent retiré de l'équipe (✕) : sa place est oubliée. Arrêt, pause et relance la gardent.
  document.addEventListener("squad:agent-removed", (e) => {
    const { dir, name } = e.detail;
    if (dir) saveOrder(dir, readOrder(dir).filter((n) => n !== name));
  });

  api.get().then((p) => setMode(p.viewMode)).catch(showError);
  api.onChange((p) => { if (p.viewMode !== mode) setMode(p.viewMode); });
})();
