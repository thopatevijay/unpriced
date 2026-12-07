// The M2-05 chain evidence (tests/fixtures/coingecko/pricing2) for the 5 M0-03 wallets, shared by the chain test
// (M2-05 AC8) and the export golden files (M3-03): wallet trades per wallet window, canonical SOL/USDC hour candles,
// transfer mints' pools, candles and pool trades, and one batched token price call for every mint.
import { readdirSync } from "node:fs";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { PRE_2022_SLOT } from "@/core/ledger/coverage";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import type { PricingEvidence } from "@/core/pricing/types";
import { recordedTransactions, topPoolLiquidity } from "./pricing-evidence";
import { candles, fixture, poolTrades, tokenPools } from "./pricing2-evidence";

/** The 5 M0-03 wallets (docs/evidence/helius-gtfa.md §7). */
export const WALLETS = {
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

export function walletEvents(owner: string): WalletEvent[] {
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

let EVIDENCE: PricingEvidence | undefined;

/** The ledger marks the pre-Dec-2022 range of a wallet with older activity as a history gap (M1-03 `pre_2022_gap`). */
export function evidenceFor(events: readonly WalletEvent[]): PricingEvidence {
  const gap = events.some((e) => e.slot < PRE_2022_SLOT);
  EVIDENCE ??= evidence();
  return gap ? { ...EVIDENCE, historyGaps: [{ fromSlot: 0, toSlot: PRE_2022_SLOT - 1 }] } : EVIDENCE;
}

