// Écran « Liens » : dépôts GitHub de référence, communs à tous les projets (ajouter, modifier, supprimer).
"use strict";

(() => {
  const api = window.squad && window.squad.links;
  if (!api) return;

  const panel = $("links");
  const form = $("link-form");
  const list = $("links-list");
  const note = (text) => { $("links-note").textContent = text; };
  let editing = null; // identifiant du lien modifié

  const safely = (action) => async () => {
    $("error").hidden = true;
    note("");
    try { await action(); } catch (e) { showError(e); }
  };

  function reset() {
    form.reset();
    editing = null;
    $("link-submit").textContent = t("links.add");
    $("link-cancel").hidden = true;
  }

  function startEdit(item) {
    $("link-url").value = item.url;
    $("link-title").value = item.title;
    $("link-note").value = item.note || "";
    editing = item.id;
    $("link-submit").textContent = t("links.save");
    $("link-cancel").hidden = false;
    $("link-url").focus();
  }

  async function draw() {
    const items = await api.list();
    list.replaceChildren();
    if (!items.length) list.append(el("p", "muted", t("links.empty")));
    for (const item of items) {
      const row = el("div", "skill");
      const text = el("div", "skill-text");
      const title = el("div");
      title.append(el("b", "", item.title));
      text.append(title, el("div", "muted", item.url));
      if (item.note) text.append(el("div", "", item.note));
      const actions = el("div", "skill-actions");
      const edit = el("button", "btn small", t("links.edit"));
      edit.onclick = () => startEdit(item);
      const del = el("button", "btn small", t("links.delete"));
      del.onclick = safely(async () => {
        if (!(await confirmStop(t("common.confirmDelete", { name: item.title }), t("links.delete")))) return;
        await api.remove(item.id);
        if (editing === item.id) reset();
        note(t("links.deleted"));
        await draw();
        if (!panel.hidden && document.activeElement === document.body) $("link-url").focus();
      });
      actions.append(edit, del);
      row.append(el("span"), text, actions);
      list.append(row);
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    safely(async () => {
      const value = { url: $("link-url").value, title: $("link-title").value, note: $("link-note").value };
      if (editing) await api.update(editing, value);
      else await api.add(value);
      note(t("links.saved"));
      reset();
      await draw();
    })();
  };
  $("link-cancel").onclick = () => { reset(); note(""); };

  $("links-btn").hidden = false;
  $("links-btn").onclick = safely(async () => {
    panel.hidden = false;
    $("links-title").focus();
    reset();
    note("");
    await draw();
  });
  document.addEventListener("squad:lang", () => {
    $("link-submit").textContent = editing ? t("links.save") : t("links.add");
    if (!panel.hidden) draw().catch(() => {});
  });
  $("links-close").onclick = () => {
    panel.hidden = true;
    const trigger = $("ext-btn");
    (trigger.getClientRects().length ? trigger : $("settings-btn")).focus();
  };
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      $("links-close").click();
    }
  });
})();
