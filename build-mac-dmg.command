#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="CTU PCT"
RELEASE_VERSION="0.20"
APP_PATH="$(pwd)/$APP_NAME.app"
DMG_PATH="$(pwd)/CTU-PCT-v$RELEASE_VERSION.dmg"
LAYOUT_PATH="$(pwd)/packaging/dmg-layout.bin"
VOLUME_NAME="CTU PCT $RELEASE_VERSION — trascina in Applicazioni"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "La creazione del DMG deve essere eseguita su macOS."
  exit 1
fi

case "${1:-}" in
  "") bash ./build-mac-universal-light.command ;;
  --use-existing-app) ;;
  *) echo "Uso: build-mac-dmg.command [--use-existing-app]"; exit 1 ;;
esac

if [ ! -d "$APP_PATH" ] || [ ! -f "$LAYOUT_PATH" ]; then
  echo "App compilata o disposizione delle icone non disponibile."
  exit 1
fi

APP_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP_PATH/Contents/Info.plist")"
if [ "$APP_VERSION" != "0.20.0" ]; then
  echo "La .app deve corrispondere alla versione 0.20."
  exit 1
fi

DMG_TEMP="$(mktemp -d "$(pwd)/.dmg-stage.XXXXXX")"
DMG_STAGE="$DMG_TEMP/contenuto"
DMG_MOUNT="$DMG_TEMP/volume"
mkdir "$DMG_STAGE"
cleanup() {
  if mount | grep -Fq " on $DMG_MOUNT ("; then
    /usr/sbin/diskutil eject "$DMG_MOUNT" || return 1
  fi
  rm -rf "$DMG_TEMP"
}
trap cleanup EXIT
ditto "$APP_PATH" "$DMG_STAGE/$APP_NAME.app"
ln -s /Applications "$DMG_STAGE/Applicazioni"
cp "$LAYOUT_PATH" "$DMG_STAGE/.DS_Store"

echo "Creo il DMG con l’app e il collegamento ad Applicazioni..."
if /usr/sbin/diskutil image create from --help >/dev/null 2>&1; then
  /usr/sbin/diskutil image create from --format ASIF --volumeName "$VOLUME_NAME" "$DMG_STAGE" "$DMG_TEMP/contenuto.asif"
  /usr/sbin/diskutil image attach --nobrowse --mountPoint "$DMG_MOUNT" "$DMG_TEMP/contenuto.asif"
  cp "$LAYOUT_PATH" "$DMG_MOUNT/.DS_Store"
  sync
  /usr/sbin/diskutil eject "$DMG_MOUNT"
  /usr/sbin/diskutil image create from --format UDZO "$DMG_TEMP/contenuto.asif" "$DMG_TEMP/installer.dmg"
else
  /usr/bin/hdiutil create -volname "$VOLUME_NAME" -srcfolder "$DMG_STAGE" -format UDZO "$DMG_TEMP/installer.dmg"
fi

/usr/bin/hdiutil verify "$DMG_TEMP/installer.dmg"
mv -f "$DMG_TEMP/installer.dmg" "$DMG_PATH"
printf "\n✓ DMG creato: %s\n" "$DMG_PATH"
printf "Aprilo e trascina CTU PCT su Applicazioni.\n"
