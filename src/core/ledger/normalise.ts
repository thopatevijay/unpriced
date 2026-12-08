// Ledger normaliser (M2-01, replacing the M1-03 minimal version behind the same signature). Pure:
// one wallet transaction in, its events out. Amounts are bigint throughout and leave as u64 strings.
//
// The main event of a transaction has ixIndex 0. Its legs, per asset with native SOL and wSOL folded (wsol.ts):
//   fee, tip, rent and platform_fee legs (roles.ts), then the TRADE legs: whatever is left of the
//   wallet's balance change per asset, plus what the wallet sent on after a swap (below). So for every
//   transaction the legs of ALL its events sum exactly to the wallet's observed balance change, fee and
//   rent included (the netting invariant), and a trade leg never carries a fee, tip, rent or platform fee.
// Onward transfers (M4-10, onward.ts): in a swap, a later send of an asset the route paid the wallet to
//   someone else is its own `transfer_out` event, ixIndex = the top-level instruction it runs in, one `out`
//   trade leg per asset; the swap's trade leg for that asset is then the route's real fill.
// Kinds:
//   failed_tx      meta.err set: only the fee leg (none when someone else paid).
//   swap           trade legs out and in. More than 2 traded assets: notes.multi_asset (M2-05 → needs_review).
//   spam           inbound only, every token received matches the spam rule (spam.ts).
//   airdrop_like   inbound tokens only, unsigned, and minted to the wallet or into an account the sender
//                  created for it.
//   transfer_in / transfer_out   the remaining one-directional trades (an event with no legs at all is
//                  transfer_in when unsigned, transfer_out when signed).
//   rent_deposit / close / rent_refund / tip / fee   no trade legs: named after the largest remaining role
//                  (close when the wallet closed the account itself, rent_refund when someone else did).
// Notes: multi_asset, transfer_fee (Token-2022 amount withheld on receipt; the leg holds what arrived),
// unsolicited (unsigned receipts of mints not held before; M2-05 may turn them into spam on no market).
import { TOKEN_2022_PROGRAM_ID, txView, type TxView } from "./instructions";
import { onwardTransfers, type OnwardTransfer } from "./onward";
import { feePaid, platformFees, rentOf, tipsPaid, type Rent } from "./roles";
import { isSpamReceipt, isUnsolicited, type InboundReceipt, type NormaliseContext } from "./spam";
import type { LedgerTransaction } from "./transaction";
import type { EventKind, Leg, LegDirection, LegRole, WalletEvent } from "./types";
import { foldedDeltas, ownerDeltasOf, ownerTokenAccounts, SOL_DECIMALS, SOL_MINT } from "./wsol";

export { ownerBalanceDeltas, SOL_DECIMALS, SOL_MINT, type OwnerDeltas } from "./wsol";
export type { LedgerTokenBalance, LedgerTransaction } from "./transaction";
export type { NormaliseContext, TokenMeta } from "./spam";

export class NormaliseError extends Error {
  override name = "NormaliseError";
}

interface Draft {
  mint: string;
  amount: bigint;
  direction: LegDirection;
  role: LegRole;
}

interface Scope {
  view: TxView;
  owner: string;
  ownerAccounts: Set<string>;
  signed: boolean;
  ctx: NormaliseContext | undefined;
}

const byAsset = (a: string, b: string): number => (a === SOL_MINT ? -1 : b === SOL_MINT ? 1 : a < b ? -1 : a > b ? 1 : 0);

function decimalsOf(view: TxView, mint: string): number {
  if (mint === SOL_MINT) return SOL_DECIMALS;
  for (const t of view.tokens.values()) if (t.mint === mint) return t.decimals;
  for (const ix of view.ixs) {
    const ta = ix.info.tokenAmount;
    if (ix.info.mint === mint && typeof ta === "object" && ta !== null && "decimals" in ta && typeof ta.decimals === "number") {
      return ta.decimals;
    }
  }
  return 0;
}

/** Signed per-asset amounts → one draft leg each (zero dropped), assets in a stable order. */
function draftsOf(amounts: ReadonlyMap<string, bigint>, role: LegRole, flip = false): Draft[] {
  return [...amounts.keys()].sort(byAsset).flatMap((mint) => {
    const v = (amounts.get(mint) ?? 0n) * (flip ? -1n : 1n);
    if (v === 0n) return [];
    return [{ mint, amount: v < 0n ? -v : v, direction: v < 0n ? "out" : "in", role } satisfies Draft];
  });
}

