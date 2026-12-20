// Lancé par Claude Code après un /clear : note le nouvel identifiant de conversation pour l'application.
const fs = require("fs");
let raw = "";
process.stdin.on("data", (d) => { raw += d; });
process.stdin.on("end", () => { try { fs.writeFileSync(process.argv[2], raw); } catch (e) {} });
