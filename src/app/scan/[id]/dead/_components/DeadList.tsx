// The dead-token list (dead-tokens.md "List"): cards at 375, a table from 768, the rule note in a side column at 1440.
// Per token: label (symbol when known by mint, else the shortened token address, with copy), the rule met, the last
// trade (local and UTC) and what the amount the wallet held then was worth at the last trade's price in the chosen
// fiat (M3-09), with the amount under it. Server-rendered from the dead-token read model; the currency select re-renders
// it from the database (stored hourly rates only, no CoinGecko call).
import Link from "next/link";
import type { HeldAmount } from "@/adapters/db";
import { Address } from "@/app/_components/Address";
import { t } from "@/app/lib/messages";
import type { Fiat } from "@/core/pricing/currencies";
import type { LastTradeValue } from "@/core/records/price";
import type { Scan } from "@/core/scans/types";
import type { DeadRecordRow } from "@/db/schema";
import { DeadCurrency } from "./DeadCurrency";
import { LocalTime } from "./LocalTime";
import { Attribution, RuleMet, ScanNotes } from "./parts";
import { hasSymbol, heldAmountLine, rulesMet, tokenLabel, valueView } from "./view-model";

export interface DeadListProps {
  scan: Pick<Scan, "id" | "status" | "historyCoverage">;
  records: readonly DeadRecordRow[];
  held: ReadonlyMap<string, HeldAmount>;
  values: ReadonlyMap<string, LastTradeValue>;
  fiat: Fiat;
  /** Missing last-trade rates for `fiat` are being loaded in the background (BL-01 7482701452). */
  ratesLoading?: boolean;
}

const NO_VALUE = (fiat: Fiat): LastTradeValue => ({ usd: null, fiat, value: null, fx: null, rateHour: null });

const TERMINAL = new Set(["complete", "partial", "failed"]);

const recordHref = (scanId: string, mint: string) => `/scan/${encodeURIComponent(scanId)}/dead/${encodeURIComponent(mint)}`;

/** The value at the last trade (or why there is none), with the amount held under it. */
function Value({ row, held, value }: { row: DeadRecordRow; held: HeldAmount | undefined; value: LastTradeValue }) {
  const v = valueView(row, held, value, true);
  const amount = heldAmountLine(held);
  return (
    <span className="grid gap-0.5" data-testid="dead-value" data-kind={v.kind}>
      <span className={v.kind === "value" ? "font-semibold tabular-nums" : "text-ink-muted"}>{v.text}</span>
      {amount ? <span className="text-sm text-ink-muted">{amount}</span> : null}
    </span>
  );
}

interface RowProps {
  scanId: string;
  row: DeadRecordRow;
  held: HeldAmount | undefined;
  value: LastTradeValue;
  fiat: Fiat;
}

const valueHeading = (fiat: Fiat) => t("deadTokens.list.col.valueAtLast", { fiat: fiat.toUpperCase() });

function Card({ scanId, row, held, value, fiat }: RowProps) {
  const label = tokenLabel(row.mint);
  return (
    <li className="grid gap-2 rounded-md border border-line bg-surface p-4" data-testid="dead-card">
      {hasSymbol(row.mint) ? <p className="font-semibold">{label}</p> : null}
      <Address value={row.mint} copyLabel={t("common.copyToken")} />
      <RuleMet rules={rulesMet(row)} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-ink-muted">{t("deadTokens.list.col.lastTrade")}</dt>
        <dd>{row.lastTradeAt ? <LocalTime iso={row.lastTradeAt.toISOString()} /> : "—"}</dd>
        <dt className="text-ink-muted">{valueHeading(fiat)}</dt>
        <dd>
          <Value row={row} held={held} value={value} />
        </dd>
      </dl>
      <Link href={recordHref(scanId, row.mint)} className="inline-flex min-h-target items-center" aria-label={t("deadTokens.list.openLabel", { token: label })}>
        {t("deadTokens.list.open")}
      </Link>
    </li>
  );
}

type TableProps = Omit<DeadListProps, "scan"> & { scanId: string };

