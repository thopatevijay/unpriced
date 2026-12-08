// Sentry events for the core flow (M4-08). Each one carries a `check` tag, which the alert rules of
// scripts/sentry-alerts.ts match on. Tags hold the scan id, step and status only: never a wallet, a key or an amount.
// The fingerprint decides the Sentry issue: one per failed scan and one per SLO-breach day, so the rules'
// "first seen" condition emails once for each. Without SENTRY_DSN the SDK is disabled and these send nothing.
import * as Sentry from "@sentry/nextjs";
import type { SloResult } from "@/core/scans/slo";

export const SENTRY_CHECKS = {
  scanFailed: "scan_failed",
  scanWaiting: "scan_waiting_for_data",
  sloBreach: "slo_breach",
  cgCredit: "cg_credit_threshold",
} as const;

const FLUSH_MS = 2_000;

export interface ScanFailure {
  scanId: string;
  /** The step the scan was in when it failed (`read`, `price`, `record`, or `queued`). */
  step: string;
  errorCode: string;
}

export async function captureScanFailed(f: ScanFailure): Promise<string> {
  const eventId = Sentry.captureMessage(`scan_failed: ${f.step} step (${f.errorCode})`, {
    level: "error",
    tags: { check: SENTRY_CHECKS.scanFailed, scanId: f.scanId, step: f.step, status: "failed", errorCode: f.errorCode },
    fingerprint: [SENTRY_CHECKS.scanFailed, f.scanId],
  });
  await Sentry.flush(FLUSH_MS);
  return eventId;
}

export async function captureScanWaiting(scanId: string, waitingMs: number): Promise<void> {
  Sentry.captureMessage("scan waiting_for_data for more than 10 minutes", {
    level: "warning",
    tags: { check: SENTRY_CHECKS.scanWaiting, scanId, step: "price", status: "waiting_for_data" },
    extra: { waitingMs },
    fingerprint: [SENTRY_CHECKS.scanWaiting, scanId],
  });
  await Sentry.flush(FLUSH_MS);
}

export async function captureSloBreach(slo: SloResult, day: string): Promise<void> {
  const pct = slo.share === null ? "n/a" : (slo.share * 100).toFixed(1);
  Sentry.captureMessage(`SLO breach: ${pct}% of scans finished within 3 minutes (target 95%)`, {
    level: "warning",
    tags: { check: SENTRY_CHECKS.sloBreach, day },
    extra: { ...slo },
    fingerprint: [SENTRY_CHECKS.sloBreach, day],
  });
  await Sentry.flush(FLUSH_MS);
}
