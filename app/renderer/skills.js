// Écran « Skills » : télécharger, relire, approuver, puis activer par projet et par rôle.
"use strict";

(() => {
  const api = window.squad && window.squad.skills;
  if (!api) return; // le principal ne l'expose pas encore : le bouton reste caché

  // Skills débranchés : leurs commandes restent masquées tant que cet écran est désactivé.
  const SKILLS_UI = false;
  $("skills-btn").hidden = !SKILLS_UI;
  $("catalog-add-skill").hidden = !SKILLS_UI;
  if (!SKILLS_UI) return;

  const panel = $("skills");
  let all = [];
  let sources = [];
  let on = new Set();
  let current = ""; // dépôt affiché ("" = actifs pour ce rôle)
  let reading = null;
  let busy = false;

  async function refresh() {
    [sources, all] = await Promise.all([api.sources(), api.list()]);
    on = new Set(projectDir ? await api.active(projectDir, $("skills-role").value) : []);
    render();
  }

  const safely = (action) => async () => {
    $("error").hidden = true;
    try { await action(); } catch (e) { showError(e); await refresh().catch(showError); }
  };

  function renderSources() {
    const box = $("skills-sources");
    box.textContent = "";
    const pick = (id, label, note) => {
      const b = el("button", "src" + (current === id ? " selected" : ""));
      b.append(el("span", "", label), el("span", "muted", note));
      b.onclick = () => { current = id; reading = null; render(); };
      box.append(b);
    };
    pick("", t("skills.activeFilter"), String(on.size));
    for (const s of sources) pick(s.id, s.label, s.installed ? String(s.installed) : t("skills.notDownloaded"));
  }

  async function download(ids) {
    busy = true;
    const failed = [];
    for (const [i, id] of ids.entries()) {
      $("skills-note").textContent = t("skills.downloading", { current: i + 1, total: ids.length, id });
      render();
      try { await api.download(id); } catch (e) { failed.push(id + " (" + e.message + ")"); }
    }
    busy = false;
    $("skills-note").textContent = "";
    await refresh();
    if (failed.length) showError(t("skills.failed", { items: failed.join(" ; ") }));
  }

  function skillRow(skill) {
    const row = el("div", "skill");

    const check = el("input");
    check.type = "checkbox";
    check.checked = on.has(skill.id);
    check.disabled = !skill.approved || !projectDir;
    check.title = !projectDir ? t("skills.chooseFolder") : skill.approved ? t("skills.active") : t("skills.reviewRequired");
    check.onchange = safely(async () => {
      await api.setActive(projectDir, $("skills-role").value, skill.id, check.checked);
      await refresh();
    });

    const text = el("div", "skill-text");
    const title = el("div");
    title.append(el("b", "", skill.name), el("span", "muted", " · " + skill.source + (skill.approved ? t("skills.reviewed") : t("skills.pending"))));
    if (skill.sensitive) title.append(el("span", "warn", t("skills.controlsComputer")));
    text.append(title, el("div", "muted", skill.description));
    for (const alert of skill.alerts) text.append(el("div", "warn", "⚠ " + alert));

    const open = el("button", "btn", reading && reading.id === skill.id ? t("skills.hide") : t("skills.review"));
    open.onclick = safely(async () => {
      reading = reading && reading.id === skill.id ? null : { id: skill.id, text: await api.read(skill.id) };
      render();
    });
    row.append(check, text, open);

    if (reading && reading.id === skill.id) {
      const approve = el("button", skill.approved ? "btn" : "btn primary", skill.approved ? t("skills.revoke") : t("skills.approve"));
      approve.onclick = safely(async () => {
        await api.approve(skill.id, !skill.approved);
        await refresh();
      });
      const view = el("div", "skill-view");
      view.append(el("pre", "", reading.text), approve);
      row.append(view);
    }
    return row;
  }

  function render() {
    renderSources();
    const list = $("skills-list");
    const scroll = list.scrollTop;
    list.textContent = "";

    const source = sources.find((s) => s.id === current);
    if (source) {
      const button = el("button", "btn", source.installed ? t("skills.downloadAgain") : t("skills.downloadRepo"));
      button.disabled = busy;
      button.onclick = safely(() => download([source.id]));
      const info = el("div", "skills-info");
      info.append(button, el("span", "muted", "github.com/" + source.repo + t("skills.version", { commit: source.commit.slice(0, 7) })));
      list.append(info);
    }

    const query = $("skills-search").value.trim().toLowerCase();
    const shown = all.filter((k) => (query ? (k.name + " " + k.description).toLowerCase().includes(query)
      : current ? k.source === current : on.has(k.id)));
    for (const skill of shown.slice(0, 100)) list.append(skillRow(skill));
    if (shown.length > 100) list.append(el("p", "muted", t("skills.limit", { total: shown.length })));
    if (!shown.length && !source) {
      list.append(el("p", "muted", query ? t("skills.noMatches") : t("skills.noActive")));
    }
    list.scrollTop = scroll;
    $("skills-all").disabled = busy;
  }

  $("skills-btn").onclick = safely(async () => {
    if (!$("skills-role").options.length) {
      for (const r of roles) $("skills-role").add(new Option(roleLabel(r), r.id));
      $("skills-role").value = $("role").value;
    }
    $("skills-project").textContent = shown(projectDir) || t("skills.noFolder");
    panel.hidden = false;
    await refresh();
  });
  document.addEventListener("squad:lang", () => { if (!panel.hidden) { $("skills-project").textContent = shown(projectDir) || t("skills.noFolder"); refresh().catch(() => {}); } });
  $("skills-close").onclick = () => { panel.hidden = true; };
  $("skills-role").onchange = safely(refresh);
  $("skills-search").oninput = () => render();
  $("skills-all").onclick = safely(() => download(sources.filter((s) => !s.installed).map((s) => s.id)));
})();
