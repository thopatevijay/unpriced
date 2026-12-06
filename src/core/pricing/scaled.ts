// Pricing for Token-2022 ScaledUiAmount legs (M2-09). Pure, additive: the M2-04 engine calls
// `scaledLegPricing` per leg before using a CoinGecko unit price.
// Unit basis (M0-05 §4, architecture §Leg): CoinGecko quotes these tokens per UNSCALED unit, so
//   value = (raw / 10^decimals) x usdUnitPrice
// and the multiplier never enters the value. It is shown on the receipt with its source, beside the
// share count the user sees in their wallet (raw x multiplier / 10^decimals).
import { formatRawAmount } from "../amount";
import { mulDecimal } from "../decimal";
import { scaledUiAmount, type MultiplierSource } from "../ledger/scaled";
import type { Leg, WalletEvent } from "../ledger/types";

/** What the receipt shows for a scaled leg. */
export interface ScaledReceiptLine {
  multiplier: string;
  source: MultiplierSource;
  /** The amount CoinGecko's price applies to. */
  basis: "unscaled";
  /** raw / 10^decimals: the priced amount. */
  unscaledAmount: string;
  /** raw x multiplier / 10^decimals: the share count. */
  uiAmount: string;
}

export type ScaledLegPricing =
  | { kind: "not_scaled" }
  | { kind: "needs_review"; reason: "scaled_token" }
  | { kind: "priced"; usdValue: string; receipt: ScaledReceiptLine };

interface ScaledNote {
  n: number;
  multiplier: string;
  source: MultiplierSource;
}

const isScaledNote = (v: unknown): v is ScaledNote =>
  typeof v === "object" && v !== null && typeof (v as ScaledNote).n === "number" && typeof (v as ScaledNote).multiplier === "string";

/** True when the leg's mint has the extension but no multiplier could be established. */
export function isScaledUnresolved(event: Pick<WalletEvent, "notes">, leg: Pick<Leg, "n">): boolean {
  const list = event.notes?.scaled_unresolved;
  return Array.isArray(list) && list.includes(leg.n);
}

/**
 * Decides how a leg is priced. Non-scaled legs are untouched (`not_scaled`: the engine prices them as
 * before). An unresolved scaled leg gets no price. A resolved one is valued on the unscaled amount.
 */
export function scaledLegPricing(event: Pick<WalletEvent, "notes">, leg: Leg, usdUnitPrice: string): ScaledLegPricing {
  if (isScaledUnresolved(event, leg)) return { kind: "needs_review", reason: "scaled_token" };
  if (leg.uiMultiplier === null) return { kind: "not_scaled" };
  const notes = event.notes?.scaled_multiplier;
  const note = Array.isArray(notes) ? notes.filter(isScaledNote).find((x) => x.n === leg.n) : undefined;
  if (!note || note.multiplier !== leg.uiMultiplier) return { kind: "needs_review", reason: "scaled_token" };
  const unscaledAmount = formatRawAmount(leg.rawAmount, leg.decimals);
  return {
    kind: "priced",
    usdValue: mulDecimal(unscaledAmount, usdUnitPrice),
    receipt: {
      multiplier: leg.uiMultiplier,
      source: note.source,
      basis: "unscaled",
      unscaledAmount,
      uiAmount: scaledUiAmount(leg.rawAmount, leg.decimals, leg.uiMultiplier),
    },
  };
}
