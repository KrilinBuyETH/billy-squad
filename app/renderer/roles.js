// Écran « Rôles » : modèle de chaque rôle, et création de rôles personnels.
"use strict";

const OTHER_MODEL = ":other";
function modelSelection(choices, saved) {
  const value = saved || "";
  if (!value || choices.some((model) => model.slug === value)) return { choice: value, custom: "" };
  return { choice: OTHER_MODEL, custom: value };
}
if (typeof module !== "undefined" && module.exports) module.exports = { modelSelection, OTHER_MODEL };

if (typeof window !== "undefined") (() => {
  const api = window.squad && window.squad.models;
  const effortApi = window.squad && window.squad.efforts;
  const rightsApi = window.squad && window.squad.codexRights;
  if (!api || !effortApi || !rightsApi) return;
  const editor = window.squad.roleEditor;

  const panel = $("roles");
  const form = $("role-form");
  const note = (text) => { $("roles-note").textContent = text; };
  let editing = null; // id du rôle personnel en cours de modification
  let loadedFor; // dossier pour lequel la liste des rôles a été lue
  let rightsNote;
  const formPickers = {};

  // La liste des rôles dépend du projet et des rôles créés : on remet les menus à jour.
  async function loadRoles() {
    loadedFor = projectDir;
    roles = await window.squad.roles(projectDir || undefined);
    const select = $("role");
    const chosen = select.value;
    select.length = 0;
    for (const r of roles) {
      const option = new Option(roleLabel(r), r.id);
      option.title = roleDesc(r);
      select.add(option);
    }
    if (roles.some((r) => r.id === chosen)) select.value = chosen;
    $("skills-role").length = 0; // rempli à nouveau à l'ouverture de l'écran Skills
    refreshButtons();
  }

  function setupModelPicker({ select, input, choices, pattern, value, standard, title, save }) {
    const selected = modelSelection(choices, value);
    select.length = 0;
    const defaultLabel = () => standard ? t("roles.defaultModel", { model: standard }) : t("roles.default");
    select.add(new Option(defaultLabel(), ""));
    for (const model of choices) select.add(new Option(model.display_name, model.slug));
    select.add(new Option(t("roles.otherModel"), OTHER_MODEL));
    select.value = selected.choice;
    select.title = title();
    select.setAttribute("aria-label", title());
    input.type = "text";
    input.maxLength = 60;
    input.value = selected.custom;
    input.placeholder = t("roles.customModel");
    input.setAttribute("aria-label", t("roles.customModel"));
    const updateVisibility = () => {
      input.hidden = select.value !== OTHER_MODEL;
      input.disabled = input.hidden;
      if (save) save.hidden = input.hidden;
      input.setCustomValidity("");
    };
    const getValue = () => select.value === OTHER_MODEL ? input.value.trim() : select.value;
    const validate = () => {
      if (select.value !== OTHER_MODEL) return true;
      const valid = new RegExp(pattern).test(getValue());
      input.setCustomValidity(valid ? "" : t("errors.settings.invalidModel"));
      if (!valid) input.reportValidity();
      return valid;
    };
    input.oninput = () => input.setCustomValidity("");
    updateVisibility();
    return {
      getValue, validate,
      updateVisibility,
      relabel: () => {
        select.title = title();
        select.setAttribute("aria-label", title());
        select.options[0].text = defaultLabel();
        select.options[select.options.length - 1].text = t("roles.otherModel");
        input.placeholder = t("roles.customModel");
        input.setAttribute("aria-label", t("roles.customModel"));
      },
    };
  }

  function modelField(role, engine, value, catalog) {
    const box = el("div", "role-model-picker");
    const select = el("select");
    const input = el("input");
    const save = el("button", "btn small", t("roles.save"));
    save.type = "button";
    const picker = setupModelPicker({
      select, input, save, choices: catalog[engine], pattern: catalog.pattern, value,
      standard: role.model?.[engine],
      title: () => t(engine === "claude" ? "roles.claudeModel" : "roles.codexModel"),
    });
    const commit = async () => {
      if (!picker.validate()) return;
      $("error").hidden = true;
      note("");
      try {
        await api.set(role.id, engine, picker.getValue(), projectDir);
        note(t("roles.savedModel", { role: role.id }));
      } catch (e) { showError(e); }
      await refresh();
    };
    select.onchange = () => {
      picker.updateVisibility();
      if (select.value === OTHER_MODEL) input.focus();
      else commit().catch(showError);
    };
    save.onclick = () => commit().catch(showError);
    input.onkeydown = (event) => {
      if (event.key === "Enter") { event.preventDefault(); commit().catch(showError); }
    };
    box.append(select, input, save);
    return box;
  }

  function effortField(role, engine, value, options) {
    const select = el("select");
    select.title = t("roles.effort");
    select.setAttribute("aria-label", t("roles.effort"));
    select.add(new Option(t("roles.effortDefault"), ""));
    for (const effort of options) select.add(new Option(effortLabel(effort), effort));
    if (value && !options.includes(value)) {
      const unavailable = new Option(effortLabel(value), value);
      unavailable.disabled = true;
      select.add(unavailable);
    }
    select.value = value || "";
    select.onchange = async () => {
      try {
        await effortApi.set(role.id, engine, select.value, projectDir);
        note(t("roles.savedSettings", { role: role.id }));
      } catch (e) { showError(e); }
      await refresh();
    };
    return select;
  }

  function engineFields(role, engine, model, effort, options, catalog) {
    const box = el("div", "role-engine-fields");
    box.style.display = "grid";
    box.style.gridTemplateColumns = "minmax(0, 1fr) 108px";
    box.style.gap = "6px";
    box.style.alignItems = "center";
    box.append(modelField(role, engine, model, catalog), effortField(role, engine, effort, options));
    return box;
  }

  function codexRightField(role, key, value) {
    const select = el("select");
    const sandbox = key === "sandboxMode";
    const title = sandbox ? t("roles.codexSandbox") : t("roles.codexApproval");
    const choices = sandbox ? ["read-only", "workspace-write", "danger-full-access"] : ["on-request", "never"];
    select.title = title;
    select.setAttribute("aria-label", title);
    select.add(new Option(t("roles.codexRightsDefault"), ""));
    for (const choice of choices) select.add(new Option(t("roles.right." + choice), choice));
    select.value = value || "";
    select.onchange = async () => {
      const previous = value || "";
      const chosen = select.value; // lue tout de suite : jamais relue après un dialogue ou un nouveau rendu
      const risky = chosen === "danger-full-access" ? "roles.confirmDangerSandbox" : chosen === "never" ? "roles.confirmNeverApproval" : "";
      if (risky) {
        select.value = previous; // le réglage risqué n'est affiché qu'une fois confirmé
        if (!(await confirmStop(t(risky), t("roles.confirmRisky")))) return;
        select.value = chosen;
      }
      try {
        await rightsApi.set(role.id, key, chosen);
        note(t("roles.savedSettings", { role: role.id }));
      } catch (e) {
        select.value = previous;
        showError(e);
      }
      await refresh();
    };
    return select;
  }

  async function refresh() {
    await loadRoles();
    const [models, efforts, rights, choices, catalog] = await Promise.all([api.list(), effortApi.list(), rightsApi.list(), effortApi.choices(projectDir), api.choices(projectDir)]);
    const table = $("roles-table");
    table.textContent = "";
    if (!rightsNote) {
      rightsNote = el("div", "muted small-text");
      table.after(rightsNote);
    }
    const unknown = ["claude", "codex"].filter((engine) => !catalog.known[engine]).map((engine) => t(engine === "claude" ? "agentModel.unknownClaude" : "agentModel.unknownCodex"));
    rightsNote.textContent = [t("roles.modelsOfProject"), ...unknown, t("roles.codexGap")].join(" ");
    const head = table.insertRow();
    for (const title of [t("roles.role"), t("roles.claudeModel") + " / " + t("roles.effort"), t("roles.codexModel") + " / " + t("roles.effort"), t("roles.codexSandbox"), t("roles.codexApproval"), ""]) head.append(el("th", "", title));
    for (const role of roles) {
      const chosen = models[role.id] || {};
      const chosenEffort = efforts[role.id] || {};
      const chosenRights = rights[role.id] || {};
      const codexModel = chosen.codex || role.model?.codex || "";
      const codexChoices = Object.hasOwn(choices.byModel, codexModel) ? choices.byModel[codexModel] : choices.codex;
      const claudeModel = chosen.claude || role.model?.claude || "";
      const claudeChoices = Object.hasOwn(choices.claudeByModel, claudeModel) ? choices.claudeByModel[claudeModel] : choices.claude;
      const row = table.insertRow();
      const name = row.insertCell();
      const label = el("b", "", roleLabel(role));
      label.style.color = role.color || "";
      name.append(label, el("div", "muted small-text", roleDesc(role)));
      if (role.skills && role.skills.length) name.append(el("div", "muted small-text", t("roles.suggestedSkills", { names: role.skills.join(", ") })));
      (role.missing || []).forEach((text, i) => name.append(el("div", "warn small-text", "⚠ " + (role.custom ? text : tSame("alerts." + role.id + "." + i, text)))));
      row.insertCell().append(engineFields(role, "claude", chosen.claude, chosenEffort.claude, claudeChoices, catalog));
      row.insertCell().append(engineFields(role, "codex", chosen.codex, chosenEffort.codex, codexChoices, catalog));
      row.insertCell().append(codexRightField(role, "sandboxMode", chosenRights.sandboxMode));
      row.insertCell().append(codexRightField(role, "approvalPolicy", chosenRights.approvalPolicy));

      const actions = row.insertCell();
      if (editor && role.custom) {
        const change = el("button", "btn small", t("roles.edit"));
        change.onclick = () => startEdit(role).catch(showError);
        const remove = el("button", "btn small", t("roles.delete"));
        remove.onclick = async () => {
          if (!(await confirmStop(t("roles.confirmDelete", { name: roleLabel(role) }), t("roles.delete")))) return;
          try {
            await editor.remove(role.id);
            if (editing === role.id) closeForm();
            note(t("roles.deleted"));
          } catch (e) { showError(e); }
          await refresh().catch(showError);
        };
        actions.append(change, " ", remove);
      }
    }
  }

  async function fillTools(selected) {
    const box = $("role-tools");
    box.textContent = "";
    for (const tool of await editor.tools()) {
      const label = el("label", "check");
      const input = el("input");
      input.type = "checkbox";
      input.value = tool.id;
      input.checked = selected.includes(tool.id);
      label.append(input, " " + tool.label);
      box.append(label);
    }
  }


  // Contraste WCAG du nom de rôle (couleur choisie) sur le fond sombre des tuiles et sur fond clair. Avertit, ne bloque pas.
  const BGS = [["dark", "#221d17"]]; // le nom du rôle s'affiche dans l'en-tête de tuile (--panel), sombre quel que soit le thème
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function hslFix(hex) { // même teinte, luminosité changée jusqu'à 4,5:1 sur les fonds demandés sans casser les autres
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0, l = (mx + mn) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const hex2 = (L) => {
      const k = (n) => (n + 2 * h) % 12, f = (n) => L - s * Math.min(L, 1 - L) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
      return "#" + [f(0), f(8), f(4)].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
    };
    const dir = 0.01; // fond sombre -> éclaircir
    for (let L = l; L >= 0 && L <= 1; L += dir) {
      const c = hex2(L);
      if (ratio(c, BGS[0][1]) >= 4.5) return c;
    }
    return null;
  }
  const warn = document.createElement("div");
  warn.className = "role-contrast";
  warn.setAttribute("role", "status");
  warn.hidden = true;
  $("role-color").closest("label").after(warn);
  function checkContrast() {
    const hex = $("role-color").value;
    const bad = BGS.map(([k, bg]) => [k, ratio(hex, bg)]).filter(([, q]) => q < 4.5);
    warn.textContent = "";
    warn.hidden = !bad.length;
    if (!bad.length) return;
    const where = bad.map(([k, q]) => t("roles.bg." + k, { ratio: q.toFixed(1) })).join(", ");
    warn.append(t("roles.contrastLow", { where }), " ");
    const fix = hslFix(hex);
    if (fix) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn small";
      b.textContent = t("roles.contrastFix");
      b.onclick = () => { $("role-color").value = fix; checkContrast(); };
      warn.append(b);
    }
  }
  $("role-color").addEventListener("input", checkContrast);
  document.addEventListener("squad:lang", checkContrast);

  async function startEdit(role) {
    editing = role ? role.id : null;
    form.reset();
    if (role) {
      $("role-label").value = role.label;
      $("role-instructions").value = role.instructions || "";
      $("role-color").value = role.color || "#e8833a";
    }
    const catalog = await api.choices(projectDir);
    for (const engine of ["claude", "codex"]) {
      const select = $("role-" + engine);
      const input = $("role-" + engine + "-custom");
      const picker = setupModelPicker({
        select, input, choices: catalog[engine], pattern: catalog.pattern, value: role?.model?.[engine],
        title: () => t(engine === "claude" ? "roles.claudeModel" : "roles.codexModel"),
      });
      formPickers[engine] = picker;
      select.onchange = () => {
        picker.updateVisibility();
        if (select.value === OTHER_MODEL) input.focus();
      };
    }
    checkContrast();
    await fillTools((role && role.tools) || []);
    $("role-submit").textContent = role ? t("roles.save") : t("roles.create");
    form.hidden = false;
    $("role-label").focus();
  }

  function closeForm() {
    editing = null;
    form.hidden = true;
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    $("error").hidden = true;
    try {
      if (!formPickers.claude.validate() || !formPickers.codex.validate()) return;
      await editor.save({
        id: editing || undefined,
        label: $("role-label").value.trim(),
        instructions: $("role-instructions").value.trim(),
        color: $("role-color").value,
        model: { claude: formPickers.claude.getValue(), codex: formPickers.codex.getValue() },
        tools: [...$("role-tools").querySelectorAll("input:checked")].map((i) => i.value),
      });
      closeForm();
      await refresh();
      note(t("roles.saved"));
    } catch (e) { showError(e); }
  };

  $("roles-btn").hidden = false;
  $("roles-btn").onclick = async () => {
    note("");
    closeForm();
    panel.hidden = false;
    $("roles-title").focus();
    try { await refresh(); } catch (e) { showError(e); }
  };
  document.addEventListener("squad:lang", () => {
    $("role-submit").textContent = editing ? t("roles.save") : t("roles.create");
    for (const picker of Object.values(formPickers)) picker.relabel();
    // menus de rôles (#role, #catalog-role, #skills-role) : mêmes options, libellés dans la nouvelle langue
    for (const id of ["role", "catalog-role", "skills-role"]) {
      for (const option of $(id).options) {
        const r = roles.find((x) => x.id === option.value);
        if (r) { option.text = roleLabel(r); option.title = roleDesc(r); }
      }
    }
    if (!panel.hidden) refresh().catch(() => {});
  });
  $("roles-close").onclick = () => {
    panel.hidden = true;
    const trigger = $("roles-btn");
    (trigger.getClientRects().length ? trigger : $("settings-btn")).focus();
  };
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      $("roles-close").click();
    }
  });
  $("role-new").hidden = !editor;
  $("role-new").onclick = () => startEdit(null).catch(showError);
  $("role-cancel").onclick = closeForm;

  document.addEventListener("squad:view", () => {
    // « undefined » au démarrage : app.js charge déjà la liste, on ne relit qu'au changement de projet
    if (roles.length && loadedFor !== projectDir) loadRoles().catch(showError);
  });
})();
