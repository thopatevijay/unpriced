// M4-10: one recorded transaction that normalises to TWO events with one signature (a swap at ixIndex 0 and a
// transfer_out at ixIndex 4): `4pcL2Hj8…` (tests/fixtures/helius/cases/post-swap-transfer.json). Priced by the
// real engine on CoinGecko's usd-coin hourly chart recorded by the pump.fun trader's price scan
// (tests/fixtures/coingecko/price-scan-3v1tqulu/coin-chart-067.json, `/coins/usd-coin/market_chart/range`).
// Downstream boundary tests (pricing, exports, Koinly matcher, fix list) use it.
import { readFileSync } from "node:fs";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import type { ExportEvent } from "@/core/exports/types";
import { normalise } from "@/core/ledger/normalise";
import { displaySymbol } from "@/core/ledger/symbol";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { USDC_MINT } from "@/core/pricing/reference-assets";
import type { CoinPricePoint, LegPrice } from "@/core/pricing/types";
import { loadCase } from "./ledger-cases";

export const ONWARD_CASE = "post-swap-transfer";
export const USD_COIN_CHART = "tests/fixtures/coingecko/price-scan-3v1tqulu/coin-chart-067.json";
/** The recorded chart's request window (its manifest entry): the 90-day cell the planner asks for. */
export const USD_COIN_CHART_WINDOW = { from: 1796248800, to: 1804032000 };

export function onwardEvents(): WalletEvent[] {
  const c = loadCase(ONWARD_CASE);
  return normalise(c.tx, c.owner, c.ctx);
}

export function usdCoinPoints(receiptId = 67): CoinPricePoint[] {
  const raw: unknown = JSON.parse(readFileSync(USD_COIN_CHART, "utf8"));
  const chart = m.toMarketChart(s.marketChartRangeResponse.parse(raw), "usd-coin", "usd", 7);
  return chart.prices.map((p) => ({ mint: USDC_MINT, coinId: "usd-coin", ts: p.ts, usd: p.value, receiptId }));
}

/** Each event's legs priced by the real chain on the recorded coin chart, in leg order. */
export function onwardPrices(): { event: WalletEvent; prices: LegPrice[] }[] {
  const coinPrices = usdCoinPoints();
  return onwardEvents().map((event) => ({ event, prices: assignPrice(event, event.legs, { coinPrices }) }));
}

/** The two events as the exports read them (USD; leg ids from 1 in event order). */
export function onwardExportEvents(): ExportEvent[] {
  let id = 0;
  return onwardPrices().map(({ event, prices }) => ({
    signature: event.signature,
    ixIndex: event.ixIndex,
    slot: event.slot,
    blockTime: event.blockTime,
    kind: event.kind,
    legs: event.legs.map((l) => {
      const p = prices.find((x) => x.n === l.n)!;
      const usd = p.assignment.usdUnitPrice;
      return {
        id: ++id, n: l.n, mint: l.mint, symbol: displaySymbol(l.mint), rawAmount: l.rawAmount, decimals: l.decimals,
        direction: l.direction, role: l.role, tier: p.assignment.tier, usdUnitPrice: usd, fiatUnitPrice: usd,
        reason: p.assignment.reason, source: p.receipt?.source ?? null,
      };
    }),
  }));
}