function solDraft(amount: bigint, direction: LegDirection, role: LegRole): Draft[] {
  return amount > 0n ? [{ mint: SOL_MINT, amount, direction, role }] : [];
}

/** Trade change per asset before platform fees: the wallet's change with fee, tips and rent added back. */
function residualOf(s: Scope, fee: bigint, tips: bigint, rent: Rent): Map<string, bigint> {
  const r = new Map<string, bigint>();
  for (const [mint, t] of foldedDeltas(ownerDeltasOf(s.view, s.owner))) r.set(mint, t.delta);
  r.set(SOL_MINT, (r.get(SOL_MINT) ?? 0n) + fee + tips + rent.deposit - rent.refund);
  for (const [mint, v] of r) if (v === 0n) r.delete(mint);
  return r;
}

const isSwapShape = (r: ReadonlyMap<string, bigint>): boolean => {
  const v = [...r.values()];
  return v.some((x) => x > 0n) && v.some((x) => x < 0n);
};

interface Drafted {
  drafts: Draft[];
  rent: Rent;
  tips: bigint;
  onward: OnwardTransfer[];
}

function legDrafts(s: Scope, fee: bigint): Drafted {
  const tips = tipsPaid(s.view, s.owner);
  const rent = rentOf(s.view, s.owner, fee);
  const residual = residualOf(s, fee, tips, rent);
  let platform = new Map<string, bigint>();
  let onward: OnwardTransfer[] = [];
  if (isSwapShape(residual)) {
    const scope = { owner: s.owner, ownerAccounts: s.ownerAccounts, created: rent.created };
    const fees = platformFees(s.view, scope, residual);
    platform = fees.fees;
    onward = onwardTransfers(s.view, scope, fees.moves);
    for (const [mint, v] of platform) residual.set(mint, (residual.get(mint) ?? 0n) + v);
    for (const t of onward) residual.set(t.mint, (residual.get(t.mint) ?? 0n) + t.amount);
  }
  const drafts = [
    ...draftsOf(residual, "trade"),
    ...draftsOf(platform, "platform_fee", true),
    ...solDraft(tips, "out", "tip"),
    ...solDraft(fee, "out", "fee"),
    ...solDraft(rent.deposit, "out", "rent"),
    ...solDraft(rent.refund, "in", "rent"),
  ];
  return { drafts, rent, tips, onward };
}

function toLegs(view: TxView, drafts: readonly Draft[]): Leg[] {
  return drafts.map((d, n) => ({
    n,
    mint: d.mint,
    rawAmount: d.amount.toString(),
    decimals: decimalsOf(view, d.mint),
    direction: d.direction,
    uiMultiplier: null,
    role: d.role,
  }));
}

/** Raw amount withheld by Token-2022 transfer fees on what the wallet received, per mint. */
function transferFeesWithheld(s: Scope): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const account of s.ownerAccounts) {
    const t = s.view.tokens.get(account);
    if (!t) continue;
    let flow = 0n;
    let viaToken2022 = t.programId === TOKEN_2022_PROGRAM_ID;
    for (const m of s.view.movements) {
      if (m.asset !== "token") continue;
      if (m.destination === account) {
        flow += m.amount;
        viaToken2022 ||= m.ix.program === "spl-token-2022";
      }
      if (m.source === account) flow -= m.amount;
    }
    const withheld = flow - ((t.post ?? 0n) - (t.pre ?? 0n));
    if (viaToken2022 && withheld > 0n) out.set(t.mint, (out.get(t.mint) ?? 0n) + withheld);
  }
  return out;
}

function receiptOf(s: Scope, mint: string): InboundReceipt {
  let hadAccount = false;
  for (const a of s.ownerAccounts) {
    const t = s.view.tokens.get(a);
    if (t?.mint === mint && t.pre !== null) hadAccount = true;
  }
  return { mint, signed: s.signed, hadAccount };
}

/** Minted to the wallet, or delivered into a wallet account that someone else created in this transaction. */
function deliveredUnasked(s: Scope, mint: string): boolean {
  const mine = (a: string | null) => a !== null && s.ownerAccounts.has(a) && s.view.tokens.get(a)?.mint === mint;
  if (s.view.movements.some((m) => m.ix.type.startsWith("mintTo") && mine(m.destination))) return true;
  return s.view.ixs.some((ix) => {
    const account = typeof ix.info.account === "string" ? ix.info.account : null;
    const funder = ix.info.source;
    const isCreate = ix.program === "spl-associated-token-account" && (ix.type === "create" || ix.type === "createIdempotent");
    return isCreate && mine(account) && funder !== s.owner && s.view.tokens.get(account ?? "")?.pre === null;
  });
}

