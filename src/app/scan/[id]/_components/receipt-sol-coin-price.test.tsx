// M3-10 (ADR 0015) component test: the receipt drawer of a 2021 SOL network fee priced from CoinGecko's hourly SOL
// price. Real data end to end: the pre-Dec-2022 wallet's recorded Helius page, the product's normaliser and pricing
// chain, and the `/coins/solana/market_chart/range` response recorded for the ground truth (no network, no key).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import type { Leg, WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { fromRaw, mul, parseDecimal, toDecimal } from "@/core/pricing/rational";
import { SOL_MINT } from "@/core/pricing/reference-assets";
import type { CoinPricePoint, LegPrice } from "@/core/pricing/types";
import { eventResponseSchema, legReceiptSchema, type EventResponse, type LegReceipt } from "@/core/scans/api-schemas";
import { ReceiptBody } from "./ReceiptBody";

const WALLET = "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY";
const CHART = "tests/fixtures/ground-truth/coingecko/coin-chart-solana-1632952800-1640736000.json";
const RECEIPT_ID = 7;
const body = readFileSync(CHART, "utf8");
const chart = m.toMarketChart(s.marketChartRangeResponse.parse(JSON.parse(body)), "solana", "usd", RECEIPT_ID);
const points: CoinPricePoint[] = chart.prices.map((p) => ({ mint: SOL_MINT, coinId: "solana", ts: p.ts, usd: p.value, receiptId: RECEIPT_ID }));
const page = JSON.parse(readFileSync("tests/fixtures/helius/pre-dec-2022/pre2022-full-p1.json", "utf8")) as { response: { result: { data: unknown[] } } };
const events: WalletEvent[] = page.response.result.data.flatMap((tx) => normalise(gtfaFullItemSchema.parse(tx), WALLET));
const [from, to] = [1632952800_000, 1640736000_000];

/** The first SOL fee leg in the chart's window, priced with only the coin chart as evidence (no canonical candle exists then). */
function firstFee(): { event: WalletEvent; leg: Leg; priced: LegPrice } {
  for (const event of events) {
    const t = event.blockTime.getTime();
    const leg = event.legs.find((l) => l.mint === SOL_MINT && l.role === "fee");
    if (!leg || t < from || t >= to) continue;
    const priced = assignPrice(event, event.legs, { coinPrices: points }).find((p) => p.n === leg.n)!;
    return { event, leg, priced };
  }
  throw new Error("no 2021 SOL fee leg in the recorded page");
}

function views({ event, leg, priced }: ReturnType<typeof firstFee>): { ev: EventResponse; receipt: LegReceipt } {
  const unit = priced.assignment.usdUnitPrice!;
  const usdValue = toDecimal(mul(fromRaw(leg.rawAmount, leg.decimals), parseDecimal(unit)), 30);
  const price = { tier: priced.assignment.tier, usdUnitPrice: unit, fiatUnitPrice: unit, fx: null, rateHour: null, reason: null, receiptId: RECEIPT_ID, source: "coin_price", label: null };
  const legs = event.legs.map((l) => ({
    id: 100 + l.n, n: l.n, mint: l.mint, symbol: l.mint === SOL_MINT ? "SOL" : null, rawAmount: l.rawAmount, decimals: l.decimals, direction: l.direction,
    uiMultiplier: null, role: l.role, price: l.n === leg.n ? price : null, usdValue: l.n === leg.n ? usdValue : null, fiatValue: null,
  }));
  const ev = eventResponseSchema.parse({
    signature: event.signature, ixIndex: event.ixIndex, slot: event.slot, blockTime: event.blockTime.toISOString(), kind: event.kind, notes: event.notes,
    legs, primaryLeg: leg.n, tier: priced.assignment.tier, reason: null, valueUsd: usdValue, valueFiat: null,
  });
  const source = {
    id: RECEIPT_ID, endpoint: "/coins/solana/market_chart/range", params: { vs_currency: "usd", from: "1632952800", to: "1640736000", interval: "hourly" },
    fetchedAt: "2026-12-07T12:38:57.600Z", responseSha256: createHash("sha256").update(body).digest("hex"), pool: null, dex: null, block: null, candleTs: null,
  };
  const receipt = legReceiptSchema.parse({ legId: 100 + leg.n, n: leg.n, detail: priced.receipt, sources: [source], links: [] });
  return { ev, receipt };
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("receipt drawer: SOL priced from CoinGecko's hourly coin price (M3-10, ADR 0015)", () => {
  const fee = firstFee();
  const { ev, receipt } = views(fee);
  const html = renderToStaticMarkup(<ReceiptBody event={ev} receipt={receipt} fiat="usd" />);
  const pointAt = fee.priced.receipt!.coinPrice!.pointAt;

  it("the 2021 fee leg is stable_reference from the solana coin chart, with the last point at or before the block time (≤ 2 h)", () => {
    expect(fee.priced.assignment.tier).toBe("stable_reference");
    expect(fee.priced.receipt).toMatchObject({ source: "coin_price", sourceMint: SOL_MINT, receiptIds: [RECEIPT_ID] });
    expect(fee.priced.receipt!.coinPrice).toMatchObject({ coinId: "solana", vsCurrency: "usd", interval: "hourly" });
    const age = fee.event.blockTime.getTime() - new Date(pointAt).getTime();
    expect(age).toBeGreaterThanOrEqual(0);
    expect(age).toBeLessThanOrEqual(2 * 3_600_000);
  });

  it("shows the source as CoinGecko's hourly price of SOL, the point's time and the coin-chart request", () => {
    const t = text(html);
    expect(t).toContain("CoinGecko hourly price of SOL");
    expect(t).toContain("Price time (hourly)");
    expect(html).toContain(`dateTime="${pointAt}"`);
    expect(t).toContain("CoinGecko coin price");
    expect(t).toContain("network fee: not a trade");
    expect(t).toContain("/coins/solana/market_chart/range");
    expect(html).toContain(receipt.sources[0]!.responseSha256);
  });

  it("never shows a key or the response body", () => {
    expect(html.toLowerCase()).not.toMatch(/api[-_]?key|x-cg-pro|x_cg_pro/);
    expect(html).not.toContain('"prices"');
    expect(JSON.stringify(receipt)).not.toContain('"prices"');
  });
});