function Table({ scanId, records, held, values, fiat }: TableProps) {
  return (
    <table className="w-full border-collapse text-left text-sm" data-testid="dead-table">
      <thead>
        <tr className="border-b border-line-strong">
          <th scope="col" className="py-2 pr-4 font-semibold">{t("deadTokens.list.col.token")}</th>
          <th scope="col" className="py-2 pr-4 font-semibold">{t("deadTokens.list.col.rule")}</th>
          <th scope="col" className="py-2 pr-4 font-semibold">{t("deadTokens.list.col.lastTrade")}</th>
          <th scope="col" className="py-2 pr-4 font-semibold">{valueHeading(fiat)}</th>
          <th scope="col" className="py-2 font-semibold"><span className="sr-only">{t("deadTokens.list.col.record")}</span></th>
        </tr>
      </thead>
      <tbody>
        {records.map((row) => {
          const label = tokenLabel(row.mint);
          return (
            <tr key={row.mint} className="border-b border-line align-top" data-testid="dead-row">
              <th scope="row" className="py-3 pr-4 font-normal whitespace-nowrap">
                {hasSymbol(row.mint) ? <span className="block font-semibold">{label}</span> : null}
                <Address value={row.mint} copyLabel={t("common.copyToken")} />
              </th>
              <td className="py-3 pr-4"><RuleMet rules={rulesMet(row)} /></td>
              <td className="py-3 pr-4">{row.lastTradeAt ? <LocalTime iso={row.lastTradeAt.toISOString()} /> : "—"}</td>
              <td className="py-3 pr-4"><Value row={row} held={held.get(row.mint)} value={values.get(row.mint) ?? NO_VALUE(fiat)} /></td>
              <td className="py-3">
                <Link href={recordHref(scanId, row.mint)} className="inline-flex min-h-target items-center whitespace-nowrap md:min-h-target-dense" aria-label={t("deadTokens.list.openLabel", { token: label })}>
                  {t("deadTokens.list.open")}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Empty({ scanId }: { scanId: string }) {
  return (
    <section className="grid justify-items-start gap-2 rounded-md border border-line bg-surface p-4" data-testid="dead-empty">
      <p className="font-semibold">{t("deadTokens.empty")}</p>
      <Link href={`/scan/${encodeURIComponent(scanId)}`} className="inline-flex min-h-target items-center">
        {t("deadTokens.emptyLink")}
      </Link>
    </section>
  );
}

function Running({ scanId }: { scanId: string }) {
  return (
    <section className="grid justify-items-start gap-2 rounded-md border border-line bg-surface p-4" data-testid="dead-running">
      <p>{t("deadTokens.list.running")}</p>
      <Link href={`/scan/${encodeURIComponent(scanId)}`} className="inline-flex min-h-target items-center">
        {t("deadTokens.list.runningLink")}
      </Link>
    </section>
  );
}

export function DeadList({ scan, records, held, values, fiat, ratesLoading = false }: DeadListProps) {
  const done = TERMINAL.has(scan.status);
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" data-testid="dead-list">
      <header className="grid gap-2">
        <Link href={`/scan/${encodeURIComponent(scan.id)}`} className="inline-flex min-h-target items-center justify-self-start text-sm">
          {t("deadTokens.list.back")}
        </Link>
        <h1 className="font-serif text-2xl lg:text-3xl">{t("deadTokens.list.title")}</h1>
        <DeadCurrency fiat={fiat} ratesLoading={ratesLoading} />
      </header>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="grid content-start gap-6 lg:col-span-8">
          <p className="max-w-measure lg:hidden">{t("deadTokens.list.intro")}</p>
          <ScanNotes scan={scan} />
          {!done && records.length === 0 ? (
            <Running scanId={scan.id} />
          ) : records.length === 0 ? (
            <Empty scanId={scan.id} />
          ) : (
            <>
              <ul className="grid gap-4 md:hidden">
                {records.map((row) => (
                  <Card key={row.mint} scanId={scan.id} row={row} held={held.get(row.mint)} value={values.get(row.mint) ?? NO_VALUE(fiat)} fiat={fiat} />
                ))}
              </ul>
              <div className="hidden md:block">
                <Table scanId={scan.id} records={records} held={held} values={values} fiat={fiat} />
              </div>
            </>
          )}
        </div>
        <aside className="hidden lg:col-span-4 lg:block">
          <p className="max-w-measure text-ink-muted">{t("deadTokens.list.intro")}</p>
        </aside>
      </div>
      <Attribution />
    </main>
  );
}
