// Textes de l'interface. Clés plates pointées ("settings.title"), fichiers renderer/i18n/<langue>.json.
// Le français sert de repli. Les éléments statiques portent data-i18n (texte), data-i18n-title, data-i18n-placeholder.
"use strict";

(() => {
  const SUPPORTED = ["fr", "en"];
  let base = {};
  let current = {};
  let lang = "fr";

  // t("clé", { nom: valeur }) : remplace {nom}. Clé inconnue : la clé elle-même.
  window.t = (key, vars) => {
    let text = current[key] !== undefined ? current[key] : base[key] !== undefined ? base[key] : key;
    if (vars) for (const [k, v] of Object.entries(vars)) text = text.split("{" + k + "}").join(String(v));
    return text;
  };

  // Rôles du catalogue : libellé et description traduits par id (roles.<id>.label / .desc).
  // Rôle créé par le joueur, ou clé absente : texte d'origine.
  window.accountDisplayName = (account) => ["principal-claude", "principal-codex"].includes(account.id) ? t("accounts.primaryName") : account.label;
  const known = (key) => current[key] !== undefined || base[key] !== undefined;
  window.effortLabel = (level) => {
    const key = "effort." + level;
    return known(key) ? t(key) : level;
  };
  window.roleLabel = (r) => (!r.custom && known("roles." + r.id + ".label") ? t("roles." + r.id + ".label") : r.label);
  window.roleDesc = (r) => (!r.custom && known("roles." + r.id + ".desc") ? t("roles." + r.id + ".desc") : r.description || "");

  // Texte venu des données (rôles, liens…) : traduit seulement s'il est encore celui d'origine (français, apostrophes ignorées).
  const plain = (s) => String(s).replace(/['’]/g, " ");
  window.tSame = (key, text) => (base[key] !== undefined && plain(base[key]) === plain(text) ? t(key) : text);

  window.applyI18n = (root = document) => {
    for (const n of root.querySelectorAll("[data-i18n]")) n.textContent = t(n.dataset.i18n);
    // texte avec gras : seules les balises <b>…</b> sont admises, tout le reste reste du texte
    for (const n of root.querySelectorAll("[data-i18n-rich]")) {
      const parts = t(n.dataset.i18nRich).split(/(<b>|<\/b>)/);
      let bold = null;
      const nodes = [];
      for (const part of parts) {
        if (part === "<b>" && !bold) { bold = document.createElement("b"); nodes.push(bold); }
        else if (part === "</b>") bold = null;
        else if (part && part !== "<b>") (bold || { append: (x) => nodes.push(x) }).append(document.createTextNode(part));
      }
      n.replaceChildren(...nodes);
    }
    for (const n of root.querySelectorAll("[data-i18n-title]")) n.title = t(n.dataset.i18nTitle);
    for (const n of root.querySelectorAll("[data-i18n-aria]")) n.setAttribute("aria-label", t(n.dataset.i18nAria));
    for (const n of root.querySelectorAll("[data-i18n-placeholder]")) n.placeholder = t(n.dataset.i18nPlaceholder);
  };

  // choix : "system" | "fr" | "en" ; locale : celle du système (ex. "en-US")
  const resolve = (choice, locale) => {
    if (SUPPORTED.includes(choice)) return choice;
    const sys = String(locale || navigator.language || "fr").slice(0, 2).toLowerCase();
    return SUPPORTED.includes(sys) ? sys : "fr";
  };

  // Charge la langue puis rafraîchit la page ; n'interrompt aucune tâche en cours.
  window.setLanguage = async (choice, locale) => {
    lang = resolve(choice, locale);
    const data = await window.squad.i18n.load(lang);
    base = data.fr || {};
    current = data.lang || {};
    document.documentElement.lang = lang;
    applyI18n();
    document.dispatchEvent(new CustomEvent("squad:lang", { detail: lang }));
    return lang;
  };
  window.currentLanguage = () => lang;
})();
