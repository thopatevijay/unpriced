// BL-01 7461714676 (M2-06): the spam rule's market half, applied at pricing. The recorded spam drop
// (tests/fixtures/helius/cases/spam-transfer.json) normalised with no metadata is `airdrop_like` with
// `notes.unsolicited`; once CoinGecko answers its mints with no pool and no price, pricing calls it spam and
// its legs become needs_review `spam_excluded`.
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import { assignPrice } from "@/core/pricing/engine";
import { evidenceIndex, type MarketResult } from "@/core/pricing/market-results";
import { tokenPoolsKey, tokenPricesKey } from "@/core/pricing/plan-requests";
import { isSpamByMarket } from "@/workflows/price";
import { loadCase } from "../../helpers/ledger-cases";

const c = loadCase("spam-transfer");
const event = normalise(c.tx, c.owner)[0]!;
const mints = [...new Set(event.legs.filter((l) => l.role === "trade").map((l) => l.mint))].sort();

/** CoinGecko's answers about the mints: `pools` per mint ([] = none, null = a 404), and no price. */
function answers(pools: (mint: string) => MarketResult): MarketResult[] {
  return [
    ...mints.map(pools),
    { request: { kind: "token_prices", key: tokenPricesKey(mints), mints }, ok: true, data: { kind: "token_prices", prices: [] } },
  ];
}
const noPools = (mint: string): MarketResult => ({ request: { kind: "token_pools", key: tokenPoolsKey(mint), mint }, ok: true, data: { kind: "token_pools", pools: [] } });
const notFound = (mint: string): MarketResult => ({ request: { kind: "token_pools", key: tokenPoolsKey(mint), mint }, ok: false, error: "http", httpStatus: 404 });

describe("spam by market (BL-01 7461714676)", () => {
  it("the recorded drop is unsolicited without metadata", () => {
    expect(event.kind).toBe("airdrop_like");
    expect(mints.length).toBeGreaterThan(0);
    expect(mints.every((m) => (event.notes?.unsolicited as string[]).includes(m))).toBe(true);
  });

  it("no pool (empty list or 404) and no price: spam, and every leg is needs_review spam_excluded", () => {
    for (const pools of [noPools, notFound]) {
      const index = evidenceIndex(answers(pools));
      expect(isSpamByMarket(event, index)).toBe(true);
      const priced = assignPrice({ ...event, kind: "spam" }, event.legs, index.evidenceFor(event));
      expect(priced.every((p) => p.assignment.tier === "needs_review" && p.assignment.reason === "spam_excluded")).toBe(true);
    }
  });

  it("a market answer of any kind keeps it out of spam", () => {
    const failed = evidenceIndex(answers((mint) => ({ ...notFound(mint), httpStatus: 503 })));
    expect(isSpamByMarket(event, failed)).toBe(false);
    const priced = evidenceIndex([
      ...answers(noPools),
      { request: { kind: "token_prices", key: "px:other", mints: [mints[0]!] }, ok: true, data: { kind: "token_prices", prices: [{ mint: mints[0]!, usd: "0.01", totalReserveUsd: null, lastTradeAt: null, receiptId: 1 }] } },
    ]);
    expect(isSpamByMarket(event, priced)).toBe(false);
    expect(isSpamByMarket({ ...event, notes: null }, evidenceIndex(answers(noPools)))).toBe(false);
  });
});
