// SeriesChart (dead-tokens.md): the daily traded volume of the token's last-traded pool, one ink line on a time axis
// (days without trades have no point), a direct label at the last point, then the same data as a table in a
// <details>. The SVG is an image with a summary label; the table is the accessible alternative. No colour carries
// meaning, so it prints in ink.
import { formatDateUtc, formatMoney } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { SeriesPoint } from "./view-model";

// Drawn at about its rendered size (max 28 rem wide), so the labels stay readable at every width.
const W = 340;
const H = 190;
const FONT = 13;
const PAD = { top: 16, right: 70, bottom: 30, left: 66 };

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const usd = (v: string | number) => formatMoney(String(v), "usd");

function geometry(points: readonly SeriesPoint[]) {
  const xs = points.map((p) => dayMs(p.day));
  const ys = points.map((p) => Number(p.volume));
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const yMax = Math.max(...ys) || 1;
  const x = (v: number) => PAD.left + (x1 === x0 ? (W - PAD.left - PAD.right) / 2 : ((v - x0) / (x1 - x0)) * (W - PAD.left - PAD.right));
  const y = (v: number) => PAD.top + (1 - v / yMax) * (H - PAD.top - PAD.bottom);
  return { coords: points.map((_, i) => [x(xs[i]!), y(ys[i]!)] as const), yMax, y };
}

function Svg({ points }: { points: readonly SeriesPoint[] }) {
  const { coords, yMax, y } = geometry(points);
  const first = points[0]!;
  const last = points.at(-1)!;
  const [lx, ly] = coords.at(-1)!;
  const label = t("deadTokens.record.chart.label", {
    count: points.length,
    firstValue: usd(first.volume),
    firstDate: formatDateUtc(`${first.day}T00:00:00Z`),
    lastValue: usd(last.volume),
    lastDate: formatDateUtc(`${last.day}T00:00:00Z`),
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full max-w-[28rem] text-ink" data-testid="dead-chart">
      <g className="text-ink-muted" fill="currentColor" fontSize={FONT}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="currentColor" strokeWidth="1" />
        <line x1={PAD.left} x2={W - PAD.right} y1={y(yMax)} y2={y(yMax)} stroke="currentColor" strokeWidth="0.5" strokeDasharray="2 3" />
        <text x={PAD.left - 6} y={y(0) + 4} textAnchor="end">{usd(0)}</text>
        <text x={PAD.left - 6} y={y(yMax) + 4} textAnchor="end">{usd(yMax)}</text>
        <text x={PAD.left} y={H - 8}>{formatDateUtc(`${first.day}T00:00:00Z`)}</text>
        <text x={W - PAD.right} y={H - 8} textAnchor="end">{formatDateUtc(`${last.day}T00:00:00Z`)}</text>
      </g>
      <polyline points={coords.map(([px, py]) => `${px},${py}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      {coords.map(([px, py], i) => (
        <circle key={points[i]!.day} cx={px} cy={py} r="2.5" fill="currentColor" />
      ))}
      <text x={lx + 6} y={Math.max(ly, PAD.top + 8) + 4} fontSize={FONT} fill="currentColor">{usd(last.volume)}</text>
    </svg>
  );
}

export function SeriesChart({ points }: { points: readonly SeriesPoint[] }) {
  return (
    <div className="grid gap-2">
      <Svg points={points} />
      <p className="text-sm text-ink-muted">{t("deadTokens.record.chart.note")}</p>
      <details className="series-table">
        <summary className="inline-flex min-h-target cursor-pointer items-center text-link underline underline-offset-2 md:min-h-target-dense">
          {t("deadTokens.record.showTable")}
        </summary>
        <table className="mt-2 w-full border-collapse text-left text-sm" data-testid="dead-series-table">
          <thead>
            <tr className="border-b border-line-strong">
              <th scope="col" className="py-1 pr-4 font-semibold">{t("deadTokens.record.chart.colDay")}</th>
              <th scope="col" className="py-1 text-right font-semibold">{t("deadTokens.record.chart.colVolume")}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.day} className="border-b border-line">
                <td className="py-1 pr-4"><time dateTime={p.day}>{formatDateUtc(`${p.day}T00:00:00Z`)}</time></td>
                <td className="py-1 text-right">{usd(p.volume)}</td>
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
export function SeriesPrintList({ points }: { points: readonly SeriesPoint[] }) {
  const shown = points.slice(-PRINT_SERIES_DAYS);
  return (
    <section className="print-only area-series" aria-hidden="true">
      <p className="font-semibold">
        {t("deadTokens.record.chart.colDay")} · {t("deadTokens.record.chart.colVolume")}
      </p>
      <ol className="print-series">
        {shown.map((p) => (
          <li key={p.day}>
            {p.day} {usd(p.volume)}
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
