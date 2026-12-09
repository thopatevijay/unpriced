// BL-01 7521767641: the chart's y-axis labels were clipped on the left ("$4,924.26" drew as "4,924.26") because the
// left gutter was a fixed 66 units. The gutters are now sized from the labels themselves, so any currency prefix and
// any length fits inside the viewBox.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chartLayout, labelWidth, SeriesChart } from "./SeriesChart";
import type { SeriesPoint } from "./view-model";

const LONG = "R$1,234,567.89";

function texts(html: string) {
  const svg = /<svg[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(html)!;
  const items = [...html.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)].map((m) => ({
    x: Number(/\bx="([-\d.]+)"/.exec(m[1]!)![1]),
    end: m[1]!.includes('text-anchor="end"'),
    text: m[2]!,
  }));
  return { width: Number(svg[1]), items };
}

describe("dead chart label layout (BL-01 7521767641)", () => {
  it("fits a long y-axis label like R$1,234,567.89, right-aligned in the left gutter", () => {
    const { width, pad } = chartLayout(["R$0.00", LONG], LONG);
    const x = pad.left - 6;
    expect(x - labelWidth(LONG)).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(width);
    // the same label at the last point fits on the right
    expect(width - pad.right + 6 + labelWidth(LONG)).toBeLessThanOrEqual(width);
    // and the line keeps a usable plot width
    expect(width - pad.left - pad.right).toBeGreaterThanOrEqual(160);
  });

  it("reserves more than the old fixed 66-unit gutter for the reported $4,924.26", () => {
    expect(chartLayout(["$0.00", "$4,924.26"], "$0.00").pad.left).toBeGreaterThan(66);
  });

  it("keeps the usual 340-unit viewBox for short labels", () => {
    expect(chartLayout(["$0.00", "$934.12"], "$12.00").width).toBe(340);
  });

  it("bounds a label wider than its characters' sans-serif advance widths (0.6 em digits, 0.72 em capitals)", () => {
    expect(labelWidth("$4,924.26")).toBeGreaterThanOrEqual(Math.ceil((7 * 0.6 + 2 * 0.3) * 13));
    expect(labelWidth("R$")).toBeGreaterThanOrEqual(Math.ceil((0.72 + 0.6) * 13));
  });

  it("BL-01 polish: one day of data draws a bar from the axis with one date and its value, not a lone dot", () => {
    const html = renderToStaticMarkup(createElement(SeriesChart, { points: [{ day: "2025-09-16", volume: "12.5" }] }));
    expect(html).toContain('data-testid="dead-chart-bar"');
    expect(html).not.toContain("<circle");
    expect(html).not.toContain("<polyline");
    const { width, items } = texts(html);
    expect(items.filter((i) => i.text === "Sep 16, 2025")).toHaveLength(1);
    expect(items.filter((i) => i.text === "$12.50")).toHaveLength(1);
    expect(html).toContain("One day of trading data: the bar is that day&#x27;s traded volume.");
    const bar = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(html)!.slice(1).map(Number);
    expect(bar[3]).toBeGreaterThan(100);
    expect(bar[0]! + bar[2]!).toBeLessThanOrEqual(width);
  });

  it("renders the y-axis labels in the chosen fiat", () => {
    const html = renderToStaticMarkup(createElement(SeriesChart, { points: [{ day: "2024-03-14", volume: "77531.57" }, { day: "2024-03-15", volume: "5" }], fiat: "inr" }));
    expect(texts(html).items.map((i) => i.text).filter((s) => /\d/.test(s) && !/2024/.test(s))).toEqual(["₹0.00", "₹77,531.57", "₹5.00"]);
  });

  it("renders every label inside the viewBox for a seven-figure series", () => {
    const points: SeriesPoint[] = [
      { day: "2024-03-14", volume: "1234567.89" },
      { day: "2024-03-20", volume: "4924.26" },
      { day: "2024-04-22", volume: "1234567.89" },
    ];
    const { width, items } = texts(renderToStaticMarkup(createElement(SeriesChart, { points })));
    const labels = items.filter((i) => i.text.startsWith("$"));
    expect(labels.map((l) => l.text)).toEqual(["$0.00", "$1,234,567.89", "$1,234,567.89"]);
    for (const { x, end, text } of items) {
      const [left, right] = end ? [x - labelWidth(text), x] : [x, x + labelWidth(text)];
      expect(left, text).toBeGreaterThanOrEqual(0);
      expect(right, text).toBeLessThanOrEqual(width);
    }
  });
});
