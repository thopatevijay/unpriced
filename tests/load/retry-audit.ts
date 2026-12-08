// M4-07: did each throttled CoinGecko call wait out its Retry-After? The replay server sees requests by key, and in
// the load mix many scans ask for the same key, so it cannot tell a scan's retry from another scan's first request.
// The app's transport log can: every attempt is logged with its scanId, path, attempt number and duration
// (`coingecko call` at info, `coingecko call failed` at warn), right after its response. For each 429 at attempt n,
// the same scan's attempt n + 1 on the same path was sent at (its log time − its duration).
import { readFileSync } from "node:fs";

interface Attempt {
  at: number;
  scanId: string;
  path: string;
  status: number | null;
  ms: number;
  attempt: number;
}

export interface RetryAudit {
  throttled: number;
  /** 429s whose next attempt was found in the log. */
  followed: number;
  /** Follow-ups sent before the Retry-After had passed. */
  early: number;
  minWaitMs: number | null;
  /** 429s with no next attempt (the scan's breaker opened, or the attempt cap was reached). */
  unfollowed: number;
}

function attempts(logFile: string, since: number, until: number): Attempt[] {
  const out: Attempt[] = [];
  for (const line of readFileSync(logFile, "utf8").split("\n")) {
    if (!line.startsWith("{") || !line.includes('"coingecko call')) continue;
    const j = JSON.parse(line) as { time?: string; scanId?: string; path?: string; status?: number | null; ms?: number; attempt?: number };
    const at = Date.parse(j.time ?? "");
    if (!(at >= since && at <= until) || !j.scanId || !j.path || typeof j.ms !== "number" || typeof j.attempt !== "number") continue;
    out.push({ at, scanId: j.scanId, path: j.path, status: j.status ?? null, ms: j.ms, attempt: j.attempt });
  }
  return out.sort((a, b) => a.at - b.at);
}

export function auditRetries(logFile: string, since: number, until: number, retryAfterMs: number): RetryAudit {
  const all = attempts(logFile, since, until);
  const used = new Set<Attempt>();
  const audit: RetryAudit = { throttled: 0, followed: 0, early: 0, minWaitMs: null, unfollowed: 0 };
  for (const a of all.filter((x) => x.status === 429)) {
    audit.throttled += 1;
    const next = all.find((x) => !used.has(x) && x.scanId === a.scanId && x.path === a.path && x.attempt === a.attempt + 1 && x.at >= a.at);
    if (!next) {
      audit.unfollowed += 1;
      continue;
    }
    used.add(next);
    const wait = next.at - next.ms - a.at;
    audit.followed += 1;
    audit.minWaitMs = Math.min(audit.minWaitMs ?? Infinity, wait);
    if (wait < retryAfterMs) audit.early += 1;
  }
  return audit;
}
