// Builds tests/fixtures/ground-truth/manifest.json from the recordings (M2-08). Run after recording:
//   pnpm tsx tests/eval/build-manifest.ts           writes the manifest
//   pnpm tsx tests/eval/build-manifest.ts windows   prints the ≤ 30-day CoinGecko windows still to record
// Swaps are the events the product's normaliser calls `swap` (that is the population the product prices);
// each is tagged with the shapes it covers from the raw transaction. No network.
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalise } from "@/core/ledger/normalise";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { GT_ROOT, readJson, walletCgRows, walletTransactions, type GtManifest, type GtSwap, type GtWallet, type RawTx } from "./dataset";
import { swapShapes } from "./shapes";

const H = "tests/fixtures/helius";
const G = `${GT_ROOT}/helius`;
const C = `${GT_ROOT}/coingecko`;
const WINDOW_S = 30 * 86_400;
const PAD_S = 120;

const WALLETS: Omit<GtWallet, "coingecko">[] = [
  { label: "pumpfun-trader", address: "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj", why: "M0-03 wallet: pump.fun bonding-curve and PumpSwap fills, relayer-paid Jupiter routes",
    helius: [`${H}/pumpfun-trader/full-p1.json`, `${H}/pumpfun-trader/full-p2.json`, `${G}/pumpfun-trader-cont-p1.json`, `${G}/pumpfun-trader-cont-p2.json`, `${G}/pumpfun-trader-cont-p3.json`] },
  { label: "jupiter-multihop", address: "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk", why: "M0-03 wallet: Jupiter multi-hop routes, transfers, failed transactions",
    helius: [`${H}/jupiter-multihop/full-p1.json`, `${H}/jupiter-multihop/full-p2.json`] },
  { label: "large-wallet", address: "3TamJQZhGHJtiVPoBdSy9wHY7EHm6THJJ4oKAhgYXhUP", why: "M0-03 wallet: high-volume trader, platform-fee legs, Token-2022 transfer fee",
    helius: [`${H}/large-wallet/full-p1.json`, `${G}/large-wallet-cont-p1.json`] },
  { label: "token2022-holder", address: "2GvBC7uptrGdbPbdN2ssN1h8owucHJnGiDQ7LnaCWcXP", why: "M0-03 wallet: token-to-token swaps of Token-2022 mints",
    helius: [`${H}/token2022-holder/full-p1.json`, `${G}/token2022-holder-cont-p1.json`] },
  { label: "pre-dec-2022", address: "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY", why: "M0-03 wallet: 2021 and 2024 history, balances without owner metadata",
    helius: [`${H}/pre-dec-2022/full-p1.json`, `${H}/pre-dec-2022/pre2022-full-p1.json`] },
  { label: "gasless-cosigner", address: "C9yu3fk65vkdnCFajtA2PVcoZFTVq4V6pExzb4zgzWbY", why: "Non-signer fills: a relayer is the fee payer and the wallet only co-signs (M2-04 gasless-fill)",
    helius: [`${G}/gasless-cosigner-p1.json`] },
];

const sigOf = (tx: RawTx): string => tx.transaction.signatures[0] ?? "";

function cgPages(label: string): string[] {
  if (!existsSync(C)) return [];
  return readdirSync(C).filter((f) => f.startsWith(`wallet-trades-${label}-`) && f.endsWith(".json")).sort().map((f) => join(C, f));
}

/** Greedy ≤ 30-day windows over the wallet's event times, padded, oldest first. */
export function windows(times: number[]): { from: number; to: number }[] {
  const sorted = [...times].sort((a, b) => a - b);
  const out: { from: number; to: number }[] = [];
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last && t + PAD_S <= last.from + WINDOW_S) last.to = Math.max(last.to, t + PAD_S);
    else out.push({ from: t - PAD_S, to: t + PAD_S });
  }
  return out;
}

function swapsOf(w: GtWallet, recordedAt: Map<string, string>): GtSwap[] {
  const rows = walletCgRows(w);
  const out: GtSwap[] = [];
  for (const path of w.helius) {
    for (const tx of walletTransactions({ ...w, helius: [path] })) {
      const events = normalise(gtfaFullItemSchema.parse(tx), w.address);
      if (!events.some((e) => e.kind === "swap")) continue;
      if (out.some((s) => s.signature === sigOf(tx))) continue;
      out.push({
        wallet: w.address, signature: sigOf(tx), blockTime: tx.blockTime ?? 0, why: swapShapes(tx, w.address),
        recordedAt: recordedAt.get(path) ?? "", helius: path,
        coingecko: rows.find((r) => r.row.attributes.tx_hash === sigOf(tx))?.path ?? null,
      });
    }
  }
  return out;
}

function recordedAtByPage(): Map<string, string> {
  const out = new Map<string, string>();
  for (const label of ["pumpfun-trader", "jupiter-multihop", "large-wallet", "token2022-holder", "pre-dec-2022"]) {
    const m = readJson(`${H}/${label}/manifest.json`) as { files: { file: string; recordedAt: string }[] };
    for (const f of m.files) out.set(`${H}/${label}/${f.file}`, f.recordedAt.slice(0, 10));
  }
  const gt = readJson(`${G}/recordings.json`) as { file: string; recordedAt: string }[];
  for (const f of gt) out.set(`${G}/${f.file}`, f.recordedAt.slice(0, 10));
  return out;
}

const wallets: GtWallet[] = WALLETS.map((w) => ({ ...w, coingecko: cgPages(w.label) }));

if (process.argv[2] === "windows") {
  for (const w of wallets) {
    const times = walletTransactions(w).map((t) => t.blockTime ?? 0);
    for (const win of windows(times)) console.log(w.label, w.address, win.from, win.to, new Date(win.from * 1000).toISOString());
  }
} else {
  const at = recordedAtByPage();
  const candleFiles = existsSync(C) ? readdirSync(C).filter((f) => f.startsWith("ohlcv-")).sort().map((f) => join(C, f)) : [];
  const manifest: GtManifest = {
    description: "M2-08 ground truth: every swap in the recorded event sets of real public wallets. Helius pages hold the transactions; CoinGecko wallet-trade pages hold the trades scored against. No personal data.",
    referencePool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
    referenceCandles: candleFiles.filter((f) => f.includes("/ohlcv-sol-usdc-")),
    poolCandles: candleFiles.filter((f) => f.includes("/ohlcv-pool-")),
    poolTrades: existsSync(C) ? readdirSync(C).filter((f) => f.startsWith("pool-trades-")).sort().map((f) => join(C, f)) : [],
    tokenPools: existsSync(C) ? readdirSync(C).filter((f) => f.startsWith("token-pools-")).sort().map((f) => join(C, f)) : [],
    wallets,
    swaps: wallets.flatMap((w) => swapsOf(w, at)),
  };
  writeFileSync(join(GT_ROOT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`manifest: ${manifest.swaps.length} swaps, ${wallets.length} wallets, ${manifest.swaps.filter((s) => s.coingecko).length} with a CoinGecko row`);
}
