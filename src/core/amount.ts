// Pure domain helper: no framework, SDK or I/O (ADR 0001). Amounts are raw u64 strings plus
// decimals and stay exact until display.

const U64_MAX = 18_446_744_073_709_551_615n;

/** Parses a raw on-chain amount (base-10 u64 string) without going through a float. */
export function parseRawAmount(raw: string): bigint {
  if (!/^\d+$/.test(raw)) throw new RangeError(`not a raw u64 amount: ${JSON.stringify(raw)}`);
  const value = BigInt(raw);
  if (value > U64_MAX) throw new RangeError(`amount exceeds u64: ${raw}`);
  return value;
}

/** Formats a raw amount with `decimals` as an exact decimal string, trailing zeros trimmed. */
export function formatRawAmount(raw: string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new RangeError(`invalid decimals: ${decimals}`);
  }
  const digits = parseRawAmount(raw).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
