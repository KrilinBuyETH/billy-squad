"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { Terminal } = require("@xterm/headless");
const { findLinks, pickLinks, readLine, visibleLinks } = require("../renderer/terminal-links");
const { createTerminalLinks } = require("../main/terminal-links");
const { tempDir } = require("./helpers");

const web = (text) => findLinks(text).filter((l) => l.web).map((l) => l.target);
const paths = (text) => findLinks(text).filter((l) => !l.web).map((l) => l.target);
// comme à l'écran : seuls les chemins qui existent sont gardés
const shown = (text, ...exist) => pickLinks(findLinks(text).filter((l) => l.web || exist.includes(l.target))).map((l) => text.slice(l.start, l.end));

test("web : ponctuation et parenthèses finales exclues", () => {
  assert.deepEqual(web("Voir https://a.fr/x?y=1&z=2#t."), ["https://a.fr/x?y=1&z=2#t"]);
  assert.deepEqual(web("(http://localhost:3000/), « https://b.fr » !"), ["http://localhost:3000/", "https://b.fr"]);
  assert.deepEqual(web("(https://fr.wikipedia.org/wiki/A_(b))"), ["https://fr.wikipedia.org/wiki/A_(b)"]);
  assert.deepEqual(web("[x](https://a.fr/b), **https://c.fr**"), ["https://a.fr/b", "https://c.fr"]);
  for (const bad of ["javascript:alert(1)", "ms-settings:x", "ftp://a.fr/x", "https://", "vbscript://a/b"]) assert.deepEqual(findLinks(bad), [], bad);
});

test("chemins : Windows, Mac, relatifs, guillemets, espaces, :ligne:col", () => {
  for (const [text, target, visible] of [
    ["ouvre C:\\Jeu\\src.", "C:\\Jeu\\src", "C:\\Jeu\\src"],
    ["dans C:/Jeu/a.js:12:5, puis", "C:/Jeu/a.js", "C:/Jeu/a.js:12:5"],
    ["/Users/moi/Jeu", "/Users/moi/Jeu", "/Users/moi/Jeu"],
    ["(~/Jeu/notes.md)", "~/Jeu/notes.md", "~/Jeu/notes.md"],
    ["file:///C:/Jeu/a.txt", "file:///C:/Jeu/a.txt", "file:///C:/Jeu/a.txt"],
    ["erreur app/main.js:12:", "app/main.js", "app/main.js:12"],
    ["voir `mes notes/plan 1.md`", "mes notes/plan 1.md", "mes notes/plan 1.md"],
    ['"C:\\Mes Jeux\\a b"', "C:\\Mes Jeux\\a b", "C:\\Mes Jeux\\a b"],
    ["cwd=C:\\Jeu", "C:\\Jeu", "C:\\Jeu"],
    ["va dans C:\\TRAVAUX CLAUDE\\jeu et regarde", "C:\\TRAVAUX CLAUDE\\jeu", "C:\\TRAVAUX CLAUDE\\jeu"],
  ]) {
    assert.ok(paths(text).includes(target), text + " " + JSON.stringify(paths(text)));
    assert.deepEqual(shown(text, target), [visible], text);
  }
  for (const no of ["\\\\serveur\\x", "//serveur/x", "a / b", "...", '"\\\\serveur\\a b"']) assert.equal(paths(no).some((p) => /^[\\/]{2}|^\/$/.test(p)), false, no);
  assert.deepEqual(shown("C:\\Jeu et C:\\Jeu et", "C:\\Jeu", "C:\\Jeu et"), ["C:\\Jeu et", "C:\\Jeu et"]);
  assert.equal(paths(Array(500).fill("a/b").map((p, i) => p + i).join(" ")).length, 64);
});

test("lignes coupées par le terminal recollées, caractères larges compris", async () => {
  const url = "https://exemple.fr/un/chemin/tres/long/qui/depasse", text = "日本語 " + url + " fin";
  const term = new Terminal({ cols: 17, rows: 10, allowProposedApi: true });
  await new Promise((r) => term.write("avant\r\n" + text + "\r\napres", r));
  for (const y of [2, 3, 4]) {
    const line = readLine(term.buffer.active, y);
    assert.equal(line.text.trimEnd(), text);
    const [link] = findLinks(line.text);
    assert.equal(link.target, url);
    assert.deepEqual(line.cells[link.start], { x: 8, y: 2, end: 8 });
    assert.equal(line.cells[link.end - 1].y, 5);
  }
  assert.equal(readLine(term.buffer.active, 1).text.trim(), "avant");
  term.dispose();
});

