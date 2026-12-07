// M3-05 AC2: the fixture (tests/fixtures/koinly/missing-rates-sample.csv) against the pumpfun-trader golden scan, the
// wallet M0-06 imported into Koinly. The fixture is a bulk-edit file in the documented 21-column header, built from
// that public wallet's real signatures, block times and amounts (no personal data; wallet IDs and descriptions are
// `*-TEST-*` markers). Its currency cells use the forms Koinly may show: the mint, the lower-cased mint (Koinly's
// picker lower-cases it, M0-06 §3), "SYMBOL;internal ID", and "USDC;7" for the USDC side of a token → USDC swap
// Koinly split into transfers (M0-06 §6). Rows: 12 priced, 3 needs review, 2 USDC, 2 from another public wallet,
// 2 with a currency the transaction never moved, 1 with a formula in TxHash, 1 deleted.
import { describe, expect, it } from "vitest";
import { goldenMatchEvents, koinlySample } from "../../../tests/helpers/koinly-missing";
import { matchKoinlyRows, parseKoinlyMissingRates } from "./koinly-missing-rates";

describe("Koinly Missing prices fixture → pumpfun-trader golden scan", () => {
  const parsed = parseKoinlyMissingRates(koinlySample());
  if (!parsed.ok) throw new Error(`fixture did not parse: ${parsed.error}`);
  const result = matchKoinlyRows(parsed.rows, goldenMatchEvents());

  it("reads 23 rows and skips the formula and the deleted one", () => {
    expect(parsed.read).toBe(23);
    expect(parsed.rows).toHaveLength(21);
    expect(parsed.skipped).toEqual({ formula: 1, deleted: 1 });
  });

  it("gives the expected matched / already-priced / needs-review / unmatched counts, each with a reason", () => {
    expect(result.counts).toEqual({ matched: 12, already_priced: 2, needs_review: 3, unmatched: 4 });
    expect(result.reasons).toEqual({
      matched: { priced: 12 },
      already_priced: { reference_asset: 2 },
      needs_review: { no_market: 3 },
      unmatched: { tx_not_in_scan: 2, currency_not_in_tx: 2 },
    });
  });

  it("matched rows name 10 tokens (10 Custom Prices files), 3 of them by the transaction's only token", () => {
    expect(Object.keys(result.byMint)).toHaveLength(10);
    expect(Object.values(result.byMint).reduce((a, b) => a + b, 0)).toBe(12);
    expect(result.rows.filter((r) => r.event?.via === "only_token")).toHaveLength(3);
  });

  it("highlights 16 events: every row but the unmatched; a needs-review row and a USDC row share one transaction", () => {
    expect(result.eventKeys).toHaveLength(12 + 2 + 3 - 1);
  });
});
