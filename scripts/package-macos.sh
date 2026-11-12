#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/desktop.sh build --bundles app -- --locked
mkdir -p outputs
stage="$(mktemp -d "$PWD/outputs/.package.XXXXXXXX")"
trap 'if [ -d "$stage" ]; then rm -rf "$stage"; fi' EXIT
app="$stage/Uttervia.app"
ditto "src-tauri/target/release/bundle/macos/Uttervia.app" "$app"
bash scripts/bundle-local-runtime.sh "$app"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
if [ -d outputs/Uttervia.app ]; then mv outputs/Uttervia.app "$stage/previous.app"; fi
if ! mv "$app" outputs/Uttervia.app; then
  if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" outputs/Uttervia.app; fi
  exit 1
fi
printf 'Uttervia 0.0.1: %s/outputs/Uttervia.app\n' "$PWD"
