// Liens cliquables des terminaux : adresses web, dossiers et fichiers. L'ouverture est décidée et vérifiée par main/terminal-links.js.
"use strict";

(() => {
  const MAX_TEXT = 4096, MAX_CANDIDATES = 64, CACHE_MS = 3000, DRAG = 4;

  // Longueur utile : sans ponctuation finale ni parenthèse fermante en trop.
  function trimEnd(text) {
    const pairs = { ")": "(", "]": "[", "}": "{" };
    for (;;) {
      const last = text.slice(-1);
      if (last && ".,;:!?*…»”’".includes(last)) { text = text.slice(0, -1); continue; }
      if (pairs[last] && text.split(last).length > text.split(pairs[last]).length) { text = text.slice(0, -1); continue; }
      return text;
    }
  }

  // Texte -> candidats { start, end, target, web }. Les chemins restent à vérifier sur le disque.
  function findLinks(text) {
    const web = [], paths = [];
    for (const m of text.matchAll(/(?<![a-z0-9])https?:\/\/[^\s"'<>`|│\\^{}]+/gi)) {
      const url = trimEnd(m[0]);
      if (/^https?:\/\/[^/?#]/i.test(url)) web.push({ start: m.index, end: m.index + url.length, target: url, web: true });
    }
    const add = (start, raw) => {
      const shown = trimEnd(raw);
      const target = shown.replace(/:\d+(:\d+)?$/, ""); // :ligne[:colonne]
      if (!/[\p{L}\p{N}_]/u.test(target) || /^[\\/]{2}/.test(target)) return;
      if (/^[a-z][a-z0-9+.-]+:/i.test(target) && !/^file:/i.test(target)) return;
      const end = start + shown.length;
      if (web.some((w) => start < w.end && end > w.start) || paths.some((p) => p.start === start && p.end === end)) return;
      paths.push({ start, end, target, web: false });
    };
    for (const m of text.matchAll(/(["'`])(?=\S)(.+?)\1|«\s*(.+?)\s*»/g)) {
      const inside = m[2] || m[3];
      add(m.index + m[0].indexOf(inside), inside);
    }
    const tokens = [...text.matchAll(/[^\s"'`<>|│*?«»]+/g)];
    tokens.forEach((m, i) => {
      const skip = /^(?:[\w-]+=)?[([{]*/.exec(m[0])[0].length;
      const start = m.index + skip, word = m[0].slice(skip);
      if (!/[\\/.]/.test(word)) return;
      add(start, word);
      // chemin complet avec des espaces sans guillemets : essayé avec les mots suivants, le plus long qui existe gagne
      if (!/^(?:[a-z]:[\\/]|~[\\/]|\/)/i.test(word)) return;
      for (let n = i + 1; n < tokens.length && n <= i + 6; n++) {
        const before = tokens[n - 1].index + tokens[n - 1][0].length;
        if (text.slice(before, tokens[n].index) !== " ") break;
        add(start, text.slice(start, tokens[n].index + tokens[n][0].length));
      }
    });
    return web.concat(paths.slice(0, MAX_CANDIDATES));
  }

  // Garde les plus longs, sans chevauchement ; les adresses web passent d'abord.
  function pickLinks(list) {
    const kept = [];
    for (const l of [...list].sort((a, b) => b.web - a.web || (b.end - b.start) - (a.end - a.start))) {
      if (!kept.some((k) => l.start < k.end && l.end > k.start)) kept.push(l);
    }
    return kept;
  }

  // Ligne complète autour de y (1 = première), lignes coupées recollées ; cells[i] = case du caractère i.
  function readLine(buffer, y) {
    let top = y - 1, bottom = y - 1, size = 0;
    if (!buffer.getLine(top)) return null;
    const width = buffer.getLine(top).length || 1;
    while (top > 0 && buffer.getLine(top).isWrapped && (size += width) < MAX_TEXT) top--;
    size = 0;
    while (buffer.getLine(bottom + 1)?.isWrapped && (size += width) < MAX_TEXT) bottom++;
    let text = "";
    const cells = [];
    for (let row = top; row <= bottom; row++) {
      const line = buffer.getLine(row);
      for (let x = 0; x < line.length; x++) {
        const cell = line.getCell(x), w = cell ? cell.getWidth() : 0;
        if (!w) continue; // seconde moitié d'un caractère large
        const chars = cell.getChars();
        if (!chars && x === line.length - 1 && row < bottom) continue; // case vide laissée par un caractère large passé à la ligne
        for (const c of (chars || " ").split("")) { text += c; cells.push({ x: x + 1, y: row + 1, end: x + w }); }
      }
    }
    return { text, cells };
  }

  const compareCells = (a, b) => a.y - b.y || a.x - b.x;

  // Instantané de la zone visible, avec les liens qui continuent hors écran après un retour à la ligne.
  async function visibleLinks(term, oscLinksAt, resolvePaths, signal) {
    const buffer = term.buffer.active;
    const first = buffer.viewportY + 1;
    const last = Math.min(buffer.length, buffer.viewportY + term.rows);
    const osc = [], lines = [];
    for (let y = first; y <= last; y++) osc.push(...oscLinksAt(y));
    for (let y = first; y <= last;) {
      const line = readLine(buffer, y);
      if (!line?.cells.length) { y++; continue; }
      const found = findLinks(line.text).map((link) => ({
        ...link,
        shown: line.text.slice(link.start, link.end),
        cell: line.cells[link.start],
        endCell: line.cells[link.end - 1],
      })).filter(({ cell, endCell }) =>
        cell.y <= last && endCell.y >= first && !osc.some(({ range }) =>
          compareCells(cell, range.end) <= 0
            && compareCells({ x: endCell.end, y: endCell.y }, range.start) >= 0));
      lines.push(found);
      y = line.cells.at(-1).y + 1;
    }

    const paths = [...new Set(lines.flat().filter((link) => !link.web).map((link) => link.target))];
    const resolved = new Set();
    for (let i = 0; i < paths.length; i += MAX_CANDIDATES) {
      if (signal.aborted) return [];
      const batch = paths.slice(i, i + MAX_CANDIDATES);
      const kinds = await resolvePaths(batch);
      batch.forEach((path, index) => { if (kinds[index]) resolved.add(path); });
    }

    const found = osc.map(({ text, shown, range }) => ({ target: text, shown, cell: range.start }));
    for (const line of lines) found.push(...pickLinks(line.filter((link) => link.web || resolved.has(link.target))));
    const seen = new Set();
    return found.sort((a, b) => compareCells(a.cell, b.cell)).filter(({ target, shown }) => {
      const key = JSON.stringify([target, shown]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // Les contrôles invisibles ne doivent pas réordonner ou masquer la destination affichée.
  const displayTarget = (target) => target.replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));

  let nextDialog = 0;
  function attachLinkList(term, host, before, read, openLink) {
    const trigger = document.createElement("button");
    trigger.className = "icon-btn term-links-trigger";
    trigger.type = "button";
    trigger.textContent = "🔗";
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.dataset.i18nAria = trigger.dataset.i18nTitle = "termLink.listAction";
    before.before(trigger);

    const dialog = document.createElement("dialog");
    dialog.className = "term-links-dialog";
    const title = document.createElement("h2");
    title.id = "term-links-title-" + ++nextDialog;
    title.dataset.i18n = "termLink.listTitle";
    title.tabIndex = -1;
    title.autofocus = true;
    dialog.setAttribute("aria-labelledby", title.id);
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const list = document.createElement("ul");
    list.hidden = true;
    const close = document.createElement("button");
    close.className = "btn";
    close.type = "button";
    close.dataset.i18n = "termLink.listClose";
    dialog.append(title, status, list, close);
    host.append(dialog);
    trigger.title = t(trigger.dataset.i18nTitle);
    trigger.setAttribute("aria-label", trigger.title);
    window.applyI18n(dialog);

    let session, returnFocus;
    async function show(invoker) {
      if (dialog.open) return;
      returnFocus = invoker;
      session = new AbortController();
      const { signal } = session;
      let opening = false;
      list.replaceChildren();
      list.hidden = true;
      status.textContent = t("termLink.listLoading");
      dialog.showModal();
      title.focus();

      const entries = await read(signal).catch(() => null);
      if (signal.aborted) return;
      if (!entries?.length) {
        status.textContent = t(entries ? "termLink.listEmpty" : "termLink.listFailed");
        return;
      }

      for (const { target, shown } of entries) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.className = "btn";
        button.type = "button";
        const address = document.createElement("bdi");
        address.dir = "ltr";
        address.textContent = displayTarget(target);
        button.append(address);
        button.onclick = async () => {
          if (opening || signal.aborted) return;
          opening = true;
          status.textContent = "";
          const error = await openLink(target, shown);
          opening = false;
          if (!signal.aborted && error) status.textContent = t(error, { target: address.textContent });
        };
        item.append(button);
        list.append(item);
      }
      list.hidden = false;
      status.textContent = "";
    }

    const dismiss = () => {
      session?.abort();
      dialog.close();
      if (returnFocus?.isConnected) returnFocus.focus();
    };
    close.onclick = dismiss;
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      dismiss();
    });
    trigger.onclick = () => show(trigger);

    // La capture sur l'hôte intercepte F7 avant que xterm l'envoie au processus.
    const shortcut = (event) => {
      if (event.target !== term.textarea || event.key !== "F7" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) show(term.textarea);
    };
    host.addEventListener("keydown", shortcut, true);
    return () => {
      session?.abort();
      host.removeEventListener("keydown", shortcut, true);
      trigger.remove();
      dialog.remove();
    };
  }

  function attach(term, host, id, listBefore) {
    const api = window.squad.term;
    const cache = new Map(); // texte -> { at, kind }
    let asked = 0, hovered = null, press = null, dragged = false, noteTimer = 0;

    const note = document.createElement("div");
    note.className = "term-link-note";
    note.setAttribute("role", "status");
    note.hidden = true;
    host.append(note);
    const say = (key, target) => {
      note.textContent = t(key, { target: target.length > 200 ? target.slice(0, 200) + "…" : target });
      note.hidden = false;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => { note.hidden = true; }, 6000);
    };

    // texte réellement affiché à l'emplacement d'un lien (x et y commencent à 1)
    function textAt(range) {
      let text = "";
      for (let y = range.start.y; y <= range.end.y; y++) {
        const line = term.buffer.active.getLine(y - 1);
        if (line) text += line.translateToString(false, y === range.start.y ? range.start.x - 1 : 0, y === range.end.y ? range.end.x : undefined);
      }
      return text.trim();
    }

    async function openLink(target, shown) {
      let result;
      try { result = await api.openLink(id, target, shown); } catch (e) { result = { error: "failed" }; }
      if (result && (result.ok || result.error === "cancelled")) return null;
      cache.delete(target);
      const error = result && ["blocked", "missing"].includes(result.error) ? result.error : "failed";
      return "termLink." + error;
    }

    async function activate(event, target, shown) {
      // clic gauche seul : ni sélection à la souris, ni second clic d'un double-clic
      if (event.button !== 0 || event.shiftKey || event.detail > 1 || dragged) return;
      const error = await openLink(target, shown);
      if (error) say(error, target);
      else note.hidden = true;
    }
    // vraie destination en bulle : le texte d'un lien peut dire autre chose
    const hover = (target) => { hovered = target; host.title = target; };
    const leave = () => { hovered = null; host.removeAttribute("title"); };

    term.options.linkHandler = {
      allowNonHttpProtocols: true, // file:// ; le reste est refusé avec un message
      activate: (event, target, range) => activate(event, target, range ? textAt(range) : ""),
      hover: (_event, target) => hover(target),
      leave,
    };

    // xterm 6 ne publie pas d'API pour énumérer les liens OSC 8. Son premier fournisseur
    // interne est le même que pour le clic, avec la destination et la plage visibles.
    const oscProvider = term._core?._linkProviderService?.linkProviders[0];
    const oscLinksAt = (y) => {
      let links = [];
      oscProvider?.provideLinks(y, (found) => {
        links = (found || []).map((link) => ({ ...link, shown: textAt(link.range) }));
      });
      return links;
    };
    const unbindList = attachLinkList(term, host, listBefore, (signal) =>
      visibleLinks(term, oscLinksAt, (batch) => api.resolveLinks(id, batch), signal), openLink);

    const fresh = (text) => { const c = cache.get(text); return c && Date.now() - c.at < CACHE_MS ? c : null; };
    const provider = term.registerLinkProvider({
      provideLinks(y, callback) {
        const turn = ++asked;
        const line = readLine(term.buffer.active, y);
        const found = line ? findLinks(line.text) : [];
        const reply = () => {
          const links = pickLinks(found.filter((l) => l.web || cache.get(l.target)?.kind)).map((l) => {
            const a = line.cells[l.start], b = line.cells[l.end - 1];
            return {
              text: line.text.slice(l.start, l.end),
              range: { start: { x: a.x, y: a.y }, end: { x: b.end, y: b.y } },
              activate: (event) => activate(event, l.target, line.text.slice(l.start, l.end)), hover: () => hover(l.target), leave,
            };
          }).filter((l) => l.range.start.y <= y && l.range.end.y >= y);
          callback(links.length ? links : undefined);
        };
        const todo = [...new Set(found.filter((l) => !l.web && !fresh(l.target)).map((l) => l.target))];
        if (!todo.length) return reply();
        api.resolveLinks(id, todo).catch(() => []).then((kinds) => {
          if (cache.size > 500) cache.clear();
          todo.forEach((text, i) => cache.set(text, { at: Date.now(), kind: kinds[i] || null }));
          if (turn === asked) reply(); // sinon xterm a déjà redemandé pour une autre ligne
        });
      },
    });

    // Quand Claude ou Codex captent la souris, un clic sur un lien ouvre le lien sans leur être envoyé (sinon double ouverture).
    // Si la souris glisse, l'appui leur est rendu : leur sélection de texte marche toujours.
    const onMove = (event) => {
      if (!press || Math.hypot(event.clientX - press.event.clientX, event.clientY - press.event.clientY) <= DRAG) return;
      const { event: down, held } = press;
      dragged = true;
      stop();
      if (held) term.element.dispatchEvent(new MouseEvent("mousedown", {
        bubbles: true, cancelable: true, view: window, detail: down.detail, button: down.button, buttons: down.buttons,
        clientX: down.clientX, clientY: down.clientY, screenX: down.screenX, screenY: down.screenY,
        ctrlKey: down.ctrlKey, altKey: down.altKey, shiftKey: down.shiftKey, metaKey: down.metaKey,
      }));
    };
    const stop = () => {
      press = null;
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("mouseup", stop, true);
    };
    // posé après term.open() : xterm a déjà noté l'appui sur le lien
    term.element.querySelector(".xterm-screen").addEventListener("mousedown", (event) => {
      stop();
      dragged = false;
      if (event.button !== 0) return;
      const held = !!hovered && !event.shiftKey && term.modes.mouseTrackingMode !== "none";
      press = { event, held };
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", stop, true);
      if (held) { event.preventDefault(); event.stopPropagation(); term.focus(); }
    });

    return () => { stop(); clearTimeout(noteTimer); unbindList(); provider.dispose(); note.remove(); leave(); };
  }

  if (typeof window !== "undefined") window.attachTerminalLinks = attach;
  if (typeof module !== "undefined") module.exports = { findLinks, pickLinks, readLine, trimEnd, visibleLinks };
})();
