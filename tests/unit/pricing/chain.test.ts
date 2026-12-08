// M2-05 AC8: the full chain (M2-04 + M2-05 tiers) over every leg of the 5 M0-03 wallets, with the CoinGecko
// evidence recorded for them (tests/fixtures/coingecko/pricing2): wallet trades per wallet window, canonical
// SOL/USDC hour candles, transfer mints' pools, candles and pool trades, and one batched token price call for
// every mint. Exactly one assignment per leg; every assignment except needs_review has a receipt.
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assignPrice } from "@/core/pricing/engine";
import { rational, toDecimal } from "@/core/pricing/rational";
import { reasonLabel } from "@/core/pricing/reasons";
import { NEEDS_REVIEW_REASONS, PRICE_TIERS } from "@/core/pricing/types";
import { evidenceFor, WALLETS, walletEvents } from "../../helpers/chain-evidence";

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
    // M4-10: 4pcL2Hj8… and 55Dw3xMa… (pump.fun trader) each gain a transfer_out USDC leg; USDC is priced by
    // stable_reference from a coin chart, which this M2-05 evidence set does not hold, so both are no_market (91 -> 93).
    expect(total).toEqual({
      own_fill: 266, own_fill_candle_ref: 2, implied_fill: 50, same_block: 6, candle: 490,
      "needs_review:no_market": 93, "needs_review:multi_asset": 9, "needs_review:history_gap": 37,
    });
  });
});
