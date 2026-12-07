#!/usr/bin/env bash
# M2-08: records CoinGecko token pools (include_inactive_source) for each mint listed in a file, one per line.
# Each call is logged at call time by cg-recorder.
#   bash scripts/spikes/record-ground-truth-pools.sh <mints-file>
set -euo pipefail
while read -r mint; do
  [ -n "$mint" ] || continue
  echo "$mint $(node --env-file=.env scripts/spikes/record-ground-truth.ts pools "$mint")"
done < "$1"
