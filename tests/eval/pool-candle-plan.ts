// Plans the token-pool OHLCV recordings for the ground-truth set (M2-08): for every leg still unpriced, the
// first pools M2-05's pool choice would try (orderPools, base token = the mint) get one request per cluster
// of event times and timeframe. Prints: <pool> <timeframe> <beforeUnix> <limit>. No network.
//   pnpm tsx tests/eval/pool-candle-plan.ts [poolsPerLeg]
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import { assignPrice } from "@/core/pricing/engine";
import { orderPools } from "@/core/pricing/pool-choice";
import { loadManifest, walletTransactions } from "./dataset";
import { evidenceFor, loadEvidence } from "./evidence";

const PER_LEG = Number(process.argv[2] ?? 2);
const SPAN = { second: 600, minute: 600 * 60, hour: 900 * 3600 } as const;
const WIDTH = { second: 1, minute: 60, hour: 3600 } as const;
const SOL = "So11111111111111111111111111111111111111112";

const manifest = loadManifest();
const rec = loadEvidence(manifest);
const times = new Map<string, Set<number>>();
for (const w of manifest.wallets) {
  for (const tx of walletTransactions(w)) {
    const t = tx.blockTime ?? 0;
    for (const e of normalise(gtfaFullItemSchema.parse(tx), w.address)) {
      if (e.kind === "spam") continue;
      for (const p of assignPrice(e, e.legs, evidenceFor(rec, e.signature, t))) {
        const leg = e.legs.find((l) => l.n === p.n);
        if (p.assignment.tier !== "needs_review" || !leg || leg.mint === SOL) continue;
        for (const pool of orderPools(leg.mint, e.blockTime, rec.pools[leg.mint] ?? [], { needBase: true }).ordered.slice(0, PER_LEG)) {
          times.set(pool.address, (times.get(pool.address) ?? new Set()).add(t));
        }
      }
    }
  }
}
let n = 0;
for (const [pool, set] of times) {
  const sorted = [...set].sort((a, b) => a - b);
  for (const tf of ["second", "minute", "hour"] as const) {
    let start: number | null = null;
    let end = 0;
    const flush = () => {
      if (start === null) return;
      console.log(pool, tf, end - (end % WIDTH[tf]) + WIDTH[tf], 1000);
      n += 1;
    };
    for (const t of sorted) {
      if (start !== null && t - start > SPAN[tf]) {
        flush();
        start = null;
      }
      if (start === null) start = t;
      end = t;
    }
    flush();
  }
}
console.error(`${times.size} pools, ${n} requests`);
