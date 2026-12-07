// Independent truth for the M2-08 accuracy eval. Computed straight from the raw recorded JSON:
// - the on-chain fill of a swap, from the transaction's transfers (top-level and inner instructions);
// - the reference USD, from the CoinGecko trade record's `price_*_in_usd`.
// It deliberately shares no code with the product's ledger or pricing modules (the gate greps for it), so a
// bug there cannot hide in here. Exact arithmetic only: bigint amounts and bigint fractions.
import type { RawCgTrade, RawIx, RawTokenBalance, RawTx } from "./dataset";

export const NATIVE_MINT = "So11111111111111111111111111111111111111112";
const NATIVE_DECIMALS = 9;
const SYSTEM = "11111111111111111111111111111111";

// ---- exact fractions

export interface Frac {
  n: bigint;
  d: bigint;
}

const gcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x;
};

export function frac(n: bigint, d: bigint): Frac {
  if (d === 0n) throw new Error("zero denominator");
  const s = d < 0n ? -1n : 1n;
  const g = gcd(n, d) || 1n;
  return { n: (s * n) / g, d: (s * d) / g };
}

export const fracEq = (a: Frac, b: Frac): boolean => a.n * b.d === b.n * a.d;

/** Parses "n/d" (the receipts' exact form). */
export function parseFrac(text: string): Frac {
  const [n, d] = text.split("/");
  if (!n || !d) throw new Error(`not a fraction: ${text}`);
  return frac(BigInt(n), BigInt(d));
}

/** Parses a plain decimal string ("62.15", "1e-7" is rejected) exactly. */
export function parseDec(text: string): Frac {
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) throw new Error(`not a decimal: ${text}`);
  const digits = `${m[2] ?? ""}${m[3] ?? ""}` || "0";
  const scale = 10n ** BigInt((m[3] ?? "").length);
  return frac((m[1] ? -1n : 1n) * BigInt(digits), scale);
}

/** Whole-token amount of a raw u64 amount. */
export const wholeAmount = (raw: bigint, decimals: number): Frac => frac(raw, 10n ** BigInt(decimals));

/** |a - b| / |b| as a JS number, for distributions only (never for a pass/fail on exactness). */
export function relError(a: Frac, b: Frac): number {
  const diff = frac(a.n * b.d - b.n * a.d, a.d * b.d);
  const rel = frac(diff.n * b.d, diff.d * b.n);
  const abs = rel.n < 0n ? -rel.n : rel.n;
  const scaled = (abs * 10n ** 18n) / (rel.d < 0n ? -rel.d : rel.d);
  return Number(scaled) / 1e18;
}

/** Rounds |x| to `sig` significant digits (half up), as a canonical decimal string; for 6 s.f. agreement. */
export function sigFigs(x: Frac, sig: number): string {
  const n = x.n < 0n ? -x.n : x.n;
  const d = x.d;
  if (n === 0n) return "0";
  // find e such that 10^(sig-1) <= x * 10^e < 10^sig
  let e = 0;
  const lo = 10n ** BigInt(sig - 1);
  const hi = 10n ** BigInt(sig);
  const scaled = (k: number): bigint => (k >= 0 ? (n * 10n ** BigInt(k)) / d : n / (d * 10n ** BigInt(-k)));
  while (scaled(e) >= hi) e -= 1;
  while (scaled(e) < lo) e += 1;
  const num = e >= 0 ? n * 10n ** BigInt(e) : n;
  const den = e >= 0 ? d : d * 10n ** BigInt(-e);
  let q = num / den;
  if ((num % den) * 2n >= den) q += 1n;
  if (q >= hi) {
    q /= 10n;
    e -= 1;
  }
  // q × 10^-e, written as a plain decimal.
  const digits = q.toString();
  if (e <= 0) return `${digits}${"0".repeat(-e)}`;
  const padded = digits.padStart(e + 1, "0");
  return `${padded.slice(0, padded.length - e)}.${padded.slice(padded.length - e)}`;
}

