#!/bin/bash
# Installe Billy Squad sur Mac et pose un lanceur sur le Bureau.
cd "$(dirname "$0")" || exit 1
ICI="$(pwd)"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
echec() { echo; echo "ÉCHEC : $1"; exit 1; }

echo "== Vérification de Node.js"
command -v node >/dev/null && command -v npm >/dev/null || echec "Node.js n'est pas installé. Prends la version LTS sur https://nodejs.org puis relance."
node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' || echec "Node.js est trop ancien ($(node --version)). Installe la version LTS."

echo "== Installation des bibliothèques (quelques minutes, Internet nécessaire)"
cd "$ICI/app" || echec "dossier app introuvable."
npm install --no-audit --no-fund || echec "l'installation a échoué."
ELECTRON="$ICI/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
[ -x "$ELECTRON" ] || node node_modules/electron/install.js
[ -x "$ELECTRON" ] || echec "Electron n'a pas pu être téléchargé."
chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper 2>/dev/null

echo "== Lanceur sur le Bureau"
printf '#!/bin/bash\nexec /bin/bash %q\n' "$ICI/LANCER.command" > "$HOME/Desktop/Billy Squad.command"
chmod +x "$HOME/Desktop/Billy Squad.command" "$ICI/LANCER.command"

command -v claude >/dev/null || echo "Attention : Claude Code ne semble pas installé."
command -v codex >/dev/null || echo "Attention : Codex ne semble pas installé."
echo
echo "C'est prêt. Double-clique sur « Billy Squad » sur le Bureau."
