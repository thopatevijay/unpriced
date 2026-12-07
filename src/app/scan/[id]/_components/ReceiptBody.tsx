"use client";
// The receipt's sections (receipt-drawer.md): your transaction, the reference price with the value under a double
// rule, why this evidence, the CoinGecko record(s) behind the number and the public links. Rows follow the tier
// table of the spec. Every value is from the API: the user's own amounts, the stored price and its receipt.
import type { ReactNode } from "react";
import { Address } from "@/app/_components/Address";
import { exactAmount, formatMoney, formatUnitPrice, receiptTime, shortenMiddle, significant } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import { displaySymbol } from "@/core/ledger/symbol";
import type { Fiat } from "@/core/pricing/currencies";
import { NO_MARKET_LABEL } from "@/core/pricing/inactive-source";
import { div, parseDecimal, rational, toDecimal } from "@/core/pricing/rational";
import { SOL_MINT } from "@/core/pricing/reference-assets";
import type { EventResponse, LegReceipt, LegResponse, PriceReceiptResponse } from "@/core/scans/api-schemas";
import { FxLabel } from "./CurrencySwitch";
import { exactWithSymbol, fractionToDecimal, reasonText, receiptHeadline, swapSides, tokenLabel } from "./fix-view";
import { ExternalLink, PricedText, Row, Rows, Section } from "./receipt-parts";
import { poolChoiceText, poolRejectText } from "./pool-reasons";
import { ReceiptSources } from "./ReceiptSources";
import { ReasonChip, TierBadge } from "./TierBadge";

function YourTransaction({ event, leg, explorer }: { event: EventResponse; leg: LegResponse; explorer: string | undefined }) {
  const s = swapSides(event);
  return (
    <Section id="r-tx" heading={t("receipt.section.yourTransaction.heading")}>
      <p className="text-lg font-semibold">{receiptHeadline(event, leg)}</p>
      <Rows>
        {s ? (
          <>
            <Row label={t("receipt.row.sold")}>{exactWithSymbol(s.out)}</Row>
            <Row label={t("receipt.row.received")}>{exactWithSymbol(s.in)}</Row>
          </>
        ) : (
          <Row label={leg.direction === "in" ? t("receipt.row.received") : t("receipt.row.sent")}>{exactWithSymbol(leg)}</Row>
        )}
        {s && leg.role !== "trade" ? <Row label={t("receipt.row.pricedToken")}>{exactWithSymbol(leg)}</Row> : null}
        <Row label={t("receipt.row.time")}>
          <time dateTime={event.blockTime}>{receiptTime(event.blockTime)}</time>
        </Row>
        <Row label={t("receipt.row.txId")}>
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
            <Address value={event.signature} copyLabel={t("receipt.copy.txId")} />
            {explorer ? <ExternalLink href={explorer}>{t("receipt.link.explorer")}</ExternalLink> : null}
          </span>
        </Row>
        <Row label={t("receipt.row.tokenAddress")}>
          <Address value={leg.mint} display={leg.mint} copyLabel={t("receipt.copy.tokenAddress")} />
        </Row>
      </Rows>
    </Section>
  );
}

const usd = (v: string) => formatUnitPrice(v, "usd");

function timeframeWord(tf: string): string {
  const unit = tf.split(":")[0] ?? tf;
  return ["second", "minute", "hour", "day"].includes(unit) ? t(`receipt.timeframe.${unit}`) : tf;
}

const nameOf = (mint: string): string => displaySymbol(mint) ?? shortenMiddle(mint);

/**
 * implied_fill (spec: "which token was priced first and how, as a nested line; the exact swap ratio"): the side
 * priced first with its own source, the exact ratio, and which side the ratio priced, whichever leg is open.
 */
