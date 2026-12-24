// Services par API ajoutés par le joueur. La clé est chiffrée sur ce PC et ne quitte jamais
// l'application : les agents demandent un appel, c'est l'application qui ajoute la clé.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const AUTH = ["bearer", "header", "query", "none"];
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
const MAX_REPLY = 20000;
const MAX_FILE = 20 * 1024 * 1024;
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".bmp": "image/bmp", ".tga": "image/tga",
  ".fbx": "model/fbx", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".flac": "audio/flac" };
// une adresse qui finit par « /mcp » est un serveur d'outils (ex. Epidemic Sound)
const isMcp = (baseUrl) => /\/mcp\/?$/i.test(new URL(baseUrl).pathname);

// Seul un fichier média du projet peut être envoyé à un service.
function projectFile(filesDir, file) {
  const root = fs.realpathSync(filesDir);
  const full = fs.realpathSync(path.resolve(root, String(file)));
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(t("errors.services.outsideProject"));
  const type = MIME[path.extname(full).toLowerCase()];
  if (!type) throw new Error(t("errors.services.fileType"));
  if (fs.statSync(full).size > MAX_FILE) throw new Error(t("errors.services.fileTooBig"));
  return { full, rel, type };
}
const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);

const { norm: projectKey } = require("./keys");
const { t } = require("./i18n");
const { readJson, writeJson } = require("./json-store");
const { seal, unseal } = require("./seal");

function checkBase(text) {
  let url;
  try { url = new URL(String(text || "").trim()); } catch (e) { throw new Error(t("errors.services.badUrl")); }
  // http seulement pour un service d'essai sur ce PC
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.has(url.hostname))) throw new Error(t("errors.services.httpsRequired"));
  if (url.username || url.password || url.search || url.hash) throw new Error(t("errors.services.urlParts"));
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

