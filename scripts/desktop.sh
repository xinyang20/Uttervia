#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Reuse the project-local toolchain when it was installed for this checkout.
if [ -x "$PWD/work/toolchain/cargo/bin/cargo" ]; then
  export CARGO_HOME="$PWD/work/toolchain/cargo"
  export RUSTUP_HOME="$PWD/work/toolchain/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
fi
if [ -d "$PWD/work/toolchain/bin" ]; then
  export PATH="$PWD/work/toolchain/bin:$PATH"
fi
exec pnpm exec tauri "$@"
