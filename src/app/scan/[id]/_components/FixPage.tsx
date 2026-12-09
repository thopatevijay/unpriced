"use client";
// The fix list screen (docs/design/screens/fix-list.md), shown once the scan is terminal: title, wallet and
// currency; the coverage banner; price coverage beside the before/after sentence (8/12 + 4/12 at lg); the tier
// filter and the rows; the spam row; and the receipt drawer, all driven by URL state.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Address } from "@/app/_components/Address";
import { Banner } from "@/app/_components/Banner";
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import { scanHref } from "@/app/lib/scan-links";
import type { Fiat } from "@/core/pricing/currencies";
import type { PriceTier } from "@/core/pricing/types";
import type { EventResponse, FixSummary, ScanStatusResponse } from "@/core/scans/api-schemas";
import { CoverageBanner, PricingCoverageSummary } from "./CoverageBanner";
import { CurrencySwitch } from "./CurrencySwitch";
import { FixListBody, MoreButton, shownCount, SpamRow, TierFilter, useSpamOpen } from "./FixList";
import { FixRowsLoading } from "./FixRows";
import { primaryOf } from "./fix-view";
import { KoinlyOnlyRows, KoinlyPanel } from "./koinly/KoinlyPanel";
import { useKoinlyMatch, type KoinlyMatch } from "./koinly/use-koinly-match";
import { ReceiptDrawer } from "./ReceiptDrawer";
import { ScanFailed } from "./ScanFailed";
import { useFixEvents } from "./use-scan";
import { useFixUrlState } from "./use-url-state";

/**
 * Export links to the export screen (M3-04). Dead tokens (M3-02) is not built yet: shown disabled with the reason
 * beside it (README: a disabled control always says why), never as a link to a missing page.
 */
export function NextSteps({ scanId, fiat, deadTokens }: { scanId: string; fiat: Fiat; deadTokens: boolean }) {
  return (
    <ul className="grid gap-1 text-sm" aria-label={t("fixList.next.heading")} data-testid="next-steps">
      <li>
        <Link href={scanHref(scanId, fiat, "export")} className="inline-flex min-h-target items-center font-semibold text-link underline underline-offset-2 md:min-h-target-dense">
          {t("fixList.next.export")}
        </Link>
      </li>
      {deadTokens ? (
        <li className="flex flex-wrap gap-x-2">
          <span className="font-semibold text-ink-muted">{t("fixList.next.deadTokens")}</span>
          <span className="text-ink-muted">({t("fixList.next.unavailable")})</span>
        </li>
      ) : null}
    </ul>
  );
}

function BeforeAfter({ scanId, fiat, summary, koinly }: { scanId: string; fiat: Fiat; summary: FixSummary; koinly: KoinlyMatch | null }) {
  let sentence;
  if (summary.events === 0) sentence = t("fixList.empty.noEvents");
  else if (summary.before === 0) sentence = t("fixList.empty.allPriced");
  else sentence = t("fixList.beforeAfter.sentence", { before: summary.before, after: summary.after });
  return (
    <section className="grid content-start gap-2 rounded-md border border-line bg-surface p-4" data-testid="before-after">
      <h2 className="sr-only">{t("fixList.beforeAfter.heading")}</h2>
      <p className="text-base" data-testid="before-after-sentence">{sentence}</p>
      {koinly ? (
        <p className="text-base" data-testid="before-after-koinly">
          {t("koinlyFile.beforeAfter", { koinlyRows: koinly.total, fixed: koinly.result.counts.matched })}
        </p>
      ) : null}
      {summary.events > 0 && summary.before === 0 ? <NextSteps scanId={scanId} fiat={fiat} deadTokens /> : null}
      <details className="text-sm">
        <summary className="inline-flex min-h-target cursor-pointer items-center text-link underline underline-offset-2 md:min-h-target-dense">
          {t("fixList.beforeAfter.how")}
        </summary>
        <p className="max-w-measure pt-1 text-ink-muted">{t("fixList.beforeAfter.howBody")}</p>
      </details>
    </section>
  );
}

