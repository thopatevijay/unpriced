/**
 * M4-03 devnet proof of the wallet cleanup (ADR 0008), on the code path the cleanup page runs:
 *   planClose (server planner, over getTokenAccountsByOwner as the server sends it) → simulateCleanup (fresh
 *   getMultipleAccounts, re-check, cleanup-tx.ts build + simulateTransaction) → runCleanup (fresh blockhash per
 *   batch, rebuild + re-validate, ONE signature per batch, confirm by getSignatureStatuses).
 * The page's wallet signs and sends; here a devnet TEST keypair does, the only difference. Then it asserts the
 * candidates are closed, the excluded accounts untouched, and the lamports reclaimed equal the simulated total, and
 * writes docs/evidence/devnet-close.md.
 *
 *   pnpm proof:devnet-close -- --keypair ~/.config/solana/unpriced-devnet.json --rpc https://api.devnet.solana.com
 *
 * Refuses (exit 2) unless the RPC's genesis hash is devnet's, checked before the keypair is read. The keypair file
 * lives outside the repo; its secret is never printed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  createKeyPairSignerFromBytes,
  createDefaultRpcTransport,
  createSolanaRpc,
  createSolanaRpcFromTransport,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  signature as toSignature,
  signTransaction,
  type KeyPairSigner,
  type Transaction,
} from "@solana/kit";
import { readTokenAccounts, tokenAccountsRequest } from "../src/adapters/helius/token-accounts";
import { readFreshAccounts, rpcSignReads, runCleanup, simulateCleanup, type BatchOutcome } from "../src/adapters/solana/cleanup-run";
import { planClose, type CloseAccountPlan, type TokenAccountState, type TokenProgramKind } from "../src/core/cleanup";
import { setUpAccounts, type SetupResult } from "./devnet-close-setup";
import { assertDevnet, DEVNET_GENESIS_HASH, NotDevnetError, safeUrl } from "./devnet-guard";
import { writeEvidence, type ProofRecord } from "./devnet-close-evidence";

const MIN_LAMPORTS = 60_000_000n; // ~0.06 SOL covers the set-up rent and fees of one run
type DevnetRpc = ReturnType<typeof createSolanaRpc>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(15_000, 1_000 * 2 ** attempt) + Math.floor(Math.random() * 500);
const isRateLimited = (e: unknown) => /\b429\b|too many requests/i.test(e instanceof Error ? `${e.message} ${JSON.stringify((e as { context?: unknown }).context ?? {})}` : String(e));

/** The public devnet RPC rate-limits bursts (HTTP 429): every call retries with backoff and jitter, up to 8 times. */
function devnetRpc(rpcUrl: string): DevnetRpc {
  const base = createDefaultRpcTransport({ url: rpcUrl });
  const transport: typeof base = async (config) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await base(config);
      } catch (error) {
        if (attempt >= 8 || !isRateLimited(error)) throw error;
        await sleep(backoff(attempt));
      }
    }
  };
  return createSolanaRpcFromTransport(transport) as DevnetRpc;
}

async function fetchWithRetry(url: string, body: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body });
    if (res.status !== 429 || attempt >= 8) return res;
    await sleep(backoff(attempt));
  }
}

function args(argv: string[]): { keypair: string; rpc: string; out: string } {
  const rest = argv.filter((a) => a !== "--");
  const get = (flag: string): string | undefined => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const keypair = get("--keypair");
  const rpc = get("--rpc");
  if (!keypair || !rpc) throw new Error("usage: pnpm proof:devnet-close -- --keypair <path> --rpc <devnet RPC URL>");
  return { keypair, rpc, out: get("--out") ?? "docs/evidence/devnet-close.md" };
}

async function loadKeypair(path: string): Promise<KeyPairSigner> {
  const bytes = JSON.parse(readFileSync(path.replace(/^~(?=\/)/, process.env.HOME ?? "~"), "utf8")) as unknown;
  if (!Array.isArray(bytes) || bytes.length !== 64) throw new Error("the keypair file must be a solana-keygen JSON array of 64 bytes");
  return createKeyPairSignerFromBytes(Uint8Array.from(bytes as number[]));
}

async function ensureFunds(rpc: DevnetRpc, owner: KeyPairSigner): Promise<bigint> {
  const { value } = await rpc.getBalance(owner.address, { commitment: "confirmed" }).send();
  if (value >= MIN_LAMPORTS) return value;
  throw new Error(`the test wallet ${owner.address} holds ${value} lamports on devnet; it needs ${MIN_LAMPORTS}. The devnet RPC faucet is closed: fund it at https://faucet.solana.com, or with "solana transfer ${owner.address} 0.5 --allow-unfunded-recipient --url devnet" from your own devnet wallet (prerequisite P-25)`);
}

