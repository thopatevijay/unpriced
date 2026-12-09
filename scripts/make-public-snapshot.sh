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

# ADR 0016 (amended 2026-12-09): every tracked path holding a raw CoinGecko response body, plus files kept private.
EXCLUDED=(
  "tests/fixtures/coingecko"              # recorded CoinGecko responses (unit, integration, records, e2e replay)
  "tests/fixtures/ground-truth/coingecko" # recorded CoinGecko responses scored by the accuracy eval (M2-08)
  ".claude/settings.json"                 # local agent settings; holds the owner's absolute home path (BL-01 7543965168)
)
# JSON keys that only appear in CoinGecko response bodies (pools, trades, OHLCV, charts, token prices).
SHAPES='"(ohlcv_list|total_volumes|market_caps|base_token_price_usd|quote_token_price_usd|price_from_in_usd|price_to_in_usd|reserve_in_usd|total_reserve_in_usd|last_trade_timestamp|volume_in_usd|from_token_amount)"[[:space:]]*:'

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
if hits=$(grep -rlIE "$SHAPES" "$target"); then
  echo "make-public-snapshot: FAIL: CoinGecko response shapes in:" >&2; echo "$hits" | sed "s|^$target/|  |" >&2; fail=1
fi
# A local absolute home path (macOS or Linux) would name the machine's user (BL-01 7543965168).
if hits=$(grep -rlIE '(/Users|/home)/[A-Za-z0-9._-]+/' "$target"); then
  echo "make-public-snapshot: FAIL: absolute home paths in:" >&2; echo "$hits" | sed "s|^$target/|  |" >&2; fail=1
fi
if [ "$fail" -ne 0 ]; then exit 1; fi

git -C "$target" init -q -b main
git -C "$target" add -A
echo "make-public-snapshot: $(git -C "$target" ls-files | wc -l | tr -d ' ') files from $(git rev-parse --short "$ref") in $target"
echo "make-public-snapshot: excluded: ${EXCLUDED[*]}"
echo "make-public-snapshot: no CoinGecko response shape found; git initialised, files staged, no commit, no remote"
