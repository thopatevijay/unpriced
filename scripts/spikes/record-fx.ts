/**
 * M2-03: records untrimmed `/coins/solana/market_chart/range?interval=hourly` responses over two days in
 * usd, inr and brl (3 calls), for the FX loader's fixture-replay test. The key is read by the SDK from the
 * environment only; nothing but the response body and the request params is written.
 *
 *   node --env-file=.env scripts/spikes/record-fx.ts
 */
import { callCount, client, run, save } from './cg-recorder.ts';

const DIR = 'market-chart-range';
const FROM = '1793491200'; // 2026-11-01T00:00:00Z
const TO = '1793664000'; // 2026-11-03T00:00:00Z
const cg = client();

for (const vs of ['usd', 'inr', 'brl']) {
  const params = { vs_currency: vs, from: FROM, to: TO, interval: 'hourly' as const };
  const r = await run(`market_chart/range ${vs} hourly 2d`, () => cg.coins.marketChart.getRange('solana', params));
  save(DIR, `market_chart_${vs}`, r.body, { path: '/coins/solana/market_chart/range', params, status: r.status, credits: null });
  const points = (r.body as { prices?: unknown[] } | null)?.prices?.length ?? 0;
  console.info(JSON.stringify({ vs, status: r.status, points }));
}
console.info(JSON.stringify({ calls: callCount() }));