// ---- the on-chain fill

export interface Amount {
  mint: string;
  raw: bigint;
  decimals: number;
}

export interface OnChainSwap {
  /** What the wallet sent to the pool(s) and what it received from them, net per mint. */
  sent: Amount;
  received: Amount;
  /** Value the wallet sent to holders that are not a pool (fees, tips), per mint. Informational. */
  toNonPool: Amount[];
  /** True when part of the SOL side came from a direct lamport credit (no transfer instruction). */
  directLamports: boolean;
}

export type TruthResult = { ok: true; swap: OnChainSwap } | { ok: false; reason: string };

interface Move {
  asset: string;
  raw: bigint;
  from: string;
  to: string;
}

const keysOf = (tx: RawTx): string[] => tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));

function ordered(tx: RawTx): RawIx[] {
  const inner = tx.meta?.innerInstructions ?? [];
  return tx.transaction.message.instructions.flatMap((ix, i) => [ix, ...inner.filter((g) => g.index === i).flatMap((g) => g.instructions)]);
}

const info = (ix: RawIx): { type: string; info: Record<string, unknown> } | null =>
  typeof ix.parsed === "object" && ix.parsed !== null && typeof ix.parsed.type === "string"
    ? { type: ix.parsed.type, info: ix.parsed.info ?? {} }
    : null;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function tokenAmountOf(i: Record<string, unknown>): bigint | null {
  const ta = i.tokenAmount as { amount?: string } | undefined;
  const raw = str(i.amount) ?? ta?.amount ?? null;
  if (raw === null) return null;
  const fee = (i.feeAmount as { amount?: string } | undefined)?.amount;
  return BigInt(raw) - (fee ? BigInt(fee) : 0n);
}

/** Token accounts: mint, decimals and owner (owner from balances, else from instructions for pre-Dec-2022 txs). */
function tokenAccounts(tx: RawTx, keys: string[]): Map<string, { mint: string; decimals: number; owner: string | null }> {
  const out = new Map<string, { mint: string; decimals: number; owner: string | null }>();
  const add = (b: RawTokenBalance) => {
    const acc = keys[b.accountIndex];
    if (!acc) return;
    const prev = out.get(acc);
    out.set(acc, { mint: b.mint, decimals: b.uiTokenAmount.decimals, owner: b.owner ?? prev?.owner ?? null });
  };
  for (const b of tx.meta?.preTokenBalances ?? []) add(b);
  for (const b of tx.meta?.postTokenBalances ?? []) add(b);
  const decimalsOf = (mint: string): number =>
    mint === NATIVE_MINT ? NATIVE_DECIMALS : [...out.values()].find((a) => a.mint === mint)?.decimals ?? 0;
  for (const ix of ordered(tx)) {
    const p = info(ix);
    if (!p) continue;
    // Accounts created and closed inside the transaction (a temporary wSOL account) have no balance rows.
    const created = /^(initializeAccount\d?|create|createIdempotent)$/.test(p.type);
    const acc0 = str(p.info.account);
    const mint0 = str(p.info.mint);
    const owner0 = str(p.info.owner) ?? str(p.info.wallet);
    if (created && acc0 && mint0 && owner0 && !out.has(acc0)) out.set(acc0, { mint: mint0, decimals: decimalsOf(mint0), owner: owner0 });
  }
  for (const ix of ordered(tx)) {
    const p = info(ix);
    if (!p) continue;
    const acc = str(p.info.account) ?? (p.type.startsWith("transfer") || p.type === "burn" ? str(p.info.source) : null);
    const owner = str(p.info.owner) ?? str(p.info.wallet) ?? str(p.info.authority) ?? str(p.info.multisigAuthority);
    const known = acc ? out.get(acc) : undefined;
    if (acc && owner && known && known.owner === null) known.owner = owner;
  }
  return out;
}

