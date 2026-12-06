// Independent ground truth for the netting invariant: the wallet's balance changes in one transaction,
// straight from the raw pre/post balances, with native SOL and wSOL folded into one reference asset
// (M2-01: the ledger stores both as wSOL-mint legs).
//
// A token balance names its owner, except before Dec 2022 where the field is absent. For those the
// helper accepts an account as the wallet's when an instruction says so: an ATA created for the wallet,
// an account initialised for it, or one it signs a transfer or close for. Written separately from
// src/core/ledger/wsol.ts on purpose.
import type { GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import type { Leg } from "@/core/ledger/types";

export const SOL_MINT = "So11111111111111111111111111111111111111112";

type Ix = { parsed?: { type?: string; info?: Record<string, unknown> } };

function instructions(tx: GtfaFullItem): Ix[] {
  const inner = (tx.meta?.innerInstructions ?? []).flatMap((g) => (g as { instructions?: Ix[] }).instructions ?? []);
  return [...(tx.transaction.message.instructions as Ix[]), ...inner];
}

function claimedByInstruction(tx: GtfaFullItem, owner: string): Set<string> {
  const out = new Set<string>();
  for (const ix of instructions(tx)) {
    const info = ix.parsed?.info ?? {};
    const who = info.wallet ?? info.owner ?? info.authority;
    const account = info.account ?? (info.authority === owner ? info.source : undefined);
    if (who === owner && typeof account === "string") out.add(account);
  }
  return out;
}

export function ownerTruth(tx: GtfaFullItem, owner: string): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const add = (k: string, v: bigint) => out.set(k, (out.get(k) ?? 0n) + v);
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  keys.forEach((k, i) => {
    if (k === owner && tx.meta) add(SOL_MINT, BigInt(tx.meta.postBalances[i] ?? 0) - BigInt(tx.meta.preBalances[i] ?? 0));
  });
  const claimed = claimedByInstruction(tx, owner);
  const mine = (b: { owner?: string | undefined; accountIndex: number }) =>
    b.owner === undefined ? claimed.has(keys[b.accountIndex] ?? "") : b.owner === owner;
  for (const b of tx.meta?.preTokenBalances ?? []) if (mine(b)) add(b.mint, -BigInt(b.uiTokenAmount.amount));
  for (const b of tx.meta?.postTokenBalances ?? []) if (mine(b)) add(b.mint, BigInt(b.uiTokenAmount.amount));
  for (const [k, v] of out) if (v === 0n) out.delete(k);
  return out;
}

/** Signed sums of the events' legs per mint (every role), keyed like {@link ownerTruth}. */
export function legTotals(events: readonly { legs: readonly Leg[] }[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const e of events) {
    for (const l of e.legs) {
      const signed = l.direction === "in" ? BigInt(l.rawAmount) : -BigInt(l.rawAmount);
      out.set(l.mint, (out.get(l.mint) ?? 0n) + signed);
    }
  }
  for (const [k, v] of out) if (v === 0n) out.delete(k);
  return out;
}
