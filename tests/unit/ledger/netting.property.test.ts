// M2-01 AC3: the netting invariant as a property over every recorded transaction: all of the 5 M0-03
// wallets plus every case fixture. For each transaction, the legs summed per mint (every role, native SOL
// and wSOL folded) equal the wallet's observed balance change, fee and rent included, computed
// independently from the raw pre/post balances (tests/helpers/ledger-truth.ts).
// Structural properties ride along: what a leg may be, and which roles may appear where.
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import { normalise, SOL_MINT, type NormaliseContext } from "@/core/ledger/normalise";
import { JITO_TIP_ACCOUNTS } from "@/core/ledger/tip-accounts";
import type { WalletEvent } from "@/core/ledger/types";
import { recordedTransactions, WALLET_SCRIPTS } from "../../helpers/helius-replay";
import { caseNames, loadCase } from "../../helpers/ledger-cases";
import { legTotals, ownerTruth } from "../../helpers/ledger-truth";

interface Sample {
  set: string;
  owner: string;
  tx: GtfaFullItem;
  ctx: NormaliseContext | undefined;
}

const SAMPLES: Sample[] = [
  ...Object.entries(WALLET_SCRIPTS).flatMap(([set, { address, script }]) =>
    recordedTransactions(script).map((t) => ({ set, owner: address, tx: gtfaFullItemSchema.parse(t), ctx: undefined })),
  ),
  ...caseNames().map((name) => {
    const c = loadCase(name);
    return { set: `case:${name}`, owner: c.owner, tx: c.tx, ctx: c.ctx };
  }),
];

const U64_MAX = 2n ** 64n - 1n;
const sig = (s: Sample) => `${s.set} ${s.tx.transaction.signatures[0]}`;
const keysOf = (tx: GtfaFullItem) => tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));

function hasTipTransfer(tx: GtfaFullItem, owner: string): boolean {
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((g) => (g as { instructions: unknown[] }).instructions),
  ] as { program?: string; parsed?: { type?: string; info?: { source?: string; destination?: string } } }[];
  return all.some(
    (ix) => ix.program === "system" && ix.parsed?.info?.source === owner && JITO_TIP_ACCOUNTS.has(ix.parsed.info.destination ?? ""),
  );
}

function checkStructure(s: Sample, events: readonly WalletEvent[]): void {
  const keys = keysOf(s.tx);
  const fee = BigInt(s.tx.meta?.fee ?? 0);
  for (const e of events) {
    e.legs.forEach((l, n) => {
      expect(l.n, sig(s)).toBe(n);
      expect(l.rawAmount, sig(s)).toMatch(/^[1-9]\d*$/);
      expect(BigInt(l.rawAmount) <= U64_MAX, sig(s)).toBe(true);
      if (l.role !== "trade" && l.role !== "platform_fee") expect(l.mint, sig(s)).toBe(SOL_MINT);
    });
    const tradeMints = e.legs.filter((l) => l.role === "trade").map((l) => l.mint);
    expect(new Set(tradeMints).size, `${sig(s)}: one trade leg per mint`).toBe(tradeMints.length);
    const feeLegs = e.legs.filter((l) => l.role === "fee");
    const paid = keys[0] === s.owner && fee > 0n;
    expect(feeLegs.map((l) => BigInt(l.rawAmount)), `${sig(s)}: fee leg iff the wallet paid`).toEqual(paid ? [fee] : []);
    if (e.kind === "failed_tx") expect(e.legs.every((l) => l.role === "fee"), sig(s)).toBe(true);
    if (e.legs.some((l) => l.role === "tip")) expect(hasTipTransfer(s.tx, s.owner), sig(s)).toBe(true);
    if (e.kind === "swap") expect(new Set(e.legs.filter((l) => l.role === "trade").map((l) => l.direction)).size).toBe(2);
  }
}

describe("netting invariant over every recorded transaction (AC3)", () => {
  it(`covers the 5 M0-03 wallets, the M2-07 SOL/USDC-only wallet and every case (${SAMPLES.length} transactions)`, () => {
    expect(new Set(SAMPLES.map((s) => s.set.split(":")[0])).size).toBe(7);
    expect(SAMPLES.filter((s) => s.set.startsWith("case:")).length).toBeGreaterThanOrEqual(15);
  });

  it("legs summed per mint equal the wallet's balance change, fee and rent included", () => {
    for (const s of SAMPLES) {
      expect(legTotals(normalise(s.tx, s.owner, s.ctx)), sig(s)).toEqual(ownerTruth(s.tx, s.owner));
    }
  });

  it("every leg is a positive u64, numbered from 0; fee legs only for the payer; tips only to Jito", () => {
    for (const s of SAMPLES) checkStructure(s, normalise(s.tx, s.owner, s.ctx));
  });

  it("one event per transaction, keyed by its signature and ixIndex 0", () => {
    for (const s of SAMPLES) {
      const events = normalise(s.tx, s.owner, s.ctx);
      expect(events.map((e) => [e.signature, e.ixIndex]), sig(s)).toEqual([[s.tx.transaction.signatures[0], 0]]);
    }
  });
});