/** Per-holder token balance falls (the holder of an account is its owner, or the account when unknown). */
function holdersWhoseTokensFell(tx: RawTx, keys: string[], accounts: Map<string, { owner: string | null }>): Set<string> {
  const delta = new Map<string, bigint>();
  const key = (b: RawTokenBalance) => {
    const acc = keys[b.accountIndex] ?? "";
    return `${b.owner ?? accounts.get(acc)?.owner ?? acc}|${b.mint}`;
  };
  for (const b of tx.meta?.preTokenBalances ?? []) delta.set(key(b), (delta.get(key(b)) ?? 0n) - BigInt(b.uiTokenAmount.amount));
  for (const b of tx.meta?.postTokenBalances ?? []) delta.set(key(b), (delta.get(key(b)) ?? 0n) + BigInt(b.uiTokenAmount.amount));
  const out = new Set<string>();
  for (const [k, v] of delta) if (v < 0n) out.add(k.split("|")[0] ?? "");
  return out;
}

/**
 * Token-2022 transfer fees: a plain `transferChecked` of a fee-bearing mint shows the gross amount, while
 * the destination keeps it less the withheld fee. For each wallet token account (non-native) the shortfall
 * of its recorded balance change against the transfers into it is what was withheld on arrival.
 */
function withheldOnArrival(tx: RawTx, keys: string[], moves: readonly Move[], isWalletSide: (a: string) => boolean): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const rows = new Map<string, { mint: string; delta: bigint }>();
  for (const b of tx.meta?.preTokenBalances ?? []) {
    const acc = keys[b.accountIndex] ?? "";
    rows.set(acc, { mint: b.mint, delta: (rows.get(acc)?.delta ?? 0n) - BigInt(b.uiTokenAmount.amount) });
  }
  for (const b of tx.meta?.postTokenBalances ?? []) {
    const acc = keys[b.accountIndex] ?? "";
    rows.set(acc, { mint: b.mint, delta: (rows.get(acc)?.delta ?? 0n) + BigInt(b.uiTokenAmount.amount) });
  }
  for (const [acc, { mint, delta }] of rows) {
    if (mint === NATIVE_MINT || !isWalletSide(acc)) continue;
    const viaMoves = moves.filter((m) => m.asset === mint).reduce((s, m) => s + (m.to === acc ? m.raw : 0n) - (m.from === acc ? m.raw : 0n), 0n);
    if (delta < viaMoves) out.set(mint, (out.get(mint) ?? 0n) + (viaMoves - delta));
  }
  return out;
}

/**
 * The swap's own fill for `wallet`, from transfers alone: SOL moves by system transfer, every SPL token
 * by transfer / transferChecked (Token-2022 `feeAmount` withheld from what arrives), wSOL counted as SOL.
 * A direct lamport credit by a program (a pump.fun sell) is found as the wallet's lamport residual after
 * replaying every lamport-moving instruction. Wallet-internal moves, account creation (rent) and account
 * closes are not trades. A counterparty is a pool when it sent the wallet something or its token balance
 * fell; value sent to any other holder (a fee recipient, a tip account, a relayer) is not part of the fill.
 */
