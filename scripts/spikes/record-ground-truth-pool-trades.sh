#!/usr/bin/env bash
# M2-08: records pool trades/range windows planned by tests/eval/pool-trades-plan.ts (one per line:
# <pool> <fromUnix> <toUnix>). Each call is logged at call time by cg-recorder.
#   bash scripts/spikes/record-ground-truth-pool-trades.sh <plan-file>
set -euo pipefail
while read -r pool from to; do
  echo "$pool $from $(node --env-file=.env scripts/spikes/record-ground-truth.ts range "$pool" "$from" "$to" | tr '\n' ' ')"
done < "$1"