test("liste clavier : zone visible, chemins vérifiés et destination OSC prioritaire", async () => {
  const term = new Terminal({ cols: 32, rows: 4, allowProposedApi: true });
  const url = "https://example.test/a-long-wrapped-link";
  await new Promise((done) => term.write([
    "https://old.test", url, "./exists ./missing", "https://label.test", "./exists", "",
  ].join("\r\n"), done));
  term.scrollToLine(2); // la première case visible continue le lien au-dessus
  const osc = (y) => y === 5 ? [{
    text: "https://actual.test",
    shown: "https://label.test",
    range: { start: { x: 1, y }, end: { x: 18, y } },
  }] : [];
  const checked = [];
  const links = await visibleLinks(term, osc, async (batch) => {
    checked.push(batch);
    return batch.map((target) => target === "./exists" ? "file" : null);
  }, new AbortController().signal);
  assert.deepEqual(checked, [["./exists", "./missing"]]);
  assert.deepEqual(links.map(({ target, shown }) => [target, shown]), [
    [url, url], ["./exists", "./exists"], ["https://actual.test", "https://label.test"],
  ]);
  term.dispose();
});

test("liste clavier : validation des chemins par groupes compatibles avec IPC et arrêt à la fermeture", async () => {
  const term = new Terminal({ cols: 20, rows: 70, allowProposedApi: true });
  await new Promise((done) => term.write(Array.from({ length: 68 }, (_, i) => "./file" + i).join("\r\n"), done));
  const resolvePaths = async (batch) => batch.map(() => "file");
  const calls = [];
  const links = await visibleLinks(term, () => [], async (batch) => {
    calls.push(batch.length);
    return resolvePaths(batch);
  }, new AbortController().signal);
  assert.deepEqual(calls, [64, 4]);
  assert.equal(links.length, 68);

  const controller = new AbortController();
  const stopped = await visibleLinks(term, () => [], async (batch) => {
    assert.equal(batch.length, 64);
    controller.abort();
    return resolvePaths(batch);
  }, controller.signal);
  assert.deepEqual(stopped, []);
  term.dispose();
});

function setup(t, options = {}) {
  const dir = tempDir(t), calls = [], asked = [];
  const shell = {
    openExternal: async (u) => { calls.push(["web", u]); },
    openPath: async (p) => { calls.push(["dossier", p]); return options.problem || ""; },
    showItemInFolder: (p) => { calls.push(["montre", p]); },
  };
  return { dir: fs.realpathSync(dir), calls, asked, links: createTerminalLinks({ shell, confirm: async (q) => { asked.push(q); return options.answer !== false; }, baseOf: (id) => (id === "a" ? fs.realpathSync(dir) : null), ...options }) };
}

test("ouverture : dossier ouvert, fichier seulement montré, jamais lancé", async (t) => {
  const { dir, calls, links } = setup(t);
  fs.mkdirSync(path.join(dir, "outil"));
  for (const f of ["outil.exe", "a.bat", "notes.md"]) fs.writeFileSync(path.join(dir, f), "x");
  assert.deepEqual(await links.resolve("a", ["outil", "a.bat", "./notes.md", "rien", "\\\\s\\x", 5]), ["dir", "file", "file", null, null, null]);
  for (const f of ["outil.exe", "a.bat", path.join(dir, "notes.md"), pathToFileURL(path.join(dir, "notes.md")).href]) assert.deepEqual(await links.open("a", f), { ok: true });
  assert.deepEqual(calls.map((c) => c[0]), ["montre", "montre", "montre", "montre"]);
  calls.length = 0;
  assert.deepEqual(await links.open("a", "outil"), { ok: true });
  assert.deepEqual(calls, [["dossier", path.join(dir, "outil") + path.sep]]); // séparateur : jamais « outil.exe »
  calls.length = 0;
  assert.deepEqual(await links.open("a", "rien"), { error: "missing" });
  assert.deepEqual(await links.open("connexion", "outil"), { error: "blocked" }); // pas de dossier de projet
  assert.deepEqual(calls, []);
  assert.deepEqual(await setup(t, { problem: "non" }).links.open("a", "."), { error: "failed" });
});

