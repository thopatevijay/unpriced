// Pure mapping from a ScanStatusResponse to what the progress panel shows (docs/design/screens/
// scan-progress.md, States). Every number shown comes from the API response; nothing is estimated.
import type { ScanStatusResponse } from "@/core/scans/api-schemas";
import type { IconName } from "@/app/_components/Icon";

export type StepState = "done" | "current" | "next" | "stopped" | "noop";
export const STEPS = ["reading", "pricing", "recording"] as const;
export type StepName = (typeof STEPS)[number];

export const STATE_ICON: Record<ScanStatusResponse["status"], IconName> = {
  queued: "state-queued",
  reading: "state-reading",
  pricing: "state-pricing",
  recording: "state-recording",
  complete: "status-success",
  partial: "status-warning",
  waiting_for_data: "state-paused",
  failed: "status-error",
};

/** Index of the step the scan is in (0 reading, 1 pricing, 2 recording); -1 before it starts, 3 when done. */
export function currentStepIndex(scan: Pick<ScanStatusResponse, "status" | "historyCoverage">): number {
  switch (scan.status) {
    case "queued":
      return -1;
    case "reading":
      return 0;
    case "pricing":
      return 1;
    case "recording":
      return 2;
    case "complete":
    case "partial":
      return 3;
    default:
      // waiting_for_data / failed: the read has finished once history coverage is known.
      return scan.historyCoverage === null ? 0 : 1;
  }
}

/** Pricing ran and did nothing: no token movement priced and no CoinGecko call made. */
export function pricedNothing(scan: Pick<ScanStatusResponse, "counters">): boolean {
  return scan.counters.legsPriced === 0 && scan.counters.cgCalls === 0;
}

export function stepStates(scan: Pick<ScanStatusResponse, "status" | "historyCoverage" | "counters">): Record<StepName, StepState> {
  const at = currentStepIndex(scan);
  const here: StepState = scan.status === "failed" ? "stopped" : "current";
  const state = (i: number): StepState => (i < at ? "done" : i === at ? here : "next");
  const pricing = state(1);
  // Never tick a step that did no work.
  return { reading: state(0), pricing: pricing === "done" && pricedNothing(scan) ? "noop" : pricing, recording: state(2) };
}

export type TxCounter =
  | { kind: "hidden" }
  | { kind: "counting" }
  | { kind: "value"; read: number; total: number }
  | { kind: "final"; read: number };

/** The "Transactions read" row. Hidden while queued; "Counting…" until the pre-flight total is known. */
export function txCounter(scan: ScanStatusResponse): TxCounter {
  if (scan.status === "queued") return { kind: "hidden" };
  const { txRead, txTotal } = scan.counters;
  const readDone = scan.historyCoverage !== null;
  if (readDone) return { kind: "final", read: txRead };
  if (txTotal === 0) return { kind: "counting" };
  return { kind: "value", read: txRead, total: txTotal };
}

export type PricedCounter =
  | { kind: "notStarted" }
  | { kind: "pending" }
  | { kind: "none" }
  | { kind: "soFar"; priced: number }
  | { kind: "value"; priced: number; total: number; bar: boolean };

/**
 * The "Token movements priced" row. "{priced} of {total}" only with the real total from the status API (known once
 * the read has finished); the bar only while pricing runs or is paused. Without a total the row keeps its earlier
 * words, never an estimate.
 */
export function pricedCounter(scan: ScanStatusResponse): PricedCounter {
  if (scan.historyCoverage === null) return { kind: scan.status === "failed" ? "notStarted" : "pending" };
  const priced = scan.counters.legsPriced;
  if (pricedNothing(scan) && scan.status !== "pricing") return { kind: "none" };
  if (scan.legsTotal === null || scan.legsTotal === 0) return { kind: "soFar", priced };
  const running = scan.status === "pricing" || scan.status === "waiting_for_data";
  return { kind: "value", priced, total: scan.legsTotal, bar: running };
}

/** The wallet had nothing to read: the scan completed with zero transactions. */
export function isEmptyWallet(scan: ScanStatusResponse): boolean {
  return (scan.status === "complete" || scan.status === "partial") && scan.counters.txTotal === 0 && scan.counters.txRead === 0;
}

/** 0, 25, 50, 75 or 100: what the live region announces for the current counter (README §11). */
export function quarterPercent(read: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((read / total) * 4) * 25);
}
