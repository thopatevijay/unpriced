// M3-08: a Koinly bulk-edit file of up to 100,000 rows (Koinly's own export limit) for the cap tests and the browser
// drop. It cycles the rows of missing-rates-sample.csv (the pumpfun-trader wallet's real signatures, block times and
// amounts, in the documented 21-column header) and gives each row a distinct ID, so every row is a real-length row.
// The output (~25 MB at 100,000 rows) is generated at test time and never committed:
//
//   pnpm tsx tests/fixtures/koinly/make-100k.ts [rows] [out]     # default 100000 rows into $TMPDIR
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const KOINLY_SAMPLE_PATH = resolve(import.meta.dirname, "missing-rates-sample.csv");

export interface MakeOptions {
  /** Characters appended to every row's Description (to build a file over the byte cap with fewer rows). */
  pad?: number;
}

/** `rows` data rows cycling the sample's rows, each with its own ID (`KTX-GEN-000001`…), CRLF line ends. */
export function makeKoinlyFile(rows: number, sample = readFileSync(KOINLY_SAMPLE_PATH, "utf8"), { pad = 0 }: MakeOptions = {}): string {
  const [header, ...data] = sample.trimEnd().split(/\r?\n/);
  const filler = "x".repeat(pad);
  const out: string[] = [header!];
  for (let i = 0; i < rows; i++) {
    const line = data[i % data.length]!.replace(/^[^,]*/, `KTX-GEN-${String(i + 1).padStart(6, "0")}`);
    out.push(pad > 0 ? `${line}${filler}` : line);
  }
  return `${out.join("\r\n")}\r\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = Number(process.argv[2] ?? 100_000);
  const out = process.argv[3] ?? join(process.env.TMPDIR ?? tmpdir(), `koinly-${rows}.csv`);
  const text = makeKoinlyFile(rows);
  writeFileSync(out, text);
  console.log(`${out}\t${rows} rows\t${Buffer.byteLength(text)} bytes`);
}
