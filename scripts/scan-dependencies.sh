#!/usr/bin/env bash
set -euo pipefail

# Pass the lock files that git tracks explicitly: the acceptance clone lies under the outer checkout's ignored .devenv,
# and the recursive scan of osv-scanner follows .gitignore and would skip that whole tree.
args=()
while IFS= read -r -d '' lockfile; do
  args+=(--lockfile "$lockfile")
done < <(git ls-files -z -- '*package-lock.json' '*Cargo.lock')
osv-scanner scan source "${args[@]}"
