// Normaliser over every transaction of the 5 recorded M0-03 wallets (M1-03, kept and extended by M2-01).
// The netting invariant: a transaction's legs (over all its events, M4-10) sum to the wallet's balance changes (bigint
// equality, native SOL and wSOL folded), computed independently from the raw pre/post balances.
// netting.property.test.ts extends it to the case fixtures; normalise.cases.test.ts pins exact legs.
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import { normalise, ownerBalanceDeltas, SOL_MINT } from "@/core/ledger/normalise";
import { LEG_ROLES } from "@/core/ledger/types";
import { recordedTransactions, WALLET_SCRIPTS } from "../../helpers/helius-replay";
import { legTotals, ownerTruth as truth } from "../../helpers/ledger-truth";

function legSums(tx: GtfaFullItem, owner: string): Map<string, bigint> {
  return legTotals(normalise(tx, owner));
}

describe("normalise on the recorded wallets", () => {
  for (const [label, { address, script }] of Object.entries(WALLET_SCRIPTS)) {
    const txs = recordedTransactions(script).map((t) => gtfaFullItemSchema.parse(t));

    it(`${label}: legs sum to the owner's balance deltas for all ${txs.length} transactions`, () => {
      expect(txs.length).toBeGreaterThan(0);
      for (const tx of txs) {
        const sig = tx.transaction.signatures[0];
        expect(legSums(tx, address), sig).toEqual(truth(tx, address));
      }
    });

    // M4-10: a post-swap send of a received asset adds a transfer_out event at its instruction index.
    it(`${label}: a main event at ixIndex 0 (plus transfer_out events after it), legs are non-zero u64 strings numbered from 0`, () => {
      for (const tx of txs) {
        const events = normalise(tx, address);
        expect(events[0]?.ixIndex).toBe(0);
        for (const e of events.slice(1)) {
          expect(e.kind).toBe("transfer_out");
          expect(e.ixIndex).toBeGreaterThan(0);
        }
        for (const e of events) {
          expect(e.signature).toBe(tx.transaction.signatures[0]);
          expect(e.blockTime.getTime()).toBe((tx.blockTime ?? 0) * 1000);
          e.legs.forEach((l, i) => {
            expect(l.n).toBe(i);
            expect(l.rawAmount).toMatch(/^[1-9]\d*$/);
            expect(LEG_ROLES).toContain(l.role);
          });
        }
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

  it("classifies by direction of the trade legs; every SOL leg uses the wSOL mint with 9 decimals", () => {
    const { address, script } = WALLET_SCRIPTS["pumpfun-trader"]!;
    const events = recordedTransactions(script).flatMap((t) => normalise(gtfaFullItemSchema.parse(t), address));
    const kinds = new Set(events.map((e) => e.kind));
    expect(kinds.has("swap")).toBe(true);
    for (const e of events) {
      if (e.kind === "failed_tx") continue;
      const dirs = new Set(e.legs.filter((l) => l.role === "trade").map((l) => l.direction));
      if (e.kind === "swap") expect([...dirs].sort()).toEqual(["in", "out"]);
      if (e.kind === "transfer_in") expect([...dirs]).not.toContain("out");
      if (e.kind === "transfer_out") expect(dirs.has("in")).toBe(false);
      for (const l of e.legs) if (l.mint === SOL_MINT) expect(l.decimals).toBe(9);
    }
  });

  it("rejects a transaction without blockTime instead of inventing one", () => {
    const { address, script } = WALLET_SCRIPTS["token2022-holder"]!;
    const tx = gtfaFullItemSchema.parse(recordedTransactions(script)[0]);
    expect(() => normalise({ ...tx, blockTime: null }, address)).toThrow(/blockTime/);
  });

  // M2-01 AC5. The M1 production wallet (2GvBC7…, M1-05/M1-GATE) re-read from its recorded fixtures:
  // M1-03 produced 50 events, all `swap`. M2-01 produces the same 50 events with the same kinds; only the
  // legs change (each SOL leg that was the 5,000-lamport network fee is now a `fee` leg, not a trade).
  it("re-reading the M1 production wallet gives M1-03's event count and kinds (AC5)", () => {
    const { address, script } = WALLET_SCRIPTS["token2022-holder"]!;
    const txs = recordedTransactions(script).map((t) => gtfaFullItemSchema.parse(t));
    const events = txs.flatMap((t) => normalise(t, address));
    expect(txs).toHaveLength(50);
    expect(events).toHaveLength(50);
    expect(events.every((e) => e.kind === "swap")).toBe(true);
    for (const e of events) {
      expect(e.legs.filter((l) => l.role === "trade").every((l) => l.mint !== SOL_MINT)).toBe(true);
      expect(e.legs.filter((l) => l.role === "fee")).toHaveLength(1);
    }
  });
});
