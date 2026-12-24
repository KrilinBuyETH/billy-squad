// Clés, jetons et mots de passe remplacés par des points dans un texte à montrer.
// Dans le doute on masque : un identifiant technique caché ne gêne pas, une clé affichée si.
// Motifs à répétitions bornées : temps proportionnel à la longueur du texte.
"use strict";

const MASK = "••••••••"; // aucun mot : rien à traduire, rien à trouver par la recherche

const WHOLE = [
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----|$)/g,
  /\b(?:sk|pk|rk|whsec)[-_][A-Za-z0-9_-]{12,}/g,
  /\bgh[a-z]_[A-Za-z0-9]{16,}/g, /\bgithub_pat_[A-Za-z0-9_]{16,}/g, /\bgl[a-z]{2,5}-[A-Za-z0-9_-]{16,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{12,}/g, /\bAIza[0-9A-Za-z_-]{20,}/g, /\bya29\.[0-9A-Za-z_-]{16,}/g, /\bGOCSPX-[0-9A-Za-z_-]{16,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/g, /\bxapp-[A-Za-z0-9-]{10,}/g, /\b(?:hf|npm|dop_v1|shpat|shpss)_[A-Za-z0-9]{16,}/g, /\bpypi-[A-Za-z0-9_-]{16,}/g,
  /\bSG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, /\b\d{8,12}:[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,4}/g,
  /\b(?:hooks\.slack\.com\/services|discord(?:app)?\.com\/api\/webhooks)\/[^\s"'<>]{8,}/gi,
  /\b[A-Fa-f0-9]{32,}\b/g,
];

const PASSWORD = "passwords?|passwd|passphrase|pwd|mots? de passe|mdp|code pin|pin code|seed phrase|phrase secr[eè]te|(?:set-)?cookies?|authorization";
const TOKEN = "api[_ -]?keys?|access[_ -]?keys?|private[_ -]?key|cl[eé]s? (?:api|secr[eè]te|priv[eé]e)|secret|token|jeton|credentials?|auth[_-]key|encryption[_-]key|session[_-]?key";
const LINK = "[\\w-]{0,40}[\"'`*)\\]]{0,4}[ \\t]{0,4}(?:=>|:=|[:=]|\\b(?:est|is|vaut)\\b)[ \\t]{0,4}[*`]{0,3}"; // ce qui relie le nom à sa valeur
const BELOW = "[\\w-]{0,40}[\"'`*)\\]]{0,4}[ \\t]{0,4}[:=][*`]{0,3}[ \\t]{0,20}\\n{1,2}[ \\t]{0,20}(?:```\\w{0,15}[ \\t]{0,4}\\n)?(?:[>*-][ \\t]{1,4})?[*`]{0,3}";
const QUOTED = "\"(?:[^\"\\\\\\n]|\\\\.){1,400}\"?|'(?:[^'\\\\\\n]|\\\\.){1,400}'?";
const VALUE = `(?:${QUOTED}|[^\\s"']{1,400})`;
const NAMED = [
  [new RegExp(`((?:^|\\s)--?[\\w-]{0,40}(?:${PASSWORD}|${TOKEN})[ \\t=]{1,4})(?!--?[a-z])${VALUE}`, "gi"), "$1" + MASK],     // --password valeur
  [new RegExp(`((?:^|\\s)--?(?:[\\w-]{0,40}-)?pass(?:in|out)?[ \\t=]{1,4})(?!--?[a-z])${VALUE}`, "gi"), "$1" + MASK],     // --pass valeur
  [/(\bcurl\b(?:[^\n]|\\\n){0,400}?\s(?:-[a-z]{0,10}u|--(?:proxy-)?user)[ \t=]{0,4})(?:"[^"\n:]{0,200}:[^"\n]{1,400}"?|'[^'\n:]{0,200}:[^'\n]{1,400}'?|[^\s"':]{0,200}:[^\s]{1,400})/gi, "$1" + MASK], // curl -u nom:valeur
  [/(\b(?:mysql|mariadb)[\w-]{0,20}\b[^\n]{0,200}?\s-p)[^\s]{1,400}/gi, "$1" + MASK],                                      // mysql -pvaleur
  [/(\b(?:sshpass|docker login|7z)\b[^\n]{0,200}?\s-p[ \t]{0,4})[^\s]{1,400}/gi, "$1" + MASK],
  [/((?:^|\s)-p)(?=[^\s]{0,100}[a-z])(?=[^\s]{0,100}\d)[^\s]{6,400}/gi, "$1" + MASK],
  [new RegExp(`(\\|[^|\\n]{0,40}(?:${PASSWORD}|${TOKEN})[^|\\n]{0,40}\\|[ \\t]{0,20})[^|\\n]{1,400}`, "gi"), "$1" + MASK + " "],   // | password | valeur |
  [new RegExp(`((?:${PASSWORD})${BELOW})[^\\n]{1,400}`, "gi"), "$1" + MASK],                                              // valeur à la ligne suivante
  [new RegExp(`((?:${TOKEN})${BELOW})[^\\s]{6,400}(?=[ \\t]{0,20}(?:\\n|$))`, "gi"), "$1" + MASK],
  [new RegExp(`((?:${PASSWORD})${LINK})(?:${QUOTED}|[^\\n]{1,400})`, "gi"), "$1" + MASK],                    // une phrase entière peut être le mot de passe
  [new RegExp(`((?:${TOKEN})${LINK}(?:(?:bearer|basic|token)[ \\t]{1,4})?)(?:${QUOTED}|[^\\s"',;]{6,})`, "gi"), "$1" + MASK],
  [/\b((?:bearer|basic)[ \t]{1,4})[A-Za-z0-9._~+\/=-]{12,}/gi, "$1" + MASK],
  [/([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s\/@"'<>]{1,400}@/gi, "$1" + MASK + "@"],                               // https://nom:motdepasse@site
  [/([?&#](?:[\w-]{0,30}(?:key|token|secret|sig|signature|password|pwd|auth|code))=)[^\s&#"'<>]{4,}/gi, "$1" + MASK],
];

function entropy(s) {
  const n = new Map();
  for (const c of s) n.set(c, (n.get(c) || 0) + 1);
  let bits = 0;
  for (const k of n.values()) bits -= (k / s.length) * Math.log2(k / s.length);
  return bits;
}
// longue suite sans espace : majuscules, minuscules et chiffres mêlés = jeton ; avec des « / », seulement si elle paraît tirée au hasard
const mixed = (s) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);

function maskSecrets(text) {
  let out = String(text);
  for (const re of WHOLE) out = out.replace(re, MASK);
  for (const [re, to] of NAMED) out = out.replace(re, to);
  out = out.replace(/[A-Za-z0-9_-]{32,}={0,2}/g, (s) => (mixed(s) ? MASK : s));
  return out.replace(/[A-Za-z0-9+\/]{40,}={0,2}/g, (s) => (mixed(s) && entropy(s.slice(0, 400)) > 4.6 ? MASK : s));
}

module.exports = { maskSecrets, MASK };
