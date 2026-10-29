#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/desktop.sh build --bundles app -- --locked
mkdir -p outputs
ditto "src-tauri/target/release/bundle/macos/Uttervia.app" "outputs/Uttervia.app"
codesign --force --deep --sign - "outputs/Uttervia.app"
codesign --verify --deep --strict "outputs/Uttervia.app"
printf 'Uttervia 0.0.1: %s/outputs/Uttervia.app\n' "$PWD"
