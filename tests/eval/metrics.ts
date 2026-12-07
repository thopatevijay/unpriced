// The M2-08 metrics: the product's normaliser and pricing chain run over the ground-truth set, each result
// compared with the independent truth (truth.ts). Pure over the recordings; no network, no keys.
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import type { LegPrice } from "@/core/pricing/types";
import { readPage, walletCgRows, walletTransactions, type GtManifest, type GtSwap, type RawCgTrade, type RawTx } from "./dataset";
import { evidenceFor, withoutTrades, type RecordedEvidence } from "./evidence";
import { cgAmounts, cgUsd, fracEq, onChainRatio, onChainSwap, parseFrac, relError, sigFigs, type Frac, type TruthResult } from "./truth";

export interface SwapRun {
  swap: GtSwap;
  event: WalletEvent | null;
  /** The chain with all recorded evidence. */
  actual: LegPrice[];
  /** The chain with the transaction's own trades withheld: what `own_fill_candle_ref` prices on its own. */
  candleOnly: LegPrice[];
  truth: TruthResult;
  rows: RawCgTrade[];
}

const txOf = (swap: GtSwap): RawTx | undefined =>
  readPage(swap.helius).response.result.data.find((t) => t.transaction.signatures[0] === swap.signature);

export function runSwaps(manifest: GtManifest, rec: RecordedEvidence): SwapRun[] {
  const rowsByWallet = new Map(manifest.wallets.map((w) => [w.address, walletCgRows(w).map((r) => r.row)]));
  return manifest.swaps.map((swap) => {
    const tx = txOf(swap);
    if (!tx) throw new Error(`manifest swap ${swap.signature} is not in ${swap.helius}`);
    const event = normalise(gtfaFullItemSchema.parse(tx), swap.wallet).find((e) => e.kind === "swap") ?? null;
    const ev = evidenceFor(rec, swap.signature, swap.blockTime);
    return {
      swap,
      event,
      actual: event ? assignPrice(event, event.legs, ev) : [],
      candleOnly: event ? assignPrice(event, event.legs, withoutTrades(ev)) : [],
      truth: onChainSwap(tx, swap.wallet),
      rows: rowsByWallet.get(swap.wallet) ?? [],
    };
  });
}

const legOf = (event: WalletEvent | null, n: number): Leg | undefined => event?.legs.find((l) => l.n === n);
const OWN_TIERS = new Set(["own_fill", "own_fill_candle_ref"]);
const SOL = "So11111111111111111111111111111111111111112";

// ---- ratio exactness

export interface RatioCase {
  signature: string;
  tier: string;
  run: "actual" | "candle-only";
  ok: boolean;
  detail: string;
}

