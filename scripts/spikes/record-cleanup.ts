/**
 * M4-03 recorder: the cleanup screen's real mainnet reads for the e2e hero (the pump.fun trader, a real public
 * wallet), so the keyless e2e (hero step 9) and the cleanup component tests replay them. Read-only: the batches
 * are simulated with sigVerify:false, never signed or sent.
 *   - the cleanup-plan endpoint's two `getTokenAccountsByOwner` reads (as the Helius adapter sends them)
 *   - the page's Simulate step, run with the page's own code (`simulateCleanup`) over the recorded-or-live RPC:
 *     `getMultipleAccounts` (jsonParsed) and one `simulateTransaction` per batch, normalised by the proxy's
 *     `decideRpcRequest` exactly as /api/rpc forwards them. The blockhash is the recorded M4-01 one (no live call).
 * Writes tests/fixtures/helius/rpc-proxy/cleanup-<wallet>-*.json. ~2 + 1 per 100 accounts + 1 per batch credits.
 *
 *   pnpm exec tsx --env-file=.env scripts/spikes/record-cleanup.ts hero|dead
 */
import { writeFileSync } from "node:fs";
import { simulateCleanup } from "../../src/adapters/solana/cleanup-run";
import { readTokenAccounts, tokenAccountsRequest } from "../../src/adapters/helius/token-accounts";
import { planClose, type TokenProgramKind } from "../../src/core/cleanup";
import { WALLET_SCRIPTS } from "../../tests/helpers/helius-replay";
import { RPC_PROXY_DIR, replayRpc } from "../../tests/helpers/rpc-proxy-replay";
import { PUBLIC_URL, rpc } from "./helius-client";

// `hero`: the e2e hero (the pump.fun trader; it has no empty token account today, so its page is the empty state).
// `dead`: the public dead-token wallet (tests/fixtures/wallets.json `dead_token_wallet`), which has empty accounts and
// SOL for the fee: plan + Simulate. (The demo wallet has empty accounts but 0 SOL: every simulation is
// InvalidAccountForFee, measured 2026-12-08.)
const WALLETS: Record<string, string> = { hero: WALLET_SCRIPTS["pumpfun-trader"]!.address, dead: "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY" };
const NAME = process.argv[2] ?? "hero";
const HERO = WALLETS[NAME];
if (!HERO) throw new Error(`usage: record-cleanup.ts <${Object.keys(WALLETS).join("|")}>`);
let credits = 0;
let n = 0;

async function live(file: string, method: string, params: unknown[]): Promise<Record<string, unknown>> {
  const request = { jsonrpc: "2.0" as const, id: 1, method, params };
  const out = await rpc(request);
  credits += out.credits;
  if (out.httpStatus !== 200) throw new Error(`${file}: HTTP ${out.httpStatus}`);
  writeFileSync(`${RPC_PROXY_DIR}/${file}.json`, JSON.stringify({ url: PUBLIC_URL, recordedAt: new Date().toISOString(), request, httpStatus: out.httpStatus, body: out.body }, null, 2) + "\n");
  console.log(`${file}: HTTP ${out.httpStatus}, ${out.ms} ms, ${out.credits} credit(s)`);
  return out.body as Record<string, unknown>;
}

const accounts = await readTokenAccounts(
  {
    tokenAccountsByOwner: async (owner: string, program: TokenProgramKind) => {
      const { method, params } = tokenAccountsRequest(owner, program);
      const body = await live(`cleanup-${NAME}-${program}`, method, params);
      return { result: body.result, attempts: 1 };
    },
  },
  HERO,
);
const plan = planClose(accounts, HERO);
console.log(`plan: ${plan.accounts.length} closable, ${plan.exclusions.length} excluded, ${plan.batches.length} batch(es), ${plan.totalLamports} lamports`);
if (plan.accounts.length > 0) {
  const simulated = await simulateCleanup(
    replayRpc((call) => live(`cleanup-${NAME}-${call.method}-${(n += 1)}`, call.method, call.params as unknown[])),
    plan,
  );
  console.log(`simulate: ${simulated.batches.length} batch(es) ready, ${simulated.changed.length} changed, ${simulated.failed.length} failed`);
  for (const b of simulated.batches) console.log(`  batch: ${b.accounts.length} accounts, planned ${b.lamports}, simulated ${b.simulatedLamports}`);
}
console.log(`credits: ${credits}`);