function ImpliedRows({ d, implied, leg }: { d: PriceReceiptResponse; implied: NonNullable<PriceReceiptResponse["implied"]>; leg: LegResponse }) {
  const first = nameOf(implied.pricedFirstMint);
  const other = nameOf(implied.otherMint);
  const swapRate = fractionToDecimal(implied.ratio);
  const m = /^(\d+)\/(\d+)$/.exec(implied.ratio);
  // The other side's USD per whole token: the first side's sourced USD ÷ (other per first), exact.
  const otherUsd = m && m[1] !== "0" ? toDecimal(div(parseDecimal(d.sourceUsd), rational(BigInt(m[1]!), BigInt(m[2]!))), 30) : null;
  return (
    <>
      <Row label={t("receipt.row.pricedFirst")}>
        <span className="grid justify-items-end">
          <span>{t("receipt.row.pricedFirstAt", { symbol: first, price: usd(d.sourceUsd) })}</span>
          {implied.pricedFirstTier ? (
            <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm text-ink-muted" data-testid="priced-first-tier">
              <TierBadge tier={implied.pricedFirstTier} />
              <span>{t("receipt.row.pricedFirstHow", { source: t(`receipt.source.${d.source}`) })}</span>
            </span>
          ) : (
            <span className="text-sm text-ink-muted">{t("receipt.row.pricedFirstHow", { source: t(`receipt.source.${d.source}`) })}</span>
          )}
        </span>
      </Row>
      {swapRate ? <Row label={t("receipt.row.ratio")}>{t("receipt.row.ratioValue", { rate: significant(swapRate, 10), other, first })}</Row> : null}
      {otherUsd ? (
        <Row label={t("receipt.row.pricedByRatio")}>
          {t(leg.n === implied.otherLeg ? "receipt.row.pricedByRatioThis" : "receipt.row.pricedByRatioOther", { symbol: other, price: usd(otherUsd) })}
        </Row>
      ) : null}
    </>
  );
}

/** Tier-specific rows of the reference section (spec table "Reference section shows"). */
function TierRows({ d, leg }: { d: PriceReceiptResponse; leg: LegResponse }) {
  const sourceSymbol = displaySymbol(d.sourceMint) ?? shortenMiddle(d.sourceMint);
  const rate = d.ratio ? fractionToDecimal(d.ratio) : null;
  const rows: ReactNode[] = [];
  if (d.tier === "implied_fill" && d.implied) {
    rows.push(<ImpliedRows key="implied" d={d} implied={d.implied} leg={leg} />);
  } else if (d.tier === "implied_fill") {
    rows.push(
      <Row key="first" label={t("receipt.row.pricedFirst")}>
        {t("receipt.row.pricedFirstValue", { symbol: sourceSymbol, price: usd(d.sourceUsd), source: t(`receipt.source.${d.source}`) })}
      </Row>,
    );
    if (rate) rows.push(<Row key="ratio" label={t("receipt.row.ratio")}>{t("receipt.row.rateValue", { rate: significant(rate, 10), symbol: sourceSymbol, unit: tokenLabel(leg) })}</Row>);
  } else if (d.tier === "stable_reference" && d.coinPrice) {
    rows.push(<Row key="coin" label={t("receipt.row.coinPrice", { symbol: sourceSymbol })}><PricedText value={d.sourceUsd} fiat="usd" render={(p) => p} /></Row>);
    rows.push(<Row key="point" label={t("receipt.row.pointTime")}><time dateTime={d.coinPrice.pointAt}>{receiptTime(d.coinPrice.pointAt)}</time></Row>);
  } else if (d.tier === "inactive_source" && d.inactive) {
    rows.push(<Row key="last" label={t("receipt.row.lastTrade")}><time dateTime={d.inactive.lastTradeAt}>{receiptTime(d.inactive.lastTradeAt)}</time></Row>);
    const lastPrice = d.label === NO_MARKET_LABEL ? t("receipt.inactive.noMarket", { price: usd(d.inactive.staleUsd) }) : `${t("receipt.inactive.lastPrice", { days: d.inactive.daysBefore })}: ${usd(d.inactive.staleUsd)}`;
    rows.push(<Row key="label" label={t("receipt.row.referencePrice", { symbol: tokenLabel(leg) })}>{lastPrice}</Row>);
    if (d.inactive.totalReserveUsd !== null) rows.push(<Row key="res" label={t("receipt.row.reserve")}>{formatMoney(d.inactive.totalReserveUsd, "usd")}</Row>);
  } else if (d.pricedFrom !== leg.n || d.tier === "candle" || d.tier === "same_block" || d.tier === "own_fill_candle_ref") {
    rows.push(<Row key="ref" label={t("receipt.row.referencePrice", { symbol: sourceSymbol })}><PricedText value={d.sourceUsd} fiat="usd" render={(p) => p} /></Row>);
    if (rate) rows.push(<Row key="rate" label={t("receipt.row.rate")}>{t("receipt.row.rateValue", { rate: significant(rate, 4), symbol: sourceSymbol, unit: tokenLabel(leg) })}</Row>);
  }
  if (d.candle) {
    rows.push(<Row key="tf" label={t("receipt.row.timeframe")}>{timeframeWord(d.candle.timeframe)}</Row>);
    rows.push(<Row key="ct" label={t("receipt.row.candleTime")}><time dateTime={d.candle.ts}>{receiptTime(d.candle.ts)}</time></Row>);
  }
  if (d.sameBlock) {
    rows.push(<Row key="m" label={t("receipt.row.match")}>{d.sameBlock.match === "same_slot" ? t("receipt.row.matchSameSlot") : t("receipt.row.matchNearest")}</Row>);
    rows.push(<Row key="n" label={t("receipt.row.tradesUsed")}>{d.sameBlock.tradeIds.length}</Row>);
  }
  if (d.bound) rows.push(<Row key="b" label={t("receipt.row.bound")}>{t("receipt.row.boundValue", { pct: significant(String(Number(d.bound.relative) * 100), 3), status: d.bound.status })}</Row>);
  return <>{rows}</>;
}

