#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js non trovato. Per avviare il progetto sorgente installare Node.js 22.12.0+."
  echo "Per creare l’app usa build-mac-app.command."
  read -n 1 -s -r -p "Premi un tasto per chiudere..."
  exit 1
fi
if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)'; then
  echo "Serve Node.js 22.12.0 o successivo. Versione trovata: $(node -v)"
  exit 1
fi

if [ ! -d node_modules/electron ] || [ ! -d node_modules/@electron/packager ] || [ "$(node -p 'require("./node_modules/electron/package.json").version' 2>/dev/null || true)" != "44.5.1" ] || [ "$(node -p 'require("./node_modules/@electron/packager/package.json").version' 2>/dev/null || true)" != "20.3.0" ]; then
  echo "Installo gli strumenti di build dalle versioni del package-lock..."
  npm ci
fi

npm start
