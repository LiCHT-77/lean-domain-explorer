#!/usr/bin/env bash
# Regenerate .generated/graph.json from a Lean project.
#   LDX_PROJECT      the Lake project to extract (default: fixtures)
#   LDX_ROOT_MODULE  its root module (default: Fixture)
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
project="${LDX_PROJECT:-$root/fixtures}"
module="${LDX_ROOT_MODULE:-Fixture}"
output="${LDX_OUTPUT:-$root/.generated/graph.json}"

lake --dir="$root/extractor" build ldx
cd "$project"
lake build "$module"
lake exe ldx --root "$module" --pretty --output "$output" "$@"
