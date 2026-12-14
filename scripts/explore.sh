#!/usr/bin/env bash
# Extract a Lean project and serve the viewer on it.
#   scripts/explore.sh [PROJECT_DIR ROOT_MODULE]
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if ! command -v lake > /dev/null; then
  exec nix --extra-experimental-features 'nix-command flakes' develop --command "$0" "$@"
fi

[ -d node_modules ] || npm install
scripts/extract.sh "$@"
exec npx vite
