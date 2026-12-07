// Exact rational arithmetic on bigint (M2-04). Prices and amounts never pass through a float: on-chain
// amounts are raw u64 integers, CoinGecko prices are decimal strings, and every ratio stays an exact
// fraction until it is formatted as a decimal string for storage or display.
import { parseRawAmount } from "../amount";
import { parseDecimal as parseDecimalDigits } from "../decimal";

/** A reduced fraction with a positive denominator. */
export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}


function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export function rational(n: bigint, d: bigint = 1n): Rational {
  if (d === 0n) throw new RangeError("rational: zero denominator");
  const sign = d < 0n ? -1n : 1n;
  const g = gcd(n, d) || 1n;
  return { n: (sign * n) / g, d: (sign * d) / g };
}

/** A raw on-chain amount in whole tokens: `raw / 10^decimals`. */
export function fromRaw(raw: string, decimals: number): Rational {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new RangeError(`invalid decimals: ${decimals}`);
  return rational(parseRawAmount(raw), 10n ** BigInt(decimals));
}

/**
 * Parses a plain non-negative decimal string (`"62.15"`, `"0.000012"`) through src/core/decimal.ts;
 * exponents, signs and other forms are refused (prices and amounts are never negative).
 */
export function parseDecimal(text: string): Rational {
  const { digits, scale } = parseDecimalDigits(text);
  return rational(digits, 10n ** BigInt(scale));
}

export const mul = (a: Rational, b: Rational): Rational => rational(a.n * b.n, a.d * b.d);

export const add = (a: Rational, b: Rational): Rational => rational(a.n * b.d + b.n * a.d, a.d * b.d);

export function div(a: Rational, b: Rational): Rational {
  if (b.n === 0n) throw new RangeError("rational: division by zero");
  return rational(a.n * b.d, a.d * b.n);
}

export const cmp = (a: Rational, b: Rational): -1 | 0 | 1 => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};

export const equals = (a: Rational, b: Rational): boolean => a.n === b.n && a.d === b.d;

export const isPositive = (a: Rational): boolean => a.n > 0n;

/** The exact fraction as `"n/d"`, for receipts: nothing is lost. */
export const toFraction = (a: Rational): string => `${a.n}/${a.d}`;

/** Digits of |n| / d scaled by 10^k, rounded half up. */
function scaled(a: Rational, k: number): bigint {
  const n = a.n < 0n ? -a.n : a.n;
  const num = k >= 0 ? n * 10n ** BigInt(k) : n;
  const den = k >= 0 ? a.d : a.d * 10n ** BigInt(-k);
  return (2n * num + den) / (2n * den);
}

/**
 * A decimal string with `significant` significant digits, rounded half up, trailing zeros trimmed and
 * no exponent. Deterministic: the same rational always gives the same string.
 */
export function toDecimal(a: Rational, significant = 30): string {
  if (!Number.isInteger(significant) || significant < 1) throw new RangeError(`invalid significant digits: ${significant}`);
  if (a.n === 0n) return "0";
  const n = a.n < 0n ? -a.n : a.n;
  // Integer digits of |a| (0 when |a| < 1), then how far to shift so `significant` digits stay.
  let magnitude = (n / a.d).toString().length;
  if (n < a.d) {
    let probe = n * 10n;
    magnitude = 0;
    while (probe < a.d) {
      probe *= 10n;
      magnitude -= 1;
    }
  }
  let k = significant - magnitude;
  let digits = scaled(a, k);
  if (digits.toString().length > significant) {
    k -= 1;
    digits = scaled(a, k);
  }
  return withPoint(digits.toString(), k, a.n < 0n);
}

function withPoint(digits: string, k: number, negative: boolean): string {
  let text: string;
  if (k <= 0) text = `${digits}${"0".repeat(-k)}`;
  else {
    const padded = digits.padStart(k + 1, "0");
    const int = padded.slice(0, padded.length - k);
    const frac = padded.slice(padded.length - k).replace(/0+$/, "");
    text = frac ? `${int}.${frac}` : int;
  }
  return negative ? `-${text}` : text;
}
