// Écran « Assets » : ma bibliothèque (dont dossiers liés) et sources gratuites en ligne sans clé.
"use strict";

(() => {
  const api = window.squad && window.squad.assets;
  if (!api) return;
  const online = window.squad.online;

  const panel = $("assets");
  let mode = "library";
  let turn = 0; // ignore une réponse arrivée après une recherche plus récente

  const note = (text) => { $("assets-note").textContent = text; };
  const safely = (action) => async () => {
    $("error").hidden = true;
    try { await action(); } catch (e) { note(""); showError(e); }
  };
  const button = (label, action, className = "btn small") => {
    const b = el("button", className, label);
    b.onclick = safely(action);
    return b;
  };

  function renderSources(info) {
    const box = $("assets-sources");
    box.textContent = "";
    for (const s of info.sources) {
      const row = el("div", "asset-source");
      const name = button(s.name, () => api.open(s.id), "src");
      name.title = s.path;
      name.append(el("span", "muted", String(s.count)));
      row.append(name);
      if (s.inherited) row.append(el("div", "muted small-text", t("assets.inherited")));
      else if (s.linked) row.append(button(t("assets.unlink"), async () => { renderSources(await api.unlink(s.id)); await search(); }));
      box.append(row);
    }
    const select = $("assets-source");
    const chosen = select.value;
    select.length = 1;
    for (const s of info.sources) select.add(new Option(s.name, s.id));
    select.value = chosen;
    const target = $("assets-collection");
    if (!target.options.length) for (const c of info.collections) target.add(new Option(c, c));
  }

  async function play(row, path) {
    const url = /^https:/.test(path) ? path : await api.fileUrl(path);
    if (!url) return;
    const audio = el("audio");
    audio.controls = true;
    audio.autoplay = true;
    audio.src = url;
    const old = row.querySelector("audio");
    if (old) old.replaceWith(audio); else row.querySelector(".skill-text").append(audio);
  }

  function card(title, detail, licence) {
    const row = el("div", "skill asset");
    const thumb = el("div", "thumb");
    const text = el("div", "skill-text");
    const head = el("div");
    head.append(el("b", "", title), el("span", !licence || licence === "?" ? "warn" : "muted", t("assets.license", { license: licence || "?" })));
    text.append(head, el("div", "muted small-text", detail));
    const actions = el("div", "actions");
    row.append(thumb, text, actions);
    return { row, thumb, actions };
  }

  function image(thumb, url) {
    const img = el("img");
    img.loading = "lazy";
    img.src = url;
    thumb.append(img);
  }

  function libraryRow(r) {
    const c = card(r.path, r.sourceName + " · " + r.kind + " · " + t("assets.size", { size: Math.max(1, Math.round(r.size / 1024)) }) + (r.source ? " · " + r.source : ""), r.licence);
    if (r.kind === "image") api.fileUrl(r.full).then((url) => { if (url) image(c.thumb, url); }).catch(() => {});
    if (r.kind === "audio") c.actions.append(button("▶", () => play(c.row, r.full)));
    const copy = button(t("assets.copy"), async () => {
      const done = await api.copy(projectDir, r.full);
      note(t(done.licence === "?" ? "assets.copiedUnknown" : "assets.copiedKnown", { file: done.file }));
    });
    copy.disabled = !projectDir || !api.copy;
    c.actions.append(copy, button(t("assets.viewFile"), () => api.reveal(r.full)));
    return c.row;
  }

  function onlineRow(source, r) {
    const c = card(r.title, r.sub || "", r.licence);
    if (r.thumb) image(c.thumb, r.thumb);
    if (r.icon) c.thumb.classList.add("icon");
    const add = button(t("assets.add"), async () => {
      add.disabled = true;
      note(t("assets.downloading", { title: r.title }));
      try {
        await online.add({ source, key: r.key });
        add.textContent = t("assets.added");
        note(t("assets.addedToLibrary"));
      } catch (e) { add.disabled = false; throw e; }
    });
    c.actions.append(add);
    if (r.page) {
      const link = el("a", "btn small", t("assets.page"));
      link.href = r.page;
      link.target = "_blank";
      c.actions.append(link);
    }
    return c.row;
  }

  async function search() {
    const mine = ++turn;
    const q = $("assets-search").value;
    const source = $("assets-online-source").value;
    note(t("assets.searching"));
    const result = mode === "library"
      ? await api.search({ q, kind: $("assets-kind").value, source: $("assets-source").value })
      : await online.search({ source, q });
    if (mine !== turn) return;
    const rows = mode === "library" ? result.rows : result;
    const list = $("assets-list");
    list.textContent = "";
    for (const r of rows) list.append(mode === "library" ? libraryRow(r) : onlineRow(source, r));
    if (!rows.length) {
      if (mode !== "library") {
        list.append(el("p", "muted", t("assets.noMatches")));
      } else if (q.trim() || $("assets-kind").value || $("assets-source").value) {
        list.append(el("p", "muted", t("assets.filteredEmpty")), button(t("assets.clearFilters"), () => {
          for (const id of ["assets-search", "assets-kind", "assets-source"]) $(id).value = "";
          return search();
        }));
      } else {
        list.append(el("p", "muted", t("assets.emptyLibrary")),
          button(t("assets.importFiles"), () => $("assets-import-files").click()));
      }
    }
    note(mode === "library" && result.total > rows.length ? t("assets.limit", { shown: rows.length, total: result.total }) : "");
  }

  function setMode(next) {
    mode = next;
    for (const node of panel.querySelectorAll("[data-mode]")) node.hidden = node.dataset.mode !== mode;
    $("tab-library").classList.toggle("primary", mode === "library");
    $("tab-online").classList.toggle("primary", mode === "online");
    $("assets-list").textContent = "";
    return search();
  }

  $("assets-btn").hidden = false;
  $("assets-btn").onclick = safely(async () => {
    panel.hidden = false;
    note(t("assets.loading"));
    renderSources(await api.info());
    await setMode(mode);
  });
  // changement de langue : relance la recherche et redessine les lignes si l'écran est ouvert
  document.addEventListener("squad:lang", () => {
    if (panel.hidden) return;
    api.info().then(renderSources).then(search).catch(() => {});
  });
  $("assets-close").onclick = () => { panel.hidden = true; };
  $("tab-library").onclick = safely(() => setMode("library"));
  $("tab-online").onclick = safely(() => setMode("online"));
  $("tab-online").hidden = !online;
  $("assets-search").onkeydown = (e) => { if (e.key === "Enter") safely(search)(); };
  $("assets-go").onclick = safely(search);
  for (const id of ["assets-kind", "assets-source", "assets-online-source"]) $(id).onchange = safely(search);
  $("assets-rescan").onclick = safely(async () => { note(t("assets.scanning")); renderSources(await api.rescan()); await search(); });
  $("assets-link").onclick = safely(async () => {
    const dir = await api.chooseDir();
    if (!dir) return;
    note(t("assets.linking"));
    renderSources(await api.link({ dir, name: "", collection: $("assets-collection").value }));
    await search();
  });
  const importer = (folder) => safely(async () => {
    const done = await api.import($("assets-collection").value, folder);
    if (done.link) { // gros dossier : l'utilisateur a préféré le lier
      renderSources(await api.link({ dir: done.link, name: "", collection: $("assets-collection").value }));
    } else renderSources(await api.info());
    await search();
    if (done.errors && done.errors.length) showError(done.errors.join(" ; "));
  });
  $("assets-import-files").onclick = importer(false);
  $("assets-import-folder").onclick = importer(true);
})();
