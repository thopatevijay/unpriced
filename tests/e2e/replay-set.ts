// M4-06: what the keyless e2e replays, shared by the replay server, the Playwright config and the specs.
import { existsSync } from "node:fs";
import { join } from "node:path";

export const CG_ROOT = "tests/fixtures/coingecko";
/** Where `pnpm fixtures:record` (and M4-06's own fill) writes the responses the replay set lacked. */
export const CG_RECORD_DIR = "e2e-hero";

/**
 * CoinGecko folders served, first match wins: M4-06's own recordings, then the recorded price scans (M2-06, with
 * M3-10's SOL coin-chart fills), their FX loads (M2-07) and the dead-record recordings (M3-01, M3-09).
 */
export const REPLAY_SET: readonly string[] = [
  CG_RECORD_DIR,
  "price-scan-3v1tqulu",
  "fx-scan-3v1tqulu",
  "price-scan-2gvbc7up",
  "price-scan-7ls3xt1t",
  "price-scan-3tamjqzh",
  "price-scan-3mt4sd5t",
  "records",
  "fx-dead-records",
];

/**
 * True when the CoinGecko recordings exist (they are absent from the public snapshot, ADR 0016), or while
 * `pnpm fixtures:record` records them.
 */
export const hasCoingeckoRecordings = (): boolean => process.env.E2E_RECORD === "1" || existsSync(join(CG_ROOT, CG_RECORD_DIR, "manifest.json"));

/** M3-01's recorded dead-token responses, replayed in-process by tests/helpers/seed-dead-records.ts. */
export const hasDeadRecordFixtures = (): boolean => existsSync(join(CG_ROOT, "records", "manifest.json"));

export const RECORD_HINT =
  "CoinGecko responses are not published in this repo (ADR 0016). Run `pnpm fixtures:record` once with your own COINGECKO_API_KEY to record them, then `pnpm test:e2e` replays them with no key.";
