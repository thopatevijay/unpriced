// Generic exports (M3-04, ADR 0007): a CSV with one row per token movement (leg) and a JSON document of the whole
// scan. Both carry the attribution and only the scan's own events: per-leg derived values, never a CoinGecko
// series or response body (organiser rule, 2026-12-06). Dead records are included without their liquidity
// series for the same reason. A needs_review leg keeps its reason and has no value. Pure (ADR 0001).
import { z } from "zod";
import { EVENT_KINDS, LEG_DIRECTIONS, LEG_ROLES } from "../ledger/types";
import { FIAT_CURRENCIES } from "../pricing/currencies";
import { FX_LABEL } from "../pricing/fx";
import { NEEDS_REVIEW_REASONS, PRICE_TIERS } from "../pricing/types";
import { LAST_TRADE_PRICE_SOURCES } from "../records/price";
import { DEAD_RULES, RECORD_FACTS } from "../records/types";
import { HISTORY_COVERAGES } from "../scans/types";
import { ATTRIBUTION, fileSafe, num, receiptUrl, toCsv, type CsvCell } from "./csv";
import { legAmount, legFiatValue, legUsdValue } from "./model";
import type { ExportEvent, ExportFile, ExportLeg, ExportScan } from "./types";

export const GENERIC_HEADER = [
  "signature", "time", "kind", "direction", "role", "mint", "symbol", "raw_amount", "decimals", "amount",
  "usd_unit_price", "fiat_unit_price", "fiat", "tier", "receipt_link", "reason", "source", "attribution",
] as const;

const opt = (v: string | null): CsvCell => (v === null ? null : num(v));
const link = (scan: ExportScan, l: ExportLeg): string | null => (l.usdUnitPrice === null ? null : receiptUrl(scan.origin, scan.id, l.id));

function genericRow(scan: ExportScan, e: ExportEvent, l: ExportLeg): CsvCell[] {
  return [
    e.signature, e.blockTime.toISOString(), e.kind, l.direction, l.role, l.mint, l.symbol,
    num(l.rawAmount), num(String(l.decimals)), num(legAmount(l)),
    opt(l.usdUnitPrice), opt(l.fiatUnitPrice), scan.fiat.toUpperCase(), l.tier, link(scan, l), l.reason, l.source, ATTRIBUTION,
  ];
}

const legsInOrder = (e: ExportEvent): ExportLeg[] => [...e.legs].sort((a, b) => a.n - b.n);

