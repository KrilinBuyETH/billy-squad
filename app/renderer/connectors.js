// Écran « Connecteurs » : activer des outils (MCP) projet par projet.
"use strict";

(() => {
  const api = window.squad && window.squad.connectors;
  if (!api) return;

  const panel = $("connectors");

  const refresh = projectPanel("connectors", async dir => {
    const list = await api.list(dir);
    let gone = [];
    try { gone = await api.removed(); } catch { /* historique facultatif */ }
    return { list, gone };
  }, render);

  function render({ list, gone }, dir, toggle) {
    const box = $("connectors-list");
    box.textContent = "";
    for (const c of list) {
      const row = el("div", "skill");
      const check = el("input");
      check.type = "checkbox";
      check.checked = c.on;
      check.setAttribute("aria-label", c.label);
      check.disabled = !dir;
      check.onchange = () => toggle(check, () => api.toggle(dir, c.id, check.checked));

      const text = el("div", "skill-text");
      text.append(el("b", "", c.label), el("div", "muted", c.desc));

      const link = el("a", "btn", t("connectors.learnMore"));
      link.href = c.url;
      link.target = "_blank";
      const del = el("button", "btn", t("connectors.remove"));
      del.onclick = async () => {
        if (!(await confirmStop(t("common.confirmDelete", { name: c.label }), t("connectors.remove")))) return;
        $("error").hidden = true;
        try { await window.squad.catalog.remove("mcp", c.id); } catch (e) { showError(e); }
        await refresh();
      };
      row.append(check, text, link, del);
      box.append(row);
    }
    renderRemoved(gone);
  }

  function renderRemoved(gone) {
    const box = $("connectors-removed");
    if (!box) return;
    box.textContent = "";
    if (!gone.length) return;
    box.append(el("div", "muted", t("connectors.removedTitle")));
    for (const c of gone) {
      const row = el("div", "skill");
      const text = el("div", "skill-text");
      text.append(el("b", "", c.label), el("div", "muted", c.desc));
      const back = el("button", "btn", t("connectors.restore"));
      back.onclick = async () => { try { await api.restore(c.id); } catch (e) { showError(e); } await refresh(); };
      row.append(text, back);
      box.append(row);
    }
  }

  $("connectors-btn").hidden = false;
  $("connectors-btn").onclick = async () => {
    panel.hidden = false;
    await refresh();
  };
  $("connectors-close").onclick = () => { panel.hidden = true; };
})();
