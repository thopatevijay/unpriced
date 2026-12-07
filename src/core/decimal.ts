// Exact decimal rationals (M2-09). Pure: no framework, SDK or I/O (ADR 0001). A decimal string such as a
// Token-2022 multiplier ("1.0029181453141018") or a USD price is held as `digits / 10^scale` with bigint
// digits, so amounts stay exact until display. Exponent notation is rejected, never guessed.

export interface DecimalRational {
  /** The value without its decimal point: 1.25 -> 125n. */
  digits: bigint;
  /** Places after the decimal point: 1.25 -> 2. */
  scale: number;
}

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** Parses a non-negative plain decimal string exactly. */
export function parseDecimal(value: string): DecimalRational {
  const match = DECIMAL.exec(value);
  if (!match) throw new RangeError(`not a plain non-negative decimal: ${JSON.stringify(value)}`);
  const fraction = match[2] ?? "";
  return { digits: BigInt(`${match[1]}${fraction}`), scale: fraction.length };
}

/** Formats `digits / 10^scale` as a decimal string, trailing zeros trimmed. */
export function formatScaled(digits: bigint, scale: number): string {
  if (digits < 0n) throw new RangeError("negative decimal");
  const padded = digits.toString().padStart(scale + 1, "0");
  const whole = padded.slice(0, padded.length - scale);
  const fraction = padded.slice(padded.length - scale).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** The canonical form of a decimal string: "8.0" -> "8", "01.50" -> "1.5". */
export function canonicalDecimal(value: string): string {
  const d = parseDecimal(value);
  return formatScaled(d.digits, d.scale);
}

/** Exact product of two decimal strings. */
export function mulDecimal(a: string, b: string): string {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  return formatScaled(x.digits * y.digits, x.scale + y.scale);
}

/** Both values on one scale: their digits as bigints and the common scale. */
function aligned(a: string, b: string): { l: bigint; r: bigint; scale: number } {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  const scale = Math.max(x.scale, y.scale);
  return { l: x.digits * 10n ** BigInt(scale - x.scale), r: y.digits * 10n ** BigInt(scale - y.scale), scale };
}

/** -1, 0 or 1, exactly (non-negative plain decimals). */
export function compareDecimal(a: string, b: string): number {
  const { l, r } = aligned(a, b);
  return l < r ? -1 : l > r ? 1 : 0;
}

/** A non-negative decimal string rounded half up to at most `places` fractional digits, trailing zeros trimmed. */
export function roundDecimal(value: string, places: number): string {
  const d = parseDecimal(value);
  if (d.scale <= places) return formatScaled(d.digits, d.scale);
  const drop = 10n ** BigInt(d.scale - places);
  return formatScaled((d.digits + drop / 2n) / drop, places);
}

/** Exact sum of two non-negative decimal strings. */
export function addDecimal(a: string, b: string): string {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  const scale = Math.max(x.scale, y.scale);
  return formatScaled(x.digits * 10n ** BigInt(scale - x.scale) + y.digits * 10n ** BigInt(scale - y.scale), scale);
}
