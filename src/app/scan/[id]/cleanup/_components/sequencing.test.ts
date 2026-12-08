// M4-03 AC2 (sequencing): the page's signing runner (src/adapters/solana/cleanup-run.ts, also the devnet proof's)
// fetches a NEW blockhash for every batch, rebuilds the transaction on it, and hands the signer exactly ONE
// transaction per batch (one wallet prompt), in order; a declined batch stops the sequence. Accounts are the
// recorded dead-token wallet's real empty accounts (tests/fixtures/helius/rpc-proxy/cleanup-dead-token.json).
import { readFileSync } from "node:fs";
import { getBase58Decoder, getCompiledTransactionMessageDecoder, type Transaction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { parseTokenAccounts } from "@/adapters/helius/token-accounts";
import { runCleanup, type PreparedBatch, type SignDeps } from "@/adapters/solana/cleanup-run";
import { batchCandidates, planClose } from "@/core/cleanup";

const fx = JSON.parse(readFileSync("tests/fixtures/helius/rpc-proxy/cleanup-dead-token.json", "utf8")) as { request: { params: [string] }; body: { result: unknown } };
const owner = fx.request.params[0];
const plan = planClose(parseTokenAccounts(fx.body.result, "token").accounts, owner);
// Three batches of the real candidates (4 + 4 + 2), as a long plan is split.
const batches: PreparedBatch[] = batchCandidates(plan.accounts, 4).map((b) => ({ ...b, computeUnitLimit: 20_000, simulated: {}, simulatedLamports: b.lamports }));

const hash = (n: number): string => getBase58Decoder().decode(new Uint8Array(32).fill(n));
const blockhashOf = (tx: Transaction): string => getCompiledTransactionMessageDecoder().decode(tx.messageBytes).lifetimeToken;

function recorder(rejectAt: number | null = null) {
  const log: string[] = [];
  const signed: [Transaction][] = [];
  let hashes = 0;
  const deps: SignDeps = {
    latestBlockhash: async () => {
      hashes += 1;
      log.push(`blockhash ${hashes}`);
      return { blockhash: hash(hashes), lastValidBlockHeight: 1_000n + BigInt(hashes) };
    },
    // The runner passes ONE transaction; the wallet's own API takes an array, so record what one prompt would show.
    signAndSend: async (...args: [Transaction]) => {
      signed.push(args);
      log.push(`sign ${signed.length}`);
      if (signed.length - 1 === rejectAt) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return getBase58Decoder().decode(new Uint8Array(64).fill(signed.length));
    },
    signatureState: async () => "confirmed",
    sleep: async () => {},
  };
  return { deps, log, signed };
}

describe("sequential signing (ADR 0008: one prompt per batch, fresh blockhash per batch)", () => {
  it("signs one transaction per batch, each on a new blockhash fetched just before it", async () => {
    const r = recorder();
    const out = await runCleanup(batches, owner, r.deps);
    expect(batches).toHaveLength(3);
    expect(out.stoppedAt).toBeNull();
    expect(out.outcomes.map((o) => o.status)).toEqual(["closed", "closed", "closed"]);
    expect(r.signed.map((call) => call.length)).toEqual([1, 1, 1]);
    expect(r.log).toEqual(["blockhash 1", "sign 1", "blockhash 2", "sign 2", "blockhash 3", "sign 3"]);
    const used = r.signed.map(([tx]) => blockhashOf(tx));
    expect(used).toEqual([hash(1), hash(2), hash(3)]);
    expect(new Set(used).size).toBe(3);
    // Each transaction carries exactly its own batch's accounts and only the owner signs.
    r.signed.forEach(([tx], i) => {
      const keys = getCompiledTransactionMessageDecoder().decode(tx.messageBytes).staticAccounts;
      for (const a of batches[i]!.accounts) expect(keys).toContain(a.address);
      expect(Object.keys(tx.signatures)).toEqual([owner]);
    });
  });

  it("stops at a declined batch: nothing after it is prompted", async () => {
    const r = recorder(1);
    const out = await runCleanup(batches, owner, r.deps);
    expect(out.outcomes.map((o) => o.status)).toEqual(["closed", "rejected"]);
    expect(out.stoppedAt).toBe(1);
    expect(r.signed).toHaveLength(2);
    expect(r.log).toEqual(["blockhash 1", "sign 1", "blockhash 2", "sign 2"]);
  });
});
