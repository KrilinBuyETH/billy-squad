// Comptes Claude / Codex : choix du compte du projet (barre du haut), compte par agent (dans sa fenêtre),
// ajout, connexion et suppression. Changer le compte d'un agent le relance : il reprend sa conversation.
"use strict";

(() => {
  const api = window.squad && window.squad.accounts;
  if (!api) return;

  let accounts = [];
  const byAgent = new Map(); // id d'agent → agent (avec .account)
  const ofEngine = (engine) => accounts.filter((a) => a.engine === engine);
  const label = (a) => (a.connected ? "● " : "○ ") + a.label + (a.principal ? t("accounts.principal") : "");

  // --- barre du haut : compte du projet pour l'assistant choisi ---
  function projectAccount(engine) {
    const p = projectInfo.get(String(projectDir || "").toLowerCase()) || {};
    const chosen = p.accounts && p.accounts[engine];
    return ofEngine(engine).find((a) => a.id === chosen) || ofEngine(engine).find((a) => a.principal);
  }

  function renderTop() {
    const select = $("account");
    const engine = $("engine").value;
    select.length = 0;
    for (const a of ofEngine(engine)) select.add(new Option(label(a), a.id));
    const current = projectAccount(engine);
    if (current) select.value = current.id;
    select.disabled = !projectDir || !select.options.length;
    $("account-wrap").hidden = !select.options.length;
  }

  $("account").onchange = () => guarded(async () => {
    if (!projectDir) return;
    const res = await api.setProject(projectDir, $("engine").value, $("account").value);
    const p = projectInfo.get(String(projectDir).toLowerCase());
    if (p) p.accounts = (res && res.accounts) || { ...(p.accounts || {}), [$("engine").value]: $("account").value };
    const stale = (res && res.stale) || [];
    showNote(t("accounts.projectChanged") + (stale.length ? " " + t("accounts.staleWindows", { count: stale.length }) : ""));
  });
  $("engine").addEventListener("change", renderTop);

  // --- dans chaque fenêtre : compte de l'agent ---
  function decorate() {
    for (const [id, tile] of tiles) {
      const agent = byAgent.get(id);
      if (!agent) continue;
      let select = tile.el.querySelector("select.account");
      const options = ofEngine(agent.engine);
      if (!select) {
        if (!options.length) continue;
        select = el("select", "account");
        select.onchange = () => changeAgentAccount(id, select);
        tile.el.querySelector(".tile-buttons").prepend(select);
      }
      select.title = t("accounts.agentAccount");
      select.length = 0;
      select.add(new Option(t("accounts.projectAccount"), ""));
      for (const a of options) select.add(new Option(label(a), a.id));
      select.value = (agent.account && agent.account.id) || "";
      select.dataset.before = select.value;
    }
  }

  async function changeAgentAccount(id, select) {
    const ok = await confirmStop(
      t("accounts.confirmSwitch", { name: byAgent.get(id).name || t("accounts.fallbackAgent") }),
      t("accounts.switchAndRestart"),
    );
    if (!ok) { select.value = select.dataset.before; return; }
    try {
      const tile = tiles.get(id);
      if (tile) tile.term.reset();
      await api.setAgent(id, select.value || null, { cols: tile ? tile.term.cols : 80, rows: tile ? tile.term.rows : 24 });
    } catch (e) { showError(e); select.value = select.dataset.before; }
  }

  window.squad.agents.onChange((list) => {
    byAgent.clear();
    for (const a of list) byAgent.set(a.id, a);
    setTimeout(decorate, 0); // après la création des cases par app.js
  });
  document.addEventListener("squad:view", () => { renderTop(); decorate(); });

  // --- écran « Comptes » ---
  const panel = $("accounts");
  const note = (text) => { $("accounts-note").textContent = text; };
  function showNote(text) { note(text); $("activity").textContent = text; }

  async function refresh() {
    accounts = await api.list();
    renderTop();
    decorate();
    const table = $("accounts-table");
    table.textContent = "";
    const head = table.insertRow();
    for (const name of [t("accounts.account"), t("accounts.engine"), t("accounts.status"), ""]) head.append(el("th", "", name));
    for (const a of accounts) {
      const row = table.insertRow();
      row.insertCell().append(el("b", "", a.label + (a.principal ? t("accounts.principal") : "")));
      row.insertCell().append(el("span", "", a.engine === "codex" ? t("accounts.codex") : t("accounts.claude")));
      row.insertCell().append(el("span", a.connected ? "ok" : "warn", a.connected ? t("accounts.connected") : t("accounts.disconnected")));
      const actions = row.insertCell();
      const login = el("button", "btn small", a.connected ? t("accounts.reconnect") : t("accounts.connect"));
      login.onclick = () => connect(a).catch(showError);
      actions.append(login);
      if (!a.principal) {
        const remove = el("button", "btn small", t("accounts.delete"));
        remove.onclick = async () => {
          if (!(await confirmStop(t("accounts.confirmDelete", { name: a.label }), t("accounts.delete")))) return;
          $("error").hidden = true;
          try { await api.remove(a.id); note(t("accounts.deleted")); } catch (e) { showError(e); }
          await refresh().catch(showError);
        };
        actions.append(" ", remove);
      }
    }
  }

  // Connexion : une petite fenêtre de terminal (même canal que les agents).
  async function connect(account) {
    const box = $("login-box"), host = $("login-term");
    host.textContent = "";
    $("login-title").textContent = t("accounts.loginName", { name: account.label });
    const { termId } = await api.login(account.id, { cols: 90, rows: 20 });
    loginIds.add(termId);
    const term = new Terminal({ fontFamily: "Cascadia Mono, Consolas, Menlo, monospace", fontSize: 13, theme: { background: "#100e0b", foreground: "#f1e9df" } });
    const unbindTheme = bindTerminalTheme(term);
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    box.showModal();
    term.open(host);
    fit.fit();
    window.squad.term.resize(termId, term.cols, term.rows);
    term.onData((d) => window.squad.term.write(termId, d));
    const off = window.squad.term.onData((id, d) => { if (id === termId) term.write(d); });
    box.onclose = async () => {
      if (typeof off === "function") off();
      try { window.squad.term.kill(termId); } catch (e) { /* déjà fermé */ }
      loginIds.delete(termId);
      unbindTheme();
      term.dispose();
      await refresh().catch(showError);
    };
  }
  $("login-close").onclick = () => $("login-box").close();

  $("add-account-form").onsubmit = async (event) => {
    event.preventDefault();
    $("error").hidden = true;
    try {
      const added = await api.add($("add-account-engine").value, $("add-account-label").value.trim());
      $("add-account-label").value = "";
      const skipped = (added && added.skipped) || [];
      note(t("accounts.added") + (skipped.length ? t("accounts.skipped", { items: skipped.join(", ") }) : ""));
    } catch (e) { showError(e); }
    await refresh().catch(showError);
  };

  if (api.onChange) api.onChange(() => refresh().catch(() => {})); // fin d'une connexion
  $("accounts-btn").hidden = false;
  $("accounts-btn").onclick = async () => {
    note("");
    panel.hidden = false;
    try { await refresh(); } catch (e) { showError(e); }
  };
  // changement de langue : barre du haut, fenêtres des agents et écran Comptes (même ouvert)
  document.addEventListener("squad:lang", () => {
    renderTop();
    decorate();
    if (!panel.hidden) refresh().catch(() => {});
  });
  $("accounts-close").onclick = () => { panel.hidden = true; };
  refresh().catch(() => {});
})();
