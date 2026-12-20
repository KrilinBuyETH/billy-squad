// « À propos » : nom, version, licence, lien du dépôt. Les valeurs viennent du principal (brand.js + package.json).
"use strict";

(() => {
  const api = window.squad && window.squad.about;
  if (!api) return;
  const box = $("about-box");
  window.openAbout = async () => {
    try {
      const info = await api.info();
      $("about-title").textContent = info.name;
      $("about-version").textContent = t("about.version", { version: info.version });
      $("about-license").textContent = t("about.license", { license: info.license });
      $("about-repo").hidden = !info.repo;
      $("about-repo").onclick = () => api.openRepo().catch(showError);
      if (!box.open) box.showModal();
    } catch (e) { showError(e); }
  };
})();
