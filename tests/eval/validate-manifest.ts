// Validates the ground-truth set (M2-08): ≥ 200 swaps from ≥ 5 wallets, each with its recorded Helius
// transaction, and lists which swaps have a recorded CoinGecko wallet-trade row. Exits non-zero on any
// problem. No network, no keys.
//   pnpm tsx tests/eval/validate-manifest.ts
import { existsSync, readFileSync } from "node:fs";
import { CG_FIXTURES_ABSENT, GT_CG_FIXTURES_DIR, hasGtCgFixtures } from "../helpers/cg-fixtures";
import { loadManifest, readJson, readPage, type GtManifest, type RawCgTrade } from "./dataset";
import { SWAP_SHAPES } from "./shapes";

export const MIN_SWAPS = 200;
export const MIN_WALLETS = 5;
const KEY_PATTERN = /api-key=(?!<redacted>)[^&\s"']+|x-cg-(pro|demo)-api-key/i;

function problems(m: GtManifest): string[] {
  const out: string[] = [];
  const wallets = new Set(m.wallets.map((w) => w.address));
  if (m.swaps.length < MIN_SWAPS) out.push(`only ${m.swaps.length} swaps (need ≥ ${MIN_SWAPS})`);
  const used = new Set(m.swaps.map((s) => s.wallet));
  if (used.size < MIN_WALLETS) out.push(`swaps from only ${used.size} wallets (need ≥ ${MIN_WALLETS})`);
  const sigs = new Set<string>();
  for (const s of m.swaps) {
    if (sigs.has(s.signature)) out.push(`${s.signature}: listed twice`);
    sigs.add(s.signature);
    if (!wallets.has(s.wallet)) out.push(`${s.signature}: wallet ${s.wallet} is not in wallets[]`);
    if (!s.why.length || s.why.some((w) => !(SWAP_SHAPES as readonly string[]).includes(w))) out.push(`${s.signature}: bad why ${s.why.join(",")}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.recordedAt)) out.push(`${s.signature}: no recorded date`);
    if (!existsSync(s.helius)) out.push(`${s.signature}: Helius fixture ${s.helius} missing`);
    else if (!readPage(s.helius).response.result.data.some((t) => t.transaction.signatures[0] === s.signature)) out.push(`${s.signature}: not in ${s.helius}`);
    if (s.coingecko !== null && hasGtCgFixtures) {
      const rows = existsSync(s.coingecko) ? ((readJson(s.coingecko) as { data?: RawCgTrade[] }).data ?? []) : [];
      if (!rows.some((r) => r.attributes.tx_hash === s.signature)) out.push(`${s.signature}: no row in ${s.coingecko}`);
    }
  }
  const cg = [...m.wallets.flatMap((w) => w.coingecko), ...m.referenceCandles, ...m.tokenPools, ...(m.coinCharts ?? [])];
  const files = [...m.wallets.flatMap((w) => w.helius), ...(hasGtCgFixtures ? cg : [])];
  for (const f of files) {
    if (!existsSync(f)) out.push(`missing fixture ${f}`);
    else if (KEY_PATTERN.test(readFileSync(f, "utf8"))) out.push(`${f}: looks like it carries an API key`);
  }
  return out;
}

const m = loadManifest();
// ADR 0016: the public snapshot has the Helius half only; the CoinGecko half is checked in the private repo.
if (!hasGtCgFixtures) console.log(`CoinGecko checks SKIPPED: ${CG_FIXTURES_ABSENT} (${GT_CG_FIXTURES_DIR})`);
const bad = problems(m);
console.log(`ground truth: ${m.swaps.length} swaps, ${new Set(m.swaps.map((s) => s.wallet)).size} wallets, every swap has a Helius fixture: ${bad.every((p) => !p.includes("Helius") && !p.includes("not in")) ? "yes" : "no"}`);
for (const w of m.wallets) {
  const sw = m.swaps.filter((s) => s.wallet === w.address);
  console.log(`  ${w.label.padEnd(18)} ${String(sw.length).padStart(4)} swaps, ${String(sw.filter((s) => s.coingecko).length).padStart(4)} with a CoinGecko trade fixture`);
}
const without = m.swaps.filter((s) => s.coingecko === null);
console.log(`without a CoinGecko trade fixture (${without.length}, kept for own_fill_candle_ref):`);
for (const s of without) console.log(`  ${s.signature}`);
if (bad.length) {
  for (const p of bad) console.error(`problem: ${p}`);
  process.exitCode = 1;
} else {
  console.log("manifest OK");
}