export function ratioCases(runs: readonly SwapRun[]): RatioCase[] {
  const out: RatioCase[] = [];
  for (const r of runs) {
    const seen = new Set<string>();
    for (const [run, prices] of [["actual", r.actual], ["candle-only", r.candleOnly]] as const) {
      for (const p of prices) {
        if (!p.receipt || !OWN_TIERS.has(p.receipt.tier) || p.receipt.ratio === null) continue;
        const key = `${p.receipt.tier}:${p.n}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(ratioCase(r, run, p));
      }
    }
  }
  return out;
}

function ratioCase(r: SwapRun, run: RatioCase["run"], p: LegPrice): RatioCase {
  const base = { signature: r.swap.signature, tier: p.receipt?.tier ?? "", run };
  const leg = legOf(r.event, p.n);
  if (!r.truth.ok) return { ...base, ok: false, detail: `truth: ${r.truth.reason}` };
  if (!leg || !p.receipt?.ratio) return { ...base, ok: false, detail: "no leg" };
  const expected = onChainRatio(r.truth.swap, p.receipt.sourceMint, leg.mint);
  if (!expected) return { ...base, ok: false, detail: "truth trades other mints" };
  const got = parseFrac(p.receipt.ratio);
  const ok = fracEq(got, expected);
  return { ...base, ok, detail: ok ? "exact" : `product ${p.receipt.ratio} vs on-chain ${expected.n}/${expected.d} (${pct(relError(got, expected))})` };
}

export const pct = (x: number): string => `${(x * 100).toFixed(4)}%`;

// ---- own_fill USD agreement

export interface UsdCase {
  signature: string;
  agree: boolean;
  referenceExact: boolean;
  product: string;
  coingecko: string | null;
  explanation: string | null;
}

export function usdCases(runs: readonly SwapRun[]): UsdCase[] {
  const out: UsdCase[] = [];
  for (const r of runs) {
    const token = r.actual.find((p) => p.receipt?.tier === "own_fill" && p.receipt.role === "token");
    const leg = token ? legOf(r.event, token.n) : undefined;
    if (!token?.receipt || !leg) continue;
    const product = parseFrac(token.receipt.unitPriceExact);
    const ref = cgUsd(r.rows, r.swap.signature, token.receipt.sourceMint);
    const cg = cgUsd(r.rows, r.swap.signature, leg.mint);
    const agree = cg !== null && sigFigs(product, 6) === sigFigs(cg.usd, 6);
    out.push({
      signature: r.swap.signature,
      agree,
      referenceExact: ref !== null && ref.usdText === token.receipt.sourceUsd,
      product: sigFigs(product, 6),
      coingecko: cg ? sigFigs(cg.usd, 6) : null,
      explanation: agree ? null : explainMiss(r, leg.mint, token.receipt.sourceMint, product, cg),
    });
  }
  return out;
}

/** Why the product's own fill differs from CoinGecko's price for the token; null when it cannot be explained. */
function explainMiss(r: SwapRun, mint: string, refMint: string, product: Frac, cg: ReturnType<typeof cgUsd>): string | null {
  if (!cg) return "CoinGecko lists no USD price for the token in this transaction";
  const a = cg.row.attributes;
  const counter = a.from_token_address === mint ? a.to_token_address : a.from_token_address;
  const diff = pct(relError(product, cg.usd));
  if (counter !== refMint) return `multi-hop: CoinGecko prices the token on its own hop against ${counter.slice(0, 6)}… (${diff})`;
  const amounts = cgAmounts(cg.row);
  const cgRatio = a.from_token_address === mint ? frac2(amounts.to, amounts.from) : frac2(amounts.from, amounts.to);
  const onChain = r.truth.ok ? onChainRatio(r.truth.swap, refMint, mint) : null;
  const productRatio = r.actual.find((p) => p.receipt?.tier === "own_fill" && p.receipt.role === "token")?.receipt?.ratio;
  if (onChain && productRatio && !fracEq(parseFrac(productRatio), onChain)) {
    return `product ratio differs from the on-chain fill (a ratio failure, listed above) (${diff})`;
  }
  if (onChain && !fracEq(onChain, cgRatio)) {
    return `amount basis: CoinGecko's row amounts give a ratio ${pct(relError(onChain, cgRatio))} away from the on-chain fill (fees inside the swap stay in the wallet's amounts) (${diff})`;
  }
  const ref = cgUsd(r.rows, r.swap.signature, refMint);
  if (onChain && ref && sigFigs(mulF(cgRatio, ref.usd), 6) !== sigFigs(cg.usd, 6) && sigFigs(product, 6) === sigFigs(mulF(onChain, ref.usd), 6)) {
    return `CoinGecko price basis: its amounts equal the on-chain fill, but its token USD is not its own ratio × its reference USD (${pct(relError(mulF(cgRatio, ref.usd), cg.usd))} apart), so it is not this fill's execution price (${diff})`;
  }
  return null;
}

const mulF = (a: Frac, b: Frac): Frac => parseFrac(`${a.n * b.n}/${a.d * b.d}`);

const frac2 = (x: Frac, y: Frac): Frac => parseFrac(`${x.n * y.d}/${x.d * y.n}`);

// ---- own_fill_candle_ref error distribution

export interface CandleRefCase {
  signature: string;
  error: number;
  timeframe: string;
}

/** Relative error of the candle-only price against the own_fill price of the same leg (same ratio). */
export function candleRefCases(runs: readonly SwapRun[]): CandleRefCase[] {
  const out: CandleRefCase[] = [];
  for (const r of runs) {
    const own = r.actual.find((p) => p.receipt?.tier === "own_fill" && p.receipt.role === "token");
    const ref = r.candleOnly.find((p) => p.n === own?.n && p.receipt?.tier === "own_fill_candle_ref");
    if (!own?.receipt || !ref?.receipt) continue;
    out.push({
      signature: r.swap.signature,
      error: relError(parseFrac(ref.receipt.unitPriceExact), parseFrac(own.receipt.unitPriceExact)),
      timeframe: ref.receipt.candle?.timeframe ?? "",
    });
  }
  return out;
}

// ---- coverage

export interface Coverage {
  legs: number;
  priced: number;
  spamLegs: number;
  events: number;
  unreadable: string[];
  tiers: Map<string, number>;
  reasons: Map<string, number>;
  /** needs_review legs by `kind/role/asset class`, and how many SOL ones have a recorded reference candle. */
  unpriced: Map<string, number>;
  unpricedSolWithCandle: number;
  /** SOL legs priced from CoinGecko's hourly SOL price (`stable_reference`, ADR 0015), and SOL legs left needs_review. */
  solCoinPriced: number;
  solUnpriced: number;
}

export function coverage(manifest: GtManifest, rec: RecordedEvidence): Coverage {
  const c: Coverage = { legs: 0, priced: 0, spamLegs: 0, events: 0, unreadable: [], tiers: new Map(), reasons: new Map(), unpriced: new Map(), unpricedSolWithCandle: 0, solCoinPriced: 0, solUnpriced: 0 };
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const w of manifest.wallets) {
    for (const tx of walletTransactions(w)) {
      let events: WalletEvent[];
      try {
        events = normalise(gtfaFullItemSchema.parse(tx), w.address);
      } catch {
        c.unreadable.push(tx.transaction.signatures[0] ?? "");
        continue;
      }
      for (const e of events) {
        c.events += 1;
        if (e.kind === "spam") {
          c.spamLegs += e.legs.length;
          continue;
        }
        const ev = evidenceFor(rec, e.signature, tx.blockTime ?? 0);
        for (const p of assignPrice(e, e.legs, ev)) {
          c.legs += 1;
          bump(c.tiers, p.assignment.tier);
          const leg = legOf(e, p.n);
          const sol = leg?.mint === SOL;
          if (p.assignment.tier !== "needs_review") {
            c.priced += 1;
            if (sol && p.assignment.tier === "stable_reference") c.solCoinPriced += 1;
            continue;
          }
          bump(c.reasons, p.assignment.reason);
          if (sol) c.solUnpriced += 1;
          bump(c.unpriced, `${e.kind} / ${leg?.role ?? "?"} / ${sol ? "SOL" : "token"}`);
          if (sol && (ev.referenceCandles?.length ?? 0) > 0) c.unpricedSolWithCandle += 1;
        }
      }
    }
  }
  return c;
}

// ---- small statistics

/** Nearest-rank percentile of a non-empty list. */
export function percentile(xs: readonly number[], p: number): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? Number.NaN;
}

/** Rounds a positive number up to `sig` significant figures, as a plain decimal string. */
export function ceilSig(x: number, sig: number): string {
  if (!(x > 0)) return "0";
  const e = Math.floor(Math.log10(x)) - (sig - 1);
  const unit = 10 ** e;
  const up = Math.ceil(Number((x / unit).toPrecision(12))) * unit;
  return up.toFixed(Math.max(0, -e));
}
