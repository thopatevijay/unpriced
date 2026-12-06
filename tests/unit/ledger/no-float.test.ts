// M2-01 AC4: no `number` arithmetic on amounts in the ledger core. Amounts are bigint from the raw u64
// strings (and the integer lamport arrays) to the leg's `rawAmount`; a float conversion is a fabricated
// price waiting to happen. This scans the source, so a new file in src/core/ledger is covered too.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "src/core/ledger");
const SOURCES = readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
// Float conversions and float math. `Number.isSafeInteger` (a guard) and `Number.parseInt` (slot positions
// in coverage.ts, never amounts) are allowed.
const FORBIDDEN = /parseFloat\(|Number\(|\bMath\.(?:round|floor|ceil|trunc|pow)\(|\.toFixed\(|\bnew Number\b/;

describe("ledger core uses bigint for amounts (AC4)", () => {
  it("scans every ledger source file", () => {
    expect(SOURCES).toEqual(expect.arrayContaining(["normalise.ts", "roles.ts", "wsol.ts", "spam.ts", "tip-accounts.ts"]));
  });

  for (const file of SOURCES) {
    it(`${file} has no float conversion or float math`, () => {
      const offending = readFileSync(join(DIR, file), "utf8")
        .split("\n")
        .map((line, i) => ({ line: line.trim(), n: i + 1 }))
        .filter(({ line }) => !line.startsWith("//") && !line.startsWith("*") && FORBIDDEN.test(line));
      expect(offending).toEqual([]);
    });
  }
});
