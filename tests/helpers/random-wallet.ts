import { randomBytes } from "node:crypto";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * A random valid Solana address: base58 of 32 random bytes, each leading zero byte written as '1'. Encoding the
 * bytes as one number drops leading zero bytes, so about 1 in 256 such strings decoded to 31 bytes and the API
 * answered 400 invalid_wallet: the flaky DB tests of BL-01 7509301590.
 */
export function randomWallet(): string {
  const bytes = randomBytes(32);
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}
