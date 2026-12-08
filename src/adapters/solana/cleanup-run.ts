// Cleanup run (ADR 0008, M4-03): simulate the plan's batches, then sign and send them one at a time. Shared by the
// cleanup page (the user's wallet signs and sends) and scripts/devnet-close-proof.ts (a devnet test keypair signs),
// so the proof exercises the code path the UI runs. Browser-safe; nothing here holds a key.
//   prepare: each batch is built and simulated (cleanup-tx.ts). A batch that fails simulation is split in halves and
//            retried, so one bad account never hides the closable ones (BL-01 7507025171); an account that fails on
//            its own is reported and left out.
//   sign:    per batch: a fresh blockhash → the transaction is rebuilt and re-validated (allowlist, size) → ONE
//            transaction is handed to the signer (one wallet prompt) → confirmed via getSignatureStatuses.
import {
  address,
  signature,
  type GetLatestBlockhashApi,
  type GetMultipleAccountsApi,
  type GetSignatureStatusesApi,
  type Rpc,
  type SimulateTransactionApi,
  type Transaction,
} from "@solana/kit";
import {
  recheckPlan,
  type ChangedAccount,
  type CloseAccountPlan,
  type CloseBatch,
  type CloseCandidate,
  type TokenAccountState,
} from "@/core/cleanup";
import {
  buildCleanupTransactions,
  compileCleanupTransaction,
  DEFAULT_MICRO_LAMPORTS_PER_UNIT,
  simulatedLamportsPerAccount,
  type CleanupLifetime,
  type CleanupSimulation,
  type SimulateCleanup,
  simulateWithRpc,
} from "./cleanup-tx";
import { parseFreshTokenAccounts } from "./token-account-state";

/** A simulated batch, ready to sign: the compute-unit limit and the lamports per account come from its simulation. */
export interface PreparedBatch {
  accounts: CloseCandidate[];
  /** Planned lamports (the accounts' balances at the fresh read). */
  lamports: string;
  computeUnitLimit: number;
  /** Lamports per account address that the simulation returned to the owner. */
  simulated: Record<string, string>;
  /** Sum of `simulated`. */
  simulatedLamports: string;
}

export interface FailedAccount {
  account: CloseCandidate;
  simulation: CleanupSimulation;
}

export interface PrepareResult {
  batches: PreparedBatch[];
  failed: FailedAccount[];
}

export interface PrepareInput {
  plan: CloseAccountPlan;
  lifetime: CleanupLifetime;
  simulate: SimulateCleanup;
  /** Upper bound on simulations (splitting included); the rest fail as unsimulated. Default 120. */
  maxSimulations?: number;
}

const sum = (values: Iterable<string>): string => [...values].reduce((t, v) => t + BigInt(v), 0n).toString();

/** Splits a batch's accounts into two halves (order kept); each half fits, since the whole did. */
function halves(batch: CloseBatch): CloseBatch[] {
  const mid = Math.ceil(batch.accounts.length / 2);
  return [batch.accounts.slice(0, mid), batch.accounts.slice(mid)].map((accounts) => ({ accounts, lamports: sum(accounts.map((a) => a.lamports)) }));
}

/**
 * True when a failed simulation points at one instruction (`{InstructionError: [index, …]}`): splitting the batch can
 * isolate that account. A transaction-level error (no SOL for the fee, a bad blockhash) fails every half the same
 * way, so such a batch is not split.
 */
export function isInstructionError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "InstructionError" in err;
}

/**
 * Transaction-level errors that mean the fee payer (the owner) cannot pay the network fee: a wallet with 0 SOL is
 * `InvalidAccountForFee` on mainnet (measured 2026-12-08, the demo wallet 21Nhije…), `AccountNotFound` on older
 * nodes; too little SOL is `InsufficientFundsForFee`. No close ran, so the accounts themselves are not at fault.
 */
export const FEE_PAYER_ERRORS: readonly string[] = ["InvalidAccountForFee", "AccountNotFound", "InsufficientFundsForFee"];

