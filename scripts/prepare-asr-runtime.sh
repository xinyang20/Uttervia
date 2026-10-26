#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Only engine binaries are downloaded. Model weights stay at their user-selected paths.
LLAMA_RELEASE=b11887
AUDIO_RELEASE=v0.9.2-drama3-base-small
ENGINE="${1:-llama}"

if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo "This runtime installer currently supports Apple Silicon macOS only." >&2
  exit 1
fi

prepare_llama() {
  local runtime="$PWD/work/runtime/llama"
  local archive="llama-${LLAMA_RELEASE}-bin-macos-arm64.tar.gz"
  mkdir -p "$runtime"
  if [ ! -f "$runtime/$archive" ]; then
    gh release download "$LLAMA_RELEASE" --repo ggml-org/llama.cpp \
      --pattern "$archive" --dir "$runtime"
  fi
  tar -xzf "$runtime/$archive" --strip-components=1 -C "$runtime"
  "$runtime/llama-server" --version
  echo "llama-server: $runtime/llama-server"
}

prepare_audio() {
  local runtime="$PWD/work/runtime/audio"
  local archive="audio-${AUDIO_RELEASE}-bin-macos-arm64-metal.tar.gz"
  mkdir -p "$runtime"
  if [ ! -f "$runtime/$archive" ]; then
    gh release download "$AUDIO_RELEASE" --repo 0xShug0/audio.cpp \
      --pattern "$archive" --dir "$runtime"
  fi
  tar -xzf "$runtime/$archive" -C "$runtime"
  "$runtime/audiocpp_cli" --version
  echo "audiocpp_cli: $runtime/audiocpp_cli"
}

case "$ENGINE" in
  llama) prepare_llama ;;
  audio) prepare_audio ;;
  all) prepare_llama; prepare_audio ;;
  *) echo "Usage: $0 [llama|audio|all]" >&2; exit 2 ;;
esac
