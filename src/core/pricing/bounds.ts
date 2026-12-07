// The published bound (M2-04): the tolerance between an `own_fill_candle_ref` reference (the canonical
// SOL/USDC candle close) and the price of a CoinGecko trade at the same time. Receipts quote it, and
// docs/evidence/accuracy.md cites it.
//
// Measured by M2-08 over the ground-truth set (p95 of the candle-ref error, rounded up); the eval flags
// any drift between this value and a new measurement.

export interface PublishedBound {
  /** Relative tolerance as a decimal string, e.g. "0.01" = 1%. */
  relative: string;
  /** `placeholder` until M2-08 sets it from data; then `measured`. */
  status: "placeholder" | "measured";
  /** Where the number comes from. */
  source: string;
}

export const CANDLE_REF_BOUND: PublishedBound = {
  relative: "0.0046",
  status: "measured",
  source: "M2-08 ground-truth eval: p95 of 230 own_fill_candle_ref errors, rounded up to 2 significant figures (docs/evidence/accuracy.md)",
};
