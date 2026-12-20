// Pause, reprise et arrêt : boutons de chaque fenêtre et de chaque projet.
"use strict";

// Demande de confirmation dans la page (jamais de boîte bloquante du navigateur).
function confirmStop(text, action = t("pause.stop")) {
  const box = $("confirm");
  $("confirm-yes").textContent = action;
  $("confirm-text").textContent = text;
  box.returnValue = "";
  box.showModal();
  // Le choix est lu au clic (submit), sans attendre l'événement « close » (retardé si la fenêtre est masquée) ;
  // « close » reste le filet pour Échap.
  return new Promise((resolve) => {
    const form = box.querySelector("form");
    let done = false;
    const finish = (yes) => { if (done) return; done = true; form.removeEventListener("submit", onSubmit); box.removeEventListener("close", onClose); resolve(yes); };
    const onSubmit = (e) => finish(!!e.submitter && e.submitter.value === "yes");
    const onClose = () => finish(box.returnValue === "yes");
    form.addEventListener("submit", onSubmit);
    box.addEventListener("close", onClose);
  });
}

const canPause = () => !!(window.squad.agents.pause && window.squad.projects && window.squad.projects.pause);

// Boutons d'un projet, selon l'état de ses fenêtres.
function projectButtons(dir, running, paused) {
  const out = [];
  const add = (label, title, action) => {
    const b = el("button", "btn small", label);
    b.title = title;
    b.disabled = opening;
    b.onclick = () => guarded(action);
    out.push(b);
  };
  const api = window.squad.projects;
  if (!canPause()) return out;
  if (running) add(t("pause.pause"), t("pause.pauseHint"), () => api.pause(dir));
  if (paused) add(t("pause.resume"), t("pause.resumeHint"), async () => {
    const result = await api.resume(dir, { cols: 80, rows: 24 });
    if (result && result.errors && result.errors.length) showError(result.errors.join(" ; "));
  });
  if (running || paused) add(t("pause.stopProject"), t("pause.stopHint"), async () => {
    if (await confirmStop(t("pause.confirmStop"))) await api.stop(dir);
  });
  return out;
}

// Barre du haut : le projet affiché.
document.addEventListener("squad:view", () => {
  const box = $("project-actions");
  const mine = [...tiles.values()].filter((t) => projectDir && t.dir.toLowerCase() === projectDir.toLowerCase());
  // agents arrêtés (plus de case) : « Reprendre » du projet les rouvre aussi
  const paused = mine.filter((t) => t.state === "paused").length;
  const running = mine.filter((t) => t.state === "starting" || t.state === "ready").length;
  box.textContent = "";
  box.append(...projectButtons(projectDir, running, paused));
});
