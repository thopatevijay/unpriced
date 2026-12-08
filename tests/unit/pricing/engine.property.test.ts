// M2-04 AC5 + AC6 + AC7, over every recorded swap: the 16 M2-01 cases plus every transaction in the
// Helius recordings (tests/fixtures/helius/*/full-*.json), priced with no evidence and with all the
// recorded CoinGecko evidence at once.
//   AC5: every non-needs_review assignment has a receipt; every needs_review has a reason.
//   AC6: the same inputs give byte-identical outputs over 100 runs.
//   AC7: no float conversion or float math in src/core/pricing (source scan; ESLint enforces it too).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { assignPrice } from "@/core/pricing/engine";
import { rational, toDecimal } from "@/core/pricing/rational";
import { CANONICAL_SOL_USDC_POOL } from "@/core/pricing/reference-assets";
import { NEEDS_REVIEW_REASONS, type PricingEvidence } from "@/core/pricing/types";
import { caseNames, loadCase } from "../../helpers/ledger-cases";
import { candles, pricingFixtureFiles, recordedTransactions, topPoolLiquidity, walletTrades } from "../../helpers/pricing-evidence";

const TSLAX = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const IDLE = "BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT";

function allEvents(): WalletEvent[] {
  const events: WalletEvent[] = [];
  for (const name of caseNames()) {
    const c = loadCase(name);
    events.push(...normalise(c.tx, c.owner, c.ctx));
  }
  for (const { owner, tx } of recordedTransactions()) {
    try {
      events.push(...normalise(tx, owner));
    } catch {
      // A transaction the normaliser refuses (M2-01 NormaliseError) has no legs to price.
    }
  }
  return events;
}

function allEvidence(): PricingEvidence {
  const files = pricingFixtureFiles();
  const named = (prefix: string, suffix: string): string[] =>
    files.filter((f) => f.startsWith(prefix) && f.endsWith(suffix)).map((f) => f.slice(prefix.length, -suffix.length));
  const all = (tf: "second" | "minute") => named("ohlcv-", `-${tf}.json`).flatMap((n) => candles(n, tf));
  const candleSet = [...all("second"), ...all("minute")];
  return {
    trades: named("wallet-trades-", ".json").flatMap(walletTrades),
    referenceCandles: candleSet.filter((c) => c.pool === CANONICAL_SOL_USDC_POOL),
    tokenCandles: { [TSLAX]: candleSet.filter((c) => c.pool !== CANONICAL_SOL_USDC_POOL) },
    liquidity: { [TSLAX]: topPoolLiquidity("tslax"), [IDLE]: topPoolLiquidity("bjcrmw") },
  };
}

const events = allEvents();
const evidence = allEvidence();
const swaps = events.filter((e) => e.kind === "swap");

describe("receipts and reasons (AC5)", () => {
  it("covers every recorded swap", () => {
    expect(swaps.length).toBeGreaterThanOrEqual(150);
  });

  for (const [label, ev] of [["no evidence", {}], ["all recorded evidence", evidence]] as const) {
    it(`${label}: every priced leg has a receipt and every needs_review a reason`, () => {
      let priced = 0;
      for (const e of events) {
        const out = assignPrice(e, e.legs, ev);
        expect(out.map((p) => p.n)).toEqual(e.legs.map((l) => l.n));
        for (const p of out) {
          if (p.assignment.tier === "needs_review") {
            expect(NEEDS_REVIEW_REASONS).toContain(p.assignment.reason);
            expect(p.receipt).toBeNull();
            continue;
          }
          priced += 1;
          const r = p.receipt!;
          expect(r).not.toBeNull();
          expect(Number.isInteger(p.assignment.receiptId)).toBe(true);
          expect(r.receiptIds[0]).toBe(p.assignment.receiptId);
          expect(r.tier).toBe(p.assignment.tier);
          const [n, d] = r.unitPriceExact.split("/");
          expect(toDecimal(rational(BigInt(n!), BigInt(d!)), 30)).toBe(p.assignment.usdUnitPrice);
          expect(p.assignment.usdUnitPrice).toMatch(/^\d+(\.\d+)?$/);
        }
      }
      if (label === "no evidence") expect(priced).toBe(0);
      else expect(priced).toBeGreaterThanOrEqual(20);
    });
  }
});

describe("determinism (AC6)", () => {
  it("the same inputs give byte-identical outputs over 100 runs", () => {
    const run = (): string => JSON.stringify(swaps.map((e) => assignPrice(e, e.legs, evidence)));
    const first = run();
    for (let i = 0; i < 99; i += 1) expect(run()).toBe(first);
    // 100 full engine runs: well under 5 s alone, but over it on a loaded machine (BL-01 7512796493).
  }, 30_000);
});

describe("no float arithmetic in src/core/pricing (AC7)", () => {
  const DIR = join(process.cwd(), "src/core/pricing");
  const SOURCES = readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const FORBIDDEN = /parseFloat\(|Number\(|\bMath\.|\.toFixed\(|\bnew Number\b|Date\.now|new Date\(\)/;
  it("scans every pricing source file", () => {
    expect(SOURCES).toEqual(expect.arrayContaining(["engine.ts", "own-fill.ts", "implied-fill.ts", "reference-assets.ts", "rational.ts", "bounds.ts", "tiers.ts"]));
  });
  for (const file of SOURCES) {
    it(`${file} has no float conversion, float math, clock or randomness`, () => {
      const offending = readFileSync(join(DIR, file), "utf8")
        .split("\n")
        .map((line, i) => ({ line: line.trim(), n: i + 1 }))
        .filter(({ line }) => !line.startsWith("//") && !line.startsWith("*") && FORBIDDEN.test(line));
      expect(offending).toEqual([]);
    });
  }
});
