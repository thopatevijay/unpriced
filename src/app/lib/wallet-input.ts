// Client-side wallet check for the start form (docs/design/screens/start.md). It only catches typos early;
// POST /api/scans stays authoritative (it decodes the base58 to exactly 32 bytes). Kept free of zod so the
// start page's bundle stays small (LCP budget 1.5 s).

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** Trims spaces and a `solana:` URI prefix (and any `?query`), as pasted from a wallet app. */
export function normaliseWalletInput(input: string): string {
  let value = input.replace(/\s+/g, "");
  if (/^solana:/i.test(value)) value = value.slice("solana:".length);
  const q = value.indexOf("?");
  return q >= 0 ? value.slice(0, q) : value;
}

export type WalletCheck = { ok: true } | { ok: false; reason: "invalidAddress" } | { ok: false; reason: "invalidCharacter"; char: string };

/** Base58 alphabet and 32 to 44 characters. */
export function checkWallet(value: string): WalletCheck {
  const bad = [...value].find((c) => !BASE58.test(c));
  if (bad !== undefined) return { ok: false, reason: "invalidCharacter", char: bad };
  if (value.length < 32 || value.length > 44) return { ok: false, reason: "invalidAddress" };
  return { ok: true };
}
