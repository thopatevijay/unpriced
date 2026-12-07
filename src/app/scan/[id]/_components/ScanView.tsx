"use client";
// The scan page (docs/design/screens/scan-progress.md): polls GET /api/scans/:id per ADR 0010 and lists
// the raw events while the scan runs; once it is terminal, the fix list replaces it (M2-07, FixPage). Layout: one column at 375; panel above the table at md; at lg a sticky 4/12 panel beside
// the 8/12 event list.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Link from "next/link";
import { Suspense, useState } from "react";
import { Address } from "@/app/_components/Address";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import { useHidden, useOnline } from "@/app/lib/use-browser";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";
import { CoverageBanner } from "./CoverageBanner";
import { EventsSection } from "./EventsSection";
import { FixPage } from "./FixPage";
import { ProgressPanel, ProgressPanelLoading, StateLine, type PanelStatus } from "./ProgressPanel";
import { ScanFailed } from "./ScanFailed";
import { useScanStatus } from "./use-scan";
import { isEmptyWallet } from "./view-model";

function statusLine(
  scan: ScanStatusResponse,
  o: { hidden: boolean; online: boolean; unreachable: boolean; nextPollMs: number | false; updatedAt: number; now: number },
): PanelStatus {
  const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
  if (!o.online) return { line: t("scanProgress.offline"), lineTestId: "scan-offline" };
  if (o.nextPollMs === false) return { line: "", lineTestId: "scan-updated" };
  if (o.hidden) return { line: t("scanProgress.hidden"), lineTestId: "scan-hidden" };
  const untilNext = o.updatedAt + o.nextPollMs - o.now;
  if (o.unreachable) return { line: t("scanProgress.error.unreachable", { seconds: seconds(untilNext) }), lineTestId: "scan-unreachable" };
  if (scan.status === "waiting_for_data") return { line: t("scanProgress.waiting.retry", { seconds: seconds(untilNext) }), lineTestId: "scan-waiting" };
  return { line: t("scanProgress.updated", { seconds: Math.max(0, Math.floor((o.now - o.updatedAt) / 1000)) }), lineTestId: "scan-updated" };
}

function NotFound() {
  return (
    <main className="mx-auto grid max-w-content gap-4 px-4 pt-8">
      <h1 className="font-serif text-2xl lg:text-3xl">{t("scanProgress.titleNotFound")}</h1>
      <Banner tone="error" role="alert" title={t("scanProgress.error.notFound")} testId="scan-not-found">
        <Link href="/">{t("common.backToStart")}</Link>
      </Banner>
    </main>
  );
}

function Scan({ id }: { id: string }) {
  const { query, nextPollMs, notFound, now } = useScanStatus(id);
  const hidden = useHidden();
  const online = useOnline();
  const [oldest, setOldest] = useState<string | null>(null);
  if (notFound) return <NotFound />;
  const scan = query.data;
  const empty = scan ? isEmptyWallet(scan) : false;
  const terminal = scan?.status === "complete" || scan?.status === "partial" || scan?.status === "failed";
  if (scan && terminal && !empty) return <FixPage id={id} scan={scan} />;
  const status = scan
    ? statusLine(scan, { hidden, online, unreachable: query.isError, nextPollMs, updatedAt: query.dataUpdatedAt || query.errorUpdatedAt, now })
    : null;
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 lg:grid-cols-12 lg:gap-10">
      <div className="grid content-start gap-5 md:max-w-[52rem] lg:sticky lg:top-4 lg:col-span-4 lg:self-start">
        <div className="grid gap-2">
          <h1 className="font-serif text-2xl lg:text-3xl">{terminal ? t("scanProgress.titleDone") : t("scanProgress.title")}</h1>
          {scan ? (
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
              {t("scanProgress.wallet")} <Address value={scan.wallet} copyLabel={t("common.copyWallet")} />
            </p>
          ) : null}
        </div>
        {scan?.status === "failed" ? <ScanFailed wallet={scan.wallet} read={scan.counters.txRead} total={scan.counters.txTotal} /> : null}
        {scan && empty ? (
          <StateLine status={scan.status} />
        ) : scan && status ? (
          <ProgressPanel scan={scan} status={status} />
        ) : (
          <ProgressPanelLoading />
        )}
        {scan && !empty ? <CoverageBanner scanId={id} scan={scan} oldestEventTime={oldest} /> : null}
      </div>
      <div className="grid content-start gap-4 lg:col-span-8">
        {!scan ? (
          <section aria-labelledby="events-title" className="grid gap-3">
            <h2 id="events-title" className="text-lg font-semibold">
              {t("scanProgress.events.title")}
            </h2>
            <p className="text-ink-muted">{t("scanProgress.loading")}</p>
          </section>
        ) : empty ? (
          <div className="grid gap-2 rounded-md border border-line bg-surface p-4" data-testid="scan-empty">
            <p>{t("scanProgress.empty.noTransactions")}</p>
            <Link href="/">{t("common.backToStart")}</Link>
          </div>
        ) : (
          <EventsSection id={id} scan={scan} onOldest={setOldest} />
        )}
      </div>
    </main>
  );
}

export function ScanView({ id }: { id: string }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 0 } } }));
  return (
    <QueryClientProvider client={client}>
      <Suspense>
        <Scan id={id} />
      </Suspense>
    </QueryClientProvider>
  );
}
