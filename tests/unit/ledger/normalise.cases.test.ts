// M2-01 AC1 + AC2: one test per normaliser case, each on one real recorded mainnet transaction
// (tests/fixtures/helius/cases, see its README for the signatures and why each was chosen).
//   AC1: the exact legs (mint, raw amount, direction, role) and the kind.
//   AC2: for every swap, each trade leg equals the amount the swap instruction moved, read straight from
//        the instruction's inner transfers in the fixture (not from the wallet's balance change).
import { describe, expect, it } from "vitest";
import { normalise, SOL_MINT } from "@/core/ledger/normalise";
import type { EventKind, LegRole } from "@/core/ledger/types";
import { loadCase, type LedgerCase } from "../../helpers/ledger-cases";

type L = [role: LegRole, direction: "in" | "out", mint: string, raw: string];

const SOL = SOL_MINT;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const EXPECTED: Record<string, { kind: EventKind; legs: L[]; notes?: Record<string, unknown> }> = {
  "sol-to-token-swap": {
    kind: "swap",
    legs: [
      ["trade", "out", SOL, "55000000"],
      ["trade", "in", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "2955673"],
      ["fee", "out", SOL, "53512"],
    ],
  },
  "token-to-sol-swap": {
    kind: "swap",
    legs: [
      ["trade", "in", SOL, "21346881"],
      ["trade", "out", "Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT", "3930000000000"],
      ["fee", "out", SOL, "76428"],
    ],
  },
  "token-to-token-swap": {
    kind: "swap",
    legs: [
      ["trade", "in", "BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT", "165085185679"],
      ["trade", "out", "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", "39711"],
      ["fee", "out", SOL, "5000"],
    ],
  },
  "jito-tip-swap": {
    kind: "swap",
    legs: [
      ["trade", "out", SOL, "29629628"],
      ["trade", "in", "UTBLWADtnewbbhsnQN22biQ5WHFK7mzXWPTspPgpump", "143126687473"],
      ["platform_fee", "out", SOL, "370371"],
      ["tip", "out", SOL, "50800"],
      ["fee", "out", SOL, "11686"],
      ["rent", "out", SOL, "2860040"],
    ],
  },
  "platform-fee-swap": {
    kind: "swap",
    legs: [
      ["trade", "out", SOL, "99540741"],
      ["trade", "in", "2Wkip2U5x93mjaAvoq8zaedweP73GgRtbaQhNcwXpump", "612541345946"],
      ["platform_fee", "out", SOL, "1459259"],
      ["fee", "out", SOL, "105000"],
    ],
  },
  "failed-tx": { kind: "failed_tx", legs: [["fee", "out", SOL, "19000"]] },
  "nonsigner-fill": {
    kind: "transfer_in",
    legs: [
      ["trade", "in", SOL, "382117500"],
      ["rent", "in", SOL, "4028440"],
    ],
  },
  "token2022-transfer-fee": {
    kind: "swap",
    legs: [
      ["trade", "out", SOL, "100000000"],
      ["trade", "in", "F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L", "505445750036"],
      ["platform_fee", "out", SOL, "1000000"],
      ["fee", "out", SOL, "24571"],
    ],
    notes: { transfer_fee: [{ n: 1, mint: "F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L", withheld: "5105512627" }] },
  },
  "wsol-open-close": {
    kind: "swap",
    legs: [
      ["trade", "in", SOL, "22161277"],
      ["trade", "out", "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", "1062876"],
      ["fee", "out", SOL, "19000"],
    ],
  },
  "ata-create": {
    kind: "rent_deposit",
    legs: [
      ["fee", "out", SOL, "5000"],
      ["rent", "out", SOL, "2039280"],
    ],
  },
  "account-close": {
    kind: "close",
    legs: [
      ["fee", "out", SOL, "5010"],
      ["rent", "in", SOL, "2039280"],
    ],
  },
  "multi-asset-swap": {
    kind: "swap",
    legs: [
      ["trade", "in", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "2453048"],
      ["trade", "in", USDC, "15598636"],
      ["trade", "out", "FVk7hoHvqAkdpNY5Zxr19WzVxd35jgHcaG4FNr1UUVn9", "585338303"],
      ["platform_fee", "out", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "2454"],
      ["platform_fee", "out", USDC, "15599"],
      ["fee", "out", SOL, "5009"],
    ],
    notes: { multi_asset: true },
  },
  airdrop: {
    kind: "airdrop_like",
    legs: [["trade", "in", "SRMuApVNdxXokk5GT7XD5cUUgXMBCoAz2LHeuAoKWRt", "6590000"]],
  },
  "spam-transfer": {
    kind: "spam",
    legs: [
      ["trade", "in", "BRuk8k4wdjw9niJWJP4EztDqytC9g9qdY6zy6uwuXhrC", "1"],
      ["trade", "in", "CbNBo4mzQRKgpAkDsxMH26EWJrHrg6LiKAU2JexQcVWf", "70000000000"],
    ],
  },
  // A gasless swap: the relayer is account 0 and pays the network fee and a tip, so the wallet has no fee
  // leg; the relayer is not the pool, so the USDC the wallet pays it (1,282) and the platform (7,029 +
  // 1,563) are platform-fee legs and the trade legs are exactly what the pool moved (M2-04).
  "gasless-fill": {
    kind: "swap",
    legs: [
      ["trade", "in", USDC, "1563600"],
      ["trade", "out", "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN", "543140"],
      ["platform_fee", "out", USDC, "9874"],
    ],
  },
  "sol-transfer-in": { kind: "transfer_in", legs: [["trade", "in", SOL, "95000000"]] },
  "sol-transfer-out": {
    kind: "transfer_out",
    legs: [
      ["trade", "out", SOL, "10514770"],
      ["fee", "out", SOL, "5050"],
    ],
  },
};

