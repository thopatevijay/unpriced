// Retry timing shared by the vendor clients (Helius M1-03, CoinGecko M2-02).

/** `Retry-After` in ms: delta-seconds or an HTTP date; null when absent or unparsable. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.ceil(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export interface BackoffConfig {
  baseMs: number;
  maxMs: number;
}

/**
 * Exponential backoff with FULL jitter (a uniform draw in [0, min(max, base·2^(attempt-1))]). A
 * `Retry-After` is a floor: the delay is never shorter than what the server asked for.
 */
export function fullJitterDelayMs(attempt: number, retryAfterMs: number | null, random: () => number, config: BackoffConfig): number {
  const ceiling = Math.min(config.maxMs, config.baseMs * 2 ** (attempt - 1));
  const jittered = Math.round(random() * ceiling);
  return retryAfterMs === null ? jittered : Math.max(retryAfterMs, jittered);
}

export const sleepReal = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