export function onChainSwap(tx: RawTx, wallet: string): TruthResult {
  if (!tx.meta || tx.meta.err !== null) return { ok: false, reason: "failed or missing meta" };
  const keys = keysOf(tx);
  const accounts = tokenAccounts(tx, keys);
  const lamports = new Map<string, bigint>(keys.map((k, i) => [k, BigInt(tx.meta?.preBalances[i] ?? 0)]));
  const shift = (from: string, to: string, v: bigint) => {
    lamports.set(from, (lamports.get(from) ?? 0n) - v);
    lamports.set(to, (lamports.get(to) ?? 0n) + v);
  };
  if (keys[0]) lamports.set(keys[0], (lamports.get(keys[0]) ?? 0n) - BigInt(tx.meta.fee));

  const isWalletSide = (acc: string): boolean => acc === wallet || accounts.get(acc)?.owner === wallet;
  const holderOf = (acc: string): string => accounts.get(acc)?.owner ?? acc;
  const moves: Move[] = [];

  for (const ix of ordered(tx)) {
    const p = info(ix);
    if (!p) continue;
    const i = p.info;
    const isSystem = ix.program === "system" || ix.programId === SYSTEM;
    if (isSystem && (p.type === "transfer" || p.type === "transferWithSeed")) {
      const from = str(i.source);
      const to = str(i.destination);
      const v = BigInt(String(i.lamports ?? 0));
      if (!from || !to) continue;
      shift(from, to, v);
      moves.push({ asset: NATIVE_MINT, raw: v, from, to });
    } else if (isSystem && (p.type === "createAccount" || p.type === "createAccountWithSeed")) {
      const from = str(i.source);
      const to = str(i.newAccount);
      if (from && to) shift(from, to, BigInt(String(i.lamports ?? 0)));
    } else if (p.type === "transfer" || p.type === "transferChecked" || p.type === "transferCheckedWithFee") {
      const from = str(i.source);
      const to = str(i.destination);
      const amount = tokenAmountOf(i);
      if (!from || !to || amount === null) continue;
      const mint = str(i.mint) ?? accounts.get(from)?.mint ?? accounts.get(to)?.mint;
      if (!mint) return { ok: false, reason: `token transfer with unknown mint (${from})` };
      if (mint === NATIVE_MINT) shift(from, to, amount);
      moves.push({ asset: mint, raw: amount, from, to });
    } else if (p.type === "closeAccount") {
      const acc = str(i.account);
      const to = str(i.destination);
      if (acc && to) shift(acc, to, lamports.get(acc) ?? 0n);
    }
  }

  // Direct lamport writes by a program: what the replay does not explain.
  const residual = (acc: string): bigint => BigInt(tx.meta?.postBalances[keys.indexOf(acc)] ?? 0) - (lamports.get(acc) ?? 0n);
  const credit = residual(wallet);
  const debited = keys.filter((k) => !isWalletSide(k) && residual(k) < 0n);
  if (credit !== 0n) moves.push({ asset: NATIVE_MINT, raw: credit < 0n ? -credit : credit, from: credit > 0n ? (debited[0] ?? "program") : wallet, to: credit > 0n ? wallet : (debited[0] ?? "program") });

  const fell = holdersWhoseTokensFell(tx, keys, accounts);
  const sentToWallet = new Set(moves.filter((m) => isWalletSide(m.to) && !isWalletSide(m.from)).map((m) => holderOf(m.from)));
  // Order-book venues (Phoenix, Manifest) keep one vault per mint as a self-owned token account (its owner is
  // its own address): the vault that receives never shows a fall, yet it is the market, not a fee recipient.
  const selfOwnedVault = (holder: string): boolean => accounts.get(holder)?.owner === holder;
  const recognised = (holder: string): boolean => sentToWallet.has(holder) || fell.has(holder) || debited.includes(holder) || selfOwnedVault(holder);
  // Before Dec 2022 balances carry no owner: a vault whose owner is unknown cannot be grouped with its pool.
  // When an asset the wallet sends reaches no recognised pool, its largest recipient with an unknown owner is the pool.
  const unknownOwnerPools = new Set<string>();
  const outflows = moves.filter((m) => isWalletSide(m.from) && !isWalletSide(m.to));
  for (const mint of new Set(outflows.map((m) => m.asset))) {
    const mine = outflows.filter((m) => m.asset === mint).sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0));
    const largest = mine[0];
    if (largest && !mine.some((m) => recognised(holderOf(m.to))) && accounts.get(largest.to)?.owner === null) unknownOwnerPools.add(largest.to);
  }
  const isPool = (holder: string): boolean => recognised(holder) || unknownOwnerPools.has(holder);

  const net = new Map<string, bigint>();
  const nonPool = new Map<string, bigint>();
  for (const m of moves) {
    const fromW = isWalletSide(m.from);
    const toW = isWalletSide(m.to);
    if (fromW === toW) continue;
    const counterparty = holderOf(fromW ? m.to : m.from);
    if (fromW && !isPool(counterparty)) {
      nonPool.set(m.asset, (nonPool.get(m.asset) ?? 0n) + m.raw);
      continue;
    }
    net.set(m.asset, (net.get(m.asset) ?? 0n) + (toW ? m.raw : -m.raw));
  }
  for (const [mint, withheld] of withheldOnArrival(tx, keys, moves, isWalletSide)) {
    net.set(mint, (net.get(mint) ?? 0n) - withheld);
    nonPool.set(mint, (nonPool.get(mint) ?? 0n) + withheld);
  }
  // A routing intermediate: the wallet's holding of it does not change overall (a fee taken in it is the route's).
  for (const [mint, v] of net) if (v === (nonPool.get(mint) ?? 0n)) net.set(mint, 0n);
  const decimalsOf = (mint: string): number =>
    mint === NATIVE_MINT ? NATIVE_DECIMALS : [...accounts.values()].find((a) => a.mint === mint)?.decimals ?? 0;
  const out = [...net].filter(([, v]) => v < 0n);
  const into = [...net].filter(([, v]) => v > 0n);
  if (out.length !== 1 || into.length !== 1) {
    return { ok: false, reason: `not a two-asset fill: ${out.length} sent, ${into.length} received` };
  }
  const [sMint, sRaw] = out[0] as [string, bigint];
  const [rMint, rRaw] = into[0] as [string, bigint];
  return {
    ok: true,
    swap: {
      sent: { mint: sMint, raw: -sRaw, decimals: decimalsOf(sMint) },
      received: { mint: rMint, raw: rRaw, decimals: decimalsOf(rMint) },
      toNonPool: [...nonPool].map(([mint, raw]) => ({ mint, raw, decimals: decimalsOf(mint) })),
      directLamports: credit !== 0n,
    },
  };
}

