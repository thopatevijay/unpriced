/**
 * M2-05: CoinGecko evidence for pricing engine II (same_block, candle, pool choice, inactive_source).
 * Every call is logged at call time (cg-recorder → docs/recon/coingecko-calls.jsonl). The key is read by
 * the SDK from the environment only; responses land in tests/fixtures/coingecko/pricing2/.
 *
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts pools  <label> <mint>                 (include_inactive_source)
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts pool   <label> <pool>
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts candle <label> <pool> <second|minute|hour> <beforeTs> <limit>
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts range  <label> <pool> <fromTs> <toTs>
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts price  <label> <mint,mint,...>       (include_inactive_source)
 *   node --env-file=.env scripts/spikes/record-pricing2-cg.ts wallet <label> <wallet> <fromTs> <toTs>
 */
import { client, run, save } from './cg-recorder.ts';

const DIR = 'pricing2';
const N = 'solana';
const [cmd, label, address, a, b, c] = process.argv.slice(2);
const cg = client();

function rows(body: unknown): number {
  const data = (body as { data?: unknown } | null)?.data;
  if (Array.isArray(data)) return data.length;
  const list = (data as { attributes?: { ohlcv_list?: unknown[] } } | undefined)?.attributes?.ohlcv_list;
  return Array.isArray(list) ? list.length : data ? 1 : 0;
}

function done(name: string, path: string, params: Record<string, string | number | boolean>, r: { status: number; body: unknown }): void {
  save(DIR, name, r.body, { path, params, status: r.status, credits: null, rowsTotal: rows(r.body), note: `M2-05 ${cmd} ${label}` });
  console.log(JSON.stringify({ file: `${name}.json`, status: r.status, rows: rows(r.body) }));
}

const TF = new Set(['second', 'minute', 'hour']);

if (cmd === 'pools' && label && address) {
  const params = { include_inactive_source: true };
  const r = await run('token pools', () => cg.onchain.networks.tokens.pools.get(address, { network: N, ...params }));
  done(`token-pools-${label}`, `/onchain/networks/${N}/tokens/${address}/pools`, params, r);
} else if (cmd === 'pool' && label && address) {
  const r = await run('pool', () => cg.onchain.networks.pools.getAddress(address, { network: N }));
  done(`pool-${label}`, `/onchain/networks/${N}/pools/${address}`, {}, r);
} else if (cmd === 'candle' && label && address && a && TF.has(a) && b && c) {
  const tf = a as 'second' | 'minute' | 'hour';
  const params = { aggregate: '1', before_timestamp: Number(b), limit: Number(c) };
  const r = await run(`pool ohlcv ${tf}`, () =>
    cg.onchain.networks.pools.ohlcv.getTimeframe(tf, { network: N, pool_address: address, ...params }));
  done(`ohlcv-${label}-${tf}`, `/onchain/networks/${N}/pools/${address}/ohlcv/${tf}`, params, r);
} else if (cmd === 'range' && label && address && a && b) {
  const params = { from: a, to: b, per_page: 300 };
  const r = await run('pool trades range', () => cg.onchain.networks.pools.trades.getRange(address, { network: N, ...params }));
  done(`pool-trades-${label}`, `/onchain/networks/${N}/pools/${address}/trades/range`, params, r);
} else if (cmd === 'price' && label && address) {
  const params = { include_inactive_source: true, include_total_reserve_in_usd: true };
  const r = await run('simple token price', () =>
    cg.onchain.simple.networks.tokenPrice.getAddresses(address, { network: N, ...params }));
  done(`token-price-${label}`, `/onchain/simple/networks/${N}/token_price/${address}`, params, r);
} else if (cmd === 'wallet' && label && address && a && b) {
  const params = { from: a, to: b, per_page: 300 };
  const r = await run('wallet trades', () => cg.onchain.networks.wallets.trades.get(address, { network: N, ...params }));
  done(`wallet-trades-${label}`, `/onchain/networks/${N}/wallets/${address}/trades`, params, r);
} else {
  console.error('usage: pools|pool|candle|range|price|wallet (see header)');
  process.exitCode = 2;
}
