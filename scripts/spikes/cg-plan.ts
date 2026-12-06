// What the M0-04 spike records: one entry per fixture. Paths/params here go into each manifest.json
// (never the key). Each call is made through the official SDK's typed method for that endpoint.
import type Coingecko from '@coingecko/coingecko-typescript';
import { A, keepCandles, keepSeriesEnds, keepWhere, type CreditClass } from './cg-steps.ts';

const N = 'solana';
const wt = (w: string) => `/onchain/networks/solana/wallets/${w}/trades`;
const wtr = (w: string) => `/onchain/networks/solana/wallets/${w}/transfers`;
const ohlcv = (p: string, tf: string) => `/onchain/networks/solana/pools/${p}/ohlcv/${tf}`;

const walletRecs = [
  { dir: 'wallet-trades', name: 'old-wallet-2023-12-22', path: wt(A.oldWallet), params: { from: '2023-12-22', to: '2024-01-20', per_page: 300 },
    call: (cg: Coingecko) => cg.onchain.networks.wallets.trades.get(A.oldWallet, { network: N, from: '2023-12-22', to: '2024-01-20', per_page: 300 }),
    pick: keepWhere((a) => String(a.tx_hash).startsWith(A.multiHopTx)), note: 'depth: Dec 2023 rows; multi-hop tx 3Ek9… gives one row per pool hop' },
  { dir: 'wallet-trades', name: 'pump-trader-recent', path: wt(A.pumpTrader), params: { per_page: 300 },
    call: (cg: Coingecko) => cg.onchain.networks.wallets.trades.get(A.pumpTrader, { network: N, per_page: 300 }),
    pick: keepWhere((a) => a.pool_dex === 'meteora-dbc', 3), note: 'no from/to: last 7 days; kept the first 3 rows and the meteora-dbc (bonding-curve) rows' },
  { dir: 'errors', name: '400-wallet-window-over-30-days', path: wt(A.oldWallet), params: { from: '2023-11-22', to: '2024-01-20' },
    call: (cg: Coingecko) => cg.onchain.networks.wallets.trades.get(A.oldWallet, { network: N, from: '2023-11-22', to: '2024-01-20' }), note: 'error envelope: window > 30 days' },
  { dir: 'wallet-transfers', name: 'old-wallet-2023-12-22', path: wtr(A.oldWallet), params: { from: '2023-12-22', to: '2024-01-20', per_page: 300 },
    call: (cg: Coingecko) => cg.onchain.networks.wallets.transfers.get(A.oldWallet, { network: N, from: '2023-12-22', to: '2024-01-20', per_page: 300 }), keep: 5 },
  { dir: 'wallet-transfers', name: 'pump-trader-recent', path: wtr(A.pumpTrader), params: { per_page: 50 },
    call: (cg: Coingecko) => cg.onchain.networks.wallets.transfers.get(A.pumpTrader, { network: N, per_page: 50 }), keep: 5 },
  { dir: 'wallet-pnl', name: 'old-wallet', path: `/onchain/wallets/${A.oldWallet}/pnl`, params: { networks: N, per_page: 300 },
    call: (cg: Coingecko) => cg.onchain.wallets.pnl.get(A.oldWallet, { networks: N, per_page: 300 }), note: 'WIF total_buy_count covers the Dec 2023 trades: all-time for this wallet' },
];

const rangeQ = (from: number, to: number) => ({ network: N, from: String(from), to: String(to), per_page: 300 });
const rangeRecs = [
  ['floor-2026-05-01', 1777593600, 1777594200, 'first 10 minutes of 2026-05-01: the earliest data'],
  ['before-floor-2026-04-30', 1777507200, 1777593599, '2026-04-30 (whole day): 200 with empty data'],
  ['year-2024-03-01', 1709251200, 1709251800, '2024: 200 with empty data, no error'],
].map(([name, from, to, note]) => ({
  dir: 'pool-trades-range', name: String(name), path: `/onchain/networks/solana/pools/${A.solUsdcRaydium}/trades/range`,
  params: { from: Number(from), to: Number(to), per_page: 300 }, keep: 5, note: String(note),
  call: (cg: Coingecko) => cg.onchain.networks.pools.trades.getRange(A.solUsdcRaydium, rangeQ(Number(from), Number(to))),
}));

