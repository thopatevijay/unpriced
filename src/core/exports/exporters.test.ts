// M3-04 AC1, AC2, AC3, AC4, AC5, AC7: every format from one fixture-built scan (tests/helpers/export-scan.ts:
// M2-01's recorded transactions priced by the real engine on recorded CoinGecko trades).
import { describe, expect, it } from "vitest";
import { exportFixtureScan } from "../../../tests/helpers/export-scan";
import { golden } from "../../../tests/helpers/golden";
import { isReferenceMint } from "../pricing/reference-assets";
import { awakenCsv, awakenEvents } from "./awaken";
import { checklistCsv, checklistRows } from "./cointracker-checklist";
import { ATTRIBUTION } from "./csv";
import { EXPORT_FORMATS, FORMAT_SPECS, renderExport } from "./formats";
import { exportJson, exportJsonSchema, genericCsv } from "./generic";
import { koinxCsv, koinxFiat, koinxRows } from "./koinx";
import type { ExportScan } from "./types";

const scan = exportFixtureScan();
const lines = (csv: string) => csv.trimEnd().split("\r\n");
const dataRows = (csv: string) => lines(csv).slice(1);
const allLegs = (s: ExportScan) => s.events.flatMap((e) => e.legs);

describe("fixture scan", () => {
  it("has priced and needs_review legs, a spam event and a fee-only event", () => {
    const tiers = new Set(allLegs(scan).map((l) => l.tier));
    expect(tiers.has("own_fill")).toBe(true);
    expect(tiers.has("needs_review")).toBe(true);
    expect(scan.events.some((e) => e.kind === "spam")).toBe(true);
    expect(scan.events.some((e) => e.legs.every((l) => l.role !== "trade"))).toBe(true);
  });
});

describe("golden files (AC1)", () => {
  it.each([
    ["awaken/awaken.csv", awakenCsv(scan).body],
    ["koinx/koinx.csv", koinxCsv(scan).body],
    ["cointracker-checklist/cointracker-checklist.csv", checklistCsv(scan).body],
    ["generic/generic.csv", genericCsv(scan).body],
    ["generic/scan.json", renderExport("json", scan).body],
  ])("%s is byte-exact", (file, body) => {
    expect(body).toBe(golden(file, body));
  });
  it("Awaken's header follows its multi-asset template (slot 1 unsuffixed, slot 2 numbered)", () => {
    const header = lines(awakenCsv(scan).body)[0]!;
    expect(header.startsWith("Date,Received Quantity,Received Currency,Received Fiat Amount,Sent Quantity,Sent Currency,Sent Fiat Amount")).toBe(true);
    expect(header.endsWith("Fee Amount,Fee Currency,Transaction Hash,Notes,Tag")).toBe(true);
  });
  it("KoinX has its 20 documented columns", () => {
    expect(lines(koinxCsv(scan).body)[0]!.split(",")).toHaveLength(20);
  });
});

describe("attribution in every format (AC3)", () => {
  it.each(EXPORT_FORMATS)("%s carries 'Data by CoinGecko API'", (format) => {
    const file = renderExport(format, scan);
    if (format === "koinx") expect(file.filename).toContain(ATTRIBUTION);
    else expect(file.body).toContain(ATTRIBUTION);
  });
  it("every Awaken row's Notes, every checklist and generic row carry it", () => {
    for (const row of dataRows(awakenCsv(scan).body)) expect(row).toContain(ATTRIBUTION);
    for (const row of dataRows(checklistCsv(scan).body)) expect(row).toContain(ATTRIBUTION);
    for (const row of dataRows(genericCsv(scan).body)) expect(row.endsWith(ATTRIBUTION)).toBe(true);
    expect(exportJson(scan).attribution).toBe(ATTRIBUTION);
  });
});

describe("only the user's own events (AC4)", () => {
  const signatures = new Set(scan.events.map((e) => e.signature));
  const legs = allLegs(scan);
  it("generic CSV: one row per leg of the scan, nothing else", () => {
    expect(dataRows(genericCsv(scan).body)).toHaveLength(legs.length);
  });
  it("JSON: the scan's events and legs, nothing else", () => {
    const json = exportJson(scan);
    expect(json.events.flatMap((e) => e.legs)).toHaveLength(legs.length);
    expect(json.events.map((e) => e.signature)).toEqual(scan.events.map((e) => e.signature));
  });
  it("Awaken: one row per non-spam event", () => {
    expect(dataRows(awakenCsv(scan).body)).toHaveLength(awakenEvents(scan).length);
    expect(awakenEvents(scan).length).toBe(scan.events.filter((e) => e.kind !== "spam" && e.legs.length > 0).length);
  });
  it("KoinX: the rows of non-spam events only", () => {
    const expected = scan.events.filter((e) => e.kind !== "spam" && e.legs.length > 0).flatMap(koinxRows).length;
    expect(dataRows(koinxCsv(scan).body)).toHaveLength(expected);
  });
  it("checklist: one row per trade leg in a non-reference token (priced or needs_review)", () => {
    const expected = scan.events.filter((e) => e.kind !== "spam").flatMap((e) => e.legs).filter((l) => l.role === "trade" && !isReferenceMint(l.mint));
    expect(checklistRows(scan)).toHaveLength(expected.length);
  });
  it.each(EXPORT_FORMATS.filter((f) => f !== "json"))("%s: every row is a transaction of the scan", (format) => {
    const body = renderExport(format, scan).body;
    for (const row of dataRows(body)) expect([...signatures].some((s) => row.includes(s))).toBe(true);
  });
  it("no liquidity series or other CoinGecko series in the JSON", () => {
    const body = renderExport("json", scan).body;
    expect(body).not.toContain("liquiditySeries");
    expect(exportJson(scan).dead_records[0]).not.toHaveProperty("liquiditySeries");
  });
});

