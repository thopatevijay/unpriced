// M3-05: the pumpfun-trader golden scan (the wallet M0-06 imported into Koinly) as the Koinly matcher's input: the
// real pricing chain over the recorded M0-03 transactions and M2-05 CoinGecko evidence, every event kept (spam
// flagged). The fixture `tests/fixtures/koinly/missing-rates-sample.csv` is built from these signatures.
import { readFileSync } from "node:fs";
import type { MatchEvent } from "@/core/exports/koinly-missing-rates";
import { isReferenceMint } from "@/core/pricing/reference-assets";
import type { EventResponse } from "@/core/scans/api-schemas";
import { displaySymbol } from "@/core/ledger/symbol";
import { assignPrice } from "@/core/pricing/engine";
import { evidenceFor, WALLETS, walletEvents } from "./chain-evidence";

export const KOINLY_SAMPLE = "tests/fixtures/koinly/missing-rates-sample.csv";

export const koinlySample = (): string => readFileSync(KOINLY_SAMPLE, "utf8");

/** Every event of the golden wallet with the tier and reason the chain assigns each leg. */
export function goldenMatchEvents(): MatchEvent[] {
  const events = walletEvents(WALLETS["pumpfun-trader"]);
  const evidence = evidenceFor(events.filter((e) => e.kind !== "spam"));
  return events.map((e) => {
    const prices = new Map(assignPrice(e, e.legs, evidence).map((p) => [p.n, p.assignment]));
    return {
      signature: e.signature,
      ixIndex: e.ixIndex,
      spam: e.kind === "spam",
      legs: e.legs.map((l) => {
        const a = prices.get(l.n);
        return {
          n: l.n,
          mint: l.mint,
          symbol: displaySymbol(l.mint),
          role: l.role,
          tier: a?.tier ?? null,
          reason: a && a.tier === "needs_review" ? a.reason : null,
        };
      }),
    };
  });
}

/**
 * The same scan in the events API's shape (fix-list rows), for component tests. Leg ids count from 1; values are
 * left null (the tests check which rows show, not their numbers).
 */
export function goldenEventResponses(): EventResponse[] {
  const match = new Map(goldenMatchEvents().map((m) => [`${m.signature}:${m.ixIndex}`, m]));
  let id = 0;
  return walletEvents(WALLETS["pumpfun-trader"]).map((e): EventResponse => {
    const m = match.get(`${e.signature}:${e.ixIndex}`)!;
    const legs = e.legs.map((l, i) => {
      const p = m.legs[i]!;
      const price = p.tier ? { tier: p.tier, usdUnitPrice: null, fiatUnitPrice: null, fx: null, rateHour: null, reason: p.reason, receiptId: null, source: null, label: null } : null;
      return { id: ++id, n: l.n, mint: l.mint, symbol: p.symbol, rawAmount: l.rawAmount, decimals: l.decimals, direction: l.direction, uiMultiplier: l.uiMultiplier, role: l.role, price, usdValue: null, fiatValue: null } as EventResponse["legs"][number];
    });
    const trades = legs.filter((l) => l.role === "trade");
    const primary = trades.find((l) => !isReferenceMint(l.mint)) ?? trades[0] ?? legs[0];
    return {
      signature: e.signature,
      ixIndex: e.ixIndex,
      slot: e.slot,
      blockTime: e.blockTime.toISOString(),
      kind: e.kind,
      notes: e.notes,
      legs,
      primaryLeg: primary?.n ?? null,
      tier: primary?.price?.tier ?? null,
      reason: primary?.price?.reason ?? null,
      valueUsd: null,
      valueFiat: null,
    };
  });
}