const only = (c: LedgerCase) => {
  const events = normalise(c.tx, c.owner, c.ctx);
  expect(events).toHaveLength(1);
  return events[0]!;
};

describe("normaliser cases (AC1): exact legs and kind on one real transaction each", () => {
  for (const [name, want] of Object.entries(EXPECTED)) {
    it(name, () => {
      const c = loadCase(name);
      const e = only(c);
      expect(e.signature).toBe(c.signature);
      expect(e.kind).toBe(want.kind);
      expect(e.legs.map((l) => [l.role, l.direction, l.mint, l.rawAmount])).toEqual(want.legs);
      e.legs.forEach((l, n) => expect(l.n).toBe(n));
      for (const l of e.legs) if (l.mint === SOL) expect(l.decimals).toBe(9);
      if (want.notes) expect(e.notes).toMatchObject(want.notes);
    });
  }

  it("a keeper fill carries no fee leg: the wallet neither signed nor paid", () => {
    const fill = only(loadCase("nonsigner-fill"));
    expect(fill.legs.some((l) => l.role === "fee")).toBe(false);
  });

  it("spam needs its metadata: without it the same transfer is airdrop_like and marked unsolicited", () => {
    const c = loadCase("spam-transfer");
    const e = normalise(c.tx, c.owner)[0]!;
    expect(e.kind).toBe("airdrop_like");
    expect(e.notes).toMatchObject({ unsolicited: expect.arrayContaining(["CbNBo4mzQRKgpAkDsxMH26EWJrHrg6LiKAU2JexQcVWf"]) });
  });

  it("a mint the wallet held before is never spam, whatever its name", () => {
    const c = loadCase("spam-transfer");
    const held = new Set(["BRuk8k4wdjw9niJWJP4EztDqytC9g9qdY6zy6uwuXhrC", "CbNBo4mzQRKgpAkDsxMH26EWJrHrg6LiKAU2JexQcVWf"]);
    expect(normalise(c.tx, c.owner, { ...c.ctx, heldMints: held })[0]!.kind).not.toBe("spam");
  });
});

