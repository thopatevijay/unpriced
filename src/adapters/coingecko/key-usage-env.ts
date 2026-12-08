// Production wiring of the credit check (M4-05): the CoinGecko adapter from the environment (no scan, so `GET /key`
// never spends a scan's cap) and a Sentry message per alert. M4-08 routes these messages to the owner.
import * as Sentry from "@sentry/nextjs";
import type { Logger } from "pino";
import type { AnyDb } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "./client";
import { checkCreditUsage, type CreditAlert, type CreditReading } from "./key-usage";

export async function sentryCreditAlert(a: CreditAlert): Promise<void> {
  Sentry.captureMessage(`CoinGecko credit ${a.thresholdPct}% used this month`, {
    level: a.thresholdPct >= 80 ? "error" : "warning",
    tags: { check: "cg_credit_threshold", threshold: String(a.thresholdPct), month: a.month },
    extra: { usedThisMonth: a.usedThisMonth, monthlyCredit: a.monthlyCredit, ratio: a.ratio },
    // M4-08: one Sentry issue per threshold per month, so the alert rule's "first seen" emails each crossing once.
    fingerprint: ["cg_credit_threshold", String(a.thresholdPct), a.month],
  });
  await Sentry.flush(2_000);
}

/** The plan's usage exists only on CoinGecko's own API: a replay server or local fake (tests, e2e) has none. */
export function isCoingeckoHost(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).hostname.endsWith(".coingecko.com");
  } catch {
    return false;
  }
}

/** Null when throttled, with no key (CI, Preview), or when the base URL is not CoinGecko's (no plan to read). */
export async function checkCreditUsageFromEnv(db: AnyDb, logger: Logger, options: { throttle?: boolean } = {}): Promise<CreditReading | null> {
  if (!process.env.COINGECKO_API_KEY?.trim()) return null;
  const config = coingeckoEnv(process.env);
  if (!isCoingeckoHost(config.baseUrl)) return null;
  const market = createCoingeckoMarket({ ...config, db, logger });
  return checkCreditUsage({ db, market, logger, alert: sentryCreditAlert }, options);
}
