// Barre du haut regroupée : Équipe · Outils (fenêtre à onglets : Connecteurs, Catalogue, Services) · Extensions (menu : Skills, Assets, Liens, Comptes) · Aide.
// Les boutons d'origine et leurs écrans ne changent pas : ce fichier ne fait que les regrouper.
// Le joueur masque/affiche chaque entrée dans Paramètres (préférence menuHidden).
"use strict";

(() => {
  const api = window.squad && window.squad.settings;
  if (!api) return;

  // id de préférence -> bouton d'origine, libellé (clé i18n)
  const ENTRIES = [
    { id: "team", btn: "roles-btn", label: "header.team" },
    { id: "tools", btn: "tools-btn", label: "header.tools" },
    { id: "extensions", btn: "ext-btn", label: "header.extensions" },
    { id: "help", btn: "help-btn", label: "guide.help" },
    { id: "connectors", btn: "connectors-btn", label: "header.connectors", sub: "tools" },
    { id: "catalog", btn: "catalog-btn", label: "header.catalog", sub: "tools" },
    { id: "services", btn: "services-btn", label: "header.services", sub: "tools" },
    { id: "skills", btn: "skills-btn", label: "header.skills", sub: "extensions" },
    { id: "assets", btn: "assets-btn", label: "header.assets", sub: "extensions" },
    { id: "links", btn: "links-btn", label: "header.links", sub: "extensions" },
    { id: "accounts", btn: "accounts-btn", label: "header.accounts", sub: "extensions" },
  ];
  const TOOLS = ["connectors", "catalog", "services"];
  const EXT = ["skills", "assets", "links", "accounts"];
  let hiddenIds = [];
  const entry = (id) => ENTRIES.find((e) => e.id === id);
  const btn = (id) => $(entry(id).btn);
  const off = (id) => hiddenIds.includes(id);
  // un bouton d'origine « disponible » = son script ne l'a pas masqué (ex. skills débranché)
  const available = (id) => !btn(id).hidden;

  // ----- Outils : fenêtre à onglets -----
  const strip = $("tools-tabs");
  const panelOf = (id) => $(id);
  function drawTools() {
    const open = TOOLS.find((id) => !panelOf(id).hidden);
    document.body.classList.toggle("tools-open", !!open);
    strip.hidden = !open;
    strip.textContent = "";
    if (!open) return;
    strip.append(el("b", "tools-title", t("tools.title")));
    for (const id of TOOLS.filter((x) => !off(x) && available(x))) {
      const b = el("button", "tab" + (id === open ? " on" : ""), t(entry(id).label).replace(/^\S+\s/, ""));
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", id === open ? "true" : "false");
      b.onclick = () => btn(id).click();
      strip.append(b);
    }
  }
  const watcher = new MutationObserver(drawTools);
  // Un seul propriétaire de la visibilité : si un autre script (re)montre ou cache un bouton d'origine plus tard, on recalcule.
  const original = new MutationObserver(() => apply());
  for (const e of ENTRIES) if (e.sub) original.observe($(e.btn), { attributes: true, attributeFilter: ["hidden"] });
  for (const id of TOOLS) watcher.observe(panelOf(id), { attributes: true, attributeFilter: ["hidden"] });

  $("tools-btn").onclick = () => {
    const first = TOOLS.find((id) => !off(id) && available(id));
    if (first) btn(first).click();
  };

  // Les panneaux recouvrent le contenu de main, pas la barre du haut ni les projets.
  const behind = ["grid", "tabbar", "empty", "guide-chief"].map($);
  const panels = [...document.querySelectorAll("main > .panel")];
  const syncPanels = () => {
    const covered = panels.some(panel => !panel.hidden);
    for (const node of behind) node.inert = covered;
  };
  const visibility = new MutationObserver(syncPanels);
  for (const panel of panels) visibility.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  syncPanels();

  // ----- Extensions : menu déroulant -----
  const menu = $("ext-menu");
  const closeMenu = () => { menu.hidden = true; $("ext-btn").setAttribute("aria-expanded", "false"); };
  $("ext-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    $("ext-btn").setAttribute("aria-expanded", menu.hidden ? "false" : "true");
  });
  menu.addEventListener("click", closeMenu);
  document.addEventListener("click", (e) => { if (!menu.hidden && !e.target.closest("#ext-dd")) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { closeMenu(); $("ext-btn").focus(); } });

  // ----- Préférence : afficher / masquer -----
  function apply() {
    for (const e of ENTRIES) $(e.btn).classList.toggle("pref-off", off(e.id));
    const toolsAny = TOOLS.some((id) => !off(id) && available(id));
    const extAny = EXT.some((id) => !off(id) && available(id));
    $("tools-btn").hidden = !toolsAny;
    $("tools-btn").classList.toggle("pref-off", off("tools") || !toolsAny);
    $("ext-btn").classList.toggle("pref-off", off("extensions") || !extAny);
    drawTools();
  }

  function drawSettings() {
    const box = $("set-menu");
    if (!box) return;
    box.textContent = "";
    for (const e of ENTRIES) {
      if (e.id === "skills" && !available(e.id)) continue;
      const label = el("label", "settings-check" + (e.sub ? " sub" : ""));
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = !off(e.id);
      cb.onchange = () => {
        const next = cb.checked ? hiddenIds.filter((x) => x !== e.id) : [...hiddenIds, e.id];
        api.set("menuHidden", next).catch(showError);
      };
      label.append(cb, el("span", "", " " + t(e.label).replace(/ ▾$/, "")));
      box.append(label);
    }
  }

  const take = (p) => { hiddenIds = p.menuHidden || []; apply(); drawSettings(); };
  api.get().then(take).catch(showError);
  api.onChange(take);
  document.addEventListener("squad:lang", () => { drawSettings(); drawTools(); });
  document.addEventListener("squad:ready", apply);
  document.addEventListener("squad:view", apply);
})();
