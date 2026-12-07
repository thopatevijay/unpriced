// Hourly USD → fiat conversion (M2-03, ADR 0005). Pure: no framework, SDK or I/O (ADR 0001).
// Prices are stored in USD; fiat is applied when results are read, from one global hourly table
// (`fx_hourly`). The ratio for an hour is solana_<fiat>(hour) / solana_usd(hour), both taken from the
// same CoinGecko hourly point. Arithmetic is decimal-exact (bigint), never float.
import { formatScaled, mulDecimal, parseDecimal } from "../decimal";
import type { Fiat } from "./currencies";

/** Shown with every fiat value the API returns. */
export const FX_LABEL = "FX: hourly, CoinGecko";

export const HOUR_MS = 3_600_000;
/** A rate applies to timestamps up to 2 h after its hour; past that the value is an `fx_gap`. */
export const FX_MAX_AGE_MS = 2 * HOUR_MS;
/** `market_chart/range` with `interval=hourly` serves at most 100 days per request. */
export const FX_CHUNK_MAX_MS = 100 * 24 * HOUR_MS;
/** A stored hour older than this is final and never rewritten (CoinGecko revises up to 2 days). */
export const FX_IMMUTABLE_AFTER_MS = 3 * 24 * HOUR_MS;
/** Fractional digits kept on a stored ratio. */
export const FX_RATIO_SCALE = 18;

export interface FxRate {
  hour: Date;
  /** Decimal string: fiat units per 1 USD. */
  usdToFiat: string;
}

export interface PricePointLike {
  ts: Date;
  /** Decimal string, no exponent. */
  value: string;
}

export type FiatValue =
  | { ok: true; fiat: Fiat; value: string; rateHour: Date | null }
  | { ok: false; code: "fx_gap"; fiat: Fiat; usd: string };

// Exact decimal helpers live in src/core/decimal.ts (shared with M2-09); FX values are never negative.
export { mulDecimal };

/** a ÷ b to `scale` fractional digits, rounded half up (non-negative decimals). */
export function divDecimal(a: string, b: string, scale = FX_RATIO_SCALE): string {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (y.digits === 0n) throw new RangeError("divDecimal: division by zero");
  // a/b = (x / 10^xs) / (y / 10^ys); scaled by 10^(scale+1) for one rounding digit.
  const num = x.digits * 10n ** BigInt(y.scale + scale + 1);
  const den = y.digits * 10n ** BigInt(x.scale);
  return formatScaled((num / den + 5n) / 10n, scale);
}

/** The start of the hour containing `ts` (integer arithmetic on the timestamp, no float math). */
export function floorHour(ts: Date): Date {
  const ms = ts.getTime();
  return new Date(ms - (((ms % HOUR_MS) + HOUR_MS) % HOUR_MS));
}

/** Every hour from `from` to `to`, both floored and inclusive. */
export function hoursBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let t = floorHour(from).getTime(); t <= floorHour(to).getTime(); t += HOUR_MS) out.push(new Date(t));
  return out;
}

/**
 * Hourly ratios from two series of the same coin (one in USD, one in the fiat). Points pair on their
 * exact timestamp, so both sides are the same hourly point; the first pair in an hour wins. A point
 * with no partner, or a zero USD price, yields no rate (a gap, never filled).
 */
export function fxRatios(usd: readonly PricePointLike[], fiat: readonly PricePointLike[]): FxRate[] {
  const usdAt = new Map(usd.map((p) => [p.ts.getTime(), p.value]));
  const byHour = new Map<number, FxRate>();
  for (const p of [...fiat].sort((a, b) => a.ts.getTime() - b.ts.getTime())) {
    const u = usdAt.get(p.ts.getTime());
    if (u === undefined || parseDecimal(u).digits === 0n) continue;
    const hour = floorHour(p.ts);
    if (!byHour.has(hour.getTime())) byHour.set(hour.getTime(), { hour, usdToFiat: divDecimal(p.value, u) });
  }
  return [...byHour.values()];
}

/** The rate at or before `ts`, at most 2 h old; null is an FX gap. */
export function lookupFx(rates: readonly FxRate[], ts: Date): FxRate | null {
  let best: FxRate | null = null;
  for (const r of rates) {
    const age = ts.getTime() - r.hour.getTime();
    if (age < 0 || age > FX_MAX_AGE_MS) continue;
    if (!best || r.hour.getTime() > best.hour.getTime()) best = r;
  }
  return best;
}

/** Converts a USD amount at `ts` into `fiat`. USD needs no rate; any other fiat without one is `fx_gap`. */
export function toFiat(usdAmount: string, fiat: Fiat, ts: Date, rates: readonly FxRate[]): FiatValue {
  if (fiat === "usd") return { ok: true, fiat, value: mulDecimal(usdAmount, "1"), rateHour: null };
  const rate = lookupFx(rates, ts);
  if (!rate) return { ok: false, code: "fx_gap", fiat, usd: usdAmount };
  return { ok: true, fiat, value: mulDecimal(usdAmount, rate.usdToFiat), rateHour: rate.hour };
}

export interface FxChunk {
  from: Date;
  to: Date;
}

/**
 * Groups missing hours into request windows of at most 100 days: a window starts at the first missing
 * hour not yet covered and ends at the last missing hour within 100 days of it.
 */
export function planFxChunks(missing: readonly Date[]): FxChunk[] {
  const hours = [...new Set(missing.map((d) => floorHour(d).getTime()))].sort((a, b) => a - b);
  const chunks: FxChunk[] = [];
  let start: number | undefined;
  let last = 0;
  for (const h of hours) {
    if (start !== undefined && h - start < FX_CHUNK_MAX_MS) {
      last = h;
      continue;
    }
    if (start !== undefined) chunks.push({ from: new Date(start), to: new Date(last) });
    start = h;
    last = h;
  }
  if (start !== undefined) chunks.push({ from: new Date(start), to: new Date(last) });
  return chunks;
}
