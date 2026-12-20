// Catalogue commun : skills + connecteurs MCP. Liste, préréglages par rôle, index court pour les agents,
// et demandes d'activation faites par un agent (toujours confirmées par le joueur).
"use strict";

// Skills débranchés (décision : les agents piochent via l'écran Liens). Mettre true pour réactiver.
const SKILLS_ON = false;
const INDEX_MAX = 1500;     // caractères d'index dans les consignes
const SHARED_MAX = 1200;    // caractères de la liste des skills activés pour les autres rôles
const SOURCE_PRESET_MAX = 6; // une source plus grosse n'est jamais pré-cochée (consignes limitées)
const cut = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

// confirm({agent, role, kind, label, cmd, reason, restart:{engines:[..]}}) → Promise<boolean>
// relaunch(projectDir, role, note) : relance les agents de ce rôle quand ils sont au repos
function createCatalog({ dataDir, skills, connectors, roles, confirm = async () => false, relaunch = () => {} }) {
  const roleOf = (id, dir) => roles.find(id, dir) || { id };
  const tools = (r) => r.tools || null;

  function mcpState(dir, role, c) {
    if (!c.approved) return "pending";
    const r = roleOf(role, dir);
    const onProject = connectors.list(dir).some((x) => x.id === c.id && x.on);
    if (!onProject) return "off";
    if (!role) return "on";
    return !tools(r) || tools(r).includes(c.id) || connectors.grants(dir, role).includes(c.id) ? "on" : "off";
  }

  function entries(dir, role) {
    const out = [];
    const allRoles = roles.list();
    for (const raw of connectors.all()) {
      const c = connectors.shown(raw);
      out.push({ kind: "mcp", id: c.id, label: c.label, desc: c.desc || "", state: mcpState(dir, role, c), builtin: !!c.builtin,
        recommendedFor: allRoles.filter((x) => (x.tools || []).includes(c.like || c.id)).map((x) => x.id),
        cmd: c.cmd ? [c.cmd, ...(c.args || [])].join(" ") : "" });
    }
    let active = [];
    const actives = (rid) => skills.active(dataDir, dir, rid);
    if (role) active = actives(role);
    else for (const x of allRoles) active = active.concat(actives(x.id));
    const customSources = new Set(skills.sources(dataDir).filter((s) => s.custom).map((s) => s.id));
    for (const k of skills.list(dataDir)) {
      out.push({ kind: "skill", id: k.id, label: k.name, desc: k.description || "", source: k.source, alerts: k.alerts || [],
        state: !k.approved ? "missing" : active.includes(k.id) ? "on" : "off",
        builtin: !customSources.has(k.source),
        recommendedFor: allRoles.filter((x) => (x.skills || []).includes(k.source)).map((x) => x.id) });
    }
    return out;
  }

  const list = (dir, role) => entries(dir, role);

  function toggle(dir, role, kind, id, on) {
    if (!role) throw new Error("Rôle manquant.");
    if (kind === "skill") { skills.setActive(dataDir, dir, role, id, !!on); return list(dir, role); }
    if (kind !== "mcp") throw new Error("Type inconnu.");
    const c = connectors.all().find((x) => x.id === id);
    if (!c) throw new Error("Connecteur inconnu.");
    const r = roleOf(role, dir);
    if (on) {
      if (!c.approved) throw new Error("Connecteur pas approuvé : approuve-le d'abord.");
      connectors.toggle(dir, id, true);
      if (tools(r) && !tools(r).includes(id)) connectors.grant(dir, role, id, true);
    } else {
      connectors.grant(dir, role, id, false);
      // un rôle sans liste d'outils (ex. chef) n'a pas de désactivation par rôle : il ne peut que suivre le projet.
      // Un connecteur de base du métier ne se retire aussi que pour tout le projet.
      if (!tools(r) || tools(r).includes(id)) connectors.toggle(dir, id, false);
    }
    return list(dir, role);
  }

  // Cases à pré-cocher à la création d'un projet.
  function presets(roleIds) {
    const out = {};
    const installed = skills.list(dataDir).filter((k) => k.approved);
    for (const id of roleIds || []) {
      const r = roleOf(id);
      const sk = [];
      for (const source of r.skills || []) {
        const mine = installed.filter((k) => k.source === source);
        if (mine.length && mine.length <= SOURCE_PRESET_MAX) sk.push(...mine.map((k) => k.id));
      }
      const approved = new Set(connectors.all().filter((c) => c.approved).map((c) => c.id));
      out[id] = { skills: sk, mcp: (r.tools || []).filter((t) => approved.has(t)) };
    }
    return out;
  }

  function remove(kind, id) {
    if (kind === "mcp") return connectors.remove(id);
    if (kind === "skill") return skills.remove(dataDir, id);
    throw new Error("Type inconnu.");
  }

  // Index court des choses utiles pas encore actives pour ce rôle (chef : tout le catalogue).
  function indexFor(dir, role) {
    let all;
    try { all = entries(dir, role); } catch (e) { return ""; }
    const off = all.filter((e) => (e.kind === "mcp" && e.state === "off") || (e.kind === "mcp" && e.state === "pending") || (SKILLS_ON && e.state === "off"));
    const chef = role === "chef";
    const pick = off.filter((e) => chef || e.recommendedFor.includes(role));
    if (!pick.length) return "";
    const lines = [];
    for (const e of pick.filter((x) => x.kind === "mcp")) lines.push(`- ${e.id} (MCP${e.state === "pending" ? ", à approuver" : ""}) : ${cut(e.desc || e.label, 70)}`);
    const bySource = new Map();
    for (const e of pick.filter((x) => x.kind === "skill")) bySource.set(e.source, (bySource.get(e.source) || []).concat(e));
    for (const [source, list] of bySource) lines.push(`- skills ${source} (${list.length}) : ${list.slice(0, 3).map((x) => x.id).join(", ")}${list.length > 3 ? ", …" : ""}`);
    let text = "## Catalogue (non activé)\nOutils et skills que le joueur peut activer pour toi. list_catalog(mot) cherche ; request_catalog(id, raison) demande : le joueur doit cliquer, tu seras relancé après ta tâche.\n";
    let shown = 0;
    for (const l of lines) { if ((text + l).length > INDEX_MAX - 20) break; text += l + "\n"; shown++; }
    if (shown < lines.length) text += `+${lines.length - shown} autres : list_catalog.\n`;
    return text.trimEnd();
  }

  function search(me, query) {
    const q = String(query || "").trim().toLowerCase();
    const all = entries(me.projectDir, me.role).filter((e) => e.state !== "on" && (SKILLS_ON || e.kind === "mcp"));
    if (!q) {
      const src = new Map();
      for (const e of all) { const k = e.kind === "mcp" ? "MCP" : "skills " + e.source; src.set(k, (src.get(k) || 0) + 1); }
      return [...src].map(([k, n]) => `${k} : ${n}`).join("\n") + "\nPrécise un mot : list_catalog(\"blender\").";
    }
    const hit = all.filter((e) => (e.id + " " + e.label + " " + e.desc).toLowerCase().includes(q)).slice(0, 25);
    return hit.length ? hit.map((e) => `${e.id} [${e.kind}${e.state === "pending" ? ", à approuver" : e.state === "missing" ? ", pas installé : indisponible" : ""}] ${cut(e.desc || e.label, 80)}`).join("\n") : "Rien trouvé.";
  }

  let queue = Promise.resolve(); // une seule confirmation à la fois
  async function request(me, args = {}) {
    const id = String(args.id || "").trim();
    const target = String(args.role || me.role).trim();
    if (target !== me.role && me.role !== "chef") throw new Error("Seul le chef peut demander pour un autre rôle.");
    const e = entries(me.projectDir, target).find((x) => x.id === id);
    if (!e) throw new Error("Introuvable : « " + id + " ». Cherche avec list_catalog.");
    if (e.state === "on") return "Déjà actif pour le rôle « " + target + " ».";
    if (e.state === "missing") throw new Error("Ce skill n'est pas installé ou pas relu : le joueur doit l'installer dans l'écran Skills.");
    const cmd = e.kind === "mcp" ? e.cmd : "";
    const ask = queue.then(() => confirm({ agent: me.name, role: target, kind: e.kind, label: e.label, desc: e.desc, cmd, alerts: e.alerts, pending: e.state === "pending", reason: cut(args.reason, 200), engines: me.engines && me.engines(target) }));
    queue = ask.catch(() => {});
    if (!(await ask)) return "Refusé par le joueur. Continue sans.";
    if (e.kind === "mcp" && e.state === "pending") connectors.approve(id, true);
    toggle(me.projectDir, target, e.kind, id, true);
    relaunch(me.projectDir, target, `Catalogue : « ${e.label} » activé pour ton rôle. Reprends ta tâche.`);
    return "Accepté. « " + e.label + " » sera actif après ta relance, dès que ta tâche en cours est finie : termine ta réponse normalement.";
  }

  // Skills cochés pour les AUTRES rôles du projet : nom + 1 ligne (le contenu reste chez le rôle concerné).
  function sharedFor(dir, role) {
    if (!SKILLS_ON) return "";
    const mine = new Set(skills.active(dataDir, dir, role));
    const byId = new Map(skills.list(dataDir).filter((k) => k.approved).map((k) => [k.id, k]));
    const others = new Map();
    for (const r of roles.list()) for (const id of skills.active(dataDir, dir, r.id)) if (!mine.has(id) && byId.has(id) && !others.has(id)) others.set(id, byId.get(id));
    const chef = role === "chef";
    if (!others.size && !chef) return "";
    // la ligne du chef est réservée d'avance : la liste ne la fait jamais sortir de la limite
    const tail = chef ? "Chef : grant_skill(id, role) active un skill déjà relu chez un agent ; il sera relancé. Les connecteurs MCP restent au clic du joueur." : "";
    let text = "";
    if (others.size) {
      text = "## Skills du projet (activés pour d'autres agents)\nTu ne les as pas. Si l'un sert à ta tâche, demande-le au chef (send_message) : seul le chef peut t'en donner un.\n";
      const room = SHARED_MAX - tail.length - 4; // place pour la ligne « … » ajoutée si on coupe
      for (const k of others.values()) {
        const line = "- " + k.name + " : " + cut(k.description, 90) + "\n";
        if ((text + line).length > room) { text += "…\n"; break; }
        text += line;
      }
    }
    return (text + tail).trim();
  }

  // Chef seulement. Même effet qu'un clic du joueur pour un skill déjà relu, sans demande. Les connecteurs MCP ne passent pas ici.
  function grant(me, args = {}) {
    if (!SKILLS_ON) throw new Error("Skills débranchés : les dépôts se trouvent dans l'écran Liens.");
    if (me.role !== "chef") throw new Error("Réservé au chef.");
    const id = String(args.id || "").trim();
    const target = String(args.role || "").trim();
    if (!id || !target) throw new Error("Donne id et role.");
    const k = skills.list(dataDir).find((x) => x.id === id);
    if (!k) throw new Error("Skill introuvable : « " + id + " ». Cherche avec list_catalog.");
    if (!k.approved) throw new Error("Skill pas relu : le joueur doit le valider dans l'écran Skills.");
    if (!roles.find(target, me.projectDir)) throw new Error("Rôle inconnu : " + target + ".");
    skills.setActive(dataDir, me.projectDir, target, id, true);
    relaunch(me.projectDir, target, `Skill « ${k.name} » activé pour ton rôle par le chef. Reprends ta tâche.`);
    return `« ${k.name} » activé pour « ${target} ». L'agent sera relancé après sa tâche en cours.`;
  }

  const budget = (dir, role) => skills.budgetFor(dataDir, dir, role);
  return { budget, list, toggle, presets, remove, indexFor, search, request, sharedFor, grant };
}

module.exports = { createCatalog };
