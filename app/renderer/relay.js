// Un avis par compte visible. Chaque agent conserve sa propre passation.
"use strict";

function relayGroups(entries, visible) {
  const groups = new Map();
  for (const entry of entries) {
    if (!visible(entry.agentId)) continue;
    if (!groups.has(entry.from.id)) groups.set(entry.from.id, []);
    groups.get(entry.from.id).push(entry);
  }
  return groups;
}

function relayChoice(entry, preferred) {
  const choices = entry.candidates.filter((c) => c.connected && c.id !== entry.from.id);
  const usable = choices.filter((c) => c.left !== 0);
  const target = usable.find((c) => c.id === preferred) || usable.find((c) => c.id === entry.best);
  const hint = !choices.length ? "noOther" : !usable.length ? "allEmpty"
    : usable.some((c) => c.left === null) ? "manual" : "low";
  return { choices, target, hint };
}

function relayResetDate(ms, now, locale) {
  if (!Number.isFinite(ms) || ms <= now || ms > 8.64e15) return "";
  return new Date(ms).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

if (typeof module !== "undefined" && module.exports) module.exports = { relayGroups, relayChoice, relayResetDate };

if (typeof window !== "undefined") (() => {
  const api = window.squad?.relay;
  if (!api) return;
  const notices = new Map();
  const pending = new Set();
  let entries = [], revision = 0;
  const nameOf = (entry) => entry.title ? entry.title + " (@" + entry.name + ")" : "@" + entry.name;
  const percent = (n) => n.toLocaleString(currentLanguage(), { maximumFractionDigits: 2 });
  const accountName = (a) => window.accountDisplayName?.(a) ?? a.label;
  const resetDate = (ms) => relayResetDate(ms, Date.now(), currentLanguage());
  function candidateText(c) {
    const account = accountName(c);
    if (!Number.isFinite(c.left)) return t("relay.unknown", { account });
    const text = c.left === 0 ? t("relay.exhausted", { account })
      : t("relay.candidate", { account, left: percent(c.left) });
    const date = resetDate(c.resetsAt);
    return text + (c.left <= 10 && date ? " · " + t("accounts.quotaBack", { date }) : "");
  }

  function renderGroup(id, group) {
    let notice = notices.get(id);
    if (!notice) {
      const box = el("div", "relay");
      box.setAttribute("role", "group");
      const message = el("span", "relay-message");
      message.setAttribute("role", "status");
      message.setAttribute("aria-atomic", "true");
      box.append(message);
      notice = { box, message };
      notices.set(id, notice);
    }
    const { box, message } = notice;
    const active = group.find((e) => e.state !== "offer");
    const entry = active || group.find((e) => e.agentId === notice.selected) || group[0];
    const { state, agentId, name, from, to } = entry;
    const host = tiles.get((active || group[0]).agentId);
    if (box.parentNode !== host.el) host.el.querySelector(".tile-head").after(box);
    // Une destination devenue indisponible ne doit pas revenir présélectionnée.
    if (notice.current !== agentId || state !== "offer" || !entry.candidates.some((c) =>
      c.id === notice.destination && c.connected && c.left !== 0)) notice.destination = null;
    notice.current = agentId;
    // Les dates de collecte seules ne doivent pas refermer un sélecteur ouvert.
    const signature = JSON.stringify([group, agentId, notice.destination, currentLanguage(), pending.has(id)],
      (key, value) => key === "measuredAt" ? undefined : value);
    if (signature === notice.signature) return;
    notice.signature = signature;
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.control : null;
    if (box.dataset.state !== state) box.scrollTop = 0;
    box.dataset.state = state;
    box.setAttribute("aria-label", t("relay.label", { account: accountName(from) }));
    const controls = [];
    function select(key, options, value, change) {
      const field = el("select");
      field.dataset.control = key;
      field.setAttribute("aria-label", t("relay." + key));
      for (const [id, label, disabled = false] of options) {
        const option = new Option(label, id);
        option.disabled = disabled;
        field.add(option);
      }
      field.value = value;
      field.onchange = () => { change(field.value); render(); };
      controls.push(field);
    }
    function button(key, action, primary = false, hint) {
      const b = el("button", "btn small" + (primary ? " primary" : ""), t("relay." + key, { account: accountName(from) }));
      b.type = "button";
      b.dataset.control = key;
      if (hint) {
        b.title = hint;
        b.setAttribute("aria-description", hint);
      }
      if (pending.has(id)) b.setAttribute("aria-disabled", "true");
      b.onclick = async () => {
        if (pending.has(id)) return;
        pending.add(id);
        b.setAttribute("aria-disabled", "true");
        try { await action(); } catch (error) { showError(error); }
        finally { pending.delete(id); b.removeAttribute("aria-disabled"); render(); }
      };
      controls.push(b);
    }
    const cancel = () => api.cancel(agentId);
    const close = () => api.dismiss(agentId);
    const args = { name, account: accountName(to || from) };
    let text;
    if (state === "offer") {
      const { choices, target, hint } = relayChoice(entry, notice.destination);
      const windowName = t(entry.window === "primary" ? "accounts.quota5h" : "accounts.quotaWeek");
      text = t(entry.empty ? "relay.empty" : "relay.left", { name, left: percent(entry.left), window: windowName });
      if (group.length > 1) {
        select("agent", group.map((e) => [e.agentId, nameOf(e)]), agentId, (value) => { notice.selected = value; });
      }
      if (!target) {
        text += " " + t("relay." + hint);
        const measured = choices.filter((c) => Number.isFinite(c.left));
        if (measured.length) text += " " + measured.map(candidateText).join(" · ") + ".";
        const date = resetDate(entry.resetsAt);
        if (date) text += " " + t("relay.sourceReset", { account: accountName(from), date });
      }
      if (choices.length && (!entry.best || choices.some((c) => c.left === 0))) {
        const options = choices.map((c) => [c.id, candidateText(c), c.left === 0]);
        if (!target) options.unshift(["", t("relay.choose")]);
        select("account", options, target?.id || "", (value) => { notice.destination = value; });
      }
      if (hint === "noOther" || hint === "allEmpty") {
        button("accounts", () => $("accounts-btn").click());
      } else if (target) {
        text += " " + t("relay.offer", { account: candidateText(target) });
        if (entry.empty) {
          text += " " + t("relay.fullHint");
          button("full", () => api.full(agentId, target.id), true);
        } else button("start", () => api.start(agentId, target.id), true, t("relay.hint"));
      }
      button("later", () => Promise.all(group.map((e) => api.dismiss(e.agentId))));
    } else if (state === "waiting" || state === "writing") {
      const reason = state === "waiting" && ["dialog", "draft"].includes(entry.why) ? entry.why : state;
      text = t("relay." + reason, args);
      button("cancel", cancel);
    } else if (state === "late") {
      text = t("relay.late", args) + " " + t("relay.fullHint");
      if (to) {
        if (!entry.empty) button("retry", () => api.start(agentId, to.id), true);
        button("full", () => api.full(agentId, to.id));
      }
      button("cancel", cancel);
    } else if (state === "switching") {
      text = t("relay.switching", args);
      button("back", cancel);
    } else {
      text = state === "done" ? t("relay.done", args)
        : t("relay.failed", { name, account: accountName(from) }) + (entry.error ? " " + entry.error : "");
      button("close", close);
    }
    if (message.textContent !== text) message.textContent = text;
    while (box.lastChild !== message) box.lastChild.remove();
    box.append(...controls);
    // L'arrivée d'un avis ne déplace jamais le curseur du terminal.
    if (focus) (controls.find((c) => c.dataset.control === focus) || controls[0]).focus({ preventScroll: true });
  }

  function render() {
    const groups = relayGroups(entries, (id) => {
      const box = tiles.get(id)?.el;
      return box && !box.hidden && (!grid.classList.contains("tabs-mode") || box.classList.contains("tab-on"));
    });
    for (const [id, notice] of notices) {
      if (groups.has(id)) continue;
      const focused = notice.box.contains(document.activeElement);
      notice.box.remove();
      notices.delete(id);
      if (focused && tiles.get(notice.current)?.el.offsetParent) tiles.get(notice.current).term.focus();
    }
    for (const [id, group] of groups) renderGroup(id, group);
  }

  api.onChange((list) => { revision++; entries = list; render(); });
  const initial = revision;
  api.list().then((list) => {
    if (revision === initial) { entries = list; render(); }
  }).catch(showError);
  // Observer les tuiles seules, sans surveiller les lignes du terminal.
  const tabs = new MutationObserver((changes) => {
    if (changes.some(({ target, oldValue }) =>
      target.classList.contains("tab-on") !== (oldValue || "").split(" ").includes("tab-on"))) render();
  });
  function layout() {
    tabs.disconnect();
    for (const tile of tiles.values()) {
      tabs.observe(tile.el, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    }
    render();
  }
  document.addEventListener("squad:view", layout);
  document.addEventListener("squad:lang", render);
  layout();
})();
