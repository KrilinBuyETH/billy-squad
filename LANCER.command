#!/bin/bash
cd "$(dirname "$0")/app" || exit 1
ELECTRON="$(pwd)/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
[ -x "$ELECTRON" ] || { echo "Pas encore installé : lance d'abord INSTALLER.command."; exit 1; }
nohup "$ELECTRON" "$(pwd)" >/dev/null 2>&1 &
echo "Billy Squad s'ouvre. Tu peux fermer cette fenêtre."
