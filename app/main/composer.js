// Lecture de la zone de saisie de Codex sur une copie de l'écran. Fonctions pures, sans Electron.

const RULE = /^\s*─{10,}\s*$/;
const squash = (s) => String(s || "").replace(/\s+/g, "");

// Texte de la saisie : du « › » placé juste sous un trait jusqu'au trait suivant.
// null si elle n'est pas reconnue (menu plein écran, autre version) : ne rien en conclure.
function composerText(screen) {
  const lines = String(screen || "").split("\n");
  let end = lines.length - 1;
  while (end >= 0 && !RULE.test(lines[end])) end--;
  let start = end - 1;
  while (start >= 0 && !RULE.test(lines[start])) start--;
  if (start < 0 || !/^\s*›/.test(lines[start + 1])) return null;
  return lines.slice(start + 1, end).join("\n").replace(/^\s*›/, "").trim();
}

// Notre message est-il encore dans la saisie ? Vrai seulement si le texte affiché vient bien de lui :
// en entier, en partie (saisie qui défile), replié en « [Pasted Content … chars] », ou fin réécrite par un menu.
function inComposer(screen, message) {
  const shown = squash(composerText(screen)), sent = squash(message);
  if (!shown || !sent) return false;
  if (/^\[PastedContent\d+chars\]/.test(shown)) return true;
  if (shown.length >= 8 && sent.includes(shown)) return true;
  // le dernier « @mot » ou « $mot » a pu être remplacé par le menu : on compare ce qui précède
  const start = squash(String(message).trimEnd().replace(/[@$]\S*$/, "")).slice(0, 24);
  return start.length >= 8 && shown.startsWith(start);
}

module.exports = { composerText, inComposer };