function inboundKind(s: Scope, ins: readonly Draft[]): EventKind {
  const tokens = ins.filter((d) => d.mint !== SOL_MINT);
  if (tokens.length === 0 || tokens.length !== ins.length) return "transfer_in";
  if (tokens.every((d) => isSpamReceipt(receiptOf(s, d.mint), s.ctx))) return "spam";
  if (!s.signed && tokens.every((d) => deliveredUnasked(s, d.mint))) return "airdrop_like";
  return "transfer_in";
}

function kindOf(s: Scope, legs: readonly Draft[], rent: Rent, tips: bigint, fee: bigint): EventKind {
  const trade = legs.filter((d) => d.role === "trade");
  const ins = trade.filter((d) => d.direction === "in");
  const outs = trade.filter((d) => d.direction === "out");
  if (ins.length > 0 && outs.length > 0) return "swap";
  if (ins.length > 0) return inboundKind(s, ins);
  if (outs.length > 0) return "transfer_out";
  if (rent.deposit > 0n) return "rent_deposit";
  if (rent.refund > 0n) return rent.closedByOwner ? "close" : "rent_refund";
  if (tips > 0n) return "tip";
  if (fee > 0n) return "fee";
  return s.signed ? "transfer_out" : "transfer_in";
}

function notesOf(s: Scope, kind: EventKind, legs: readonly Leg[]): Record<string, unknown> | null {
  const notes: Record<string, unknown> = {};
  const trade = legs.filter((l) => l.role === "trade");
  if (kind === "swap" && new Set(trade.map((l) => l.mint)).size > 2) notes.multi_asset = true;
  const withheld = transferFeesWithheld(s);
  const fees = trade
    .filter((l) => l.direction === "in" && withheld.has(l.mint))
    .map((l) => ({ n: l.n, mint: l.mint, withheld: (withheld.get(l.mint) ?? 0n).toString() }));
  if (fees.length > 0) notes.transfer_fee = fees;
  const inbound = kind === "transfer_in" || kind === "airdrop_like";
  const unsolicited = inbound ? trade.filter((l) => l.mint !== SOL_MINT && isUnsolicited(receiptOf(s, l.mint), s.ctx)) : [];
  if (unsolicited.length > 0) notes.unsolicited = unsolicited.map((l) => l.mint);
  return Object.keys(notes).length > 0 ? notes : null;
}

/** Normalises one transaction of `owner`'s history into its events. `ctx` feeds the spam rule. */
export function normalise(tx: LedgerTransaction, owner: string, ctx?: NormaliseContext): WalletEvent[] {
  const signature = tx.transaction.signatures[0];
  if (!signature) throw new NormaliseError("transaction has no signature");
  if (tx.blockTime === null || tx.blockTime === undefined) {
    throw new NormaliseError(`transaction ${signature} has no blockTime`);
  }
  const view = txView(tx);
  const fee = feePaid(view, owner, tx.meta?.fee);
  const base = { signature, ixIndex: 0, slot: tx.slot, blockTime: new Date(tx.blockTime * 1000) };
  if (tx.meta !== null && tx.meta.err !== null && tx.meta.err !== undefined) {
    return [{ ...base, kind: "failed_tx", notes: null, legs: toLegs(view, solDraft(fee, "out", "fee")) }];
  }
  const signed = view.signers.has(owner) || view.keys[0] === owner;
  const s: Scope = { view, owner, ownerAccounts: ownerTokenAccounts(view, owner), signed, ctx };
  const { drafts, rent, tips, onward } = legDrafts(s, fee);
  const kind = kindOf(s, drafts, rent, tips, fee);
  const legs = toLegs(view, drafts);
  return [{ ...base, kind, notes: notesOf(s, kind, legs), legs }, ...onwardEvents(view, base, onward)];
}

/** One `transfer_out` event per top-level instruction holding onward transfers: one `out` trade leg per asset. */
function onwardEvents(view: TxView, base: Omit<WalletEvent, "kind" | "notes" | "legs">, onward: readonly OnwardTransfer[]): WalletEvent[] {
  const byIx = new Map<number, Map<string, bigint>>();
  for (const t of onward) {
    const assets = byIx.get(t.outer) ?? new Map<string, bigint>();
    assets.set(t.mint, (assets.get(t.mint) ?? 0n) - t.amount);
    byIx.set(t.outer, assets);
  }
  return [...byIx.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ixIndex, assets]) => ({ ...base, ixIndex, kind: "transfer_out" as const, notes: null, legs: toLegs(view, draftsOf(assets, "trade")) }));
}
