// Vérification des outils (Node.js, Claude Code, Codex) : liste des manquants, « Installer » au choix du joueur,
// rappel de connexion (à faire soi-même), « Recharger la vérification ». Aucune commande ne vient d'ici : le principal décide.
"use strict";

(() => {
  const api = window.squad && window.squad.tools;
  if (!api) return;
  const box = $("tools-box");
  const list = $("tools-list");
  const status = $("tools-status");
  let busy = false;
  let pending = false; // ouverture automatique au démarrage en attente (un autre dialogue est ouvert)

  function render(tools) {
    list.textContent = "";
    for (const tool of tools) {
      const li = document.createElement("li");
      const name = document.createElement("b");
      name.textContent = tool.label + " : ";
      const state = document.createElement("span");
      state.textContent = tool.installed ? t("tools.present") : t("tools.missing") + (tool.required ? "" : " — " + t("tools.optional"));
      li.append(name, state);
      if (!tool.installed) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn";
        button.disabled = busy;
        if (tool.id === "node") {
          button.textContent = t("tools.download");
          button.onclick = () => api.openNode().catch(showError);
        } else if (tool.canInstall) {
          button.textContent = t("tools.install");
          button.onclick = () => install(tool);
        } else button.hidden = true;
        li.append(" ", button);
      }
      list.append(li);
    }
    if (tools.every((x) => x.installed)) status.textContent = t("tools.allOk");
  }

  async function install(tool) {
    if (busy) return;
    busy = true;
    status.textContent = t("tools.installing", { name: tool.label });
    try {
      const result = await api.install(tool.id);
      if (result.cancelled) status.textContent = "";
      else if (!result.ok) status.textContent = t("tools.failed", { name: tool.label, code: result.code });
      else {
        const now = result.tools.find((x) => x.id === tool.id);
        status.textContent = now && now.installed
          ? t("tools.installed", { name: tool.label }) + " " + t("tools.loginReminder", { name: tool.label })
          : t("tools.stillMissing", { name: tool.label });
      }
      render(result.tools);
      if (window.refreshEngines) await window.refreshEngines();
    } catch (e) { showError(e); } finally { busy = false; }
  }

  async function reload() {
    status.textContent = "";
    const tools = await api.check();
    render(tools);
    if (window.refreshEngines) await window.refreshEngines(); // menu moteur à jour sans relancer
    return tools;
  }

  window.openTools = async () => {
    pending = false; // ouverture manuelle : plus d'ouverture automatique en attente
    try {
      await reload();
      if (!box.open) box.showModal();
    } catch (e) { showError(e); }
  };
  $("tools-recheck").onclick = () => reload().catch(showError);
  $("tools-open").onclick = () => window.openTools();

  // Au démarrage : on ne s'ouvre que si Claude Code ou Codex manque (Node.js seul n'est pas bloquant).
  // Une seule fenêtre à la fois : tant qu'un autre dialogue (le tuto…) est ouvert, on attend qu'il se ferme.
  let guideWaitOver = false; // filet : si le tuto ne répond jamais, on n'attend pas plus de 3 s
  setTimeout(() => { guideWaitOver = true; tryOpen(); }, 3000);
  document.addEventListener("squad:guide-init", () => setTimeout(tryOpen, 200));
  const tryOpen = () => {
    if (!pending || box.open || document.querySelector("dialog[open]")) return;
    if (!window.guideInitDone && !guideWaitOver) return; // le tuto décide d'abord s'il s'ouvre seul (il passe avant)
    pending = false;
    box.showModal();
  };
  // « close » ne remonte pas : on l'écoute en capture, pour tout dialogue
  document.addEventListener("close", () => setTimeout(tryOpen, 200), true); // 200 ms : le tuto (50 ms) passe avant
  let started = false;
  const startCheck = () => {
    if (started) return; // jamais deux fois (écouteur + démarrage immédiat)
    started = true;
    setTimeout(async () => {
      try {
        const tools = await api.check();
        console.log("[tools] démarrage :", tools.map((x) => x.id + "=" + (x.installed ? "ok" : "manquant")).join(" "));
        if (!tools.some((x) => x.required && !x.installed)) return;
        render(tools);
        pending = true;
        tryOpen();
      } catch (e) { console.error("[tools] vérification au démarrage impossible :", e); } // ne bloque jamais le démarrage
    }, 0);
  };
  // app.js peut avoir déjà envoyé squad:ready (il est chargé avant ce fichier) : on démarre alors tout de suite
  if (window.squadReady) startCheck();
  else document.addEventListener("squad:ready", startCheck, { once: true });
})();
