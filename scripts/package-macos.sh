#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/desktop.sh build --bundles app -- --locked
mkdir -p outputs
stage="$(mktemp -d "$PWD/outputs/.package.XXXXXXXX")"
# The stage holds the fresh bundle, the check archive and the replaced package; it is always removed,
# together with the now-empty Tauri bundle folder, so only outputs/Uttervia.app remains.
trap 'rm -rf "$stage"; rmdir src-tauri/target/release/bundle/macos 2>/dev/null || true' EXIT
app="$stage/Uttervia.app"
archive="$stage/Uttervia.zip"
mv "src-tauri/target/release/bundle/macos/Uttervia.app" "$app"
bash scripts/bundle-local-runtime.sh "$app"
codesign --force --deep --sign "${APPLE_SIGNING_IDENTITY:--}" "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$archive"
unzip -tq "$archive"
if [ -d outputs/Uttervia.app ]; then mv outputs/Uttervia.app "$stage/previous.app"; fi
if ! mv "$app" outputs/Uttervia.app; then
  if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" outputs/Uttervia.app; fi
  exit 1
fi
# The archive only verifies the bundle; drop the copy an older script version left in outputs.
rm -f outputs/Uttervia.zip
printf '%s/outputs/Uttervia.app\n' "$PWD"
