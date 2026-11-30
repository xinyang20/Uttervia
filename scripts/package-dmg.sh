#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app=outputs/Uttervia.app
codesign --verify --deep --strict "$app"
stage="$(mktemp -d "$PWD/outputs/.dmg.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/image"
ditto "$app" "$stage/image/Uttervia.app"
ln -s /Applications "$stage/image/Applications"
hdiutil create -quiet -volname Uttervia -fs HFS+ -format UDZO -srcfolder "$stage/image" "$stage/Uttervia.dmg"
hdiutil verify "$stage/Uttervia.dmg"
mv -f "$stage/Uttervia.dmg" outputs/Uttervia.dmg
printf '%s/outputs/Uttervia.dmg\n' "$PWD"
