// planClose (ADR 0008, M4-02): which of a wallet's token accounts can be closed, why the others cannot, and
// how the closes are split into transactions. Pure: the caller reads fresh account state and passes it in.
import {
  NATIVE_MINTS,
  type CloseAccountPlan,
  type CloseBatch,
  type CloseCandidate,
  type CloseExclusion,
  type ExclusionReason,
  type TokenAccountState,
} from "./types";

/**
 * Transaction budget, in close units: a plain `closeAccount` costs 1, a Token-2022 account with withheld fees
 * costs 2 (`harvestWithheldTokensToMint` + `closeAccount`). Measured by tests/chain/batch-size.chain.test.ts
 * with the real builder (src/adapters/solana/cleanup-tx.ts), v0 message, no lookup tables, both ComputeBudget
 * instructions, SPL Token and Token-2022 mixed:
 *   - 25 plain closes (SPL + Token-2022 mixed)                         = 1227 bytes; 26 = 1266 bytes (refused)
 *   - 1 SPL close + 12 harvest-and-close accounts, 12 distinct mints   = 1227 bytes; 13 = 1305 bytes (refused)
 * Both full batches land on LiteSVM (19 200 and 32 976 CU). Each unit is 39 bytes (a 32-byte account key + a
 * 7-byte compiled instruction) over a fixed 252-byte frame (signature, header, owner, blockhash, 3 program ids,
 * 2 ComputeBudget instructions), so the budget is exact in both shapes. The packet limit is 1232 bytes; the old
 * "≤ 20" is not assumed.
 */
export const CLOSE_BATCH_UNITS = 25;
export const PACKET_LIMIT_BYTES = 1232;

const isZero = (raw: string): boolean => /^0+$/.test(raw);

/** Every reason this account cannot be closed by `owner`, most important first. Empty when it can. */
export function exclusionReasons(account: TokenAccountState, owner: string): ExclusionReason[] {
  const reasons: ExclusionReason[] = [];
  if (account.owner !== owner) reasons.push("not_owner");
  if (!isZero(account.amount)) reasons.push("non_zero_balance");
  if (NATIVE_MINTS.includes(account.mint)) reasons.push("native_wsol");
  if (account.state === "frozen") reasons.push("frozen");
  if (account.closeAuthority !== null && account.closeAuthority !== owner) reasons.push("foreign_close_authority");
  if (account.extensions.some((e) => e.startsWith("confidentialTransfer"))) reasons.push("confidential_transfer");
  return reasons;
}

export const candidateUnits = (c: Pick<CloseCandidate, "harvest">): number => (c.harvest ? 2 : 1);

const sumLamports = (accounts: readonly { lamports: string }[]): string =>
  accounts.reduce((total, a) => total + BigInt(a.lamports), 0n).toString();

/** Greedy, order-preserving split into batches of at most `units` close units each. */
export function batchCandidates(candidates: readonly CloseCandidate[], units = CLOSE_BATCH_UNITS): CloseBatch[] {
  const batches: CloseCandidate[][] = [];
  let current: CloseCandidate[] = [];
  let used = 0;
  for (const candidate of candidates) {
    const cost = candidateUnits(candidate);
    if (used + cost > units && current.length > 0) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(candidate);
    used += cost;
  }
  if (current.length > 0) batches.push(current);
  return batches.map((accounts) => ({ accounts, lamports: sumLamports(accounts) }));
}

/** The close plan for `owner`: candidates (amount 0, owned, none of the exclusions), exclusions and batches. */
export function planClose(accounts: readonly TokenAccountState[], owner: string): CloseAccountPlan {
  const candidates: CloseCandidate[] = [];
  const exclusions: CloseExclusion[] = [];
  const seen = new Set<string>();
  for (const account of accounts) {
    if (seen.has(account.address)) continue;
    seen.add(account.address);
    const { address, program, mint, amount, lamports } = account;
    const reasons = exclusionReasons(account, owner);
    if (reasons.length > 0) {
      exclusions.push({ address, program, mint, amount, lamports, reasons });
      continue;
    }
    const harvest = program === "token-2022" && !isZero(account.withheldAmount);
    candidates.push({ address, program, mint, lamports, harvest });
  }
  return { owner, accounts: candidates, totalLamports: sumLamports(candidates), batches: batchCandidates(candidates), exclusions };
}
