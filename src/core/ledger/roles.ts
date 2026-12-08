// Leg roles (M2-01). Pure. Own fill uses `trade` legs only, so everything else the wallet paid or got
// back in a transaction is split out first:
//   fee           `meta.fee`, only when the wallet is the fee payer (account 0). A keeper or relayer that
//                 pays for the wallet's fill leaves no fee leg.
//   tip           SOL from the wallet to a Jito tip account (tip-accounts.ts).
//   rent          lamports the wallet put into accounts it created (rent_deposit: `createAccount*` from the
//                 wallet, or an ATA funded by a wallet transfer), and lamports a token-account close returned
//                 to it (rent_refund). An account created AND closed in the same transaction (a temporary
//                 wSOL account) nets to zero and yields no leg. For a wSOL account only lamports above the
//                 wrapped amount are rent. Stake and vote accounts are not rent: their lamports are value.
//   platform_fee  in a swap, a transfer from the wallet to an account that is not the pool (see
//                 `platformFees`).
// What is left per mint after these is the trade (normalise.ts).
import { str, TOKEN_PROGRAMS, type Movement, type TxView } from "./instructions";
import { JITO_TIP_ACCOUNTS } from "./tip-accounts";
import { isNative, SOL_MINT } from "./wsol";

const NOT_RENT_OWNERS = new Set([
  "Stake11111111111111111111111111111111111111",
  "Vote111111111111111111111111111111111111111",
]);
const CREATE_ACCOUNT = new Set(["createAccount", "createAccountWithSeed"]);
const TOKEN_PROGRAM_IDS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);

/** Lamports of `meta.fee` when the wallet paid it, else 0. */
export function feePaid(view: TxView, owner: string, fee: number | undefined): bigint {
  return view.keys[0] === owner && fee !== undefined && fee > 0 ? BigInt(fee) : 0n;
}

/** Total SOL the wallet sent to Jito tip accounts. */
export function tipsPaid(view: TxView, owner: string): bigint {
  let total = 0n;
  for (const m of view.movements) {
    if (m.asset === "sol" && m.source === owner && m.destination && JITO_TIP_ACCOUNTS.has(m.destination)) total += m.amount;
  }
  return total;
}

interface Creation {
  funder: string;
  lamports: bigint;
  /** The program that owns the new account, when the creating instruction names it. */
  program: string | null;
}

/** Accounts created in this transaction (stake and vote excluded), with who funded them and how much. */
function createdIn(view: TxView): Map<string, Creation> {
  const out = new Map<string, Creation>();
  const add = (account: string, funder: string, lamports: bigint, program: string | null = null) =>
    out.set(account, { funder, lamports: (out.get(account)?.lamports ?? 0n) + lamports, program: program ?? out.get(account)?.program ?? null });
  const assigned = new Set<string>();
  for (const ix of view.ixs) {
    const i = ix.info;
    if (ix.program !== "system") continue;
    if (ix.type === "assign" || ix.type === "allocate") assigned.add(str(i, "account") ?? "");
    const [account, funder] = [str(i, "newAccount"), str(i, "source")];
    const lamports = typeof i.lamports === "number" ? BigInt(i.lamports) : null;
    if (CREATE_ACCOUNT.has(ix.type) && account && funder && lamports !== null && !NOT_RENT_OWNERS.has(str(i, "owner") ?? "")) {
      add(account, funder, lamports, str(i, "owner"));
    }
  }
  // A pre-funded account (old-style ATA): the funder transfers lamports, then it is allocated and assigned.
  for (const m of view.movements) {
    if (m.asset === "sol" && m.source && m.destination && assigned.has(m.destination)) {
      add(m.destination, m.source, m.amount);
    }
  }
  return out;
}

interface Close {
  account: string;
  byOwner: boolean;
}

function closedToOwner(view: TxView, owner: string): Close[] {
  return view.ixs
    .filter((ix) => TOKEN_PROGRAMS.has(ix.program) && ix.type === "closeAccount" && str(ix.info, "destination") === owner)
    .map((ix) => ({
      account: str(ix.info, "account") ?? "",
      byOwner: (str(ix.info, "owner") ?? str(ix.info, "multisigOwner")) === owner,
    }));
}

export interface Rent {
  /** Accounts the wallet funded at creation (transfers into them are rent or a wrap, never a fee). */
  created: ReadonlySet<string>;
  deposit: bigint;
  refund: bigint;
  /** True when the wallet itself closed at least one refunded account. */
  closedByOwner: boolean;
}

/**
 * Rent the wallet paid and got back in this transaction. An account the wallet both funded and closed
 * here nets to nothing. Closing an account someone else funded in this transaction returns that rent to
 * the wallet: a refund of the funded lamports. `fee` is the wallet's own fee (0 when someone else paid).
 */
