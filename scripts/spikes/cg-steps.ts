// Recording steps for the M0-04 spike. Addresses are real public mainnet wallets, pools and mints found
// through CoinGecko itself (see docs/evidence/coingecko-live.md for how each was picked).
import { existsSync, readFileSync } from 'node:fs';
import Coingecko from '@coingecko/coingecko-typescript';
import { FIXTURE_ROOT, client, keyUsage, run, save, sleep, trimRows, type Params } from './cg-recorder.ts';

export const A = {
  /** Long-lived WIF holder; wallet trades back to Dec 2023 (multi-hop route on 2023-12-23). */
  oldWallet: 'F71rqn4UuBMVWhdE1Yr1aNmkXieTBVitFWyYgNDditV',
  /** Active memecoin trader (pump-fun bonding curve, meteora-dbc, pumpswap fills). */
  pumpTrader: '4PHFronnWowjfFWZDWdRqSFmsHfUQL6K7sD5t8M1D2mJ',
  multiHopTx: '3Ek9SCJRwW',
  solUsdcRaydium: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
  wifRaydium: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx',
  /** THAD: last trade 2024-04-22, total reserve $0.23 (dead by both rules). */
  deadMint: 'H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1',
  deadPool: 'HGQfgRBkLK6QBpR5FYcPNJ8Nm53mPWtTPV76MJpJC8WK',
  /** dinger: pump-fun bonding-curve pool, created 2025-10-31, never graduated, last trade 2026-10-06. */
  bondingPoolOld: '4iJBde3Yi7QW8moNYwDGnkq9hAdDHK4E8GVysBE5kvJq',
  /** SENDMAS: pump-fun bonding-curve pool created 2026-12-05. */
  bondingPoolLive: 'HZFyM5fyt4qUNkUqVpqcEDXT8PzppXDYwPdBNqdTUSkc',
} as const;

type Rec = { dir: string; name: string; path: string; params: Params; call: (cg: Coingecko) => PromiseLike<unknown>; keep?: number; pick?: (b: unknown) => unknown; note?: string };

const creditsTable = (): Record<string, number> => {
  const f = `${FIXTURE_ROOT}/key/credits.json`;
  if (!existsSync(f)) return {};
  const rows = JSON.parse(readFileSync(f, 'utf8')) as { classes: Array<{ dir: string; creditsPerCall: number }> };
  return Object.fromEntries(rows.classes.map((c) => [c.dir, c.creditsPerCall]));
};

export async function record(cg: Coingecko, recs: Rec[]): Promise<void> {
  const credits = creditsTable();
  for (const r of recs) {
    const res = await run(`${r.dir}/${r.name}`, () => r.call(cg));
    const trimmed = r.pick ? { body: r.pick(res.body) } : trimRows(res.body, r.keep ?? 5);
    save(r.dir, r.name, trimmed.body, {
      path: r.path, params: r.params, status: res.status, credits: credits[r.dir] ?? null,
      ...('total' in trimmed && trimmed.total !== undefined ? { rowsTotal: trimmed.total, rowsKept: trimmed.kept } : {}),
      ...(r.note ? { note: r.note } : {}),
    });
    console.log(`${res.status} ${r.dir}/${r.name}`);
  }
}

type Row = { attributes: Record<string, unknown> };
/** Keeps rows matching `want` plus the first `head` rows, preserving order and meta. */
export const keepWhere = (want: (a: Record<string, unknown>) => boolean, head = 2) => (b: unknown): unknown => {
  const body = b as { data?: Row[] };
  if (!Array.isArray(body.data)) return b;
  return { ...body, data: body.data.filter((r, i) => i < head || want(r.attributes)) };
};

/** OHLCV bodies: keep the newest `n` candles. */
export const keepCandles = (n: number) => (b: unknown): unknown => {
  const body = b as { data?: { attributes?: { ohlcv_list?: unknown[] } } };
  const list = body.data?.attributes?.ohlcv_list;
  if (!list) return b;
  return { ...body, data: { ...body.data, attributes: { ...body.data?.attributes, ohlcv_list: list.slice(0, n) } }, _trim: { candlesTotal: list.length } };
};

/** market_chart bodies: keep first 3 + last 2 points of each series, and the point count. */
export const keepSeriesEnds = (b: unknown): unknown => {
  const body = b as Record<string, unknown[]>;
  if (!Array.isArray(body.prices)) return b;
  const ends = (s: unknown[]) => [...s.slice(0, 3), ...s.slice(-2)];
  return { prices: ends(body.prices), market_caps: ends(body.market_caps ?? []), total_volumes: ends(body.total_volumes ?? []), _trim: { points: body.prices.length } };
};

export interface CreditClass { dir: string; label: string; call: (cg: Coingecko) => PromiseLike<unknown> }

/** Measures credits per call for each class: /key, n calls, settle, /key. Bounded waits, no polling. */
export async function measureCredits(cg: Coingecko, classes: CreditClass[], n = 5): Promise<Array<{ dir: string; label: string; calls: number; delta: number; creditsPerCall: number }>> {
  const out = [];
  for (const c of classes) {
    await sleep(8000);
    const before = await keyUsage(cg);
    for (let i = 0; i < n; i += 1) await run(`credits ${c.label}`, () => c.call(cg));
    await sleep(8000);
    const after = await keyUsage(cg);
    const delta = after.keyTotal - before.keyTotal - 1; // minus the `before` /key read itself
    out.push({ dir: c.dir, label: c.label, calls: n, delta, creditsPerCall: Math.round((delta / n) * 100) / 100 });
    console.log(c.label, delta, '/', n);
  }
  return out;
}

export const badKeyClient = (): Coingecko => client('invalid-key-for-401-envelope');

const UNKNOWN_POOL = '11111111111111111111111111111112';
const RANGE = (p: string) => `/onchain/networks/solana/pools/${p}/trades/range`;

/** Error envelopes: 401 (bad key), 404 (unknown pool), 400 (from > to), and an Enterprise-only interval. */
export async function recordErrors(cg: Coingecko): Promise<void> {
  const bad = badKeyClient();
  await record(cg, [
    { dir: 'errors', name: '401-bad-key', path: '/key', params: {}, call: () => bad.key.get(), note: 'invalid key value (not the real key)' },
    { dir: 'errors', name: '404-unknown-pool', path: RANGE(UNKNOWN_POOL), params: { from: '1796000000', to: '1796000600' },
      call: (c) => c.onchain.networks.pools.trades.getRange(UNKNOWN_POOL, { network: 'solana', from: '1796000000', to: '1796000600' }) },
    { dir: 'errors', name: '400-range-from-after-to', path: RANGE(A.solUsdcRaydium), params: { from: '1796000600', to: '1796000000' },
      call: (c) => c.onchain.networks.pools.trades.getRange(A.solUsdcRaydium, { network: 'solana', from: '1796000600', to: '1796000000' }) },
    { dir: 'errors', name: 'plan-restricted-interval-5m', path: '/coins/solana/market_chart/range', params: { vs_currency: 'usd', from: '1796000000', to: '1796086400', interval: '5m' },
      call: (c) => c.coins.marketChart.getRange('solana', { vs_currency: 'usd', from: '1796000000', to: '1796086400', interval: '5m' }), note: '5m interval is Enterprise-only' },
  ]);
}
