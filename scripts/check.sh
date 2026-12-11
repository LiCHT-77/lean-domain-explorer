#!/usr/bin/env bash
# Everything that has to pass: the CLI bundle, extraction, types, tests, the
# oracle gap check, the committed domain report and its rules, and the viewer
# build. Re-runs itself inside the nix dev shell when needed.
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v lake > /dev/null; then
  exec nix --extra-experimental-features 'nix-command flakes' develop --command "$0" "$@"
fi

node scripts/build-cli.mjs
node bin/ldx.mjs extract
npm run typecheck
# Before the tests: they drive the dev server, which serves the built viewer.
npx vite build
npx vitest run

gaps="$(mktemp)"
npx oracle-gaps --package . --source core/view.ts | tee "$gaps"
grep -q 'oracle-gaps: done completed, 0 gaps' "$gaps" || {
  echo "the oracle leaves gaps in core/view.ts" >&2
  exit 1
}

node bin/ldx.mjs check