/** Returns focus to the row's receipt button once the drawer closes. */
function useReturnFocus(receipt: number | null) {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (receipt !== null) {
      last.current = receipt;
      return;
    }
    if (last.current === null) return;
    const buttons = document.querySelectorAll<HTMLElement>(`[data-receipt-leg="${last.current}"]`);
    [...buttons].find((b) => b.offsetParent !== null)?.focus();
    last.current = null;
  }, [receipt]);
}

/** Rows whose own value (main token movement) has no rate for its hour, so it is shown in USD. */
const fxGapCount = (events: EventResponse[], fiat: Fiat) =>
  fiat === "usd" ? 0 : events.filter((e) => {
    const leg = primaryOf(e);
    return e.tier !== "needs_review" && leg !== undefined && leg.usdValue !== null && leg.fiatValue === null;
  }).length;

export function FixPage({ id, scan }: { id: string; scan: ScanStatusResponse }) {
  const { state, update } = useFixUrlState();
  const fix = useFixEvents(id, { view: "fix", fiat: state.fiat, tiers: state.tiers, reason: state.reason });
  const [spamOpen, toggleSpam, openSpam] = useSpamOpen();
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const koinly = useKoinlyMatch(id, state.fiat);
  const [koinlyPicked, setKoinlyOnly] = useState(false);
  const koinlyOnly = koinlyPicked && koinly.match !== null;
  const pushed = useRef(false);
  useReturnFocus(state.receipt);

  const pages = fix.data?.pages ?? [];
  const first = pages[0];
  const events = pages.flatMap((p) => p.events);
  const summary = first?.summary ?? null;
  const updating = first !== undefined && first.fiat !== state.fiat;
  const open = (legId: number) => {
    pushed.current = true;
    update({ receipt: legId }, "push");
  };
  const close = () => {
    if (pushed.current) window.history.back();
    else update({ receipt: null });
    pushed.current = false;
  };
  const setTiers = (tiers: PriceTier[]) => {
    setKoinlyOnly(false);
    update({ tiers, reason: null });
  };
  const setReason = (reason: string | null) => {
    setKoinlyOnly(false);
    update({ reason: reason as typeof state.reason, tiers: [] });
  };
  const koinlyFilter = koinly.match ? { on: koinlyOnly, count: koinly.match.shown, onToggle: () => setKoinlyOnly(!koinlyOnly) } : null;
  async function more() {
    const before = events.length;
    await fix.fetchNextPage();
    setFocusIndex(before);
  }
  const gaps = fxGapCount(events, first?.fiat ?? state.fiat);
  const rowTier = events.find((e) => e.legs.some((l) => l.id === state.receipt))?.tier ?? null;

  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8">
      <header className="grid gap-3 lg:flex lg:items-end lg:justify-between">
        <div className="grid gap-2">
          <h1 className="font-serif text-2xl lg:text-3xl">{t("fixList.title")}</h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
            {t("fixList.wallet")} <Address value={scan.wallet} copyLabel={t("common.copyWallet")} />
          </p>
        </div>
        <CurrencySwitch fiat={state.fiat} onChange={(fiat) => update({ fiat })} updating={updating} ratesLoading={first?.fxStatus === "loading" && gaps === 0} />
      </header>
      {scan.status === "failed" ? <ScanFailed wallet={scan.wallet} read={scan.counters.txRead} total={scan.counters.txTotal} /> : null}
      <CoverageBanner scanId={id} scan={scan} oldestEventTime={summary?.oldestBlockTime ?? null} />
      {fix.isError && !first ? (
        <Banner tone="error" role="alert" title={t("fixList.error.load")} testId="fix-error">
          <button type="button" onClick={() => void fix.refetch()} className="mt-1 inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink">
            {t("fixList.error.retry")}
          </button>
        </Banner>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4">{summary ? <BeforeAfter scanId={id} fiat={state.fiat} summary={summary} koinly={koinly.match} /> : <Placeholder heading={t("fixList.beforeAfter.heading")} failed={fix.isError} />}</div>
        <div className="lg:col-span-8">
          {first ? (
            <PricingCoverageSummary coverage={first.coverage} activeReason={state.reason} onReason={setReason} onSpam={openSpam} />
          ) : (
            <Placeholder heading={t("coverage.pricing.heading")} failed={fix.isError} />
          )}
        </div>
      </div>
      <KoinlyPanel scanId={id} match={koinly.match} ready={koinly.file.status === "ready"} loading={koinly.loading} failed={koinly.failed} onRetry={koinly.retry} />
      <section aria-labelledby="fix-title" className="grid gap-4">
        <h2 id="fix-title" className="text-lg font-semibold">
          {summary && summary.events > 0 && summary.before === 0 ? t("fixList.captionAll") : t("fixList.caption")}
        </h2>
        {events.length > 0 ? (
          <p className="max-w-measure text-sm text-ink-muted" data-testid="fix-sort">
            {t("fixList.sort.label")}
          </p>
        ) : null}
        {summary ? <TierFilter summary={summary} tiers={state.tiers} reason={state.reason} onTiers={setTiers} koinly={koinlyFilter} /> : null}
        <p role="status" aria-live="polite" className="text-sm text-ink-muted" data-testid="fix-count">
          {summary ? t("fixList.filter.count", { count: koinlyOnly && koinly.match ? koinly.match.shown : shownCount(summary, state.tiers, state.reason) }) : ""}
        </p>
        {gaps > 0 ? (
          <p className="flex items-center gap-2 rounded-sm border border-warning-line bg-warning-bg px-3 py-2 text-sm" data-testid="fx-missing">
            <span className="text-warning">
              <Icon name="status-warning" />
            </span>
            {t("fixList.error.fxMissing", { fiat: state.fiat.toUpperCase(), count: gaps })}
          </p>
        ) : null}
        {fix.isPending ? <FixRowsLoading /> : null}
        {koinlyOnly && koinly.match ? (
          <KoinlyOnlyRows all={koinly.match.all} keys={koinly.match.keys} refKeys={koinly.match.refKeys} fiat={state.fiat} onOpen={open} />
        ) : first && summary ? (
          <FixListBody marked={koinly.match?.keys} markedRef={koinly.match?.refKeys} events={events} summary={summary} fiat={first?.fiat ?? state.fiat} tiers={state.tiers} reason={state.reason} focusIndex={focusIndex} onOpen={open} onClear={() => setTiers([])} />
        ) : null}
        {fix.hasNextPage && summary && !koinlyOnly ? (
          <p className="text-sm text-ink-muted" data-testid="fix-showing">
            {t("fixList.showing", { shown: events.length, total: shownCount(summary, state.tiers, state.reason) })}
          </p>
        ) : null}
        {fix.hasNextPage && !koinlyOnly ? <MoreButton loading={fix.isFetchingNextPage} onMore={more} /> : null}
        {summary ? <SpamRow id={id} count={first?.coverage?.spamExcluded ?? summary.spam} open={spamOpen} onToggle={toggleSpam} /> : null}
        {summary && summary.events > 0 && summary.before > 0 ? <NextSteps scanId={id} fiat={state.fiat} deadTokens={false} /> : null}
      </section>
      {state.receipt !== null && first ? <ReceiptDrawer scanId={id} legId={state.receipt} fiat={state.fiat} rowTier={rowTier} onClose={close} /> : null}
    </main>
  );
}

function Placeholder({ heading, failed }: { heading: string; failed: boolean }) {
  return (
    <section className="grid gap-2 rounded-md border border-line bg-surface p-4" aria-busy={!failed}>
      <h2 className="text-base font-semibold">{heading}</h2>
      <p className="text-ink-muted">{failed ? t("fixList.loading.notAvailable") : t("fixList.loading.rows")}</p>
    </section>
  );
}
