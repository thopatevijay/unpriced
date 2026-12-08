// Cleanup transaction builder (ADR 0008, M4-02). Browser-safe: @solana/kit and the token program clients only.
// One v0 transaction per plan batch, the owner as fee payer and the only signer, no lookup tables. The compute-unit
// limit comes from a simulation of the same transaction; every transaction is checked against the instruction
// allowlist (`validateInstructions`) and the 1232-byte packet limit before it is returned. Nothing here signs or
// sends: the user's wallet does that, one transaction at a time (M4-03).
import {
  address,
  appendTransactionMessageInstructions,
  blockhash as toBlockhash,
  compileTransaction,
  getCompiledTransactionMessageDecoder,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getTransactionSize,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Base64EncodedWireTransaction,
  type Instruction,
  type Rpc,
  type SimulateTransactionApi,
  type Transaction,
} from "@solana/kit";
import { getCloseAccountInstruction as getTokenCloseInstruction } from "@solana-program/token";
import {
  getCloseAccountInstruction as getToken2022CloseInstruction,
  getHarvestWithheldTokensToMintInstruction,
} from "@solana-program/token-2022";
import { COMPUTE_BUDGET_PROGRAM_ADDRESS, PACKET_LIMIT_BYTES, validateInstructions, type CloseAccountPlan, type CloseBatch, type CloseCandidate } from "@/core/cleanup";

/** The CU limit used for the sizing simulation (the runtime maximum); the real limit replaces it. */
export const SIMULATION_UNIT_LIMIT = 1_400_000;
/** Default priority fee price (micro-lamports per CU). Small: a cleanup is never urgent. */
export const DEFAULT_MICRO_LAMPORTS_PER_UNIT = 1_000n;

export interface CleanupLifetime {
  blockhash: string;
  lastValidBlockHeight: bigint;
}

export interface ComputeBudgetChoice {
  unitLimit: number;
  microLamportsPerUnit: bigint;
}

export interface CleanupSimulation {
  /** The simulation's transaction error, or null when it succeeded. */
  err: unknown;
  unitsConsumed: bigint | null;
  logs: readonly string[] | null;
  /** Lamports per static account key of the transaction before and after; null when the node does not return them. */
  preBalances?: readonly bigint[] | null;
  postBalances?: readonly bigint[] | null;
}

/** Simulates a base64 wire transaction. In the browser: `simulateWithRpc(createBrowserRpc())`. */
export type SimulateCleanup = (wire: Base64EncodedWireTransaction) => Promise<CleanupSimulation>;

export type BuiltCleanupTransaction =
  | {
      ok: true;
      batchIndex: number;
      accounts: CloseCandidate[];
      /** Lamports this transaction returns to the owner (before the network fee). */
      lamports: string;
      /** Unsigned: the owner's signature slot is empty until the wallet signs. */
      transaction: Transaction;
      wire: Base64EncodedWireTransaction;
      bytes: number;
      computeUnitLimit: number;
      simulation: CleanupSimulation;
    }
  | { ok: false; batchIndex: number; accounts: CloseCandidate[]; lamports: string; reason: "simulation_failed"; simulation: CleanupSimulation };

export class CleanupBuildError extends Error {
  override name = "CleanupBuildError";
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

/** ComputeBudget `setComputeUnitLimit` and `setComputeUnitPrice`, encoded by hand (2 tiny fixed layouts). */
export function computeBudgetInstructions(budget: ComputeBudgetChoice): Instruction[] {
  const programAddress = address(COMPUTE_BUDGET_PROGRAM_ADDRESS);
  return [
    { programAddress, accounts: [], data: Uint8Array.of(2, ...u32le(budget.unitLimit)) },
    { programAddress, accounts: [], data: Uint8Array.of(3, ...u64le(budget.microLamportsPerUnit)) },
  ];
}

function closeInstructions(candidate: CloseCandidate, owner: Address): Instruction[] {
  const account = address(candidate.address);
  // The owner is the close authority and a signer; the noop signer only marks the role, it never signs.
  const input = { account, destination: owner, owner: createNoopSigner(owner) };
  if (candidate.program === "token") return [getTokenCloseInstruction(input)];
  const close = getToken2022CloseInstruction(input);
  if (!candidate.harvest) return [close];
  return [getHarvestWithheldTokensToMintInstruction({ mint: address(candidate.mint), sources: [account] }), close];
}

/** The instructions of one batch, in order: ComputeBudget, then per account (harvest +) close. */
export function cleanupInstructions(batch: CloseBatch, owner: string, budget: ComputeBudgetChoice): Instruction[] {
  const payer = address(owner);
  return [...computeBudgetInstructions(budget), ...batch.accounts.flatMap((c) => closeInstructions(c, payer))];
}

/** Compiles a batch into an unsigned v0 transaction, after the allowlist and size checks. */
export function compileCleanupTransaction(batch: CloseBatch, owner: string, lifetime: CleanupLifetime, budget: ComputeBudgetChoice): { transaction: Transaction; bytes: number } {
  const instructions = cleanupInstructions(batch, owner, budget);
  const check = validateInstructions(instructions, owner);
  if (!check.ok) throw new CleanupBuildError(`instruction ${check.index} rejected by the allowlist: ${check.reason}`);
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(owner), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: toBlockhash(lifetime.blockhash), lastValidBlockHeight: lifetime.lastValidBlockHeight }, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const transaction = compileTransaction(message);
  const signers = Object.keys(transaction.signatures);
  if (signers.length !== 1 || signers[0] !== owner) throw new CleanupBuildError("the owner must be the only signer");
  const bytes = getTransactionSize(transaction);
  if (bytes > PACKET_LIMIT_BYTES) throw new CleanupBuildError(`transaction is ${bytes} bytes, above the ${PACKET_LIMIT_BYTES}-byte limit`);
  return { transaction, bytes };
}

