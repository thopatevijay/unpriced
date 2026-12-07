// The M3-03 golden scan: the real pricing chain over the recorded M0-03 `pumpfun-trader` transactions (the wallet
// M0-06 imported into Koinly) with the recorded M2-05 CoinGecko evidence, shaped as the Koinly exporter's input.
// Golden files live in tests/fixtures/exports/koinly/; `UPDATE_GOLDEN=1` rewrites them. The I/O sits here because
// src/core tests may not touch the filesystem or the environment (ADR 0001).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { KoinlyLegInput } from "@/core/exports/koinly-custom-prices";
import { displaySymbol } from "@/core/ledger/symbol";
import { assignPrice } from "@/core/pricing/engine";
import { receiptLinks, receiptPools } from "@/core/scans/receipt-links";
import { evidenceFor, WALLETS, walletEvents } from "./chain-evidence";

export const GOLDEN_DIR = "tests/fixtures/exports/koinly";

/** Every leg of the golden wallet with the price the chain assigns it. */
export function goldenLegs(): KoinlyLegInput[] {
  const events = walletEvents(WALLETS["pumpfun-trader"]).filter((e) => e.kind !== "spam");
  const evidence = evidenceFor(events);
  return events.flatMap((e) =>
    assignPrice(e, e.legs, evidence).map((p): KoinlyLegInput => {
      const leg = e.legs.find((l) => l.n === p.n)!;
      const a = p.assignment;
      const link = p.receipt ? receiptLinks({ signature: e.signature, mint: leg.mint, pools: receiptPools(p.receipt), stored: [] })[0] : undefined;
      return {
        mint: leg.mint,
        symbol: displaySymbol(leg.mint),
        signature: e.signature,
        ixIndex: e.ixIndex,
        n: leg.n,
        blockTime: e.blockTime,
        rawAmount: leg.rawAmount,
        decimals: leg.decimals,
        tier: a.tier,
        usdUnitPrice: a.tier === "needs_review" ? null : a.usdUnitPrice,
        receiptLink: link?.url ?? null,
      };
    }),
  );
}

/** The golden file's content, writing `actual` first when UPDATE_GOLDEN=1. */
export function golden(name: string, actual: string): string | null {
  const path = join(GOLDEN_DIR, name);
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, actual);
  }
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** The golden CSV file names on disk. */
export const goldenFiles = (): string[] => (existsSync(GOLDEN_DIR) ? readdirSync(GOLDEN_DIR).filter((f) => f.endsWith(".csv")).sort() : []);
