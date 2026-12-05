// Calls-per-scan replay for the M0-04 spike. The wallet's own history (CoinGecko wallet trades and
// transfers, walked month by month) stands in for the Helius ledger; the planned call pattern
// (ADR 0006: ledger-driven windows only) is then counted against it.
import type Coingecko from '@coingecko/coingecko-typescript';
import { run } from './cg-recorder.ts';
import { isoDay, walkWindow, windowsBack, type Row } from './cg-wallet.ts';

interface History { windows: Array<{ from: string; to: string; tradePages: number; trades: Row[]; transfers: Row[] }> }

async function history(cg: Coingecko, wallet: string, start: string): Promise<History> {
  const out: History = { windows: [] };
  for (const w of windowsBack(start, isoDay(Date.now()))) {
    const t = await walkWindow(cg, 'trades', wallet, w);
    const x = await walkWindow(cg, 'transfers', wallet, w);
    out.windows.push({ ...w, tradePages: t.pages.length, trades: t.rows, transfers: x.rows });
  }
  return out;
}

const attr = (r: Row, k: string): string => String(r.attributes[k]);

/** Dead-token check through the batched simple price endpoint (100 mints per call). */
async function deadMints(cg: Coingecko, mints: string[]): Promise<{ calls: number; dead: string[] }> {
  const dead: string[] = [];
  let calls = 0;
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    calls += 1;
    const r = await run('scan simple price', () => cg.onchain.simple.networks.tokenPrice.getAddresses(batch.join(','), { network: 'solana', include_inactive_source: true, include_total_reserve_in_usd: true }));
    const a = (r.body as { data?: { attributes?: { last_trade_timestamp?: Record<string, string | null>; total_reserve_in_usd?: Record<string, string | null> } } }).data?.attributes;
    for (const m of batch) {
      const lt = Number(a?.last_trade_timestamp?.[m] ?? 0);
      const reserve = Number(a?.total_reserve_in_usd?.[m] ?? 0);
      if (Date.now() / 1000 - lt >= 30 * 86400 || reserve < 100) dead.push(m);
    }
  }
  return { calls, dead };
}

export async function scanReplay(cg: Coingecko, wallet: string, start: string): Promise<Record<string, number>> {
  const h = await history(cg, wallet, start);
  const trades = h.windows.flatMap((w) => w.trades);
  const tradeTx = new Set(trades.map((r) => attr(r, 'tx_hash')));
  const inflows = h.windows.flatMap((w) => w.transfers).filter((r) => attr(r, 'direction') === 'in' && !tradeTx.has(attr(r, 'tx_hash')));
  const mints = [...new Set(h.windows.flatMap((w) => w.transfers).map((r) => attr(r, 'token_address')))];
  const buckets = new Set(inflows.map((r) => `${attr(r, 'token_address')}:${Math.floor(Date.parse(attr(r, 'block_timestamp')) / 60_000_000)}`));
  const d = await deadMints(cg, mints);
  const inflowMints = new Set(inflows.map((r) => attr(r, 'token_address')));
  const c = {
    transactionsSeen: new Set([...tradeTx, ...h.windows.flatMap((w) => w.transfers).map((r) => attr(r, 'tx_hash'))]).size,
    tradeRows: trades.length,
    inflowEvents: inflows.length,
    distinctMints: mints.length,
    deadMints: d.dead.length,
    callsWalletTrades: h.windows.filter((w) => w.trades.length > 0).reduce((s, w) => s + w.tradePages, 0),
    callsSimplePrice: d.calls,
    callsTokenPools: inflowMints.size,
    callsInflowOhlcvMinute: buckets.size,
    callsDeadRecords: d.dead.length * 2,
  };
  return { ...c, total: c.callsWalletTrades + c.callsSimplePrice + c.callsTokenPools + c.callsInflowOhlcvMinute + c.callsDeadRecords };
}
