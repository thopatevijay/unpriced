// prepareCleanup (M4-03, BL-01 7507025171): one account that fails simulation must not hide the closable ones. A
// batch failing with an InstructionError is halved until the failing account stands alone; a transaction-level
// error (no SOL for the fee) is not split. Accounts are the recorded dead-token wallet's real empty accounts.
import { readFileSync } from "node:fs";
import { getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { parseTokenAccounts } from "@/adapters/helius/token-accounts";
import { planClose } from "@/core/cleanup";
import { isFeePayerError, prepareCleanup } from "./cleanup-run";
import type { SimulateCleanup } from "./cleanup-tx";

const fx = JSON.parse(readFileSync("tests/fixtures/helius/rpc-proxy/cleanup-dead-token.json", "utf8")) as { request: { params: [string] }; body: { result: unknown } };
const owner = fx.request.params[0];
const plan = planClose(parseTokenAccounts(fx.body.result, "token").accounts, owner);
const lifetime = { blockhash: "GB87zRrjM5j6bKhGiJx9nsZYBFHuRxaEA8dxiNLyjQt", lastValidBlockHeight: 1n };
const BAD = plan.accounts[6]!.address;

/** Fails any transaction holding BAD with `err`; otherwise each candidate returns its lamports to the owner. */
function simulator(err: unknown, calls: string[][]): SimulateCleanup {
  return async (wire) => {
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    const keys = getCompiledTransactionMessageDecoder().decode(tx.messageBytes).staticAccounts as string[];
    const closing = plan.accounts.filter((c) => keys.includes(c.address));
    calls.push(closing.map((c) => c.address));
    if (keys.includes(BAD)) return { err, unitsConsumed: 0n, logs: [], preBalances: null, postBalances: null };
    const lamports = (k: string) => BigInt(closing.find((c) => c.address === k)?.lamports ?? "0");
    const total = closing.reduce((t, c) => t + BigInt(c.lamports), 0n);
    return {
      err: null,
      unitsConsumed: 5_000n,
      logs: [],
      preBalances: keys.map((k) => (k === owner ? 1_000_000_000n : lamports(k))),
      postBalances: keys.map((k) => (k === owner ? 1_000_000_000n + total : 0n)),
    };
  };
}

describe("prepareCleanup splits a failed batch", () => {
  it("isolates the one failing account and keeps every other account closable", async () => {
    const calls: string[][] = [];
    const out = await prepareCleanup({ plan, lifetime, simulate: simulator({ InstructionError: [2, { Custom: 11 }] }, calls) });
    expect(plan.batches).toHaveLength(1);
    expect(out.failed.map((f) => f.account.address)).toEqual([BAD]);
    const ready = out.batches.flatMap((b) => b.accounts.map((a) => a.address));
    expect(ready.sort()).toEqual(plan.accounts.map((a) => a.address).filter((a) => a !== BAD).sort());
    for (const b of out.batches) expect(b.simulatedLamports).toBe(b.lamports);
    // 10 accounts: log2 halving, far below the 2n − 1 bound.
    expect(calls.length).toBeLessThanOrEqual(2 * plan.accounts.length - 1);
  });

  it("does not split on a transaction-level error: every account fails once", async () => {
    const calls: string[][] = [];
    const out = await prepareCleanup({ plan, lifetime, simulate: simulator("InvalidAccountForFee", calls) });
    expect(calls).toHaveLength(1);
    expect(out.batches).toEqual([]);
    expect(out.failed).toHaveLength(plan.accounts.length);
  });
});

describe("isFeePayerError", () => {
  it("is true for the transaction-level errors of a wallet that cannot pay the fee, and only for those", () => {
    for (const err of ["InvalidAccountForFee", "AccountNotFound", "InsufficientFundsForFee"]) expect(isFeePayerError(err)).toBe(true);
    for (const err of [null, "BlockhashNotFound", { InstructionError: [2, { Custom: 11 }] }, { InsufficientFundsForRent: { account_index: 0 } }]) expect(isFeePayerError(err)).toBe(false);
  });
});
