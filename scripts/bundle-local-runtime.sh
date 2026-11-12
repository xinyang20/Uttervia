#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
resources="$1/Contents/Resources"
runtime="$resources/runtime"
engines="$resources/engines"
mkdir -p "$runtime" "$engines/llama" "$engines/audio"
for name in worker.py polish_prompt.txt pyproject.toml uv.lock bootstrap.json; do
  cp "$root/runtime/$name" "$runtime/$name"
done
rsync -a --include='llama-server' --include='*.dylib' --include='*.metal' --include='LICENSE*' --exclude='*' "$root/work/runtime/llama/" "$engines/llama/"
cp "$root/work/runtime/audio/audiocpp_cli" "$root/work/runtime/audio/LICENSE" "$engines/audio/"
test -x "$engines/llama/llama-server"
test -x "$engines/audio/audiocpp_cli"
test ! -e "$runtime/python" && test ! -e "$runtime/bin" && test ! -e "$runtime/.venv"
