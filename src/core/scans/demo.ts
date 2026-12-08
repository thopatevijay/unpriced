// The demo wallet (M4-05): a real public wallet from the fixture list (`tests/fixtures/wallets.json`, `demo`).
// Its scans are real scans, not a mode: they skip the daily scan cap, are kept past the 30-day retention, and a
// daily cron keeps one fresh in the 24 h scan cache so the hosted app never shows judges a cold path.
import wallets from "../../../tests/fixtures/wallets.json";

export const DEMO_WALLET: string = wallets.demo;

export function isDemoWallet(wallet: string): boolean {
  return wallet === DEMO_WALLET;
}

/** A demo scan's `expires_at`: past any retention run (a far-future date, not 'infinity', so it stays a valid Date). */
export const RETENTION_EXEMPT_EXPIRES_AT = new Date("9999-12-31T00:00:00.000Z");

/** A finished scan answers a new POST for the same wallet for this long (fiat is read-time, so no currency re-scans). */
export const SCAN_CACHE_MS = 24 * 3_600_000;

/** The daily cron re-scans the demo wallet when its newest finished scan is older than this (well inside the 24 h cache). */
export const DEMO_WARM_AFTER_MS = 12 * 3_600_000;
