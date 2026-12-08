// Fresh state at sign time (ADR 0008, M4-03): before simulating, the page re-reads every planned account and keeps
// only those still closable exactly as planned. An account that is gone, now holds tokens, changed owner, close
// authority or freeze state, gained withheld fees or holds different lamports is "changed since planning" and is
// removed from the batches; the rest are re-batched. Pure: the caller reads the fresh state and passes it in.
import { batchCandidates, exclusionReasons } from "./plan";
import type { CloseAccountPlan, CloseCandidate, TokenAccountState } from "./types";

export type ChangeKind = "gone" | "not_closable" | "lamports" | "withheld";

export interface ChangedAccount {
  address: string;
  kind: ChangeKind;
}

export interface RecheckedPlan {
  /** The plan rebuilt from the unchanged candidates only (same owner, exclusions as planned). */
  plan: CloseAccountPlan;
  changed: ChangedAccount[];
}

const isZero = (raw: string): boolean => /^0+$/.test(raw);

/** Why `fresh` no longer matches `planned`, or null when it can be closed exactly as planned. */
export function changeOf(planned: CloseCandidate, fresh: TokenAccountState | null, owner: string): ChangeKind | null {
  if (fresh === null) return "gone";
  if (fresh.program !== planned.program || fresh.mint !== planned.mint || exclusionReasons(fresh, owner).length > 0) return "not_closable";
  if (fresh.lamports !== planned.lamports) return "lamports";
  const harvest = fresh.program === "token-2022" && !isZero(fresh.withheldAmount);
  return harvest === planned.harvest ? null : "withheld";
}

/** Re-checks every candidate of `plan` against `fresh` (address → state; a missing key counts as gone). */
export function recheckPlan(plan: CloseAccountPlan, fresh: ReadonlyMap<string, TokenAccountState | null>): RecheckedPlan {
  const kept: CloseCandidate[] = [];
  const changed: ChangedAccount[] = [];
  for (const candidate of plan.accounts) {
    const kind = changeOf(candidate, fresh.get(candidate.address) ?? null, plan.owner);
    if (kind === null) kept.push(candidate);
    else changed.push({ address: candidate.address, kind });
  }
  const totalLamports = kept.reduce((sum, c) => sum + BigInt(c.lamports), 0n).toString();
  return { plan: { ...plan, accounts: kept, totalLamports, batches: batchCandidates(kept) }, changed };
}