/** Exact ratio amount(numerMint) / amount(denomMint) in whole tokens, from the on-chain fill. */
export function onChainRatio(swap: OnChainSwap, numerMint: string, denomMint: string): Frac | null {
  const pick = (mint: string): Amount | null => (swap.sent.mint === mint ? swap.sent : swap.received.mint === mint ? swap.received : null);
  const a = pick(numerMint);
  const b = pick(denomMint);
  if (!a || !b || a === b) return null;
  const x = wholeAmount(a.raw, a.decimals);
  const y = wholeAmount(b.raw, b.decimals);
  return frac(x.n * y.d, x.d * y.n);
}

// ---- the CoinGecko reference

export interface CgPrice {
  usd: Frac;
  usdText: string;
  row: RawCgTrade;
}

const rowOrder = (a: RawCgTrade, b: RawCgTrade): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** CoinGecko's USD price of `mint` in this transaction: the first non-anomalous hop (by id) that carries it. */
export function cgUsd(rows: readonly RawCgTrade[], signature: string, mint: string): CgPrice | null {
  const hops = rows.filter((r) => r.attributes.tx_hash === signature && r.attributes.is_anomalous !== true).sort(rowOrder);
  for (const r of hops) {
    const a = r.attributes;
    const text = a.from_token_address === mint ? a.price_from_in_usd : a.to_token_address === mint ? a.price_to_in_usd : null;
    if (!text) continue;
    const usd = parseDec(text);
    if (usd.n > 0n) return { usd, usdText: text, row: r };
  }
  return null;
}

/** CoinGecko's own amounts in one row: (from amount, to amount) as exact fractions. */
export function cgAmounts(row: RawCgTrade): { from: Frac; to: Frac } {
  return { from: parseDec(row.attributes.from_token_amount), to: parseDec(row.attributes.to_token_amount) };
}
