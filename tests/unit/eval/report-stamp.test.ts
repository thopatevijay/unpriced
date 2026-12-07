// BL-01 7469650130: the eval rewrites docs/evidence/accuracy.md only when a measurement changes, so the
// Date · Commit line alone must not count as a change, and any other line must.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sameMeasurements } from "../../eval/report";

const report = readFileSync("docs/evidence/accuracy.md", "utf8");

describe("sameMeasurements", () => {
  it("ignores a new date and commit", () => {
    const restamped = report.replace(/^- \*\*Date:\*\* .*$/m, "- **Date:** 2099-01-01 · **Commit:** `0000000`");
    expect(restamped).not.toBe(report);
    expect(sameMeasurements(report, restamped)).toBe(true);
  });

  it("sees a changed number", () => {
    const changed = report.replace(/(\d+\.\d+)%/, "0.01%");
    expect(changed).not.toBe(report);
    expect(sameMeasurements(report, changed)).toBe(false);
  });

  it("treats a missing report as changed", () => {
    expect(sameMeasurements("", report)).toBe(false);
  });
});
