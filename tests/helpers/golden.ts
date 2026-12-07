// Golden files (M3-04): a generated export must equal its checked-in file byte for byte. `UPDATE_GOLDEN=1` rewrites
// the file instead (review the diff before committing it). Kept outside src/core: tests there do no I/O.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const EXPORTS_FIXTURES = join(process.cwd(), "tests/fixtures/exports");

/** The checked-in golden content, after rewriting it first when UPDATE_GOLDEN=1. */
export function golden(relative: string, actual: string): string {
  const path = join(EXPORTS_FIXTURES, relative);
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
  }
  return readFileSync(path, "utf8");
}
