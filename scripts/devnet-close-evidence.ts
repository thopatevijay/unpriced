// Writes docs/evidence/devnet-close.md from a devnet close-proof run (M4-03). Measured values only: every signature
// links to the devnet explorer, every lamport figure comes from the simulation or the confirmed transactions.
import type { SimulatedCleanup } from "../src/adapters/solana/cleanup-run";
import type { CloseAccountPlan } from "../src/core/cleanup";
import type { SetupResult } from "./devnet-close-setup";

export interface ProofRecord {
  owner: string;
  rpc: string;
  genesis: string;
  setup: SetupResult;
  plan: CloseAccountPlan;
  simulated: SimulatedCleanup;
  closeSigs: string[];
  simulatedTotal: bigint;
  reclaimed: bigint;
  fees: bigint;
  failures: string[];
}

const tx = (sig: string): string => `[\`${sig.slice(0, 8)}…${sig.slice(-8)}\`](https://explorer.solana.com/tx/${sig}?cluster=devnet)`;
const acct = (a: string): string => `[\`${a}\`](https://explorer.solana.com/address/${a}?cluster=devnet)`;

function closesTable(r: ProofRecord): string[] {
  const rows = r.simulated.batches.map((b, i) => `| ${i + 1} | ${b.accounts.length} | ${b.simulatedLamports} | ${r.closeSigs[i] ? tx(r.closeSigs[i]!) : "not sent"} |`);
  return ["| Batch | Accounts | Lamports (simulated) | Signature |", "|---|---|---|---|", ...rows];
}

function closedTable(r: ProofRecord): string[] {
  const simulated = Object.assign({}, ...r.simulated.batches.map((b) => b.simulated)) as Record<string, string>;
  const rows = r.plan.accounts.map((c) => `| ${acct(c.address)} | ${c.program} | ${c.harvest ? "yes" : "no"} | ${c.lamports} | ${simulated[c.address] ?? "–"} |`);
  return ["| Account | Program | Withheld fee harvested first | Lamports (planned) | Lamports (simulated) |", "|---|---|---|---|---|", ...rows];
}

function excludedTable(r: ProofRecord): string[] {
  const rows = r.plan.exclusions.map((e) => `| ${acct(e.address)} | ${e.program} | ${e.amount} | ${e.reasons.join(", ")} |`);
  return ["| Account | Program | Token amount | Reasons (left untouched) |", "|---|---|---|---|", ...rows];
}

export function writeEvidence(r: ProofRecord, at: Date): string {
  const ok = r.failures.length === 0;
  return [
    "# Devnet proof: closing empty token accounts (M4-03, ADR 0008)",
    "",
    `Run ${at.toISOString()} by \`pnpm proof:devnet-close\` on **devnet** (genesis hash \`${r.genesis}\`, RPC \`${r.rpc}\`).`,
    `Test wallet ${acct(r.owner)}: a devnet test keypair kept outside the repo. Result: **${ok ? "all checks passed" : `${r.failures.length} check(s) failed`}**.`,
    "",
    "The run uses the cleanup page's own code: `planClose` over `getTokenAccountsByOwner` (as the server sends it), then",
    "`simulateCleanup` (fresh `getMultipleAccounts`, re-check, `cleanup-tx.ts` build, `simulateTransaction`), then",
    "`runCleanup` (a fresh blockhash per batch, rebuild and re-validate against the instruction allowlist, one signature",
    "per batch, confirmation by `getSignatureStatuses`). Only the signer differs: the page's wallet, here the test keypair.",
    "",
    "## Set-up (this run)",
    "",
    `- SPL Token: ${r.setup.emptySpl.length} empty accounts, 1 holding 5 tokens, 1 empty and frozen by the mint's freeze authority.`,
    `- Token-2022 (1% transfer fee): ${r.setup.emptyT22.length} empty accounts, one of them holding a withheld transfer fee; the source account keeps a balance.`,
    `- ${r.setup.signatures.length} set-up transactions: ${r.setup.signatures.map(tx).join(", ")}.`,
    "",
    "## Close transactions (signed one at a time)",
    "",
    ...closesTable(r),
    "",
    `## Accounts closed (${r.plan.accounts.length})`,
    "",
    ...closedTable(r),
    "",
    `## Accounts excluded (${r.plan.exclusions.length}), left untouched`,
    "",
    "Includes accounts left by earlier runs of this proof on the same test wallet.",
    "",
    ...excludedTable(r),
    "",
    "## Lamports",
    "",
    "| Simulated total | Reclaimed (owner balance change + network fee, per confirmed transaction) | Network fees paid | Equal |",
    "|---|---|---|---|",
    `| ${r.simulatedTotal} | ${r.reclaimed} | ${r.fees} | ${r.simulatedTotal === r.reclaimed ? "yes" : "NO"} |`,
    "",
    ...(ok ? [] : ["## Failed checks", "", ...r.failures.map((f) => `- ${f}`), ""]),
  ].join("\n");
}