test("web : http et https seulement", async (t) => {
  const { calls, links } = setup(t);
  assert.deepEqual(await links.open("a", "https://a.fr/x"), { ok: true });
  assert.deepEqual(await links.open("a", "HTTP://a.fr"), { ok: true });
  assert.deepEqual(calls, [["web", "https://a.fr/x"], ["web", "http://a.fr/"]]);
  calls.length = 0;
  for (const bad of ["javascript:alert(1)", "ms-settings:privacy", "ms-msdt:/id", "search-ms:query=x", "mailto:a@b.fr", "vscode://x", "data:text/html,x", "https://", "https://a.fr/ x", "https://a.fr/\n", "", null, {}, "https://a.fr/" + "x".repeat(5000)]) {
    assert.deepEqual(await links.open("a", bad), { error: "blocked" }, String(bad).slice(0, 40));
  }
  assert.deepEqual(calls, []);
  const failing = createTerminalLinks({ shell: { openExternal: async () => { throw new Error("non"); } } });
  assert.deepEqual(await failing.open("a", "https://a.fr", "https://a.fr"), { error: "failed" });
});

test("réseau, périphériques et flux cachés refusés avant tout accès au disque", async (t) => {
  let touched = 0;
  const lstat = async () => { touched++; throw new Error("accès"); };
  for (const platform of ["win32", "darwin"]) {
    const base = platform === "win32" ? "C:\\Jeu" : "/Jeu";
    const { calls, links } = setup(t, { platform, lstat, baseOf: () => base, home: base, hostname: "monpc" });
    const bad = ["\\\\serveur\\x", "//serveur/x", "/\\serveur/x", "\\/serveur\\x", "\\\\?\\UNC\\s\\x", "\\\\.\\pipe\\x", "file://serveur/x", "file:////serveur/x", "file:///%5C%5Cserveur/x", "file:///%2Fserveur/x", "file:\\\\serveur\\x", "a\0b"];
    if (platform === "win32") bad.push("C:x", "a.txt:cache", "NUL", "x\\COM1.txt", "lpt1 .txt");
    for (const text of bad) {
      assert.deepEqual(await links.open("a", text), { error: "blocked" }, platform + " " + text);
      assert.deepEqual(await links.resolve("a", [text]), [null]);
    }
    assert.deepEqual(calls, []);
  }
  const { links } = setup(t, { platform: "win32", lstat, baseOf: () => "\\\\serveur\\jeu" }); // projet sur le réseau
  assert.deepEqual(await links.open("a", "src"), { error: "blocked" });
  assert.equal(touched, 0);
});

test("lien du disque : suivi s'il reste local, refusé s'il mène à un serveur", async (t) => {
  const stat = (kind) => ({ isSymbolicLink: () => kind === "lien", isDirectory: () => kind === "dir", isFile: () => kind === "file" });
  const seen = [];
  const { calls, links } = setup(t, {
    platform: "win32", baseOf: () => "C:\\Jeu",
    lstat: async (p) => { seen.push(p); return stat(/piege$|boucle$|local$/.test(p) ? "lien" : "dir"); },
    readlink: async (p) => (p.endsWith("piege") ? "\\\\serveur\\x" : p.endsWith("boucle") ? "C:\\Jeu\\boucle" : "\\\\?\\C:\\Vrai"),
  });
  assert.deepEqual(await links.resolve("a", ["piege\\x", "boucle", "local\\x"]), [null, null, "dir"]);
  assert.equal(seen.some((p) => p.startsWith("\\\\") || p.endsWith("piege\\x")), false);
  await links.open("a", "local\\x");
  assert.deepEqual(calls, [["dossier", "C:\\Vrai\\x\\"]]);
});

