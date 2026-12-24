// Données scellées : chiffrées par le système, avec une empreinte intérieure. Une valeur modifiée ou recollée ailleurs est refusée.
"use strict";
const crypto = require("crypto");

const digest = (nonce, body) => crypto.createHash("sha256").update(nonce + "\n" + body).digest("hex");

function seal(cipher, data) {
  const nonce = crypto.randomBytes(16).toString("hex"), body = JSON.stringify(data);
  return cipher.encrypt(JSON.stringify({ sealed: 1, nonce, hash: digest(nonce, body), body }));
}

// Une ancienne clé ne contient que des caractères lisibles ; un contenu coupé ou abîmé, presque jamais.
const READABLE = /^[\x20-\x7e]{8,}$/;

// { data } si intact ; { plain } si ce n'est pas un contenu scellé (ancien format) ; null si illisible ou modifié.
function unseal(cipher, text) {
  let plain;
  try { plain = cipher.decrypt(text); } catch (e) { return null; }
  if (!READABLE.test(plain) && !plain.startsWith("{")) return null;
  let box;
  try { box = JSON.parse(plain); } catch (e) { return READABLE.test(plain) && !/"(sealed|nonce|hash|body)"|\\"/.test(plain) ? { plain } : null; }
  if (!box || typeof box !== "object" || !("sealed" in box)) return READABLE.test(plain) ? { plain } : null;
  try { return digest(box.nonce, box.body) === box.hash ? { data: JSON.parse(box.body) } : null; } catch (e) { return null; }
}

module.exports = { seal, unseal };
