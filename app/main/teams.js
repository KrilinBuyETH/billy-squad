// Équipes enregistrées, par projet : qui la compose et avec quels réglages. Jamais de conversation, clé, jeton ni dossier de compte.
// teams.json peut être modifié par n'importe quel programme du joueur : tout est revérifié à la lecture et au lancement.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { norm } = require("./keys");
const { t } = require("./i18n");
const { readJson, writeJson, problemOf } = require("./json-store");
const { cleanChoice, checkChoice } = require("./agent-model");

const MAX_FILE = 512 * 1024, MAX_TEAMS = 30, MAX_AGENTS = 20;
const ENGINES = ["claude", "codex"];
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/, ROLE = /^[a-z0-9][a-z0-9_-]{0,29}$/, ACCOUNT = /^[a-z0-9-]{1,60}$/, ID = /^[a-f0-9]{12}$/;
const matches = (re, v) => typeof v === "string" && re.test(v); // test() seul accepte ["dev"]
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const label = (v, max = 40) => (typeof v === "string" ? v.replace(/[\x00-\x1f\x7f-\x9f]|\p{Cf}/gu, " ").trim().slice(0, max) : "");
const hash = (v) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

// Champs recopiés un par un : rien d'autre ne passe.
function cleanAgent(a) {
  if (!isObject(a) || !matches(NAME, a.name) || !matches(ROLE, a.role) || !ENGINES.includes(a.engine)) return null;
  const { model, effort } = cleanChoice(a);
  const account = matches(ACCOUNT, a.account) ? a.account : null;
  return { name: a.name, role: a.role, engine: a.engine, model, effort, account, accountLabel: account ? label(a.accountLabel) : "", roleMark: matches(/^[a-f0-9]{16}$/, a.roleMark) ? a.roleMark : "" };
}
function cleanTeam(x) {
  if (!isObject(x) || !matches(ID, x.id) || !label(x.name) || !Array.isArray(x.agents)) return null;
  const names = new Set();
  const agents = x.agents.slice(0, MAX_AGENTS).map(cleanAgent).filter((a) => a && !names.has(a.name) && names.add(a.name));
  return agents.length ? { id: x.id, name: label(x.name), agents } : null;
}

