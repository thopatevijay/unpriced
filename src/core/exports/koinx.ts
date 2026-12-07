// KoinX Custom File (M3-04, ADR 0007). Replaces the synced wallet in KoinX; the screen warns. Pure (ADR 0001).
//
// Format: https://www.koinx.com/guides/integrations/custom-file-deep-dive (read 2026-12-07). The 20 columns, in
// the guide's order (docs/research/notes/kickoff-tax-formats.md §4): see KOINX_HEADER. Rules from the guide:
// `Date and Time (UTC)` is `YYYY-MM-DD HH:MM:SS`; Type ∈ Trade | Deposit | Withdrawal | Expense, and the Label must
// match the Type ("Swap" only for Trade; "External Deposit", "Airdrop", "Refund" for Deposit; "External
// Withdraw" for Withdrawal; "Brokerage or Gas Fee" for Expense); unused coin and address cells are "-", unused
// amounts "0"; an "Amount in Base Currency" of 0 makes KoinX look the price up itself. So a leg without a price
// (needs_review, or an FX gap) gets 0, never an invented value.
//
// Values are in the chosen fiat when KoinX supports it (USD, EUR, INR), otherwise USD (`koinxFiat`). KoinX has
// no free-text column, so the attribution is in the file name and on the download screen.
import { addDecimal, roundDecimal } from "../decimal";
import type { Fiat } from "../pricing/currencies";
import { ATTRIBUTION, fileSafe, num, toCsv, utcDateTime, type CsvCell } from "./csv";
import { currencyCode, isWalletRowEvent, legAmount, legFiatValue, solAmount, splitEvent } from "./model";
import type { ExportEvent, ExportFile, ExportLeg, ExportScan } from "./types";

export const KOINX_HEADER = [
  "Date and Time (UTC)", "Type", "Label",
  "Received Coin", "Received Coin Amount", "Received Coin Amount in Base Currency",
  "Sent Coin", "Sent Coin Amount", "Sent Coin Amount in Base Currency",
  "Fee Coin", "Fee Coin Amount", "Fee Coin Amount in Base Currency",
  "TDS Coin", "TDS Coin Amount", "TDS Coin Amount in Base Currency",
  "From Address", "To Address", "Transaction Hash",
  "Received Coin Contract Address", "Sent Coin Contract Address",
] as const;

/** Base currencies KoinX documents for the value columns. */
export const KOINX_FIATS: readonly Fiat[] = ["usd", "eur", "inr"];

/** The fiat a KoinX file is written in: the requested one when KoinX supports it, else USD. */
export const koinxFiat = (requested: Fiat): Fiat => (KOINX_FIATS.includes(requested) ? requested : "usd");

const NONE = "-";
const ZERO = num("0");
const VALUE_PLACES = 8;

/** Coin, amount and base-currency value of one leg; placeholders when absent. */
function side(leg: ExportLeg | undefined): CsvCell[] {
  if (!leg) return [NONE, ZERO, ZERO];
  const value = legFiatValue(leg);
  return [currencyCode(leg.mint), num(legAmount(leg)), value === null ? ZERO : num(roundDecimal(value, VALUE_PLACES))];
}

interface KoinxRowSpec {
  type: "Trade" | "Deposit" | "Withdrawal" | "Expense";
  label: string;
  received?: ExportLeg;
  sent?: ExportLeg;
}

function depositLabel(event: ExportEvent): string {
  if (event.kind === "airdrop_like") return "Airdrop";
  if (event.kind === "rent_refund" || event.kind === "close") return "Refund";
  return "External Deposit";
}

/** One row per leg, except a plain swap (one in, one out), which is one Trade row. */
function rowSpecs(event: ExportEvent): KoinxRowSpec[] {
  const { received, sent } = splitEvent(event);
  const [inLeg] = received;
  const [outLeg] = sent;
  if (event.kind === "swap" && received.length === 1 && sent.length === 1 && inLeg && outLeg) {
    return [{ type: "Trade", label: "Swap", received: inLeg, sent: outLeg }];
  }
  return [
    ...received.map((l): KoinxRowSpec => ({ type: "Deposit", label: depositLabel(event), received: l })),
    ...sent.map((l): KoinxRowSpec => ({ type: "Withdrawal", label: "External Withdraw", sent: l })),
  ];
}

function feeCells(lamports: bigint | null, feeValue: string | null): CsvCell[] {
  if (lamports === null) return [NONE, ZERO, ZERO];
  return ["SOL", num(solAmount(lamports)), feeValue === null ? ZERO : num(roundDecimal(feeValue, VALUE_PLACES))];
}

function row(event: ExportEvent, spec: KoinxRowSpec, fee: CsvCell[]): CsvCell[] {
  return [
    utcDateTime(event.blockTime), spec.type, spec.label,
    ...side(spec.received), ...side(spec.sent), ...fee,
    NONE, ZERO, ZERO,
    NONE, NONE, event.signature,
    spec.received?.mint ?? NONE, spec.sent?.mint ?? NONE,
  ];
}

/** The fee's value: the sum of the fee legs' values when every one is priced, else null (KoinX looks it up). */
function feeValue(legs: readonly ExportLeg[]): string | null {
  const values = legs.map(legFiatValue);
  if (values.length === 0 || values.some((v) => v === null)) return null;
  return values.reduce<string>((sum, v) => addDecimal(sum, v ?? "0"), "0");
}

/** Rows of one event: the fee rides on the first row; a fee-only event is one Expense row. */
export function koinxRows(event: ExportEvent): CsvCell[][] {
  const split = splitEvent(event);
  const fee = feeCells(split.feeLamports, feeValue(split.feeLegs));
  const specs = rowSpecs(event);
  if (specs.length === 0) {
    const [first] = split.feeLegs;
    const sentFee = first ? { ...first, rawAmount: String(split.feeLamports ?? 0n) } : undefined;
    return [row(event, { type: "Expense", label: "Brokerage or Gas Fee", sent: sentFee }, [NONE, ZERO, ZERO])];
  }
  return specs.map((s, i) => row(event, s, i === 0 ? fee : [NONE, ZERO, ZERO]));
}

export function koinxCsv(scan: ExportScan): ExportFile {
  const rows = scan.events.filter(isWalletRowEvent).flatMap(koinxRows);
  return {
    // KoinX has no free-text column: the attribution is in the file name.
    filename: `unpriced-koinx-${fileSafe(scan.id.slice(0, 8))}-${scan.fiat.toUpperCase()} - ${ATTRIBUTION}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: toCsv(KOINX_HEADER, rows),
  };
}
