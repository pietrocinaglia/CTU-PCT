#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="CTU PCT"
VERSION="0.20.0"
RELEASE_VERSION="0.20"
BUNDLE_ID="it.ctupct.desktop"
BUILD_ROOT="$(pwd)/.build-light"
STAGE="$BUILD_ROOT/app"
OUT="$BUILD_ROOT/out"
FINAL_APP="$(pwd)/$APP_NAME.app"
ICON_SOURCE="$(pwd)/assets/app-icon-master.png"
ICONSET="$BUILD_ROOT/CTU-PCT.iconset"
ICON_ICNS="$BUILD_ROOT/CTU-PCT.icns"

printf "\nCTU PCT — build macOS Universal Light\n"
printf "ARM64 + x86_64 • ASAR condiviso • locali IT/EN • staging minimale\n\n"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Questa build Universal macOS deve essere eseguita su un Mac."
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.12.0+ non è installato. Serve solo per creare la .app; non serve per usarla."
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

echo "Eseguo i controlli del progetto..."
npm test
npm run check

echo "Creo lo staging minimale..."
rm -rf "$BUILD_ROOT"
mkdir -p "$STAGE"
cp -R src "$STAGE/src"
cp -R config "$STAGE/config"
cp -R assets "$STAGE/assets"
cp LICENSE.txt LICENSE.it.txt NOTICE.txt AVVERTENZE.txt THIRD_PARTY_LICENSES.txt "$STAGE/"

echo "Genero l’icona macOS (.icns) dalla master approvata..."
if [ ! -f "$ICON_SOURCE" ]; then
  echo "Errore: icona master non trovata: $ICON_SOURCE"
  exit 1
fi
if ! command -v sips >/dev/null 2>&1 || ! command -v iconutil >/dev/null 2>&1; then
  echo "Errore: sips/iconutil non disponibili su questo Mac."
  exit 1
fi
mkdir -p "$ICONSET"
sips -z 16 16 "$ICON_SOURCE" --out "$ICONSET/icon_16x16.png" >/dev/null
sips -z 32 32 "$ICON_SOURCE" --out "$ICONSET/icon_16x16@2x.png" >/dev/null
sips -z 32 32 "$ICON_SOURCE" --out "$ICONSET/icon_32x32.png" >/dev/null
sips -z 64 64 "$ICON_SOURCE" --out "$ICONSET/icon_32x32@2x.png" >/dev/null
sips -z 128 128 "$ICON_SOURCE" --out "$ICONSET/icon_128x128.png" >/dev/null
sips -z 256 256 "$ICON_SOURCE" --out "$ICONSET/icon_128x128@2x.png" >/dev/null
sips -z 256 256 "$ICON_SOURCE" --out "$ICONSET/icon_256x256.png" >/dev/null
sips -z 512 512 "$ICON_SOURCE" --out "$ICONSET/icon_256x256@2x.png" >/dev/null
sips -z 512 512 "$ICON_SOURCE" --out "$ICONSET/icon_512x512.png" >/dev/null
sips -z 1024 1024 "$ICON_SOURCE" --out "$ICONSET/icon_512x512@2x.png" >/dev/null
iconutil -c icns "$ICONSET" -o "$ICON_ICNS"

cat > "$STAGE/package.json" <<JSON
{
  "name": "ctu-pct-desktop",
  "version": "$VERSION",
  "private": true,
  "productName": "$APP_NAME",
  "main": "src/main.js"
}
JSON

echo "Creo la Universal App..."
node ./node_modules/@electron/packager/bin/electron-packager.mjs "$STAGE" "$APP_NAME" \
  --platform=darwin \
  --arch=universal \
  --electron-version=44.5.1 \
  --out="$OUT" \
  --overwrite \
  --asar \
  --app-bundle-id="$BUNDLE_ID" \
  --app-version="$VERSION" \
  --osx-universal.mergeASARs=true

BUILT_APP="$OUT/$APP_NAME-darwin-universal/$APP_NAME.app"
if [ ! -d "$BUILT_APP" ]; then
  echo "Errore: bundle Universal non trovato: $BUILT_APP"
  exit 1
fi

echo "Inserisco l’icona macOS nel bundle..."
PACKAGED_ICON_NAME="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$BUILT_APP/Contents/Info.plist")"
cp "$ICON_ICNS" "$BUILT_APP/Contents/Resources/$PACKAGED_ICON_NAME"

