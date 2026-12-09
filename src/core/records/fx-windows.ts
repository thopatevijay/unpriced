// Which hourly FX windows the dead-token pages must load (BL-01 7482701452, owner decision 2026-12-07). A value at the
// last trade whose rate is missing (`fx_gap`) needs the hour of that last trade; the hours are grouped into the same
// ≤ 100-day request windows the FX loader uses, so each window costs about 2 CoinGecko calls. USD needs no rate. Pure.
import type { Fiat } from "../pricing/currencies";
import { planFxChunks, type FxChunk } from "../pricing/fx";
import type { LastTradeValue } from "./price";

export interface LastTradeFxNeed {
  lastTradeAt: Date | null;
  value: Pick<LastTradeValue, "fx">;
}

/** The request windows covering every last-trade hour with no stored `fiat` rate; empty for USD or no gap. */
export function lastTradeFxWindows(fiat: Fiat, needs: Iterable<LastTradeFxNeed>): FxChunk[] {
  if (fiat === "usd") return [];
  const hours: Date[] = [];
  for (const n of needs) if (n.value.fx === "fx_gap" && n.lastTradeAt) hours.push(n.lastTradeAt);
  return planFxChunks(hours);
}

/**
 * The request windows covering the day starts of a record's daily series with no stored `fiat` rate (BL-01
 * 7524241395). Planned apart from the last-trade windows, so the list and the record page share the last-trade start.
 */
export function seriesFxWindows(fiat: Fiat, missingDayStarts: readonly Date[]): FxChunk[] {
  return fiat === "usd" ? [] : planFxChunks(missingDayStarts);
}
