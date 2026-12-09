// Scan limits (ADR 0009). Pure constants plus parsers for the env overrides: the caller
// reads the environment and passes the raw value in.

/** Global cap on new scans per UTC day (`SCAN_DAILY_CAP = 100`, docs/security.md threat 3). */
export const SCAN_DAILY_CAP = 100;

/** New scans one IP may start per hour (token bucket, capacity = this, refilled over an hour). */
export const SCANS_PER_IP_PER_HOUR = 5;
export const IP_BUCKET = {
  capacity: SCANS_PER_IP_PER_HOUR,
  refillPerSecond: SCANS_PER_IP_PER_HOUR / 3600,
} as const;

/** Per-scan Workflow step ceiling (ADR 0002: at most ~10 coarse steps per scan). */
export const MAX_STEPS_PER_SCAN = 10;

/** A positive integer from `raw`, else `fallback` (a bad env value must not lift or zero a limit). */
export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function resolveDailyCap(raw: string | undefined): number {
  return parsePositiveInt(raw, SCAN_DAILY_CAP);
}
