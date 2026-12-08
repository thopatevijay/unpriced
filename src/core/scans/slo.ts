// The scan SLO (architecture §9, M4-08). Pure: the caller loads the window's scans and passes them in.
//
//   95% of scans with ≤ 2,000 transactions complete within 3 minutes.
//
// Eligible: a finished scan (complete, partial or failed) with at most SLO_MAX_TX transactions. It meets the target
// when it finished `complete` or `partial` in at most SLO_TARGET_MS. A failed scan never meets it. A scan still
// running is not counted yet (its duration is not final). The alert needs SLO_MIN_ELIGIBLE scans, so one slow scan
// on a quiet day does not page the owner.
import type { ScanStatus } from "./types";

export const SLO_MAX_TX = 2_000;
export const SLO_TARGET_MS = 180_000;
export const SLO_TARGET_SHARE = 0.95;
export const SLO_MIN_ELIGIBLE = 5;
/** How far back the daily cron looks. */
export const SLO_WINDOW_MS = 24 * 60 * 60 * 1000;
/** A scan parked in `waiting_for_data` longer than this captures a Sentry warning. */
export const WAITING_ALERT_MS = 10 * 60 * 1000;

export interface SloScan {
  status: ScanStatus;
  txTotal: number;
  /** Null for a scan finished before M4-08 added the column: it is left out, never guessed. */
  durationMs: number | null;
}

export interface SloResult {
  eligible: number;
  /** Finished complete/partial within SLO_TARGET_MS. */
  withinTarget: number;
  failed: number;
  /** withinTarget / eligible, or null with no eligible scan. */
  share: number | null;
  /** True only with at least SLO_MIN_ELIGIBLE eligible scans and a share below SLO_TARGET_SHARE. */
  breach: boolean;
}

const FINISHED: readonly ScanStatus[] = ["complete", "partial", "failed"];

export function isSloEligible(s: SloScan): boolean {
  if (!FINISHED.includes(s.status) || s.txTotal > SLO_MAX_TX) return false;
  return s.status === "failed" || s.durationMs !== null;
}

export function meetsSloTarget(s: SloScan): boolean {
  return s.status !== "failed" && s.durationMs !== null && s.durationMs <= SLO_TARGET_MS;
}

export function computeSlo(scans: readonly SloScan[]): SloResult {
  const eligible = scans.filter(isSloEligible);
  const withinTarget = eligible.filter(meetsSloTarget).length;
  const failed = eligible.filter((s) => s.status === "failed").length;
  const share = eligible.length === 0 ? null : withinTarget / eligible.length;
  const breach = eligible.length >= SLO_MIN_ELIGIBLE && share !== null && share < SLO_TARGET_SHARE;
  return { eligible: eligible.length, withinTarget, failed, share, breach };
}

/** True when a scan has waited for data (continuously, across parks) longer than WAITING_ALERT_MS. */
export function waitingTooLong(waitingSince: Date | null, now: Date): boolean {
  return waitingSince !== null && now.getTime() - waitingSince.getTime() > WAITING_ALERT_MS;
}
