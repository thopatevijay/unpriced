// AC: validateInstructions rejects every non-allowlisted instruction (table-driven), including Token `transfer`,
// `burn`, `setAuthority` and System `transfer`. Instruction bytes follow the programs' published layouts.
import { describe, expect, it } from "vitest";
import { MAX_PRIORITY_FEE_LAMPORTS, validateInstructions, type InstructionLike } from "./allowlist";
import { COMPUTE_BUDGET_PROGRAM_ADDRESS as CB, TOKEN_2022_PROGRAM_ADDRESS as T22, TOKEN_PROGRAM_ADDRESS as TOKEN } from "./types";

const OWNER = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";
const ATTACKER = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk";
const ACCOUNT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const MINT = "EPjFWJd5AufqSRMcCZGgAmd9NZWDJPHWGCVYKk8ZJnDt";
const SYSTEM = "11111111111111111111111111111111";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

const metas = (...addresses: string[]) => addresses.map((address) => ({ address }));
const u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
const u64 = (v: bigint) => Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));

const close = (program = TOKEN, accounts = metas(ACCOUNT, OWNER, OWNER)): InstructionLike => ({ programAddress: program, accounts, data: [9] });
const harvest: InstructionLike = { programAddress: T22, accounts: metas(MINT, ACCOUNT), data: [26, 4] };
const cuLimit = (units: number): InstructionLike => ({ programAddress: CB, accounts: [], data: [2, ...u32(units)] });
const cuPrice = (micro: bigint): InstructionLike => ({ programAddress: CB, accounts: [], data: [3, ...u64(micro)] });

describe("validateInstructions: allowed", () => {
  it("SPL and Token-2022 closeAccount, harvest, and both ComputeBudget instructions", () => {
    const out = validateInstructions([cuLimit(60_000), cuPrice(10_000n), close(), harvest, close(T22)], OWNER);
    expect(out).toEqual({ ok: true, kinds: ["setComputeUnitLimit", "setComputeUnitPrice", "closeAccount", "harvestWithheldTokensToMint", "closeAccount"] });
  });
});

describe("validateInstructions: every non-allowlisted instruction rejects the whole set", () => {
  const amount = u64(1_000_000n);
  const table: [string, InstructionLike][] = [
    ["Token transfer", { programAddress: TOKEN, accounts: metas(ACCOUNT, ATTACKER, OWNER), data: [3, ...amount] }],
    ["Token transferChecked", { programAddress: TOKEN, accounts: metas(ACCOUNT, MINT, ATTACKER, OWNER), data: [12, ...amount, 6] }],
    ["Token approve", { programAddress: TOKEN, accounts: metas(ACCOUNT, ATTACKER, OWNER), data: [4, ...amount] }],
    ["Token burn", { programAddress: TOKEN, accounts: metas(ACCOUNT, MINT, OWNER), data: [8, ...amount] }],
    ["Token burnChecked", { programAddress: TOKEN, accounts: metas(ACCOUNT, MINT, OWNER), data: [15, ...amount, 6] }],
    ["Token setAuthority (close authority to attacker)", { programAddress: TOKEN, accounts: metas(ACCOUNT, OWNER), data: [6, 3, 1, ...Array(32).fill(7)] }],
    ["Token-2022 transfer", { programAddress: T22, accounts: metas(ACCOUNT, ATTACKER, OWNER), data: [3, ...amount] }],
    ["Token-2022 burn", { programAddress: T22, accounts: metas(ACCOUNT, MINT, OWNER), data: [8, ...amount] }],
    ["Token-2022 setAuthority", { programAddress: T22, accounts: metas(ACCOUNT, OWNER), data: [6, 3, 0] }],
    ["Token-2022 withdrawWithheldTokensFromAccounts", { programAddress: T22, accounts: metas(MINT, ATTACKER, OWNER, ACCOUNT), data: [26, 3, 1] }],
    ["System transfer", { programAddress: SYSTEM, accounts: metas(OWNER, ATTACKER), data: [2, 0, 0, 0, ...amount] }],
    ["System assign", { programAddress: SYSTEM, accounts: metas(OWNER), data: [1, 0, 0, 0, ...Array(32).fill(7)] }],
    ["Associated Token create", { programAddress: ATA, accounts: metas(OWNER, ACCOUNT, OWNER, MINT, SYSTEM, TOKEN), data: [] }],
    ["closeAccount to an attacker destination", close(TOKEN, metas(ACCOUNT, ATTACKER, OWNER))],
    ["closeAccount with a foreign authority", close(TOKEN, metas(ACCOUNT, OWNER, ATTACKER))],
    ["closeAccount as a multisig (extra signer accounts)", close(TOKEN, metas(ACCOUNT, OWNER, OWNER, ATTACKER))],
    ["closeAccount of the owner itself", close(TOKEN, metas(OWNER, OWNER, OWNER))],
    ["closeAccount with trailing data", { programAddress: TOKEN, accounts: metas(ACCOUNT, OWNER, OWNER), data: [9, 0] }],
    ["harvest on the SPL Token program", { ...harvest, programAddress: TOKEN }],
    ["harvest touching the owner", { ...harvest, accounts: metas(MINT, OWNER) }],
    ["harvest with no source", { ...harvest, accounts: metas(MINT) }],
    ["ComputeBudget requestHeapFrame", { programAddress: CB, accounts: [], data: [1, ...u32(256 * 1024)] }],
    ["ComputeBudget setLoadedAccountsDataSizeLimit", { programAddress: CB, accounts: [], data: [4, ...u32(1)] }],
    ["ComputeBudget with an account", { programAddress: CB, accounts: metas(ATTACKER), data: [2, ...u32(1)] }],
    ["empty instruction data", { programAddress: TOKEN, accounts: metas(ACCOUNT, OWNER, OWNER), data: [] }],
  ];

  it.each(table)("%s", (_label, bad) => {
    const out = validateInstructions([cuLimit(50_000), close(), bad], OWNER);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.index).toBe(2);
  });

  it("an injected instruction at the front is rejected too", () => {
    expect(validateInstructions([table[0]![1], close()], OWNER)).toMatchObject({ ok: false, index: 0 });
  });
});

describe("validateInstructions: set-level rules", () => {
  it("rejects a set with no closeAccount", () => {
    expect(validateInstructions([cuLimit(1000)], OWNER)).toMatchObject({ ok: false, reason: "no closeAccount instruction" });
    expect(validateInstructions([], OWNER).ok).toBe(false);
  });

  it("rejects a duplicated ComputeBudget instruction", () => {
    expect(validateInstructions([cuLimit(1000), cuLimit(2000), close()], OWNER)).toMatchObject({ ok: false, index: 1 });
  });

  it(`caps the priority fee at ${MAX_PRIORITY_FEE_LAMPORTS} lamports`, () => {
    // 1 000 000 CU × 100 000 micro-lamports = 100 000 lamports: at the cap.
    expect(validateInstructions([cuLimit(1_000_000), cuPrice(100_000n), close()], OWNER).ok).toBe(true);
    expect(validateInstructions([cuLimit(1_000_000), cuPrice(100_001n), close()], OWNER).ok).toBe(false);
    // No limit set: the runtime default (200 000 CU per non-budget instruction) is what the price multiplies.
    expect(validateInstructions([cuPrice(500_000n), close()], OWNER).ok).toBe(true);
    expect(validateInstructions([cuPrice(500_001n), close()], OWNER).ok).toBe(false);
  });
});
