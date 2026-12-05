// Maps a failed POST /api/scans to the start screen's designed error (docs/design/screens/start.md, Copy).
// The codes and Retry-After semantics are M1-02's (#13): 429 rate_limited and 503 daily_cap carry
// Retry-After in seconds; 403 bot; 400 invalid_wallet is shown inline under the field.
import { clockTime } from "./format";
import { t } from "./messages";

export interface StartBanner {
  kind: "banner";
  code: "rate_limited" | "daily_cap" | "bot_check" | "offline" | "internal";
  title: string;
  body: string;
}
export type StartError = { kind: "inline" } | StartBanner;

function banner(code: StartBanner["code"], values: Record<string, string | number> = {}): StartBanner {
  return { kind: "banner", code, title: t(`error.${code}.title`), body: t(`error.${code}.body`, values) };
}

/** Seconds from a Retry-After header (delta-seconds form only, as the API sends). */
export function retryAfterSeconds(header: string | null): number | null {
  if (!header || !/^\d+$/.test(header.trim())) return null;
  return Number(header.trim());
}

export function startErrorFor(status: number, code: string | undefined, retryAfter: string | null, now: Date = new Date()): StartError {
  if (status === 400 && code === "invalid_wallet") return { kind: "inline" };
  const seconds = retryAfterSeconds(retryAfter);
  if (status === 429 || code === "rate_limited") {
    const s = seconds ?? 3600;
    return banner("rate_limited", { time: clockTime(new Date(now.getTime() + s * 1000)), minutes: Math.max(1, Math.ceil(s / 60)) });
  }
  if (status === 503 || code === "daily_cap") {
    const s = seconds ?? 0;
    return banner("daily_cap", { time: clockTime(new Date(now.getTime() + s * 1000), "UTC") });
  }
  if (status === 403 || code === "bot") return banner("bot_check");
  return banner("internal");
}

export const offlineError = (): StartBanner => banner("offline");
export const internalError = (): StartBanner => banner("internal");
