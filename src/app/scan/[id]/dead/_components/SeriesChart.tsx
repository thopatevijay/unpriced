// SeriesChart (dead-tokens.md): the daily traded volume of the token's last-traded pool, one ink line on a time axis
// (days without trades have no point), a direct label at the last point, then the same data as a table in a
// <details>. The SVG is an image with a summary label; the table is the accessible alternative. No colour carries
// meaning, so it prints in ink. Values and axis labels are in the chosen fiat (BL-01 7524241395: each day at the
// hourly rate at its start, converted on the read side); a series with one day draws one labelled bar, not a dot.
import { formatDateUtc, formatMoney } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { Fiat } from "@/core/pricing/currencies";
import type { SeriesPoint } from "./view-model";

// Drawn at about its rendered size (max 28 rem wide), so the labels stay readable at every width.
const BASE_W = 340;
const H = 190;
const FONT = 13;
/** Space between a label and the axis line or the point it names. */
const GAP = 6;
/** The plot keeps at least this width: very long labels widen the viewBox instead of squeezing the line away. */
const MIN_PLOT = 160;

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** Formats a volume in the chart's currency. */
const moneyIn = (fiat: Fiat) => (v: string | number) => formatMoney(String(v), fiat);
/** Half the width of the bar a one-day series draws (viewBox units). */
const BAR_HALF = 8;

/**
 * An upper bound on a label's drawn width, in viewBox units at `font` px. The face is the system UI font (tabular
 * digits), which the server cannot measure, so the per-glyph widths are generous: wider than system-ui / SF, Segoe
 * UI, Roboto and Noto Sans. A label sized by this is never clipped (BL-01 7521767641).
 */
export function labelWidth(text: string, font = FONT): number {
  let em = 0;
  for (const ch of text) {
    if (/[,.\s  ]/.test(ch)) em += 0.36;
    else if (/[MW]/.test(ch)) em += 0.95;
    else if (/[A-Z]/.test(ch) || !/[\x20-\x7e]/.test(ch)) em += 0.8;
    else em += 0.66;
  }
  return Math.ceil(em * font);
}

export interface ChartLayout {
  width: number;
  pad: { top: number; right: number; bottom: number; left: number };
}

/**
 * The y-axis labels sit right-aligned in a left gutter as wide as the longest of them; the right gutter holds the
 * label at the last point. Any currency prefix and any length fits inside the viewBox.
 */
export function chartLayout(yLabels: readonly string[], lastLabel: string): ChartLayout {
  const left = Math.max(...yLabels.map((l) => labelWidth(l))) + GAP + 2;
  const right = labelWidth(lastLabel) + GAP + 2;
  const width = left + Math.max(MIN_PLOT, BASE_W - left - right) + right;
  return { width, pad: { top: 16, right, bottom: 30, left } };
}

const yMaxOf = (points: readonly SeriesPoint[]) => Math.max(...points.map((p) => Number(p.volume))) || 1;

function geometry(points: readonly SeriesPoint[], { width, pad }: ChartLayout) {
  const xs = points.map((p) => dayMs(p.day));
  const ys = points.map((p) => Number(p.volume));
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const yMax = yMaxOf(points);
  const plotW = width - pad.left - pad.right;
  const x = (v: number) => pad.left + (x1 === x0 ? plotW / 2 : ((v - x0) / (x1 - x0)) * plotW);
  const y = (v: number) => pad.top + (1 - v / yMax) * (H - pad.top - pad.bottom);
  return { coords: points.map((_, i) => [x(xs[i]!), y(ys[i]!)] as const), y };
}

const dateOf = (day: string) => formatDateUtc(`${day}T00:00:00Z`);