export function isFeePayerError(err: unknown): boolean {
  return typeof err === "string" && FEE_PAYER_ERRORS.includes(err);
}

/** Builds and simulates every batch of `plan`, splitting failed batches until each failing account stands alone. */
export async function prepareCleanup(input: PrepareInput): Promise<PrepareResult> {
  const queue: CloseBatch[] = [...input.plan.batches];
  const batches: PreparedBatch[] = [];
  const failed: FailedAccount[] = [];
  let budget = input.maxSimulations ?? 120;
  while (queue.length > 0) {
    const batch = queue.shift()!;
    if (budget <= 0) {
      failed.push(...batch.accounts.map((account) => ({ account, simulation: { err: "not_simulated", unitsConsumed: null, logs: null } })));
      continue;
    }
    budget -= 1;
    const [built] = await buildCleanupTransactions({ ...input, plan: { ...input.plan, batches: [batch] } });
    if (!built) continue;
    const simulated = built.ok ? simulatedLamportsPerAccount(built.transaction, built.accounts, built.simulation) : null;
    if (built.ok && simulated) {
      batches.push({ accounts: batch.accounts, lamports: batch.lamports, computeUnitLimit: built.computeUnitLimit, simulated: Object.fromEntries(simulated), simulatedLamports: sum(simulated.values()) });
    } else if (batch.accounts.length > 1 && isInstructionError(built.simulation.err)) {
      queue.unshift(...halves(batch));
    } else {
      failed.push(...batch.accounts.map((account) => ({ account, simulation: built.simulation })));
    }
  }
  return { batches, failed };
}

export type BatchOutcome =
  | { status: "closed"; signature: string }
  | { status: "rejected" }
  | { status: "failed"; signature: string | null; error: string }
  | { status: "unconfirmed"; signature: string };

export type SignatureState = "confirmed" | "failed" | "pending";

