// M4-10 AC5 (exports and Koinly matcher boundaries): the swap (ixIndex 0) and onward transfer_out (ixIndex 4) of
// `4pcL2Hj8…` share a signature. Every export format writes both, and the Koinly matcher marks only the event a
// row matched, by `signature:ixIndex`. Built from the real normaliser and engine (tests/helpers/onward-events.ts).
import { describe, expect, it } from "vitest";
import { onwardExportEvents } from "../../../tests/helpers/onward-events";
import { USDC_MINT } from "../pricing/reference-assets";
import { EXPORT_FORMATS, renderExport } from "./formats";
import { exportJsonSchema } from "./generic";
import { eventKey, matchKoinlyRows, type MatchEvent } from "./koinly-missing-rates";
import type { ExportScan } from "./types";

const events = onwardExportEvents();
const signature = events[0]!.signature;
const scan: ExportScan = {
  id: "onward-split", wallet: "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj", historyCoverage: "complete", historyCoverageReason: null,
  pricingCoverage: { legsTotal: 4, priced: {}, needsReview: {}, spamExcluded: 0, facts: [] },
  fiat: "usd", origin: "https://unpriced.test", generatedAt: new Date("2026-12-08T00:00:00.000Z"), events, deadRecords: [],
};

describe("two events, one signature: exports (M4-10)", () => {
  it("the JSON export keeps both events under their own ixIndex, with every leg", () => {
    const json = exportJsonSchema.parse(JSON.parse(renderExport("json", scan).body));
    expect(json.events.map((e) => [e.signature, e.ixIndex, e.kind, e.legs.length])).toEqual([
      [signature, 0, "swap", 3],
      [signature, 4, "transfer_out", 1],
    ]);
    const send = json.events[1]!.legs[0]!;
    expect([send.mint, send.direction, send.tier]).toEqual([USDC_MINT, "out", "stable_reference"]);
  });

  // The CoinTracker checklist lists only tokens other than SOL/USDC/USDT (CoinTracker prices those itself, ADR 0007),
  // so this all-reference transaction has no rows there.
  it.each(EXPORT_FORMATS.filter((f) => f !== "cointracker-checklist"))("%s writes the transfer_out as well as the swap", (format) => {
    const body = renderExport(format, scan).body;
    // The send's exact amount appears in every format (5.543721 USDC), and the swap's fill (5.657899 USDC).
    expect(body).toContain("5.543721");
    expect(body).toContain("5.657899");
  });
});

describe("two events, one signature: Koinly matcher (M4-10)", () => {
  const matchEvents: MatchEvent[] = events.map((e) => ({
    signature: e.signature, ixIndex: e.ixIndex, spam: false,
    legs: e.legs.map((l) => ({ n: l.n, mint: l.mint, symbol: l.symbol, role: l.role, tier: l.tier, reason: l.reason })),
  }));

  it("event keys are distinct and a row is attributed to one event, not to every event of the signature", () => {
    expect(matchEvents.map((e) => eventKey(e.signature, e.ixIndex))).toEqual([`${signature}:0`, `${signature}:4`]);
    const result = matchKoinlyRows([{ txHash: signature, currency: "SOL", date: "2026-12-04 05:47 UTC" }], matchEvents);
    expect(result.rows[0]!.event).toMatchObject({ signature, ixIndex: 0 });
    expect(result.eventKeys).toEqual([`${signature}:0`]);
  });

  it("a row whose currency only the transfer_out moves is attributed to the transfer_out", () => {
    const onlySend = matchEvents.map((e) => (e.ixIndex === 0 ? { ...e, legs: e.legs.filter((l) => l.mint !== USDC_MINT) } : e));
    const result = matchKoinlyRows([{ txHash: signature, currency: "USDC", date: "2026-12-04 05:47 UTC" }], onlySend);
    expect(result.rows[0]).toMatchObject({ status: "already_priced", why: "reference_asset", event: { ixIndex: 4, mint: USDC_MINT } });
    expect(result.eventKeys).toEqual([`${signature}:4`]);
  });
});
