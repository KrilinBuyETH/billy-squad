// Consommation : résumé sur chaque fenêtre, détail au clic, alerte et réglage du seuil.
"use strict";

(() => {
  const api = window.squad && window.squad.usage;
  if (!api) return;

  const box = $("usage-box");
  let latest = new Map(); // id d'agent -> dernière mesure
  let shown = null; // id affiché dans le détail

  // chiffres et dates selon la langue active
  const locale = () => currentLanguage();
  const short = (n) => n >= 1e6 ? t("usage.millions", { value: (n / 1e6).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
    : n >= 1000 ? t("usage.thousands", { value: Math.round(n / 1000) }) : String(n || 0);
  const full = (n) => (n || 0).toLocaleString(locale());

  function summary(u) {
    let text = u.context ? t("usage.context", { value: short(u.context) + (u.contextMax ? " / " + short(u.contextMax) : "") }) + " · " : "";
    text += t("usage.totalSummary", { value: short(u.total) });
    if (u.quota) text += t("usage.quotaSummary", { remaining: quotaRemainingText(quotaLeft(u.quota, Date.now()), locale(), t) });
    return (u.alert ? t("usage.alert") : "") + text;
  }

  function detail() {
    const u = latest.get(shown);
    if (!u || !box.open) return;
    $("usage-title").textContent = t("usage.title", { name: u.name });
    const rows = [
      [t("usage.fresh"), full(u.fresh === undefined ? u.input : u.fresh)],
      [t("usage.cacheWrite"), full(u.cacheWrite)],
      [t("usage.cacheRead"), full(u.cacheRead)],
      [t("usage.output"), full(u.output)],
      [t("usage.total"), full(u.total)],
      [t("usage.calls"), u.calls === undefined ? "?" : full(u.calls)],
      [t("usage.conversationSize"), full(u.context) + (u.contextMax ? " / " + full(u.contextMax) : "")],
    ];
    if (u.quota) {
      const left = quotaLeft(u.quota, Date.now());
      const reset = left !== null && u.quota.resetsAt ? t("usage.reset", { date: new Date(u.quota.resetsAt).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" }) }) : "";
      rows.push([t("usage.quota"), quotaRemainingText(left, locale(), t) + reset]);
    }
    const table = $("usage-table");
    table.textContent = "";
    for (const [label, value] of rows) {
      const line = table.insertRow();
      line.insertCell().textContent = label;
      line.insertCell().textContent = value;
    }
  }

  async function refresh() {
    if (!tiles.size) return;
    latest = new Map((await api.get()).map((u) => [u.id, u]));
    for (const [id, tile] of tiles) {
      const u = latest.get(id);
      tile.usage.textContent = u ? summary(u) : "";
      tile.usage.classList.toggle("alert", !!(u && u.alert));
    }
    detail();
  }

  grid.addEventListener("click", async (event) => {
    const button = event.target.closest(".usage");
    if (!button) return;
    const found = [...tiles].find(([, t]) => t.usage === button);
    if (!found || !latest.has(found[0])) return;
    shown = found[0];
    box.showModal();
    detail();
    $("usage-form").hidden = !api.setLimit;
    if (api.getLimit) {
      try { $("usage-limit").value = Math.round((await api.getLimit()) / 1000); } catch (e) { showError(e); }
    }
  });

  $("usage-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      const saved = await api.setLimit(Number($("usage-limit").value) * 1000);
      $("usage-limit").value = Math.round(saved / 1000);
      await refresh();
    } catch (e) { box.close(); showError(e); }
  };

  document.addEventListener("squad:lang", () => { refresh().catch(() => {}); });
  setInterval(() => refresh().catch(() => {}), 5000);
})();
