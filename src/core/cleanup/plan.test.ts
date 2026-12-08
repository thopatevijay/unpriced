import { describe, expect, it } from "vitest";
import { batchCandidates, CLOSE_BATCH_UNITS, exclusionReasons, planClose } from "./plan";
import { EXCLUSION_MESSAGES, EXCLUSION_REASONS, NATIVE_MINTS, type CloseCandidate, type ExclusionReason, type TokenAccountState } from "./types";

const OWNER = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";
const OTHER = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk";
const USDC = "EPjFWJd5AufqSRMcCZGgAmd9NZWDJPHWGCVYKk8ZJnDt";

let n = 0;
function account(overrides: Partial<TokenAccountState> = {}): TokenAccountState {
  n += 1;
  return {
    address: `acct${n}`,
    program: "token",
    mint: USDC,
    amount: "0",
    owner: OWNER,
    closeAuthority: null,
    state: "initialized",
    extensions: [],
    withheldAmount: "0",
    lamports: "2039280",
    ...overrides,
  };
}

describe("exclusionReasons (ADR 0008)", () => {
  const cases: [ExclusionReason, Partial<TokenAccountState>][] = [
    ["not_owner", { owner: OTHER }],
    ["non_zero_balance", { amount: "1" }],
    ["native_wsol", { mint: NATIVE_MINTS[0]! }],
    ["native_wsol", { mint: NATIVE_MINTS[1]!, program: "token-2022" }],
    ["frozen", { state: "frozen" }],
    ["foreign_close_authority", { closeAuthority: OTHER }],
    ["confidential_transfer", { program: "token-2022", extensions: ["immutableOwner", "confidentialTransferAccount"] }],
    ["confidential_transfer", { program: "token-2022", extensions: ["confidentialTransferFeeAmount"] }],
  ];
  it.each(cases)("%s", (reason, overrides) => {
    expect(exclusionReasons(account(overrides), OWNER)).toEqual([reason]);
  });

  it("every reason has a plain-language message", () => {
    for (const reason of EXCLUSION_REASONS) expect(EXCLUSION_MESSAGES[reason].length).toBeGreaterThan(10);
  });

  it("a closeAuthority equal to the owner is not foreign; an empty owned account has no reason", () => {
    expect(exclusionReasons(account({ closeAuthority: OWNER }), OWNER)).toEqual([]);
    expect(exclusionReasons(account({ amount: "000" }), OWNER)).toEqual([]);
  });

  it("lists every reason that applies, most important first", () => {
    const a = account({ amount: "5", state: "frozen", mint: NATIVE_MINTS[0]!, closeAuthority: OTHER });
    expect(exclusionReasons(a, OWNER)).toEqual(["non_zero_balance", "native_wsol", "frozen", "foreign_close_authority"]);
  });
});

describe("planClose", () => {
  it("keeps empty owned accounts, excludes the rest with reasons, and totals the lamports exactly", () => {
    const spl = account({ lamports: "2039280" });
    const t22 = account({ program: "token-2022", lamports: "2074080", extensions: ["immutableOwner"] });
    const big = account({ lamports: "18446744073709551615" });
    const held = account({ amount: "42" });
    const frozen = account({ state: "frozen" });
    const plan = planClose([spl, t22, big, held, frozen], OWNER);
    expect(plan.owner).toBe(OWNER);
    expect(plan.accounts.map((a) => a.address)).toEqual([spl.address, t22.address, big.address]);
    expect(plan.totalLamports).toBe((2039280n + 2074080n + 18446744073709551615n).toString());
    expect(plan.exclusions).toEqual([
      { address: held.address, program: "token", mint: USDC, amount: "42", lamports: "2039280", reasons: ["non_zero_balance"] },
      { address: frozen.address, program: "token", mint: USDC, amount: "0", lamports: "2039280", reasons: ["frozen"] },
    ]);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]!.lamports).toBe(plan.totalLamports);
  });

  it("marks Token-2022 accounts with withheld fees for harvest, and only those", () => {
    const withheld = account({ program: "token-2022", extensions: ["transferFeeAmount"], withheldAmount: "7" });
    const noFee = account({ program: "token-2022", extensions: ["transferFeeAmount"], withheldAmount: "0" });
    const plan = planClose([withheld, noFee], OWNER);
    expect(plan.accounts.map((a) => a.harvest)).toEqual([true, false]);
  });

  it("an empty wallet yields an empty plan", () => {
    expect(planClose([], OWNER)).toEqual({ owner: OWNER, accounts: [], totalLamports: "0", batches: [], exclusions: [] });
  });

  it("ignores a repeated account address", () => {
    const a = account();
    expect(planClose([a, a], OWNER).accounts).toHaveLength(1);
  });
});

describe("batchCandidates", () => {
  const candidate = (harvest: boolean, i: number): CloseCandidate => ({ address: `c${i}`, program: harvest ? "token-2022" : "token", mint: USDC, lamports: "1", harvest });

  it(`fills ${CLOSE_BATCH_UNITS} plain closes per batch, in order`, () => {
    const batches = batchCandidates(Array.from({ length: 60 }, (_, i) => candidate(false, i)));
    expect(batches.map((b) => b.accounts.length)).toEqual([25, 25, 10]);
    expect(batches[1]!.accounts[0]!.address).toBe("c25");
    expect(batches.map((b) => b.lamports)).toEqual(["25", "25", "10"]);
  });

  it("counts a harvest-and-close as two units", () => {
    const mixed = [candidate(false, 0), ...Array.from({ length: 12 }, (_, i) => candidate(true, i + 1)), candidate(false, 13)];
    const batches = batchCandidates(mixed);
    expect(batches.map((b) => b.accounts.length)).toEqual([13, 1]);
  });
});
