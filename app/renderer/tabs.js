// Vue « Onglets » : une seule fenêtre agent en grand, une barre d'onglets au-dessus.
// Les autres agents continuent de tourner (leurs terminaux restent vivants, seulement masqués).
// Réutilise l'état « .max » de la grille : l'onglet actif est la fenêtre agrandie.
// Signal ⚠ : seulement quand l'écran de l'agent montre une question qui attend le joueur (autorisation, confiance…).
"use strict";

(() => {
  const api = window.squad && window.squad.settings;
  if (!api) return;
  const bar = $("tabbar");
  const toggle = $("view-toggle");
  let mode = "grid";
  let active = null; // id de l'onglet affiché
  let known = new Set(); // ids vus à la dernière mise à jour : détecte une nouvelle fenêtre
  let signature = "";

  const shownTiles = () => [...tiles.entries()].filter(([, t]) => !t.el.hidden);

  // L'attente est détectée par le principal (attention.js) : même règle pour la tuile, l'onglet et la notification.
  const waiting = (tile) => !!tile.waiting;

  function select(id) {
    active = id;
    for (const [k, t] of tiles) t.el.classList.toggle("max", mode === "tabs" && k === id);
    grid.classList.toggle("has-max", mode === "tabs" && !!id);
    renderBar(true);
    const tile = tiles.get(id);
    if (!tile) return;
    // le terminal masqué n'a pas de taille : on le remesure dès qu'il est affiché
    requestAnimationFrame(() => requestAnimationFrame(() => { sendSize(id); if (mode === "tabs") tile.term.focus(); }));
  }

  function renderBar(force) {
    const list = shownTiles();
    const sig = mode + "|" + active + "|" + list.map(([id, t]) => id + ":" + t.state + ":" + (waiting(t) ? 1 : 0) + ":" + t.el.querySelector(".tile-name").textContent).join(",");
    if (!force && sig === signature) return;
    signature = sig;
    bar.hidden = mode !== "tabs" || !list.length;
    grid.classList.toggle("tabs-mode", mode === "tabs");
    bar.textContent = "";
    for (const [id, tile] of list) {
      const name = tile.el.querySelector(".tile-name").textContent;
      const engine = tile.el.querySelector(".badge").textContent;
      const b = el("button", "tab" + (id === active ? " on" : ""));
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", id === active ? "true" : "false");
      b.style.setProperty("--role", getComputedStyle(tile.el).getPropertyValue("--role"));
      const dot = el("span", "dot " + (tile.state || ""));
      dot.title = statusText(tile.state);
      b.append(dot, el("span", "tab-name", name), el("span", "tab-engine", engine));
      if (waiting(tile)) {
        const w = el("span", "tab-wait", "⚠");
        w.title = t("tabs.waiting");
        b.append(w);
        b.setAttribute("aria-label", name + " — " + t("tabs.waiting"));
      }
      b.onclick = () => select(id);
      bar.append(b);
    }
  }

  // Met l'onglet d'accord avec les fenêtres du projet (nouvelle fenêtre = nouvel onglet affiché).
  function sync() {
    const list = shownTiles();
    const ids = new Set(list.map(([id]) => id));
    const fresh = [...ids].filter((id) => !known.has(id));
    known = ids;
    if (mode !== "tabs") { renderBar(true); return; }
    const want = fresh.length ? fresh[fresh.length - 1] : ids.has(active) ? active : (list[0] || [null])[0];
    if (want !== active || !tiles.get(want)?.el.classList.contains("max")) select(want);
    else renderBar();
  }

  function setMode(m) {
    mode = m === "tabs" ? "tabs" : "grid";
    iconLabel(toggle, mode === "tabs" ? "▭" : "▦", t("view.label", { mode: t("view." + mode) }));
    toggle.setAttribute("aria-pressed", mode === "tabs" ? "true" : "false");
    $("arrange").classList.toggle("in-tabs", mode === "tabs");
    if (mode === "tabs") { active = null; sync(); return; }
    for (const [id, tl] of tiles) { tl.el.classList.remove("max"); requestAnimationFrame(() => sendSize(id)); }
    grid.classList.remove("has-max", "tabs-mode");
    bar.hidden = true;
    signature = "";
    document.dispatchEvent(new Event("squad:view")); // la grille se replace
  }

  toggle.onclick = () => api.set("viewMode", mode === "tabs" ? "grid" : "tabs").catch(showError);
  document.addEventListener("squad:view", sync);
  document.addEventListener("squad:lang", () => setMode(mode));
  document.addEventListener("squad:focus-agent", (e) => { if (mode === "tabs" && tiles.has(e.detail)) select(e.detail); });

  api.get().then((p) => setMode(p.viewMode)).catch(showError);
  api.onChange((p) => { if (p.viewMode !== mode) setMode(p.viewMode); });
})();