/** The marks: a line with a dot per day, or for a single day one bar from the axis (a lone dot reads as nothing). */
function Marks({ points, coords, base }: { points: readonly SeriesPoint[]; coords: readonly (readonly [number, number])[]; base: number }) {
  if (coords.length === 1) {
    const [px, py] = coords[0]!;
    return <rect x={px - BAR_HALF} y={py} width={BAR_HALF * 2} height={Math.max(base - py, 1)} fill="currentColor" data-testid="dead-chart-bar" />;
  }
  return (
    <>
      <polyline points={coords.map(([px, py]) => `${px},${py}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      {coords.map(([px, py], i) => (
        <circle key={points[i]!.day} cx={px} cy={py} r="2.5" fill="currentColor" />
      ))}
    </>
  );
}

function Svg({ points, fiat }: { points: readonly SeriesPoint[]; fiat: Fiat }) {
  const money = moneyIn(fiat);
  const first = points[0]!;
  const last = points.at(-1)!;
  const one = points.length === 1;
  const yMax = yMaxOf(points);
  const layout = chartLayout([money(0), money(yMax)], money(last.volume));
  const { width: W, pad: PAD } = layout;
  const { coords, y } = geometry(points, layout);
  const [lx, ly] = coords.at(-1)!;
  const label = t("deadTokens.record.chart.label", {
    fiat: fiat.toUpperCase(), count: points.length, firstValue: money(first.volume), firstDate: dateOf(first.day), lastValue: money(last.volume), lastDate: dateOf(last.day),
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full max-w-[28rem] text-ink" data-testid="dead-chart" data-fiat={fiat}>
      <g className="text-ink-muted" fill="currentColor" fontSize={FONT}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="currentColor" strokeWidth="1" />
        <line x1={PAD.left} x2={W - PAD.right} y1={y(yMax)} y2={y(yMax)} stroke="currentColor" strokeWidth="0.5" strokeDasharray="2 3" />
        <text x={PAD.left - GAP} y={y(0) + 4} textAnchor="end">{money(0)}</text>
        <text x={PAD.left - GAP} y={y(yMax) + 4} textAnchor="end">{money(yMax)}</text>
        {one ? (
          <text x={lx} y={H - 8} textAnchor="middle">{dateOf(first.day)}</text>
        ) : (
          <>
            <text x={PAD.left} y={H - 8}>{dateOf(first.day)}</text>
            <text x={W - PAD.right} y={H - 8} textAnchor="end">{dateOf(last.day)}</text>
          </>
        )}
      </g>
      <Marks points={points} coords={coords} base={y(0)} />
      {one ? null : <text x={lx + GAP} y={Math.max(ly, PAD.top + 8) + 4} fontSize={FONT} fill="currentColor">{money(last.volume)}</text>}
    </svg>
  );
}

/** How the chart's currency was reached: converted at the hourly rate, or kept in USD because a day has no rate. */
function FxNote({ fiat, gapFor }: { fiat: Fiat; gapFor?: Fiat | undefined }) {
  if (gapFor) return <p className="text-sm text-ink-muted" data-testid="dead-chart-fx">{t("deadTokens.record.chart.fxGap", { fiat: gapFor.toUpperCase() })}</p>;
  if (fiat === "usd") return null;
  return <p className="text-sm text-ink-muted" data-testid="dead-chart-fx">{t("deadTokens.record.chart.fx", { fiat: fiat.toUpperCase() })}</p>;
}

export interface SeriesChartProps {
  /** Volumes in `fiat`. */
  points: readonly SeriesPoint[];
  fiat?: Fiat;
  /** The currency asked for when some day has no stored rate, so `points` are still in USD. */
  gapFor?: Fiat | undefined;
}

export function SeriesChart({ points, fiat = "usd", gapFor }: SeriesChartProps) {
  const money = moneyIn(fiat);
  return (
    <div className="grid gap-2">
      <Svg points={points} fiat={fiat} />
      {points.length === 1 ? <p className="text-sm text-ink-muted" data-testid="dead-chart-one-day">{t("deadTokens.record.chart.oneDay")}</p> : null}
      <FxNote fiat={fiat} gapFor={gapFor} />
      {points.length === 1 ? null : <p className="text-sm text-ink-muted">{t("deadTokens.record.chart.note")}</p>}
      <details className="series-table">
        <summary className="inline-flex min-h-target cursor-pointer items-center text-link underline underline-offset-2 md:min-h-target-dense">
          {t("deadTokens.record.showTable")}
        </summary>
        <table className="mt-2 w-full border-collapse text-left text-sm" data-testid="dead-series-table">
          <thead>
            <tr className="border-b border-line-strong">
              <th scope="col" className="py-1 pr-4 font-semibold">{t("deadTokens.record.chart.colDay")}</th>
              <th scope="col" className="py-1 text-right font-semibold">{t("deadTokens.record.chart.colVolume", { fiat: fiat.toUpperCase() })}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.day} className="border-b border-line">
                <td className="py-1 pr-4"><time dateTime={p.day}>{formatDateUtc(`${p.day}T00:00:00Z`)}</time></td>
                <td className="py-1 text-right">{money(p.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/**
 * The most series days the printed list holds and still fits one A4 page with the facts at 11 pt (dead-tokens.md
 * "Print", M3-08: measured with scripts/spikes/m3-08-print-proof.ts). The chart prints every day.
 */
export const PRINT_SERIES_DAYS = 21;

/**
 * Print only: the series as a compact list under the facts. A longer series prints its most recent days and a line
 * naming how many are shown, the total, and where the full table is. Nothing is aggregated or estimated.
 */
export function SeriesPrintList({ points, fiat = "usd" }: { points: readonly SeriesPoint[]; fiat?: Fiat }) {
  const money = moneyIn(fiat);
  const shown = points.slice(-PRINT_SERIES_DAYS);
  return (
    <section className="print-only area-series" aria-hidden="true">
      <p className="font-semibold">
        {t("deadTokens.record.chart.colDay")} · {t("deadTokens.record.chart.colVolume", { fiat: fiat.toUpperCase() })}
      </p>
      <ol className="print-series">
        {shown.map((p) => (
          <li key={p.day}>
            {p.day} {money(p.volume)}
          </li>
        ))}
      </ol>
      {shown.length < points.length ? (
        <p className="print-series-note" data-testid="dead-print-series-note">
          {t("deadTokens.print.seriesShown", { shown: shown.length, total: points.length })}
        </p>
      ) : null}
    </section>
  );
}
