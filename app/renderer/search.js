"use strict";

(() => {
  const api = window.squad.search;
  const dialog = $("search-dialog");
  const trigger = $("search-btn");
  const form = $("search-form");
  const query = $("search-query");
  const project = $("search-project");
  const agent = $("search-agent");
  const stop = $("search-stop");
  const terminal = $("search-terminal");
  const results = $("search-results");
  const status = $("search-status");
  const passageStatus = $("search-passage-status");
  const tr = (key, vars) => t("search." + key, vars);
  let session = null;
  let run = null;
  let selected = null;
  let projects = [];
  let filterIssue = false;
  const foundAgents = new Map();

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function date(at) {
    const value = new Date(at);
    return at && Number.isFinite(value.getTime())
      ? value.toLocaleString(currentLanguage(), { dateStyle: "medium", timeStyle: "short" })
      : tr("unknownDate");
  }

  function meta(item) {
    return [
      item.agent ? "@" + item.agent : tr("unknownAgent"),
      item.project?.name || tr("unknownProject"),
      item.account,
      date(item.at)
    ].filter(Boolean).join(" · ");
  }

  // Les indices correspondent au texte déjà masqué par le processus principal.
  // Garder les segments dans des nœuds texte, même quand ils ressemblent à du HTML.
  function appendPlain(node, text) {
    const parts = text.split("••••••••");
    for (const [index, part] of parts.entries()) {
      if (index) {
        const mask = el("span", "", "••••••••");
        mask.setAttribute("aria-hidden", "true");
        const label = el("span", "sr-only", tr("redacted"));
        label.dataset.i18n = "search.redacted";
        node.append(mask, label);
      }
      node.append(document.createTextNode(part));
    }
  }

  function appendMarked(node, text, marks = []) {
    let cursor = 0;
    for (const [start, end] of marks) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < cursor || end <= start || end > text.length) continue;
      appendPlain(node, text.slice(cursor, start));
      const mark = el("mark");
      appendPlain(mark, text.slice(start, end));
      node.append(mark);
      cursor = end;
    }
    appendPlain(node, text.slice(cursor));
  }

  function replaceOptions(select, values) {
    const current = [...select.options].slice(1);
    if (values.length === current.length && values.every(([id, name], i) => current[i].value === id && current[i].text === name)) return;
    const saved = select.value;
    select.replaceChildren(select.options[0], ...values.map(([id, name]) => new Option(name, id)));
    if (values.some(([id]) => id === saved)) select.value = saved;
  }

  function updateAgentOptions() {
    const names = new Set();
    for (const item of projects) {
      if (project.value && project.value !== item.dir) continue;
      for (const member of item.members || []) if (member.name) names.add(member.name);
    }
    for (const [dir, agents] of foundAgents) {
      if (!project.value || project.value === dir) for (const name of agents) names.add(name);
    }
    const sorted = [...names].sort((a, b) => a.localeCompare(b, currentLanguage()));
    replaceOptions(agent, sorted.map(name => [name, "@" + name]));
  }

  function updateStatus() {
    const state = run?.state ?? (api ? "empty" : "unavailable");
    const count = results.childElementCount;
    const countText = count ? tr(count === 1 ? "one" : "many", { count }) + "." : "";
    const text = [
      state === "end" ? (!count ? tr("none") : "") : tr(state),
      countText,
      run?.more ? tr("more") : "",
      run?.skipped ? tr("skipped") : "",
      filterIssue ? tr("filtersFailed") : ""
    ].filter(Boolean).join(" ");
    setText(status, text);
  }

  function setRunState(task, state) {
    task.state = state;
    if (state !== "working" && document.activeElement === stop) $("search-submit").focus();
    stop.hidden = state !== "working";
    updateStatus();
  }

  function updateTerminal() {
    const available = !!selected?.agentId && tiles.has(selected.agentId);
    if (!available && document.activeElement === terminal) $("search-back").focus();
    terminal.hidden = !available;
  }

  function contextTitle(item) {
    if (item.who === "player") return tr("you");
    if (item.who === "mate" && item.from) return "@" + item.from;
    if (item.who === "mate") return tr("teammate");
    return selected.passage.agent ? "@" + selected.passage.agent : tr("agent");
  }

  function renderPassage() {
    const context = $("search-context");
    $("search-passage-meta").textContent = meta(selected.result);
    setText(passageStatus, selected.state ? tr(selected.state) : "");
    context.replaceChildren();
    const data = selected.passage;
    if (!data) return;
    if (data.before) context.append(el("p", "muted search-context-bound", tr("earlier")));
    for (const item of data.items) {
      const row = el("article", "search-context-text");
      if (item.hit) {
        row.classList.add("search-context-hit");
        row.append(el("p", "search-match-label", tr("match")));
      }
      row.append(el("p", "search-meta", [contextTitle(item), date(item.at)].join(" · ")));
      const body = el("p", "search-excerpt");
      appendMarked(body, item.text, item.marks);
      row.append(body);
      if (item.cut) row.append(el("p", "muted search-context-bound", tr("cutMessage")));
      context.append(row);
    }
    if (data.after) context.append(el("p", "muted search-context-bound", tr("later")));
  }

  async function showPassage(result, button) {
    const view = { result, button, scrollTop: dialog.scrollTop, agentId: result.agentId, state: "loadingPassage" };
    selected = view;
    $("search-list-view").hidden = true;
    $("search-passage").hidden = false;
    renderPassage();
    updateTerminal();
    dialog.scrollTop = 0;
    $("search-passage-title").focus({ preventScroll: true });

    try {
      const passage = await api.read(result.ref);
      if (selected !== view) return;
      if (passage.error) throw new Error();
      view.passage = passage;
      view.agentId = passage.agentId;
      view.state = "";
    } catch {
      if (selected !== view) return;
      view.state = "passageFailed";
    }
    renderPassage();
    updateTerminal();
  }

  function backToResults() {
    const view = selected;
    if (!view) return;
    selected = null;
    $("search-passage").hidden = true;
    $("search-list-view").hidden = false;
    view.button.focus({ preventScroll: true });
    dialog.scrollTop = view.scrollTop;
  }

  function appendResults(items) {
    const rows = document.createDocumentFragment();
    let newAgent = false;
    for (const result of items) {
      if (result.agent && result.project?.dir) {
        const dir = result.project.dir;
        if (!foundAgents.has(dir)) foundAgents.set(dir, new Set());
        const names = foundAgents.get(dir);
        if (!names.has(result.agent)) {
          names.add(result.agent);
          newAgent = true;
        }
      }
      const row = el("li");
      const button = el("button", "search-result");
      button.type = "button";
      button.searchResult = result;
      button.onclick = () => showPassage(result, button);
      const excerpt = el("span", "search-excerpt");
      appendMarked(excerpt, result.excerpt, result.marks);
      button.append(el("span", "search-meta", meta(result)), excerpt);
      row.append(button);
      rows.append(row);
    }
    results.append(rows);
    if (newAgent) updateAgentOptions();
  }

  function applyUpdate(task, update) {
    if (task.state !== "working" || task.id !== update.id) return;
    appendResults(update.results);
    task.more ||= !!update.more;
    task.skipped ||= !!update.skipped;
    if (update.done) {
      const state = { end: "end", cancelled: "stopped", results: "limited", time: "limited", error: "failed" }[update.reason];
      setRunState(task, state || "failed");
    } else if (!task.announcement) {
      task.announcement = setTimeout(() => {
        task.announcement = null;
        if (run === task && task.state === "working") updateStatus();
      }, 500);
    }
  }

  async function startSearch(event) {
    event.preventDefault();
    if (!api || !session) return;
    const term = query.value.trim();
    if (term.length < 2) {
      query.setCustomValidity(tr("short"));
      query.reportValidity();
      return;
    }
    const view = session;
    const task = { id: null, pending: [], state: "working" };
    run = task;
    results.replaceChildren();
    setRunState(task, "working");
    const filters = { project: project.value || undefined, agent: agent.value || undefined };
    try {
      const answer = await api.start(term, filters);
      if (session !== view || run !== task) return;
      if (answer.error) {
        if (task.state === "working") setRunState(task, ["short", "long"].includes(answer.error) ? answer.error : "failed");
        return;
      }
      task.id = answer.id;
      const pending = task.pending;
      task.pending = [];
      if (task.state === "stopped") {
        await api.cancel(task.id);
        return;
      }
      for (const update of pending) applyUpdate(task, update);
    } catch {
      if (run === task) setRunState(task, "failed");
    }
  }

  if (api) {
    api.onUpdate(update => {
      if (run?.state !== "working") return;
      // Un premier lot peut arriver avant la réponse de start().
      if (run.id === null) run.pending.push(update);
      else applyUpdate(run, update);
    });
  }

  function dismiss(id) {
    if (!session) return;
    session = null;
    run = null;
    selected = null;
    results.replaceChildren();
    $("search-context").replaceChildren();
    if (dialog.open) dialog.close();
    if (api) api.close().catch(() => {});
    if (id) focusAgent(id);
  }

  trigger.onclick = async () => {
    if (dialog.open) return;
    const view = {};
    session = view;
    filterIssue = false;
    $("search-passage").hidden = true;
    $("search-list-view").hidden = false;
    stop.hidden = true;
    updateStatus();
    form.hidden = !api;
    dialog.showModal();
    dialog.scrollTop = 0;
    if (!api) return;

    try {
      const items = await window.squad.projects.list();
      if (session !== view) return;
      projects = items;
      replaceOptions(project, projects.map(item => [item.dir, item.name || item.dir]));
      updateAgentOptions();
    } catch {
      if (session !== view) return;
      filterIssue = true;
      updateStatus();
    }
  };

  dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener("close", () => { if (!dialog.open) dismiss(); });
  $("search-close").onclick = () => dismiss();
  $("search-back").onclick = backToResults;
  query.oninput = () => query.setCustomValidity("");
  query.onkeydown = event => {
    if (event.key !== "Escape" || event.isComposing) return;
    // Le champ de recherche intercepte normalement Échap pour effacer sa valeur.
    event.preventDefault();
    dismiss();
  };
  project.onchange = updateAgentOptions;
  form.onsubmit = startSearch;
  stop.onclick = async () => {
    const task = run;
    if (task?.state !== "working") return;
    setRunState(task, "stopped");
    if (!task.id) return;
    try {
      await api.cancel(task.id);
    } catch {
      if (run === task) setRunState(task, "failed");
    }
  };
  terminal.onclick = () => {
    if (tiles.has(selected?.agentId)) dismiss(selected.agentId);
    else if (selected) {
      selected.state = "terminalClosed";
      setText(passageStatus, tr(selected.state));
      updateTerminal();
    }
  };
  document.addEventListener("squad:view", updateTerminal);
  document.addEventListener("squad:lang", () => {
    updateStatus();
    for (const row of results.children) {
      const button = row.firstElementChild;
      setText(button.firstElementChild, meta(button.searchResult));
    }
    query.setCustomValidity("");
    if (selected) renderPassage();
  });
})();
