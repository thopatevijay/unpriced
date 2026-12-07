// Plans the pool trades/range recordings for M2-05's `same_block` tier (M2-08): for every non-SOL leg still
// unpriced, the first pools pool choice tries (orderPools, any side of the pair) get the ±60 s window around
// the event; overlapping windows of one pool are merged. Events before CoinGecko's trades floor
// (2026-05-01) are skipped, as the tier skips them. Prints: <pool> <fromUnix> <toUnix>. No network.
//   pnpm tsx tests/eval/pool-trades-plan.ts [poolsPerLeg]
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import { assignPrice } from "@/core/pricing/engine";
import { orderPools } from "@/core/pricing/pool-choice";
import { POOL_TRADES_FLOOR_MS, SAME_BLOCK_WINDOW_MS } from "@/core/pricing/same-block";
import { loadManifest, walletTransactions } from "./dataset";
import { evidenceFor, loadEvidence } from "./evidence";

const PER_LEG = Number(process.argv[2] ?? 2);
const SOL = "So11111111111111111111111111111111111111112";
const W = SAME_BLOCK_WINDOW_MS / 1000;

const manifest = loadManifest();
const rec = loadEvidence(manifest);
const windows = new Map<string, number[]>();
for (const w of manifest.wallets) {
  for (const tx of walletTransactions(w)) {
    const t = tx.blockTime ?? 0;
    if (t * 1000 < POOL_TRADES_FLOOR_MS) continue;
    for (const e of normalise(gtfaFullItemSchema.parse(tx), w.address)) {
      if (e.kind === "spam") continue;
      for (const p of assignPrice(e, e.legs, evidenceFor(rec, e.signature, t))) {
        const leg = e.legs.find((l) => l.n === p.n);
        if (p.assignment.tier !== "needs_review" || p.assignment.reason === "multi_asset" || !leg || leg.mint === SOL) continue;
        for (const pool of orderPools(leg.mint, e.blockTime, rec.pools[leg.mint] ?? [], { needBase: false }).ordered.slice(0, PER_LEG)) {
          windows.set(pool.address, [...(windows.get(pool.address) ?? []), t]);
        }
      }
    }
  }
}
let n = 0;
for (const [pool, ts] of windows) {
  const sorted = [...new Set(ts)].sort((a, b) => a - b);
  let from = (sorted[0] ?? 0) - W;
  let to = (sorted[0] ?? 0) + W;
  for (const t of sorted.slice(1)) {
    if (t - W <= to) to = t + W;
    else {
      console.log(pool, from, to);
      n += 1;
      [from, to] = [t - W, t + W];
    }
  }
  console.log(pool, from, to);
  n += 1;
}
console.error(`${windows.size} pools, ${n} windows`);
