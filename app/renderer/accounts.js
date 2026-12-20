// Comptes Claude / Codex : choix du compte du projet (barre du haut), compte par agent (dans sa fenêtre),
// ajout, connexion et suppression. Changer le compte d'un agent le relance : il reprend sa conversation.
"use strict";

function accountQuotaIndicator(limits, locale) {
  const percent = (limit) => Number.isFinite(limit?.percent) ? Math.min(100, Math.max(0, limit.percent)) : null;
  const display = (value) => value === null ? "—" : Math.round(value).toLocaleString(locale) + " %";
  const primary = percent(limits?.primary);
  const secondary = percent(limits?.secondary);
  const resetsAt = limits?.primary?.resetsAt;
  const reset = Number.isFinite(resetsAt) && resetsAt > 0 && resetsAt <= 8.64e15
    ? new Date(resetsAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "—";
  return { fill: primary, primary: display(primary), secondary: display(secondary), reset };
}
if (typeof module !== "undefined" && module.exports) module.exports = { accountQuotaIndicator };

if (typeof window !== "undefined") (() => {
  const api = window.squad && window.squad.accounts;
  if (!api) return;

  let accounts = [];
  const byAgent = new Map(); // id d'agent → agent (avec .account)
  let agentRevision = 0;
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
  function updateQuotaIndicator(tile, agent) {
    let indicator = tile.el.querySelector(".account-quota-indicator");
    if (!indicator) {
      indicator = el("span", "account-quota-indicator");
      indicator.setAttribute("role", "img");
      tile.el.querySelector(".tile-buttons").prepend(indicator);
    }
    const state = accountQuotaIndicator(quotaData.get(agent.account?.id), currentLanguage());
    indicator.style.setProperty("--quota-fill", `${state.fill ?? 0}%`);
    indicator.textContent = state.fill === null ? "—" : "";
    indicator.title = t("accounts.quotaIndicator", state);
    indicator.setAttribute("aria-label", indicator.title);
  }

  function decorate() {
    for (const [id, tile] of tiles) {
      const agent = byAgent.get(id);
      if (!agent) continue;
      updateQuotaIndicator(tile, agent);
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

  function updateAgents(list) {
    agentRevision++;
    const changed = list.some((a) => !byAgent.has(a.id) || byAgent.get(a.id).account?.id !== a.account?.id);
    byAgent.clear();
    for (const a of list) byAgent.set(a.id, a);
    // Après la création des cases par app.js, afficher immédiatement le bon compte.
    setTimeout(() => {
      decorate();
      if (changed) refreshQuotas()?.catch(() => {});
    }, 0);
  }
  window.squad.agents.onChange(updateAgents);
  function initialAgents() {
    const revision = agentRevision;
    window.squad.agents.list().then((list) => {
      if (agentRevision === revision) updateAgents(list);
    }).catch(() => {});
  }
  if (window.squadReady) initialAgents();
  else document.addEventListener("squad:ready", initialAgents, { once: true });
  document.addEventListener("squad:view", () => { renderTop(); decorate(); });

  // --- écran « Comptes » ---
  const panel = $("accounts");
  const note = (text) => { $("accounts-note").textContent = text; };
  function showNote(text) { note(text); $("activity").textContent = text; }
  const quotaCells = new Map();
  let quotaData = new Map();
  let quotaRequest = null;

  function renderQuotas() {
    for (const [id, cell] of quotaCells) {
      const limits = quotaData.get(id);
      cell.replaceChildren();
      if (!limits?.primary && !limits?.secondary) {
        cell.append(el("span", "muted", t("accounts.quotaNoData")));
        continue;
      }
      for (const [key, title] of [["primary", "accounts.quota5h"], ["secondary", "accounts.quotaWeek"]]) {
        const limit = limits[key];
        const block = el("div", "account-quota-limit");
        const label = t(title);
        if (!limit) {
          block.append(el("span", "muted", label + " · " + t("accounts.quotaNoData")));
        } else {
          const progress = el("progress");
          progress.max = 100;
          progress.value = limit.percent;
          progress.setAttribute("aria-label", label);
          const percent = Math.round(limit.percent).toLocaleString(currentLanguage()) + " %";
          block.append(el("div", "account-quota-label", label + " · " + percent), progress);
          const reset = limit.resetsAt
            ? t("accounts.quotaReset", { date: new Date(limit.resetsAt).toLocaleString(currentLanguage(), { dateStyle: "short", timeStyle: "short" }) })
            : t("accounts.quotaResetUnknown");
          block.append(el("div", "muted small-text", reset));
        }
        cell.append(block);
      }
    }
  }

  function refreshQuotas() {
    if ((panel.hidden && !tiles.size) || quotaRequest) return quotaRequest;
    quotaRequest = Promise.all([api.codexQuotas(), api.claudeQuotas()]).then((groups) => {
      quotaData = new Map(groups.flat().map((item) => [item.id, item]));
      renderQuotas();
      for (const [id, tile] of tiles) {
        const agent = byAgent.get(id);
        if (agent) updateQuotaIndicator(tile, agent);
      }
    }).finally(() => { quotaRequest = null; });
    return quotaRequest;
  }

  async function refresh() {
    accounts = await api.list();
    renderTop();
    decorate();
    const table = $("accounts-table");
    table.textContent = "";
    quotaCells.clear();
    const head = table.insertRow();
    for (const name of [t("accounts.account"), t("accounts.engine"), t("accounts.status"), t("accounts.quotaTitle"), ""]) head.append(el("th", "", name));
    for (const a of accounts) {
      const row = table.insertRow();
      row.insertCell().append(el("b", "", a.label + (a.principal ? t("accounts.principal") : "")));
      row.insertCell().append(el("span", "", a.engine === "codex" ? t("accounts.codex") : t("accounts.claude")));
      row.insertCell().append(el("span", a.connected ? "ok" : "warn", a.connected ? t("accounts.connected") : t("accounts.disconnected")));
      const quota = row.insertCell();
      quota.className = "account-quota";
      quotaCells.set(a.id, quota);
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
    renderQuotas();
    await refreshQuotas();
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
  setInterval(() => { refreshQuotas()?.catch(() => {}); }, 30000);
  refresh().catch(() => {});
})();
