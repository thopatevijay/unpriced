#!/usr/bin/env bash
# Builds the public snapshot of ADR 0016: the files of one commit (default HEAD) minus the excluded paths, with no git
# history, in a new directory. It publishes nothing: no remote, no push, no repo is created on GitHub.
#
# Usage: ./scripts/make-public-snapshot.sh <target-dir> [<ref>]
#   <target-dir>  must not exist yet (or be empty) and must be outside this checkout.
#   <ref>         the commit to snapshot (default HEAD). Uncommitted changes are never included.
#
# The target gets `git init -b main` with every file staged and NO commit, so the landing checks (which call git) run
# there and the owner makes the first public commit under their own name (M5-SUBMIT).
# Fails, leaving the target for inspection, if an excluded path or a CoinGecko response shape is found in it.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

# ADR 0016 (amended 2026-12-09): the excluded paths and the forbidden content, shared with make-public-history.sh.
# shellcheck source=scripts/public-tree-rules.sh
source scripts/public-tree-rules.sh
EXCLUDED=("${PUBLIC_EXCLUDED[@]}")

target="${1:-}"
ref="${2:-HEAD}"
[ -n "$target" ] || { echo "usage: $0 <target-dir> [<ref>]" >&2; exit 2; }
if [ -e "$target" ] && [ -n "$(ls -A "$target")" ]; then echo "make-public-snapshot: $target is not empty" >&2; exit 2; fi
mkdir -p "$target"
target="$(cd "$target" && pwd -P)"
case "$target/" in "$(pwd -P)/"*) echo "make-public-snapshot: $target is inside this checkout" >&2; exit 2 ;; esac
git rev-parse --verify --quiet "$ref^{commit}" >/dev/null || { echo "make-public-snapshot: unknown ref $ref" >&2; exit 2; }
[ -z "$(git status --porcelain)" ] || echo "make-public-snapshot: note: uncommitted changes are not in the snapshot (it is $ref)" >&2

pathspec=(.)
for p in "${EXCLUDED[@]}"; do pathspec+=(":(exclude)$p"); done
git archive --format=tar "$ref" -- "${pathspec[@]}" | tar -x -C "$target"

fail=0
for p in "${EXCLUDED[@]}"; do
  if [ -e "$target/$p" ]; then echo "make-public-snapshot: FAIL: excluded path present: $p" >&2; fail=1; fi
done
if hits=$(grep -rlIE "$PUBLIC_CG_SHAPES" "$target"); then
  echo "make-public-snapshot: FAIL: CoinGecko response shapes in:" >&2; echo "$hits" | sed "s|^$target/|  |" >&2; fail=1
fi
if hits=$(grep -rlIE "$PUBLIC_HOME_PATH" "$target"); then
  echo "make-public-snapshot: FAIL: absolute home paths in:" >&2; echo "$hits" | sed "s|^$target/|  |" >&2; fail=1
fi
if [ "$fail" -ne 0 ]; then exit 1; fi

git -C "$target" init -q -b main
git -C "$target" add -A
echo "make-public-snapshot: $(git -C "$target" ls-files | wc -l | tr -d ' ') files from $(git rev-parse --short "$ref") in $target"
echo "make-public-snapshot: excluded: ${EXCLUDED[*]}"
echo "make-public-snapshot: no CoinGecko response shape found; git initialised, files staged, no commit, no remote"
