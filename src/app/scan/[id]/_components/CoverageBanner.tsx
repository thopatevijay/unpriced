"use client";
// CoverageBanner (docs/design/README.md §7): shown once history_coverage is known. Not dismissible; after
// the first view of a scan it collapses to its title line (kept per scan in sessionStorage).
import { useEffect, useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { formatDateUtc } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";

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
