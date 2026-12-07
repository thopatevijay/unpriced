// Shape tags for the ground-truth manifest (M2-08): why a swap is in the set. From the raw transaction.
import { JITO_TIP_ACCOUNTS } from "@/core/ledger/tip-accounts";
import type { RawTx } from "./dataset";
import { NATIVE_MINT, onChainSwap } from "./truth";

const STABLES = new Set(["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const PUMP_FUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMP_SWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EHFLC1PE2Bp7HcAHZz";

export const SWAP_SHAPES = [
  "sol-token", "token-usdc", "token-token", "sol-usdc", "pumpfun-bonding-curve", "pumpswap", "jito-tip",
  "non-pool-fee", "sponsored-fee-payer", "token-2022", "truth-unavailable",
] as const;
export type SwapShape = (typeof SWAP_SHAPES)[number];

function programs(tx: RawTx): Set<string> {
  const ixs = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)];
  return new Set(ixs.map((ix) => ix.programId ?? ""));
}

export function swapShapes(tx: RawTx, wallet: string): SwapShape[] {
  const tags = new Set<SwapShape>();
  const t = onChainSwap(tx, wallet);
  if (t.ok) {
    const mints = [t.swap.sent.mint, t.swap.received.mint];
    const sol = mints.includes(NATIVE_MINT);
    const stable = mints.some((m) => STABLES.has(m));
    tags.add(sol && stable ? "sol-usdc" : sol ? "sol-token" : stable ? "token-usdc" : "token-token");
    if (t.swap.toNonPool.length > 0) tags.add("non-pool-fee");
  } else {
    tags.add("truth-unavailable");
  }
  const progs = programs(tx);
  if (progs.has(PUMP_FUN)) tags.add("pumpfun-bonding-curve");
  if (progs.has(PUMP_SWAP)) tags.add("pumpswap");
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  if (keys.some((k) => JITO_TIP_ACCOUNTS.has(k))) tags.add("jito-tip");
  if (keys[0] !== wallet) tags.add("sponsored-fee-payer");
  const balances = [...(tx.meta?.preTokenBalances ?? []), ...(tx.meta?.postTokenBalances ?? [])];
  if (balances.some((b) => b.programId === TOKEN_2022)) tags.add("token-2022");
  return SWAP_SHAPES.filter((s) => tags.has(s));
}