// AC2. Each trade leg of a swap case, and the inner instruction(s) of the swap that moved it:
// [outer instruction index, inner index]. A Token-2022 transfer-fee receipt adds the withheld amount back.
const SWAP_TRANSFERS: Record<string, Record<string, [number, number][]>> = {
  "sol-to-token-swap": { [SOL]: [[5, 0]], "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4": [[5, 9]] },
  "token-to-sol-swap": { [SOL]: [[3, 9]], Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT: [[3, 0]] },
  "token-to-token-swap": { BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT: [[0, 1]], XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB: [[0, 0]] },
  "jito-tip-swap": { [SOL]: [[3, 4]], UTBLWADtnewbbhsnQN22biQ5WHFK7mzXWPTspPgpump: [[3, 2]] },
  "platform-fee-swap": { [SOL]: [[4, 2]], "2Wkip2U5x93mjaAvoq8zaedweP73GgRtbaQhNcwXpump": [[4, 1]] },
  "token2022-transfer-fee": { [SOL]: [[5, 2]], F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L: [[5, 8]] },
  "wsol-open-close": { [SOL]: [[3, 2]], Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh: [[3, 1]] },
  "multi-asset-swap": {
    "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4": [[2, 2], [2, 6]],
    [USDC]: [[2, 3]],
    FVk7hoHvqAkdpNY5Zxr19WzVxd35jgHcaG4FNr1UUVn9: [[2, 0]],
  },
  "nonsigner-fill": { [SOL]: [[5, 9]] },
  "gasless-fill": { [USDC]: [[0, 2]], XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN: [[0, 1]] },
};

type RawIx = { parsed?: { type?: string; info?: Record<string, unknown> } };

function innerAmount(c: LedgerCase, outer: number, inner: number): bigint {
  const group = (c.tx.meta?.innerInstructions ?? []).find((g) => (g as { index: number }).index === outer) as
    | { instructions: RawIx[] }
    | undefined;
  const info = group?.instructions[inner]?.parsed?.info ?? {};
  const raw = info.amount ?? (info.tokenAmount as { amount?: string } | undefined)?.amount ?? info.lamports;
  if (typeof raw !== "string" && typeof raw !== "number") throw new Error(`no amount at ${outer}.${inner}`);
  return BigInt(raw);
}

describe("trade legs equal the swap instruction's own transfers (AC2)", () => {
  for (const [name, byMint] of Object.entries(SWAP_TRANSFERS)) {
    it(name, () => {
      const c = loadCase(name);
      const e = only(c);
      const withheld = new Map(
        ((e.notes?.transfer_fee ?? []) as { mint: string; withheld: string }[]).map((f) => [f.mint, BigInt(f.withheld)]),
      );
      const trade = e.legs.filter((l) => l.role === "trade");
      expect(trade.map((l) => l.mint).sort()).toEqual(Object.keys(byMint).sort());
      for (const l of trade) {
        const moved = (byMint[l.mint] ?? []).reduce((sum, [o, i]) => sum + innerAmount(c, o, i), 0n);
        expect(BigInt(l.rawAmount) + (withheld.get(l.mint) ?? 0n), `${name} ${l.mint}`).toBe(moved);
      }
    });
  }

  it("the reference (SOL) leg is never the wallet's whole SOL change when fees, tips or rent were paid", () => {
    const c = loadCase("jito-tip-swap");
    const e = only(c);
    const keys = c.tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
    const i = keys.indexOf(c.owner);
    const walletChange = BigInt(c.tx.meta!.preBalances[i]!) - BigInt(c.tx.meta!.postBalances[i]!);
    const solTrade = e.legs.find((l) => l.role === "trade" && l.mint === SOL)!;
    expect(walletChange).toBe(32922525n);
    expect(BigInt(solTrade.rawAmount)).toBe(29629628n);
  });
});