export interface SignDeps {
  /** A fresh blockhash, fetched for every batch. */
  latestBlockhash: () => Promise<CleanupLifetime>;
  /** Signs and sends exactly ONE transaction (one wallet prompt); resolves to its base58 signature. */
  signAndSend: (transaction: Transaction) => Promise<string>;
  signatureState: (signature: string) => Promise<SignatureState>;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for confirmation (default 60 s) and how often to ask (default 1.5 s). */
  confirmTimeoutMs?: number;
  pollMs?: number;
  microLamportsPerUnit?: bigint;
  /** Called once the wallet has sent the transaction, before confirmation starts. */
  onSent?: (signature: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** True when the wallet reports that the user declined (EIP-1193 / Wallet Standard code 4001, or the usual wording). */
export function isUserRejection(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 4; depth += 1) {
    const { code, message, cause } = e as { code?: unknown; message?: unknown; cause?: unknown };
    if (code === 4001) return true;
    if (typeof message === "string" && /reject|declin|denied|cancel/i.test(message)) return true;
    e = cause;
  }
  return false;
}

async function confirm(signature: string, deps: SignDeps): Promise<BatchOutcome> {
  const sleep = deps.sleep ?? defaultSleep;
  const pollMs = deps.pollMs ?? 1_500;
  for (let waited = 0; waited <= (deps.confirmTimeoutMs ?? 60_000); waited += pollMs) {
    const state = await deps.signatureState(signature).catch((): SignatureState => "pending");
    if (state === "confirmed") return { status: "closed", signature };
    if (state === "failed") return { status: "failed", signature, error: "transaction_failed" };
    await sleep(pollMs);
  }
  return { status: "unconfirmed", signature };
}

/** Signs, sends and confirms one batch: fresh blockhash → rebuild and re-validate → one signature → confirm. */
export async function signBatch(batch: PreparedBatch, owner: string, deps: SignDeps): Promise<BatchOutcome> {
  const lifetime = await deps.latestBlockhash();
  const microLamportsPerUnit = deps.microLamportsPerUnit ?? DEFAULT_MICRO_LAMPORTS_PER_UNIT;
  const { transaction } = compileCleanupTransaction(batch, owner, lifetime, { unitLimit: batch.computeUnitLimit, microLamportsPerUnit });
  let signature: string;
  try {
    signature = await deps.signAndSend(transaction);
  } catch (error) {
    if (isUserRejection(error)) return { status: "rejected" };
    return { status: "failed", signature: null, error: error instanceof Error ? error.message.slice(0, 200) : "send_failed" };
  }
  deps.onSent?.(signature);
  return confirm(signature, deps);
}

export interface RunResult {
  outcomes: BatchOutcome[];
  /** Index of the batch that stopped the run, or null when every batch closed. */
  stoppedAt: number | null;
}

/** Every batch in order, one signature at a time; the first batch that does not close stops the run. */
export async function runCleanup(batches: readonly PreparedBatch[], owner: string, deps: SignDeps, onOutcome?: (index: number, outcome: BatchOutcome) => void): Promise<RunResult> {
  const outcomes: BatchOutcome[] = [];
  for (const [index, batch] of batches.entries()) {
    const outcome = await signBatch(batch, owner, deps);
    outcomes.push(outcome);
    onOutcome?.(index, outcome);
    if (outcome.status !== "closed") return { outcomes, stoppedAt: index };
  }
  return { outcomes, stoppedAt: null };
}

/** The read-only RPC methods the simulate step needs (the browser's /api/rpc client, or a devnet RPC). */
export type CleanupReadRpc = Rpc<GetLatestBlockhashApi & GetMultipleAccountsApi & SimulateTransactionApi>;

/** getMultipleAccounts takes at most 100 addresses per call (the /api/rpc limit too). */
const ACCOUNTS_PER_READ = 100;

/** Fresh state of `addresses` (jsonParsed, confirmed), read in chunks of 100; null for a gone or non-token account. */
export async function readFreshAccounts(rpc: CleanupReadRpc, addresses: readonly string[]): Promise<Map<string, TokenAccountState | null>> {
  const out = new Map<string, TokenAccountState | null>();
  for (let i = 0; i < addresses.length; i += ACCOUNTS_PER_READ) {
    const chunk = addresses.slice(i, i + ACCOUNTS_PER_READ);
    const { value } = await rpc
      .getMultipleAccounts(chunk.map((a) => address(a)), { encoding: "jsonParsed", commitment: "confirmed" })
      .send();
    for (const [k, v] of parseFreshTokenAccounts(chunk, value)) out.set(k, v);
  }
  return out;
}

export interface SimulatedCleanup extends PrepareResult {
  changed: ChangedAccount[];
  /** True when a simulation failed because the wallet cannot pay the network fee (`isFeePayerError`). */
  noFeeSol: boolean;
}

/** The Simulate step: re-read every planned account, drop the changed ones, build and simulate the batches. */
export async function simulateCleanup(rpc: CleanupReadRpc, plan: CloseAccountPlan): Promise<SimulatedCleanup> {
  const fresh = await readFreshAccounts(rpc, plan.accounts.map((a) => a.address));
  const rechecked = recheckPlan(plan, fresh);
  const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const lifetime = { blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight };
  const prepared = await prepareCleanup({ plan: rechecked.plan, lifetime, simulate: simulateWithRpc(rpc) });
  return { ...prepared, changed: rechecked.changed, noFeeSol: prepared.failed.some((f) => isFeePayerError(f.simulation.err)) };
}

/** The RPC methods the sign step reads (no send: the signer sends). */
export type CleanupStatusRpc = Rpc<GetLatestBlockhashApi & GetSignatureStatusesApi>;

/** `latestBlockhash` and `signatureState` over a kit RPC (the browser's /api/rpc, or the devnet proof's RPC). */
export function rpcSignReads(rpc: CleanupStatusRpc): Pick<SignDeps, "latestBlockhash" | "signatureState"> {
  return {
    latestBlockhash: async () => {
      const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      return { blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight };
    },
    signatureState: async (sig) => {
      const { value } = await rpc.getSignatureStatuses([signature(sig)]).send();
      const status = value[0];
      if (!status) return "pending";
      if (status.err) return "failed";
      return status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized" ? "confirmed" : "pending";
    },
  };
}
