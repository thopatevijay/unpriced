// The wallet's own accounts and balance changes, with native SOL and wSOL folded into one reference
// asset (M2-01). Pure.
//
// wSOL (`So111…112`) is SOL held in a token account. A swap that wraps SOL into a temporary wSOL account,
// trades it and closes the account moves SOL; the wrap and unwrap are bookkeeping. Folding means the
// wallet's SOL change is `lamports of the wallet account + raw wSOL change of its token accounts`, and
// every SOL leg uses the wSOL mint with 9 decimals.
import { str, TOKEN_PROGRAMS, type TxView } from "./instructions";
import type { LedgerTransaction } from "./transaction";
import { txView } from "./instructions";

/** wSOL mint. Folded SOL legs (native lamports and wSOL) use it: same asset, same price. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const SOL_DECIMALS = 9;

export interface OwnerDeltas {
  /** Lamport change of the wallet's own account (0 when the wallet is not an account of the transaction). */
  lamports: bigint;
  /** Raw token change per mint over every token account the wallet owns. */
  tokens: Map<string, { delta: bigint; decimals: number }>;
}

const INIT_ACCOUNT = new Set(["initializeAccount", "initializeAccount2", "initializeAccount3"]);
const ATA_CREATE = new Set(["create", "createIdempotent"]);

/**
 * The wallet's token accounts in this transaction. A balance's `owner` field decides when present.
 * Before Dec 2022 balances carry no owner, so instructions decide: an ATA created for the wallet, an
 * account initialised with the wallet as owner, or an account the wallet signs a transfer, burn or
 * close for. An account whose balance names another owner is never claimed (the wallet may be a delegate).
 */
export function ownerTokenAccounts(view: TxView, owner: string): Set<string> {
  const out = new Set<string>();
  for (const [addr, t] of view.tokens) if (t.owner === owner) out.add(addr);
  const claim = (addr: string | null) => {
    if (addr && addr !== owner && view.tokens.get(addr)?.owner === undefined) out.add(addr);
  };
  for (const ix of view.ixs) {
    const i = ix.info;
    if (ix.program === "spl-associated-token-account" && ATA_CREATE.has(ix.type) && str(i, "wallet") === owner) {
      claim(str(i, "account"));
    } else if (TOKEN_PROGRAMS.has(ix.program) && INIT_ACCOUNT.has(ix.type) && str(i, "owner") === owner) {
      claim(str(i, "account"));
    } else if (TOKEN_PROGRAMS.has(ix.program) && ix.type === "closeAccount" && str(i, "owner") === owner) {
      claim(str(i, "account"));
    }
  }
  for (const m of view.movements) {
    if (m.asset === "token" && m.authority === owner && m.ix.type !== "mintTo") claim(m.source);
  }
  return out;
}

/** The wallet's balance changes in one transaction (unfolded): the ground truth the legs must sum to. */
export function ownerDeltasOf(view: TxView, owner: string): OwnerDeltas {
  const lamports = (view.postLamports.get(owner) ?? 0n) - (view.preLamports.get(owner) ?? 0n);
  const tokens = new Map<string, { delta: bigint; decimals: number }>();
  for (const addr of ownerTokenAccounts(view, owner)) {
    const t = view.tokens.get(addr);
    if (!t) continue;
    const prev = tokens.get(t.mint);
    const delta = (t.post ?? 0n) - (t.pre ?? 0n);
    tokens.set(t.mint, { delta: (prev?.delta ?? 0n) + delta, decimals: t.decimals });
  }
  return { lamports, tokens };
}

/** {@link ownerDeltasOf} straight from a transaction (kept for callers of the M1-03 API). */
export function ownerBalanceDeltas(tx: LedgerTransaction, owner: string): OwnerDeltas {
  if (!tx.meta) return { lamports: 0n, tokens: new Map() };
  return ownerDeltasOf(txView(tx), owner);
}

/** Per-mint change with native SOL and wSOL folded into {@link SOL_MINT}. Zero changes are dropped. */
export function foldedDeltas(d: OwnerDeltas): Map<string, { delta: bigint; decimals: number }> {
  const out = new Map<string, { delta: bigint; decimals: number }>();
  const wsol = d.tokens.get(SOL_MINT)?.delta ?? 0n;
  out.set(SOL_MINT, { delta: d.lamports + wsol, decimals: SOL_DECIMALS });
  for (const [mint, t] of d.tokens) if (mint !== SOL_MINT) out.set(mint, { ...t });
  for (const [mint, t] of out) if (t.delta === 0n) out.delete(mint);
  return out;
}

/** True when the token account holds wSOL: its lamports are rent plus the wrapped amount. */
export function isNative(view: TxView, account: string): boolean {
  return view.tokens.get(account)?.mint === SOL_MINT;
}
