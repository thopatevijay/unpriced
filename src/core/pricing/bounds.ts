// The published bound (M2-04): the tolerance between an `own_fill_candle_ref` reference (the canonical
// SOL/USDC candle close) and the price of a CoinGecko trade at the same time. Receipts quote it, and
// docs/evidence/accuracy.md cites it.
//
// PLACEHOLDER until M2-08 measures the distribution over the ground-truth set and sets it from that
// measurement. Do not quote this value as measured.

export interface PublishedBound {
  /** Relative tolerance as a decimal string, e.g. "0.01" = 1%. */
  relative: string;
  /** `placeholder` until M2-08 sets it from data; then `measured`. */
  status: "placeholder" | "measured";
  /** Where the number comes from. */
  source: string;
}

export const CANDLE_REF_BOUND: PublishedBound = {
  relative: "0.01",
  status: "placeholder",
  source: "placeholder set in M2-04; M2-08 replaces it with the measured value (docs/evidence/accuracy.md)",
};
