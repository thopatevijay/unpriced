// ADR 0016: the public snapshot has no recorded CoinGecko response. The suites that replay one are listed here; when
// the recordings are absent, vitest.config.ts leaves those files out and tests/public-snapshot-skips.test.ts reports
// each one as skipped with REASON. Suites that need a recording in only some tests skip those tests with
// `skip(!hasCgFixtures, CG_FIXTURES_ABSENT)`. With the recordings present (the private repo, its CI) nothing skips.
import { existsSync } from "node:fs";

export const CG_FIXTURES_DIR = "tests/fixtures/coingecko";
export const GT_CG_FIXTURES_DIR = "tests/fixtures/ground-truth/coingecko";

/**
 * The private recorded set ships its own validation suite; `pnpm fixtures:record` (which fills only the e2e replay
 * folder) never writes it, so this tells the full set apart from a judge's e2e recordings.
 */
export const hasCgFixtures = existsSync(`${CG_FIXTURES_DIR}/fixtures.test.ts`);
export const hasGtCgFixtures = existsSync(GT_CG_FIXTURES_DIR);

export const CG_FIXTURES_ABSENT =
  "CoinGecko response fixtures are not in the public snapshot (ADR 0016); run in the private repo";

/** Test files that replay recordings from tests/fixtures/coingecko in every test (or at import). */
export const CG_SUITES: readonly string[] = [
  "src/app/scan/[id]/_components/koinly/koinly-filter.test.tsx",
  "src/app/scan/[id]/_components/koinly/koinly-worker.test.ts",
  "src/core/exports/exporters.test.ts",
  "src/core/exports/koinly-custom-prices.golden.test.ts",
  "src/core/exports/koinly-missing-rates.fixture.test.ts",
  "src/core/exports/onward-events.test.ts",
  "tests/budget/key-usage.test.ts",
  "tests/fixtures/helius/token2022-scaled/scaled.test.ts",
  "tests/integration/coingecko-adapter.test.ts",
  "tests/integration/fx-loader.test.ts",
  "tests/integration/onward-events-db.test.ts",
  "tests/integration/price-receipts.test.ts",
  "tests/integration/price-step.test.ts",
  "tests/records/dead-tokens-read.test.ts",
  "tests/records/ohlc-cache-token.test.ts",
  "tests/records/recording-step.test.ts",
  "tests/records/records-replay.test.ts",
  "tests/unit/app/export-view.test.ts",
  "tests/unit/market/mappers.test.ts",
  "tests/unit/pricing/candle.test.ts",
  "tests/unit/pricing/chain.test.ts",
  "tests/unit/pricing/edge-legs-2.test.ts",
  "tests/unit/pricing/edge-legs.test.ts",
  "tests/unit/pricing/engine-scaled.test.ts",
  "tests/unit/pricing/engine.property.test.ts",
  "tests/unit/pricing/implied-fill.test.ts",
  "tests/unit/pricing/inactive-source.test.ts",
  "tests/unit/pricing/own-fill.test.ts",
  "tests/unit/pricing/pool-choice.test.ts",
  "tests/unit/pricing/same-block.test.ts",
  "tests/unit/pricing/scaled.test.ts",
  "tests/unit/pricing/stable-reference.test.ts",
  "tests/unit/scans/receipt-links.test.ts",
];

/** Test files that read the accuracy eval's recordings (tests/fixtures/ground-truth/coingecko). */
export const GT_CG_SUITES: readonly string[] = [
  "src/app/scan/[id]/_components/receipt-sol-coin-price.test.tsx",
  "tests/unit/pricing/sol-coin-reference.test.ts",
];

/** The listed suites this checkout cannot run (empty when the recordings are present). */
export const skippedSuites = (): readonly string[] => [
  ...(hasCgFixtures ? [] : CG_SUITES),
  ...(hasGtCgFixtures ? [] : GT_CG_SUITES),
];
