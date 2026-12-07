// M3-05 AC1: the bulk-edit parser. Strict header, size and row caps, formula-like cells, and only three fields kept.
import { describe, expect, it } from "vitest";
import {
  classifyRow,
  KOINLY_BULK_EDIT_HEADER,
  KOINLY_MAX_BYTES,
  KOINLY_MAX_ROWS,
  koinlySymbol,
  matchKoinlyRows,
  parseKoinlyMissingRates,
  readCsv,
  type MatchEvent,
} from "./koinly-missing-rates";

const SIG = "5".repeat(88);
const SIG2 = "4".repeat(87);
const HEADER = KOINLY_BULK_EDIT_HEADER.join(",");

/** A bulk-edit row; `over` sets columns by header name. */
function line(over: Partial<Record<(typeof KOINLY_BULK_EDIT_HEADER)[number], string>> = {}): string {
  const base: Record<string, string> = {
    "ID (read-only)": "KTX-1",
    "Date (UTC)": "2026-12-05 12:43:24",
    Type: "Withdrawal",
    "From Wallet ID": "WALLET-SECRET-1",
    "From Amount": "12.5",
    "From Currency": "PUMP;9001",
    "Net Worth Amount": "0.00",
    "Net Worth Currency": "USD",
    Deleted: "false",
    TxHash: SIG,
    Description: "private note",
    ...over,
  };
  return KOINLY_BULK_EDIT_HEADER.map((h) => {
    const v = base[h] ?? "";
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(",");
}

const file = (...rows: string[]) => [HEADER, ...rows].join("\r\n");

describe("parseKoinlyMissingRates", () => {
  it("parses the bulk-edit header and keeps only txHash, currency and date", () => {
    const r = parseKoinlyMissingRates(`﻿${file(line(), line({ Type: "Deposit", "From Currency": "", "From Amount": "", "To Currency": "WIF (ID 77)", "To Amount": "3", TxHash: SIG2 }))}\r\n`);
    expect(r).toEqual({
      ok: true,
      read: 2,
      skipped: {},
      rows: [
        { txHash: SIG, currency: "PUMP", date: "2026-12-05 12:43:24" },
        { txHash: SIG2, currency: "WIF", date: "2026-12-05 12:43:24" },
      ],
    });
    // Wallet IDs, amounts and descriptions are not anywhere in the result.
    const json = JSON.stringify(r);
    for (const secret of ["WALLET-SECRET-1", "private note", "12.5", "KTX-1"]) expect(json).not.toContain(secret);
  });

  it("refuses any other header", () => {
    expect(parseKoinlyMissingRates("Date,Rate\r\n2026-01-01,1")).toEqual({ ok: false, error: "not_koinly" });
    const universal = "Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Net Worth Amount,Net Worth Currency,Label,Description,TxHash";
    expect(parseKoinlyMissingRates(`${universal}\r\n`)).toEqual({ ok: false, error: "not_koinly" });
    const reordered = [...KOINLY_BULK_EDIT_HEADER].reverse().join(",");
    expect(parseKoinlyMissingRates(reordered)).toEqual({ ok: false, error: "not_koinly" });
    expect(parseKoinlyMissingRates(`${HEADER},Extra`)).toEqual({ ok: false, error: "not_koinly" });
    expect(parseKoinlyMissingRates("")).toEqual({ ok: false, error: "empty" });
  });

  it("refuses a file over 30 MiB or over 100,000 rows", () => {
    expect(parseKoinlyMissingRates(file(line()), KOINLY_MAX_BYTES + 1)).toEqual({ ok: false, error: "too_large" });
    const tiny = `${HEADER}\n${"x\n".repeat(KOINLY_MAX_ROWS + 1)}`;
    expect(parseKoinlyMissingRates(tiny)).toEqual({ ok: false, error: "too_large" });
    const atCap = `${HEADER}\n${"x\n".repeat(KOINLY_MAX_ROWS)}`;
    expect(parseKoinlyMissingRates(atCap)).toMatchObject({ ok: true, read: KOINLY_MAX_ROWS, rows: [] });
  });

  it("skips a row whose kept field looks like a formula, and never evaluates any cell", () => {
    const r = parseKoinlyMissingRates(
      file(
        line({ TxHash: '=HYPERLINK("http://example.invalid","x")' }),
        line({ "From Currency": "+SUM(A1:A2)" }),
        line({ "Date (UTC)": "@now" }),
        line({ "From Currency": "-1+1" }),
        line({ Description: "=cmd|' /C calc'!A0", "From Wallet ID": "=1+1" }),
      ),
    );
    expect(r).toEqual({ ok: true, read: 5, skipped: { formula: 4 }, rows: [{ txHash: SIG, currency: "PUMP", date: "2026-12-05 12:43:24" }] });
  });

  it("skips deleted, short and malformed rows with a reason", () => {
    const r = parseKoinlyMissingRates(
      file(
        line({ Deleted: "true" }),
        "a,b,c",
        line({ TxHash: "" }),
        line({ TxHash: "not-a-signature" }),
        line({ "From Currency": "" }),
        line({ "From Currency": "<script>;1" }),
        line({ "Date (UTC)": "05/12/2026" }),
      ),
    );
    expect(r).toEqual({ ok: true, read: 7, rows: [], skipped: { deleted: 1, short_row: 1, no_tx_hash: 1, bad_tx_hash: 1, no_currency: 1, bad_currency: 1, bad_date: 1 } });
  });

  it("keeps the leading signature of a TxHash cell with a suffix", () => {
    const r = parseKoinlyMissingRates(file(line({ TxHash: `${SIG}-2` })));
    expect(r).toMatchObject({ ok: true, rows: [{ txHash: SIG }] });
  });

  it("takes the side Koinly could not price: the non-SOL/USDC/USDT one", () => {
    const swap = (from: string, to: string) => parseKoinlyMissingRates(file(line({ "From Currency": from, "To Currency": to, "To Amount": "1" })));
    expect(swap("SOL;10", "PUMP;9")).toMatchObject({ rows: [{ currency: "PUMP" }] });
    expect(swap("PUMP;9", "USDC;7")).toMatchObject({ rows: [{ currency: "PUMP" }] });
    expect(swap("AAA;1", "BBB;2")).toMatchObject({ rows: [{ currency: "AAA" }] });
  });
});

describe("readCsv", () => {
  it("handles quotes, doubled quotes, CRLF and blank lines", () => {
    expect(readCsv('a,"b,c","d""e"\r\n\r\nf,g,h', 10)).toEqual([
      ["a", "b,c", 'd"e'],
      ["f", "g", "h"],
    ]);
  });
});

describe("koinlySymbol", () => {
  it("cuts Koinly's symbol + internal ID to the symbol", () => {
    expect(koinlySymbol("BONK;12345")).toBe("BONK");
    expect(koinlySymbol(" USDC (ID 99)")).toBe("USDC");
    expect(koinlySymbol("SOL")).toBe("SOL");
  });
});

describe("matchKoinlyRows", () => {
  const MINT = "PumpTokenMint1111111111111111111111111111111";
  const NAMED = "NamedTokenMint111111111111111111111111111111";
  const SOL = "So11111111111111111111111111111111111111112";
  const ev = (signature: string, legs: MatchEvent["legs"], spam = false): MatchEvent => ({ signature, ixIndex: 0, spam, legs });
  const leg = (n: number, mint: string, tier: string | null, symbol: string | null = null, reason: string | null = null) => ({ n, mint, symbol, role: "trade", tier, reason });
  const row = (txHash: string, currency: string) => ({ txHash, currency, date: "2026-12-05 12:00:00" });
  const bySig = (...events: MatchEvent[]) => new Map(events.map((e) => [e.signature, [e]]));

  it("matches by signature, then by mint (any case) or symbol", () => {
    const events = bySig(ev(SIG, [leg(0, SOL, "own_fill", "SOL"), leg(1, MINT, "own_fill")]));
    expect(classifyRow(row(SIG, MINT.toLowerCase()), events)).toMatchObject({ status: "matched", why: "priced", event: { n: 1, via: "currency" } });
    expect(classifyRow(row(SIG, "SOL"), events)).toMatchObject({ status: "already_priced", why: "reference_asset" });
    expect(classifyRow(row(SIG2, "SOL"), events)).toMatchObject({ status: "unmatched", why: "tx_not_in_scan" });
  });

  it("falls back to the transaction's only token when that token has no symbol to compare", () => {
    expect(classifyRow(row(SIG, "PUMP"), bySig(ev(SIG, [leg(0, SOL, "own_fill"), leg(1, MINT, "own_fill")])))).toMatchObject({ status: "matched", event: { via: "only_token" } });
    // A token with a known symbol that differs from Koinly's: not the same token.
    expect(classifyRow(row(SIG, "PUMP"), bySig(ev(SIG, [leg(0, SOL, "own_fill"), leg(1, NAMED, "own_fill", "NAMED")])))).toMatchObject({ status: "unmatched", why: "currency_not_in_tx" });
    // Two tokens: ambiguous.
    expect(classifyRow(row(SIG, "PUMP"), bySig(ev(SIG, [leg(0, MINT, "own_fill"), leg(1, NAMED, "own_fill")])))).toMatchObject({ status: "unmatched", why: "currency_not_in_tx" });
  });

  it("reports needs review, spam and not-priced-yet with their reason", () => {
    expect(classifyRow(row(SIG, MINT), bySig(ev(SIG, [leg(0, MINT, "needs_review", null, "no_market")])))).toMatchObject({ status: "needs_review", event: { reason: "no_market" } });
    expect(classifyRow(row(SIG, MINT), bySig(ev(SIG, [leg(0, MINT, "needs_review", null, "spam_excluded")], true)))).toMatchObject({ status: "unmatched", why: "spam" });
    expect(classifyRow(row(SIG, MINT), bySig(ev(SIG, [leg(0, MINT, null)])))).toMatchObject({ status: "unmatched", why: "not_priced_yet" });
  });

  it("counts per status and reason, the matched events and the matched rows per token", () => {
    const events = [ev(SIG, [leg(0, MINT, "own_fill")]), ev(SIG2, [leg(0, NAMED, "needs_review", "NAMED", "no_market")])];
    const r = matchKoinlyRows([row(SIG, MINT), row(SIG, MINT), row(SIG2, "NAMED"), row("3".repeat(88), "X")], events);
    expect(r.counts).toEqual({ matched: 2, already_priced: 0, needs_review: 1, unmatched: 1 });
    expect(r.reasons).toEqual({ matched: { priced: 2 }, already_priced: {}, needs_review: { no_market: 1 }, unmatched: { tx_not_in_scan: 1 } });
    expect(r.eventKeys).toEqual([`${SIG}:0`, `${SIG2}:0`]);
    expect(r.byMint).toEqual({ [MINT]: 2 });
  });
});
