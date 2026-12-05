// Independent ground truth for the netting invariant: the wallet's balance changes in one transaction,
// straight from the raw pre/post balances. Native lamports are keyed NATIVE (the ledger stores them as a
// wSOL-mint leg flagged by `notes.nativeSolLeg`).
import type { GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import type { Leg } from "@/core/ledger/types";

export const NATIVE = "native-lamports";

export function ownerTruth(tx: GtfaFullItem, owner: string): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const add = (k: string, v: bigint) => out.set(k, (out.get(k) ?? 0n) + v);
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  keys.forEach((k, i) => {
    if (k === owner && tx.meta) add(NATIVE, BigInt(tx.meta.postBalances[i] ?? 0) - BigInt(tx.meta.preBalances[i] ?? 0));
  });
  for (const b of tx.meta?.preTokenBalances ?? []) if (b.owner === owner) add(b.mint, -BigInt(b.uiTokenAmount.amount));
  for (const b of tx.meta?.postTokenBalances ?? []) if (b.owner === owner) add(b.mint, BigInt(b.uiTokenAmount.amount));
  for (const [k, v] of out) if (v === 0n) out.delete(k);
  return out;
}

/** Signed sums of an event's legs, keyed like {@link ownerTruth}. */
export function legTotals(events: readonly { notes: Record<string, unknown> | null; legs: readonly Leg[] }[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const e of events) {
    const native = (e.notes as { nativeSolLeg?: number } | null)?.nativeSolLeg;
    for (const l of e.legs) {
      const key = l.n === native ? NATIVE : l.mint;
      const signed = l.direction === "in" ? BigInt(l.rawAmount) : -BigInt(l.rawAmount);
      out.set(key, (out.get(key) ?? 0n) + signed);
    }
  }
  return out;
}
