// Ledger normaliser, MINIMAL version (M1-03). Pure: one wallet transaction in, its events out.
// One event per transaction, with one leg per non-zero owner balance change:
//   - native SOL: postBalances − preBalances at the wallet's account index (lamports, fee included);
//   - tokens: owner-filtered pre/postTokenBalances, summed per mint, raw `uiTokenAmount.amount` as bigint.
// Kinds: `failed_tx` (meta.err set), `swap` (something out and something in), `transfer_in`, `transfer_out`.
// M2-01 replaces the rule set (fee/tip/rent legs, wSOL netting, non-signer fills, spam) behind the SAME
// signature, and keeps the netting invariant: the legs of a transaction sum to `ownerBalanceDeltas`.
import type { EventKind, Leg, WalletEvent } from "./types";

/** wSOL mint. Native SOL legs use it too (same price); `notes.nativeSolLeg` says which leg is lamports. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const SOL_DECIMALS = 9;

/** The fields of a gTFA `full` item (jsonParsed or json encoding) that the normaliser reads. */
export interface LedgerTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string | undefined;
  uiTokenAmount: { amount: string; decimals: number };
}

export interface LedgerTransaction {
  slot: number;
  blockTime?: number | null | undefined;
  meta: {
    err: unknown;
    preBalances: readonly number[];
    postBalances: readonly number[];
    preTokenBalances?: readonly LedgerTokenBalance[] | undefined;
    postTokenBalances?: readonly LedgerTokenBalance[] | undefined;
  } | null;
  transaction: {
    signatures: readonly string[];
    message: { accountKeys: readonly (string | { pubkey: string })[] };
  };
}

export interface OwnerDeltas {
  /** Lamport change of the wallet's own account (0 when the wallet is not an account of the transaction). */
  lamports: bigint;
  /** Raw token change per mint over every token account the wallet owns. */
  tokens: Map<string, { delta: bigint; decimals: number }>;
}

export class NormaliseError extends Error {
  override name = "NormaliseError";
}

const keyOf = (k: string | { pubkey: string }): string => (typeof k === "string" ? k : k.pubkey);

/** The wallet's balance changes in one transaction: the ground truth the legs must sum to. */
export function ownerBalanceDeltas(tx: LedgerTransaction, owner: string): OwnerDeltas {
  const meta = tx.meta;
  const tokens = new Map<string, { delta: bigint; decimals: number }>();
  if (!meta) return { lamports: 0n, tokens };

  let lamports = 0n;
  tx.transaction.message.accountKeys.forEach((k, i) => {
    if (keyOf(k) !== owner) return;
    lamports += BigInt(meta.postBalances[i] ?? 0) - BigInt(meta.preBalances[i] ?? 0);
  });

  const add = (balances: readonly LedgerTokenBalance[] | undefined, sign: 1n | -1n) => {
    for (const b of balances ?? []) {
      if (b.owner !== owner) continue;
      const prev = tokens.get(b.mint);
      const amount = BigInt(b.uiTokenAmount.amount) * sign;
      tokens.set(b.mint, { delta: (prev?.delta ?? 0n) + amount, decimals: b.uiTokenAmount.decimals });
    }
  };
  add(meta.preTokenBalances, -1n);
  add(meta.postTokenBalances, 1n);
  return { lamports, tokens };
}

function legsFrom(deltas: OwnerDeltas): { legs: Leg[]; nativeSolLeg: number | null } {
  const legs: Leg[] = [];
  const push = (mint: string, delta: bigint, decimals: number) =>
    legs.push({
      n: legs.length,
      mint,
      rawAmount: (delta < 0n ? -delta : delta).toString(),
      decimals,
      direction: delta < 0n ? "out" : "in",
      uiMultiplier: null,
      role: "trade",
    });
  let nativeSolLeg: number | null = null;
  if (deltas.lamports !== 0n) {
    nativeSolLeg = legs.length;
    push(SOL_MINT, deltas.lamports, SOL_DECIMALS);
  }
  const mints = [...deltas.tokens.keys()].sort();
  for (const mint of mints) {
    const t = deltas.tokens.get(mint);
    if (t && t.delta !== 0n) push(mint, t.delta, t.decimals);
  }
  return { legs, nativeSolLeg };
}

function kindOf(failed: boolean, legs: readonly Leg[]): EventKind {
  if (failed) return "failed_tx";
  const outs = legs.some((l) => l.direction === "out");
  const ins = legs.some((l) => l.direction === "in");
  if (outs && ins) return "swap";
  return ins ? "transfer_in" : "transfer_out";
}

/** Normalises one transaction of `owner`'s history into its events (one, in this minimal version). */
export function normalise(tx: LedgerTransaction, owner: string): WalletEvent[] {
  const signature = tx.transaction.signatures[0];
  if (!signature) throw new NormaliseError("transaction has no signature");
  if (tx.blockTime === null || tx.blockTime === undefined) {
    throw new NormaliseError(`transaction ${signature} has no blockTime`);
  }
  const { legs, nativeSolLeg } = legsFrom(ownerBalanceDeltas(tx, owner));
  return [
    {
      signature,
      ixIndex: 0,
      slot: tx.slot,
      blockTime: new Date(tx.blockTime * 1000),
      kind: kindOf(tx.meta?.err !== null && tx.meta?.err !== undefined, legs),
      notes: nativeSolLeg === null ? null : { nativeSolLeg },
      legs,
    },
  ];
}
