#!/usr/bin/env bash
# M2-08: records token-pool OHLCV planned by tests/eval/pool-candle-plan.ts (one request per line:
# <pool> <timeframe> <beforeUnix> <limit>). Each call is logged at call time by cg-recorder.
#   bash scripts/spikes/record-ground-truth-pool-candles.sh <plan-file>
set -euo pipefail
while read -r pool tf before limit; do
  out=$(node --env-file=.env scripts/spikes/record-ground-truth.ts candles "pool-$pool-$before" "$pool" "$tf" "$before" "$limit")
  echo "$pool $tf $before $out"
done < "$1"