test("Mac : application ou paquet montré, dossier normal ouvert ; ~ et nom d'hôte local", async (t) => {
  const { calls, links } = setup(t, {
    platform: "darwin", baseOf: () => "/Jeu", home: "/Users/moi", hostname: "Mac.local",
    lstat: async (p) => { if (p.endsWith("Contents") && !p.startsWith("/Jeu/cache")) throw new Error("absent"); return { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false }; },
  });
  for (const p of ["Piege.app", "cache", "~/Jeu", "file://mac.local/Users/moi"]) assert.deepEqual(await links.open("a", p), { ok: true });
  assert.deepEqual(calls, [["montre", "/Jeu/Piege.app"], ["montre", "/Jeu/cache"], ["dossier", "/Users/moi/Jeu/"], ["dossier", "/Users/moi/"]]);
});

test("web : question avec le vrai hôte si le texte affiché dit autre chose ou si l'adresse contient un identifiant", async (t) => {
  const no = setup(t, { answer: false }), yes = setup(t);
  for (const [url, shown] of [["https://a.fr/x", "https://a.fr/x"], ["https://a.fr", "a.fr"], ["https://a.fr/x/", "https://a.fr/x"]]) assert.deepEqual(await no.links.open("a", url, shown), { ok: true }, shown);
  assert.equal(no.asked.length, 0);
  no.calls.length = 0;
  const odd = [["https://evil.example/", "https://github.com", "evil.example"], ["https://github.com@evil.example/", "https://github.com@evil.example/", "evil.example"], ["https://evil.example/", "clique ici", "evil.example"], ["https://a.fr/", undefined, "a.fr"], ["https://xn--gthub-cta.com/", "https://github.com/", "xn--gthub-cta.com"]];
  for (const [url, shown, host] of odd) {
    assert.deepEqual(await no.links.open("a", url, shown), { error: "cancelled" }, url);
    assert.equal(no.asked.at(-1).host, host);
  }
  assert.deepEqual(no.calls, []);
  await yes.links.open("a", ...odd[0]);
  assert.deepEqual(yes.calls, [["web", "https://evil.example/"]]);
});

test("chemins : direct dans le projet, question dehors (.., préfixe voisin, lien sortant, terminal sans projet)", { skip: process.platform === "win32" }, async (t) => {
  const root = fs.realpathSync(tempDir(t)), base = path.join(root, "projet"), calls = [], asked = [];
  for (const d of ["projet/src", "projet-autre", "dehors"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.symlinkSync(path.join(root, "dehors"), path.join(base, "sortie"));
  fs.symlinkSync(path.join(base, "src"), path.join(base, "interne"));
  const shell = { openPath: async (p) => { calls.push(p); return ""; }, showItemInFolder: (p) => calls.push(p), openExternal: async (u) => calls.push(u) };
  const links = createTerminalLinks({ shell, baseOf: (id) => (id === "a" ? base : null), home: root, confirm: async (q) => { asked.push(q.target); return false; } });
  for (const p of [".", "src", path.join(base, "src"), "interne", "src/../src"]) assert.deepEqual(await links.open("a", p), { ok: true }, p);
  assert.equal(asked.length, 0);
  calls.length = 0;
  for (const p of ["..", "../projet-autre", path.join(root, "projet-autre"), "sortie", "~/dehors", "/"]) assert.deepEqual(await links.open("a", p), { error: "cancelled" }, p);
  assert.deepEqual(await links.open("connexion", base), { error: "cancelled" });
  assert.equal(asked.length, 7);
  assert.equal(asked[3], path.join(root, "dehors"));
  assert.deepEqual(calls, []);
});

test("permissions de la fenêtre : copie de texte seulement", () => {
  const { apply } = require("../main/permissions");
  let request, check;
  apply({ setPermissionRequestHandler: (f) => { request = f; }, setPermissionCheckHandler: (f) => { check = f; } });
  for (const p of ["media", "geolocation", "notifications", "clipboard-read", "openExternal", "fullscreen", "hid", "inconnue"]) {
    assert.equal(check(null, p), false, p);
    request(null, p, (ok) => assert.equal(ok, false, p));
  }
  assert.equal(check(null, "clipboard-sanitized-write"), true);
  request(null, "clipboard-sanitized-write", (ok) => assert.equal(ok, true));
});
