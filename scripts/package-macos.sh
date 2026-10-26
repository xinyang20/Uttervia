#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/desktop.sh build --bundles app -- --locked
mkdir -p outputs
ditto "src-tauri/target/release/bundle/macos/Speakmore.app" "outputs/Speakmore.app"
codesign --force --deep --sign - "outputs/Speakmore.app"
codesign --verify --deep --strict "outputs/Speakmore.app"
printf 'Speakmore 0.0.1: %s/outputs/Speakmore.app\n' "$PWD"
