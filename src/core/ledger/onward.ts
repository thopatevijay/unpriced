// Onward transfers (M4-10, BL-01 7468485849). Pure.
//
// A wallet can swap and then, later in the same transaction, send some of what it received to someone else
// (a SOL→USDC swap whose USDC is then paid on to another holder). Netted per asset, that send shrinks the
// swap's trade leg to the difference. This module finds such sends so the normaliser can report the swap's
// real fill and the send as its own `transfer_out` event.
//
// An onward transfer is a movement that:
//   - debits the wallet (a System transfer of its SOL, or an SPL Token / Token-2022 transfer from one of its
//     token accounts) into an account the wallet does not own, did not create here, and that is not a Jito
//     tip account;
//   - is not a platform fee (roles.ts runs first and keeps its legs) and does not go to the swap's pool;
//   - sits in a top-level instruction AFTER every instruction that paid the wallet anything (the route).
//     A send inside a route instruction (a hop, a fee, or a deposit that mints the wallet something in
//     return) is part of that exchange and keeps today's netting;
//   - moves an asset the route paid the wallet (wSOL folded into SOL).
// Wrapping and unwrapping SOL never qualifies: a wrap moves SOL into the wallet's own wSOL account, and an
// unwrap is a closeAccount, not a transfer.
import type { Movement, TxView } from "./instructions";
import { assetOf, holderOf, poolHolders, type FeeScope } from "./roles";
import { JITO_TIP_ACCOUNTS } from "./tip-accounts";

export interface OnwardTransfer {
  /** Index of the top-level instruction the transfer runs in (or is): the transfer_out event's ixIndex. */
  outer: number;
  /** Asset, wSOL folded into SOL. */
  mint: string;
  amount: bigint;
}

const walletSide = (s: FeeScope, account: string | null): boolean =>
  account !== null && (account === s.owner || s.ownerAccounts.has(account));

const debitsWallet = (s: FeeScope, m: Movement): boolean =>
  m.asset === "sol" ? m.source === s.owner : m.source !== null && s.ownerAccounts.has(m.source);

/** The route: movements that paid the wallet from outside it (transfers in and mints). */
function payouts(s: FeeScope, view: TxView): Movement[] {
  return view.movements.filter((m) => walletSide(s, m.destination) && !walletSide(s, m.source));
}

/**
 * The wallet's onward transfers in a swap, in instruction order. `platform` are the movements roles.ts took
 * as platform fees; they keep that role.
 */
export function onwardTransfers(view: TxView, s: FeeScope, platform: ReadonlySet<Movement>): OnwardTransfer[] {
  const route = payouts(s, view);
  if (route.length === 0) return [];
  const lastRoute = Math.max(...route.map((m) => m.ix.outer));
  const received = new Set(route.map((m) => assetOf(view, m)).filter((a): a is string => a !== null));
  const pool = poolHolders(view, s.owner, s.ownerAccounts);
  const out: OnwardTransfer[] = [];
  for (const m of view.movements) {
    const to = m.destination;
    if (m.ix.outer <= lastRoute || platform.has(m) || !debitsWallet(s, m) || to === null) continue;
    if (walletSide(s, to) || s.created.has(to) || (m.asset === "sol" && JITO_TIP_ACCOUNTS.has(to))) continue;
    const holder = holderOf(view, to);
    const mint = assetOf(view, m);
    if (holder === s.owner || pool.has(holder) || mint === null || !received.has(mint)) continue;
    out.push({ outer: m.ix.outer, mint, amount: m.amount });
  }
  return out;
}