// L'adresse demandée doit rester sous l'adresse déclarée par le joueur.
function target(baseUrl, sub) {
  const base = checkBase(baseUrl);
  const text = String(sub || "").replace(/^\/+/, "");
  if (/^[a-z][a-z0-9+.-]*:|\\|%2f|%5c/i.test(text)) throw new Error(t("errors.services.pathRefused"));
  const url = new URL("./" + text, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error(t("errors.services.outOfService"));
  return url;
}

// Retire la clé d'un texte, même si le service la renvoie sous une forme courante.
function hide(text, key) {
  let out = String(text);
  if (!key) return out;
  const forms = [key, encodeURIComponent(key), new URLSearchParams({ k: key }).toString().slice(2),
    Buffer.from(key).toString("base64").replace(/=+$/, ""), JSON.stringify(key).slice(1, -1)];
  for (const form of forms) out = out.split(form).join("[clé masquée]");
  return out;
}

// cipher = { available(), encrypt(texte) → base64, decrypt(base64) → texte }
// confirm({ agent, service, method, url, body, tool }) → false, true (une fois) ou "always" (outil MCP seulement)
// confirmAddress({ service, url }) → Promise<boolean> : clé enregistrée par une ancienne version
function createServices({ dataDir, cipher, confirm, confirmAddress = async () => false }) {
  const file = path.join(dataDir, "services.json");
  const read = () => readJson(file, [], Array.isArray);
  const write = (all) => writeJson(file, all, { mode: 0o600 });
  const get = (all, id) => {
    const s = all.find((x) => x.id === id);
    if (!s) throw new Error(t("errors.services.unknown"));
    return s;
  };
  const activeIn = (s, dir) => !!dir && s.projects.includes(projectKey(dir));

  // La clé est scellée avec l'adresse et la façon de l'envoyer : elle ne sert qu'à ce service.
  const bound = (s) => ({ id: s.id, baseUrl: s.baseUrl, authType: s.authType, authName: s.authName || "" });
  const sameBinding = (data, s) => !!data && Object.entries(bound(s)).every(([k, v]) => data[k] === v);
  const lock = (s, key) => seal(cipher, { ...bound(s), key });
  const retype = (s) => new Error(t("errors.services.retype", { service: s.name }));

  // Clé prête à l'emploi, ou erreur sans aucun appel réseau.
  async function unlock(s) {
    if (s.authType === "none") { if (s.secret) throw retype(s); return ""; }
    if (!s.secret) throw new Error(t("errors.services.keyMissing"));
    const box = unseal(cipher, s.secret);
    if (!box) throw retype(s);
    if (box.data) {
      if (!sameBinding(box.data, s) || !box.data.key) throw retype(s);
      return box.data.key;
    }
    // ancienne version : la clé n'est liée à aucune adresse, le joueur confirme celle-ci (sinon elle reste, inutilisée)
    if (!(await oneByOne(() => confirmAddress({ service: s.name, url: s.baseUrl })))) throw retype(s);
    const all = read(), now = all.find((x) => x.id === s.id);
    if (!now || now.secret !== s.secret || JSON.stringify(bound(now)) !== JSON.stringify(bound(s))) throw new Error(t("errors.services.changed"));
    now.secret = s.secret = lock(s, box.plain);
    write(all);
    return box.plain;
  }

  // Outils MCP que le joueur a choisi de ne plus confirmer, scellés eux aussi.
  function trustedTools(s) {
    const data = s.trust && (unseal(cipher, s.trust) || {}).data;
    return sameBinding(data, s) && Array.isArray(data.tools) ? data.tools : [];
  }
  function setTrust(id, tools) {
    const all = read(), s = get(all, id);
    if (tools.length) s.trust = seal(cipher, { ...bound(s), tools }); else delete s.trust;
    write(all);
  }

  // jamais la clé, même chiffrée, vers l'interface
  const list = (dir) => read().map((s) => ({ id: s.id, name: s.name, baseUrl: s.baseUrl, authType: s.authType, authName: s.authName, description: s.description || "", hasKey: !!s.secret, on: activeIn(s, dir), trusted: trustedTools(s) }));

  function save({ id, name, baseUrl, authType, authName, key, description } = {}) {
    const all = read();
    const old = id ? get(all, id) : null;
    name = String(name || "").trim().slice(0, 40);
    if (!name) throw new Error(t("errors.services.nameMissing"));
    if (all.some((s) => s !== old && s.name.toLowerCase() === name.toLowerCase())) throw new Error(t("errors.services.nameTaken"));
    if (!AUTH.includes(authType)) throw new Error(t("errors.services.authUnknown"));
    const url = checkBase(baseUrl);
    authName = authType === "header" || authType === "query" ? String(authName || "").trim() : "";
    if ((authType === "header" || authType === "query") && !/^[A-Za-z0-9_-]{1,60}$/.test(authName)) throw new Error(t("errors.services.authNameInvalid"));
    key = String(key || "").trim();
    let secret = null;
    if (authType !== "none") {
      // une clé enregistrée ne doit pas pouvoir être redirigée vers une autre adresse
      const same = old && old.secret && old.baseUrl === url.href && old.authType === authType && (old.authName || "") === authName;
      if (key) {
        if (key.length < 8 || /[\r\n]/.test(key)) throw new Error(t("errors.services.keyShort"));
        if (!cipher.available()) throw new Error(t("errors.services.noCipher"));
      } else if (same) {
        const box = unseal(cipher, old.secret);
        if (!box || (box.data && !sameBinding(box.data, old))) throw retype(old);
        secret = old.secret;
      }
      else throw new Error(t("errors.services.keyMissing"));
    }
    const service = { id: old ? old.id : crypto.randomBytes(6).toString("hex"), name, baseUrl: url.href, authType, authName, secret, description: String(description || "").trim().slice(0, 500), projects: old ? old.projects : [] };
    if (key && authType !== "none") service.secret = lock(service, key);
    if (old && old.trust && JSON.stringify(bound(old)) === JSON.stringify(bound(service))) service.trust = old.trust;
    write(old ? all.map((s) => (s === old ? service : s)) : all.concat(service));
    return service.id;
  }

  function toggle(dir, id, on) {
    if (!dir) throw new Error(t("services.noFolder"));
    const all = read();
    const s = get(all, id);
    s.projects = s.projects.filter((p) => p !== projectKey(dir));
    if (on) s.projects.push(projectKey(dir));
    write(all);
    return list(dir);
  }

  const remove = (id) => write(read().filter((s) => s.id !== id));

  function authorize(s, key, url, headers) {
    if (s.authType === "bearer") headers.authorization = "Bearer " + key;
    if (s.authType === "header") headers[s.authName] = key;
    if (s.authType === "query") url.searchParams.set(s.authName, key);
  }
  const clip = (text) => (text.length > MAX_REPLY ? text.slice(0, MAX_REPLY) + "\n… (réponse coupée)" : text);

  async function send(s, key, { method, url, body }) {
    try {
      const headers = { accept: "application/json, text/*;q=0.8" };
      // un envoi de fichier (FormData) fixe lui-même son type
      if (typeof body === "string") headers["content-type"] = "application/json";
      authorize(s, key, url, headers);
      // aucune redirection suivie : la clé ne part que vers l'adresse déclarée
      const res = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(60000) });
      const type = res.headers.get("content-type") || "";
      let text = "";
      if (res.status >= 300 && res.status < 400) text = "Redirection refusée.";
      else if (!type || /json|text|xml|javascript/i.test(type)) text = await readSome(res);
      else text = `Réponse non textuelle (${type}) : non transmise.`;
      text = clip(hide(text, key));
      return { ok: res.ok, status: res.status, text };
    } catch (e) {
      throw new Error(t("errors.services.callFailed", { detail: hide((e.cause && e.cause.message) || e.message, key) }));
    }
  }

  async function readSome(res) {
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body || []) {
      chunks.push(chunk);
      if ((size += chunk.length) > 200000) break;
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  // Dialogue avec un service de type MCP : la clé reste ici, l'agent ne donne que le nom de l'outil.
  async function mcpSession(s, key) {
    const url = new URL(s.baseUrl.replace(/\/$/, ""));
    let session = "", nextId = 1;
    async function post(method, params, wantReply = true) {
      const id = wantReply ? nextId++ : undefined;
      const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
      if (session) headers["mcp-session-id"] = session;
      const to = new URL(url);
      authorize(s, key, to, headers);
      const res = await fetch(to, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), redirect: "manual", signal: AbortSignal.timeout(60000) });
      if (res.status >= 300) throw new Error(res.status === 401 || res.status === 403 ? t("errors.services.keyRefused") : t("errors.services.statusReply", { status: res.status }));
      session = res.headers.get("mcp-session-id") || session;
      if (!wantReply) { if (res.body) await res.body.cancel(); return null; }
      const stream = /event-stream/i.test(res.headers.get("content-type") || "");
      let text = "";
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        text += decoder.decode(chunk, { stream: true });
        if (text.length > 2e6) throw new Error(t("errors.services.tooBig"));
        if (!stream) continue;
        for (const line of text.split("\n").slice(0, -1)) {
          if (!line.startsWith("data:")) continue;
          let m;
          try { m = JSON.parse(line.slice(5)); } catch (e) { continue; }
          if (m.id === id) return unwrap(m);
        }
      }
      if (stream) throw new Error(t("errors.services.noReply"));
      return unwrap(JSON.parse(text));
    }
    function unwrap(m) {
      if (m.error) throw new Error(String(m.error.message || "erreur du service"));
      return m.result || {};
    }
    const safely = async (work) => {
      try { return await work(); } catch (e) { throw new Error(t("errors.services.callFailed", { detail: hide((e.cause && e.cause.message) || e.message, key) })); }
    };
    await safely(async () => {
      await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "BillySquad", version: "0.1.0" } });
      await post("notifications/initialized", {}, false);
    });
    return {
      tools: () => safely(async () => (await post("tools/list", {})).tools || []),
      run: (name, args) => safely(async () => {
        const r = await post("tools/call", { name, arguments: args });
        const text = (r.content || []).map((c) => (c.type === "text" ? c.text : `(${c.type} non transmis)`)).join("\n");
        return (r.isError ? "ERREUR du service :\n" : "") + clip(hide(text || JSON.stringify(r.structuredContent || {}), key));
      }),
    };
  }

  // bouton « Tester » : une simple lecture de l'adresse de base
  async function test(id) {
    const s = get(read(), id);
    try {
      const key = await unlock(s);
      if (isMcp(s.baseUrl)) {
        const tools = await (await mcpSession(s, key)).tools();
        return { ok: true, status: 200, message: t("errors.services.testOk", { count: tools.length }) };
      }
      const r = await send(s, key, { method: "GET", url: checkBase(s.baseUrl) });
      const message = r.status === 401 || r.status === 403 ? t("errors.services.keyRefused")
        : r.status < 400 ? "Le service répond." : `Le service répond (code ${r.status}). L'adresse de base n'est peut-être pas une page lisible.`;
      return { ok: r.status < 400, status: r.status, message };
    } catch (e) { return { ok: false, status: 0, message: e.message }; }
  }

  const forProject = (dir) => read().filter((s) => activeIn(s, dir));

  function describe(dir) {
    const on = forProject(dir);
    if (!on.length) return "Aucun service activé pour ce projet.";
    return on.map((s) => `${s.name} : ${s.baseUrl}${isMcp(s.baseUrl) ? " (type MCP : call_service sans « tool » liste les outils)" : ""}${s.description ? "\n  " + s.description : ""}`).join("\n");
  }

  let queue = Promise.resolve(); // une seule demande de confirmation à la fois
  function oneByOne(question) {
    const ask = queue.then(question);
    queue = ask.catch(() => {});
    return ask;
  }

  async function approve(dir, s, info) {
    const answer = await oneByOne(() => confirm({ service: s.name, ...info }));
    if (!answer) throw new Error("Le joueur a refusé cet appel. N'insiste pas.");
    // le service a pu être modifié ou désactivé pendant la question
    if (!forProject(dir).some((x) => x.id === s.id && x.secret === s.secret && JSON.stringify(bound(x)) === JSON.stringify(bound(s)))) throw new Error("Service modifié entre-temps : appel annulé.");
    if (answer === "always" && info.tool) setTrust(s.id, [...new Set([...trustedTools(get(read(), s.id)), info.tool])]);
  }

  async function call(dir, agent, { service, method = "GET", path: sub = "", query, body, file, tool, arguments: toolArgs } = {}, filesDir = dir) {
    const s = forProject(dir).find((x) => x.name.toLowerCase() === String(service || "").trim().toLowerCase());
    if (!s) throw new Error("Service non activé pour ce projet. Disponibles :\n" + describe(dir));
    const key = await unlock(s);
    if (isMcp(s.baseUrl)) {
      const mcp = await mcpSession(s, key);
      const tools = await mcp.tools();
      if (!tool) return clip(hide(tools.map((t) => `${t.name} : ${String(t.description || "").slice(0, 200)}\n  arguments : ${JSON.stringify((t.inputSchema || {}).properties || {})}`).join("\n"), key));
      const chosen = tools.find((t) => t.name === tool);
      if (!chosen) throw new Error("Outil inconnu sur ce service.");
      // ce que le service dit de ses outils ne dispense de rien : seul le joueur le peut
      if (!trustedTools(s).includes(tool)) {
        await approve(dir, s, { agent, tool, method: "outil " + tool, url: s.baseUrl, body: JSON.stringify(toolArgs || {}) });
      }
      return mcp.run(tool, toolArgs || {});
    }
    method = String(file ? "POST" : method).toUpperCase();
    if (!METHODS.includes(method)) throw new Error("Méthode refusée.");
    const url = target(s.baseUrl, sub);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.append(k, String(v));
    let payload = body === undefined || body === null || method === "GET" || method === "HEAD" ? undefined
      : typeof body === "string" ? body : JSON.stringify(body);
    const upload = file ? projectFile(filesDir, file) : null;
    if (method !== "GET" && method !== "HEAD") {
      await approve(dir, s, { agent, method, url: url.href, body: (upload ? "Fichier envoyé : " + upload.rel + "\n" : "") + (payload || "") });
    }
    if (upload) {
      const form = new FormData();
      if (payload) form.append("request", payload);
      form.append("fileContent", new Blob([fs.readFileSync(upload.full)], { type: upload.type }), path.basename(upload.full));
      payload = form;
    }
    const r = await send(s, key, { method, url, body: payload });
    return `HTTP ${r.status}\n${r.text}`;
  }

  return { list, save, toggle, untrust: (id) => setTrust(id, []), remove, test, describe, call };
}

module.exports = { createServices };
