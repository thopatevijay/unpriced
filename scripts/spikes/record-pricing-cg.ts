/**
 * M2-04: CoinGecko evidence for the pricing engine's fixture tests (P-37, manager-granted budget).
 * Records, for the M2-01 case swaps (tests/fixtures/helius/cases): the canonical SOL/USDC pool candles
 * at each swap's block time, the case owners' wallet trades in a window holding the swap, and the
 * token→token mints' top pools. Every call is logged at call time (cg-recorder → docs/recon). The key
 * is read by the SDK from the environment only; responses land in tests/fixtures/coingecko/pricing/.
 *
 *   node --env-file=.env scripts/spikes/record-pricing-cg.ts candle <label> <pool> <second|minute> <beforeTs> <limit>
 *   node --env-file=.env scripts/spikes/record-pricing-cg.ts wallet <label> <wallet> <from> <to>
 *   node --env-file=.env scripts/spikes/record-pricing-cg.ts pools  <label> <mint>
 *   node --env-file=.env scripts/spikes/record-pricing-cg.ts range  <label> <pool> <from> <to>
 */
import { client, run, save } from './cg-recorder.ts';

const DIR = 'pricing';
const [cmd, label, address, a, b, c] = process.argv.slice(2);
const cg = client();

function rows(body: unknown): number {
  const data = (body as { data?: unknown } | null)?.data;
  if (Array.isArray(data)) return data.length;
  const list = (data as { attributes?: { ohlcv_list?: unknown[] } } | undefined)?.attributes?.ohlcv_list;
  return Array.isArray(list) ? list.length : 0;
}

if (cmd === 'candle' && label && address && (a === 'second' || a === 'minute') && b && c) {
  const params = { aggregate: '1', before_timestamp: Number(b), limit: Number(c) };
  const r = await run(`pool ohlcv ${a}`, () =>
    cg.onchain.networks.pools.ohlcv.getTimeframe(a, { network: 'solana', pool_address: address, ...params }));
  save(DIR, `ohlcv-${label}-${a}`, r.body, {
    path: `/onchain/networks/solana/pools/${address}/ohlcv/${a}`, params, status: r.status, credits: null,
    rowsTotal: rows(r.body), note: `M2-04 candle for ${label}` });
  console.log(JSON.stringify({ status: r.status, rows: rows(r.body) }));
} else if (cmd === 'range' && label && address && a && b) {
  const params = { from: a, to: b, per_page: 300 };
  const r = await run('pool trades range', () =>
    cg.onchain.networks.pools.trades.getRange(address, { network: 'solana', ...params }));
  save(DIR, `pool-trades-${label}`, r.body, {
    path: `/onchain/networks/solana/pools/${address}/trades/range`, params, status: r.status, credits: null,
    rowsTotal: rows(r.body), note: `M2-04 pool trades around ${label}` });
  console.log(JSON.stringify({ status: r.status, rows: rows(r.body) }));
} else if (cmd === 'wallet' && label && address && a && b) {
  const params = { from: a, to: b, per_page: 300 };
  const r = await run('wallet trades', () =>
    cg.onchain.networks.wallets.trades.get(address, { network: 'solana', ...params }));
  save(DIR, `wallet-trades-${label}`, r.body, {
    path: `/onchain/networks/solana/wallets/${address}/trades`, params, status: r.status, credits: null,
    rowsTotal: rows(r.body), note: `M2-04 wallet trades around ${label}` });
  console.log(JSON.stringify({ status: r.status, rows: rows(r.body) }));
} else if (cmd === 'pools' && label && address) {
  const params = { include_inactive_source: true };
  const r = await run('token pools', () => cg.onchain.networks.tokens.pools.get(address, { network: 'solana', ...params }));
  save(DIR, `token-pools-${label}`, r.body, {
    path: `/onchain/networks/solana/tokens/${address}/pools`, params, status: r.status, credits: null,
    rowsTotal: rows(r.body), note: `M2-04 liquidity (reserve_in_usd) for ${label}` });
  console.log(JSON.stringify({ status: r.status, rows: rows(r.body) }));
} else {
  console.error('usage: candle <label> <pool> <second|minute> <beforeTs> <limit> | wallet <label> <wallet> <from> <to> | pools <label> <mint>');
  process.exitCode = 2;
}
