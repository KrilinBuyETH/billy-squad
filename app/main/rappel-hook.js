// Lancé par Claude Code au démarrage, après un /clear, un /compact ou une reprise : renvoie la règle de parole
// rappelée dans le contexte de l'agent. Ne lit ni clé ni réglage ; ne plante jamais (sinon le lancement serait bloqué).
"use strict";
const fs = require("fs");

try {
  const file = process.argv[2];
  const text = file ? fs.readFileSync(file, "utf8").trim().slice(0, 700) : "";
  process.stdout.write(JSON.stringify(text ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } } : {}));
} catch (e) {
  process.stdout.write("{}");
}
process.exit(0);
