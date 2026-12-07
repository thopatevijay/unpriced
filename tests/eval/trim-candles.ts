// Trims the recorded SOL/USDC OHLCV responses (M2-08) to the candles whose bucket holds a recorded event
// time, so the fixtures stay small. Rows are kept byte-for-byte as CoinGecko sent them; recordings.json keeps
// how many rows the response had and the time range it covered, so a missing candle stays a measured fact.
//   pnpm tsx tests/eval/trim-candles.ts
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GT_ROOT, loadManifest, walletTransactions } from "./dataset";

type Ohlcv = { data?: { attributes?: { ohlcv_list?: number[][] } } };
interface Entry { file: string; kind: string; rows: number; rowsKept?: number; range?: { oldest: number; newest: number } | null }

const dir = join(GT_ROOT, "coingecko");
const times = loadManifest().wallets.flatMap((w) => walletTransactions(w).map((t) => t.blockTime ?? 0));
const buckets = { second: new Set(times), minute: new Set(times.map((t) => t - (t % 60))), hour: new Set(times.map((t) => t - (t % 3600))) };
const recPath = join(dir, "recordings.json");
const rec = JSON.parse(readFileSync(recPath, "utf8")) as Entry[];

for (const file of readdirSync(dir).filter((f) => f.startsWith("ohlcv-"))) {
  const entry = rec.find((e) => e.file === file);
  if (!entry || entry.rowsKept !== undefined) continue;
  const body = JSON.parse(readFileSync(join(dir, file), "utf8")) as Ohlcv;
  const list = body.data?.attributes?.ohlcv_list ?? [];
  const keep = file.endsWith("-minute.json") ? buckets.minute : file.endsWith("-hour.json") ? buckets.hour : buckets.second;
  const kept = list.filter((row) => keep.has(Number(row[0])));
  const ts = list.map((r) => Number(r[0]));
  entry.range = ts.length ? { oldest: Math.min(...ts), newest: Math.max(...ts) } : null;
  entry.rowsKept = kept.length;
  if (body.data?.attributes) body.data.attributes.ohlcv_list = kept;
  writeFileSync(join(dir, file), `${JSON.stringify(body)}\n`);
}
writeFileSync(recPath, `${JSON.stringify(rec, null, 2)}\n`);
console.log("trimmed", rec.filter((e) => e.kind === "ohlcv").length, "OHLCV recordings");
