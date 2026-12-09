// The export chooser (docs/design/screens/export.md, M3-04): title, the incomplete-history banner, the needs-review
// line, the tool chooser with each tool's panel, and the attribution. Rendered on the server from the exports read
// model; the chooser and the checklist's "Done" ticks are client components.
import Link from "next/link";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import { scanHref } from "@/app/lib/scan-links";
import type { ChecklistRow } from "@/core/exports/cointracker-checklist";
import type { Fiat } from "@/core/pricing/currencies";
import type { HistoryCoverage } from "@/core/scans/types";
import { ToolChooser } from "./ToolChooser";

export interface ExportViewProps {
  scanId: string;
  historyCoverage: HistoryCoverage | null;
  needsReviewEvents: number;
  pricedLegs: number;
  checklist: ChecklistRow[];
  /** The fiat asked for (`?fiat=`), for KoinX and the generic files. */
  fiat: Fiat;
}

/** Shown whenever history_coverage is not `complete` (unknown counts as incomplete). */
export function IncompleteHistoryBanner({ historyCoverage }: { historyCoverage: HistoryCoverage | null }) {
  if (historyCoverage === "complete") return null;
  const title = historyCoverage === "pre_2022_gap" ? t("coverage.history.pre_2022_gap.title") : t("coverage.history.truncated.title");
  return (
    <Banner tone="warning" title={title} testId="export-incomplete-banner">
      <p>{t("export.banner.incomplete")}</p>
    </Banner>
  );
}

export function ExportView(p: ExportViewProps) {
  const fixList = scanHref(p.scanId, p.fiat);
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12">
      <header className="grid gap-2">
        <Link href={fixList} className="inline-flex min-h-target items-center text-sm text-link underline underline-offset-2">
          {t("export.back")}
        </Link>
        <h1 className="font-serif text-2xl lg:text-3xl">{t("export.title")}</h1>
      </header>
      <IncompleteHistoryBanner historyCoverage={p.historyCoverage} />
      {p.pricedLegs === 0 ? (
        <section className="grid justify-items-start gap-2 rounded-md border border-line bg-surface p-4" data-testid="export-empty">
          <p>{t("export.empty")}</p>
          <Link href={fixList} className="inline-flex min-h-target items-center text-link underline underline-offset-2">
            {t("export.emptyLink")}
          </Link>
        </section>
      ) : (
        <>
          {p.needsReviewEvents > 0 ? (
            <p className="max-w-measure text-ink-muted" data-testid="export-excluded">
              {t("export.excluded", { count: p.needsReviewEvents })}
            </p>
          ) : null}
          <ToolChooser scanId={p.scanId} fiat={p.fiat} checklist={p.checklist} />
        </>
      )}
      <p className="text-sm text-ink-muted" data-testid="export-attribution">
        <a href="https://www.coingecko.com/en/api" className="underline underline-offset-2">
          {t("attribution.text")}
        </a>
      </p>
    </main>
  );
}
