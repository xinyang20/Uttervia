#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/desktop.sh build --bundles app -- --locked
mkdir -p outputs
stage="$(mktemp -d "$PWD/outputs/.package.XXXXXXXX")"
trap 'if [ -d "$stage" ]; then rm -rf "$stage"; fi' EXIT
app="$stage/Uttervia.app"
archive="$stage/Uttervia.zip"
mv "src-tauri/target/release/bundle/macos/Uttervia.app" "$app"
bash scripts/bundle-local-runtime.sh "$app"
codesign --force --deep --sign "${APPLE_SIGNING_IDENTITY:--}" "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$archive"
unzip -tq "$archive"
test ! -d outputs/Uttervia.zip
if [ -d outputs/Uttervia.app ]; then mv outputs/Uttervia.app "$stage/previous.app"; fi
if ! mv "$app" outputs/Uttervia.app; then
  if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" outputs/Uttervia.app; fi
  exit 1
fi
if ! mv -f "$archive" outputs/Uttervia.zip; then
  mv outputs/Uttervia.app "$app"
  if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" outputs/Uttervia.app; fi
  exit 1
fi
printf '%s/outputs/Uttervia.app\n%s/outputs/Uttervia.zip\n' "$PWD" "$PWD"
