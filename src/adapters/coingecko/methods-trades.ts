// Paged trade endpoints: wallet trades and pool trades/range. Windows are at most 30 days (CoinGecko
// answers 400 beyond that); the opaque cursor is passed back unchanged and never stored.
import type { z } from "zod";
import { MAX_TRADE_WINDOW_MS, MarketError } from "@/core/market/port";
import type { ParamValue, ReceiptInput } from "@/core/market/receipt";
import { MARKET_NETWORK as N, type PoolTrade, type TradePages, type WalletTrade } from "@/core/market/types";
import { writeTradePrices } from "./cache";
import type { MethodContext, Validated } from "./client";
import { toPoolTrade, toWalletTrade } from "./mappers";
import { poolTradesRangeResponse, walletTradesResponse } from "./schemas";
import type { CallSpec } from "./transport";

/** A runaway cursor must not spend a scan's budget. 50 pages × 300 rows is far past any 30-day window. */
export const MAX_PAGES = 50;
const PER_PAGE = 300;

export function assertWindow(from: Date, to: Date): void {
  const span = to.getTime() - from.getTime();
  if (!(span > 0)) throw new MarketError("invalid_request", "trade window: `from` must be before `to`");
  if (span > MAX_TRADE_WINDOW_MS) throw new MarketError("invalid_request", "trade window: at most 30 days");
}

const unix = (d: Date): string => String(Math.floor(d.getTime() / 1000));

type Page<R> = { data: R[]; meta: { next_cursor: string | null } };

/** Reads pages until `next_cursor` is null. Each page is one call with its own receipt. */
async function readPages<R>(
  ctx: MethodContext,
  spec: (cursor: string | null) => CallSpec,
  schema: z.ZodType<Page<R>>,
  meta: Partial<ReceiptInput>,
): Promise<{ rows: Array<{ row: R; receiptId: number }>; receiptIds: number[]; fetchedAt: Date | null }> {
  const rows: Array<{ row: R; receiptId: number }> = [];
  const receiptIds: number[] = [];
  let cursor: string | null = null;
  let fetchedAt: Date | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const got: Validated<Page<R>> = await ctx.fetchValid(spec(cursor), schema, () => meta);
    receiptIds.push(got.receiptId);
    fetchedAt ??= got.fetchedAt;
    for (const row of got.data.data) rows.push({ row, receiptId: got.receiptId });
    cursor = got.data.meta.next_cursor;
    if (cursor === null) return { rows, receiptIds, fetchedAt };
  }
  throw new MarketError("invalid_request", `paging did not end within ${MAX_PAGES} pages`);
}

interface TradeQuery {
  from: string;
  to: string;
  per_page: number;
  token?: string;
  cursor?: string;
}

/** The query sent, and the receipt params: the same minus the opaque cursor (it carries a request fingerprint). */
function query(from: Date, to: Date, cursor: string | null, token: string | null = null): { q: TradeQuery; params: Record<string, ParamValue> } {
  const params: TradeQuery = { from: unix(from), to: unix(to), per_page: PER_PAGE, ...(token ? { token } : {}) };
  return { q: cursor ? { ...params, cursor } : params, params: { ...params } };
}

export async function walletTradesMethod(ctx: MethodContext, wallet: string, token: string | null, from: Date, to: Date): Promise<TradePages<WalletTrade>> {
  assertWindow(from, to);
  const path = `/onchain/networks/${N}/wallets/${wallet}/trades`;
  const spec = (cursor: string | null): CallSpec => {
    const { q, params } = query(from, to, cursor, token);
    return { path, params, send: (sdk, opts) => sdk.onchain.networks.wallets.trades.get(wallet, { network: N, ...q }, opts) };
  };
  const { rows, receiptIds, fetchedAt } = await readPages(ctx, spec, walletTradesResponse, { token });
  const trades = rows.map(({ row, receiptId }) => toWalletTrade(row, receiptId));
  if (fetchedAt) await writeTradePrices(ctx.db, trades, fetchedAt);
  return { trades, receiptIds };
}

export async function poolTradesRangeMethod(ctx: MethodContext, pool: string, from: Date, to: Date): Promise<TradePages<PoolTrade>> {
  assertWindow(from, to);
  const path = `/onchain/networks/${N}/pools/${pool}/trades/range`;
  const spec = (cursor: string | null): CallSpec => {
    const { q, params } = query(from, to, cursor);
    return { path, params, send: (sdk, opts) => sdk.onchain.networks.pools.trades.getRange(pool, { network: N, ...q }, opts) };
  };
  const { rows, receiptIds } = await readPages(ctx, spec, poolTradesRangeResponse, { pool });
  return { trades: rows.map(({ row, receiptId }) => toPoolTrade(row, pool, receiptId)), receiptIds };
}
