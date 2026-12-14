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

# ldx reads .olean files, so it has to be built by the same Lean the project is built with.
toolchain="$(cat "$project/lean-toolchain" 2> /dev/null || true)"
toolchain="${toolchain//\//--}"
toolchain="${toolchain//:/---}"
for home in ${ELAN_HOME:+"$ELAN_HOME"} "$project/.elan" "$project/../.elan" "$HOME/.elan"; do
  if [ -x "$home/toolchains/$toolchain/bin/lake" ]; then
    PATH="$home/toolchains/$toolchain/bin:$PATH"
    echo "building with $toolchain from $home"
    break
  fi
done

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
