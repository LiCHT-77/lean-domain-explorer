#!/usr/bin/env bash
# Regenerate .generated/graph.json from a Lean project.
#   scripts/extract.sh [PROJECT_DIR ROOT_MODULE [ldx flag...]]
# With no arguments it re-extracts whatever it was pointed at last.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if ! command -v lake > /dev/null; then
  exec nix --extra-experimental-features 'nix-command flakes' develop --command "$0" "$@"
fi

target="$root/.generated/target"
case "$#" in
  0)
    if [ -f "$target" ]; then
      { read -r project; read -r module; } < "$target"
    else
      project="$root/fixtures"
      module="Fixture"
    fi
    ;;
  1)
    echo "scripts/extract.sh: give the root module too, as in 'scripts/extract.sh $1 Fixture'" >&2
    exit 1
    ;;
  *)
    project="$(cd "$1" && pwd)"
    module="$2"
    shift 2
    ;;
esac

mkdir -p "$root/.generated"
printf '%s\n%s\n' "$project" "$module" > "$target"

lake --dir="$root/extractor" build ldx
cd "$project"
lake build "$module"
# lake env hands ldx the project's own LEAN_PATH, so the project needs no dependency on us.
lake env "$root/extractor/.lake/build/bin/ldx" \
  --root "$module" \
  --source-root "$project" \
  --pretty \
  --output "$root/.generated/graph.json" \
  "$@"
