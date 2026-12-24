"use strict";

(() => {
  const api = window.squad.team;
  const dialog = $("team-dialog");
  const trigger = $("team-btn");
  const tr = (key, vars) => t("team." + key, vars);
  const local = (fr, en) => document.documentElement.lang === "en" ? en : fr;
  const label = (name) => "@" + name;
  const engineName = (id) => id === "codex" ? "Codex" : id === "claude" ? "Claude" : id;
  function roleName(id) {
    const role = roles.find(r => r.id === id);
    return role ? roleLabel(role) : id;
  }
  const needsPlayer = (a) => a.state === "waiting" || a.state === "permission";
  const canAnswer = (a) => a.state === "waiting" && a.canReply === true && !a.question?.cut && !!a.question?.id;
  const sameProject = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  let status = [];
  let directory;
  let revision = 0;
  let listVersion = 0;
  let roster = "";

  function button(text, action, style = "") {
    const b = el("button", "btn " + style, text);
    b.type = "button";
    b.onclick = action;
    return b;
  }

  function report(target, text) {
    if (target.textContent !== text) target.textContent = text;
  }

  function errorText(error) {
    return String(error.message || error).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
  }

  // Garder les nœuds en place pendant la saisie et la navigation au clavier.
  function reconcile(container, items, key, create, update) {
    const rows = new Map([...container.children].map(row => [row.dataset.key, row]));
    for (const item of items) {
      const id = String(key(item));
      let row = rows.get(id);
      if (!row) {
        row = create(item);
        row.dataset.key = id;
        container.append(row);
      }
      rows.delete(id);
      update(row, item);
    }
    for (const row of rows.values()) {
      if (row.contains(document.activeElement)) $("team-title").focus({ preventScroll: true });
      row.remove();
    }
  }

  function terminal(id) {
    const tile = tiles.get(id);
    if (!tile) return report($("team-alert"), tr("gone"));
    dialog.close();
    focusAgent(id);
  }

  function agentRow(agent) {
    const row = el("button", "team-agent");
    row.type = "button";
    row.onclick = () => terminal(agent.agentId);
    row.append(el("strong"), el("span", "team-work"), el("span", "team-state"), el("span", "team-link", tr("terminal")));
    return row;
  }

  function updateAgent(row, a) {
    const [name, work, state] = row.children;
    report(name, label(a.name));
    report(work, a.job?.text || a.title || engineName(a.engine));
    const known = ["starting", "working", "finished", "waiting", "permission", "paused", "stopped", "idle"];
    report(state, a.error && a.state === "unknown" ? tr("failed") :
      a.state === "idle" && a.waitingOn?.length
      ? tr("waitingOn", { names: a.waitingOn.map(label).join(", ") })
      : tr(known.includes(a.state) ? a.state : "unknown"));
    row.dataset.state = a.state;
  }

  // Les anciens brouillons restent accessibles, hors du décompte des réponses attendues.
  const drafts = el("section");
  const draftTitle = el("h3");
  const draftList = el("div");
  draftTitle.id = "team-drafts-title";
  drafts.setAttribute("aria-labelledby", draftTitle.id);
  drafts.hidden = true;
  drafts.append(draftTitle, draftList);
  $("team-questions").parentElement.after(drafts);

  function questionRow(a) {
    const row = el("article", "team-question");
    const line = el("div", "team-line");
    const who = el("strong");
    const question = el("span", "team-grow team-text");
    const view = button(tr("terminal"), () => terminal(a.agentId));
    view.setAttribute("aria-label", tr("terminal") + " · " + label(a.name));
    const editor = el("div", "team-editor");
    editor.hidden = true;
    const input = el("textarea");
    input.rows = 2;
    input.maxLength = 4000;
    input.setAttribute("aria-label", tr("replyTo", { name: label(a.name) }));
    const answer = button(tr("answer"), () => {
      editor.hidden = false;
      answer.hidden = true;
      input.focus();
    }, "primary");
    answer.setAttribute("aria-label", tr("answer") + " · " + label(a.name));
    const result = el("div", "team-feedback");
    result.setAttribute("role", "status");
    const replaced = el("strong", "team-feedback");
    replaced.setAttribute("role", "status");
    const discard = button("", () => {
      if (input.readOnly) return;
      row.remove();
      drafts.hidden = !draftList.childElementCount;
      const next = draftList.querySelector("textarea") || $("team-questions").querySelector("button:not([hidden])");
      (next || $("team-title")).focus();
    });
    replaced.hidden = discard.hidden = true;
    const send = button(tr("send", { name: label(a.name) }), async () => {
      if (row.obsolete) return;
      if (!input.value.trim()) return report(result, tr("emptyReply"));
      if (!canAnswer(row.current) || row.current.question.id !== a.question.id) return;
      if (row.blocked || row.sent) return;
      const id = a.question.id;
      send.setAttribute("aria-disabled", "true");
      if (input.readOnly) return;
      input.readOnly = true;
      report(result, tr("sending"));
      let response;
      try {
        response = await api.reply(a.agentId, id, input.value);
      } catch {
        response = { reason: "unconfirmed" };
      }
      input.readOnly = false;
      send.removeAttribute("aria-disabled");
      const reason = response.reason;
      const focused = row.contains(document.activeElement) && dialog.open;
      if (response.sent) {
        row.sent = true;
        report(result, tr("sent"));
        input.value = "";
        editor.hidden = true;
        answer.hidden = true;
        if (focused && !row.obsolete) view.focus();
      } else {
        const reasons = ["empty", "long", "command", "changed", "busy", "draft", "dialog", "unsure", "gone", "unconfirmed"];
        report(result, tr(reason === "empty" ? "emptyReply" : reasons.includes(reason) ? reason : "unsure"));
        send.hidden = !["empty", "long", "busy", "changed"].includes(reason);
        row.blocked = send.hidden;
        send.disabled = row.current.question?.id !== id || !canAnswer(row.current);
        if ((send.hidden || send.disabled) && focused && !row.obsolete) view.focus();
      }

      refresh();
    }, "primary");
    editor.append(input, send);
    line.append(who, replaced, question, answer, view, discard);
    row.asDraft = obsolete => {
      row.obsolete = obsolete;
      input.setAttribute("aria-label", obsolete
        ? local("Brouillon pour ", "Draft for ") + label(a.name)
        : tr("replyTo", { name: label(a.name) }));
      replaced.hidden = discard.hidden = !obsolete;
      view.hidden = obsolete;
      if (!obsolete) return;
      answer.hidden = send.hidden = true;
      discard.disabled = input.readOnly;
      report(replaced, local("Question remplacée", "Question replaced"));
      report(discard, local("Effacer ce brouillon", "Delete this draft"));
      discard.setAttribute("aria-label", discard.textContent + " · " + label(a.name));
    };
    row.append(line, editor, result);
    row.update = current => {
      row.current = current;
      report(who, label(current.name));
      const valid = canAnswer(current) && current.question.id === a.question?.id;
      if (input.readOnly) return;
      if (valid && !row.blocked) send.hidden = send.disabled = false;
      if (!valid && !editor.hidden) {
        answer.hidden = send.hidden = true;
        if (!row.blocked) report(result, tr("changed"));
        return;
      }
      report(question, current.state === "permission" ? tr("permission") :
        (current.question?.full || current.question?.text || "") + (current.question?.cut ? "…" : "") || tr(current.state === "waiting" ? "waiting" : "unknown"));
      answer.hidden = !valid || !editor.hidden || row.sent;
    };
    row.hasDraft = () => input.readOnly || !!input.value;
    return row;
  }

  function refresh() {
    const agents = status.filter(a => sameProject(a.projectDir, projectDir));
    const waiting = agents.filter(needsPlayer);
    for (const badge of [$("team-count"), $("team-number")]) {
      report(badge, String(waiting.length));
      badge.toggleAttribute("data-wait", waiting.length > 0);
    }
    trigger.setAttribute("aria-label", tr("title") + " · " + tr("attention") + " · " + waiting.length);
    if (!dialog.open) return;
    if (directory !== projectDir) return dialog.close();
    const questions = $("team-questions");
    const questionKey = a => JSON.stringify([a.agentId, a.question?.id]);
    const current = new Set(waiting.map(questionKey));
    for (const row of [...questions.children]) {
      if (row.hasDraft() && !current.has(row.dataset.key)) {
        draftList.moveBefore(row, null);
      }
    }
    for (const row of [...draftList.children]) {
      if (row.sent) row.remove();
      else if (current.has(row.dataset.key)) questions.moveBefore(row, null);
      else row.asDraft(true);
    }
    report(draftTitle, local("Brouillons", "Drafts"));
    drafts.hidden = !draftList.childElementCount;
    $("team-none").hidden = !!waiting.length;
    $("team-empty").hidden = !!agents.length;
    $("team-save").disabled = !agents.length;
    reconcile(questions, waiting, questionKey, questionRow, (row, a) => {
      if (row.obsolete) row.asDraft(false);
      row.update(a);
    });
    reconcile($("team-agents"), agents, a => a.agentId, agentRow, updateAgent);
    const next = JSON.stringify(agents.map(a => [a.agentId, a.state === "stopped"]));
    if (roster !== next) {
      roster = next;
      for (const row of $("team-list").children) row.check();
    }
  }


  function editName(host, origin, team) {
    const form = el("form", "team-line");
    const input = el("input", "team-grow");
    input.required = true;
    input.value = team?.name || "";
    input.placeholder = tr("name");
    input.setAttribute("aria-label", tr("name"));
    const submit = button(team ? tr("rename") : tr("save"), null, "primary");
    submit.type = "submit";
    const message = el("span", "team-feedback");
    message.setAttribute("role", "alert");
    form.append(input, submit, button(tr("cancel"), () => {
      host.replaceChildren();
      origin.focus();
    }), message);
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      const dir = directory;
      try {
        if (team) await api.rename(dir, team.id, input.value.trim());
        else await api.save(dir, input.value.trim());
        if (!form.isConnected || dir !== directory) return;
        host.replaceChildren();
        origin.focus();
        report($("team-note"), tr(team ? "renamed" : "saved"));
        loadTeams();
      } catch (error) {
        report(message, errorText(error));
        submit.disabled = false;
      }
    };
    host.replaceChildren(form);
    input.select();
    input.focus();
  }

  // Le serveur vérifie son empreinte au lancement. L’aperçu inclut aussi les déconnexions.
  function previewKey(data) {
    return JSON.stringify([data.stamp, data.agents.map(a => a.connected === false)]);
  }

  function savedRow(team) {
    const row = el("article", "team-saved");
    const line = el("div", "team-line");
    const summary = el("div", "team-grow");
    summary.append(el("strong"), el("div", "muted"));
    const editor = el("div");
    const plan = el("div", "team-plan");
    plan.hidden = true;
    const review = button(tr("review"), () => {
      showPlan(plan.hidden);
      if (!plan.hidden) row.check();
    });
    review.setAttribute("aria-expanded", "false");
    const rename = button(tr("rename"), () => editName(editor, rename, row.team));
    const remove = button(tr("delete"), () => {
      const confirm = button(tr("delete"), async () => {
        confirm.disabled = true;
        try {
          await api.remove(directory, team.id);
          if (!row.isConnected) return;
          $("team-save").focus();
          report($("team-note"), tr("deleted"));
          loadTeams();
        } catch (error) {
          confirm.disabled = false;
          report(message, errorText(error));
        }
      }, "danger");
      const message = el("span", "team-feedback");
      message.setAttribute("role", "alert");
      const cancel = button(tr("cancel"), () => {
        editor.replaceChildren();
        remove.focus();
      });
      const prompt = el("div", "team-line");
      prompt.append(el("span", "team-grow", tr("confirm", { name: row.team.name })), cancel, confirm, message);
      editor.replaceChildren(prompt);
      cancel.focus();
    });
    function showPlan(visible) {
      plan.hidden = !visible;
      review.setAttribute("aria-expanded", String(visible));
    }

    const choices = Object.create(null);
    const members = el("div");
    const message = el("div", "team-feedback");
    message.setAttribute("role", "status");
    let version = 0;
    let launching = false;
    let reviewedStamp;
    let displayedStamp;
    const launch = button(tr("openTeam"), async event => {
      if (event.detail > 1 || launching || launch.disabled) return;
      launching = true;
      launch.setAttribute("aria-disabled", "true");
      plan.inert = true;
      const dir = directory;
      report(message, "");
      try {
        const data = await row.check(true);
        if (!data || !data.missing) return;
        const preview = previewKey(data);
        const warning = data.agents.some(a => !a.open && !a.skip && (a.roleChanged || a.connected === false));
        if (!data.ready || (displayedStamp && displayedStamp !== preview) || (warning && reviewedStamp !== preview)) {
          showPlan(true);
          reviewedStamp = preview;
          report(message, tr("reviewAgain"));
          return;
        }
        const result = await api.launch(dir, team.id, choices, { cols: 80, rows: 24 }, data.stamp);
        for (const agent of result.agents) ensureTile(agent);
        layout();
        if (!row.isConnected) return;
        const notices = result.errors.map(x => label(x.name) + " · " + x.message);
        if (result.agents.length) notices.unshift(tr("startedNames", { names: result.agents.map(x => label(x.name)).join(", ") }));
        if (result.changed || result.problems.length) {
          showPlan(true);
          notices.push(tr("reviewAgain"));
        }
        report(message, notices.join("\n"));
      } catch (error) {
        report(message, errorText(error));
      } finally {
        launching = false;
        plan.inert = false;
        launch.removeAttribute("aria-disabled");
        if (row.isConnected) row.check();
      }
    }, "primary");
    line.append(summary, launch, review, rename, remove);
    plan.append(members);
    row.append(line, editor, plan, message);

    // Les mises à jour préparent le bouton. Seul un clic peut lancer des agents.
    row.check = async (opening = false) => {
      if (launching && !opening) return;
      const request = ++version;
      try {
        const data = await api.plan(directory, team.id, choices);
        if (!row.isConnected || request !== version || directory !== projectDir) return;
        const complete = data.agents.every(a => a.open);
        report(launch, tr(complete ? "teamOpen" : "openTeam"));
        launch.setAttribute("aria-label", launch.textContent + " · " + row.team.name);
        launch.disabled = !data.missing;
        if (!opening) {
          displayedStamp = previewKey(data);
          if (!plan.hidden) reviewedStamp = displayedStamp;
        }
        if (plan.hidden && !opening) return;
        reconcile(members, data.agents, a => a.key, () => el("div", "team-member"), (node, a) => {
          const signature = JSON.stringify([a, choices[a.key]?.account, currentLanguage()]);
          if (node.signature === signature) return;
          node.signature = signature;
          const hadFocus = node.contains(document.activeElement);
          const config = [label(a.name), roleName(a.role), engineName(a.engine), a.model, effortLabel(a.effort), a.accountLabel || t("accounts.projectAccount")];
          node.replaceChildren(el("span", "", config.filter(Boolean).join(" · ")));
          if (a.open) return node.append(el("span", "team-state", tr("already")));
          if (hadFocus) {
            node.tabIndex = -1;
            node.focus({ preventScroll: true });
          }
          if (a.skip) {
            const restore = button(tr("include"), () => {
              choices[a.key].skip = false;
              row.check();
            });
            node.append(el("span", "muted", tr("skipped")), restore);
            return;
          }
          if (a.roleChanged) node.append(el("span", "team-feedback", tr("roleChanged")));
          if (a.connected === false) node.append(el("span", "muted", tr("offline")));
          for (const issue of a.problems) {
            node.append(el("span", "team-feedback", tr("problem." + issue, {
              name: label(a.name), account: a.accountLabel || t("accounts.projectAccount")
            })));
          }
          if (a.problems.length) {
            resolveChoices(node, a, choices, row.check).catch(e => report(message, errorText(e)));
            const skip = button(tr("skip"), () => {
              choices[a.key] = { ...choices[a.key], skip: true };
              row.check();
            });
            skip.setAttribute("aria-label", tr("skip") + " · " + label(a.name));
            node.append(skip);
          }
        });
        if (!data.missing && !message.textContent) report(message, tr(complete ? "complete" : "nothing"));
        if (data.missing && [tr("complete"), tr("nothing")].includes(message.textContent)) report(message, "");
        return data;
      } catch (error) {
        report(message, errorText(error));
      }
    };
    row.update = value => {
      const first = !row.team;
      row.team = value;
      report(summary.firstChild, value.name);
      report(summary.lastChild, value.agents.map(a => [label(a.name), roleName(a.role), engineName(a.engine)].filter(Boolean).join(" · ")).join(", "));
      if (first) row.check();
      for (const b of [launch, review, rename, remove]) b.setAttribute("aria-label", b.textContent + " · " + value.name);
    };
    return row;
  }

  async function resolveChoices(node, agent, choices, check) {
    const { role, engine, problems, key } = agent;
    const controls = el("div", "team-line");
    node.append(controls);
    function picker(field, title, options) {
      const select = el("select");
      select.setAttribute("aria-label", title + " · " + label(agent.name));
      select.add(new Option(title, "—"));
      select.options[0].disabled = true;
      select.selectedIndex = 0;
      for (const [value, text] of options) select.add(new Option(text, value));
      select.onchange = () => {
        const choice = choices[key] ||= {};
        choice[field] = field === "account" ? select.value || null : select.value;
        if (field === "model") choice.effort = "";
        check();
      };
      controls.append(select);
    }
    if (problems.includes("account")) {
      const accounts = (await window.squad.accounts.list()).filter(a => a.engine === engine);
      picker("account", tr("pick"), [["", t("accounts.projectAccount")], ...accounts.map(a =>
        [a.id, accountDisplayName(a) + (a.connected ? "" : " · " + t("accounts.disconnected"))])]);
    } else if (problems.includes("model") || problems.includes("effort")) {
      // Un compte choisi pour cette ouverture prime, y compris « compte du projet » (null).
      const choice = choices[key];
      const account = choice && Object.hasOwn(choice, "account") ? choice.account : (agent.account ?? null);
      const info = await window.squad.agents.modelChoices(role, engine, directory, account);
      if (problems.includes("model")) {
        picker("model", t("agentModel.model"), [["", t("agentModel.default")], ...info.models.map(m => [m.slug, m.display_name])]);
      } else {
        const levels = info.efforts[agent.model] || [];
        picker("effort", t("agentModel.effort"), [["", t("agentModel.default")], ...levels.map(x => [x, effortLabel(x)])]);
      }
    }
  }

  const readAlert = el("p", "team-feedback");
  readAlert.setAttribute("role", "alert");
  readAlert.hidden = true;
  $("team-unsaved").before(readAlert);

  async function loadTeams() {
    const version = ++listVersion;
    try {
      const teams = directory ? await api.list(directory) : [];
      // La lecture de la liste détecte les fichiers abîmés avant la consultation de l’avis.
      const damaged = directory && !teams.length && await api.readIssue();
      if (version !== listVersion || !dialog.open) return;
      $("team-unsaved").hidden = !!teams.length || !!damaged;
      readAlert.hidden = !damaged;
      report(readAlert, damaged ? local("Équipes illisibles, une copie a été gardée", "Saved teams couldn’t be read. A copy was kept.") : "");
      reconcile($("team-list"), teams, team => team.id, savedRow, (row, team) => row.update(team));
    } catch (error) {
      if (version === listVersion) report($("team-alert"), errorText(error));
    }
  }

  $("team-save").onclick = () => editName($("team-create"), $("team-save"));
  $("team-close").onclick = () => dialog.close();
  trigger.onclick = () => {
    directory = projectDir;
    report($("team-project"), directory ? shown(directory) : t("header.noFolder"));
    report($("team-note"), "");
    $("team-unsaved").hidden = true;
    readAlert.hidden = true;
    report($("team-alert"), directory ? "" : tr("noProject"));
    if ($("team-questions").dataset.dir !== (directory || "")) {
      $("team-questions").replaceChildren();
      draftList.replaceChildren();
      $("team-questions").dataset.dir = directory || "";
    }
    dialog.showModal();
    dialog.scrollTop = 0;
    refresh();
    loadTeams();
  };
  dialog.addEventListener("close", () => {
    ++listVersion;
    $("team-list").replaceChildren();
    $("team-create").replaceChildren();
  });
  document.addEventListener("squad:view", refresh);
  document.addEventListener("squad:lang", () => {
    refresh();
    for (const row of $("team-list").children) row.check();
  });

  api.onStatus(items => {
    revision++;
    status = items;
    refresh();
  });
  const initial = revision;
  api.status().then(items => {
    if (revision !== initial) return;
    status = items;
    refresh();
  }).catch(() => report($("team-count"), "?"));
})();
