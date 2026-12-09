// M4-04: hostile token metadata reaches the UI and the exports only through the one sanitiser
// (src/core/ledger/symbol.ts `sanitizeTokenText`). The fix list renders the sanitised symbol even when handed the raw
// one, and the CSV exports carry the sanitised symbol with the formula guard on top (src/core/exports/csv.ts).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FixRows } from "@/app/scan/[id]/_components/FixRows";
import { checklistCsv } from "@/core/exports/cointracker-checklist";
import { genericCsv } from "@/core/exports/generic";
import { koinlyFileName } from "@/core/exports/koinly-custom-prices";
import type { ExportScan } from "@/core/exports/types";
import { displaySymbol, sanitiseSymbol, shortenMiddle } from "@/core/ledger/symbol";
import { isReferenceMint } from "@/core/pricing/reference-assets";
import type { EventResponse } from "@/core/scans/api-schemas";
import { CG_FIXTURES_ABSENT, hasCgFixtures } from "../helpers/cg-fixtures";
import { exportFixtureScan } from "../helpers/export-scan";

const MINT = "5EAsWQaw1NeWxYVoxb4fVf8hGB1Z5qXGbnn3Lpump";
const HOSTILE = {
  rtl: "PEPE‮tfiG",
  formula: "=cmd|' /C calc'!A0",
  long: "W".repeat(2048),
  phishing: "CLAIM https://solana-claim.example/drop",
} as const;
/** A run of the 2 KB symbol longer than any cap: finding it means the raw text got through. */
const SYMBOL_PROBE = 40;

function event(symbol: string): EventResponse {
  return {
    signature: "5SUodwkp5SGofwVYqEkjy1ST55VJcWKCNibZc8JrDUmpReZv78TRDN574AyEcJRJ73c3zqtXwyZgRpQTdxFSW2Z7",
    ixIndex: 0,
    slot: 1,
    blockTime: "2026-12-04T10:00:00.000Z",
    kind: "swap",
    notes: null,
    legs: [
      { id: 1, n: 0, mint: MINT, symbol, rawAmount: "1000000", decimals: 6, direction: "in", uiMultiplier: null, role: "trade", price: null, usdValue: null, fiatValue: null },
    ],
    primaryLeg: 0,
    tier: null,
    reason: null,
    valueUsd: null,
    valueFiat: null,
  };
}

/** The fixture scan with every non-reference leg carrying `raw` as its metadata symbol, as the export adapter maps it. */
function scanWithSymbol(raw: string): ExportScan {
  const scan = exportFixtureScan();
  for (const e of scan.events) for (const l of e.legs) if (!isReferenceMint(l.mint)) l.symbol = displaySymbol(l.mint, raw);
  return scan;
}

describe("hostile metadata in the UI (fix list)", () => {
  it.each(Object.entries(HOSTILE))("%s: the row shows the sanitised symbol, never the raw text", (_name, raw) => {
    const html = renderToStaticMarkup(<FixRows events={[event(raw)]} fiat="usd" focusIndex={null} onOpen={() => {}} />);
    const clean = sanitiseSymbol(raw)!;
    expect(html).toContain(clean.replace(/&/g, "&amp;"));
    expect(html).not.toContain("‮");
    expect(html).not.toContain("https://");
    expect(html).not.toContain("W".repeat(SYMBOL_PROBE));
    expect(html).not.toMatch(/>=cmd/);
  });

  it("a symbol that sanitises to nothing falls back to the shortened token address", () => {
    const html = renderToStaticMarkup(<FixRows events={[event("‮​ https://x.example")]} fiat="usd" focusIndex={null} onOpen={() => {}} />);
    expect(html).toContain(shortenMiddle(MINT));
  });
});

describe("hostile metadata in the exports", () => {
  it.for(Object.entries(HOSTILE))("%s: the generic CSV and the CoinTracker checklist carry only the sanitised, guarded symbol", ([, raw], { skip }) => {
    skip(!hasCgFixtures, CG_FIXTURES_ABSENT);
    const clean = sanitiseSymbol(raw)!;
    for (const file of [genericCsv(scanWithSymbol(raw)), checklistCsv(scanWithSymbol(raw))]) {
      const text = file.body;
      expect(text).toContain(clean);
      expect(text).not.toContain("‮");
      expect(text).not.toContain("solana-claim.example");
      expect(text).not.toContain("W".repeat(SYMBOL_PROBE));
      // No cell starts a formula: the sanitiser drops leading triggers and csv.ts would guard any left.
      for (const cell of text.split(/\r\n/).flatMap((line) => line.split(","))) expect(cell).not.toMatch(/^"?[=+@]/);
    }
  });

  it("the Koinly file name keeps only [A-Za-z0-9] of the sanitised symbol", () => {
    expect(koinlyFileName(MINT, displaySymbol(MINT, HOSTILE.formula))).toMatch(/^unpriced-[A-Za-z0-9]+-[A-Za-z0-9]{8}\.csv$/);
    expect(koinlyFileName(MINT, displaySymbol(MINT, HOSTILE.rtl))).not.toContain("‮");
  });
});
