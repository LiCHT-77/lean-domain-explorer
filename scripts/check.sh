#!/usr/bin/env bash
# Everything that has to pass: extraction, types, tests, the oracle gap check,
# and the viewer build. Re-runs itself inside the nix dev shell when needed.
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v lake > /dev/null; then
  exec nix --extra-experimental-features 'nix-command flakes' develop --command "$0" "$@"
fi

scripts/extract.sh fixtures Fixture
npm run typecheck
npx vitest run

gaps="$(mktemp)"
npx oracle-gaps --package . --source viewer/src/view.ts | tee "$gaps"
grep -q 'oracle-gaps: done completed, 0 gaps' "$gaps" || {
  echo "the oracle leaves gaps in viewer/src/view.ts" >&2
  exit 1
}

npx vite build
