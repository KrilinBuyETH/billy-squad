// Écran « Catalogue » (skills + MCP) et fenêtre de choix à la création d'un projet.
"use strict";

(() => {
  const api = window.squad && window.squad.catalog;
  if (!api) return; // le principal ne l'expose pas encore : le bouton reste caché

  const panel = $("catalog");
  const kindName = (kind) => (kind === "mcp" ? t("catalog.mcp") : t("catalog.skill"));
  let items = [];
  let budget = null;
  $("catalog-btn").hidden = false;

  const safely = (action) => async () => {
    $("error").hidden = true;
    try { await action(); } catch (e) { showError(e); await refresh().catch(showError); }
  };

  async function refresh() {
    const role = $("catalog-role").value || undefined;
    items = await api.list(projectDir || "", role);
    budget = null;
    if (projectDir && role && api.budget) { try { budget = await api.budget(projectDir, role); } catch { budget = null; } }
    render();
  }

  function row(item) {
    const r = el("div", "skill");
    const check = el("input");
    check.type = "checkbox";
    check.checked = item.state === "on";
    check.setAttribute("aria-label", item.label);
    check.disabled = !projectDir || item.state === "pending" || item.state === "missing";
    check.title = item.state === "pending" ? t("catalog.approvalRequired") : item.state === "missing" ? t("catalog.reviewRequired") : t("catalog.active");
    check.onchange = safely(async () => {
      items = await api.toggle(projectDir, $("catalog-role").value, item.kind, item.id, check.checked);
      await refresh();
    });
    const text = el("div", "skill-text");
    const title = el("div");
    title.append(el("b", "", item.label), el("span", "muted", " · " + kindName(item.kind) + (item.builtin ? t("catalog.builtin") : t("catalog.custom"))));
    if (item.state === "pending") title.append(el("span", "warn", t("catalog.pending")));
    if (item.state === "missing") title.append(el("span", "warn", t("catalog.missing")));
    text.append(title, el("div", "muted", item.desc || ""));
    if (item.cmd) text.append(el("div", "warn", t("catalog.program", { cmd: item.cmd })));
    for (const a of item.alerts || []) text.append(el("div", "warn", "⚠ " + a));
    r.append(check, text);
    const acts = el("div", "skill-actions");
    if (item.kind === "mcp" && item.state === "pending") {
      const yes = el("button", "btn primary", t("catalog.approve"));
      yes.onclick = safely(async () => { await api.approveMcp(item.id, true); await refresh(); });
      const no = el("button", "btn", t("catalog.reject"));
      no.onclick = safely(async () => { await api.approveMcp(item.id, false); await refresh(); });
      acts.append(yes, no);
    } else if (item.kind === "mcp" && !item.builtin) {
      const no = el("button", "btn", t("catalog.revoke"));
      no.onclick = safely(async () => { await api.approveMcp(item.id, false); await refresh(); });
      acts.append(no);
    }
    if (api.remove && (item.kind === "mcp" || (!item.builtin && item.source))) {
      const del = el("button", "btn", t("catalog.delete"));
      del.onclick = safely(async () => {
        if (!(await confirmStop(t("common.confirmDelete", { name: item.label }), t("catalog.delete")))) return;
        await api.remove(item.kind, item.id); await refresh();
      });
      acts.append(del);
    }
    if (acts.children.length) r.append(acts);
    return r;
  }

  function render() {
    const list = $("catalog-list");
    list.textContent = "";
    $("catalog-project").textContent = shown(projectDir) || t("catalog.noFolder");
    if (budget && budget.unlisted > 0) {
      list.append(el("div", "warn", t("catalog.budget", { unlisted: budget.unlisted, listed: budget.listed, active: budget.active })));
    }
    for (const i of items) list.append(row(i));
    if (!items.length) list.append(el("p", "muted", t("catalog.empty")));
  }

  $("catalog-btn").onclick = safely(async () => {
    if (!$("catalog-role").options.length) {
      for (const r of roles) $("catalog-role").add(new Option(roleLabel(r), r.id));
      $("catalog-role").value = $("role").value;
    }
    panel.hidden = false;
    await refresh();
  });
  // changement de langue : rafraîchit l'écran Catalogue ouvert (la fenêtre de choix se redessine à l'ouverture)
  document.addEventListener("squad:lang", () => { if (!panel.hidden) refresh().catch(() => {}); });
  $("catalog-close").onclick = () => { panel.hidden = true; };
  $("catalog-role").onchange = safely(refresh);

  const mcpForm = $("catalog-mcp-form"), skillForm = $("catalog-skill-form");
  $("catalog-add-mcp").onclick = () => { skillForm.hidden = true; mcpForm.hidden = false; };
  $("catalog-add-skill").onclick = () => { mcpForm.hidden = true; skillForm.hidden = false; };
  $("cm-cancel").onclick = () => { mcpForm.hidden = true; };
  $("cs-cancel").onclick = () => { skillForm.hidden = true; };
  mcpForm.onsubmit = (e) => {
    e.preventDefault();
    safely(async () => {
      const args = $("cm-args").value.split("\n").map((s) => s.trim()).filter(Boolean);
      await api.addMcp({ label: $("cm-label").value.trim(), desc: $("cm-desc").value.trim(), cmd: $("cm-cmd").value.trim(), args });
      mcpForm.reset(); mcpForm.hidden = true;
      $("catalog-note").textContent = t("catalog.mcpAdded");
      await refresh();
    })();
  };
  skillForm.onsubmit = (e) => {
    e.preventDefault();
    safely(async () => {
      const repo = $("cs-repo").value.trim(), folder = $("cs-folder").value.trim(), commit = $("cs-commit").value.trim();
      if (!repo && !folder) throw new Error(t("catalog.sourceRequired"));
      const src = await api.addSkillSource(folder ? { folder } : commit ? { repo, commit } : { repo });
      $("catalog-note").textContent = t("catalog.sourceAdded");
      const r = folder ? { installed: undefined } : await window.squad.skills.download(src.id);
      skillForm.reset(); skillForm.hidden = true;
      $("catalog-note").textContent = r && r.installed != null ? t("catalog.installed", { count: r.installed }) : t("catalog.downloaded");
      await refresh();
    })();
  };

  // --- fenêtre de choix à la création d'un projet ---
  const box = $("picker-box");
  const defaults = ["chef", "dev", "dev2", "testeur"];
  let pickerDir = null;

  async function drawItems() {
    const ids = [...$("picker-roles").querySelectorAll("input:checked")].map((i) => i.value);
    const box2 = $("picker-items");
    const keep = new Set([...box2.querySelectorAll("input:not(:checked)")].map((i) => i.dataset.key));
    box2.textContent = "";
    if (!ids.length) return;
    const [presets, all] = await Promise.all([api.presets(ids), api.list(pickerDir)]);
    const wanted = new Set();
    for (const id of ids) {
      for (const s of presets[id]?.skills || []) wanted.add("skill:" + s);
      for (const m of presets[id]?.mcp || []) wanted.add("mcp:" + m);
    }
    for (const it of all) {
      const key = it.kind + ":" + it.id;
      if (!wanted.has(key)) continue;
      const lab = el("label");
      const c = el("input");
      c.type = "checkbox"; c.dataset.key = key; c.dataset.kind = it.kind; c.dataset.id = it.id;
      c.checked = !keep.has(key) && it.state !== "pending" && it.state !== "missing";
      c.disabled = it.state === "pending" || it.state === "missing";
      lab.append(c, " " + it.label + " (" + kindName(it.kind) + ")" + (c.disabled ? t("catalog.reviewSuffix") : ""));
      box2.append(lab, el("br"));
    }
  }

  window.openCatalogPicker = async (dir) => {
    if (!dir) return;
    pickerDir = dir;
    const rbox = $("picker-roles");
    rbox.textContent = "";
    for (const r of roles) {
      const lab = el("label");
      const c = el("input");
      c.type = "checkbox"; c.value = r.id; c.checked = defaults.includes(r.id);
      c.onchange = () => drawItems().catch(showError);
      lab.append(c, " " + roleLabel(r) + "  ");
      rbox.append(lab);
    }
    $("picker-note").textContent = "";
    await drawItems();
    box.showModal();
  };
  $("picker-skip").onclick = () => box.close();
  $("picker-form").onsubmit = (e) => {
    e.preventDefault();
    safely(async () => {
      const ids = [...$("picker-roles").querySelectorAll("input:checked")].map((i) => i.value);
      const marked = [...$("picker-items").querySelectorAll("input:checked")];
      const failed = [];
      for (const role of ids) {
        const presets = await api.presets([role]);
        const mine = presets[role] || { skills: [], mcp: [] };
        for (const c of marked) {
          if (!(c.dataset.kind === "mcp" ? mine.mcp : mine.skills).includes(c.dataset.id)) continue;
          try { await api.toggle(pickerDir, role, c.dataset.kind, c.dataset.id, true); } catch (err) { failed.push(c.dataset.id + " (" + err.message + ")"); }
        }
      }
      box.close();
      if (failed.length) showError(t("catalog.failed", { items: failed.join(" ; ") }));
    })();
  };
})();
