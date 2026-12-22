// Menu de gauche : projets connus, pastille « agents ouverts », reprise en un clic.
"use strict";

(() => {
  const api = window.squad && window.squad.projects;
  if (!api) return; // le principal ne l'expose pas encore : le menu reste caché

  let known = [];
  let filter = ""; // recherche dans la liste (visible si plus de 8 projets)
  let menuFor = ""; // projet dont le menu ⋯ est ouvert (un seul à la fois)
  let closedFor = ""; // projet dont le menu vient de se fermer (pour rendre le focus à son ⋯)
  let focusAfter = ""; // "first" : première entrée du menu ; "more" : bouton ⋯ du menu qui vient de se fermer
  let showArchived = false; // section « Archivés » dépliée
  const FILTER_MIN = 8;
  let renaming = false; // un champ de renommage est ouvert : le clic sur la ligne ne le ferme pas
  const key = (dir) => String(dir || "").toLowerCase();

  function render() {
    renaming = false;
    projectInfo.clear();
    for (const p of known) projectInfo.set(key(p.dir), p);
    const box = $("project-list");
    box.textContent = "";
    const live = known.filter((p) => !p.archived);
    const archived = known.filter((p) => p.archived);
    const search = $("project-filter");
    search.hidden = live.length <= FILTER_MIN;
    const needle = search.hidden ? "" : filter.trim().toLowerCase();
    const matches = live.filter((x) => !needle || String(x.name || x.dir).toLowerCase().includes(needle));
    if (needle && !matches.length) {
      const clear = el("button", "btn small", t("projects.clearSearch"));
      clear.onclick = () => { filter = search.value = ""; render(); search.focus(); };
      box.append(el("p", "muted", t("projects.noMatches")), clear);
    }
    for (const p of matches) {
      const open = Array.isArray(p.openAgents) ? p.openAgents.length : p.openAgents || 0;
      const mine = [...tiles.values()].filter((t) => key(t.dir) === key(p.dir));
      const paused = mine.filter((t) => t.state === "paused").length;
      const running = mine.filter((t) => t.state === "starting" || t.state === "ready").length;
      const members = (p.members || []).filter((m) => !m.archived);
      const row = el("div", "project" + (key(p.dir) === key(projectDir) ? " selected" : ""));
      const pick = el("button", "project-pick");
      pick.title = p.noFolder ? "" : p.dir;
      const name = el("span", "project-name", p.name || p.dir);
      name.title = p.original && p.original !== p.name ? t("projects.originalName", { name: p.original }) : "";
      if (open) name.prepend(el("span", "dot", "● "));
      if (mine.some((x) => x.waiting)) { const w = el("span", "dot wait", "⚠ "); w.title = t("tile.waiting"); name.prepend(w); }
      const date = p.lastUsed ? new Date(p.lastUsed).toLocaleString(currentLanguage(), { dateStyle: "short", timeStyle: "short" }) : "";
      const note = p.exists === false ? t("projects.missingFolder") : paused && !running ? t("projects.paused") : open ? t("projects.openAgents", { count: open }) : date;
      pick.append(name);
      if (p.noFolder) pick.append(el("span", "badge", t("projects.folderless")));
      if (p.label) pick.append(el("span", "muted", (p.icone ? p.icone + " " : "") + p.label));
      pick.append(el("span", "muted", note));
      pick.disabled = p.exists === false;
      pick.onclick = () => { if (!renaming) setProject(p.dir); };
      row.append(pick);
      // renommer : affichage seulement (le dossier et les données ne changent pas)
      const more = el("button", "btn small", "⋯");
      more.title = t("projects.menu");
      more.setAttribute("aria-haspopup", "true");
      more.setAttribute("aria-expanded", menuFor === key(p.dir) ? "true" : "false");
      more.dataset.more = key(p.dir);
      more.onclick = () => { menuFor = menuFor === key(p.dir) ? "" : key(p.dir); focusAfter = menuFor ? "first" : "more"; closedFor = menuFor ? "" : key(p.dir); render(); };
      const startRename = () => {
        renaming = true;
        const input = el("input");
        input.className = "project-rename";
        input.value = p.alias || "";
        input.placeholder = p.original || p.name || "";
        input.maxLength = 60;
        input.onkeydown = (e) => {
          if (e.key === "Enter") { e.preventDefault(); input.onblur = null; guarded(async () => { await api.rename(p.dir, input.value); await refresh(); }); }
          else if (e.key === "Escape") { e.preventDefault(); input.onblur = null; render(); }
        };
        input.onblur = () => render();
        name.replaceWith(input);
        input.focus();
        input.select();
      };
      // double-clic : le second appui ouvre le champ (le premier clic a déjà refait la liste)
      name.onmousedown = (e) => { if (e.detail === 2) { e.preventDefault(); startRename(); } };
      row.append(more);
      if (menuFor === key(p.dir)) row.append(projectMenu(p, members, startRename));
      if (p.exists === false) {
        // dossier disparu : seul « Masquer » est proposé directement (la mémoire de l'équipe reste)
      } else if (!members.length) {
        if (!open) {
          const choose = el("button", "btn small", t("projects.open"));
          choose.onclick = () => setProject(p.dir);
          row.append(choose);
        }
      } else if (members.length > open) {
        const resume = el("button", "btn small", t("projects.resume"));
        resume.title = members.map((m) => "@" + m.name + " (" + m.engine + ")" + (m.resumable ? "" : t("projects.freshStart"))).join("\n");
        resume.disabled = opening;
        resume.onclick = () => guarded(async () => {
          setProject(p.dir);
          // les cases sont créées par agents.onChange, qui ajuste aussi leur taille
          const { errors } = await api.resume(p.dir, { cols: 80, rows: 24 });
          if (errors && errors.length) showError(errors.join(" ; "));
          await refresh();
        });
        row.append(resume);
      }
      const actions = el("div", "project-actions");
      actions.append(...projectButtons(p.dir, running, paused));
      if (actions.children.length) row.append(actions);
      box.append(row);
    }
    const chats = archivedChats();
    // focus après un nouveau rendu : menu ouvert -> première entrée ; menu fermé par Échap -> bouton ⋯
    if (focusAfter === "first") { const f = box.querySelector(".project-menu button"); if (f) f.focus(); }
    else if (focusAfter === "more") { const m = [...box.querySelectorAll("[data-more]")].find((x) => x.dataset.more === closedFor); if (m) m.focus(); }
    focusAfter = "";
    if (!live.length && !archived.length && !chats.length) box.append(el("p", "muted", t("projects.empty")));
    if (archived.length || chats.length) box.append(archivedSection(archived, chats));
  }

  // Menu ⋯ d'un projet : Renommer, Archiver une conversation, Archiver, Masquer, Oublier (avec confirmation).
  function projectMenu(p, members, startRename) {
    const menu = el("div", "project-menu");
    menu.setAttribute("role", "menu");
    menu.onkeydown = (e) => { // flèches entre les entrées
      const items = [...menu.querySelectorAll("button")];
      const i = items.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
      if (e.key === "ArrowDown") go(i + 1);
      else if (e.key === "ArrowUp") go(i - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(items.length - 1);
    };
    const item = (label, run, danger) => {
      const b = el("button", "btn small" + (danger ? " danger" : ""), label);
      b.onclick = () => { menuFor = ""; run(); };
      menu.append(b);
    };
    item(t("projects.rename"), startRename);
    for (const m of members) item(t("projects.archiveChat", { name: m.name }), () => guarded(async () => { await api.archiveMember(p.dir, m.name, true); await refresh(); }));
    item(t("projects.archive"), () => guarded(async () => { await api.archive(p.dir); if (key(projectDir) === key(p.dir)) setProject(null); await refresh(); }));
    item(t("projects.hide"), () => guarded(async () => { await api.hide(p.dir); await refresh(); }));
    item(t("projects.forget"), async () => {
      if (!(await confirmStop(t("projects.confirmForget", { name: p.name }), t("projects.forget")))) return;
      guarded(async () => { await api.forget(p.dir); await refresh(); });
    }, true);
    return menu;
  }

  // Section repliable « Archivés (n) » : projets archivés et conversations archivées, avec Restaurer.
  function archivedSection(archived, chats) {
    const wrap = el("div", "project-archived");
    const head = el("button", "btn small", (showArchived ? "▾ " : "▸ ") + t("projects.archivedTitle", { count: archived.length + chats.length }));
    head.setAttribute("aria-expanded", showArchived ? "true" : "false");
    head.onclick = () => { showArchived = !showArchived; render(); };
    wrap.append(head);
    if (!showArchived) return wrap;
    for (const p of archived) {
      const row = el("div", "project archived");
      row.append(el("span", "project-name", p.name || p.dir));
      const back = el("button", "btn small", t("projects.restore"));
      back.onclick = () => guarded(async () => { await api.restore(p.dir); await refresh(); });
      row.append(back);
      wrap.append(row);
    }
    for (const { p, m } of chats) {
      const row = el("div", "project archived");
      row.append(el("span", "project-name", "@" + m.name + " · " + (p.name || p.dir)));
      const back = el("button", "btn small", t("projects.restore"));
      back.onclick = () => guarded(async () => { await api.archiveMember(p.dir, m.name, false); await refresh(); });
      row.append(back);
      wrap.append(row);
    }
    return wrap;
  }

  // Conversations archivées de projets visibles : restaurables aussi
  function archivedChats() {
    const out = [];
    for (const p of known.filter((x) => !x.archived)) for (const m of p.members || []) if (m.archived) out.push({ p, m });
    return out;
  }

  async function refresh() {
    known = await api.list(); // déjà triés, le plus récent en premier
    render();
  }

  $("sidebar").hidden = false;
  $("project-new").onclick = () => guarded(async () => {
    const project = await api.create();
    if (project) { setProject(project.dir); if (window.openCatalogPicker) window.openCatalogPicker(project.dir).catch(showError); }
    await refresh();
  });
  const box = $("nofolder-box"), form = $("nofolder-form");
  if (api.createNoFolder) {
    $("project-nofolder").hidden = false;
    $("project-nofolder").onclick = () => { form.reset(); box.showModal(); $("nofolder-name").focus(); };
    $("nofolder-cancel").onclick = () => box.close();
    form.onsubmit = (event) => {
      event.preventDefault();
      const name = $("nofolder-name").value.trim();
      box.close();
      guarded(async () => {
        const project = await api.createNoFolder(name);
        if (project) { projectInfo.set(key(project.dir), project); setProject(project.dir); }
        await refresh();
      });
    };
  }
  $("project-filter").oninput = (e) => { filter = e.target.value; render(); };
  // Échap ou clic en dehors : le menu ⋯ se ferme (Échap rend le focus au bouton ⋯)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !menuFor || $("confirm").open) return;
    closedFor = menuFor; menuFor = ""; focusAfter = "more"; render();
  });
  document.addEventListener("click", (e) => {
    if (!menuFor || e.target.closest(".project-menu") || e.target.closest("[data-more]")) return;
    menuFor = ""; render();
  });
  document.addEventListener("squad:view", render);
  api.onChange((list) => { known = list; render(); });
  refresh().catch(showError);
})();
