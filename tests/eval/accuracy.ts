// pnpm eval:accuracy (M2-08): runs the product's normaliser and pricing chain over the ground-truth set,
// compares every result with the independent truth, regenerates docs/evidence/accuracy.md and exits
// non-zero when a gated threshold breaks. No network and no keys: every input is a recorded fixture.
// The report is rewritten only when a measurement changes, or always with `--write` (to refresh its
// Date · Commit line on purpose); every threshold is checked either way.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CANDLE_REF_BOUND } from "@/core/pricing/bounds";
import { TIER_CHAIN } from "@/core/pricing/tiers";
import { CG_FIXTURES_ABSENT, GT_CG_FIXTURES_DIR, hasGtCgFixtures } from "../helpers/cg-fixtures";
import { loadManifest } from "./dataset";
import { loadEvidence } from "./evidence";
import { candleRefCases, ceilSig, coverage, percentile, ratioCases, runSwaps, usdCases } from "./metrics";
import { renderReport, sameMeasurements, type Gate, type ReportInput } from "./report";

export const THRESHOLDS = { ratioExact: 1, candleRefWithinBound: 0.95, coverage: 0.9 } as const;
const REPORT = "docs/evidence/accuracy.md";

function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function main(): number {
  if (!hasGtCgFixtures) {
    // ADR 0016: the CoinGecko trades it scores against are not published; nothing is measured, so nothing is written.
    console.log(`eval:accuracy: SKIPPED. ${CG_FIXTURES_ABSENT} (${GT_CG_FIXTURES_DIR}). ${REPORT} is the private repo's last measured run.`);
    return 0;
  }
  const manifest = loadManifest();
  const rec = loadEvidence(manifest);
  const runs = runSwaps(manifest, rec);
  const ratio = ratioCases(runs);
  const usd = usdCases(runs);
  const candle = candleRefCases(runs);
  const cov = coverage(manifest, rec);
  const errors = candle.map((c) => c.error);
  const p95 = errors.length ? percentile(errors, 0.95) : Number.NaN;
  const bound = Number(CANDLE_REF_BOUND.relative);
  const within = errors.filter((e) => e <= bound).length;

  const gates: Gate[] = [
    { name: "Ratio exactness (own_fill and own_fill_candle_ref)", threshold: "100%", value: share(ratio.filter((r) => r.ok).length, ratio.length), pass: ratio.length > 0 && ratio.every((r) => r.ok) },
    { name: "own_fill reference USD taken exactly from the CoinGecko trade", threshold: "100%", value: share(usd.filter((u) => u.referenceExact).length, usd.length), pass: usd.length > 0 && usd.every((u) => u.referenceExact) },
    { name: "own_fill unit price = CoinGecko trade USD to 6 significant figures (every miss explained)", threshold: "100%, misses listed and explained", value: share(usd.filter((u) => u.agree).length, usd.length), pass: usd.every((u) => u.agree || u.explanation !== null) },
    { name: `own_fill_candle_ref within the published bound (${Number((bound * 100).toPrecision(4))}%)`, threshold: "≥ 95%", value: share(within, errors.length), pass: errors.length > 0 && within / errors.length >= THRESHOLDS.candleRefWithinBound },
    { name: "Pricing coverage (non-spam legs not needs_review)", threshold: "≥ 90%", value: share(cov.priced, cov.legs), pass: cov.legs > 0 && cov.priced / cov.legs >= THRESHOLDS.coverage },
  ];
  const input: ReportInput = {
    date: new Date().toISOString().slice(0, 10),
    commit: commit(),
    manifest,
    runs,
    tiers: TIER_CHAIN.map((t) => t.name),
    gates,
    ratio,
    usd,
    candle: { cases: candle, median: errors.length ? percentile(errors, 0.5) : Number.NaN, p95, max: Math.max(...errors), measuredBound: ceilSig(p95, 2), published: CANDLE_REF_BOUND },
    coverage: cov,
  };
  const rendered = renderReport(input);
  const current = existsSync(REPORT) ? readFileSync(REPORT, "utf8") : "";
  const write = process.argv.includes("--write") || !sameMeasurements(current, rendered);
  if (write) writeFileSync(REPORT, rendered);
  for (const g of gates) console.log(`${g.pass ? "PASS" : "FAIL"}  ${g.name}: ${g.value} (threshold ${g.threshold})`);
  console.log(`report: ${REPORT} (${write ? "written" : "unchanged; pass --write to refresh its date and commit"})`);
  return gates.every((g) => g.pass) ? 0 : 1;
}

const share = (n: number, d: number): string => (d === 0 ? "n/a (0 cases)" : `${((n / d) * 100).toFixed(2)}% (${n}/${d})`);

process.exitCode = main();
