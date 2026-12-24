// Modèle et effort d'un agent : bouton dans son en-tête (une seule relance) et dans la barre du haut (prochain agent). Même menu.
// Le principal valide tout (main/agent-model.js) ; ici, seulement l'affichage et la demande.
"use strict";

window.agentModel = (() => {
  let menu = null; // { box, button }
  let opening = 0; // dernière demande d'ouverture

  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // Mesuré si l'assistant l'a dit, sinon ce qui a été demandé au lancement, sinon « par défaut ».
  function shown(agent) {
    if (agent.actual) return { model: agent.actual.name, effort: agent.actual.effort, measured: true };
    const asked = agent.launched || { model: "", effort: "" };
    return { model: asked.model ? capital(asked.model) : "", effort: asked.effort, measured: false };
  }

  function setLabel(button, label) {
    if (button.dataset.label === label) return;
    button.dataset.label = label;
    button.replaceChildren(el("span", "agent-model-text", label), el("span", "agent-model-arrow", "▾"));
    button.lastChild.setAttribute("aria-hidden", "true");
  }

  function update(tile, agent) {
    const button = tile.model, now = shown(agent);
    const byDefault = t("agentModel.default");
    const effort = effortLabel(now.effort);
    // rien de connu : le nom du réglage, plus clair que « par défaut » tout seul
    const label = [now.model || t("agentModel.model"), effort].filter(Boolean).join(" · ");
    setLabel(button, label);
    const values = now.model || effort ? t("agentModel.values", { model: now.model || byDefault, effort: effort || byDefault }) : t("agentModel.unknown");
    const own = agent.choice && (agent.choice.model || agent.choice.effort);
    const alert = agent.refused ? refusal(agent.refused, agent) : "";
    button.classList.toggle("agent-model-warn", !!alert);
    button.title = [alert, values, t(now.measured ? "agentModel.measured" : "agentModel.asked"), t(own ? "agentModel.own" : "agentModel.fromRole")].filter(Boolean).join("\n");
    button.setAttribute("aria-label", (agent.title || "@" + agent.name) + " — " + (now.model || effort ? t("agentModel.button") + " : " + values : values) + (alert ? " — " + alert : ""));
  }

  // Modèle ou effort demandé qui n'a pas pu servir : { model, effort, account, used, failed } (main/agents.js).
  function refusal(r, agent) {
    if (r.failed) return t("agentModel.refusedByClaude", { model: r.model || t("agentModel.default") });
    if (r.used) return t("agentModel.replaced", { model: r.model, used: r.used });
    const used = agent && agent.launched && agent.launched.model ? agent.launched.model : t("agentModel.default");
    return t(r.model ? "agentModel.notOffered" : "agentModel.effortNotOffered", { model: r.model, effort: effortLabel(r.effort), account: r.account, used });
  }

  // source : { info() -> contenu du menu, apply : clé du bouton final, done(choix, bouton) }
  const create = (id) => makeButton({
    info: () => window.squad.agents.modelInfo(id),
    apply: (info) => (info.status === "paused" || info.status === "exited" ? "agentModel.applyLater" : "agentModel.apply"),
    done: (choice, button) => submit(id, button, choice),
  });

  function makeButton(source) {
    const button = el("button", "agent-model");
    button.type = "button";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.onclick = () => (menu && menu.button === button ? close(true) : open(source, button));
    button.onkeydown = (e) => { if (e.key === "ArrowDown") { e.preventDefault(); if (!menu || menu.button !== button) open(source, button); } };
    return button;
  }

  function close(refocus = false) {
    if (!menu) return;
    const { box, button } = menu;
    menu = null;
    box.remove();
    button.setAttribute("aria-expanded", "false");
    window.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("resize", closeQuietly);
    if (refocus && button.isConnected) button.focus();
  }
  const closeQuietly = () => close();
  const outside = (e) => { if (menu && !menu.box.contains(e.target) && !menu.button.contains(e.target)) close(); };

  function radio(group, value, label, checked, onPick) {
    const b = el("button", "agent-model-item");
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", checked ? "true" : "false");
    b.dataset.key = group + ":" + value;
    const mark = el("span", "agent-model-mark", checked ? "✓" : "");
    mark.setAttribute("aria-hidden", "true");
    b.append(mark, el("span", "", label));
    b.onclick = () => onPick(value);
    return b;
  }

  function group(title, items) {
    const g = el("div", "agent-model-group");
    g.setAttribute("role", "group");
    g.setAttribute("aria-label", title);
    const head = el("div", "agent-model-title", title);
    head.setAttribute("aria-hidden", "true");
    g.append(head, ...items);
    return g;
  }

  async function open(source, button) {
    close();
    // Le joueur a pu partir ailleurs (Tab, clic, Échap, autre menu) pendant l'attente : le menu ne s'ouvre plus.
    const turn = ++opening;
    let left = false;
    const leave = (e) => { if (e.type === "blur" || e.key === "Escape") left = true; };
    button.focus();
    button.addEventListener("blur", leave);
    button.addEventListener("keydown", leave);
    let info;
    try { info = await source.info(); }
    catch (e) { if (!left && turn === opening) showError(e); return; }
    finally { button.removeEventListener("blur", leave); button.removeEventListener("keydown", leave); }
    if (left || turn !== opening || !button.isConnected) return;
    const box = el("div", "agent-model-menu");
    box.setAttribute("role", "menu");
    box.setAttribute("aria-label", t("agentModel.button"));
    const wanted = { ...info.chosen };
    menu = { box, button };
    const fromRole = (value) => t("agentModel.role", { value: value || t("agentModel.default") });

    // sous le bouton, sinon au-dessus ; toujours entier dans la fenêtre (le menu défile si besoin). Refait à chaque dessin : la hauteur change.
    function place() {
      const b = button.getBoundingClientRect(), r = box.getBoundingClientRect(), gap = 4;
      const top = b.bottom + gap + r.height <= innerHeight ? b.bottom + gap : Math.max(gap, Math.min(b.top - gap - r.height, innerHeight - gap - r.height));
      box.style.top = top + "px";
      box.style.left = Math.max(gap, Math.min(b.left, innerWidth - gap - r.width)) + "px";
    }

    function draw(focusKey) {
      const efforts = info.efforts[wanted.model] || [];
      if (wanted.effort && !efforts.includes(wanted.effort)) wanted.effort = ""; // l'effort dépend du modèle
      const roleEffort = efforts.includes(info.role.effort) ? info.role.effort : "";
      const pick = (key) => (value) => { wanted[key] = value; draw(key + ":" + value); };
      const names = { ...Object.fromEntries(info.models.map((m) => [m.slug, m.display_name])) };
      const nameOf = (slug) => (names[slug] ? capital(names[slug]) : slug);
      const apply = el("button", "agent-model-item agent-model-apply", t(source.apply(info)));
      apply.type = "button";
      apply.tabIndex = -1;
      apply.dataset.key = "apply";
      apply.setAttribute("role", "menuitem");
      const same = wanted.model === info.chosen.model && wanted.effort === info.chosen.effort;
      apply.setAttribute("aria-disabled", same ? "true" : "false");
      apply.onclick = () => { if (!same) { close(true); source.done({ ...wanted }, button); } };
      const about = [
        !info.known && t(info.engine === "claude" ? "agentModel.unknownClaude" : "agentModel.unknownCodex"),
        info.roleRefused && t("agentModel.roleNotOffered", { model: info.roleRefused }),
      ].filter(Boolean).map((text) => el("div", "agent-model-note", text));
      box.replaceChildren(
        ...about,
        group(info.account ? t("agentModel.modelsOf", { account: info.account.label }) : t("agentModel.model"), [radio("model", "", fromRole(nameOf(info.role.model)), !wanted.model, pick("model")),
          ...info.models.map((m) => radio("model", m.slug, nameOf(m.slug), wanted.model === m.slug, pick("model")))]),
        group(t("agentModel.effort"), [radio("effort", "", fromRole(effortLabel(roleEffort)), !wanted.effort, pick("effort")),
          ...efforts.map((x) => radio("effort", x, effortLabel(x), wanted.effort === x, pick("effort")))]),
        apply,
      );
      const target = [...box.querySelectorAll("button")].find((b) => b.dataset.key === focusKey) || box.querySelector('[aria-checked="true"]');
      target.tabIndex = 0;
      place();
      target.focus();
      target.scrollIntoView({ block: "nearest" });
    }

    box.onkeydown = (e) => {
      const items = [...box.querySelectorAll("button")], i = items.indexOf(document.activeElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1 + items.length, Home: 0, End: items.length - 1 }[e.key];
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === "Tab") close(true); // le focus repart du bouton, puis Tab continue
      else if (to !== undefined) {
        e.preventDefault();
        items.forEach((b) => { b.tabIndex = -1; });
        const next = items[to % items.length];
        next.tabIndex = 0;
        next.focus();
      }
    };

    document.body.append(box);
    button.setAttribute("aria-expanded", "true");
    draw();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", closeQuietly);
  }

  async function submit(id, button, choice) {
    $("error").hidden = true;
    button.disabled = true;
    try {
      let result = await window.squad.agents.setModel(id, choice, false);
      if (result.busy) {
        if (!(await confirmStop(t("agentModel.confirmBusy"), t("agentModel.restartNow")))) return;
        result = await window.squad.agents.setModel(id, choice, true);
      }
      if (result.agent && tiles.has(id)) { ensureTile(result.agent); sendSize(id); }
    } catch (e) { showError(e); }
    finally {
      button.disabled = false;
      // désactivé, le bouton a perdu le focus : rendu seulement si le joueur n'est pas allé ailleurs
      if (button.isConnected && (!document.activeElement || document.activeElement === document.body)) button.focus();
    }
  }

  // La case du menu ouvert a disparu, ou la langue a changé.
  document.addEventListener("squad:view", () => { if (menu && (!menu.button.isConnected || !menu.button.offsetParent)) close(); });
  document.addEventListener("squad:lang", closeQuietly);
  if (window.squad && window.squad.agents.onModelFailed) {
    window.squad.agents.onModelFailed(({ name }) => showError(new Error(t("agentModel.failed", { name }))));
  }

  // Plusieurs agents peuvent être concernés à la fois (projet repris) : leurs messages s'ajoutent.
  let alerts = [];
  if (window.squad && window.squad.agents.onModelRefused) {
    window.squad.agents.onModelRefused((r) => {
      alerts = alerts.filter((x) => Date.now() - x.at < 15000 && x.name !== r.name).concat({ at: Date.now(), name: r.name, text: "@" + r.name + " : " + refusal(r, { launched: { model: r.launched } }) });
      showError(new Error(alerts.map((x) => x.text).join("\n")));
    });
  }

  // ---------- barre du haut : prochain agent ouvert ----------
  // Vide = réglage du rôle. Un autre rôle ou assistant efface le choix : jamais un modèle Claude pour Codex.
  let picked = null, about = null, asked = 0, nextButton = null;
  const nextSource = {
    info: async () => {
      const role = $("role").value, engine = $("engine").value;
      const info = await window.squad.agents.modelChoices(role, engine, projectDir);
      return { ...info, chosen: picked || info.chosen };
    },
    apply: () => "agentModel.choose",
    done: (choice) => { picked = choice.model || choice.effort ? choice : null; drawNext(); },
  };

  function drawNext() {
    if (!nextButton) return;
    const base = about ? about.role : { model: "", effort: "" };
    const model = (picked && picked.model) || base.model;
    const levels = (about && about.efforts[(picked && picked.model) || ""]) || [];
    const level = [picked && picked.effort, base.effort].find((e) => e && levels.includes(e));
    const effort = effortLabel(level);
    const known = [model && capital(model), effort].filter(Boolean).join(" · ");
    setLabel(nextButton, picked ? known || t("agentModel.model") : known ? t("agentModel.roleShort", { value: known }) : t("agentModel.model"));
    const byDefault = t("agentModel.default");
    const values = known ? t("agentModel.values", { model: model ? capital(model) : byDefault, effort: effort || byDefault }) : t("agentModel.unknown");
    nextButton.title = t("agentModel.next") + "\n" + values + "\n" + t(picked ? "agentModel.nextOwn" : "agentModel.fromRole");
    nextButton.setAttribute("aria-label", nextButton.title.replaceAll("\n", " — "));
  }

  // Relit le réglage du rôle affiché. reset : rôle ou assistant changé.
  async function refreshNext(reset = false) {
    if (!nextButton) return;
    if (reset) { picked = null; about = null; if (menu && menu.button === nextButton) close(); drawNext(); }
    const role = $("role").value, engine = $("engine").value, turn = ++asked;
    nextButton.disabled = !role || !engine;
    if (nextButton.disabled) return;
    try {
      const info = await window.squad.agents.modelChoices(role, engine, projectDir);
      if (turn === asked) { about = info; drawNext(); }
    } catch (e) { if (turn === asked) { about = null; drawNext(); } }
  }
  // Ce fichier est chargé avant app.js ($, el) : la barre est préparée une fois tous les scripts lus.
  document.addEventListener("DOMContentLoaded", () => {
    nextButton = makeButton(nextSource);
    nextButton.id = "next-model-button";
    $("next-model").append(nextButton);
    for (const id of ["role", "engine"]) $(id).addEventListener("change", () => refreshNext(true));
    document.addEventListener("squad:lang", drawNext);
    document.addEventListener("close", () => refreshNext(), true); // un dialogue (Équipe…) a pu changer le réglage du rôle
    drawNext();
    nextButton.disabled = true;
    if (window.squadReady) refreshNext();
    else document.addEventListener("squad:ready", () => refreshNext(), { once: true });
  }, { once: true });

  return {
    create, update,
    next: () => (picked ? { ...picked } : null),
    // agent ouvert avec ce choix : retour au réglage du rôle (gardé si l'ouverture échoue)
    used: (choice) => { if (picked && picked.model === choice.model && picked.effort === choice.effort) { picked = null; drawNext(); } },
  };
})();