export function genericCsv(scan: ExportScan): ExportFile {
  const rows = scan.events.flatMap((e) => legsInOrder(e).map((l) => genericRow(scan, e, l)));
  return {
    filename: `unpriced-${fileSafe(scan.id.slice(0, 8))}-${scan.fiat}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: toCsv(GENERIC_HEADER, rows),
  };
}

// ---- JSON

const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const counts = z.record(z.string(), z.number().int().nonnegative());

const exportLegSchema = z.object({
  legId: z.number().int(),
  n: z.number().int().nonnegative(),
  mint: z.string().min(1),
  symbol: z.string().nullable(),
  direction: z.enum(LEG_DIRECTIONS),
  role: z.enum(LEG_ROLES),
  rawAmount: z.string().regex(/^\d+$/),
  decimals: z.number().int().min(0).max(255),
  amount: decimal,
  tier: z.enum(PRICE_TIERS).nullable(),
  usdUnitPrice: decimal.nullable(),
  usdValue: decimal.nullable(),
  fiatUnitPrice: decimal.nullable(),
  fiatValue: decimal.nullable(),
  reason: z.enum(NEEDS_REVIEW_REASONS).nullable(),
  source: z.string().nullable(),
  receiptLink: z.string().url().nullable(),
});

const deadRecordSchema = z.object({
  mint: z.string().min(1),
  lastTradeAt: z.string().nullable(),
  lastTradeUsd: decimal.nullable(),
  /** M3-09: the USD unit price at the last trade, where it comes from, and the derived value (no response, no series). */
  lastTradePriceUsd: decimal.nullable(),
  lastTradePriceSource: z.enum(LAST_TRADE_PRICE_SOURCES).nullable(),
  valueAtLastTradeUsd: decimal.nullable(),
  valueAtLastTradeFiat: decimal.nullable(),
  valueAtLastTradeFx: z.enum(["ok", "fx_gap"]).nullable(),
  reserveUsdNow: decimal.nullable(),
  poolStatus: z.array(
    z.object({
      pool: z.string(),
      status: z.enum(["active", "inactive", "bonding_curve"]),
      graduated: z.boolean().nullable(),
      dex: z.string().optional(),
      reserveUsd: decimal.nullable().optional(),
      lastTradeAt: z.string().nullable().optional(),
    }),
  ),
  topHolderShare: decimal.nullable(),
  securityFlags: z.object({ mintAuthority: z.string().nullable(), freezeAuthority: z.string().nullable(), isHoneypot: z.boolean().nullable() }).nullable(),
  deadRule: z.enum(DEAD_RULES).nullable(),
  /** Facts the record does not state (M3-01's RecordFact names). */
  recordCoverage: z.array(z.enum(RECORD_FACTS)),
  receiptIds: z.array(z.number().int()),
  /** The receipts behind each stated fact (ids only, never a response). */
  factReceipts: z.partialRecord(z.enum(RECORD_FACTS), z.array(z.number().int())),
});

export const exportJsonSchema = z.object({
  attribution: z.literal(ATTRIBUTION),
  generatedAt: z.iso.datetime(),
  scan: z.object({ id: z.string(), wallet: z.string() }),
  fiat: z.enum(FIAT_CURRENCIES),
  fxLabel: z.literal(FX_LABEL),
  history_coverage: z.object({ status: z.enum(HISTORY_COVERAGES).nullable(), reason: z.string().nullable() }),
  pricing_coverage: z.object({
    legsTotal: z.number().int().nonnegative().nullable(),
    priced: counts,
    needsReview: counts,
    spamExcluded: z.number().int().nonnegative().nullable(),
    facts: z.array(z.object({ source: z.string(), noRecordBefore: z.string().nullable() })),
  }),
  events: z.array(
    z.object({
      signature: z.string().min(1),
      ixIndex: z.number().int(),
      slot: z.number().int(),
      blockTime: z.iso.datetime(),
      kind: z.enum(EVENT_KINDS),
      legs: z.array(exportLegSchema),
    }),
  ),
  dead_records: z.array(deadRecordSchema),
});
export type ExportJson = z.infer<typeof exportJsonSchema>;

const onlyNumbers = (r: Partial<Record<string, number>> | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(r ?? {}).filter((kv): kv is [string, number] => typeof kv[1] === "number"));

function jsonLeg(scan: ExportScan, l: ExportLeg): ExportJson["events"][number]["legs"][number] {
  return {
    legId: l.id, n: l.n, mint: l.mint, symbol: l.symbol, direction: l.direction, role: l.role,
    rawAmount: l.rawAmount, decimals: l.decimals, amount: legAmount(l), tier: l.tier,
    usdUnitPrice: l.usdUnitPrice, usdValue: legUsdValue(l), fiatUnitPrice: l.fiatUnitPrice, fiatValue: legFiatValue(l),
    reason: l.reason, source: l.source, receiptLink: link(scan, l),
  };
}

export function exportJson(scan: ExportScan): ExportJson {
  const c = scan.pricingCoverage;
  return exportJsonSchema.parse({
    attribution: ATTRIBUTION,
    generatedAt: scan.generatedAt.toISOString(),
    scan: { id: scan.id, wallet: scan.wallet },
    fiat: scan.fiat,
    fxLabel: FX_LABEL,
    history_coverage: { status: scan.historyCoverage, reason: scan.historyCoverageReason },
    pricing_coverage: {
      legsTotal: c.legsTotal ?? null,
      priced: onlyNumbers(c.priced),
      needsReview: onlyNumbers(c.needsReview),
      spamExcluded: c.spamExcluded ?? null,
      facts: c.facts ?? [],
    },
    events: scan.events.map((e) => ({
      signature: e.signature, ixIndex: e.ixIndex, slot: e.slot, blockTime: e.blockTime.toISOString(), kind: e.kind,
      legs: legsInOrder(e).map((l) => jsonLeg(scan, l)),
    })),
    dead_records: scan.deadRecords.map((r) => ({ ...r, lastTradeAt: r.lastTradeAt?.toISOString() ?? null })),
  });
}

export function genericJson(scan: ExportScan): ExportFile {
  return {
    filename: `unpriced-${fileSafe(scan.id.slice(0, 8))}-${scan.fiat}.json`,
    contentType: "application/json; charset=utf-8",
    body: `${JSON.stringify(exportJson(scan), null, 2)}\n`,
  };
}
