// ADR 0016: reports each suite left out for want of CoinGecko recordings as a skipped test that says why, so a run of
// the public snapshot shows them instead of silently running fewer files. With the recordings present it checks
// instead that every listed suite still exists (the lists in tests/helpers/cg-fixtures.ts stay true).
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CG_FIXTURES_ABSENT, CG_SUITES, GT_CG_SUITES, skippedSuites } from "./helpers/cg-fixtures";

describe("suites that replay recorded CoinGecko responses (ADR 0016)", () => {
  const skipped = skippedSuites();
  for (const file of skipped) it.skip(`${file}: ${CG_FIXTURES_ABSENT}`, () => {});

  it.skipIf(skipped.length > 0)("the recordings are present: every listed suite exists and runs", () => {
    for (const file of [...CG_SUITES, ...GT_CG_SUITES]) expect(existsSync(file), file).toBe(true);
  });
});
