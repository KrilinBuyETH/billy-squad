// Accueil guidé : 3 étapes (projet, chef, premier message). Cahier des charges : livrables/ui-ux/accueil-guide.md.
// Progression gardée en local (localStorage) après chaque action réussie. Aide rouvre le guide à l'étape 1.
// Utilise les fonctions de app.js (openRecoverable, guarded, tiles, engines, projectDir…).
"use strict";

(() => {
  const KEY = "squad.guide";
  const load = () => { try { return window.guideAuto.normalize(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { return window.guideAuto.normalize({}); } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };
  const state = load();

  const box = document.createElement("dialog");
  box.id = "guide-box";
  box.className = "guide";
  box.setAttribute("aria-labelledby", "guide-title");
  document.body.append(box);
  const banner = $("guide-chief");

  let startDir = null; // projet actif à l'ouverture du guide : un changement fait avancer l'étape 1
  let engineState = {}; // id assistant -> clé de statut
  let opener = null;
  let leaving = false;
  let pickedEngine = ""; // choix du joueur, gardé quand le guide est redessiné
  let syncReason = null; // met à jour bouton et raison de l'étape 2 sans tout redessiner (le focus reste en place)

  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const button = (label, run, cls = "btn") => { const b = node("button", cls, label); b.type = "button"; b.onclick = run; return b; };

  function setStep(n) { state.step = n; save(); render(); }

  // État de chaque assistant : installé ? connecté ? (compte du projet, sinon Principal)
  async function checkEngines() {
    engineState = {};
    for (const e of engines) engineState[e.id] = "checking";
    render();
    let accounts = null, chosen = {};
    try {
      accounts = await window.squad.accounts.list();
      if (projectDir) chosen = (await window.squad.accounts.project(projectDir)) || {};
    } catch (e) { accounts = null; }
    for (const e of engines) {
      if (e.installed === false) { engineState[e.id] = "missing"; continue; }
      if (!accounts) { engineState[e.id] = "unknown"; continue; }
      const acc = accounts.find((a) => a.id === chosen[e.id]) || accounts.find((a) => a.engine === e.id && a.principal);
      engineState[e.id] = !acc ? "unknown" : acc.connected ? "ready" : "unconfirmed";
    }
    render();
  }

  function statusRows() {
    const wrap = node("div", "guide-engines");
    for (const e of engines) {
      const row = node("p", "guide-engine");
      const st = engineState[e.id] || "checking";
      row.append(node("b", "", e.label), " · ", t("guide." + st));
      if (st === "unconfirmed" || st === "unknown" || st === "ready") {
        const ab = button(t("guide.accounts"), () => { leaving = true; box.close(); $("accounts-btn").click(); }, "btn small");
        ab.setAttribute("aria-label", t("guide.accountsFor", { name: e.label }));
        row.append(" ", ab);
      }
      wrap.append(row);
    }
    wrap.setAttribute("aria-live", "polite");
    return wrap;
  }

  const bestEngine = () => {
    const ok = engines.filter((e) => e.installed !== false);
    return (ok.find((e) => engineState[e.id] === "ready") || ok[0] || {}).id || "";
  };

  function render() {
    if (!box.open) return;
    // focus gardé : si la boîte avait le focus (ou l'a perdu), on le remet au même rang après redessin
    const ae = document.activeElement;
    const had = box.contains(ae) || ae === document.body || !ae;
    const ctrls = () => [...box.querySelectorAll("button,select")];
    const idx = box.contains(ae) ? ctrls().indexOf(ae) : -1;
    const tag = idx >= 0 ? ae.tagName : "";
    box.textContent = "";
    syncReason = null;
    const head = node("div", "guide-head");
    const title = node("h2", "", state.step === 1 ? t("guide.project") : t("guide.chief"));
    title.id = "guide-title";
    title.tabIndex = -1;
    head.append(node("small", "", t("guide.step", { n: state.step })), title);
    head.append(button(t("about.open"), () => { if (window.openAbout) window.openAbout(); }, "btn small"));
    head.append(button(t("guide.close"), () => box.close(), "btn small guide-close"));
    box.append(node("h1", "guide-welcome", t("guide.title")), head);

    if (state.step === 1) {
      box.append(node("p", "muted", t("guide.folderHint")));
      box.append(button(t("guide.new"), () => { $("project-new").click(); }, "btn primary"));
      box.append(node("p", "muted", t("guide.nameHint")));
      box.append(button(t("guide.folderless"), () => { $("project-nofolder").click(); }));
      if (projectDir) box.append(node("p", "")), box.append(button(t("guide.keep"), () => setStep(2)));
      box.append(statusRows());
    } else {
      box.append(node("p", "muted", t("guide.pick")));
      const label = node("label");
      const select = node("select");
      select.id = "guide-engine";
      select.setAttribute("aria-label", t("header.engine"));
      for (const e of engines) {
        const o = new Option(e.installed === false ? t("header.engineUnavailable", { name: e.label }) : e.label, e.id);
        o.disabled = e.installed === false;
        select.add(o);
      }
      select.value = pickedEngine && [...select.options].some((o) => o.value === pickedEngine && !o.disabled) ? pickedEngine : bestEngine();
      const openBtn = button(t("guide.open"), () => openChief(select.value), "btn primary");
      openBtn.setAttribute("aria-describedby", "guide-reason");
      const reason = node("p", "reason");
      reason.id = "guide-reason";
      const sync = () => {
        const why = openBlocker([["chef", select.value]]);
        openBtn.disabled = !!why;
        reason.textContent = why;
        reason.hidden = !why;
      };
      select.onchange = () => { pickedEngine = select.value; sync(); };
      syncReason = sync;
      sync();
      label.append(select);
      box.append(label, " ", openBtn, reason, statusRows());
    }
    if (had) {
      const same = idx >= 0 ? ctrls()[idx] : null;
      ((same && same.tagName === tag && !same.disabled) ? same : $("guide-title")).focus();
    }
  }

  const chiefTile = () => [...tiles.values()].find((x) => x.name === "chef" && projectDir && x.dir.toLowerCase() === projectDir.toLowerCase());

  function openChief(engineId) {
    guarded(async () => {
      const existing = chiefTile();
      if (existing) existing.term.focus();
      else await openRecoverable("chef", engineId);
      state.step = 3;
      save();
      box.close();
      showBanner();
    });
  }

  // Étape 3 : bandeau au-dessus des fenêtres (le chef a sa tuile ; le joueur écrit et envoie lui-même)
  function showBanner() {
    banner.textContent = "";
    if (state.done || state.step !== 3) { banner.hidden = true; return; }
    const prompt = node("p", "guide-prompt");
    prompt.hidden = true;
    prompt.id = "guide-prompt";
    prompt.textContent = t("guide.prompt");
    const ask = button(t("guide.message"), () => {
      prompt.hidden = false;
      const tile = chiefTile();
      if (tile) tile.term.focus();
    }, "btn primary");
    ask.setAttribute("aria-describedby", "guide-prompt");
    banner.append(node("b", "", t("guide.title")), " ", ask, prompt, button(t("guide.done"), () => { state.done = true; save(); banner.hidden = true; }, "btn"));
    banner.hidden = false;
  }

  function show() {
    opener = document.activeElement;
    startDir = projectDir;
    state.step = 1;
    state.done = false;
    save();
    banner.hidden = true;
    if (!box.open) box.showModal();
    render();
    $("guide-title").focus();
    checkEngines();
  }

  box.addEventListener("close", () => {
    if (!state.seen) { state.seen = true; save(); } // fermé (Échap, croix, fin) : ne reviendra plus tout seul
    if (leaving) { leaving = false; return; } // le joueur part vers un autre écran (Comptes) : on ne vole pas le focus
    const back = opener && opener.focus && document.contains(opener) ? opener : $("help-btn");
    back.focus();
  });

  window.guideRefresh = () => {
    // l'étape 1 avance quand un projet est choisi ou créé ; l'état des boutons de l'étape 2 suit les assistants
    if (box.open && state.step === 1 && projectDir && projectDir !== startDir) { setStep(2); $("guide-title").focus(); checkEngines(); }
    else if (box.open && state.step === 2 && syncReason) syncReason();
    if (!banner.hidden) showBanner();
  };

  let started = false;
  const init = () => {
    if (started) return;
    started = true;
    document.addEventListener("squad:lang", () => { render(); showBanner(); });
    window.squad.accounts.onChange(() => { if (box.open) checkEngines(); });
    const action = window.guideAuto.autoAction(state, { hasTiles: tiles.size > 0, hasChief: !!chiefTile() });
    if (action === "dialog") {
      state.seen = true; // montré une fois : plus d'ouverture automatique, même sans fermeture propre
      save();
      const openAuto = () => {
        // une seule fenêtre à la fois : si un autre dialogue (ex. « Outils nécessaires ») est ouvert, on attend sa fermeture
        if (document.querySelector("dialog[open]")) {
          document.addEventListener("close", () => setTimeout(() => { if (!box.open) openAuto(); }, 50), { capture: true, once: true });
          return;
        }
        opener = null;
        startDir = projectDir;
        box.showModal();
        render();
        $("guide-title").focus();
        checkEngines();
      };
      openAuto();
    } else if (action === "banner") { state.seen = true; save(); showBanner(); }
  };
  // le tuto a décidé s'il s'ouvre seul : les autres fenêtres automatiques (Outils nécessaires) peuvent alors passer après lui
  const initAndAnnounce = () => { try { init(); } finally { window.guideInitDone = true; document.dispatchEvent(new Event("squad:guide-init")); } };

  // Aide branché dès le chargement du script ; le démarrage attend que app.js ait fini start().
  $("help-btn").onclick = show;
  window.guideStart = init;
  if (window.squadReady) initAndAnnounce();
  else document.addEventListener("squad:ready", initAndAnnounce, { once: true });
})();
