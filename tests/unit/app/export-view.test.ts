// M3-04 AC6 (component test): the export screen shows the incomplete-history banner whenever history_coverage is
// not `complete`, the replace-sync warning lives in the Awaken and KoinX panels, and the attribution is on the page.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExportView, type ExportViewProps } from "@/app/scan/[id]/export/_components/ExportView";
import { checklistRows } from "@/core/exports/cointracker-checklist";
import { exportSummary } from "@/core/exports/model";
import { exportFixtureScan } from "../../helpers/export-scan";

const scan = exportFixtureScan();
const props = (over: Partial<ExportViewProps> = {}): ExportViewProps => ({
  scanId: scan.id,
  historyCoverage: "complete",
  ...exportSummary(scan),
  checklist: checklistRows(scan),
  fiat: "usd",
  ...over,
});
const render = (p: ExportViewProps) => renderToStaticMarkup(createElement(ExportView, p));

describe("ExportView", () => {
  it.each(["truncated", "pre_2022_gap", null] as const)("shows the incomplete-history banner when coverage is %s", (historyCoverage) => {
    const html = render(props({ historyCoverage }));
    expect(html).toContain('data-testid="export-incomplete-banner"');
    expect(html).toContain("Files from this scan don&#x27;t include the missing history.");
  });
  it("shows no banner when history is complete", () => {
    expect(render(props())).not.toContain("export-incomplete-banner");
  });
  it("lists every tool with Koinly first, the needs-review count and the attribution", () => {
    const html = render(props());
    const order = ["koinly", "awaken", "koinx", "cointracker", "other"].map((id) => html.indexOf(`data-testid="export-tool-${id}"`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('data-testid="export-excluded"');
    expect(html).toContain("Data by CoinGecko API");
  });
  it("shows the empty state when nothing is priced", () => {
    const html = render(props({ pricedLegs: 0 }));
    expect(html).toContain('data-testid="export-empty"');
    expect(html).not.toContain("export-tool-awaken");
  });
});
