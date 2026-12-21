// Avis : fichier de données illisible, copie gardée à côté.
"use strict";

(() => {
  const shown = new Map(); // fichier -> copie
  const show = () => {
    $("data-notice-text").textContent = [...shown].map(([file, copy]) =>
      t(copy ? "dataNotice.kept" : "dataNotice.notKept", { file: file.split(/[\\/]/).pop(), copy })).join("\n");
    $("data-notice").hidden = !shown.size;
  };
  const add = (list) => { for (const n of list) shown.set(n.file, n.copy); show(); };
  $("data-notice-close").onclick = () => { shown.clear(); show(); };
  document.addEventListener("squad:lang", show);
  window.squad.data.onNotice((n) => add([n]));
  window.squad.data.notices().then(add).catch(() => {});
})();
