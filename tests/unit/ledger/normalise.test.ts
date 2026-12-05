// Minimal normaliser (M1-03) over every transaction of the 5 recorded M0-03 wallets. The netting
// invariant: an event's legs sum to the wallet's balance changes in that transaction (bigint equality),
// computed here independently from the raw pre/post balances. M2-01 keeps this test.
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import { normalise, ownerBalanceDeltas, SOL_MINT } from "@/core/ledger/normalise";
import { recordedTransactions, WALLET_SCRIPTS } from "../../helpers/helius-replay";
import { legTotals, ownerTruth as truth } from "../../helpers/ledger-truth";

function legSums(tx: GtfaFullItem, owner: string): Map<string, bigint> {
  return legTotals(normalise(tx, owner));
}

describe("normalise (minimal, M1-03) on the recorded wallets", () => {
  for (const [label, { address, script }] of Object.entries(WALLET_SCRIPTS)) {
    const txs = recordedTransactions(script).map((t) => gtfaFullItemSchema.parse(t));

    it(`${label}: legs sum to the owner's balance deltas for all ${txs.length} transactions`, () => {
      expect(txs.length).toBeGreaterThan(0);
      for (const tx of txs) {
        const sig = tx.transaction.signatures[0];
        expect(legSums(tx, address), sig).toEqual(truth(tx, address));
      }
    });

    it(`${label}: one event per transaction, legs are non-zero u64 strings numbered from 0`, () => {
      for (const tx of txs) {
        const events = normalise(tx, address);
        expect(events).toHaveLength(1);
        const [e] = events;
        expect(e?.signature).toBe(tx.transaction.signatures[0]);
        expect(e?.blockTime.getTime()).toBe((tx.blockTime ?? 0) * 1000);
        e?.legs.forEach((l, i) => {
          expect(l.n).toBe(i);
          expect(l.rawAmount).toMatch(/^[1-9]\d*$/);
          expect(l.role).toBe("trade");
        });
      }
    });
  }

  it("marks failed transactions failed_tx and keeps their fee as the only SOL change", () => {
    const { address, script } = WALLET_SCRIPTS["jupiter-multihop"]!;
    const failed = recordedTransactions(script)
      .map((t) => gtfaFullItemSchema.parse(t))
      .filter((t) => t.meta?.err !== null && t.meta?.err !== undefined);
    expect(failed.length).toBeGreaterThan(0);
    for (const tx of failed) {
      const [e] = normalise(tx, address);
      expect(e?.kind).toBe("failed_tx");
      const sol = ownerBalanceDeltas(tx, address).lamports;
      if (tx.transaction.message.accountKeys.some((k) => (typeof k === "string" ? k : k.pubkey) === address && typeof k !== "string" && k.signer)) {
        expect(sol).toBe(-BigInt(tx.meta?.fee ?? 0));
      }
    }
  });

  it("classifies by direction: swap needs an out and an in; SOL legs use the wSOL mint and are flagged", () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const events = recordedTransactions(script).flatMap((t) => normalise(gtfaFullItemSchema.parse(t), address));
    const kinds = new Set(events.map((e) => e.kind));
    expect(kinds.has("swap")).toBe(true);
    for (const e of events) {
      if (e.kind === "failed_tx") continue;
      const dirs = new Set(e.legs.map((l) => l.direction));
      if (e.kind === "swap") expect([...dirs].sort()).toEqual(["in", "out"]);
      if (e.kind === "transfer_in") expect([...dirs]).toEqual(["in"]);
      if (e.kind === "transfer_out") expect(dirs.has("in")).toBe(false);
      const native = (e.notes as { nativeSolLeg?: number } | null)?.nativeSolLeg;
      if (native !== undefined) expect(e.legs[native]?.mint).toBe(SOL_MINT);
    }
  });

  it("rejects a transaction without blockTime instead of inventing one", () => {
    const { address, script } = WALLET_SCRIPTS["token2022-holder"]!;
    const tx = gtfaFullItemSchema.parse(recordedTransactions(script)[0]);
    expect(() => normalise({ ...tx, blockTime: null }, address)).toThrow(/blockTime/);
  });
});
