// Messagerie « squad » : petit serveur MCP (HTTP, 127.0.0.1) commun à Claude Code et Codex.
// Chaque agent a son jeton secret : c'est lui qui dit qui parle.
const http = require("http");
const crypto = require("crypto");
const { createTasks, wantsReport } = require("./tasks");

const MAX_MESSAGE = 20000;

const TOOLS = [
  { name: "list_agents", description: "Liste les agents de l'équipe de ton équipe.",
    inputSchema: { type: "object", properties: {} } },
  { name: "send_message", description: "Envoie un message à un autre agent. Il s'affiche dans sa fenêtre.",
    inputSchema: { type: "object", required: ["to", "message"], properties: {
      to: { type: "string", description: "Nom de l'agent, ex. chef, dev" },
      message: { type: "string" } } } },
  { name: "list_services", description: "Liste les services par API activés pour ce projet. L'application ajoute la clé : tu n'en as pas besoin.",
    inputSchema: { type: "object", properties: {} } },
  { name: "call_service", description: "Appelle un service activé. Une méthode autre que GET/HEAD demande l'accord du joueur.",
    inputSchema: { type: "object", required: ["service"], properties: {
      service: { type: "string", description: "Nom donné par list_services" },
      method: { type: "string", description: "GET par défaut" },
      path: { type: "string", description: "Suite de l'adresse de base, ex. search" },
      query: { type: "object", description: "Paramètres après ?" },
      body: { type: ["object", "array", "string"], description: "Corps JSON" },
      file: { type: "string", description: "Image, son ou modèle du projet à envoyer (POST multipart : body → champ « request », fichier → « fileContent », format Roblox)" },
      tool: { type: "string", description: "Service de type MCP : nom de l'outil (vide = liste des outils)" },
      arguments: { type: "object", description: "Service de type MCP : arguments de l'outil" } } } },
  { name: "list_catalog", description: "Cherche dans le catalogue d outils (connecteurs MCP) et de skills pas encore actifs pour toi. Sans mot : résumé par source.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Mot à chercher" } } } },
  { name: "request_catalog", description: "Demande au joueur d activer un outil ou un skill du catalogue pour ton rôle. Rien n est activé sans son clic. Tu seras relancé après ta tâche en cours.",
    inputSchema: { type: "object", required: ["id"], properties: {
      id: { type: "string", description: "Identifiant donné par list_catalog" },
      reason: { type: "string", description: "Pourquoi (1 phrase)" },
      role: { type: "string", description: "Chef seulement : rôle visé" } } } },
  { name: "list_links", description: "Liste les liens GitHub de référence donnés par le joueur (lecture seule). Aucun clone ni téléchargement.",
    inputSchema: { type: "object", properties: {} } },
  { name: "write_lesson", description: "Écrit une leçon durable dans le cerveau (Lecons/). Une par minute, jamais d écrasement, aucun secret. Pour un piège réel et réutilisable, pas pour un journal.",
    inputSchema: { type: "object", required: ["title", "problem", "solution"], properties: {
      title: { type: "string", description: "Titre court (100 car. max)" },
      problem: { type: "string", description: "Le piège ou le besoin" },
      solution: { type: "string", description: "Ce qui marche" },
      category: { type: "string", description: "Dossier : General, Roblox, UEFN, Web, Electron… (General par défaut)" },
      tags: { type: "array", items: { type: "string" }, description: "Mots-clés (6 max)" },
      project: { type: "string", description: "Projet concerné (facultatif)" } } } },
  { name: "search_lessons", description: "Cherche dans les leçons du cerveau (Lecons/). Utile avant de toucher un sujet déjà rencontré.",
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string", description: "Mots à chercher" } } } },
  { name: "task_done", description: "Ta tâche est finie, notée au journal, et tu n'attends rien : ton contexte sera vidé (/clear) si c'est utile. Jamais en pleine tâche ni avec le verrou UEFN.",
    inputSchema: { type: "object", properties: {} } },
  { name: "inbox", description: "Lit les messages reçus pas encore affichés dans ta fenêtre.",
    inputSchema: { type: "object", properties: {} } },
];

