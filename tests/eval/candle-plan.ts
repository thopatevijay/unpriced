// Plans the SOL/USDC reference-candle recordings for the ground-truth set (M2-08): one OHLCV request per
// cluster of event times, `before_timestamp` just after the cluster's last event. Prints one line per
// request: <timeframe> <beforeUnix> <limit> <events>. No network.
//   pnpm tsx tests/eval/candle-plan.ts <second|minute> [spanSeconds]
import { loadManifest, walletTransactions } from "./dataset";

const tf = process.argv[2] === "minute" ? "minute" : "second";
const width = tf === "minute" ? 60 : 1;
const span = Number(process.argv[3] ?? (tf === "minute" ? 600 * 60 : 600));
const LIMIT = 1000;

const times = [...new Set(loadManifest().wallets.flatMap((w) => walletTransactions(w).map((t) => t.blockTime ?? 0)))].sort((a, b) => a - b);
const clusters: number[][] = [];
for (const t of times) {
  const last = clusters[clusters.length - 1];
  if (last && t - (last[0] ?? t) <= span) last.push(t);
  else clusters.push([t]);
}
for (const c of clusters) {
  const end = c[c.length - 1] ?? 0;
  // The bucket holding `end` starts at or before `end`; asking for candles before end + width includes it.
  console.log(tf, end - (end % width) + width, LIMIT, c.length);
}
console.error(`${times.length} distinct event times, ${clusters.length} ${tf} requests`);
