// M4-02 case 6 and the batch-size measurement: the largest batch the real builder can fit in the 1232-byte packet,
// with SPL Token and Token-2022 mixed, and a full batch of that size landing on LiteSVM. The numbers printed here
// are the ones behind CLOSE_BATCH_UNITS (src/core/cleanup/plan.ts) and posted on issue #36.
import { describe, expect, it } from "vitest";
import type { Address } from "@solana/kit";
import { buildCleanupTransactions, compileCleanupTransaction, SIMULATION_UNIT_LIMIT } from "@/adapters/solana/cleanup-tx";
import { batchCandidates, CLOSE_BATCH_UNITS, PACKET_LIMIT_BYTES, planClose, priorityFeeLamports, type CloseBatch, type CloseCandidate } from "@/core/cleanup";
import { balance, BASE_FEE_LAMPORTS, feeMint, FailedTransactionMetadata, lifetimeOf, newChain, randomAddress, readState, signAndSend, splMint, svmSimulate, tokenAccount, type Chain } from "./svm";

const BUDGET = { unitLimit: SIMULATION_UNIT_LIMIT, microLamportsPerUnit: 1_000n };
const OWNER = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";

const plain = (i: number): CloseCandidate => ({ address: randomAddress(), program: i % 2 === 0 ? "token" : "token-2022", mint: randomAddress(), lamports: "2039280", harvest: false });
const harvested = (): CloseCandidate => ({ address: randomAddress(), program: "token-2022", mint: randomAddress(), lamports: "2074080", harvest: true });
const asBatch = (accounts: CloseCandidate[]): CloseBatch => ({ accounts, lamports: "0" });
const bytesOf = (accounts: CloseCandidate[]) => compileCleanupTransaction(asBatch(accounts), OWNER, { blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM", lastValidBlockHeight: 1n }, BUDGET).bytes;

/** Largest count of accounts (`prefix`, then `make(i)`) the builder compiles; the builder refuses the next one. */
function largestFit(prefix: CloseCandidate[], make: (i: number) => CloseCandidate): { count: number; bytes: number; overBytes: number } {
  const accounts = [...prefix];
  let bytes = 0;
  for (let i = accounts.length; ; i++) {
    const next = [...accounts, make(i)];
    try {
      bytes = bytesOf(next);
    } catch (error) {
      // The builder's refusal names the size it would have had.
      const over = /transaction is (\d+) bytes/.exec(error instanceof Error ? error.message : "");
      if (!over) throw error;
      return { count: accounts.length, bytes, overBytes: Number(over[1]) };
    }
    accounts.push(next[next.length - 1]!);
  }
}

describe("batch size (measured with the real builder)", () => {
  it(`fits exactly ${CLOSE_BATCH_UNITS} close units in ${PACKET_LIMIT_BYTES} bytes, mixed programs, with and without harvests`, () => {
    const plainFit = largestFit([], plain);
    const harvestFit = largestFit([plain(0)], harvested);
    console.log(`[M4-02 batch size] plain mixed closes: ${plainFit.count} accounts = ${plainFit.bytes} bytes; one more = ${plainFit.overBytes} bytes, refused`);
    console.log(`[M4-02 batch size] 1 SPL close + ${harvestFit.count - 1} harvest+close (distinct mints): ${harvestFit.count} accounts = ${harvestFit.bytes} bytes; one more = ${harvestFit.overBytes} bytes, refused`);
    expect(plainFit.count).toBe(CLOSE_BATCH_UNITS);
    expect(plainFit.bytes).toBeLessThanOrEqual(PACKET_LIMIT_BYTES);
    // A harvest-and-close costs 2 units: the worst-case harvest batch is 1 + 2·12 = 25 units.
    expect(1 + 2 * (harvestFit.count - 1)).toBe(CLOSE_BATCH_UNITS);
    // The planner's batches always compile.
    const worst = batchCandidates([plain(0), ...Array.from({ length: 40 }, harvested)]);
    for (const b of worst) expect(bytesOf(b.accounts)).toBeLessThanOrEqual(PACKET_LIMIT_BYTES);
    const mixed = batchCandidates(Array.from({ length: 60 }, (_, i) => plain(i)));
    for (const b of mixed) expect(bytesOf(b.accounts)).toBeLessThanOrEqual(PACKET_LIMIT_BYTES);
  });
});

async function landFullBatch(chain: Chain, addresses: Address[]): Promise<{ bytes: number; units: bigint }> {
  const plan = planClose(addresses.map((a) => readState(chain.svm, a)), chain.owner.address);
  expect(plan.batches).toHaveLength(1);
  const [built] = await buildCleanupTransactions({ plan, lifetime: lifetimeOf(chain.svm), simulate: svmSimulate(chain) });
  if (!built?.ok) throw new Error(`simulation failed: ${String(built?.simulation.err)}`);
  const before = balance(chain.svm, chain.owner.address);
  const out = await signAndSend(chain, built.transaction);
  if (out instanceof FailedTransactionMetadata) throw new Error(out.meta().logs().join("\n"));
  for (const a of addresses) expect(chain.svm.getAccount(a).exists).toBe(false);
  const fee = BASE_FEE_LAMPORTS + priorityFeeLamports(1_000n, BigInt(built.computeUnitLimit));
  expect(balance(chain.svm, chain.owner.address)).toBe(before + BigInt(plan.totalLamports) - fee);
  return { bytes: built.bytes, units: built.simulation.unitsConsumed ?? 0n };
}

describe("6. a full batch at the measured size lands", () => {
  it(`${CLOSE_BATCH_UNITS} empty accounts, SPL Token and Token-2022 mixed, in one transaction`, async () => {
    const chain = await newChain();
    const owner = chain.owner.address;
    const accounts = Array.from({ length: CLOSE_BATCH_UNITS }, (_, i) =>
      i % 2 === 0 ? tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner }) : tokenAccount(chain.svm, { program: "token-2022", mint: feeMint(chain.svm), owner }),
    );
    const { bytes, units } = await landFullBatch(chain, accounts);
    console.log(`[M4-02 batch size] landed: ${CLOSE_BATCH_UNITS} mixed closes, ${bytes} bytes, ${units} CU`);
    expect(bytes).toBeLessThanOrEqual(PACKET_LIMIT_BYTES);
  });

  it("the worst case: 1 SPL close + 12 Token-2022 harvest-and-close accounts with 12 distinct mints", async () => {
    const chain = await newChain();
    const owner = chain.owner.address;
    const accounts = [
      tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner }),
      ...Array.from({ length: (CLOSE_BATCH_UNITS - 1) / 2 }, () =>
        tokenAccount(chain.svm, { program: "token-2022", mint: feeMint(chain.svm), owner, extensions: [{ __kind: "TransferFeeAmount", withheldAmount: 1n }] }),
      ),
    ];
    const { bytes, units } = await landFullBatch(chain, accounts);
    console.log(`[M4-02 batch size] landed: 1 SPL + 12 harvest+close, ${bytes} bytes, ${units} CU`);
    expect(bytes).toBeLessThanOrEqual(PACKET_LIMIT_BYTES);
  });
});
