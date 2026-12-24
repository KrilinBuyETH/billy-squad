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

  const refresh = projectPanel("services", dir => api.list(dir), render);

  function render(list, dir, toggle) {
    const box = $("services-list");
    for (const s of list) {
      const row = el("div", "skill");

      const check = el("input");
      check.type = "checkbox";
      check.checked = !!s.on;
      check.disabled = !dir;
      check.title = dir ? t("services.active") : t("services.chooseFolder");
      check.onchange = () => toggle(check, () => api.toggle(dir, s.id, check.checked));

      const text = el("div", "skill-text");
      text.append(el("b", "", s.name), el("div", "muted", s.baseUrl));
      if (!s.hasKey && s.authType !== "none") text.append(el("div", "warn", t("services.missingKey")));
      if (s.description) text.append(el("div", "muted", s.description));
      const result = el("div", "muted");
      result.setAttribute("role", "status");
      result.setAttribute("aria-atomic", "true");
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
      if (s.trusted && s.trusted.length) {
        text.append(el("div", "muted", t("services.trusted", { tools: s.trusted.join(", ") })));
        const untrust = el("button", "btn small", t("services.untrust"));
        untrust.onclick = safely(async () => { await api.untrust(s.id); await refresh(); });
        actions.append(untrust);
      }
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
    clearError();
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
    clearError();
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
    clearError();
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

  const fields = {
    name: ["nameMissing", "nameTaken"],
    url: ["badUrl", "httpsRequired", "urlParts"],
    auth: ["authUnknown"],
    "auth-name": ["authNameInvalid"],
    key: ["keyShort", "keyMissing"],
  };
  let invalidField = null;
  function clearError() {
    if (!invalidField) return;
    invalidField.removeAttribute("aria-invalid");
    invalidField.removeAttribute("aria-describedby");
    invalidField = null;
    note("");
  }
  function fieldError(field, message) {
    clearError();
    invalidField = field;
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", "services-note");
    noteState = null;
    $("services-note").textContent = message;
  }
  form.addEventListener("input", (e) => {
    if (e.target === invalidField || e.target === $("service-auth")) clearError();
  });
  form.addEventListener("invalid", (e) => {
    if (e.target === form.querySelector(":invalid")) fieldError(e.target, e.target.validationMessage);
  }, true);

  form.onsubmit = safely(async () => {
    clearError();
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
    try {
      await api.save(service);
    } catch (e) {
      const message = clean(e);
      const id = Object.keys(fields).find(k => fields[k].some(code => t("errors.services." + code) === message));
      if (!id) throw e;
      fieldError($("service-" + id), message);
      invalidField.focus();
      return;
    }
    const changed = !!editing;
    reset();
    note(changed ? "services.updated" : "services.added");
    await refresh();
  });
  $("service-auth").onchange = showAuthName;

  // changement de langue : met à jour le panneau, même ouvert
  document.addEventListener("squad:lang", () => {
    fillPresets();
    $("service-submit").textContent = editing ? t("services.save") : t("services.add");
    showAuthName();
    if (noteState) note(...noteState);
  });

  $("services-btn").hidden = false;
  $("services-btn").onclick = safely(async () => {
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
