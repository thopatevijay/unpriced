// Reference assets (M2-04, ADR 0005): the side of a swap whose USD value is sourced, so the other side's
// price follows from the exact on-chain ratio. Identified by mint only, never by symbol (token metadata
// is attacker-controlled). Native SOL and wSOL are already folded into the wSOL mint by M2-01.

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

export const REFERENCE_MINTS: ReadonlySet<string> = new Set([SOL_MINT, USDC_MINT, USDT_MINT]);

export const isReferenceMint = (mint: string): boolean => REFERENCE_MINTS.has(mint);

/**
 * The canonical SOL/USDC pool for `own_fill_candle_ref`: Raydium AMM SOL/USDC, base token SOL, so its
 * USD candles price SOL. Chosen in M0-04 (docs/evidence/coingecko-live.md) and confirmed for M2-04 by
 * the manager on 2026-12-06 (recorded in .dev-refs.md).
 */
export const CANONICAL_SOL_USDC_POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

/** Candle timeframes tried for a reference candle, finest first (`<timeframe>:<aggregate>`). */
export const CANDLE_LADDER = [
  { timeframe: "second:1", seconds: 1 },
  { timeframe: "minute:1", seconds: 60 },
] as const;