export function rentOf(view: TxView, owner: string, fee: bigint): Rent {
  const created = createdIn(view);
  const funded = new Set([...created].filter(([, c]) => c.funder === owner).map(([a]) => a));
  const closes = closedToOwner(view, owner);
  const temporary = new Set(closes.map((c) => c.account).filter((a) => funded.has(a)));
  let deposit = 0n;
  for (const account of funded) {
    if (temporary.has(account)) continue;
    const post = view.tokens.get(account)?.post ?? null;
    const lamports = (created.get(account)?.lamports ?? 0n) + tokenAccountTopUp(view, owner, account, created.get(account));
    deposit += isNative(view, account) && post !== null ? (view.postLamports.get(account) ?? 0n) - post : lamports;
  }
  let refund = 0n;
  let closedByOwner = false;
  for (const c of closes) {
    if (temporary.has(c.account)) continue;
    const wrapped = isNative(view, c.account) ? (view.tokens.get(c.account)?.pre ?? 0n) : 0n;
    const fresh = created.get(c.account);
    refund += fresh ? fresh.lamports : (view.preLamports.get(c.account) ?? 0n) - wrapped;
    closedByOwner ||= c.byOwner;
  }
  refund += programClosedRent(view, owner, fee, refund, closes, created);
  return { created: funded, deposit, refund, closedByOwner };
}

/**
 * Lamports the wallet sent by transfer into a non-native account it created for a token program (a new
 * mint topped up for its metadata). A token-program account holds no SOL value besides rent, so the
 * top-up is rent, not part of a trade (M2-08 ground truth, a token launch with the first buy).
 */
function tokenAccountTopUp(view: TxView, owner: string, account: string, c: Creation | undefined): bigint {
  if (!c || c.program === null || !TOKEN_PROGRAM_IDS.has(c.program) || isNative(view, account)) return 0n;
  let total = 0n;
  for (const m of view.movements) if (m.asset === "sol" && m.source === owner && m.destination === account) total += m.amount;
  return total;
}

/**
 * Rent a program returned by closing its own account (an order or escrow PDA) straight into the wallet,
 * with no instruction showing the lamports move. Counted only when it explains the wallet's lamport
 * change EXACTLY: the part no instruction accounts for equals the lamports of the accounts zeroed in this
 * transaction. Skipped when a closed wSOL account is involved (its close amount is not visible).
 */
function programClosedRent(
  view: TxView, owner: string, fee: bigint, refund: bigint, closes: readonly Close[], created: ReadonlyMap<string, Creation>,
): bigint {
  if (closes.some((c) => (mintOf(view, c.account) ?? SOL_MINT) === SOL_MINT)) return 0n;
  let visible = refund - fee;
  for (const m of view.movements) {
    if (m.asset !== "sol") continue;
    if (m.destination === owner) visible += m.amount;
    if (m.source === owner) visible -= m.amount;
  }
  for (const ix of view.ixs) {
    const lamports = ix.info.lamports;
    if (ix.program === "system" && CREATE_ACCOUNT.has(ix.type) && str(ix.info, "source") === owner && typeof lamports === "number") {
      visible -= BigInt(lamports);
    }
  }
  const unexplained = (view.postLamports.get(owner) ?? 0n) - (view.preLamports.get(owner) ?? 0n) - visible;
  const closed = new Set(view.ixs.filter((ix) => ix.type === "closeAccount").map((ix) => str(ix.info, "account")));
  let zeroed = 0n;
  for (const [addr, pre] of view.preLamports) {
    const gone = pre > 0n && view.postLamports.get(addr) === 0n;
    if (gone && addr !== owner && !closed.has(addr) && !created.has(addr)) zeroed += pre;
  }
  return unexplained > 0n && unexplained === zeroed ? zeroed : 0n;
}

/** Mint of a token account: from its balance, else from the instruction that created it. */
export function mintOf(view: TxView, account: string | null): string | null {
  if (!account) return null;
  const known = view.tokens.get(account)?.mint;
  if (known) return known;
  for (const ix of view.ixs) {
    if (str(ix.info, "account") === account && str(ix.info, "mint")) return str(ix.info, "mint");
  }
  return null;
}

/** The asset a movement moves, with wSOL folded into SOL. */
export function assetOf(view: TxView, m: Movement): string | null {
  if (m.asset === "sol") return SOL_MINT;
  return m.mint ?? mintOf(view, m.source) ?? mintOf(view, m.destination);
}

const ACCOUNT_OWNER_PROGRAMS = new Set([...TOKEN_PROGRAMS, "spl-associated-token-account"]);

/** Who holds an account: its token owner (balance or initialising instruction), else the account itself. */
export function holderOf(view: TxView, account: string): string {
  const known = view.tokens.get(account)?.owner;
  if (known) return known;
  for (const ix of view.ixs) {
    if (!ACCOUNT_OWNER_PROGRAMS.has(ix.program) || str(ix.info, "account") !== account) continue;
    const o = ix.type === "closeAccount" ? null : (str(ix.info, "owner") ?? str(ix.info, "wallet"));
    if (o) return o;
  }
  return account;
}

