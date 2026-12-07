"use client";
// The fix list's Koinly section (fix-list.md; M3-05): without a file, the optional drop zone. With one, the summary
// ("37 of your 41 Koinly errors now have a price; fixed by 4 Custom Prices uploads") linking to the M3-03 guided
// flow, the other counts, and the rows not matched with their reason (M3-08: from the worker's match result).
import Link from "next/link";
import { useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { RowMatch } from "@/core/exports/koinly-missing-rates";
import type { Fiat } from "@/core/pricing/currencies";
import type { EventResponse } from "@/core/scans/api-schemas";
import { FixRows } from "../FixRows";
import { KoinlyDropZone } from "./KoinlyDropZone";
import { koinlyOnlyEvents, type KoinlyMatch } from "./use-koinly-match";

const btn = "inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink";

/** The headline: how many of the user's Koinly errors now have a price, and how many uploads fix them. */
export function summaryLine(m: KoinlyMatch): string {
  const fixed = m.result.counts.matched;
  if (fixed === 0) return t("koinlyFile.summary.none", { total: m.total });
  return t("koinlyFile.summary.fixed", { fixed, total: m.total, uploads: Object.keys(m.result.byMint).length });
}

/** The rows not matched. Rendered only once opened: a 100,000-row file can leave tens of thousands of them. */
function Unmatched({ rows, initiallyOpen = false }: { rows: RowMatch[]; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  if (rows.length === 0) return null;
  return (
    <details className="text-sm" data-testid="koinly-unmatched" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="inline-flex min-h-target cursor-pointer items-center text-link underline underline-offset-2 md:min-h-target-dense">
        {t("koinlyFile.unmatched.show")}
      </summary>
      {open ? <UnmatchedRows rows={rows} /> : null}
    </details>
  );
}

function UnmatchedRows({ rows }: { rows: RowMatch[] }) {
  return (
    <>
      <ul className="mt-2 grid rounded-md border border-line bg-surface md:hidden" aria-label={t("koinlyFile.unmatched.caption")}>
        {rows.map((r, i) => (
          <li key={i} className="grid gap-1 border-t border-line p-3 first:border-t-0" data-testid="koinly-unmatched-card">
            <span>
              {r.row.date} UTC · {shortenMiddle(r.row.currency)}
            </span>
            <span className="font-mono text-xs whitespace-nowrap" title={r.row.txHash}>
              {shortenMiddle(r.row.txHash)}
            </span>
            <span className="text-ink-muted">{t(`koinlyFile.why.${r.why}`)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 hidden overflow-x-auto rounded-md border border-line bg-surface md:block">
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">{t("koinlyFile.unmatched.caption")}</caption>
          <thead className="border-b border-line-strong text-ink-muted">
            <tr>
              {(["date", "currency", "tx", "why"] as const).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-semibold">
                  {t(`koinlyFile.unmatched.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-line last:border-b-0" data-testid="koinly-unmatched-row">
                <td className="px-3 py-2 whitespace-nowrap">{r.row.date}</td>
                <td className="px-3 py-2 whitespace-nowrap">{shortenMiddle(r.row.currency)}</td>
                <td className="px-3 py-2 font-mono text-xs whitespace-nowrap" title={r.row.txHash}>
                  {shortenMiddle(r.row.txHash)}
                </td>
                <td className="px-3 py-2">{t(`koinlyFile.why.${r.why}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function KoinlySummary({ scanId, match, unmatchedOpen }: { scanId: string; match: KoinlyMatch; unmatchedOpen?: boolean }) {
  const c = match.result.counts;
  return (
    <div className="grid gap-2" data-testid="koinly-summary">
      <p className="text-base font-semibold" data-testid="koinly-summary-line">
        {summaryLine(match)}
      </p>
      <p className="text-sm" data-testid="koinly-summary-events">
        {t("koinlyFile.summary.events", { events: match.shown, rows: match.total - match.result.counts.unmatched })}
      </p>
      {c.matched > 0 ? (
        <Link href={`/scan/${encodeURIComponent(scanId)}/export/koinly`} className="inline-flex min-h-target items-center justify-self-start font-semibold text-link underline underline-offset-2 md:min-h-target-dense">
          {t("koinlyFile.summary.link")}
        </Link>
      ) : null}
      <ul className="grid gap-1 text-sm text-ink-muted">
        {c.already_priced > 0 ? <li>{t("koinlyFile.summary.alreadyPriced", { count: c.already_priced })}</li> : null}
        {c.needs_review > 0 ? <li>{t("koinlyFile.summary.needsReview", { count: c.needs_review })}</li> : null}
        {c.unmatched > 0 ? <li>{t("koinlyFile.summary.unmatched", { count: c.unmatched })}</li> : null}
      </ul>
      <Unmatched rows={match.result.unmatched} initiallyOpen={unmatchedOpen} />
    </div>
  );
}

/** The "Only my Koinly errors" filter: exactly the scan's events a Koinly row matched, marked, in fix-list order. */
interface OnlyProps {
  all: EventResponse[];
  keys: ReadonlySet<string>;
  /** Events matched only by their SOL/USDC/USDT side: marked as such. */
  refKeys?: ReadonlySet<string>;
  fiat: Fiat;
  onOpen: (legId: number) => void;
}

export function KoinlyOnlyRows({ all, keys, refKeys, fiat, onOpen }: OnlyProps) {
  return <FixRows events={koinlyOnlyEvents(all, keys)} fiat={fiat} focusIndex={null} onOpen={onOpen} marked={keys} markedRef={refKeys} />;
}

interface PanelProps {
  scanId: string;
  match: KoinlyMatch | null;
  ready: boolean;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

export function KoinlyPanel({ scanId, match, ready, loading, failed, onRetry }: PanelProps) {
  if (!ready) return <KoinlyDropZone />;
  return (
    <section aria-labelledby="koinly-title" className="grid gap-3 rounded-md border border-line bg-surface p-4" data-testid="koinly-panel">
      <h2 id="koinly-title" className="text-lg font-semibold">
        {t("koinlyFile.summary.heading")}
      </h2>
      {match ? <KoinlySummary scanId={scanId} match={match} /> : null}
      {!match && loading ? (
        <p className="text-ink-muted" aria-busy="true">
          {t("koinlyFile.summary.matching")}
        </p>
      ) : null}
      {!match && failed ? (
        <Banner tone="error" role="alert" title={t("koinlyFile.summary.error")} headingLevel={3} testId="koinly-match-error">
          <button type="button" onClick={onRetry} className={`mt-1 ${btn}`}>
            {t("koinlyFile.summary.retry")}
          </button>
        </Banner>
      ) : null}
      <KoinlyDropZone open />
    </section>
  );
}
