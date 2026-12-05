// M0-06 count script. Every row below is synthetic (made-up symbols, IDs and hashes): no real
// Koinly export is ever committed. Layouts follow docs/research/notes/kickoff-tax-formats.md §1a/§1b.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classify, countRows, formatCounts, parseCsv, symbolOf } from './koinly-missing.ts';

// The ticket's Validation Gate sample (universal layout), byte for byte.
const GATE_SAMPLE =
  'Date,Type,Sent Amount,Sent Currency,Received Amount,Received Currency,TxHash\n' +
  '2025-01-01 10:00:00,exchange,1,SOL,1000,TOKA,sigA\n' +
  '2025-01-02 10:00:00,exchange,500,TOKA,20,TOKB,sigB\n' +
  '2025-01-03 10:00:00,deposit,,,50,TOKC,sigC\n' +
  '2025-01-04 10:00:00,withdrawal,5,TOKC,,,sigD\n' +
  '2025-01-05 10:00:00,exchange,10,USDC,300,TOKD,sigE\n';

const BULK_HEADER =
  'ID (read-only),Date (UTC),Type,Tag,From Wallet ID,From Amount,From Currency,To Wallet ID,To Amount,To Currency,' +
  'Fee Amount,Fee Currency,Net Worth Amount,Net Worth Currency,Fee Worth Amount,Fee Worth Currency,Deleted,TxSrc,TxDest,TxHash,Description';
const bulkRow = (o: { type: string; fa?: string; fc?: string; ta?: string; tc?: string; del?: string; desc?: string }) =>
  ['ID-SECRET-1', '2025-02-01 00:00:00', o.type, '', 'WALLET-SECRET', o.fa ?? '', o.fc ?? '', 'WALLET-SECRET', o.ta ?? '', o.tc ?? '',
    '', '', '', '', '', '', o.del ?? 'false', 'SRC-SECRET', 'DEST-SECRET', 'HASH-SECRET', o.desc ?? ''].join(',');

describe('count-koinly-missing (M0-06)', () => {
  it('counts the gate sample: 2 quote swaps, 1 token-token, 1 receive, 1 send', () => {
    const r = countRows(GATE_SAMPLE);
    expect(r.layout).toBe('universal');
    expect(r.counts).toEqual({ quote_token_swap: 2, token_token_swap: 1, receive: 1, send: 1, other: 0 });
    expect(r.total).toBe(5);
  });

  it('reads the bulk-edit layout, currency cells with internal IDs, and skips Deleted rows', () => {
    const csv = [
      BULK_HEADER,
      bulkRow({ type: 'exchange', fa: '0.5', fc: 'SOL;1', ta: '1000', tc: 'TOKX;777' }),
      bulkRow({ type: 'exchange', fa: '1000', fc: 'TOKX;777', ta: '9', tc: 'WSOL;2' }),
      bulkRow({ type: 'exchange', fa: '10', fc: 'TOKX;777', ta: '3', tc: 'TOKY;778' }),
      bulkRow({ type: 'crypto_deposit', ta: '42', tc: 'TOKZ;779', desc: '"a, quoted ""desc"""' }),
      bulkRow({ type: 'transfer', fa: '1', fc: 'SOL;1', ta: '1', tc: 'SOL;1' }),
      bulkRow({ type: 'exchange', fa: '1', fc: 'SOL;1', ta: '5', tc: 'TOKQ;9', del: 'true' }),
    ].join('\r\n');
    const r = countRows(csv);
    expect(r.layout).toBe('bulk-edit');
    expect(r.counts).toEqual({ quote_token_swap: 2, token_token_swap: 1, receive: 1, send: 0, other: 1 });
    expect(r.excludedDeleted).toBe(1);
  });

  it('classifies edge rows: zero amounts, same currency, empty', () => {
    expect(classify('exchange', '0', 'SOL', '100', 'TOKA')).toBe('receive');
    expect(classify('exchange', '1', 'TOKA', '1', 'TOKA')).toBe('other');
    expect(classify('', '', '', '', '')).toBe('other');
    expect(classify('trade', '2', 'USDC', '1', 'SOL')).toBe('token_token_swap'); // quote<->quote is not a token swap
  });

  it('parses quoted fields with commas, doubled quotes and a BOM', () => {
    expect(parseCsv('﻿a,"b, c","d ""e"""\n\n1,2,3')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
    expect(symbolOf(' usdc (ID 99) ')).toBe('USDC');
  });

  it('names only columns when the header is unknown', () => {
    expect(() => countRows('Foo,Bar\nsecret-value,x\n')).toThrow(/unrecognised Koinly header/);
    expect(() => countRows('Foo,Bar\nsecret-value,x\n')).not.toThrow(/secret-value/);
  });

  it('prints counts only, never a row value (CLI end to end)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'koinly-'));
    const file = join(dir, 'sample.csv');
    writeFileSync(file, [BULK_HEADER, bulkRow({ type: 'exchange', fa: '1', fc: 'SOL;1', ta: '5', tc: 'TOKX;7', desc: 'DESC-SECRET' })].join('\n'));
    const out = execFileSync(process.execPath, ['scripts/spikes/count-koinly-missing.ts', file], { encoding: 'utf8' });
    expect(out).toContain('SOL/USDC <-> token swap | 1 | 100.0%');
    expect(out).not.toMatch(/SECRET|TOKX|2025-02-01/);
    expect(formatCounts(countRows(GATE_SAMPLE))).not.toMatch(/sig[A-E]/);
  });
});
