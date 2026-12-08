// CoinGecko credit monitoring (M4-05, B6 #9). Reads `GET /key` (plan usage, no receipt) at most once per 10 minutes
// across every instance (a `rate_buckets` token), computes used / monthly credit, and at ≥ 50% and ≥ 80% sends ONE
// alert per threshold per UTC month: the dedupe is a capped counter in `rate_buckets` (limit 1), so a repeat reading,
// another instance or a retried step never re-fires. The alert carries numbers only, never the key.
import type { Logger } from "pino";
import { incrementCapped, takeTokens, type AnyDb } from "@/adapters/db";
import type { MarketData } from "@/core/market/port";
import type { KeyUsage } from "@/core/market/types";

/** Fractions of the monthly credit that alert, lowest first. */
export const CREDIT_THRESHOLDS = [0.5, 0.8] as const;
export const KEY_CHECK_BUCKET_KEY = "coingecko:key-check";
/** One `GET /key` per 10 minutes, shared by every instance. */
export const KEY_CHECK_BUCKET = { capacity: 1, refillPerSecond: 1 / 600 } as const;

export interface CreditAlert {
  /** Whole percent: 50 or 80. */
  thresholdPct: number;
  usedThisMonth: number;
  monthlyCredit: number;
  /** used / monthly, 0..1+. */
  ratio: number;
  /** `YYYY-MM` (UTC) the alert is deduped on. */
  month: string;
}

export interface CreditCheckDeps {
  db: AnyDb;
  market: Pick<MarketData, "keyUsage">;
  logger: Logger;
  /** Sends the alert (Sentry message in production). Called at most once per threshold per month. */
  alert: (alert: CreditAlert) => Promise<void> | void;
  now?: () => Date;
}

export interface CreditReading {
  usedThisMonth: number;
  monthlyCredit: number;
  ratio: number;
  /** Thresholds (whole percent) that alerted on this reading; empty when none was new. */
  fired: number[];
}

/** used / monthly credit of the account (the shared pool every key draws from). 0 when the plan reports no credit. */
export function creditRatio(usage: Pick<KeyUsage, "usedThisMonth" | "monthlyCredit">): number {
  return usage.monthlyCredit > 0 ? usage.usedThisMonth / usage.monthlyCredit : 0;
}

/** The thresholds a ratio has reached, as whole percents. */
export function thresholdsReached(ratio: number): number[] {
  return CREDIT_THRESHOLDS.filter((t) => ratio >= t).map((t) => Math.round(t * 100));
}

export const utcMonth = (d: Date): string => d.toISOString().slice(0, 7);
export const alertDedupeKey = (month: string, pct: number): string => `coingecko:credit-alert:${month}:${pct}`;

/**
 * Reads the key usage and alerts on newly crossed thresholds. With `throttle` (after a scan) it returns null without
 * calling CoinGecko when another reading happened in the last 10 minutes; the daily cron passes `throttle: false`.
 */
export async function checkCreditUsage(deps: CreditCheckDeps, options: { throttle?: boolean } = {}): Promise<CreditReading | null> {
  if (options.throttle !== false && !(await takeTokens(deps.db, KEY_CHECK_BUCKET_KEY, KEY_CHECK_BUCKET)).allowed) return null;
  const usage = await deps.market.keyUsage();
  const ratio = creditRatio(usage);
  const month = utcMonth((deps.now ?? (() => new Date()))());
  const fired: number[] = [];
  for (const pct of thresholdsReached(ratio)) {
    if ((await incrementCapped(deps.db, alertDedupeKey(month, pct), 1)) === null) continue;
    const alert: CreditAlert = { thresholdPct: pct, usedThisMonth: usage.usedThisMonth, monthlyCredit: usage.monthlyCredit, ratio, month };
    deps.logger.warn({ event: "cg_credit_threshold", ...alert }, "cg_credit_threshold");
    await deps.alert(alert);
    fired.push(pct);
  }
  deps.logger.info({ usedThisMonth: usage.usedThisMonth, monthlyCredit: usage.monthlyCredit, ratio, fired }, "coingecko credit checked");
  return { usedThisMonth: usage.usedThisMonth, monthlyCredit: usage.monthlyCredit, ratio, fired };
}
