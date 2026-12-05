/**
 * M0-05: CoinGecko unit basis for Token-2022 ScaledUiAmount mints. Records each mint's top pools and
 * the pool trades in a window straddling a multiplier change, to compare CoinGecko's token amounts
 * with the on-chain raw amounts of the same signatures (tests/fixtures/helius/token2022-scaled/).
 * Credits come from GET /key deltas. The key is read by the SDK from the environment only.
 *
 *   node --env-file=.env scripts/spikes/record-scaled-cg.ts pools  <symbol> <mint>
 *   node --env-file=.env scripts/spikes/record-scaled-cg.ts trades <symbol> <pool> <from> <to>
 */
import { client, keyUsage, run, save } from './cg-recorder.ts';

const DIR = 'token2022-scaled';
const [cmd, symbol, address, from, to] = process.argv.slice(2);
const cg = client();
const before = await keyUsage(cg);
console.log(`key total before ${before.keyTotal}`);

if (cmd === 'pools' && symbol && address) {
  const r = await run('token pools', () => cg.onchain.networks.tokens.pools.get(address, { network: 'solana' }));
  const after = await keyUsage(cg);
  const credits = after.keyTotal - before.keyTotal - 1;
  save(DIR, `token-pools-${symbol.toLowerCase()}`, r.body, {
    path: `/onchain/networks/solana/tokens/${address}/pools`, params: {}, status: r.status, credits });
  const pools = (r.body as { data?: Array<{ attributes: { address: string; name: string; reserve_in_usd: string } }> }).data ?? [];
  for (const p of pools.slice(0, 5)) console.log(p.attributes.address, p.attributes.name, p.attributes.reserve_in_usd);
  console.log(JSON.stringify({ status: r.status, credits }));
} else if (cmd === 'trades' && symbol && address && from && to) {
  const r = await run('pool trades range', () =>
    cg.onchain.networks.pools.trades.getRange(address, { network: 'solana', from, to }));
  const after = await keyUsage(cg);
  const credits = after.keyTotal - before.keyTotal - 1;
  save(DIR, `pool-trades-${symbol.toLowerCase()}-${from}`, r.body, {
    path: `/onchain/networks/solana/pools/${address}/trades/range`, params: { from, to }, status: r.status, credits });
  const rows = (r.body as { data?: unknown[] }).data ?? [];
  console.log(JSON.stringify({ status: r.status, rows: rows.length, credits }));
} else {
  console.error('usage: pools <symbol> <mint> | trades <symbol> <pool> <from> <to>');
  process.exitCode = 2;
}