/** Simulated units plus 10% and 1 000 CU of headroom, capped at the runtime maximum. */
export function unitLimitFromSimulation(unitsConsumed: bigint): number {
  const limit = unitsConsumed + unitsConsumed / 10n + 1_000n;
  return Number(limit > BigInt(SIMULATION_UNIT_LIMIT) ? BigInt(SIMULATION_UNIT_LIMIT) : limit);
}

export interface BuildCleanupInput {
  plan: CloseAccountPlan;
  lifetime: CleanupLifetime;
  simulate: SimulateCleanup;
  microLamportsPerUnit?: bigint;
}

async function buildBatch(input: BuildCleanupInput, batch: CloseBatch, batchIndex: number): Promise<BuiltCleanupTransaction> {
  const { plan, lifetime, simulate } = input;
  const microLamportsPerUnit = input.microLamportsPerUnit ?? DEFAULT_MICRO_LAMPORTS_PER_UNIT;
  const base = { batchIndex, accounts: batch.accounts, lamports: batch.lamports };
  const probe = compileCleanupTransaction(batch, plan.owner, lifetime, { unitLimit: SIMULATION_UNIT_LIMIT, microLamportsPerUnit });
  const simulation = await simulate(getBase64EncodedWireTransaction(probe.transaction));
  if (simulation.err !== null || simulation.unitsConsumed === null) return { ok: false, ...base, reason: "simulation_failed", simulation };
  const computeUnitLimit = unitLimitFromSimulation(simulation.unitsConsumed);
  const { transaction, bytes } = compileCleanupTransaction(batch, plan.owner, lifetime, { unitLimit: computeUnitLimit, microLamportsPerUnit });
  return { ok: true, ...base, transaction, wire: getBase64EncodedWireTransaction(transaction), bytes, computeUnitLimit, simulation };
}

/** One unsigned transaction per plan batch, in plan order. Simulations run one after another. */
export async function buildCleanupTransactions(input: BuildCleanupInput): Promise<BuiltCleanupTransaction[]> {
  const out: BuiltCleanupTransaction[] = [];
  for (const [index, batch] of input.plan.batches.entries()) out.push(await buildBatch(input, batch, index));
  return out;
}

/**
 * A `SimulateCleanup` over a kit RPC (the browser's /api/rpc client). `replaceRecentBlockhash: true` because a
 * `sigVerify: false` simulation still checks the blockhash (M4-01 handoff).
 */
export function simulateWithRpc(rpc: Rpc<SimulateTransactionApi>): SimulateCleanup {
  return async (wire) => {
    const { value } = await rpc
      .simulateTransaction(wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" })
      .send();
    return {
      err: value.err ?? null,
      unitsConsumed: value.unitsConsumed ?? null,
      logs: value.logs ?? null,
      preBalances: value.preBalances ?? null,
      postBalances: value.postBalances ?? null,
    };
  };
}

/**
 * Lamports each closed account gives back in `simulation` of `transaction` (pre − post balance of its account key),
 * keyed by account address; null when the simulation carries no balances. M4-03 shows these per account.
 */
export function simulatedLamportsPerAccount(transaction: Transaction, accounts: readonly CloseCandidate[], simulation: CleanupSimulation): Map<string, string> | null {
  const { preBalances: pre, postBalances: post } = simulation;
  if (!pre || !post) return null;
  const keys = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes).staticAccounts;
  const out = new Map<string, string>();
  for (const candidate of accounts) {
    const i = keys.indexOf(address(candidate.address));
    if (i < 0 || pre[i] === undefined || post[i] === undefined) return null;
    out.set(candidate.address, (BigInt(pre[i]) - BigInt(post[i])).toString());
  }
  return out;
}
