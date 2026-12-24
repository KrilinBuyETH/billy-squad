// Écran « Paramètres » (bas de la barre latérale) : langue, thème, taille du texte des terminaux.
// Les réglages vivent dans settings.json (côté principal) ; chaque changement s'applique tout de suite.
"use strict";

(() => {
  const api = window.squad && window.squad.settings;
  if (!api) return;
  const dialog = $("settings-dialog");
  const size = $("set-size");
  const fill = (p) => {
    $("set-language").value = p.language;
    $("set-theme").value = p.theme;
    $("set-notify-done").checked = p.notifyDone !== false;
    $("set-notify").checked = p.notifications !== false;
    $("set-updates-startup").checked = p.checkUpdatesOnStartup !== false;
    size.value = p.termFontSize;
    $("set-size-value").textContent = p.termFontSize;
    $("set-preview").style.setProperty("--preview-size", p.termFontSize + "px");
  };
  let dragging = false; // pendant le glissé, aucune réponse ne réécrit le curseur
  const save = (key, value) => api.set(key, value).then((p) => { if (!dragging) fill(p); }).catch(showError);
  const updates = window.squad.updater;
  let updateState;
  function showUpdate(state) {
    updateState = state;
    $("updates-status").textContent = t(state.key, state.params);
    $("updates-check").disabled = !state.enabled || state.busy;
    const progress = $("updates-progress");
    progress.hidden = !Number.isFinite(state.progress);
    if (!progress.hidden) progress.value = state.progress;
  }
  if (updates) {
    updates.onStatus(showUpdate);
    $("updates-check").onclick = async () => {
      $("updates-check").disabled = true;
      try { showUpdate(await updates.check()); }
      catch (e) { showUpdate({ key: "updates.error", enabled: true, busy: false }); }
    };
    document.addEventListener("squad:lang", () => { if (updateState) showUpdate(updateState); });
  }

  $("settings-btn").onclick = async () => {
    try { fill(await api.get()); } catch (e) { showError(e); }
    if (updates) {
      try { showUpdate(await updates.status()); }
      catch (e) { showUpdate({ key: "updates.error", enabled: false }); }
    }
    dialog.showModal();
  };
  $("set-language").onchange = (e) => save("language", e.target.value);
  $("set-notify-done").onchange = (e) => save("notifyDone", e.target.checked);
  $("set-notify").onchange = (e) => save("notifications", e.target.checked);
  $("set-updates-startup").onchange = (e) => save("checkUpdatesOnStartup", e.target.checked);
  $("set-theme").onchange = (e) => save("theme", e.target.value);
  size.oninput = () => { // aperçu seul ; l'enregistrement se fait au relâchement
    dragging = true;
    $("set-size-value").textContent = size.value;
    $("set-preview").style.setProperty("--preview-size", size.value + "px");
  };
  size.onchange = async () => { dragging = false; await save("termFontSize", Number(size.value)); };
})();
