/**
 * M0-06: count the rows of a Koinly "Missing rates" export by kind. Prints counts only, never a row.
 *
 *   node scripts/spikes/count-koinly-missing.ts <path-to-export.csv>
 *
 * The export stays local and is never committed (keep it under the gitignored data/raw/). Accepts
 * the "Bulk edit in Excel" CSV or a universal-layout CSV; an .xlsx must be saved as CSV first.
 * Exit codes: 0 counted, 2 bad usage or unreadable/unrecognised file.
 */
import { readFileSync } from 'node:fs';
import { countRows, formatCounts } from './koinly-missing.ts';

function main(argv: string[]): number {
  const path = argv[0];
  if (!path || argv.length > 1) {
    console.error('usage: node scripts/spikes/count-koinly-missing.ts <export.csv>');
    return 2;
  }
  if (/\.xlsx?$/i.test(path)) {
    console.error('this is an Excel file: open it and save/export it as CSV (UTF-8), then pass the .csv');
    return 2;
  }
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    console.error('cannot read the file at the given path');
    return 2;
  }
  try {
    console.log(formatCounts(countRows(text)));
    return 0;
  } catch (e) {
    // Error messages from countRows name columns only, never cell values.
    console.error(e instanceof Error ? e.message : 'could not parse the file');
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
