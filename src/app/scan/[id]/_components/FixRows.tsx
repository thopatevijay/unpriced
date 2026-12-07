"use client";
// FixRow (fix-list.md): a table row from 768 px, a card below it; only one of the two is displayed. Each row:
// token (sanitised symbol or shortened token address, address on a second line), what happened in words with
// the time in the viewer's zone, the value in the chosen currency, the evidence badge, and the receipt button.
// The row itself is not a tab stop; the receipt button is.
import { useEffect, useRef } from "react";
import { Icon } from "@/app/_components/Icon";
import { dateTimeParts, formatMoney, shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import { sanitiseSymbol } from "@/core/ledger/symbol";
import type { Fiat } from "@/core/pricing/currencies";
import type { EventResponse } from "@/core/scans/api-schemas";
import { primaryOf, rowWhat, tokenLabel } from "./fix-view";
import { ReasonChip, TierBadge } from "./TierBadge";

export interface RowsProps {
  events: EventResponse[];
  fiat: Fiat;
  /** Index of the first row appended by "Show 50 more" (focus moves there), or null. */
  focusIndex: number | null;
  onOpen: (legId: number) => void;
  /** Spam rows: no value, no evidence, no receipt. */
  spam?: boolean;
  /** `signature:ixIndex` of the events a Koinly row matched (M3-05): marked "In your Koinly file". */
  marked?: ReadonlySet<string>;
  /** Marked events a Koinly row matched only by their SOL/USDC/USDT side. */
  markedRef?: ReadonlySet<string>;
}

const rowKey = (e: EventResponse) => `${e.signature}:${e.ixIndex}`;

function Token({ e }: { e: EventResponse }) {
  const leg = primaryOf(e);
  if (!leg) return <span className="text-ink-muted">{t("eventKind.noMovement")}</span>;
  return (
    <span className="grid min-w-36 whitespace-nowrap" title={leg.mint}>
      <span className="max-w-48 truncate font-semibold">{tokenLabel(leg)}</span>
      {sanitiseSymbol(leg.symbol) ? (
        <span className="font-mono text-xs text-ink-muted">
          {shortenMiddle(leg.mint)}
        </span>
      ) : null}
    </span>
  );
}

function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} className="block text-ink-muted">
      {dateTimeParts(iso).local}
    </time>
  );
}

/**
 * The value cell: the value of the movement the row describes (its main token movement; owner decision 3 on #24),
 * in the chosen currency; USD (labelled) when the hour has no rate; "—" with hidden "no price".
 */
export function Value({ e, fiat }: { e: EventResponse; fiat: Fiat }) {
  const leg = primaryOf(e);
  const usd = leg?.usdValue ?? null;
  if (e.tier === "needs_review" || usd === null) {
    return (
      <span>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t("fixList.row.noPrice")}</span>
      </span>
    );
  }
  if (leg?.fiatValue) return <span>{formatMoney(leg.fiatValue, fiat)}</span>;
  return (
    <span data-fx-gap="true">
      {formatMoney(usd, "usd")} <abbr title={t("fixList.row.inUsd")} className="text-xs text-ink-muted no-underline">USD</abbr>
    </span>
  );
}

/** The M3-05 mark on a row a Koinly row matched: an icon and words, never colour alone. */
function KoinlyMark({ reference }: { reference: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-line-strong px-1.5 text-xs font-semibold text-ink" data-testid="koinly-mark">
      <Icon name="status-success" />
      {reference ? t("koinlyFile.markReference") : t("koinlyFile.mark")}
    </span>
  );
}

function Evidence({ e, marked, reference = false }: { e: EventResponse; marked: boolean; reference?: boolean }) {
  if (!e.tier) return marked ? <KoinlyMark reference={reference} /> : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <TierBadge tier={e.tier} testId="tier-badge" />
      {e.tier === "needs_review" && e.reason ? <ReasonChip reason={e.reason} /> : null}
      {marked ? <KoinlyMark reference={reference} /> : null}
    </span>
  );
}

function ReceiptButton({ e, onOpen }: { e: EventResponse; onOpen: (legId: number) => void }) {
  const leg = primaryOf(e);
  if (!leg) return null;
  const what = `${rowWhat(e)}, ${dateTimeParts(e.blockTime).local}`;
  const review = e.tier === "needs_review" || !e.tier;
  return (
    <button
      type="button"
      data-receipt-leg={leg.id}
      onClick={() => onOpen(leg.id)}
      aria-label={review ? t("fixList.row.detailsFor", { what }) : t("fixList.row.receiptFor", { what })}
      className="inline-flex min-h-target items-center justify-center rounded-sm border border-line-strong bg-secondary px-3 text-sm font-semibold text-ink md:min-h-target-dense"
    >
      {review ? t("fixList.row.details") : t("fixList.row.receipt")}
    </button>
  );
}