/** The server planner's read, as the server sends it (tokenAccountsRequest), over the devnet RPC. */
async function readAccountsLikeServer(rpcUrl: string, owner: string): Promise<TokenAccountState[]> {
  return readTokenAccounts(
    {
      tokenAccountsByOwner: async (o: string, program: TokenProgramKind) => {
        const { method, params } = tokenAccountsRequest(o, program);
        const res = await fetchWithRetry(rpcUrl, JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
        const body = (await res.json()) as { result?: unknown };
        return { result: body.result, attempts: 1 };
      },
    },
    owner,
  );
}

/** The devnet stand-in for the wallet's signAndSendTransaction: the test keypair signs ONE transaction and sends it. */
function keypairSignAndSend(rpc: DevnetRpc, owner: KeyPairSigner) {
  return async (tx: Transaction): Promise<string> => {
    const signed = await signTransaction([owner.keyPair], tx);
    await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
    return getSignatureFromTransaction(signed);
  };
}

/** Owner balance change + fee of each confirmed close transaction: the lamports it returned. */
async function reclaimed(rpc: DevnetRpc, signatures: string[]): Promise<{ lamports: bigint; fees: bigint }> {
  let lamports = 0n;
  let fees = 0n;
  for (const sig of signatures) {
    const tx = await rpc.getTransaction(toSignature(sig), { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "json" }).send();
    if (!tx?.meta) throw new Error(`no transaction meta for ${sig}`);
    const fee = BigInt(tx.meta.fee);
    lamports += BigInt(tx.meta.postBalances[0]!) - BigInt(tx.meta.preBalances[0]!) + fee;
    fees += fee;
  }
  return { lamports, fees };
}

function check(ok: boolean, what: string, failures: string[]): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures.push(what);
}

function checkPlan(plan: CloseAccountPlan, setup: SetupResult, failures: string[]): void {
  const candidates = new Set(plan.accounts.map((c) => c.address));
  const excluded = new Map(plan.exclusions.map((e) => [e.address, e.reasons]));
  check([...setup.emptySpl, ...setup.emptyT22].every((a) => candidates.has(a)), "every new empty account is a close candidate", failures);
  check(plan.accounts.find((c) => c.address === setup.withheldT22)?.harvest === true, "the Token-2022 account with a withheld fee is harvested first", failures);
  check(setup.nonZero.every((a) => excluded.get(a)?.includes("non_zero_balance")), "accounts holding tokens are excluded (non_zero_balance)", failures);
  check(excluded.get(setup.frozen)?.includes("frozen") === true, "the frozen account is excluded (frozen)", failures);
}

async function prove(rpcUrl: string, owner: KeyPairSigner, failures: string[]): Promise<ProofRecord> {
  const rpc = devnetRpc(rpcUrl);
  const startBalance = await ensureFunds(rpc, owner);
  console.log(`devnet test wallet ${owner.address}: ${startBalance} lamports`);
  const setup = await setUpAccounts(rpc, owner);
  console.log(`set-up: ${setup.signatures.length} devnet transactions`);
  const plan = planClose(await readAccountsLikeServer(rpcUrl, owner.address), owner.address);
  checkPlan(plan, setup, failures);
  const before = await readFreshAccounts(rpc, plan.exclusions.map((e) => e.address));
  const simulated = await simulateCleanup(rpc, plan);
  check(simulated.changed.length === 0 && simulated.failed.length === 0, "simulation: nothing changed since planning, no batch failed", failures);
  const outcomes: BatchOutcome[] = [];
  const run = await runCleanup(simulated.batches, owner.address, { ...rpcSignReads(rpc), signAndSend: keypairSignAndSend(rpc, owner) }, (_i, o) => outcomes.push(o));
  check(run.stoppedAt === null, `every batch closed (${outcomes.map((o) => o.status).join(", ")})`, failures);
  const closeSigs = outcomes.flatMap((o) => (o.status === "closed" ? [o.signature] : []));
  const after = await readFreshAccounts(rpc, [...plan.accounts.map((c) => c.address), ...plan.exclusions.map((e) => e.address)]);
  check(plan.accounts.every((c) => after.get(c.address) === null), "every candidate account is closed (gone on chain)", failures);
  check(plan.exclusions.every((e) => JSON.stringify(after.get(e.address)) === JSON.stringify(before.get(e.address))), "every excluded account is untouched", failures);
  const simulatedTotal = simulated.batches.reduce((t, b) => t + BigInt(b.simulatedLamports), 0n);
  const back = await reclaimed(rpc, closeSigs);
  check(back.lamports === simulatedTotal, `lamports reclaimed ${back.lamports} = simulated ${simulatedTotal}`, failures);
  return { owner: owner.address, rpc: safeUrl(rpcUrl), genesis: DEVNET_GENESIS_HASH, setup, plan, simulated, closeSigs, simulatedTotal, reclaimed: back.lamports, fees: back.fees, failures };
}

async function main(): Promise<number> {
  const opts = args(process.argv.slice(2));
  const rpc = createSolanaRpc(opts.rpc);
  await assertDevnet(() => rpc.getGenesisHash().send(), opts.rpc);
  console.log(`devnet confirmed (genesis ${DEVNET_GENESIS_HASH})`);
  const owner = await loadKeypair(opts.keypair);
  const failures: string[] = [];
  const record = await prove(opts.rpc, owner, failures);
  writeFileSync(opts.out, writeEvidence(record, new Date()));
  console.log(`wrote ${opts.out}`);
  return failures.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(error instanceof NotDevnetError ? 2 : 1);
  },
);