/** Value under the double rule, in the chosen currency; USD under it when converted, or instead of it with no rate. */
function Total({ leg, fiat }: { leg: LegResponse; fiat: Fiat }) {
  if (leg.usdValue === null) return null;
  const converted = fiat !== "usd" && leg.fiatValue !== null;
  return (
    <div className="grid gap-1 border-t-[3px] border-double border-ink pt-2" data-testid="receipt-total">
      <dl className="flex items-baseline justify-between gap-3">
        <dt>{t("receipt.row.value")}</dt>
        <dd className="text-xl font-bold">{leg.fiatValue !== null ? formatMoney(leg.fiatValue, fiat) : formatMoney(leg.usdValue, "usd")}</dd>
      </dl>
      {converted ? (
        <p className="flex flex-wrap items-center justify-end gap-x-3 text-sm text-ink-muted">
          <span>{t("receipt.row.usdValue", { usd: formatMoney(leg.usdValue, "usd") })}</span>
          <FxLabel fiat={fiat} />
        </p>
      ) : null}
      {fiat !== "usd" && leg.fiatValue === null ? <p className="text-right text-sm text-ink-muted">{t("receipt.note.fxGap", { fiat: fiat.toUpperCase() })}</p> : null}
    </div>
  );
}

const TRANSFER_FEE = /^transfer fee withheld: (\d+)$/;

function Notes({ notes, leg }: { notes: string[]; leg: LegResponse }) {
  if (notes.length === 0 && leg.uiMultiplier === null) return null;
  return (
    <ul className="grid gap-1 text-sm">
      {notes.map((n) => {
        const fee = TRANSFER_FEE.exec(n);
        return <li key={n}>{fee?.[1] ? t("receipt.note.transferFee", { fee: exactAmount(fee[1], leg.decimals) }) : n}</li>;
      })}
      {leg.uiMultiplier !== null ? <li>{t("receipt.note.scaled")}</li> : null}
    </ul>
  );
}

function referenceHeading(d: PriceReceiptResponse): string {
  if (d.tier === "stable_reference") return t("receipt.section.reference.headingCoin");
  const unit = d.candle?.timeframe.split(":")[0];
  if (unit === "minute") return t("receipt.section.reference.headingMinute");
  if (unit === "hour") return t("receipt.section.reference.headingHour");
  if (unit === "day") return t("receipt.section.reference.headingDay");
  if (unit === "second" || d.tier === "own_fill") return t("receipt.section.reference.heading");
  return t("receipt.section.reference.headingPrice");
}

function Reference({ d, leg, fiat }: { d: PriceReceiptResponse; leg: LegResponse; fiat: Fiat }) {
  return (
    <Section id="r-ref" heading={referenceHeading(d)}>
      <Rows>
        <TierRows d={d} leg={leg} />
        <Row label={t("receipt.row.unitPrice")}><PricedText value={leg.price?.usdUnitPrice ?? "0"} fiat="usd" render={(price) => t("receipt.row.unitPriceValue", { price, unit: tokenLabel(leg) })} /></Row>
      </Rows>
      <Total leg={leg} fiat={fiat} />
      <Notes notes={d.notes} leg={leg} />
    </Section>
  );
}

