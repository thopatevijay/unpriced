"use client";
// CoverageBanner (docs/design/README.md §7): shown once history_coverage is known. Not dismissible; after
// the first view of a scan it collapses to its title line (kept per scan in sessionStorage).
// PricingCoverageSummary (README §7, M2-07): the scan's own pricing_coverage counts, never rounded to
// percentages; each needs-review reason is a chip that filters the fix list.
import { useEffect, useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { Icon } from "@/app/_components/Icon";
import { formatDateUtc } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { PricingCoverageResponse, ScanStatusResponse } from "@/core/scans/api-schemas";
import { reasonIcon, reasonText } from "./fix-view";

interface Props {
  scanId: string;
  scan: ScanStatusResponse;
  /** blockTime of the oldest event read (events are oldest first), for the tx_cap body. */
  oldestEventTime: string | null;
}

function body(scan: ScanStatusResponse, oldest: string | null): string {
  const reason = scan.historyCoverageReason ?? "";
  if (scan.historyCoverage === "complete") return t("coverage.history.complete.body", { count: scan.counters.txRead });
  if (scan.historyCoverage === "pre_2022_gap") {
    const count = scan.historyGapTransactions;
    return count === null ? t("coverage.history.pre_2022_gap.bodyNoCount") : t("coverage.history.pre_2022_gap.body", { count });
  }
  if (reason === "tx_cap" && oldest) {
    // The cap is where the read stopped: the transactions actually read (newest first).
    return t("coverage.history.truncated.tx_cap", { cap: scan.counters.txRead, date: formatDateUtc(oldest) });
  }
  return t("coverage.history.truncated.other", { code: reason || "unknown" });
}

// The banner mounts only on the client (after the first status response), so storage is read during the
// first render and written after it; StrictMode's second effect run can't mark a first view as seen.
function useSeenBefore(scanId: string): boolean {
  const key = `unpriced:coverage-seen:${scanId}`;
  const [seen] = useState(() => {
    try {
      return sessionStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, "1");
    } catch {
      // Storage blocked: the banner just stays expanded.
    }
  }, [key]);
  return seen;
}

export function CoverageBanner({ scanId, scan, oldestEventTime }: Props) {
  const seen = useSeenBefore(scanId);
  const [open, setOpen] = useState<boolean | null>(null);
  if (!scan.historyCoverage) return null;
  const expanded = open ?? !seen;
  const coverage = scan.historyCoverage;
  const tone = coverage === "complete" ? "success" : "warning";
  const icon = coverage === "truncated" ? "status-cut" : undefined;
  return (
    <section data-testid={`coverage-${coverage}`}>
      <Banner tone={tone} role="status" icon={icon} title={t(`coverage.history.${coverage}.title`)} headingLevel={2}>
        {expanded ? <p>{body(scan, oldestEventTime)}</p> : null}
        {seen ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setOpen(!expanded)}
            className="mt-1 inline-flex min-h-target items-center text-link underline underline-offset-2 md:min-h-target-dense"
          >
            {expanded ? t("coverage.history.hideDetails") : t("coverage.history.showDetails")}
          </button>
        ) : null}
      </Banner>
    </section>
  );
}

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);

interface SummaryProps {
  coverage: PricingCoverageResponse | null;
  /** The reason the list is filtered to, if any. */
  activeReason: string | null;
  onReason: (reason: string | null) => void;
  /** `spam_excluded` opens the spam row instead of filtering. */
  onSpam: () => void;
}

function ReasonChips({ needsReview, activeReason, onReason, onSpam }: { needsReview: Record<string, number> } & Omit<SummaryProps, "coverage">) {
  return (
    <ul className="flex flex-wrap gap-2">
      {Object.entries(needsReview).map(([reason, count]) => {
        const spam = reason === "spam_excluded";
        const pressed = !spam && activeReason === reason;
        const tone = pressed ? "border-tier-needs-review-line bg-tier-needs-review-bg font-semibold" : "border-line-strong bg-surface";
        return (
          <li key={reason}>
            <button
              type="button"
              aria-pressed={spam ? undefined : pressed}
              onClick={() => (spam ? onSpam() : onReason(pressed ? null : reason))}
              className={`inline-flex min-h-target items-center gap-1.5 rounded-sm border px-2.5 text-sm text-ink md:min-h-target-dense ${tone}`}
              data-testid={`reason-chip-${reason}`}
            >
              <span className="text-tier-needs-review">
                <Icon name={reasonIcon(reason)} />
              </span>
              {t("coverage.pricing.chip", { label: reasonText(reason).label, count })}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SummaryBody({ coverage, ...chips }: SummaryProps) {
  if (!coverage) return <p>{t("coverage.pricing.pending")}</p>;
  if ((coverage.legsTotal ?? 0) === 0) return <p>{t("coverage.pricing.empty")}</p>;
  const review = sum(coverage.needsReview);
  return (
    <>
      <p data-testid="pricing-summary">{t("coverage.pricing.summary", { priced: sum(coverage.priced), total: coverage.legsTotal ?? 0 })}</p>
      {review > 0 ? <p>{t("coverage.pricing.needsReview", { count: review })}</p> : null}
      {review > 0 ? <ReasonChips needsReview={coverage.needsReview} {...chips} /> : null}
      {coverage.facts.length > 0 ? (
        <div className="grid gap-1">
          <h3 className="text-sm font-semibold">{t("coverage.pricing.facts")}</h3>
          <ul className="grid gap-1 text-sm [overflow-wrap:anywhere]">
            {coverage.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

export function PricingCoverageSummary(props: SummaryProps) {
  return (
    <section aria-labelledby="pricing-coverage-title" className="grid content-start gap-2 rounded-md border border-info-line bg-info-bg p-4" data-testid="pricing-coverage">
      <h2 id="pricing-coverage-title" className="text-base font-semibold">
        {t("coverage.pricing.heading")}
      </h2>
      <SummaryBody {...props} />
    </section>
  );
}
