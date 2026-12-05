"use client";
// RawEventList (scan-progress.md; M2-07 replaces it with the fix list). Time (local + UTC), what happened,
// token movements (shortened token address + amount from raw + decimals, formatted only here) and the
// transaction ID linked to Solscan. Cards below md, a table from md. "Show more" pages by cursor and moves
// focus to the first new row; never infinite scroll.
import { useEffect, useRef } from "react";
import { compactAmount, dateTimeParts, exactAmount, shortenMiddle } from "@/app/lib/format";
import { hasMessage, t } from "@/app/lib/messages";
import { SOL_MINT } from "@/core/ledger/normalise";
import type { EventResponse } from "@/core/scans/api-schemas";

const EXPLORER_TX = "https://solscan.io/tx/";

function kindLabel(kind: string, legs: number): string {
  // The normaliser files a transaction with no token movement as transfer_out; don't call it "Sent".
  if (legs === 0 && kind === "transfer_out") return t("eventKind.noMovement");
  return hasMessage(`eventKind.${kind}`) ? t(`eventKind.${kind}`) : t("eventKind.other", { code: kind });
}

function Legs({ event }: { event: EventResponse }) {
  if (event.legs.length === 0) return <span className="text-ink-muted">{t("scanProgress.events.noTokens")}</span>;
  return (
    <ul className="grid gap-0.5">
      {event.legs.map((leg) => (
        <li key={leg.n} className="flex flex-wrap gap-x-1.5">
          <span className="text-ink-muted">{leg.direction === "in" ? t("scanProgress.events.received") : t("scanProgress.events.sent")}</span>
          {/* Amount and token stay on one line, so each number sits next to its token. */}
          <span className="whitespace-nowrap">
            <span title={exactAmount(leg.rawAmount, leg.decimals)}>{compactAmount(leg.rawAmount, leg.decimals)}</span>{" "}
            {leg.mint === SOL_MINT ? (
              <span title={leg.mint}>SOL</span>
            ) : (
              <span className="font-mono" title={leg.mint}>
                {shortenMiddle(leg.mint)}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Time({ iso }: { iso: string }) {
  const { local, utc } = dateTimeParts(iso);
  return (
    <time dateTime={iso} className="grid">
      <span>{local}</span>
      <span className="text-ink-muted">{utc}</span>
    </time>
  );
}

function TxLink({ signature }: { signature: string }) {
  const shortId = shortenMiddle(signature);
  return (
    <a
      href={`${EXPLORER_TX}${signature}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${t("scanProgress.events.viewTx", { shortId })} ${t("common.newTab")}`}
      className="inline-flex min-h-target items-center font-mono whitespace-nowrap md:min-h-target-dense"
    >
      {shortId}
    </a>
  );
}

const rowKey = (e: EventResponse) => `${e.signature}:${e.ixIndex}`;

export interface RawEventListProps {
  events: EventResponse[];
  /** Index of the first row of the last page appended by "Show more" (focus moves there), or null. */
  focusIndex: number | null;
  done: boolean;
  /** Transactions the scan read (the API's count; the list may hold fewer rows until "Show more"). */
  txRead: number;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
}

export function RawEventList({ events, focusIndex, done, txRead, hasMore, loadingMore, onMore }: RawEventListProps) {
  const tableRows = useRef<Array<HTMLTableRowElement | null>>([]);
  const cards = useRef<Array<HTMLLIElement | null>>([]);
  useEffect(() => {
    if (focusIndex === null) return;
    const candidates = [tableRows.current[focusIndex], cards.current[focusIndex]];
    candidates.find((el) => el && el.offsetParent !== null)?.focus();
  }, [focusIndex]);

  const countLine = done && !hasMore ? t("scanProgress.events.count", { count: events.length }) : t("scanProgress.events.showingOf", { read: txRead, count: events.length });
  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink-muted" data-testid="events-count">
        {countLine}
      </p>
      <ul className="grid gap-3 md:hidden">
        {events.map((e, i) => (
          <li
            key={rowKey(e)}
            ref={(el) => {
              cards.current[i] = el;
            }}
            tabIndex={-1}
            data-testid="event-row"
            className="grid gap-2 rounded-md border border-line bg-surface p-3 text-sm"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{kindLabel(e.kind, e.legs.length)}</span>
              <TxLink signature={e.signature} />
            </div>
            <Time iso={e.blockTime} />
            <Legs event={e} />
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-md border border-line bg-surface md:block">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{t("scanProgress.events.caption")}</caption>
          <thead className="border-b border-line-strong">
            <tr>
              {(["time", "kind", "tokens", "tx"] as const).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-semibold">
                  {t(`scanProgress.events.col.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => (
              <tr
                key={rowKey(e)}
                ref={(el) => {
                  tableRows.current[i] = el;
                }}
                tabIndex={-1}
                data-testid="event-row"
                className="border-b border-line align-top last:border-b-0"
              >
                <td className="px-3 py-2 whitespace-nowrap">
                  <Time iso={e.blockTime} />
                </td>
                <td className="px-3 py-2">{kindLabel(e.kind, e.legs.length)}</td>
                <td className="px-3 py-2">
                  <Legs event={e} />
                </td>
                <td className="px-3 py-1">
                  <TxLink signature={e.signature} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasMore ? (
        <button
          type="button"
          onClick={onMore}
          disabled={loadingMore}
          aria-busy={loadingMore}
          className="inline-flex min-h-target items-center justify-center self-start rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink disabled:opacity-60"
        >
          {loadingMore ? t("scanProgress.events.loadingMore") : t("scanProgress.events.more")}
        </button>
      ) : null}
    </div>
  );
}
