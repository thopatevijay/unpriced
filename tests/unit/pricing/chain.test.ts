// M2-05 AC8: the full chain (M2-04 + M2-05 tiers) over every leg of the 5 M0-03 wallets, with the CoinGecko
// evidence recorded for them (tests/fixtures/coingecko/pricing2): wallet trades per wallet window, canonical
// SOL/USDC hour candles, transfer mints' pools, candles and pool trades, and one batched token price call for
// every mint. Exactly one assignment per leg; every assignment except needs_review has a receipt.
import { readdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { PRE_2022_SLOT } from "@/core/ledger/coverage";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { rational, toDecimal } from "@/core/pricing/rational";
import { reasonLabel } from "@/core/pricing/reasons";
import { NEEDS_REVIEW_REASONS, PRICE_TIERS, type PricingEvidence } from "@/core/pricing/types";
import { recordedTransactions, topPoolLiquidity } from "../../helpers/pricing-evidence";
import { candles, fixture, poolTrades, tokenPools } from "../../helpers/pricing2-evidence";

/** The 5 M0-03 wallets (docs/evidence/helius-gtfa.md §7). */
const WALLETS = {
  "pumpfun-trader": "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj",
  "jupiter-multihop": "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk",
  "pre-dec-2022": "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY",
  "token2022-holder": "2GvBC7uptrGdbPbdN2ssN1h8owucHJnGiDQ7LnaCWcXP",
  "large-wallet": "3TamJQZhGHJtiVPoBdSy9wHY7EHm6THJJ4oKAhgYXhUP",
} as const;

const DIR = "tests/fixtures/coingecko/pricing2";
const files = (re: RegExp): string[] => readdirSync(DIR).filter((f) => re.test(f)).sort().map((f) => `pricing2/${f}`);

const POOLS: Record<string, string> = {
  JAud8jM35Rg8jN6H7FhfbXxWe2jS4eoPoyvQkvQLpump: "jaud8",
  Ak3Z4ikPJizzbpAdCbDCxtY653UBD2yE5qJPqArXpump: "ak3z4",
  HbQTLcZ4iFVBzNfH6tNFk2tVAujwP1UfUZivVfoRpump: "hbqtl",
  Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh: "xsc9qv",
  "7VvaX856htsh17N88tWXmw6KgpyvPYSDcZ57ezffpump": "7vvax",
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: "j1toso",
  jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: "jto",
  SRMuApVNdxXokk5GT7XD5cUUgXMBCoAz2LHeuAoKWRt: "srm",
};

function evidence(): PricingEvidence {
  const allCandles = files(/^ohlcv-.*\.json$/).flatMap(candles);
  const canonical = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
  const walletRows = files(/^wallet-trades-chain-.*\.json$/).flatMap((path) => {
    const f = fixture(path);
    return s.walletTradesResponse.parse(f.body).data.map((row) => m.toWalletTrade(row, f.receiptId));
  });
  const priceFile = fixture("pricing2/token-price-chain-all.json");
  const priceBody = s.simpleTokenPriceResponse.parse(priceFile.body);
  const prices = m.toTokenPrices(priceBody, Object.keys(priceBody.data.attributes.token_prices), priceFile.receiptId);
  return {
    trades: walletRows,
    referenceCandles: allCandles.filter((c) => c.pool === canonical),
    poolCandles: allCandles.filter((c) => c.pool !== canonical),
    poolTrades: files(/^pool-trades-.*\.json$/).flatMap(poolTrades),
    pools: Object.fromEntries(Object.entries(POOLS).map(([mint, label]) => [mint, tokenPools(`pricing2/token-pools-${label}.json`)])),
    tokenPrices: Object.fromEntries(prices.map((p) => [p.mint, p])),
    // implied_fill (M2-04) for the TSLAx/IDLE token-to-token swaps: the recorded top-pool reserves.
    liquidity: { XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB: topPoolLiquidity("tslax"), BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT: topPoolLiquidity("bjcrmw") },
  };
}

function walletEvents(owner: string): WalletEvent[] {
  const out: WalletEvent[] = [];
  for (const r of recordedTransactions().filter((x) => x.owner === owner)) {
    try {
      out.push(...normalise(r.tx, r.owner));
    } catch {
      // A transaction the normaliser refuses (M2-01 NormaliseError) has no legs to price.
    }
  }
  return out;
}

const EVIDENCE = evidence();

/** The ledger marks the pre-Dec-2022 range of a wallet with older activity as a history gap (M1-03 `pre_2022_gap`). */
function evidenceFor(events: readonly WalletEvent[]): PricingEvidence {
  const gap = events.some((e) => e.slot < PRE_2022_SLOT);
  return gap ? { ...EVIDENCE, historyGaps: [{ fromSlot: 0, toSlot: PRE_2022_SLOT - 1 }] } : EVIDENCE;
}

describe("full chain over the 5 M0-03 wallets (AC8)", () => {
  const counts: Record<string, Record<string, number>> = {};
  const total: Record<string, number> = {};

  for (const [label, owner] of Object.entries(WALLETS)) {
    it(`${label}: exactly one assignment per leg; every priced leg has a receipt`, () => {
      const events = walletEvents(owner);
      expect(events.length).toBeGreaterThan(0);
      const ev = evidenceFor(events);
      const c: Record<string, number> = {};
      for (const e of events) {
        const out = assignPrice(e, e.legs, ev);
        expect(out.map((p) => p.n)).toEqual(e.legs.map((l) => l.n));
        for (const p of out) {
          const a = p.assignment;
          const key = a.tier === "needs_review" ? `needs_review:${a.reason}` : a.tier;
          c[key] = (c[key] ?? 0) + 1;
          total[key] = (total[key] ?? 0) + 1;
          if (a.tier === "needs_review") {
            expect(NEEDS_REVIEW_REASONS).toContain(a.reason);
            expect(reasonLabel(a.reason).length).toBeGreaterThan(0);
            expect(p.receipt).toBeNull();
            continue;
          }
          expect(PRICE_TIERS).toContain(a.tier);
          expect(p.receipt).not.toBeNull();
          expect(p.receipt!.tier).toBe(a.tier);
          expect(p.receipt!.receiptIds[0]).toBe(a.receiptId);
          const [n, d] = p.receipt!.unitPriceExact.split("/");
          expect(toDecimal(rational(BigInt(n!), BigInt(d!)), 30)).toBe(a.usdUnitPrice);
        }
      }
      counts[label] = c;
    });
  }

  it("per-tier counts (posted on the issue)", () => {
    const out = process.env.CHAIN_COUNTS_OUT;
    if (out) writeFileSync(out, `${JSON.stringify({ counts, total }, null, 2)}\n`);
    expect(Object.values(total).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    // Each M2-05 tier prices legs of these real wallets with the recorded evidence.
    expect(total.same_block ?? 0).toBeGreaterThan(0);
    expect(total.candle ?? 0).toBeGreaterThan(0);
    // Measured on the recorded evidence (posted on issue #22); a change here is a change in pricing behaviour.
    // M2-07 owner decision 2 (#24): the 50 implied pairs' first legs now carry their own tier (own_fill, 216 -> 266).
    expect(total).toEqual({
      own_fill: 266, own_fill_candle_ref: 2, implied_fill: 50, same_block: 6, candle: 490,
      "needs_review:no_market": 91, "needs_review:multi_asset": 9, "needs_review:history_gap": 37,
    });
  });
});
