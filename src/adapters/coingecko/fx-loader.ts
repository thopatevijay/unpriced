// FX loader (M2-03, ADR 0005): fills `fx_hourly` for one fiat from CoinGecko `/coins/solana/market_chart/range`
// (`interval=hourly`, ≤ 100 days per request), once in USD and once in the fiat; each hour's rate is
// solana_<fiat> / solana_usd from the same point. Only hours with no stored row are requested, and a stored
// hour older than 3 days is never rewritten (`upsertFxHourly`). Build it inside a Workflow step.
import type { Logger } from "pino";
import { listFxRates } from "@/adapters/db/fx";
import { upsertFxHourly } from "@/adapters/db/market";
import type { AnyDb } from "@/adapters/db/types";
import type { MarketData } from "@/core/market/port";
import type { FxHourly, MarketChart } from "@/core/market/types";
import type { Fiat } from "@/core/pricing/currencies";
import { floorHour, fxRatios, hoursBetween, HOUR_MS, planFxChunks, type FxChunk } from "@/core/pricing/fx";

export const FX_COIN_ID = "solana";
export const FX_SOURCE_PATH = `/coins/${FX_COIN_ID}/market_chart/range`;

export interface FxLoaderDeps {
  /** Built without a `scanId`: FX is global, so its calls count on no scan's cap. */
  market: MarketData;
  db: AnyDb;
  now?: () => Date;
  logger?: Logger;
}

export interface EnsureFxResult {
  fiat: Fiat;
  /** Hours in the (clamped) range. */
  hours: number;
  /** Hours that had no stored row. */
  missing: number;
  chunks: number;
  /** `marketChartRange` calls made (USD windows are shared across fiats within one loader). */
  marketCalls: number;
  rowsWritten: number;
}

const secs = (d: Date): string => String(Math.floor(d.getTime() / 1000));

export function createFxLoader(deps: FxLoaderDeps) {
  const now = deps.now ?? (() => new Date());
  const usdCharts = new Map<string, Promise<MarketChart>>();
  let calls = 0;

  function chart(vs: string, w: FxChunk): Promise<MarketChart> {
    calls += 1;
    return deps.market.marketChartRange(FX_COIN_ID, vs, w.from, w.to, "hourly");
  }

  function usdChart(w: FxChunk): Promise<MarketChart> {
    const key = `${w.from.getTime()}-${w.to.getTime()}`;
    let got = usdCharts.get(key);
    if (!got) {
      got = chart("usd", w);
      got.catch(() => usdCharts.delete(key));
      usdCharts.set(key, got);
    }
    return got;
  }

  async function loadChunk(fiat: Fiat, c: FxChunk): Promise<number> {
    // The endpoint needs from < to; a one-hour window asks for the next hour too.
    const w: FxChunk = { from: c.from, to: new Date(Math.max(c.to.getTime(), c.from.getTime() + HOUR_MS)) };
    const [usd, local] = await Promise.all([usdChart(w), chart(fiat, w)]);
    const params = { vs_currency: fiat, from: secs(w.from), to: secs(w.to), interval: "hourly", usd_receipt_id: usd.receiptId, fiat_receipt_id: local.receiptId };
    const rows: FxHourly[] = fxRatios(usd.prices, local.prices)
      .filter((r) => r.hour.getTime() >= w.from.getTime() && r.hour.getTime() <= w.to.getTime())
      .map((r) => ({ fiat, hour: r.hour, usdToFiat: r.usdToFiat, sourcePath: FX_SOURCE_PATH, sourceParams: params }));
    await upsertFxHourly(deps.db, rows);
    return rows.length;
  }

  /** Makes sure `fx_hourly` holds `fiat` for every hour in [fromHour, toHour] that CoinGecko has. USD needs no rate. */
  async function ensureFx(fiat: Fiat, fromHour: Date, toHour: Date): Promise<EnsureFxResult> {
    const before = calls;
    const to = new Date(Math.min(floorHour(toHour).getTime(), floorHour(now()).getTime()));
    const empty: EnsureFxResult = { fiat, hours: 0, missing: 0, chunks: 0, marketCalls: 0, rowsWritten: 0 };
    if (fiat === "usd" || to.getTime() < floorHour(fromHour).getTime()) return empty;
    const hours = hoursBetween(fromHour, to);
    const stored = new Set((await listFxRates(deps.db, fiat, hours[0]!, to)).map((r) => r.hour.getTime()));
    const missing = hours.filter((h) => !stored.has(h.getTime()));
    const chunks = planFxChunks(missing);
    let rowsWritten = 0;
    for (const c of chunks) rowsWritten += await loadChunk(fiat, c);
    const result = { fiat, hours: hours.length, missing: missing.length, chunks: chunks.length, marketCalls: calls - before, rowsWritten };
    deps.logger?.info(result, "fx loaded");
    return result;
  }

  return { ensureFx };
}

export type FxLoader = ReturnType<typeof createFxLoader>;
