// Polling cadence for GET /api/scans/:id (ADR 0010): every 2 s, then 5 s after 2 minutes and 10 s after
// 5 minutes; never once the scan is terminal or the scan is unknown. TanStack Query's
// `refetchIntervalInBackground: false` stops it while the tab is hidden.

export const TERMINAL_STATUSES = ["complete", "partial", "failed"] as const;

export const POLL_FAST_MS = 2_000;
export const POLL_SLOW_MS = 5_000;
export const POLL_SLOWEST_MS = 10_000;
export const BACKOFF_AFTER_MS = 2 * 60_000;
export const SLOWEST_AFTER_MS = 5 * 60_000;

export function isTerminal(status: string | undefined): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status ?? "");
}

export interface PollInput {
  status: string | undefined;
  /** Time since this page started watching the scan. */
  elapsedMs: number;
  /** GET answered 404: the scan doesn't exist or expired. */
  notFound: boolean;
}

/** Milliseconds until the next poll, or false to stop. */
export function pollInterval({ status, elapsedMs, notFound }: PollInput): number | false {
  if (notFound || isTerminal(status)) return false;
  if (elapsedMs < BACKOFF_AFTER_MS) return POLL_FAST_MS;
  return elapsedMs < SLOWEST_AFTER_MS ? POLL_SLOW_MS : POLL_SLOWEST_MS;
}
