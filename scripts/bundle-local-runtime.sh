#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
resources="$1/Contents/Resources"
runtime="$resources/runtime"
engines="$resources/engines"
mkdir -p "$runtime/bin" "$runtime/python" "$engines/llama" "$engines/audio"
for name in worker.py polish_prompt.txt pyproject.toml uv.lock import_data.py; do
  cp "$root/runtime/$name" "$runtime/$name"
done
cp -R "$root/runtime/schema" "$runtime/"
uv_bin="$(command -v uv)"
cp -L "$uv_bin" "$runtime/bin/uv"
runtime_paths="$(uv run --project "$root/runtime" --locked --offline python -c 'import os,sys,sysconfig; print(os.path.realpath(sys.base_prefix)); print(sysconfig.get_path("purelib")); print(f"python{sys.version_info.major}.{sys.version_info.minor}")')"
base="$(sed -n '1p' <<< "$runtime_paths")"
packages="$(sed -n '2p' <<< "$runtime_paths")"
py_version="$(sed -n '3p' <<< "$runtime_paths")"
test -x "$base/bin/$py_version"
# Copy the managed distribution and locked packages. The installed app needs no developer tools.
rsync -a --exclude='__pycache__' --exclude='*.pyc' --exclude='.DS_Store' --exclude='site-packages' "$base/" "$runtime/python/"
mkdir -p "$runtime/python/lib/$py_version/site-packages"
rsync -a --exclude='__pycache__' --exclude='*.pyc' "$packages/" "$runtime/python/lib/$py_version/site-packages/"
uv_prefix="$(dirname "$(dirname "$(realpath "$uv_bin")")")"
for license in LICENSE-MIT LICENSE-APACHE; do
  test -f "$uv_prefix/$license"
  cp "$uv_prefix/$license" "$runtime/bin/$license"
done
rsync -a --include='llama-server' --include='*.dylib' --include='*.metal' --include='LICENSE*' --exclude='*' "$root/work/runtime/llama/" "$engines/llama/"
cp "$root/work/runtime/audio/audiocpp_cli" "$root/work/runtime/audio/LICENSE" "$engines/audio/"
test -x "$engines/llama/llama-server"