/**
 * The swap's counterparties: every holder that sent or minted anything not from the wallet, or whose
 * lamport or token balance fell. A pool both pays out and takes in; a fee account only takes in.
 */
export function poolHolders(view: TxView, owner: string, ownerAccounts: ReadonlySet<string>): Set<string> {
  const pool = new Set<string>();
  const add = (a: string | null) => {
    if (a && a !== owner && !ownerAccounts.has(a)) pool.add(a);
  };
  for (const m of view.movements) {
    if (m.source === owner || (m.source !== null && ownerAccounts.has(m.source))) continue;
    add(m.authority);
    if (m.source) add(holderOf(view, m.source));
  }
  for (const [addr, pre] of view.preLamports) {
    if ((view.postLamports.get(addr) ?? 0n) < pre) add(holderOf(view, addr));
  }
  for (const [addr, t] of view.tokens) if ((t.post ?? 0n) < (t.pre ?? 0n)) add(holderOf(view, addr));
  // An order-book vault (Phoenix, Manifest, ...) is a token account that owns itself; it only takes in from
  // the wallet's side of the trade, yet it is the market, not a fee recipient (M2-08 ground truth).
  for (const [addr, t] of view.tokens) if (t.owner === addr) add(addr);
  // A sponsor that pays the transaction (a gasless relayer, account 0) spends lamports on the fee and its
  // own transfers, not on the swap. It is a counterparty only if it sent the wallet something (M2-04).
  const payer = view.keys[0];
  if (payer && payer !== owner && !sentToWallet(view, payer, owner, ownerAccounts)) pool.delete(payer);
  return pool;
}

function sentToWallet(view: TxView, holder: string, owner: string, ownerAccounts: ReadonlySet<string>): boolean {
  return view.movements.some((m) => {
    const from = m.authority === holder || (m.source !== null && holderOf(view, m.source) === holder);
    return from && m.destination !== null && (m.destination === owner || ownerAccounts.has(m.destination));
  });
}

export interface FeeScope {
  owner: string;
  ownerAccounts: ReadonlySet<string>;
  /** Accounts the wallet funded at creation in this transaction. */
  created: ReadonlySet<string>;
}

/** A transfer from the wallet to a third party that is not the pool, a tip account or a new account. */
function feeCandidate(view: TxView, s: FeeScope, pool: ReadonlySet<string>, m: Movement): boolean {
  const fromOwner = m.asset === "sol" ? m.source === s.owner : m.source !== null && s.ownerAccounts.has(m.source);
  const to = m.destination;
  if (!fromOwner || !to || to === s.owner || s.ownerAccounts.has(to) || s.created.has(to)) return false;
  if (m.asset === "sol" && JITO_TIP_ACCOUNTS.has(to)) return false;
  return !pool.has(holderOf(view, to));
}

/**
 * Platform fees in a swap, per asset (wSOL folded into SOL): transfers from the wallet to an account
 * that is not the pool, inside the swap instruction (a DEX protocol or creator fee) or beside it at the
 * top level (a trading bot's fee). `residual` is each asset's trade change before platform fees.
 * Guards, so a pool leg is never taken for a fee:
 *   - an asset with no net change (a route intermediate) gets no platform-fee leg;
 *   - a fee is smaller than what is left of the asset's trade. It may take ALL of a spent asset only
 *     when the other assets still make a swap (a bot fee paid in SOL beside a token-to-token swap);
 *     otherwise a transfer the size of the trade (the pool leg itself, through an account the rule cannot
 *     tie to the pool) stays a trade.
 */
export function platformFees(view: TxView, s: FeeScope, residual: ReadonlyMap<string, bigint>): PlatformFees {
  const pool = poolHolders(view, s.owner, s.ownerAccounts);
  const left = new Map(residual);
  const fees = new Map<string, bigint>();
  const moves = new Set<Movement>();
  for (const m of view.movements) {
    if (!feeCandidate(view, s, pool, m)) continue;
    const asset = assetOf(view, m);
    const r = asset === null ? 0n : (left.get(asset) ?? 0n);
    if (asset === null || r === 0n || !feeFits(left, asset, r, m.amount)) continue;
    left.set(asset, r + m.amount);
    fees.set(asset, (fees.get(asset) ?? 0n) + m.amount);
    moves.add(m);
  }
  return { fees, moves };
}

export interface PlatformFees {
  /** Platform fees per asset (wSOL folded into SOL). */
  fees: Map<string, bigint>;
  /** The movements taken as platform fees (M4-10: never an onward transfer). */
  moves: ReadonlySet<Movement>;
}

function feeFits(left: ReadonlyMap<string, bigint>, asset: string, r: bigint, amount: bigint): boolean {
  const size = r < 0n ? -r : r;
  if (amount < size) return true;
  if (amount > size || r > 0n) return false;
  const others = [...left].filter(([a]) => a !== asset).map(([, v]) => v);
  return others.some((v) => v > 0n) && others.some((v) => v < 0n);
}
