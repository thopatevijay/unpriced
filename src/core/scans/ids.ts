// Scan ids and the server-derived dedupe key (ADR 0009). Uses the Web Crypto global, which every
// runtime here provides (Node 24, Workflow steps, browsers); no import, no I/O.

// Crockford base32, lower-case: no i, l, o, u, so an id survives being read aloud or retyped.
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Random bytes in an id: 20 bytes = 160 bits, above the 128 bits M4-04 requires. */
export const SCAN_ID_RANDOM_BYTES = 20;
/** 160 bits / 5 bits per character. */
export const SCAN_ID_LENGTH = 32;
export const SCAN_ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{32}$/;

/** Encodes bytes as base32 (5 bits per character, MSB first, last group zero-padded). */
export function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * A new unguessable scan id: 160 bits from the CSPRNG and nothing else (no timestamp, no counter), so
 * consecutive ids share no predictable prefix or suffix.
 */
export function newScanId(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  return base32(random(new Uint8Array(SCAN_ID_RANDOM_BYTES)));
}

export function isScanId(value: string): boolean {
  return SCAN_ID_PATTERN.test(value);
}

/** `YYYY-MM-DD` of `now` in UTC. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Server-derived dedupe key: sha256(wallet + matched-row hash + UTC day). The matched-row hash is empty
 * until M3-05 supplies the Koinly rows' hash. Newline-separated so no two inputs can run together.
 */
export function scanDedupeKey(wallet: string, matchedRowHash: string, now: Date): Promise<string> {
  return sha256Hex(`${wallet}\n${matchedRowHash}\n${utcDay(now)}`);
}
