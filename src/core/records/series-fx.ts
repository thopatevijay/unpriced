// The dead-token record's daily traded volume in the chosen fiat (BL-01 7524241395; dead-tokens.md: axis labels in
// the chosen fiat). Volumes are stored in USD; each day is converted at read time with the stored hourly rate at the
// start of that day (00:00 UTC, the candle's own time; the same 2-hour rule as every fiat value, ADR 0005). The chart
// is all one currency: if any day has no rate, the whole series stays in USD and names the hours to load. Pure.
import type { Fiat } from "../pricing/currencies";
import { toFiat, type FxRate } from "../pricing/fx";
import type { LiquidityPoint } from "./types";

export interface SeriesDay {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  /** Decimal string. */
  volume: string;
}

export type SeriesInFiat =
  /** Every day converted (or USD asked for): `volume` is in `fiat`. */
  | { fx: "ok"; fiat: Fiat; points: SeriesDay[] }
  /** Some day has no stored rate: `points` stay in USD; `missing` are the day starts whose rate is not stored. */
  | { fx: "fx_gap"; fiat: "usd"; asked: Fiat; points: SeriesDay[]; missing: Date[] };

/** The stored daily series, oldest first, days with a volume only (USD). */
export function volumeDays(series: readonly LiquidityPoint[]): SeriesDay[] {
  return series.flatMap((p) => (p.volumeUsd === null ? [] : [{ day: p.day, volume: p.volumeUsd }]));
}

/** The time a day's volume is converted at: the start of that UTC day. */
export const seriesRateTime = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** The series in `fiat` when every day has a rate, else the USD series and the day starts that need one. */
export function seriesInFiat(points: readonly SeriesDay[], fiat: Fiat, rates: readonly FxRate[]): SeriesInFiat {
  if (fiat === "usd") return { fx: "ok", fiat, points: [...points] };
  const converted: SeriesDay[] = [];
  const missing: Date[] = [];
  for (const p of points) {
    const at = seriesRateTime(p.day);
    const v = toFiat(p.volume, fiat, at, rates);
    if (v.ok) converted.push({ day: p.day, volume: v.value });
    else missing.push(at);
  }
  return missing.length === 0 ? { fx: "ok", fiat, points: converted } : { fx: "fx_gap", fiat: "usd", asked: fiat, points: [...points], missing };
}
