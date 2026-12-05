// Wallet trades/transfers walking for the M0-04 spike: 30-day windows, cursor paging, typed SDK calls.
import type Coingecko from '@coingecko/coingecko-typescript';
import { run, type CallResult } from './cg-recorder.ts';

export type WalletKind = 'trades' | 'transfers';
export interface Row {
  id: string;
  attributes: Record<string, unknown>;
}
export interface WindowResult {
  from: string;
  to: string;
  rows: Row[];
  pages: CallResult[];
}

const DAY = 86_400_000;
export const isoDay = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** 30-day [from, to] windows (inclusive day bounds, 29 days apart) walking back from `end` to `start`. */
export function windowsBack(start: string, end: string, days = 29): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  const floor = Date.parse(start);
  for (let to = Date.parse(end); to >= floor; to -= (days + 1) * DAY) {
    out.push({ from: isoDay(Math.max(floor, to - days * DAY)), to: isoDay(to) });
  }
  return out;
}

function page(cg: Coingecko, kind: WalletKind, wallet: string, q: Record<string, string | number>) {
  const params = { network: 'solana', ...q };
  return kind === 'trades'
    ? cg.onchain.networks.wallets.trades.get(wallet, params)
    : cg.onchain.networks.wallets.transfers.get(wallet, params);
}

/** All pages of one window. Stops at a non-200 (kept in `pages`) or after `maxPages`. */
export async function walkWindow(
  cg: Coingecko,
  kind: WalletKind,
  wallet: string,
  w: { from: string; to: string },
  maxPages = 20,
): Promise<WindowResult> {
  const res: WindowResult = { ...w, rows: [], pages: [] };
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i += 1) {
    const q = { from: w.from, to: w.to, per_page: 300, ...(cursor ? { cursor } : {}) };
    const r = await run(`wallet ${kind}`, () => page(cg, kind, wallet, q));
    res.pages.push(r);
    if (r.status !== 200) break;
    const body = r.body as { data: Row[]; meta?: { next_cursor?: string | null } };
    res.rows.push(...body.data);
    cursor = body.meta?.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return res;
}
