// Liens GitHub de référence : globaux (comme les comptes et les rôles), donnés à tous les agents au lancement.
// Aucun clone, aucun téléchargement, aucun jeton : l'agent lit l'adresse et demande au joueur si besoin.
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { t } = require("./i18n");

const FILE = "links.json";
const BLOCK_MAX = 1000;   // caractères du bloc donné aux consignes
const TITLE_MAX = 80;
const NOTE_MAX = 200;
const URL_MAX = 300;

const clean = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);

// Accepte seulement https://github.com/proprietaire/depot[/…] ; renvoie l'adresse nettoyée.
function checkUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > URL_MAX || /\s/.test(s)) throw new Error(t("errors.links.badAddress"));
  let u;
  try { u = new URL(s); } catch (e) { throw new Error(t("errors.links.invalid")); }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "github.com") throw new Error(t("errors.links.githubOnly"));
  if (u.username || u.password) throw new Error(t("errors.links.noCredentials"));
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error(t("errors.links.repoNeeded"));
  return "https://github.com" + u.pathname.replace(/\/+$/, "");
}

const repoName = (link) => link.replace(/^https:\/\/github\.com\//, "");

// candidates() : liens déjà connus de l’app (skills, MCP, bibliothèque). Ajoutés une seule fois, sans doublon.
const SEEDED = "links-seed.done";
const PRIVATE = /claude-squad-2/i;

function createLinks(dataDir, candidates = () => []) {
  const file = path.join(dataDir, FILE);
  const marker = path.join(dataDir, SEEDED);
  const seed = () => {
    if (fs.existsSync(marker)) return;
    const all = read();
    for (const c of candidates()) {
      let link;
      try { link = checkUrl(c.url); } catch (e) { continue; }
      if (PRIVATE.test(link) || all.some((x) => x.url.toLowerCase() === link.toLowerCase())) continue;
      all.push({ id: crypto.randomUUID(), url: link, title: clean(c.title, TITLE_MAX) || repoName(link), note: clean(c.note, NOTE_MAX) });
    }
    write(all);
    fs.writeFileSync(marker, new Date().toISOString());
  };
  const read = () => {
    try { const v = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  };
  const write = (list) => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2));
  };

  function list() { seed(); return read(); }

  function add({ url, title, note } = {}) {
    const link = checkUrl(url);
    const all = read();
    if (all.some((x) => x.url.toLowerCase() === link.toLowerCase())) throw new Error(t("errors.links.duplicate"));
    write([...all, { id: crypto.randomUUID(), url: link, title: clean(title, TITLE_MAX) || repoName(link), note: clean(note, NOTE_MAX) }]);
    return read();
  }

  function update(id, { url, title, note } = {}) {
    const all = read();
    const old = all.find((x) => x.id === id);
    if (!old) throw new Error(t("errors.links.notFound"));
    const link = checkUrl(url);
    if (all.some((x) => x.id !== id && x.url.toLowerCase() === link.toLowerCase())) throw new Error(t("errors.links.duplicate"));
    write(all.map((x) => (x.id === id ? { ...x, url: link, title: clean(title, TITLE_MAX) || repoName(link), note: clean(note, NOTE_MAX) } : x)));
    return read();
  }

  function remove(id) {
    write(read().filter((x) => x.id !== id));
    return read();
  }

  // Bloc pour les consignes de départ (et pour l'outil list_links). Vide s'il n'y a aucun lien.
  // Règle selon le rôle : sous-agent demande au chef ; chef décide (liste + sûr) ou demande au joueur.
  function rule(role) {
    return role === "chef"
      ? "Chef : skills = dépôts de cette liste. Si un sous-agent demande un dépôt : lien dans la liste et sûr → autorise ou oriente ; sinon demande au joueur avant."
      : "Skills = dépôts de cette liste. Besoin d'un de ces dépôts ou d'un autre ? Demande au @chef via send_message ; ne clone ni ne télécharge rien seul.";
  }

  function block(role = "") {
    seed();
    const all = read();
    if (!all.length) return "";
    const head = "## Liens GitHub de référence (communs à tous les projets)\nLecture seule : rien cloné ni téléchargé sans accord. Dépôt privé ou inaccessible : dis-le.\n";
    const tail = "\n" + rule(role) + " Liste complète : outil list_links (lecture seule).";
    const room = BLOCK_MAX - head.length - tail.length - 4;
    let text = head;
    for (const x of all) {
      const line = `- ${x.title} : ${x.url}${x.note ? " — " + x.note : ""}\n`;
      if (text.length - head.length + line.length > room) { text += "…"; break; }
      text += line;
    }
    return (text.trimEnd() + tail).slice(0, BLOCK_MAX);
  }

  return { list, add, update, remove, block };
}

module.exports = { createLinks, checkUrl };
