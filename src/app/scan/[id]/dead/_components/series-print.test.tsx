// M3-08: the long-series print rule (dead-tokens.md "Print"). The printed list holds the most recent
// PRINT_SERIES_DAYS days, unchanged (nothing aggregated or estimated), and then a line naming how many it shows, the
// total and where the full table is. A series that fits prints whole, with no line.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PRINT_SERIES_DAYS, SeriesPrintList } from "./SeriesChart";
import type { SeriesPoint } from "./view-model";

const DAY_MS = 86_400_000;
const series = (n: number): SeriesPoint[] =>
  Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2025, 0, 1) + i * DAY_MS).toISOString().slice(0, 10), volume: `${i + 1}.5` }));
const items = (html: string) => [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]!);

describe("printed daily series (M3-08)", () => {
  it("prints a series that fits whole, with no line", () => {
    const html = renderToStaticMarkup(createElement(SeriesPrintList, { points: series(PRINT_SERIES_DAYS) }));
    expect(items(html)).toHaveLength(PRINT_SERIES_DAYS);
    expect(html).not.toContain("dead-print-series-note");
  });

  it("prints the most recent days of a long series, unchanged, and names how many of how many", () => {
    const points = series(340);
    const html = renderToStaticMarkup(createElement(SeriesPrintList, { points }));
    const printed = items(html);
    expect(printed).toHaveLength(PRINT_SERIES_DAYS);
    expect(printed[0]).toBe(`${points[340 - PRINT_SERIES_DAYS]!.day} $${340 - PRINT_SERIES_DAYS + 1}.50`);
    expect(printed.at(-1)).toBe(`${points[339]!.day} $340.50`);
    expect(html).toContain('data-testid="dead-print-series-note"');
    expect(html).toContain(`the most recent ${PRINT_SERIES_DAYS} of the 340 days in the series; the chart shows all 340`);
    expect(html).toContain("Show as table");
  });
});
