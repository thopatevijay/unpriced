// The input every export formatter takes (M3-04): one scan's own events, legs and price assignments, fiat
// applied at read time (fx_hourly, ADR 0005), and its dead-market records. Built by the exports adapter from the
// database; built by hand in tests. Prices are decimal strings, never floats.
import type { EventKind, LegDirection, LegRole } from "../ledger/types";
import type { Fiat } from "../pricing/currencies";
import type { NeedsReviewReason, PriceReceipt, PriceTier } from "../pricing/types";
import type { DeadMarketRecord } from "../records/types";
import type { HistoryCoverage, PricingCoverage } from "../scans/types";

export interface ExportLeg {
  /** `legs.id`: the receipt link opens this leg's drawer. */
  id: number;
  n: number;
  /** The token's identity. */
  mint: string;
  /** Already sanitised display symbol, or null (attacker-controlled metadata; never an identity). */
  symbol: string | null;
  rawAmount: string;
  decimals: number;
  direction: LegDirection;
  role: LegRole;
  /** Null when the leg has no assignment yet. */
  tier: PriceTier | null;
  /** USD per whole token; null for needs_review and unassigned legs. */
  usdUnitPrice: string | null;
  /** Per whole token in the export's fiat; null when unpriced or the hourly rate is missing (FX gap). */
  fiatUnitPrice: string | null;
  reason: NeedsReviewReason | null;
  /** What the price rests on (receipt `source`), null when unpriced. */
  source: PriceReceipt["source"] | null;
}

export interface ExportEvent {
  signature: string;
  ixIndex: number;
  slot: number;
  blockTime: Date;
  kind: EventKind;
  legs: ExportLeg[];
}

/** A dead-market record without its liquidity series: exports carry no CoinGecko series (organiser rule). */
export type ExportDeadRecord = Omit<DeadMarketRecord, "liquiditySeries">;

export interface ExportScan {
  id: string;
  wallet: string;
  historyCoverage: HistoryCoverage | null;
  historyCoverageReason: string | null;
  pricingCoverage: PricingCoverage;
  /** The fiat of `fiatUnitPrice` on every leg. */
  fiat: Fiat;
  /** Site origin for receipt links, e.g. `https://unpriced.app`. */
  origin: string;
  generatedAt: Date;
  /** Oldest first. */
  events: ExportEvent[];
  deadRecords: ExportDeadRecord[];
}

/** One generated file. */
export interface ExportFile {
  filename: string;
  contentType: string;
  body: string;
}
