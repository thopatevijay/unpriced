"use client";
// SourceRecord and PublicLinks (receipt-drawer.md): each CoinGecko request behind the number, exactly as it was
// sent (path and params; never a key: the API strips key-like params and the UI shows what the API returns), when
// it was fetched and the SHA-256 of the response, then the public pages anyone can open to check it.
import { Address } from "@/app/_components/Address";
import { formatCount, receiptTime, shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { EventResponse, LegReceipt, ReceiptSource } from "@/core/scans/api-schemas";
import { ExternalLink, Row, Rows, Section } from "./receipt-parts";

const ADDRESS_IN_PATH = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

/** `GET /onchain/…/wallets/4PHFro…M1D2mJ/trades?per_page=300`: the full request, with addresses shortened for display. */
export function requestText(s: ReceiptSource): { full: string; display: string } {
  const query = new URLSearchParams(Object.entries(s.params).map(([k, v]) => [k, String(v)])).toString();
  const full = `GET ${s.endpoint}${query ? `?${query}` : ""}`;
  return { full, display: full.replace(ADDRESS_IN_PATH, (a) => shortenMiddle(a)) };
}

function heading(detail: LegReceipt["detail"]): string {
  switch (detail?.source) {
    case "trade":
    case "cached_trade":
      return t("receipt.section.source.heading");
    case "candle":
      return t("receipt.section.source.headingCandle");
    case "pool_trades":
      return t("receipt.section.source.headingPoolTrades");
    case "coin_price":
      return t("receipt.section.source.headingCoinPrice");
    case "token_price":
      return t("receipt.section.source.headingTokenPrice");
    default:
      return t("receipt.section.source.headingNone");
  }
}

/** What a request was used for, from its endpoint (M2-07: every source record says why it is there). */
function purpose(endpoint: string): string | null {
  if (/\/wallets\/[^/]+\/trades$/.test(endpoint)) return t("receipt.source.purpose.trades");
  if (/\/tokens\/[^/]+\/pools$/.test(endpoint)) return t("receipt.source.purpose.pools");
  if (/\/ohlcv\//.test(endpoint)) return t("receipt.source.purpose.ohlcv");
  if (/\/trades\/range$/.test(endpoint)) return t("receipt.source.purpose.pool_trades");
  if (/\/token_price\//.test(endpoint)) return t("receipt.source.purpose.token_price");
  if (/\/market_chart\/range$/.test(endpoint)) return t("receipt.source.purpose.coin_chart");
  return null;
}

function Source({ s, receipt, event, many }: { s: ReceiptSource; receipt: LegReceipt; event: EventResponse; many: boolean }) {
  const req = requestText(s);
  const trade = receipt.detail?.trade;
  const first = receipt.detail?.receiptIds[0] === s.id;
  return (
    <Rows>
      {/* With one record the section heading already says what it is; "Used for" tells several apart. */}
      {many && purpose(s.endpoint) ? <Row label={t("receipt.row.usedFor")}>{purpose(s.endpoint)}</Row> : null}
      <Row label={t("receipt.row.request")} left>
        <span className="flex items-start gap-1">
          <code className="min-w-0 font-mono text-sm break-all select-all" data-testid="receipt-request" title={req.full}>
            {req.display}
          </code>
          <Address value={req.full} display="" copyLabel={t("receipt.copy.request")} />
        </span>
      </Row>
      {first && trade ? (
        <>
          <Row label={t("receipt.row.pool")}>
            <Address value={trade.pool} copyLabel={t("receipt.copy.pool")} />
            {trade.dex ? ` (${trade.dex})` : null}
          </Row>
          <Row label={t("receipt.row.block")}>{formatCount(trade.block)}</Row>
          {trade.id ? (
            <Row label={t("receipt.row.tradeId")}>
              <code className="font-mono text-xs" data-testid="receipt-trade-id">
                {trade.id}
              </code>
            </Row>
          ) : null}
          <Row label={t("receipt.row.tradeTime")}>
            <time dateTime={event.blockTime}>{receiptTime(event.blockTime)}</time>
          </Row>
        </>
      ) : null}
      {s.pool && !(first && trade) ? (
        <Row label={t("receipt.row.pool")}>
          <Address value={s.pool} copyLabel={t("receipt.copy.pool")} />
          {s.dex ? ` (${s.dex})` : null}
        </Row>
      ) : null}
      {s.candleTs && !receipt.detail?.candle ? (
        <Row label={t("receipt.row.candleTime")}>
          <time dateTime={s.candleTs}>{receiptTime(s.candleTs)}</time>
        </Row>
      ) : null}
      <Row label={t("receipt.row.fetched")}>
        <time dateTime={s.fetchedAt}>{receiptTime(s.fetchedAt)}</time>
      </Row>
      <Row label={t("receipt.row.hash")}>
        <Address value={s.responseSha256} display={`sha256 ${shortenMiddle(s.responseSha256)}`} copyLabel={t("receipt.copy.hash")} />
      </Row>
    </Rows>
  );
}

function Links({ receipt }: { receipt: LegReceipt }) {
  const of = (kind: string) => receipt.links.find((l) => l.kind === kind)?.url;
  const pool = of("geckoterminal_pool");
  const coin = of("coingecko_coin");
  const tx = of("explorer_tx");
  return (
    <ul className="grid" aria-label={t("receipt.section.links.heading")} data-testid="receipt-links">
      {pool ? (
        <li>
          <ExternalLink href={pool}>{t("receipt.link.geckoTerminal")}</ExternalLink>
        </li>
      ) : null}
      <li>{coin ? <ExternalLink href={coin}>{t("receipt.link.coinGecko")}</ExternalLink> : <span className="inline-flex min-h-target items-center text-ink-muted md:min-h-target-dense">{t("receipt.link.coinGeckoMissing")}</span>}</li>
      {tx ? (
        <li>
          <ExternalLink href={tx}>{t("receipt.link.explorer")}</ExternalLink>
        </li>
      ) : null}
    </ul>
  );
}

export function ReceiptSources({ receipt, event }: { receipt: LegReceipt; event: EventResponse }) {
  const title = receipt.sources.length > 0 ? heading(receipt.detail) : t("receipt.section.links.heading");
  return (
    <Section id="r-src" heading={title}>
      <div className="grid gap-4">
        {receipt.sources.map((s) => (
          <Source key={s.id} s={s} receipt={receipt} event={event} many={receipt.sources.length > 1} />
        ))}
      </div>
      <Links receipt={receipt} />
    </Section>
  );
}
