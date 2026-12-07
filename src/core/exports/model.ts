// Shared reads over an ExportScan (M3-04): leg amounts and values, the event's main leg, how a full-wallet row
// splits an event into received, sent and fee, and the currency code of a token. Pure (ADR 0001).
import { formatRawAmount } from "../amount";
import { mulDecimal } from "../decimal";
import { displaySymbol } from "../ledger/symbol";
import { isReferenceMint, SOL_MINT } from "../pricing/reference-assets";
import type { ExportEvent, ExportLeg } from "./types";

/** Whole tokens, exact. */
export const legAmount = (leg: ExportLeg): string => formatRawAmount(leg.rawAmount, leg.decimals);

/** Exact USD value of the leg, or null when it has no USD price. */
export const legUsdValue = (leg: ExportLeg): string | null => (leg.usdUnitPrice === null ? null : mulDecimal(legAmount(leg), leg.usdUnitPrice));

/** Exact fiat value of the leg, or null when unpriced or the FX rate is missing. */
export const legFiatValue = (leg: ExportLeg): string | null => (leg.fiatUnitPrice === null ? null : mulDecimal(legAmount(leg), leg.fiatUnitPrice));

/**
 * The event's main token movement, as the fix list picks it (src/adapters/db/fix-list.ts): the first trade leg
 * in a token other than SOL/USDC/USDT, else the first trade leg, else the first leg.
 */
export function primaryLeg(event: ExportEvent): ExportLeg | undefined {
  const legs = [...event.legs].sort((a, b) => a.n - b.n);
  const trades = legs.filter((l) => l.role === "trade");
  return trades.find((l) => !isReferenceMint(l.mint)) ?? trades[0] ?? legs[0];
}

/**
 * A token's code in a tax tool's currency column: the symbol of a reference asset (known by mint), else the
 * mint itself. Metadata symbols are attacker-controlled, so they never become a currency code (a fake "SOL"
 * would be merged with real SOL).
 */
export const currencyCode = (mint: string): string => displaySymbol(mint) ?? mint;

/** Events a full-wallet file carries: everything with a token movement except unsolicited spam. */
export const isWalletRowEvent = (event: ExportEvent): boolean => event.kind !== "spam" && event.legs.length > 0;

export interface EventSplit {
  received: ExportLeg[];
  sent: ExportLeg[];
  /** Network fee and tip legs paid in SOL, summed (raw lamports); null when none. */
  feeLamports: bigint | null;
  feeLegs: ExportLeg[];
}

const isSolFee = (l: ExportLeg): boolean => (l.role === "fee" || l.role === "tip") && l.direction === "out" && l.mint === SOL_MINT;

/** Splits an event for a full-wallet row: SOL fee and tip legs into one fee, the rest by direction. */
export function splitEvent(event: ExportEvent): EventSplit {
  const legs = [...event.legs].sort((a, b) => a.n - b.n);
  const feeLegs = legs.filter(isSolFee);
  const rest = legs.filter((l) => !isSolFee(l));
  const feeLamports = feeLegs.length === 0 ? null : feeLegs.reduce((s, l) => s + BigInt(l.rawAmount), 0n);
  return { received: rest.filter((l) => l.direction === "in"), sent: rest.filter((l) => l.direction === "out"), feeLamports, feeLegs };
}

/** The SOL fee in whole SOL (9 decimals). */
export const solAmount = (lamports: bigint): string => formatRawAmount(lamports.toString(), 9);

export interface ExportSummary {
  /** Non-spam events whose main movement needs review: in the files, without a price. */
  needsReviewEvents: number;
  /** Legs with a USD price; 0 means there is nothing to export yet. */
  pricedLegs: number;
}

export function exportSummary(scan: { events: readonly ExportEvent[] }): ExportSummary {
  const own = scan.events.filter(isWalletRowEvent);
  return {
    needsReviewEvents: own.filter((e) => primaryLeg(e)?.tier === "needs_review").length,
    pricedLegs: own.flatMap((e) => e.legs).filter((l) => l.usdUnitPrice !== null).length,
  };
}

/** `Data by CoinGecko API · <tier>`, or the needs_review reason, for an event's main leg. */
export function tierNote(attribution: string, leg: ExportLeg | undefined): string {
  if (!leg?.tier) return `${attribution} · not priced`;
  if (leg.tier === "needs_review") return `${attribution} · needs_review (${leg.reason ?? "unknown"})`;
  return `${attribution} · ${leg.tier}`;
}
