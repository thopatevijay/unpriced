// validateInstructions (ADR 0008, M4-02): the instruction allowlist every cleanup transaction must pass before it
// reaches the wallet. Allowed, exactly:
//   - SPL Token / Token-2022 `closeAccount` (data [9]) with 3 accounts: account, destination = owner, authority = owner
//   - Token-2022 `harvestWithheldTokensToMint` (data [26, 4]): mint, then the source accounts
//   - ComputeBudget `setComputeUnitLimit` (data [2, u32]) and `setComputeUnitPrice` (data [3, u64]), at most once each,
//     with the priority fee capped (an unbounded price is itself a way to drain the fee payer)
// Anything else (a transfer, a burn, setAuthority, a System instruction, a multisig close, extra data bytes) rejects
// the whole set. Pure: decodes bytes by hand, no SDK.
import { COMPUTE_BUDGET_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from "./types";

/** The structural shape of a kit `Instruction` (Address is a branded string). */
export interface InstructionLike {
  readonly programAddress: string;
  readonly accounts?: readonly { readonly address: string }[];
  readonly data?: ArrayLike<number>;
}

export type InstructionKind = "closeAccount" | "harvestWithheldTokensToMint" | "setComputeUnitLimit" | "setComputeUnitPrice";

export type AllowlistResult = { ok: true; kinds: InstructionKind[] } | { ok: false; index: number; reason: string };

/** Highest priority fee a cleanup transaction may set: 100 000 lamports (0.0001 SOL). */
export const MAX_PRIORITY_FEE_LAMPORTS = 100_000n;
/** Runtime defaults used when no `setComputeUnitLimit` is present. */
const DEFAULT_UNITS_PER_INSTRUCTION = 200_000n;
const MAX_COMPUTE_UNITS = 1_400_000n;

const CLOSE_ACCOUNT = 9;
const TRANSFER_FEE_EXTENSION = 26;
const HARVEST_TO_MINT = 4;
const SET_COMPUTE_UNIT_LIMIT = 2;
const SET_COMPUTE_UNIT_PRICE = 3;

function readUintLE(data: ArrayLike<number>, offset: number, bytes: number): bigint {
  let value = 0n;
  for (let i = bytes - 1; i >= 0; i--) value = (value << 8n) | BigInt(data[offset + i] ?? 0);
  return value;
}

type Classified = { kind: InstructionKind; value?: bigint } | { reason: string };

function classifyToken(ix: InstructionLike, owner: string): Classified {
  const data = ix.data ?? [];
  const accounts = (ix.accounts ?? []).map((a) => a.address);
  if (data.length === 1 && data[0] === CLOSE_ACCOUNT) {
    if (accounts.length !== 3) return { reason: "closeAccount must have exactly 3 accounts (no multisig)" };
    const [account, destination, authority] = accounts;
    if (destination !== owner) return { reason: "closeAccount destination is not the owner" };
    if (authority !== owner) return { reason: "closeAccount authority is not the owner" };
    if (account === owner) return { reason: "closeAccount cannot close the owner" };
    return { kind: "closeAccount" };
  }
  const isHarvest = data.length === 2 && data[0] === TRANSFER_FEE_EXTENSION && data[1] === HARVEST_TO_MINT;
  if (isHarvest && ix.programAddress === TOKEN_2022_PROGRAM_ADDRESS) {
    if (accounts.length < 2) return { reason: "harvestWithheldTokensToMint needs a mint and at least one source" };
    if (accounts.includes(owner)) return { reason: "harvestWithheldTokensToMint must not touch the owner" };
    return { kind: "harvestWithheldTokensToMint" };
  }
  return { reason: `token instruction ${data[0] ?? "(empty)"} is not allowlisted` };
}

function classifyComputeBudget(ix: InstructionLike): Classified {
  const data = ix.data ?? [];
  if ((ix.accounts ?? []).length !== 0) return { reason: "ComputeBudget instructions take no accounts" };
  if (data.length === 5 && data[0] === SET_COMPUTE_UNIT_LIMIT) return { kind: "setComputeUnitLimit", value: readUintLE(data, 1, 4) };
  if (data.length === 9 && data[0] === SET_COMPUTE_UNIT_PRICE) return { kind: "setComputeUnitPrice", value: readUintLE(data, 1, 8) };
  return { reason: `ComputeBudget instruction ${data[0] ?? "(empty)"} is not allowlisted` };
}

function classify(ix: InstructionLike, owner: string): Classified {
  if (ix.programAddress === TOKEN_PROGRAM_ADDRESS || ix.programAddress === TOKEN_2022_PROGRAM_ADDRESS) return classifyToken(ix, owner);
  if (ix.programAddress === COMPUTE_BUDGET_PROGRAM_ADDRESS) return classifyComputeBudget(ix);
  return { reason: `program ${ix.programAddress} is not allowlisted` };
}

/** Priority fee in lamports = price (micro-lamports per CU) × CU limit / 10^6, rounded up. */
export function priorityFeeLamports(microLamportsPerUnit: bigint, unitLimit: bigint): bigint {
  return (microLamportsPerUnit * unitLimit + 999_999n) / 1_000_000n;
}

/** Checks every instruction against the allowlist; one failure rejects the whole set. */
export function validateInstructions(ixs: readonly InstructionLike[], owner: string): AllowlistResult {
  const kinds: InstructionKind[] = [];
  let limit: bigint | null = null;
  let price = 0n;
  for (const [index, ix] of ixs.entries()) {
    const out = classify(ix, owner);
    if ("reason" in out) return { ok: false, index, reason: out.reason };
    if (kinds.includes(out.kind) && out.kind.startsWith("setComputeUnit")) return { ok: false, index, reason: `${out.kind} appears twice` };
    if (out.kind === "setComputeUnitLimit") limit = out.value ?? 0n;
    if (out.kind === "setComputeUnitPrice") price = out.value ?? 0n;
    kinds.push(out.kind);
  }
  if (!kinds.includes("closeAccount")) return { ok: false, index: -1, reason: "no closeAccount instruction" };
  const nonBudget = BigInt(kinds.filter((k) => !k.startsWith("setComputeUnit")).length);
  const units = limit ?? (nonBudget * DEFAULT_UNITS_PER_INSTRUCTION < MAX_COMPUTE_UNITS ? nonBudget * DEFAULT_UNITS_PER_INSTRUCTION : MAX_COMPUTE_UNITS);
  if (priorityFeeLamports(price, units) > MAX_PRIORITY_FEE_LAMPORTS) {
    return { ok: false, index: -1, reason: `priority fee above ${MAX_PRIORITY_FEE_LAMPORTS} lamports` };
  }
  return { ok: true, kinds };
}
