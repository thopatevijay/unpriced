// The start screen's example receipt at lg (docs/design/screens/start.md): a static, non-interactive
// receipt body for one recorded public trade. Every value is the first row of
// tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json (recorded 5 Dec 2026), with unit price
// and value computed from it as docs/design/screens/receipt-drawer.md shows. Times are given in UTC only
// because the server renders this, and the viewer's zone isn't known there.
import { t } from "../lib/messages";
import { Icon } from "./Icon";

const ROWS_TX: Array<[string, string, boolean?]> = [
  ["start.example.sold", "7,818,946.429966 tokens"],
  ["start.example.received", "0.55431278 SOL"],
  ["start.example.time", "5 Dec 2026, 10:34:22 UTC"],
  ["start.example.txId", "3NeYBq…bVEjg8", true],
  ["start.example.tokenAddress", "5EAsWQ…3Lpump", true],
];
const ROWS_PRICE: Array<[string, string]> = [
  ["start.example.solPrice", "$55.909373"],
  ["start.example.yourRate", "0.00000007089 SOL per token"],
  ["start.example.unitPrice", "$0.000003964 per token"],
];

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 py-1">
      <dt className="text-ink-muted">{t(label)}</dt>
      <dd className={mono ? "font-mono" : ""}>{value}</dd>
    </div>
  );
}

export function ExampleReceipt() {
  return (
    <figure className="m-0 hidden lg:block" aria-labelledby="example-receipt-caption">
      <div className="rounded-lg border border-line bg-surface p-5 text-sm shadow-2">
        <div className="flex items-center justify-between">
          <p className="font-serif text-xl">{t("start.example.title")}</p>
          <span className="inline-flex items-center gap-1 rounded-xs border border-tier-own-fill-line bg-tier-own-fill-bg px-2 py-0.5 text-tier-own-fill">
            <Icon name="own-fill" />
            {t("start.example.tierLabel")}
          </span>
        </div>
        <p className="mt-3 font-semibold">{t("start.example.yourTransaction")}</p>
        <p className="mt-1 text-base">{t("start.example.headline")}</p>
        <dl className="mt-2 border-t border-line pt-2">
          {ROWS_TX.map(([label, value, mono]) => (
            <Row key={label} label={label} value={value} mono={mono} />
          ))}
        </dl>
        <p className="mt-3 font-semibold">{t("start.example.reference")}</p>
        <dl className="mt-2 border-t border-line pt-2">
          {ROWS_PRICE.map(([label, value]) => (
            <Row key={label} label={label} value={value} />
          ))}
        </dl>
        <dl className="mt-2 border-t-[3px] border-double border-line-strong pt-2">
          <div className="flex justify-between text-base font-semibold">
            <dt>{t("start.example.value")}</dt>
            <dd>$30.99</dd>
          </div>
        </dl>
        <p className="mt-4 text-ink-muted">{t("attribution.text")}</p>
      </div>
      <figcaption id="example-receipt-caption" className="mt-2 text-sm text-ink-muted">
        {t("start.example.caption")}
      </figcaption>
    </figure>
  );
}
