// A read-only view of one transaction for the normaliser (M2-01). Pure.
// Reads the jsonParsed instructions (top level and inner, in execution order) into value movements,
// and indexes balances by address. Every amount is a bigint; nothing here is ever a float.
import type { LedgerTokenBalance, LedgerTransaction } from "./transaction";

export const SYSTEM_PROGRAM = "system";
export const TOKEN_PROGRAMS: ReadonlySet<string> = new Set(["spl-token", "spl-token-2022"]);
export const TOKEN_PROGRAM_IDS: ReadonlySet<string> = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** One parsed instruction. `outer` is the index of the top-level instruction it runs under. */
export interface ParsedIx {
  outer: number;
  /** Position in the outer instruction's inner list; null for the top-level instruction itself. */
  inner: number | null;
  program: string;
  type: string;
  info: Readonly<Record<string, unknown>>;
}

/** A value movement read from a transfer, mint or burn instruction. */
export interface Movement {
  ix: ParsedIx;
  asset: "sol" | "token";
  /** Account debited (null for a mint). */
  source: string | null;
  /** Account credited (null for a burn). */
  destination: string | null;
  /** Who authorised it: token authority, mint authority, or the lamport source. */
  authority: string | null;
  /** Token mint when the instruction names it (transferChecked, mintTo); else resolved by account. */
  mint: string | null;
  amount: bigint;
}

export interface TokenAccountState {
  mint: string;
  decimals: number;
  owner: string | undefined;
  programId: string | undefined;
  pre: bigint | null;
  post: bigint | null;
}

export interface TxView {
  keys: string[];
  signers: Set<string>;
  preLamports: Map<string, bigint>;
  postLamports: Map<string, bigint>;
  tokens: Map<string, TokenAccountState>;
  ixs: ParsedIx[];
  movements: Movement[];
}

const keyOf = (k: string | { pubkey: string }): string => (typeof k === "string" ? k : k.pubkey);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** A string field of a parsed instruction's `info`, or null. */
export const str = (info: Readonly<Record<string, unknown>>, key: string): string | null => {
  const v = info[key];
  return typeof v === "string" ? v : null;
};

function toParsed(raw: unknown, outer: number, inner: number | null): ParsedIx | null {
  if (!isRecord(raw) || typeof raw.program !== "string" || !isRecord(raw.parsed)) return null;
  const { type, info } = raw.parsed;
  if (typeof type !== "string" || !isRecord(info)) return null;
  return { outer, inner, program: raw.program, type, info };
}

/** Every parsed instruction, each top-level one followed by its inner instructions. */
export function parsedInstructions(tx: LedgerTransaction): ParsedIx[] {
  const innerByOuter = new Map<number, readonly unknown[]>();
  for (const g of tx.meta?.innerInstructions ?? []) {
    if (isRecord(g) && typeof g.index === "number" && Array.isArray(g.instructions)) {
      innerByOuter.set(g.index, g.instructions);
    }
  }
  const out: ParsedIx[] = [];
  (tx.transaction.message.instructions ?? []).forEach((raw, i) => {
    const top = toParsed(raw, i, null);
    if (top) out.push(top);
    (innerByOuter.get(i) ?? []).forEach((r, j) => {
      const p = toParsed(r, i, j);
      if (p) out.push(p);
    });
  });
  return out;
}

/** u64 amount of a parsed instruction: `amount`, `tokenAmount.amount` or `lamports`. */
export function ixAmount(info: Readonly<Record<string, unknown>>): bigint | null {
  const a = info.amount ?? (isRecord(info.tokenAmount) ? info.tokenAmount.amount : undefined) ?? info.lamports;
  if (typeof a === "string" && /^\d+$/.test(a)) return BigInt(a);
  if (typeof a === "number" && Number.isSafeInteger(a) && a >= 0) return BigInt(a);
  return null;
}

const SOL_MOVES = new Set(["transfer", "transferWithSeed"]);
const TOKEN_MOVES = new Set(["transfer", "transferChecked", "transferCheckedWithFee"]);

function movementOf(ix: ParsedIx): Movement | null {
  const amount = ixAmount(ix.info);
  if (amount === null) return null;
  const i = ix.info;
  if (ix.program === SYSTEM_PROGRAM && SOL_MOVES.has(ix.type)) {
    const source = str(i, "source");
    return { ix, asset: "sol", source, destination: str(i, "destination"), authority: source, mint: null, amount };
  }
  if (!TOKEN_PROGRAMS.has(ix.program)) return null;
  const authority = str(i, "authority") ?? str(i, "multisigAuthority");
  if (TOKEN_MOVES.has(ix.type)) {
    return { ix, asset: "token", source: str(i, "source"), destination: str(i, "destination"), authority, mint: str(i, "mint"), amount };
  }
  if (ix.type === "mintTo" || ix.type === "mintToChecked") {
    const auth = str(i, "mintAuthority") ?? str(i, "multisigMintAuthority");
    return { ix, asset: "token", source: null, destination: str(i, "account"), authority: auth, mint: str(i, "mint"), amount };
  }
  if (ix.type === "burn" || ix.type === "burnChecked") {
    return { ix, asset: "token", source: str(i, "account"), destination: null, authority, mint: str(i, "mint"), amount };
  }
  return null;
}

function indexTokens(
  keys: readonly string[],
  pre: readonly LedgerTokenBalance[] | undefined,
  post: readonly LedgerTokenBalance[] | undefined,
): Map<string, TokenAccountState> {
  const tokens = new Map<string, TokenAccountState>();
  const put = (b: LedgerTokenBalance, side: "pre" | "post") => {
    const addr = keys[b.accountIndex];
    if (addr === undefined) return;
    const cur = tokens.get(addr) ?? {
      mint: b.mint,
      decimals: b.uiTokenAmount.decimals,
      owner: b.owner,
      programId: b.programId,
      pre: null,
      post: null,
    };
    cur[side] = BigInt(b.uiTokenAmount.amount);
    cur.owner ??= b.owner;
    tokens.set(addr, cur);
  };
  for (const b of pre ?? []) put(b, "pre");
  for (const b of post ?? []) put(b, "post");
  return tokens;
}

/** Builds the view. Lamport arrays are JSON integers; they are read straight into bigint. */
export function txView(tx: LedgerTransaction): TxView {
  const accountKeys = tx.transaction.message.accountKeys;
  const keys = accountKeys.map(keyOf);
  const signers = new Set<string>();
  accountKeys.forEach((k) => {
    if (typeof k !== "string" && k.signer === true) signers.add(k.pubkey);
  });
  const preLamports = new Map<string, bigint>();
  const postLamports = new Map<string, bigint>();
  keys.forEach((k, i) => {
    preLamports.set(k, (preLamports.get(k) ?? 0n) + BigInt(tx.meta?.preBalances[i] ?? 0));
    postLamports.set(k, (postLamports.get(k) ?? 0n) + BigInt(tx.meta?.postBalances[i] ?? 0));
  });
  const tokens = indexTokens(keys, tx.meta?.preTokenBalances, tx.meta?.postTokenBalances);
  const ixs = parsedInstructions(tx);
  const movements = ixs.map(movementOf).filter((m): m is Movement => m !== null);
  return { keys, signers, preLamports, postLamports, tokens, ixs, movements };
}
