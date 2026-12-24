// Connecteurs (serveurs MCP) activés par projet, donnés aux agents au lancement : rien n'est écrit dans le projet.
// Seuls les connecteurs sans clé sont proposés ici.
const path = require("path");
const crypto = require("crypto");

const CATALOG = [
  { id: "blender", label: "Blender (3D par IA)", url: "https://github.com/ahujasid/blender-mcp", cmd: "uvx", args: ["mcp-for-blender"],
    desc: "L'agent pilote Blender ouvert sur ton PC. Demande : Blender, l'outil « uv » et l'add-on Blender." },
  { id: "shadcn", label: "shadcn/ui (composants web)", url: "https://ui.shadcn.com/docs/mcp", cmd: "npx", args: ["-y", "shadcn@latest", "mcp"],
    desc: "Officiel. Cherche et installe des composants d'interface (React/Tailwind)." },
  { id: "magicui", label: "Magic UI (animations web)", url: "https://github.com/magicuidesign/mcp", cmd: "npx", args: ["-y", "@magicuidesign/mcp@latest"],
    desc: "Officiel. Composants animés prêts à l'emploi." },
  { id: "lucide", label: "Lucide (icônes web)", url: "https://github.com/SeeYangZhi/lucide-icons-mcp", cmd: "npx", args: ["-y", "lucide-icons-mcp", "--stdio"],
    desc: "Communautaire (pas officiel). Recherche d'icônes, licence ISC." },
];

