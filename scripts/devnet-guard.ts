// The devnet guard of scripts/devnet-close-proof.ts (M4-03): the proof signs with a test keypair, so it must never
// run anywhere but devnet. The RPC's genesis hash is checked FIRST, before the keypair is read or anything is built;
// any other cluster (or an RPC that cannot answer) refuses with a message naming devnet.

/** Devnet's genesis hash (`solana genesis-hash --url devnet`). */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export class NotDevnetError extends Error {
  override name = "NotDevnetError";
}

/** Resolves when `getGenesisHash()` returns devnet's hash; throws NotDevnetError otherwise. */
export async function assertDevnet(getGenesisHash: () => Promise<string>, rpcUrl: string): Promise<void> {
  let hash: string;
  try {
    hash = await getGenesisHash();
  } catch (error) {
    throw new NotDevnetError(`refusing to run: could not read the genesis hash of ${safeUrl(rpcUrl)} to confirm it is devnet (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
  }
  if (hash !== DEVNET_GENESIS_HASH) {
    throw new NotDevnetError(`refusing to run: ${safeUrl(rpcUrl)} is not devnet (genesis hash ${hash}, devnet is ${DEVNET_GENESIS_HASH}). This proof runs on devnet only.`);
  }
}

/** The RPC URL without its query string (an api-key never reaches a log). */
export function safeUrl(rpcUrl: string): string {
  try {
    const u = new URL(rpcUrl);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "<invalid url>";
  }
}
