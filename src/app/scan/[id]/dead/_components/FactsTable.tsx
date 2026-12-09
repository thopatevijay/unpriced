// FactsTable (dead-tokens.md): last trade (time, size, the token's price then with its source, and the value of the
// amount held at that price in the chosen fiat, M3-09), money left now (the token total; a pool's own reserve is
// labelled as CoinGecko's per-pool figure, BL-01 7477348304), pools with status ("Graduated" only when CoinGecko says
// so, BL-01 7477347132), holders and flags as CoinGecko reports them (named, never scored). A fact CoinGecko did
// not give shows CoverageGap text instead.
import type { ReactNode } from "react";
import { Address } from "@/app/_components/Address";
import { formatMoney, significant } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { LastTradeValue } from "@/core/records/price";
import type { PoolStatus, RecordFact, SecurityFlags } from "@/core/records/types";
import type { DeadRecordRow } from "@/db/schema";
import { LocalTime } from "./LocalTime";
import { CoverageGap, RuleMet } from "./parts";
import { SourceRefs } from "./SourcesList";
import { heldView, isGap, priceSourceLabel, priceText, rulesMet, valueBasis, valueView, type HeldView, type SourceView } from "./view-model";

function Fact({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <div className="fact grid gap-1 md:grid-cols-[minmax(10rem,14rem)_1fr] md:gap-x-4" data-testid={`dead-fact-${id}`}>
      <dt className="font-semibold">{heading}</dt>
      <dd className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

interface GapProps {
  row: DeadRecordRow;
  fact: RecordFact;
  sources: readonly SourceView[];
  children: ReactNode;
}

/** The fact with its source numbers, or CoverageGap text when CoinGecko gave nothing for it. */
function OrGap({ row, fact, sources, children }: GapProps) {
  if (isGap(row, fact)) return <CoverageGap fact={fact} />;
  return (
    <>
      {children}
      <SourceRefs sources={sources} fact={fact} />
    </>
  );
}

function poolStatusText(p: PoolStatus): string {
  const words = [p.status === "inactive" ? t("deadTokens.record.pool.inactive") : p.status === "bonding_curve" ? t("deadTokens.record.pool.bondingCurve") : t("deadTokens.record.pool.active")];
  if (p.graduated === true) words.push(t("deadTokens.record.pool.graduated"));
  return words.join(" · ");
}

function Pool({ p }: { p: PoolStatus }) {
  return (
    <li className="grid gap-0.5 border-l-2 border-line pl-3" data-testid="dead-pool">
      <span className="flex flex-wrap items-center gap-x-1">
        <Address value={p.pool} copyLabel={t("receipt.copy.pool")} />
        {p.dex ? <span className="text-ink-muted">({p.dex})</span> : null}
      </span>
      <span>{poolStatusText(p)}</span>
      <span className="text-sm text-ink-muted">
        {p.lastTradeAt ? <>{t("deadTokens.record.pool.lastTrade")} <LocalTime iso={p.lastTradeAt} /></> : t("deadTokens.record.pool.noLastTrade")}
      </span>
      {p.reserveUsd ? <span className="text-sm text-ink-muted">{t("deadTokens.record.pool.reserve", { value: formatMoney(p.reserveUsd, "usd") })}</span> : null}
    </li>
  );
}

function flag(v: string | boolean | null): string {
  if (v === null) return t("deadTokens.record.flag.notReported");
  if (v === true || v === "yes") return t("deadTokens.record.flag.yes");
  if (v === false || v === "no") return t("deadTokens.record.flag.no");
  return String(v);
}

function Flags({ f }: { f: SecurityFlags }) {
  const rows: [string, string | boolean | null][] = [
    [t("deadTokens.record.flag.mintAuthority"), f.mintAuthority],
    [t("deadTokens.record.flag.freezeAuthority"), f.freezeAuthority],
    [t("deadTokens.record.flag.honeypot"), f.isHoneypot],
  ];
  return (
    <ul className="grid gap-0.5 text-sm">
      {rows.map(([k, v]) => (
        <li key={k}>
          {k}: {flag(v)}
        </li>
      ))}
    </ul>
  );
}

/** The value of the amount held at the last trade's price in the chosen fiat, or why there is none. */
function LastValue({ row, heldRaw, value, ratesLoading }: { row: DeadRecordRow; heldRaw: string | null; value: LastTradeValue; ratesLoading: boolean }) {
  const v = valueView(row, heldRaw === null ? null : { raw: heldRaw }, value);
  const fiat = value.fiat.toUpperCase();
  return (
    <div className="grid gap-0.5" data-testid="dead-value" data-kind={v.kind}>
      {v.kind === "value" ? (
        <span className="font-semibold tabular-nums">{t("deadTokens.record.valueAtLast", { fiat, value: v.text })}</span>
      ) : (
        <span className="text-ink-muted">{v.text}</span>
      )}
      {v.kind === "gap" && ratesLoading ? <span className="text-sm text-ink-muted" data-testid="dead-value-loading">{t("deadTokens.value.fxGapLoading", { fiat })}</span> : null}
      {v.kind === "value" && row.lastTradePriceSource ? <span className="text-sm text-ink-muted" data-testid="dead-value-basis">{valueBasis(row.lastTradePriceSource, value.fiat)}</span> : null}
    </div>
  );
}

interface FactsTableProps {
  row: DeadRecordRow;
  held: HeldView | null;
  /** Raw held amount (signed) for the value line; null when the wallet held none. */
  heldRaw: string | null;
  value: LastTradeValue;
  sources: readonly SourceView[];
  /** A background FX load is running: the gap line says so (BL-01 7488037551). */
  ratesLoading?: boolean;
}

export function FactsTable({ row, held, heldRaw, value, sources, ratesLoading = false }: FactsTableProps) {
  const h = held ?? heldView(null);
  return (
    <dl className="grid gap-4" data-testid="dead-facts">
      <Fact id="rule" heading={t("deadTokens.record.section.rule")}>
        <OrGap row={row} sources={sources} fact="dead_rule">
          <RuleMet rules={rulesMet(row)} />
          <p className="text-sm text-ink-muted">{t("deadTokens.rule.asOf")} <LocalTime iso={row.createdAt.toISOString()} dateOnly /></p>
        </OrGap>
      </Fact>
      <Fact id="last-trade" heading={t("deadTokens.record.section.lastTrade")}>
        <OrGap row={row} sources={sources} fact="last_trade_at">{row.lastTradeAt ? <LocalTime iso={row.lastTradeAt.toISOString()} /> : null}</OrGap>
        <OrGap row={row} sources={sources} fact="last_trade_usd">
          {row.lastTradeUsd ? <span>{t("deadTokens.record.lastTradeSize", { value: formatMoney(row.lastTradeUsd, "usd") })}</span> : null}
        </OrGap>
        <OrGap row={row} sources={sources} fact="last_trade_price_usd">
          {row.lastTradePriceUsd && row.lastTradePriceSource ? (
            <>
              <span data-testid="dead-price">{priceText(row.lastTradePriceUsd)}</span>
              <span className="text-sm text-ink-muted" data-testid="dead-price-source">{priceSourceLabel(row.lastTradePriceSource)}</span>
            </>
          ) : null}
        </OrGap>
        <LastValue row={row} heldRaw={heldRaw} value={value} ratesLoading={ratesLoading} />
      </Fact>
      <Fact id="held" heading={t("deadTokens.record.section.held")}>
        <span className={h.known ? "" : "text-ink-muted"}>{h.text}</span>
      </Fact>
      <Fact id="reserve" heading={t("deadTokens.record.section.reserve")}>
        <OrGap row={row} sources={sources} fact="reserve_usd_now">
          {row.reserveUsdNow ? <span>{t("deadTokens.record.reserveTotal", { value: formatMoney(row.reserveUsdNow, "usd") })}</span> : null}
        </OrGap>
      </Fact>
      <Fact id="pools" heading={t("deadTokens.record.section.pools")}>
        <OrGap row={row} sources={sources} fact="pool_status">
          <ul className="grid gap-2">
            {row.poolStatus.map((p) => (
              <Pool key={p.pool} p={p} />
            ))}
          </ul>
        </OrGap>
      </Fact>
      <Fact id="holders" heading={t("deadTokens.record.section.holders")}>
        <OrGap row={row} sources={sources} fact="top_holder_share">
          {row.topHolderShare ? <span>{t("deadTokens.record.top10", { share: `${significant(row.topHolderShare, 4)}%` })}</span> : null}
        </OrGap>
        <OrGap row={row} sources={sources} fact="security_flags">{row.securityFlags ? <Flags f={row.securityFlags} /> : null}</OrGap>
      </Fact>
    </dl>
  );
}
