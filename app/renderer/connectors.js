// Écran « Connecteurs » : activer des outils (MCP) projet par projet.
"use strict";

(() => {
  const api = window.squad && window.squad.connectors;
  if (!api) return;

  const panel = $("connectors");

  function render(list) {
    const box = $("connectors-list");
    box.textContent = "";
    for (const c of list) {
      const row = el("div", "skill");
      const check = el("input");
      check.type = "checkbox";
      check.checked = c.on;
      check.setAttribute("aria-label", c.label);
      check.disabled = !projectDir;
      check.onchange = async () => {
        $("error").hidden = true;
        try { await api.toggle(projectDir, c.id, check.checked); } catch (e) { showError(e); }
        await refresh();
      };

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
  }

  async function renderRemoved() {
    const box = $("connectors-removed");
    if (!box) return;
    box.textContent = "";
    let gone = [];
    try { gone = await api.removed(); } catch (e) { return; }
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

  async function refresh() {
    try { render(await api.list(projectDir)); } catch (e) { showError(e); }
    await renderRemoved();
  }

  $("connectors-btn").hidden = false;
  $("connectors-btn").onclick = async () => {
    $("connectors-project").textContent = shown(projectDir) || t("connectors.noFolder");
    panel.hidden = false;
    await refresh();
  };
  document.addEventListener("squad:lang", () => { if (!panel.hidden) { $("connectors-project").textContent = shown(projectDir) || t("connectors.noFolder"); refresh(); } });
  // un projet créé ou choisi pendant que le panneau est ouvert : liste et titre suivent
  let shownDir = projectDir;
  document.addEventListener("squad:view", () => {
    if (panel.hidden || projectDir === shownDir) return;
    shownDir = projectDir;
    $("connectors-project").textContent = shown(projectDir) || t("connectors.noFolder");
    refresh();
  });
  $("connectors-btn").addEventListener("click", () => { shownDir = projectDir; });
  $("connectors-close").onclick = () => { panel.hidden = true; };
})();
