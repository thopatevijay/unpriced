// CoinTracker checklist (M3-04, ADR 0007): CoinTracker's CSV has no value column, so this is NOT an import file
// but a list of manual edits (⋯ → "Edit cost basis" on a receive or buy, "Edit proceeds" on a sell; CoinTracker
// asks for the price per unit and multiplies by the quantity). Source: docs/research/notes/kickoff-tax-formats.md
// §2. Pure (ADR 0001).
//
// Rows: the wallet's trade legs in tokens other than SOL/USDC/USDT (CoinTracker prices those itself), spam
// excluded. A needs_review leg is listed with its reason and empty price cells: no value is invented. USD, UTC.
import { roundDecimal } from "../decimal";
import { reasonLabel } from "../pricing/reasons";
import { isReferenceMint } from "../pricing/reference-assets";
import { ATTRIBUTION, fileSafe, num, toCsv, utcDateTime, type CsvCell } from "./csv";
import { legAmount, legUsdValue } from "./model";
import type { ExportFile, ExportLeg, ExportScan } from "./types";

export type ChecklistAction = "Edit cost basis" | "Edit proceeds";

export interface ChecklistRow {
  legId: number;
  signature: string;
  /** `YYYY-MM-DD HH:MM:SS`, UTC. */
  time: string;
  mint: string;
  symbol: string | null;
  quantity: string;
  /** USD; null when the leg needs review. */
  unitPrice: string | null;
  total: string | null;
  action: ChecklistAction;
  /** The tier for a priced leg; "Needs review: <reason>" otherwise. */
  note: string;
  attribution: string;
}

export const CHECKLIST_HEADER = [
  "Transaction Hash", "Date (UTC)", "Token Address", "Symbol", "Quantity",
  "Unit Price (USD)", "Total (USD)", "Action", "Note", "Attribution",
] as const;

/** Decimal places of the Total column (the unit price CoinTracker asks for is written exactly as stored). */
export const TOTAL_PLACES = 8;

const total = (l: ExportLeg): string | null => {
  const v = legUsdValue(l);
  return v === null ? null : roundDecimal(v, TOTAL_PLACES);
};

export function checklistRows(scan: ExportScan): ChecklistRow[] {
  return scan.events
    .filter((e) => e.kind !== "spam")
    .flatMap((e) =>
      e.legs
        .filter((l) => l.role === "trade" && !isReferenceMint(l.mint))
        .sort((a, b) => a.n - b.n)
        .map((l): ChecklistRow => {
          const priced = l.usdUnitPrice !== null;
          const note = priced
            ? `Priced: ${l.tier}`
            : `Needs review: ${l.reason ? reasonLabel(l.reason) : "not priced yet"}`;
          return {
            legId: l.id,
            signature: e.signature,
            time: utcDateTime(e.blockTime),
            mint: l.mint,
            symbol: l.symbol,
            quantity: legAmount(l),
            unitPrice: l.usdUnitPrice,
            total: total(l),
            action: l.direction === "in" ? "Edit cost basis" : "Edit proceeds",
            note,
            attribution: ATTRIBUTION,
          };
        }),
    );
}

const cell = (v: string | null): CsvCell => (v === null ? null : num(v));

export function checklistCsv(scan: ExportScan): ExportFile {
  const rows = checklistRows(scan).map((r): CsvCell[] => [
    r.signature, r.time, r.mint, r.symbol, num(r.quantity), cell(r.unitPrice), cell(r.total), r.action, r.note, r.attribution,
  ]);
  return {
    filename: `unpriced-cointracker-checklist-${fileSafe(scan.id.slice(0, 8))}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: toCsv(CHECKLIST_HEADER, rows),
  };
}