echo "Rimuovo le localizzazioni Electron non necessarie..."
while IFS= read -r -d '' LOC; do
  NAME="$(basename "$LOC")"
  case "$NAME" in
    it.lproj|en.lproj|Base.lproj) ;;
    *) rm -rf "$LOC" ;;
  esac
done < <(find "$BUILT_APP/Contents" -type d -name '*.lproj' -print0 2>/dev/null)
if ! find "$BUILT_APP/Contents" -type d -name 'it.lproj' -print -quit | grep -q .; then
  echo "Avviso: locale italiano Electron non trovato; la build non viene pubblicata."
  exit 1
fi

echo "Preparo il file Licenze incluso nella .app..."
LICENSE_DEST="$BUILT_APP/Contents/Resources/CTU-PCT-Licenze.txt"
cp "$(pwd)/THIRD_PARTY_LICENSES.txt" "$LICENSE_DEST"
cp "$(pwd)/LICENSE.txt" "$BUILT_APP/Contents/Resources/CTU-PCT-Licenza.txt"
cp "$(pwd)/LICENSE.it.txt" "$BUILT_APP/Contents/Resources/CTU-PCT-Licenza-it.txt"
cp "$(pwd)/NOTICE.txt" "$BUILT_APP/Contents/Resources/CTU-PCT-Attribuzione.txt"
CHROMIUM_LICENSES="$(dirname "$BUILT_APP")/LICENSES.chromium.html"
if [ ! -f "$CHROMIUM_LICENSES" ]; then
  CHROMIUM_LICENSES="$(find "$BUILT_APP/Contents" -type f -name 'LICENSES.chromium.html' -print -quit 2>/dev/null || true)"
fi
if [ -z "$CHROMIUM_LICENSES" ] && [ -f "$(pwd)/node_modules/electron/dist/LICENSES.chromium.html" ]; then
  CHROMIUM_LICENSES="$(pwd)/node_modules/electron/dist/LICENSES.chromium.html"
fi
if [ -n "$CHROMIUM_LICENSES" ] && [ -f "$CHROMIUM_LICENSES" ]; then
  if [ "$CHROMIUM_LICENSES" != "$BUILT_APP/Contents/Resources/LICENSES.chromium.html" ]; then
    cp "$CHROMIUM_LICENSES" "$BUILT_APP/Contents/Resources/LICENSES.chromium.html"
  fi
  {
    printf "\n\n===============================================================================\n"
    printf "APPENDICE — NOTICE COMPLETI ELECTRON / CHROMIUM\n"
    printf "===============================================================================\n\n"
    if command -v textutil >/dev/null 2>&1; then
      textutil -convert txt -stdout "$CHROMIUM_LICENSES" 2>/dev/null || cat "$CHROMIUM_LICENSES"
    else
      cat "$CHROMIUM_LICENSES"
    fi
  } >> "$LICENSE_DEST"
else
  echo "Errore: i notice Electron/Chromium sono obbligatori per distribuire il runtime."
  exit 1
fi

ELECTRON_LICENSE="$(dirname "$BUILT_APP")/LICENSE"
if [ ! -f "$ELECTRON_LICENSE" ]; then
  echo "Errore: licenza originale Electron non trovata."
  exit 1
fi
cp "$ELECTRON_LICENSE" "$BUILT_APP/Contents/Resources/Electron-LICENSE.txt"

echo "Copio il bundle finale..."
rm -rf "$FINAL_APP"
ditto "$BUILT_APP" "$FINAL_APP"

APP_SIZE="$(du -sh "$FINAL_APP" | awk '{print $1}')"
printf "\n✓ Universal App creata\n"
printf "  %s\n" "$FINAL_APP"
printf "  Dimensione bundle: %s\n" "$APP_SIZE"
printf "\nArchitetture rilevate:\n"
file "$FINAL_APP/Contents/MacOS/$APP_NAME" || true

ZIP_PATH="$(pwd)/CTU-PCT-macOS-Universal-Light-v$RELEASE_VERSION.zip"
rm -f "$ZIP_PATH"
echo "Creo anche lo ZIP di distribuzione..."
ditto -c -k --sequesterRsrc --keepParent "$FINAL_APP" "$ZIP_PATH"
ZIP_SIZE="$(du -sh "$ZIP_PATH" | awk '{print $1}')"
printf "  ZIP: %s (%s)\n" "$ZIP_PATH" "$ZIP_SIZE"
rm -rf "$BUILD_ROOT"

printf "\nNota: il prototipo non è firmato/notarizzato Apple. Al primo avvio può essere necessario tasto destro → Apri.\n\n"
open -R "$FINAL_APP" || true