function createBus({ onConnected = () => {}, onMessage = () => {}, onDone = () => "", onUnreturned = () => {}, services = null, catalog = null, links = null, lessons = null } = {}) {
  const tasks = createTasks();
  const peers = new Map(); // jeton -> { name, role, engine, team, queue }
  let server = null;
  let url = "";

  const teammates = (me) => [...peers.values()].filter((p) => p !== me && p.team === me.team);

  function register({ name, role, engine, team, projectDir, filesDir }) {
    const token = crypto.randomBytes(24).toString("hex");
    const peer = { name, role, engine, team, projectDir, filesDir: filesDir || projectDir, queue: [] };
    peers.set(token, peer);
    return { token, peer, remove: () => peers.delete(token) };
  }

  function callTool(me, tool, args = {}) {
    if (tool === "task_done") {
      // un rapport dû à un coéquipier doit partir AVANT task_done (le chef n'est pas concerné)
      if (me.role !== "chef") {
        const gate = tasks.gate(me.team, me.name);
        if (gate.block) throw new Error(`Rapport non rendu à ${gate.requesters.map((r) => "@" + r).join(", ")} : envoie-le avec send_message puis rappelle task_done.`);
        if (gate.abandoned) onUnreturned({ team: me.team, worker: me.name, requesters: gate.abandoned });
      }
      return onDone(me);
    }
    if (tool === "list_catalog") return catalog ? catalog.search(me, args.query) : "Aucun catalogue.";
    if (tool === "request_catalog") {
      if (!catalog) throw new Error("Aucun catalogue.");
      return catalog.request(me, args);
    }
    if (tool === "write_lesson") {
      if (!lessons) throw new Error("Cerveau indisponible.");
      return lessons.write(me, args);
    }
    if (tool === "search_lessons") {
      if (!lessons) throw new Error("Cerveau indisponible.");
      return lessons.search(args);
    }
    if (tool === "list_links") return links ? (links.block() || "Aucun lien.") : "Aucun lien.";
    // grant_skill : débranché (plus listé dans TOOLS). Réactiver avec SKILLS_ON dans catalog.js.
    if (tool === "list_services") return services ? services.describe(me.projectDir) : "Aucun service.";
    if (tool === "call_service") {
      if (!services) throw new Error("Aucun service.");
      return services.call(me.projectDir, me.name, args, me.filesDir);
    }
    if (tool === "list_agents") {
      const lines = teammates(me).map((p) => `@${p.name} (${p.role}, ${p.engine}${p.paused ? ", en pause" : ""})`);
      return lines.length ? lines.join("\n") : "Tu es seul pour le moment.";
    }
    if (tool === "send_message") {
      const to = String(args.to || "").trim().replace(/^@/, "").toLowerCase();
      const text = String(args.message || "").trim();
      if (!text) throw new Error("Message vide.");
      if (text.length > MAX_MESSAGE) throw new Error("Message trop long : écris-le dans un fichier et envoie le chemin.");
      const dest = teammates(me).find((p) => p.name === to);
      if (!dest) throw new Error(`Aucun agent « ${to} ». Présents : ${teammates(me).map((p) => p.name).join(", ") || "personne"}.`);
      if (dest.paused) throw new Error(`@${dest.name} est en pause : message non envoyé. Attends que le joueur le reprenne.`);
      const msg = { from: me.name, to: dest.name, text, time: Date.now() };
      dest.queue.push(msg);
      tasks.sent(me.team, me.name, dest.name, msg.time, wantsReport(text, me.role === "chef"));
      onMessage(msg);
      return `Message déposé pour @${dest.name}. S'il répond, sa réponse arrivera dans ta fenêtre.`;
    }
    if (tool === "inbox") {
      const msgs = me.queue.splice(0);
      return msgs.length ? msgs.map((m) => `[Message de @${m.from}] ${m.text}`).join("\n\n") : "Aucun message en attente.";
    }
    throw new Error("Outil inconnu : " + tool);
  }

  async function rpc(me, req) {
    const reply = (result) => ({ jsonrpc: "2.0", id: req.id, result });
    switch (req.method) {
      case "initialize":
        onConnected(me);
        return reply({
          protocolVersion: (req.params && req.params.protocolVersion) || "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "squad", version: "0.1.0" },
        });
      case "ping": return reply({});
      case "tools/list": return reply({ tools: TOOLS });
      case "tools/call":
        try {
          const text = await callTool(me, req.params && req.params.name, req.params && req.params.arguments);
          return reply({ content: [{ type: "text", text }] });
        } catch (e) {
          return reply({ content: [{ type: "text", text: e.message }], isError: true });
        }
      default:
        return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "Méthode inconnue" } };
    }
  }

  function handle(req, res) {
    const end = (code, body) => {
      res.writeHead(code, body ? { "content-type": "application/json" } : {});
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const me = peers.get((req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
    // une page web n'a rien à faire ici (en-tête Origin)
    if (req.headers.origin) return end(403);
    if (!me) return end(401);
    if (req.url !== "/mcp") return end(404);
    if (req.method !== "POST") return end(405);
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (d) => { raw += d; if (raw.length > 1e6) req.destroy(); });
    req.on("end", async () => {
      let body;
      try { body = JSON.parse(raw); } catch (e) { return end(400); }
      const list = Array.isArray(body) ? body : [body];
      const out = await Promise.all(list.filter((m) => m && m.method && m.id !== undefined).map((m) => rpc(me, m)));
      if (!out.length) return end(202);
      end(200, Array.isArray(body) ? out : out[0]);
    });
  }

  function start() {
    return new Promise((resolve, reject) => {
      server = http.createServer(handle);
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        url = `http://127.0.0.1:${server.address().port}/mcp`;
        resolve(url);
      });
    });
  }

  // message de l'application elle-même à un agent
  function notify(team, to, text) {
    const dest = [...peers.values()].find((p) => p.team === team && p.name === to);
    if (dest) dest.queue.push({ from: "squad", to, text, time: Date.now() });
  }

  // Rappels de rapport : à appeler régulièrement. quietFor(team, nom) = ms depuis la dernière sortie de l'agent.
  function tasksTick(now, quietFor) {
    for (const d of tasks.due(now, quietFor)) notify(d.team, d.worker, `Tu n'as pas rendu ton rapport à @${d.requester}.`);
  }
  const forgetTasks = (team, name) => tasks.forget(team, name);

  return { start, register, notify, delegated: (team, name) => tasks.given(team, name), delegatedTo: (team, name) => tasks.givenTo(team, name), tasksTick, forgetTasks, url: () => url, stop: () => server && server.close() };
}

module.exports = { createBus };
