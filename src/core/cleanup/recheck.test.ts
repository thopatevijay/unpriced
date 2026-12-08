import { describe, expect, it } from "vitest";
import { planClose } from "./plan";
import { recheckPlan } from "./recheck";
import type { TokenAccountState } from "./types";

const OWNER = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";
const OTHER = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk";
const USDC = "EPjFWJd5AufqSRMcCZGgAmd9NZWDJPHWGCVYKk8ZJnDt";

const account = (address: string, overrides: Partial<TokenAccountState> = {}): TokenAccountState => ({
  address,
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
});

const planned = [account("a"), account("b"), account("c"), account("d"), account("e", { program: "token-2022" }), account("f")];
const plan = planClose(planned, OWNER);

describe("recheckPlan (fresh state at sign time, ADR 0008)", () => {
  it("keeps every account when nothing changed", () => {
    const fresh = new Map(planned.map((a) => [a.address, a]));
    const out = recheckPlan(plan, fresh);
    expect(out.changed).toEqual([]);
    expect(out.plan).toEqual(plan);
  });

  it("flags gone, refilled, re-owned, frozen, lamports and new withheld fees, and re-batches the rest", () => {
    const fresh = new Map<string, TokenAccountState | null>([
      ["a", null],
      ["b", account("b", { amount: "5" })],
      ["c", account("c", { owner: OTHER })],
      ["d", account("d", { lamports: "2039281" })],
      ["e", account("e", { program: "token-2022", withheldAmount: "7" })],
      ["f", account("f")],
    ]);
    const out = recheckPlan(plan, fresh);
    expect(out.changed).toEqual([
      { address: "a", kind: "gone" },
      { address: "b", kind: "not_closable" },
      { address: "c", kind: "not_closable" },
      { address: "d", kind: "lamports" },
      { address: "e", kind: "withheld" },
    ]);
    expect(out.plan.accounts.map((c) => c.address)).toEqual(["f"]);
    expect(out.plan.totalLamports).toBe("2039280");
    expect(out.plan.batches).toEqual([{ accounts: out.plan.accounts, lamports: "2039280" }]);
    expect(out.plan.exclusions).toEqual(plan.exclusions);
  });

  it("treats an account missing from the fresh read as gone", () => {
    expect(recheckPlan(plan, new Map()).changed).toHaveLength(planned.length);
  });
});
