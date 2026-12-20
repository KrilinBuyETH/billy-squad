// Écran « Services » : ajouter un service en ligne avec sa clé. La clé part une fois vers l'application,
// qui la garde ; elle n'est jamais relue ni réaffichée ici.
"use strict";

(() => {
  const api = window.squad && window.squad.services;
  if (!api) return;

  const panel = $("services");
  const form = $("service-form");
  let editing = null; // service en cours de modification
  // le message affiché est mémorisé par clé : il suit un changement de langue
  let noteState = null;
  const note = (key, vars) => { noteState = key ? [key, vars] : null; $("services-note").textContent = key ? t(key, vars) : ""; };
  const clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");

  const safely = (action) => async (event) => {
    if (event) event.preventDefault();
    $("error").hidden = true;
    try { await action(); } catch (e) { note(""); showError(clean(e)); }
  };

  async function refresh() {
    const list = await api.list(projectDir);
    const box = $("services-list");
    box.textContent = "";
    for (const s of list) {
      const row = el("div", "skill");

      const check = el("input");
      check.type = "checkbox";
      check.checked = !!s.on;
      check.disabled = !projectDir;
      check.title = projectDir ? t("services.active") : t("services.chooseFolder");
      check.onchange = safely(async () => {
        try { await api.toggle(projectDir, s.id, check.checked); } finally { await refresh(); }
      });

      const text = el("div", "skill-text");
      text.append(el("b", "", s.name), el("div", "muted", s.baseUrl));
      if (!s.hasKey && s.authType !== "none") text.append(el("div", "warn", t("services.missingKey")));
      if (s.description) text.append(el("div", "muted", s.description));
      const result = el("div", "muted");
      text.append(result);

      const test = el("button", "btn small", t("services.test"));
      test.onclick = safely(async () => {
        result.className = "muted";
        result.textContent = t("services.testing");
        try {
          const r = await api.test(s.id);
          result.className = r.ok ? "ok" : "warn";
          result.textContent = (r.ok ? "✓ " : "⚠ ") + r.message;
        } catch (e) {
          result.className = "warn";
          result.textContent = "⚠ " + clean(e);
        }
      });

      // Deux clics pour supprimer.
      const remove = el("button", "btn small", t("services.delete"));
      let timer = 0;
      remove.onclick = safely(async () => {
        if (remove.textContent !== t("services.confirmDelete")) {
          remove.textContent = t("services.confirmDelete");
          timer = setTimeout(() => { remove.textContent = t("services.delete"); }, 3000);
          return;
        }
        clearTimeout(timer);
        await api.remove(s.id);
        if (editing && editing.id === s.id) reset();
        await refresh();
      });

      const change = el("button", "btn small", t("services.edit"));
      change.onclick = () => startEdit(s);

      const actions = el("div", "actions");
      actions.append(test, change, remove);
      row.append(check, text, actions);
      box.append(row);
    }
    if (!list.length) box.append(el("p", "muted", t("services.empty")));
  }

  // Services préremplis : seule la clé reste à coller.
  const PRESETS = [
    { label: "services.other" },
    { label: "services.freesound", name: "Freesound", url: "https://freesound.org/apiv2", authType: "query", authName: "token", help: "https://freesound.org/apiv2/apply/", description: "services.freesoundDescription" },
    { label: "services.jamendo", name: "Jamendo", url: "https://api.jamendo.com/v3.0", authType: "query", authName: "client_id", help: "https://devportal.jamendo.com/", description: "services.jamendoDescription" },
    { label: "services.epidemic", name: "Epidemic Sound", url: "https://www.epidemicsound.com/a/mcp-service/mcp", authType: "bearer", help: "https://developers.epidemicsound.com/docs/mcp", description: "services.epidemicDescription" },
    { label: "services.roblox", name: "Roblox", url: "https://apis.roblox.com", authType: "header", authName: "x-api-key", help: "https://create.roblox.com/dashboard/credentials", description: "services.robloxDescription" },
  ];
  const fillPresets = () => {
    const keep = $("service-preset").value || "0";
    $("service-preset").textContent = "";
    PRESETS.forEach((p, i) => $("service-preset").add(new Option(t(p.label), i)));
    $("service-preset").value = keep;
  };
  fillPresets();
  $("service-preset").onchange = () => {
    const p = PRESETS[$("service-preset").value];
    $("service-name").value = p.name || "";
    $("service-url").value = p.url || "";
    $("service-auth").value = p.authType || "bearer";
    $("service-auth-name").value = p.authName || "";
    $("service-description").value = p.description ? t(p.description) : "";
    $("service-key").value = ""; // jamais la clé d'un service envoyée à un autre
    showAuthName();
    showHelp();
  };
  function showHelp() {
    const p = PRESETS[$("service-preset").value] || {};
    $("service-help").hidden = !p.help;
    if (p.help) $("service-help").href = p.help;
  }

  function startEdit(s) {
    editing = s;
    $("service-preset").value = "0";
    $("service-name").value = s.name;
    $("service-url").value = s.baseUrl;
    $("service-auth").value = s.authType;
    $("service-auth-name").value = s.authName || "";
    $("service-description").value = s.description || "";
    $("service-key").value = "";
    $("service-submit").textContent = t("services.save");
    $("service-cancel").hidden = false;
    showAuthName();
    showHelp();
    note("services.keepKey");
  }

  function reset() {
    editing = null;
    form.reset();
    $("service-submit").textContent = t("services.add");
    $("service-cancel").hidden = true;
    showAuthName();
    showHelp();
  }
  $("service-cancel").onclick = () => { reset(); note(""); };

  // Le nom de l'en-tête ou du paramètre, et la clé, dépendent de la méthode choisie.
  function showAuthName() {
    const type = $("service-auth").value;
    const named = type === "header" || type === "query";
    $("service-auth-name-row").hidden = !named;
    $("service-auth-name").required = named;
    $("service-key-row").hidden = type === "none";
    $("service-key").required = type !== "none" && !(editing && editing.hasKey);
    $("service-auth-name").placeholder = type === "query" ? t("services.queryExample") : t("services.headerExample");
  }

  form.onsubmit = safely(async () => {
    const type = $("service-auth").value;
    const service = {
      id: editing ? editing.id : undefined,
      name: $("service-name").value.trim(),
      baseUrl: $("service-url").value.trim(),
      authType: type,
      authName: type === "header" || type === "query" ? $("service-auth-name").value.trim() : "",
      description: $("service-description").value.trim(),
      key: type === "none" ? "" : $("service-key").value.trim(),
    };
    $("service-key").value = ""; // la clé ne reste pas à l'écran, même si l'ajout échoue
    await api.save(service);
    const changed = !!editing;
    reset();
    note(changed ? "services.updated" : "services.added");
    await refresh();
  });
  $("service-auth").onchange = showAuthName;

  const showProject = () => { $("services-project").textContent = shown(projectDir) || t("services.noFolder"); };
  // changement de langue : met à jour le panneau, même ouvert
  document.addEventListener("squad:lang", () => {
    fillPresets();
    $("service-submit").textContent = editing ? t("services.save") : t("services.add");
    showAuthName();
    if (noteState) note(...noteState);
    if (!panel.hidden) { showProject(); refresh().catch(() => {}); }
  });

  $("services-btn").hidden = false;
  $("services-btn").onclick = safely(async () => {
    showProject();
    note("");
    reset();
    panel.hidden = false;
    await refresh();
  });
  $("services-close").onclick = () => {
    reset();
    panel.hidden = true;
  };
})();
