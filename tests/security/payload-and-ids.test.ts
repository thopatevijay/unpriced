// M4-04 limits that need no database: the Koinly file caps (the file is parsed in the browser and never uploaded,
// so the cap is enforced in the Web Worker before the file is read), the matched-rows input to the matcher, and the
// unguessable scan ids (≥ 128 bits from the CSPRNG). docs/security.md links here.
import { describe, expect, it } from "vitest";
import { handleMatch, handleParse } from "@/app/scan/[id]/_components/koinly/koinly-worker-core";
import { KOINLY_MAX_BYTES, KOINLY_MAX_ROWS, parseKoinlyMissingRates } from "@/core/exports/koinly-missing-rates";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { newScanId, SCAN_ID_LENGTH, SCAN_ID_PATTERN, SCAN_ID_RANDOM_BYTES } from "@/core/scans/ids";

/** A Blob that reports `size` bytes without allocating them; reading it would be a bug. */
function hugeBlob(size: number): Blob {
  return {
    size,
    text: () => Promise.reject(new Error("an oversized file must be refused before it is read")),
  } as unknown as Blob;
}

describe("Koinly file and matched-rows caps", () => {
  it(`a file over ${KOINLY_MAX_BYTES} bytes is refused as too_large before it is read`, async () => {
    expect(await handleParse(hugeBlob(KOINLY_MAX_BYTES + 1))).toEqual({ ok: false, error: "too_large" });
  });

  it("the parser refuses an oversized byte length and more rows than the cap", () => {
    expect(parseKoinlyMissingRates("Date,TxHash\n", KOINLY_MAX_BYTES + 1)).toEqual({ ok: false, error: "too_large" });
    const header =
      "Date,Type,Tag,From Wallet,From Amount,From Currency,To Wallet,To Amount,To Currency,Fee Amount,Fee Currency," +
      "Net Worth Amount,Net Worth Currency,Fee Worth Amount,Fee Worth Currency,Deleted,TxSrc,TxDest,TxHash,Description";
    const rows = Array.from({ length: KOINLY_MAX_ROWS + 1 }, () => "2026-01-01 00:00 UTC,,,,,,,,,,,,,,,,,,,").join("\n");
    expect(parseKoinlyMissingRates(`${header}\n${rows}`)).toEqual({ ok: false, error: "too_large" });
  });

  it(`the matcher refuses an oversized matched-rows payload (more than ${KOINLY_MAX_ROWS} rows)`, () => {
    const row = { txHash: "5SUodwkp5SGofwVYqEkjy1ST55VJcWKCNibZc8JrDUmpReZv78TRDN574AyEcJRJ73c3zqtXwyZgRpQTdxFSW2Z7", currency: "BONK", date: "2026-01-01 00:00" };
    expect(handleMatch(JSON.stringify([row]), []).ok).toBe(true); // the row shape itself is valid
    expect(handleMatch(JSON.stringify(Array.from({ length: KOINLY_MAX_ROWS + 1 }, () => row)), [])).toEqual({ ok: false, error: "rows" });
  });

  it("the matcher refuses a matched-rows payload that is not the parser's row shape", () => {
    expect(handleMatch("not json", [])).toEqual({ ok: false, error: "rows" });
    expect(handleMatch(JSON.stringify([{ txHash: 1 }]), [])).toEqual({ ok: false, error: "rows" });
  });
});

describe("scan ids", () => {
  it("carry ≥ 128 bits from the CSPRNG and match the strict id schema", () => {
    expect(SCAN_ID_RANDOM_BYTES * 8).toBeGreaterThanOrEqual(128);
    const ids = Array.from({ length: 2_000 }, () => newScanId());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids.slice(0, 50)) {
      expect(id).toHaveLength(SCAN_ID_LENGTH);
      expect(id).toMatch(SCAN_ID_PATTERN);
      expect(scanIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it("share no predictable prefix: each leading character is spread over the alphabet", () => {
    const firsts = new Set(Array.from({ length: 2_000 }, () => newScanId()[0]));
    expect(firsts.size).toBeGreaterThan(20);
  });

  it("are rejected by the API schema when guessable or malformed", () => {
    for (const bad of ["1", "0".repeat(31), "../etc/passwd", "a".repeat(33), "ILOU".repeat(8)]) expect(scanIdSchema.safeParse(bad).success).toBe(false);
  });
});
