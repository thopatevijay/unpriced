"use client";
// `TokenStepCard` (export.md): one token's upload step. Number, symbol and contract address (copy), rows and value
// at stake, the download, the exact Koinly path, what to search for in Koinly and the address to match, and a "Done"
// tick kept in local storage. A ticked card collapses to one line.
import { useEffect, useRef, useState } from "react";
import { Address } from "@/app/_components/Address";
import { Icon } from "@/app/_components/Icon";
import { formatMoney, shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import { sanitiseSymbol } from "@/core/ledger/symbol";
import type { KoinlyIndexResponse } from "@/core/scans/api-schemas";
import { koinlyCsvHref } from "./koinly-api";

type Token = KoinlyIndexResponse["tokens"][number];

/** The sanitised symbol, or "Token 5EAsWQ…3Lpump" (README §9: first 6 … last 6; BL-01 7480212884 item 3). */
export const tokenLabel = (token: Pick<Token, "mint" | "symbol">): string =>
  sanitiseSymbol(token.symbol) ?? t("export.koinly.step.unknownSymbol", { short: shortenMiddle(token.mint) });

/**
 * The address as Koinly's Custom prices Currency search lists it under each result: first 6 … last 6, lower case
 * (`J32A3d…2Jpump` → `j32a3d…2jpump`; measured in Koinly 2026-12-08, BL-01 7517498793). Koinly's search matches the
 * symbol or name, never the address, so this is what the user checks by eye.
 */
export const koinlyAddress = (mint: string): string => shortenMiddle(mint).toLowerCase();

/** What to type in Koinly's Currency search: the sanitised symbol, or null when the scan has none for this mint. */
export const koinlySearchTerm = (token: Pick<Token, "symbol">): string | null => sanitiseSymbol(token.symbol);

function DownloadButton({ href, fileName, id }: { href: string; fileName: string; id: string }) {
  const [downloaded, setDownloaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function onClick() {
    setDownloaded(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDownloaded(false), 3000);
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <a
        id={id}
        href={href}
        download={fileName}
        onClick={onClick}
        className="inline-flex min-h-target items-center justify-center gap-2 rounded-sm bg-primary px-5 font-semibold text-on-primary no-underline hover:bg-primary-hover"
        data-testid="koinly-download"
      >
        {downloaded ? <Icon name="status-success" /> : null}
        {downloaded ? t("export.downloaded") : t("export.koinly.step.download")}
      </a>
      <a href="https://www.coingecko.com/en/api" className="text-sm text-ink-muted underline underline-offset-2 hover:text-ink">
        {t("attribution.text")}
      </a>
      <p role="status" aria-live="polite" className="w-full text-sm text-ink-muted empty:hidden">
        {downloaded ? t("export.koinly.step.next") : ""}
      </p>
    </div>
  );
}

function DoneBox({ token, done, onDone }: { token: Token; done: boolean; onDone: (done: boolean) => void }) {
  return (
    <label className="inline-flex min-h-target cursor-pointer items-center gap-2 font-semibold">
      <input type="checkbox" checked={done} onChange={(e) => onDone(e.target.checked)} className="size-5 accent-[var(--primary)]" aria-label={t("export.koinly.step.doneLabel", { symbol: tokenLabel(token) })} />
      {t("export.koinly.step.done")}
    </label>
  );
}

/** The Koinly steps for one file: where to import, what to search, which result to pick, currency and time zone. */
function KoinlyInstructions({ token }: { token: Token }) {
  const term = koinlySearchTerm(token);
  return (
    <ol className="grid max-w-measure list-decimal gap-2 pl-5 text-sm">
      <li>{t("export.koinly.step.path")}</li>
      <li data-testid="koinly-search">
        {term === null ? t("export.koinly.step.searchUnknown") : (
          <>
            {t("export.koinly.step.search")} <strong className="font-mono">{term}</strong>
          </>
        )}
      </li>
      <li data-testid="koinly-match">
        {t("export.koinly.step.match")} <strong className="whitespace-nowrap font-mono">{koinlyAddress(token.mint)}</strong>
        <span className="block text-ink-muted">{t("export.koinly.step.matchHint")}</span>
      </li>
      <li>{t("export.koinly.step.currency")}</li>
    </ol>
  );
}

interface CardProps {
  scanId: string;
  n: number;
  token: Token;
  done: boolean;
  onDone: (done: boolean) => void;
}

export function TokenStepCard({ scanId, n, token, done, onDone }: CardProps) {
  const title = t("export.koinly.step.title", { n, symbol: tokenLabel(token) });
  if (done) {
    return (
      <li className="grid gap-1 rounded-md border border-line bg-surface px-4 py-2 md:flex md:items-center md:justify-between md:gap-2" data-testid="koinly-step" data-done="true">
        <h3 className="flex items-center gap-2 text-base font-semibold text-ink-muted">
          <span className="text-success">
            <Icon name="status-success" />
          </span>
          {title}
        </h3>
        <DoneBox token={token} done onDone={onDone} />
      </li>
    );
  }
  return (
    <li className="grid gap-3 rounded-md border border-line bg-surface p-4" data-testid="koinly-step" data-done="false">
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
        {t("export.koinly.step.address")} <Address value={token.mint} copyLabel={t("export.koinly.step.copyMint")} display={token.mint} />
      </p>
      <p className="text-sm">
        {t("export.koinly.step.rows", { rows: token.rows })} · {t("export.koinly.step.value", { value: formatMoney(token.valueUsd, "usd") })}
        {token.needsReview > 0 ? ` · ${t("export.koinly.step.review", { count: token.needsReview })}` : ""}
      </p>
      <DownloadButton href={koinlyCsvHref(scanId, token.mint)} fileName={token.fileName} id={`koinly-download-${n}`} />
      <KoinlyInstructions token={token} />
      <DoneBox token={token} done={false} onDone={onDone} />
    </li>
  );
}
