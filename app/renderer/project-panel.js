"use strict";

// Le titre et les cases appartiennent au même chargement, même après A → B → A.
function projectPanel(name, load, render) {
  const panel = $(name), title = $(name + "-project"), list = $(name + "-list");
  let requestedDir, revision = 0;

  async function refresh() {
    if (panel.hidden) return;
    const dir = requestedDir = projectDir;
    const request = ++revision;
    const current = () => request === revision && !panel.hidden && dir === projectDir;
    title.textContent = "…";
    list.textContent = "";
    try {
      const data = await load(dir);
      if (!current()) return;
      title.textContent = shown(dir) || t(name + ".noFolder");
      render(data, dir, async (check, action) => {
        check.disabled = true;
        $("error").hidden = true;
        try { await action(); } catch (e) { if (current()) showError(e); }
        if (current()) await refresh();
      });
    } catch (e) {
      if (!current()) return;
      title.textContent = shown(dir) || t(name + ".noFolder");
      showError(e);
    }
  }

  document.addEventListener("squad:view", () => {
    if (!panel.hidden && requestedDir !== projectDir) refresh();
  });
  document.addEventListener("squad:lang", refresh);
  return refresh;
}
