// Permissions web de la fenêtre : liste blanche. L'interface ne fait que copier du texte (terminal).
"use strict";
const ALLOWED = new Set(["clipboard-sanitized-write"]);
const allowed = (permission) => ALLOWED.has(permission);

function apply(session) {
  session.setPermissionRequestHandler((_wc, permission, done) => done(allowed(permission)));
  session.setPermissionCheckHandler((_wc, permission) => allowed(permission));
}

module.exports = { allowed, apply };