/** The chosen pool's reason in plain words, and the other pools checked with why each was not used. */
function PoolChoice({ choice }: { choice: NonNullable<PriceReceiptResponse["poolChoice"]> }) {
  return (
    <>
      <p data-testid="receipt-pool-choice">
        {t("receipt.row.poolChoice")}: {poolChoiceText(choice.reason)}.
      </p>
      {choice.rejected.length > 0 ? (
        <details>
          <summary className="inline-flex min-h-target cursor-pointer items-center text-link underline underline-offset-2 md:min-h-target-dense">
            {t("receipt.row.otherPools", { count: choice.rejected.length })}
          </summary>
          <ul className="grid gap-1 pt-1">
            {choice.rejected.map((r) => (
              <li key={r.pool} className="flex flex-wrap items-center gap-x-2">
                <Address value={r.pool} copyLabel={t("receipt.copy.pool")} />
                <span className="text-ink-muted">{poolRejectText(r.reason)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function inactiveExplain(d: PriceReceiptResponse | null, days: number | undefined): string {
  const rule = d?.inactive?.deadRule;
  if (d?.label === NO_MARKET_LABEL && (rule === "reserve_below_100" || rule === "no_trade_30d")) return t("tier.inactive_source.explainNoMarket", { rule: t(`tier.inactive_source.rule.${rule}`) });
  return days === undefined ? t("tier.inactive_source.explainNoDays") : t("tier.inactive_source.explain", { days });
}

/** Tiers with their own wording when they priced the first side of a swap whose other side follows from the ratio. */
const PRICED_FIRST_EXPLAIN = new Set(["own_fill", "candle", "same_block"]);

function tierExplain(d: PriceReceiptResponse | null, tier: string): string {
  if (tier === "inactive_source") return inactiveExplain(d, d?.inactive?.daysBefore);
  if (d?.role === "liquid" && PRICED_FIRST_EXPLAIN.has(tier)) return t(`tier.${tier}.explainPricedFirst`);
  return t(`tier.${tier}.explain`);
}

function Why({ d, leg, event }: { d: PriceReceiptResponse | null; leg: LegResponse; event: EventResponse }) {
  const tier = leg.price?.tier ?? "needs_review";
  // The side priced first of a swap (owner decision 2 on #24): its own tier, and a line naming the side the ratio priced.
  const other = d?.role === "liquid" && tier !== "implied_fill" ? event.legs.find((l) => l.role === "trade" && l.n !== leg.n) : undefined;
  return (
    <Section id="r-why" heading={t("receipt.section.why.heading")}>
      <div className="grid justify-items-start gap-2 rounded-sm bg-sunken p-3 text-sm">
        <TierBadge tier={tier} />
        <p>{tierExplain(d, tier)}</p>
        {other ? <p data-testid="priced-first-then">{t("receipt.why.pricedFirstThen", { symbol: tokenLabel(other) })}</p> : null}
        {d?.poolChoice ? <PoolChoice choice={d.poolChoice} /> : null}
      </div>
    </Section>
  );
}

function NeedsReview({ leg, swapLeg }: { leg: LegResponse; swapLeg: boolean }) {
  const reason = leg.price?.reason ?? "unknown";
  return (
    <Section id="r-ref" heading={t("receipt.section.why.heading")}>
      <div className="grid justify-items-start gap-2 rounded-sm bg-sunken p-3 text-sm" data-testid="receipt-needs-review">
        <span className="flex flex-wrap items-center gap-2">
          <TierBadge tier="needs_review" />
          <ReasonChip reason={reason} />
        </span>
        <p>{reason === "no_market" && leg.mint === SOL_MINT ? t(swapLeg ? "reviewReason.no_market.explainSol" : "reviewReason.no_market.explainSolHour") : reasonText(reason).explain}</p>
        <p>{t("receipt.needsReview.noReceipt")}</p>
        <p className="font-semibold">{t("receipt.needsReview.nothingGuessed")}</p>
      </div>
    </Section>
  );
}

export function ReceiptBody({ event, receipt, fiat }: { event: EventResponse; receipt: LegReceipt; fiat: Fiat }) {
  const leg = event.legs.find((l) => l.id === receipt.legId);
  if (!leg) return null;
  const d = receipt.detail;
  return (
    <>
      <YourTransaction event={event} leg={leg} explorer={receipt.links.find((l) => l.kind === "explorer_tx")?.url} />
      {d ? <Reference d={d} leg={leg} fiat={fiat} /> : <NeedsReview leg={leg} swapLeg={event.kind === "swap" && leg.role === "trade"} />}
      {d ? <Why d={d} leg={leg} event={event} /> : null}
      <ReceiptSources receipt={receipt} event={event} />
    </>
  );
}
