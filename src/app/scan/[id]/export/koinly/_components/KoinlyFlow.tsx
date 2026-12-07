"use client";
// The Koinly guided flow (docs/design/screens/export.md, M3-03): the upload count first, then one numbered step card
// per token (biggest value first), then the force-update step. At lg: steps 8/12 beside a sticky "How Koinly uses
// these files" note 4/12. Koinly behaviour is from docs/evidence/koinly-custom-prices.md.
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import type { KoinlyIndexResponse, ScanStatusResponse } from "@/core/scans/api-schemas";
import { fetchScan, ScanNotFoundError } from "../../../_components/api";
import { CoverageBanner } from "../../../_components/CoverageBanner";
import { fetchKoinlyIndex } from "./koinly-api";
import { TokenStepCard } from "./TokenStepCard";
import { useDone } from "./use-done";

function HowKoinlyUses() {
  return (
    <aside aria-labelledby="koinly-how" className="grid content-start gap-2 rounded-md border border-line bg-surface p-4 text-sm lg:sticky lg:top-4" data-testid="koinly-how">
      <h2 id="koinly-how" className="text-base font-semibold">
        {t("export.koinly.how.title")}
      </h2>
      <p>{t("export.koinly.how.body")}</p>
      <p>{t("export.koinly.how.noDuplicates")}</p>
      <p>{t("export.koinly.how.utcUsd")}</p>
      <p className="text-ink-muted">{t("export.koinly.how.source")}</p>
    </aside>
  );
}

function FinalStep({ n }: { n: number }) {
  return (
    <li className="grid gap-2 rounded-md border border-line-strong bg-surface p-4" data-testid="koinly-final">
      <h3 id="koinly-final" tabIndex={-1} className="text-lg font-semibold outline-none">
        {t("export.koinly.step.title", { n, symbol: t("export.koinly.final.title") })}
      </h3>
      <p className="max-w-measure">{t("export.koinly.final.body")}</p>
      <p className="max-w-measure text-sm text-ink-muted">{t("export.koinly.final.quoteIntro")}</p>
      <blockquote className="max-w-measure border-l-4 border-line-strong pl-3 text-sm italic">“{t("export.koinly.final.quote")}”</blockquote>
    </li>
  );
}

/** Focus the next open step's download, or the final step, after a tick (export.md "Interactions"). */
function focusAfter(n: number) {
  requestAnimationFrame(() => (document.getElementById(`koinly-download-${n + 1}`) ?? document.getElementById("koinly-final"))?.focus());
}

function Steps({ scanId, index }: { scanId: string; index: KoinlyIndexResponse }) {
  const [done, setDone] = useDone(scanId);
  const count = index.tokens.length;
  const doneCount = index.tokens.filter((tk) => done.has(tk.mint)).length;
  return (
    <section aria-labelledby="koinly-count" className="grid content-start gap-4">
      <h2 id="koinly-count" className="text-lg font-semibold" data-testid="koinly-count">
        {t("export.koinly.count", { tokens: count })} {t("export.koinly.order")}
      </h2>
      <p role="status" aria-live="polite" className="text-sm text-ink-muted" data-testid="koinly-progress">
        {doneCount === count ? t("export.koinly.allDone", { tokens: count }) : t("export.koinly.progress", { done: doneCount, tokens: count })}
      </p>
      <ol className="grid gap-3">
        {index.tokens.map((token, i) => (
          <TokenStepCard
            key={token.mint}
            scanId={scanId}
            n={i + 1}
            token={token}
            done={done.has(token.mint)}
            onDone={(value) => {
              setDone(token.mint, value);
              if (value) focusAfter(i + 1);
            }}
          />
        ))}
        <FinalStep n={count + 1} />
      </ol>
    </section>
  );
}

function Notices({ scanId, scan, index }: { scanId: string; scan: ScanStatusResponse; index: KoinlyIndexResponse }) {
  return (
    <>
      {scan.historyCoverage !== "complete" ? (
        <div className="grid gap-2">
          <CoverageBanner scanId={scanId} scan={scan} oldestEventTime={null} />
          <p className="text-sm">{t("export.banner.incomplete")}</p>
        </div>
      ) : null}
      {!index.pricingDone ? <Banner tone="info" role="status" title={t("export.koinly.stillPricing")} testId="koinly-pricing" /> : null}
      {index.excluded > 0 ? (
        <p className="text-sm" data-testid="koinly-excluded">
          {t("export.koinly.excluded", { count: index.excluded })}
        </p>
      ) : null}
    </>
  );
}

function Body({ scanId, scan, index }: { scanId: string; scan: ScanStatusResponse; index: KoinlyIndexResponse }) {
  if (index.tokens.length === 0) {
    const nothing = index.excluded > 0;
    return (
      <div className="grid content-start gap-4 md:max-w-[52rem]">
        <Notices scanId={scanId} scan={scan} index={index} />
        <div className="grid gap-2 rounded-md border border-line bg-surface p-4" data-testid="koinly-empty">
          <p>{nothing ? t("export.empty") : t("export.koinly.empty")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:gap-10">
      <div className="grid content-start gap-4 lg:col-span-8">
        <Notices scanId={scanId} scan={scan} index={index} />
        <Steps scanId={scanId} index={index} />
      </div>
      <div className="lg:col-span-4">
        <HowKoinlyUses />
      </div>
    </div>
  );
}

function Flow({ scanId }: { scanId: string }) {
  const scan = useQuery({ queryKey: ["scan", scanId], queryFn: () => fetchScan(scanId), retry: (n, e) => !(e instanceof ScanNotFoundError) && n < 2 });
  const index = useQuery({ queryKey: ["koinly", scanId], queryFn: () => fetchKoinlyIndex(scanId), enabled: scan.isSuccess });
  const failed = scan.isError || index.isError;
  const notFound = scan.error instanceof ScanNotFoundError;
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8">
      <header className="grid gap-1 md:max-w-[52rem]">
        {notFound ? null : (
          <p className="text-sm">
            <Link href={`/scan/${scanId}`}>{t("export.back")}</Link>
          </p>
        )}
        <h1 className="font-serif text-2xl lg:text-3xl">{t("export.title")}</h1>
        <p className="text-ink-muted">
          {t("export.tool.koinly")}: {t("export.tool.koinlyDesc")}
        </p>
      </header>
      {notFound ? (
        <Banner tone="error" role="alert" title={t("scanProgress.error.notFound")} testId="koinly-not-found">
          <Link href="/">{t("common.backToStart")}</Link>
        </Banner>
      ) : failed ? (
        <Banner tone="error" role="alert" title={t("export.error.load")} testId="koinly-error">
          <p className="text-sm">{t("export.error.hint")}</p>
          <button type="button" onClick={() => void (scan.isError ? scan.refetch() : index.refetch())} className="mt-1 inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink">
            {t("export.error.retry")}
          </button>
        </Banner>
      ) : scan.data && index.data ? (
        <Body scanId={scanId} scan={scan.data} index={index.data} />
      ) : (
        <p role="status" aria-busy="true" className="text-ink-muted" data-testid="koinly-loading">
          {t("export.koinly.loading")}
        </p>
      )}
    </main>
  );
}

export function KoinlyFlow({ scanId }: { scanId: string }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={client}>
      <Flow scanId={scanId} />
    </QueryClientProvider>
  );
}