const ohlcvRec = (name: string, pool: string, tf: 'day' | 'minute' | 'second', before: number, note: string, keep = 5) => ({
  dir: 'pool-ohlcv', name, path: ohlcv(pool, tf), params: { aggregate: '1', before_timestamp: before, limit: 1000 }, note, pick: keepCandles(keep),
  call: (cg: Coingecko) => cg.onchain.networks.pools.ohlcv.getTimeframe(tf, { network: N, pool_address: pool, aggregate: '1', before_timestamp: before, limit: 1000 }),
});
const ohlcvRecs = [
  ohlcvRec('dead-pool-day', A.deadPool, 'day', 1796000000, 'dead THAD/SOL raydium pool: daily candles 2024-03-14..2024-04-22 still served', 20),
  ohlcvRec('dead-pool-second', A.deadPool, 'second', 1713765600, 'dead pool, second candle on 2024-04-22'),
  ohlcvRec('bonding-curve-old-second', A.bondingPoolOld, 'second', 1762000000, 'pre-graduation pump-fun pool, second candle 2025-10-31'),
  ohlcvRec('bonding-curve-old-day', A.bondingPoolOld, 'day', 1796000000, 'pre-graduation pump-fun pool, day candles'),
  ohlcvRec('bonding-curve-live-second', A.bondingPoolLive, 'second', 1796480000, 'live pump-fun bonding curve, second candles'),
  ohlcvRec('wif-2023-12-23-second', A.wifRaydium, 'second', 1703301000, 'second candles exist for 2023-12-23'),
  ohlcvRec('wif-2023-12-23-minute', A.wifRaydium, 'minute', 1703301000, 'minute fallback, 2023-12-23'),
];

const tokenPath = (m: string) => `/onchain/networks/solana/tokens/${m}`;
const inactiveRecs = [
  { dir: 'inactive-source', name: 'simple-price-inactive', path: `/onchain/simple/networks/solana/token_price/${A.deadMint}`, params: { include_inactive_source: true, include_total_reserve_in_usd: true },
    call: (cg: Coingecko) => cg.onchain.simple.networks.tokenPrice.getAddresses(A.deadMint, { network: N, include_inactive_source: true, include_total_reserve_in_usd: true }), note: 'price returned for a token last traded 2024-04-22 (> 1 year)' },
  { dir: 'inactive-source', name: 'simple-price-default', path: `/onchain/simple/networks/solana/token_price/${A.deadMint}`, params: { include_total_reserve_in_usd: true },
    call: (cg: Coingecko) => cg.onchain.simple.networks.tokenPrice.getAddresses(A.deadMint, { network: N, include_total_reserve_in_usd: true }), note: 'without the flag: price null, no last_trade_timestamp' },
  { dir: 'inactive-source', name: 'token-inactive', path: tokenPath(A.deadMint), params: { include_inactive_source: true },
    call: (cg: Coingecko) => cg.onchain.networks.tokens.getAddress(A.deadMint, { network: N, include_inactive_source: true }) },
  { dir: 'inactive-source', name: 'token-default', path: tokenPath(A.deadMint), params: {},
    call: (cg: Coingecko) => cg.onchain.networks.tokens.getAddress(A.deadMint, { network: N }), note: 'without the flag: last_trade_timestamp null' },
  { dir: 'inactive-source', name: 'token-pools-inactive', path: `${tokenPath(A.deadMint)}/pools`, params: { include_inactive_source: true },
    call: (cg: Coingecko) => cg.onchain.networks.tokens.pools.get(A.deadMint, { network: N, include_inactive_source: true }) },
  { dir: 'inactive-source', name: 'token-ohlcv-day-inactive', path: `${tokenPath(A.deadMint)}/ohlcv/day`, params: { include_inactive_source: true, limit: 1000 },
    call: (cg: Coingecko) => cg.onchain.networks.tokens.ohlcv.getTimeframe('day', { network: N, token_address: A.deadMint, include_inactive_source: true, limit: 1000 }), pick: keepCandles(20) },
  { dir: 'inactive-source', name: 'token-ohlcv-day-default', path: `${tokenPath(A.deadMint)}/ohlcv/day`, params: { limit: 1000 },
    call: (cg: Coingecko) => cg.onchain.networks.tokens.ohlcv.getTimeframe('day', { network: N, token_address: A.deadMint, limit: 1000 }), pick: keepCandles(20) },
];