describe("JSON schema (AC5)", () => {
  it("validates and includes history_coverage, pricing_coverage and the dead records", () => {
    const parsed = exportJsonSchema.parse(JSON.parse(renderExport("json", scan).body));
    expect(parsed.history_coverage.status).toBe("complete");
    expect(parsed.pricing_coverage.legsTotal).toBe(allLegs(scan).length);
    expect(parsed.dead_records).toHaveLength(1);
    expect(parsed.dead_records[0]!.deadRule).toBe("no_trade_30d");
  });
});

describe("needs_review legs (AC7)", () => {
  const review = allLegs(scan).filter((l) => l.tier === "needs_review");
  it("appear in the generic CSV with their reason and no value", () => {
    expect(review.length).toBeGreaterThan(0);
    const rows = dataRows(genericCsv(scan).body);
    for (const leg of review) {
      const row = rows.find((r) => r.includes(`,${leg.mint},`) && r.includes(`,needs_review,`) && r.includes(`,${leg.reason},`));
      expect(row).toBeDefined();
    }
  });
  it("appear in the JSON with their reason and null prices and values", () => {
    const jsonLegs = exportJson(scan).events.flatMap((e) => e.legs).filter((l) => l.tier === "needs_review");
    expect(jsonLegs).toHaveLength(review.length);
    for (const l of jsonLegs) {
      expect(l.reason).not.toBeNull();
      expect([l.usdUnitPrice, l.usdValue, l.fiatUnitPrice, l.fiatValue, l.receiptLink]).toEqual([null, null, null, null, null]);
    }
  });
  it("appear in the checklist with their reason and empty price cells", () => {
    const rows = checklistRows(scan).filter((r) => r.unitPrice === null);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.total).toBeNull();
      expect(r.note).toMatch(/^Needs review: /);
    }
  });
});

describe("injection through the formatters (AC2)", () => {
  const evil = structuredClone(scan);
  const leg = evil.events.flatMap((e) => e.legs).find((l) => l.role === "trade" && !isReferenceMint(l.mint))!;
  leg.symbol = '=HYPERLINK("http://x")';
  it.each([
    ["generic CSV", genericCsv(evil).body],
    ["checklist", checklistCsv(evil).body],
  ])("%s writes the symbol as text with a ' prefix", (_name, body) => {
    expect(body).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(body).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });
  it("Awaken and KoinX never use a metadata symbol as a currency code (identity is the mint)", () => {
    expect(awakenCsv(evil).body).not.toContain("HYPERLINK");
    expect(koinxCsv(evil).body).not.toContain("HYPERLINK");
  });
});

describe("fiat", () => {
  it("KoinX writes USD, EUR or INR as asked, anything else in USD; Awaken and the checklist are USD", () => {
    expect(koinxFiat("eur")).toBe("eur");
    expect(koinxFiat("inr")).toBe("inr");
    expect(koinxFiat("gbp")).toBe("usd");
    expect(FORMAT_SPECS.awaken.fiat("eur")).toBe("usd");
    expect(FORMAT_SPECS["cointracker-checklist"].fiat("eur")).toBe("usd");
    expect(FORMAT_SPECS["generic-csv"].fiat("eur")).toBe("eur");
  });
  it("a leg with an FX gap gets 0 in KoinX (KoinX looks it up) and an empty fiat cell in the generic CSV", () => {
    const gap = structuredClone(scan);
    gap.fiat = "eur";
    for (const l of gap.events.flatMap((e) => e.legs)) l.fiatUnitPrice = null;
    const koinx = dataRows(koinxCsv(gap).body);
    for (const row of koinx) {
      const cells = row.split(",");
      expect([cells[5], cells[8], cells[11]]).toEqual(["0", "0", "0"]);
    }
    for (const row of dataRows(genericCsv(gap).body)) expect(row.split(",")[11]).toBe("");
  });
});