function useFocusRow(focusIndex: number | null) {
  const rows = useRef<Array<HTMLElement | null>>([]);
  const cards = useRef<Array<HTMLElement | null>>([]);
  useEffect(() => {
    if (focusIndex === null) return;
    [rows.current[focusIndex], cards.current[focusIndex]].find((el) => el && el.offsetParent !== null)?.focus();
  }, [focusIndex]);
  return { rows, cards };
}

export function FixRows({ events, fiat, focusIndex, onOpen, spam = false, marked, markedRef }: RowsProps) {
  const { rows, cards } = useFocusRow(focusIndex);
  const isMarked = (e: EventResponse) => marked?.has(rowKey(e)) ?? false;
  const caption = spam ? t("fixList.spam.caption") : t("fixList.caption");
  return (
    <>
      <ul className="grid rounded-md border border-line bg-surface md:hidden" aria-label={caption}>
        {events.map((e, i) => (
          <li
            key={rowKey(e)}
            ref={(el) => {
              cards.current[i] = el;
            }}
            tabIndex={-1}
            data-testid={spam ? "spam-row" : "fix-row"}
            data-event={rowKey(e)}
            data-koinly={isMarked(e) || undefined}
            className={`grid gap-2 border-t border-line p-4 text-sm first:border-t-0 ${isMarked(e) ? "border-l-4 border-l-ink" : ""}`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <Token e={e} />
              {spam ? null : (
                <span className="font-semibold whitespace-nowrap">
                  <Value e={e} fiat={fiat} />
                </span>
              )}
            </div>
            <span>
              {rowWhat(e)}
              <When iso={e.blockTime} />
            </span>
            {spam ? <span className="text-ink-muted">{t("fixList.spam.label")}</span> : <Evidence e={e} marked={isMarked(e)} reference={markedRef?.has(rowKey(e)) ?? false} />}
            {spam ? null : (
              <span>
                <ReceiptButton e={e} onOpen={onOpen} />
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-md border border-line bg-surface md:block">
        <table className={`w-full border-collapse text-left text-sm ${spam ? "" : "lg:table-fixed"}`}>
          <caption className="sr-only">{caption}</caption>
          {/* From lg, fixed column widths so the reason groups' tables line up with each other. */}
          {spam ? null : (
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-[32%]" />
              <col className="w-[14%]" />
              <col className="w-[18%]" />
              <col className="w-[14%]" />
            </colgroup>
          )}
          <thead className="border-b border-line-strong text-ink-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">
                {t("fixList.col.token")}
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                {t("fixList.col.what")}
              </th>
              {spam ? null : (
                <>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    {t("fixList.col.value", { fiat: fiat.toUpperCase() })}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t("fixList.col.evidence")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    <span className="sr-only">{t("fixList.col.receipt")}</span>
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => (
              <tr
                key={rowKey(e)}
                ref={(el) => {
                  rows.current[i] = el;
                }}
                tabIndex={-1}
                data-testid={spam ? "spam-row" : "fix-row"}
                data-event={rowKey(e)}
                data-koinly={isMarked(e) || undefined}
                className={`border-b border-line align-middle last:border-b-0 ${isMarked(e) ? "bg-sunken" : ""}`}
              >
                <td className="px-3 py-2">
                  <Token e={e} />
                </td>
                <td className="px-3 py-2">
                  {rowWhat(e)}
                  <When iso={e.blockTime} />
                </td>
                {spam ? null : (
                  <>
                    <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                      <Value e={e} fiat={fiat} />
                    </td>
                    <td className="px-3 py-2">
                      <Evidence e={e} marked={isMarked(e)} reference={markedRef?.has(rowKey(e)) ?? false} />
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <ReceiptButton e={e} onOpen={onOpen} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Five placeholder rows while the first page loads (fix-list.md, loading). */
export function FixRowsLoading() {
  return (
    <ul className="grid rounded-md border border-line bg-surface" aria-busy="true" data-testid="fix-loading">
      {[0, 1, 2, 3, 4].map((i) => (
        <li key={i} className="border-t border-line px-4 py-3 text-sm text-ink-muted first:border-t-0">
          {t("fixList.loading.rows")}
        </li>
      ))}
    </ul>
  );
}