// Connecteurs fournis par une source perso : proposés « à approuver », jamais activés seuls.
// (blender-mcp : .mcp.json du dépôt arjun988/blender-skills ; ses variables d environnement ne sont pas reprises.)
const SEED = [
  { id: "blender-mcp", like: "blender", label: "blender-mcp (uvx, dépôt blender-skills)", cmd: "uvx", args: ["--python", "3.11", "blender-mcp"],
    desc: "Pilote Blender ouvert sur ton PC. Demande : Blender, l'outil « uv » et l'add-on Blender. Communautaire." },
];
const SECRET = /(api[-_]?key|token|secret|passw|bearer|authorization)|\b(sk|ghp|gho|xox[bpa]|AKIA)[-_A-Za-z0-9]{8,}|[0-9a-f]{32,}/i;
const UNSAFE = /[&|<>^%"`\r\n\x00]/; // lancé via cmd /c sous Windows : aucun caractère spécial
const hashOf = (c) => crypto.createHash("sha256").update(JSON.stringify([c.cmd, c.args])).digest("hex");

const store = require("./json-store");
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const idLists = (v) => isObject(v) && Object.values(v).every(Array.isArray); // { clé: [ids] }
const readJson = (file) => store.readJson(file, {}, idLists); // connectors.json : { projet: [ids] }
const readGrants = (file) => store.readJson(file, {}, (v) => isObject(v) && Object.values(v).every(idLists)); // { projet: { rôle: [ids] } }
const readList = (file) => store.readJson(file, [], Array.isArray);
const { norm: projectKey } = require("./keys");
const { t, tOr } = require("./i18n");

function createConnectors(dataDir) {
  const file = path.join(dataDir, "connectors.json");
  const customFile = path.join(dataDir, "connectors-custom.json");
  const grantFile = path.join(dataDir, "connector-grants.json");
  const write = store.writeJson;
  const activeIds = (dir) => (dir ? readJson(file)[projectKey(dir)] : null) || []; // aucun projet choisi : rien d activé

  // MCP perso (+ propositions de sources) ; approuvé seulement si la commande n a pas changé depuis le clic du joueur
  const custom = () => {
    const mine = readList(customFile);
    const all = mine.concat(SEED.filter((s) => !mine.some((m) => m.id === s.id)).map((s) => ({ ...s, seed: true })));
    return all.map((c) => ({ ...c, approved: !!c.approvedHash && c.approvedHash === hashOf(c) }));
  };
  // connecteurs du catalogue retirés par le joueur (restaurables)
  const removedFile = path.join(dataDir, "connectors-removed.json");
  const removedIds = () => store.readJson(removedFile, [], (v) => Array.isArray(v) && v.every((id) => typeof id === "string"));
  const all = () => CATALOG.filter((c) => !removedIds().includes(c.id)).map((c) => ({ ...c, builtin: true, approved: true })).concat(custom());
  const removed = () => CATALOG.filter((c) => removedIds().includes(c.id)).map(shown).map((c) => ({ id: c.id, label: c.label, desc: c.desc }));
  function restore(id) { write(removedFile, removedIds().filter((x) => x !== id)); }

  function addMcp(input = {}) {
    const label = String(input.label || "").trim().slice(0, 60);
    const cmd = String(input.cmd || "").trim();
    const args = Array.isArray(input.args) ? input.args.map(String) : [];
    if (!label) throw new Error(t("errors.connectors.labelMissing"));
    if (!/^[\w.-]+$/.test(cmd)) throw new Error(t("errors.connectors.command"));
    if (args.length > 20 || args.some((a) => a.length > 200 || UNSAFE.test(a))) throw new Error(t("errors.connectors.args"));
    if (SECRET.test(cmd + " " + args.join(" "))) throw new Error(t("errors.connectors.noSecret"));
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "mcp";
    if (all().some((c) => c.id === id || "sq_" + c.id === id)) throw new Error(t("errors.connectors.nameTaken"));
    const entry = { id, label, desc: String(input.desc || "").trim().slice(0, 200), cmd, args, approvedHash: "" };
    write(customFile, readList(customFile).concat(entry));
    return all().find((c) => c.id === id);
  }

  // Approbation = clic du joueur sur la commande exacte. Toute modification de la commande l annule.
  function approve(id, yes) {
    const mine = readList(customFile);
    let entry = mine.find((m) => m.id === id);
    if (!entry) {
      const seed = SEED.find((s) => s.id === id);
      if (!seed) throw new Error(t("errors.connectors.customUnknown"));
      entry = { ...seed, approvedHash: "" };
      mine.push(entry);
    }
    entry.approvedHash = yes ? hashOf(entry) : "";
    write(customFile, mine);
    if (!yes) { const a = readJson(file); for (const k of Object.keys(a)) a[k] = a[k].filter((x) => x !== id); write(file, a); }
    return all().find((c) => c.id === id);
  }

  function remove(id) {
    if (CATALOG.some((c) => c.id === id)) { if (!removedIds().includes(id)) write(removedFile, removedIds().concat(id)); }
    else {
    write(customFile, readList(customFile).filter((m) => m.id !== id));
    }
    const a = readJson(file); for (const k of Object.keys(a)) a[k] = a[k].filter((x) => x !== id); write(file, a);
    const g = readGrants(grantFile); for (const p of Object.values(g)) for (const r of Object.keys(p)) p[r] = p[r].filter((x) => x !== id); write(grantFile, g);
  }

  const grants = (dir, role) => (dir ? (((readGrants(grantFile)[projectKey(dir)]) || {})[role]) : null) || [];
  function grant(dir, role, id, on) {
    if (!dir) throw new Error(t("errors.connectors.noFolder"));
    const g = readGrants(grantFile);
    const p = g[projectKey(dir)] || (g[projectKey(dir)] = {});
    const set = new Set(p[role] || []);
    if (on) set.add(id); else set.delete(id);
    p[role] = [...set];
    write(grantFile, g);
  }

  // Affichage seulement : libellé/description traduits si le texte stocké est encore celui d'origine (jamais écrit sur disque).
  const shown = (c) => {
    const o = CATALOG.find((x) => x.id === c.id) || SEED.find((x) => x.id === c.id);
    if (!o) return c;
    return { ...c, label: c.label === o.label ? tOr("catalog." + c.id + ".name", c.label) : c.label, desc: c.desc === o.desc ? tOr("catalog." + c.id + ".desc", c.desc) : c.desc };
  };
  const list = (dir) => {
    const on = activeIds(dir);
    return all().filter((c) => c.approved).map(shown).map((c) => ({ id: c.id, label: c.label, desc: c.desc, url: c.url, on: on.includes(c.id), needsKey: false, hasKey: true }));
  };

  function toggle(dir, id, on) {
    if (!dir) throw new Error(t("errors.connectors.noFolder"));
    const known = all().find((c) => c.id === id);
    if (!known) throw new Error(t("errors.connectors.unknown"));
    if (on && !known.approved) throw new Error(t("errors.connectors.notApproved"));
    const store = readJson(file);
    const ids = new Set(activeIds(dir));
    if (on) ids.add(id); else ids.delete(id);
    store[projectKey(dir)] = [...ids];
    write(file, store);
    return list(dir);
  }

  // Ce qu'il faut passer à un agent au lancement.
  function launchFor(dir) {
    const on = activeIds(dir);
    return all().filter((c) => c.approved && on.includes(c.id)).map((c) => (process.platform === "win32"
      ? { name: "sq_" + c.id, command: "cmd", args: ["/c", c.cmd, ...c.args] }
      : { name: "sq_" + c.id, command: c.cmd, args: c.args }));
  }

  return { list, toggle, launchFor, all, shown, addMcp, approve, remove, restore, removed, grants, grant };
}

module.exports = { createConnectors, CATALOG };