// host (agents.js) : openAgents(dir), role(id, dir), rights(role), known(dir), remembered(entry, dir), start(entry, dir, size), list(engine, compte), ensure(comptes)
function createTeams({ dataDir, settings, accounts, host }) {
  const file = path.join(dataDir, "teams.json");
  function read() {
    let size = 0;
    try { size = fs.statSync(file).size; } catch (e) {}
    if (size > MAX_FILE) throw new Error(t("errors.team.file"));
    return new Map(Object.entries(readJson(file, {})));
  }
  // Fichier des équipes abîmé, copie gardée à côté ? Copie ratée : erreur, rien ne doit laisser croire qu'elle existe.
  function readIssue() {
    read();
    const problem = problemOf(file);
    if (problem && !problem.copy) throw new Error(t("errors.team.copyFailed"));
    return !!problem;
  }
  const teamsOf = (all, dir) => {
    const own = all.get(norm(dir)), ids = new Set();
    return (Array.isArray(own) ? own : []).slice(0, MAX_TEAMS).map(cleanTeam).filter((x) => x && !ids.has(x.id) && ids.add(x.id));
  };
  function change(dir, edit) {
    if (typeof dir !== "string" || !dir) throw new Error(t("errors.agents.unknownProject"));
    const all = read(), teams = edit(teamsOf(all, dir));
    if (teams.length) all.set(norm(dir), teams); else all.delete(norm(dir));
    writeJson(file, Object.fromEntries(all), { mode: 0o600 });
    return teams;
  }
  const shown = ({ id, name, agents }) => ({ id, name, agents: agents.map(({ roleMark, ...a }) => ({ ...a, accountLabel: liveLabel(a) })) });
  const liveLabel = (a) => { const found = a.account && accounts && accounts.get(a.account); return found && found.engine === a.engine ? found.label : a.accountLabel; };
  const list = (dir) => (typeof dir === "string" && dir ? teamsOf(read(), dir).map(shown) : []);
  const find = (teams, id) => { const x = teams.find((y) => y.id === id); if (!x) throw new Error(t("errors.team.unknown")); return x; };
  const roleMark = (role, engine) => hash([role, engine === "codex" ? host.rights(role) : null]);

  function freeName(teams, value, id) {
    const name = label(value);
    if (!name) throw new Error(t("errors.team.nameMissing"));
    if (teams.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new Error(t("errors.team.nameTaken"));
    return name;
  }

  // Photo des agents ouverts, prise ici : l'interface ne donne que le nom.
  function save(dir, value, id = null) {
    let saved;
    change(dir, (teams) => {
      if (id) find(teams, id);
      const name = freeName(teams, value, id);
      if (!id && teams.length >= MAX_TEAMS) throw new Error(t("errors.team.tooMany", { max: MAX_TEAMS }));
      const agents = host.openAgents(dir).map((a) => {
        const role = host.role(a.role, dir), account = a.accountId && accounts ? accounts.get(a.accountId) : null;
        return cleanAgent({ name: a.name, role: a.role, engine: a.engine, model: a.choice.model, effort: a.choice.effort, account: a.accountId || null, accountLabel: account ? account.label : "", roleMark: role ? roleMark(role, a.engine) : "" });
      }).filter(Boolean);
      if (!agents.length) throw new Error(t("errors.team.noAgents"));
      if (agents.length > MAX_AGENTS) throw new Error(t("errors.team.tooManyAgents", { max: MAX_AGENTS }));
      saved = { id: id || crypto.randomBytes(6).toString("hex"), name, agents };
      return id ? teams.map((x) => (x.id === id ? saved : x)) : teams.concat(saved);
    });
    return shown(saved);
  }
  function rename(dir, id, value) {
    const teams = change(dir, (all) => { find(all, id); const name = freeName(all, value, id); return all.map((x) => (x.id === id ? { ...x, name } : x)); });
    return shown(find(teams, id));
  }
  const remove = (dir, id) => change(dir, (teams) => { find(teams, id); return teams.filter((x) => x.id !== id); }).map(shown);

  // Agent déjà ouvert pour chaque membre : même nom d'abord, sinon même rôle et même assistant.
  function match(members, dir) {
    const free = new Set(host.openAgents(dir)), found = new Map();
    const same = (a, m) => a.role === m.role && a.engine === m.engine;
    for (const exact of [true, false]) for (const m of members) {
      if (found.has(m.name)) continue;
      const a = [...free].find((x) => same(x, m) && (!exact || x.name === m.name));
      if (a) { found.set(m.name, a); free.delete(a); }
    }
    return found;
  }

  // Compte utilisé par un membre : le sien, sinon celui du projet (null = Principal).
  const accountOf = (m, picks, dir) => { const pick = picks.get(m.name) || {}; return (Object.hasOwn(pick, "account") ? pick.account : m.account) || (accounts && accounts.projectAccounts(dir)[m.engine]) || null; };
  const picksOf = (choices) => new Map(isObject(choices) ? Object.entries(choices).filter(([, v]) => isObject(v)) : []);

  function build(dir, id, choices) {
    if (typeof dir !== "string" || !host.known(dir)) throw new Error(t("errors.agents.unknownProject"));
    const team = find(teamsOf(read(), dir), id), open = match(team.agents, dir);
    const picks = picksOf(choices);
    const entries = team.agents.map((m) => {
      const pick = picks.get(m.name) || {}, has = (k) => Object.hasOwn(pick, k);
      const agent = open.get(m.name), problems = [];
      const e = { key: m.name, name: m.name, role: m.role, engine: m.engine,
        model: has("model") ? pick.model : m.model, effort: has("effort") ? pick.effort : m.effort, account: has("account") ? pick.account || null : m.account };
      // compte effacé, le sien ou celui du projet : jamais remplacé en silence par « Principal »
      const used = accountOf(m, picks, dir), account = used && accounts ? accounts.get(used) : null;
      const lost = !!used && (!account || account.engine !== m.engine);
      const list = host.list(m.engine, lost ? null : used || "principal-" + m.engine);
      const role = host.role(m.role, dir);
      if (!role) problems.push("role");
      else {
        const valid = (wanted) => { try { checkChoice(settings, role, m.engine, wanted, cleanChoice(null), list); return true; } catch (err) { return false; } };
        if (!valid({ model: e.model, effort: "" })) problems.push("model");
        else if (!valid({ model: e.model, effort: e.effort })) problems.push("effort");
      }
      if (lost) problems.push("account");
      const real = account && !problems.includes("account") ? account.id : used ? null : "principal-" + m.engine;
      const running = !!agent && agent.status !== "exited";
      return { ...e, accountLabel: account ? account.label : e.account === m.account ? m.accountLabel : "", accountId: real, open: running, agentId: agent ? agent.id : null, skip: pick.skip === true, mark: role ? roleMark(role, m.engine) : "",
        roleChanged: !!(role && m.roleMark && roleMark(role, m.engine) !== m.roleMark), problems: running || pick.skip === true ? [] : problems };
    });
    const missing = entries.filter((e) => !e.open && !e.skip);
    // ce que le joueur a vu avant de cliquer ; tout changement oblige à remontrer le plan
    const stamp = hash(entries.map((e) => [e.key, e.role, e.engine, e.model, e.effort, e.accountId, e.open, e.skip, e.mark]));
    return { team, entries, missing, stamp };
  }

  async function plan(dir, id, choices) {
    // listes de modèles des comptes concernés : demandées si elles sont inconnues
    if (typeof dir === "string" && host.known(dir)) {
      const picks = picksOf(choices), team = find(teamsOf(read(), dir), id);
      await host.ensure(team.agents.map((m) => accountOf(m, picks, dir) || "principal-" + m.engine));
    }
    const known = accounts ? new Map((await accounts.list()).map((a) => [a.id, !!a.connected])) : new Map();
    const { team, entries, missing, stamp } = build(dir, id, choices);
    return { id: team.id, name: team.name, stamp, missing: missing.length, ready: missing.length > 0 && missing.every((e) => !e.problems.length),
      agents: entries.map(({ accountId, mark, ...e }) => ({ ...e, connected: known.has(accountId) ? known.get(accountId) : null })) };
  }

  // Sans attente entre le contrôle et le lancement : un double clic ne lance rien deux fois.
  function launch(dir, id, choices, size, stamp) {
    const now = build(dir, id, choices), result = { agents: [], errors: [], problems: [], changed: false };
    if (typeof stamp !== "string" || stamp !== now.stamp) return { ...result, changed: true };
    for (const e of now.missing) for (const problem of e.problems) result.problems.push({ key: e.key, name: e.name, problem });
    if (result.problems.length) return result;
    // ceux dont la conversation porte leur nom d'abord : un autre ne la prend pas
    for (const e of [...now.missing].sort((a, b) => host.remembered(b, dir) - host.remembered(a, dir))) {
      try { result.agents.push(host.start({ name: e.name, role: e.role, engine: e.engine, model: e.model, effort: e.effort, account: e.account, agentId: e.agentId }, dir, isObject(size) ? size : {})); }
      catch (err) { result.errors.push({ name: e.name, message: err.message }); }
    }
    return result;
  }

  return { list, readIssue, save, rename, remove, plan, launch };
}

module.exports = { createTeams };
