// The market record of one dead token (dead-tokens.md "Record"): title, the full token address, the fixed disclaimer,
// the facts, the daily series (chart + table), the sources and the print button. Print (dead-print.css): one page,
// no header or buttons, links followed by their URL, footer with scan id, generation time, attribution and disclaimer.
import Link from "next/link";
import type { ReactNode } from "react";
import type { HeldAmount, StoredReceipt } from "@/adapters/db";
import { Address } from "@/app/_components/Address";
import { t } from "@/app/lib/messages";
import { scanHref } from "@/app/lib/scan-links";
import type { LastTradeValue } from "@/core/records/price";
import type { SeriesInFiat } from "@/core/records/series-fx";
import type { Scan } from "@/core/scans/types";
import type { DeadRecordRow } from "@/db/schema";
import { DeadCurrency } from "./DeadCurrency";
import { FactsTable } from "./FactsTable";
import { Attribution, CoverageGap, Disclaimer, historySummary, ScanNotes } from "./parts";
import { PrintButton } from "./PrintButton";
import { SeriesChart, SeriesPrintList } from "./SeriesChart";
import { SourceRefs, SourcesList } from "./SourcesList";
import "./dead-print.css";
import { factViews, heldView, isGap, sourceViews, tokenLabel } from "./view-model";

export interface DeadRecordViewProps {
  scan: Pick<Scan, "id" | "status" | "historyCoverage">;
  record: DeadRecordRow;
  receipts: readonly StoredReceipt[];
  held: HeldAmount | null;
  /** The value at the last trade in the chosen fiat (M3-09). */
  value: LastTradeValue;
  /** The daily traded volume in the chosen fiat, or in USD while a day has no stored rate (BL-01 7524241395). */
  series: SeriesInFiat;
  /** When this page was generated (the print footer). */
  generatedAt: Date;
  /** The missing rate for the last trade's hour is being loaded in the background (BL-01 7482701452). */
  ratesLoading?: boolean;
}

function utcStamp(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "UTC",
  }).format(d);
}

function Section({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid content-start gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {heading}
      </h2>
      {children}
    </section>
  );
}

export function DeadRecordView({ scan, record, receipts, held, value, series, generatedAt, ratesLoading = false }: DeadRecordViewProps) {
  const points = series.points;
  const gapFor = series.fx === "fx_gap" ? series.asked : undefined;
  const facts = factViews(record, receipts);
  const sources = sourceViews(facts);
  const history = historySummary(scan);
  return (
    <main className="dead-record mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" data-testid="dead-record">
      <header className="grid gap-2">
        <Link href={scanHref(scan.id, value.fiat, "dead")} className="no-print inline-flex min-h-target items-center justify-self-start text-sm">
          {t("deadTokens.record.backToList")}
        </Link>
        <h1 className="font-serif text-2xl lg:text-3xl">{t("deadTokens.record.title", { symbol: tokenLabel(record.mint) })}</h1>
        <p className="grid gap-0.5">
          <span className="text-sm text-ink-muted">{t("deadTokens.record.address")}</span>
          <span className="flex items-start gap-1">
            <span className="font-mono text-sm [overflow-wrap:anywhere]" data-testid="dead-mint">
              {record.mint}
            </span>
            <span className="no-print">
              <Address value={record.mint} display="" copyLabel={t("common.copyToken")} />
            </span>
          </span>
        </p>
        <Disclaimer />
        <DeadCurrency fiat={value.fiat} ratesLoading={ratesLoading} />
      </header>
      <div className="no-print">
        <ScanNotes scan={scan} />
      </div>
      <div className="record-grid grid gap-6 lg:grid-cols-12">
        <div className="area-facts lg:col-span-7">
          <FactsTable row={record} held={heldView(held)} heldRaw={held?.raw ?? null} value={value} sources={sources} ratesLoading={ratesLoading} />
        </div>
        <div className="area-chart lg:col-span-5">
          <Section id="dead-series" heading={t("deadTokens.record.section.series")}>
            {isGap(record, "liquidity_series") || points.length === 0 ? (
              <CoverageGap fact="liquidity_series" />
            ) : (
              <>
                <SeriesChart points={points} fiat={series.fiat} gapFor={gapFor} />
                <SourceRefs sources={sources} fact="liquidity_series" />
              </>
            )}
          </Section>
          {/* Print: the attribution sits on page 1 with the data too, even when the footer spills (US Letter). */}
          <p className="print-only" data-testid="dead-print-attribution">
            {t("attribution.text")}
          </p>
        </div>
      </div>
      {points.length > 0 && !isGap(record, "liquidity_series") ? <SeriesPrintList points={points} fiat={series.fiat} /> : null}
      <Section id="dead-sources" heading={t("deadTokens.record.section.sources")}>
        <SourcesList sources={sources} gaps={facts.filter((f) => f.gap).map((f) => f.fact)} />
      </Section>
      <PrintButton />
      <footer className="dead-print-footer grid gap-1 border-t border-line pt-4 text-sm" data-testid="dead-footer">
        <p className="print-only">{t("deadTokens.print.footer", { scanId: scan.id, time: utcStamp(generatedAt) })}</p>
        {history ? <p className="print-only" data-testid="dead-history-note">{t("deadTokens.record.historyNote", { summary: history })}</p> : null}
        <Attribution />
        <p className="print-only">{t("deadTokens.disclaimer.notTaxAdvice")}</p>
      </footer>
    </main>
  );
}