const FIAT = ['usd', 'inr', 'eur', 'gbp', 'brl', 'ngn'] as const;
const FX_FROM = 1788998400; // 2026-09-10T00:00Z
const fxTo = 1796428800; // 2026-12-05T00:00Z (86 days)
const fxRec = (vs: string) => ({
  dir: 'market-chart-range', name: `solana-${vs}-hourly`, path: '/coins/solana/market_chart/range',
  params: { vs_currency: vs, from: String(FX_FROM), to: String(fxTo), interval: 'hourly' }, pick: keepSeriesEnds,
  call: (cg: Coingecko) => cg.coins.marketChart.getRange('solana', { vs_currency: vs, from: String(FX_FROM), to: String(fxTo), interval: 'hourly' }),
});
const fxRecs = [...FIAT, 'ghs'].map(fxRec);

// M2-02: the two port methods M0-04 did not record (pool data, token info).
const WIF_MINT = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const poolRec = (name: string, pool: string, note: string) => ({
  dir: 'pool-data', name, path: `/onchain/networks/solana/pools/${pool}`, params: {}, note,
  call: (cg: Coingecko) => cg.onchain.networks.pools.getAddress(pool, { network: N }),
});
const infoRec = (name: string, mint: string, note: string) => ({
  dir: 'token-info', name, path: `${tokenPath(mint)}/info`, params: {}, note,
  call: (cg: Coingecko) => cg.onchain.networks.tokens.info.get(mint, { network: N }),
});
const m202Recs = [
  poolRec('sol-usdc-raydium', A.solUsdcRaydium, 'live SOL/USDC Raydium pool'),
  poolRec('dead-pool', A.deadPool, 'dead THAD/SOL raydium pool (last trade 2024-04-22)'),
  infoRec('wif', WIF_MINT, 'live token with a CoinGecko coin id'),
  infoRec('dead-thad', A.deadMint, 'dead token THAD'),
];

export const PLAN = [...walletRecs, ...rangeRecs, ...ohlcvRecs, ...inactiveRecs, ...fxRecs, ...m202Recs];

export const CREDIT_CLASSES: CreditClass[] = [
  { dir: 'key', label: '/key only', call: (cg) => cg.key.get() },
  { dir: 'wallet-trades', label: 'wallet trades 30d', call: walletRecs[0]!.call },
  { dir: 'wallet-transfers', label: 'wallet transfers 30d', call: walletRecs[3]!.call },
  { dir: 'wallet-pnl', label: 'wallet pnl', call: walletRecs[5]!.call },
  { dir: 'pool-trades-range', label: 'pool trades/range', call: rangeRecs[0]!.call },
  { dir: 'pool-ohlcv', label: 'pool ohlcv second x1000', call: ohlcvRecs[5]!.call },
  { dir: 'inactive-source', label: 'simple token_price inactive', call: inactiveRecs[0]!.call },
  { dir: 'market-chart-range', label: 'market_chart/range hourly 86d', call: fxRecs[0]!.call },
  { dir: 'errors', label: '400 window > 30 days', call: walletRecs[2]!.call },
];
