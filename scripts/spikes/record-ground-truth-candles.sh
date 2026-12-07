#!/usr/bin/env bash
# M2-08: records the SOL/USDC reference candles planned by tests/eval/candle-plan.ts (one request per line:
# <timeframe> <beforeUnix> <limit> <events>). Each call is logged at call time by cg-recorder.
#   bash scripts/spikes/record-ground-truth-candles.sh <plan-file>
set -euo pipefail
POOL=58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2
while read -r tf before limit _events; do
  out=$(node --env-file=.env scripts/spikes/record-ground-truth.ts candles "sol-usdc-$before" "$POOL" "$tf" "$before" "$limit")
  echo "$tf $before $out"
done < "$1"
