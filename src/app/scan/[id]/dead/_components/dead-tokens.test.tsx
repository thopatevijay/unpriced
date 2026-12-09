// M3-02 component tests: the dead-token list and record page rendered (server markup) from the `dead_records` rows and
// receipts M3-01's recording step stores for the recorded CoinGecko responses (tests/records/dump-dead-records.ts).
// M3-09: the value at the last trade (held × the stored last-trade price × the hourly rate) in USD and INR, and the FX gap.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HeldAmount, StoredReceipt } from "@/adapters/db";
import type { DeadRecordRow } from "@/db/schema";
import type { Fiat } from "@/core/pricing/currencies";
import type { FxRate } from "@/core/pricing/fx";
import { lastTradeValue, type LastTradeValue } from "@/core/records/price";
import { seriesInFiat, volumeDays } from "@/core/records/series-fx";
import { RECORD_FACTS } from "@/core/records/types";
import { FX_REFRESH_MAX, FX_REFRESH_MS, fxRefreshTick } from "./DeadCurrency";
import { DeadList, type DeadListProps } from "./DeadList";
import { DeadRecordView } from "./DeadRecordView";
import { endpointDocs, factViews, rulesMet } from "./view-model";

// The currency select reads the App Router's URL hooks; server markup has no router, so they are stubbed here.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined }),
  usePathname: () => "/scan/scan-m302-fixture/dead",
  useSearchParams: () => new URLSearchParams(),
}));

interface Fixture {
  rows: (Omit<DeadRecordRow, "lastTradeAt" | "createdAt"> & { lastTradeAt: string | null; createdAt: string })[];
  receipts: (Omit<StoredReceipt, "fetchedAt" | "candleTs"> & { fetchedAt: string; candleTs: string | null })[];
}

const raw = JSON.parse(readFileSync("tests/fixtures/records/dead-records.json", "utf8")) as Fixture;
const rows: DeadRecordRow[] = raw.rows.map((r) => ({ ...r, lastTradeAt: r.lastTradeAt ? new Date(r.lastTradeAt) : null, createdAt: new Date(r.createdAt) }));
const receipts: StoredReceipt[] = raw.receipts.map((r) => ({ ...r, fetchedAt: new Date(r.fetchedAt), candleTs: r.candleTs ? new Date(r.candleTs) : null }));
const dead = rows.filter((r) => r.deadRule !== null);
const MINTS = {
  dinger: "6dY1p8rDdpUxuPvVHXg2WcASSPRAuVmJs1W6hma4pump",
  solc: "Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT",
  gaza: "EyN71efD7oUEFMGh48u8PGNAF5fTMgP4Mpb41iHWpump",
  thad: "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1",
};
const scan = { id: "scan-m302-fixture", status: "complete" as const, historyCoverage: "complete" as const };
const row = (mint: string) => rows.find((r) => r.mint === mint)!;
const receiptsOf = (r: DeadRecordRow) => receipts.filter((x) => r.receiptIds.includes(x.id));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** The read side's value: held (none when absent) × the stored price × the rate at the last trade. */
const valueOf = (r: DeadRecordRow, held: HeldAmount | undefined, fiat: Fiat = "usd", rates: FxRate[] = []): LastTradeValue =>
  lastTradeValue(held ?? { raw: "0", decimals: 0 }, r.lastTradePriceUsd, r.lastTradeAt, fiat, rates);
const valuesOf = (held: ReadonlyMap<string, HeldAmount>, fiat: Fiat = "usd", rates: FxRate[] = []) =>
  new Map(dead.map((r) => [r.mint, valueOf(r, held.get(r.mint), fiat, rates)]));
/** The read side's series: each day's USD volume × the rate at that day's start (BL-01 7524241395). */
const seriesOf = (r: DeadRecordRow, fiat: Fiat = "usd", rates: FxRate[] = []) => seriesInFiat(volumeDays(r.liquiditySeries), fiat, rates);
const record =(mint: string, held: HeldAmount | null = null, fiat: Fiat = "usd", rates: FxRate[] = []) =>
  renderToStaticMarkup(
    <DeadRecordView
      scan={scan}
      record={row(mint)}
      receipts={receiptsOf(row(mint))}
      held={held}
      value={valueOf(row(mint), held ?? undefined, fiat, rates)}
      series={seriesOf(row(mint), fiat, rates)}
      generatedAt={new Date("2026-12-07T12:00:00Z")}
    />,
  );
const list = (records: DeadRecordRow[], held: ReadonlyMap<string, HeldAmount>, fiat: Fiat = "usd", rates: FxRate[] = [], s: DeadListProps["scan"] = scan) =>
  renderToStaticMarkup(<DeadList scan={s} records={records} held={held} values={valuesOf(held, fiat, rates)} fiat={fiat} />);

describe("dead-token list (M3-02)", () => {
  const held = new Map<string, HeldAmount>([[MINTS.solc, { raw: "1234500000", decimals: 6 }]]);
  const html = list(dead, held);

  it("lists the four dead tokens from the M3-01 rows (the live one is not passed), each with its record link", () => {
    expect(dead).toHaveLength(4);
    for (const mint of Object.values(MINTS)) expect(html).toContain(`/scan/scan-m302-fixture/dead/${mint}`);
    expect(html.match(/data-testid="dead-row"/g)).toHaveLength(4);
    expect(html.match(/data-testid="dead-card"/g)).toHaveLength(4);
  });

  it("states the rule each token met in plain words, and the amount held at its last trade", () => {
    const t = text(html);
    expect(t).toContain("Tokens that stopped trading");
    expect(t).toContain("Less than $100 left in all its markets");
    // THAD: last trade 22 Apr 2024, record written 7 Dec 2026.
    expect(rulesMet(row(MINTS.thad))).toEqual([{ kind: "noTrades", days: 959 }, { kind: "lowReserve" }]);
    expect(t).toContain("No trades for 959 days");
    expect(t).toContain("Amount held: 1,234.5 tokens");
  });

  it("M3-09: the column is Value at last trade (USD): held × the stored last-trade price, exact until display", () => {
    const t = text(html);
    expect(t).toContain("Value at last trade (USD)");
    expect(t).not.toContain("Held at last trade");
    // SOLC: 1,234.5 tokens × $0.000006254660473849638594135696700476 (its last trade) = $0.0077214..., shown as $0.01 (two fraction digits from $0.005)
    expect(valueOf(row(MINTS.solc), held.get(MINTS.solc))?.usd).toBe("0.007721378354967378844460517576737622");
    expect(t).toContain("$0.01 Amount held: 1,234.5 tokens");
    expect(html.match(/data-testid="dead-value" data-kind="value"/g)).toHaveLength(8);
  });

  it("M3-09: in INR, the value uses the stored hourly rate at the last trade; an hour with no rate shows the FX-gap text, never a number", () => {
    const solcAt = row(MINTS.solc).lastTradeAt!;
    const rate: FxRate = { hour: new Date(Math.floor(solcAt.getTime() / 3_600_000) * 3_600_000), usdToFiat: "84.5" };
    const inr = text(list(dead, held, "inr", [rate]));
    expect(inr).toContain("Value at last trade (INR)");
    expect(inr).toContain("₹0.65");
    // The other three tokens' last trades have no INR rate within 2 hours: the gap text, no rupee amount.
    // The list cell says it briefly (card + table row); the record page carries the full sentence.
    expect(inr.match(/No INR rate for that hour/g)).toHaveLength(6);
    const gap = text(list(dead, held, "inr", []));
    expect(gap).not.toMatch(/₹/);
  });

  it("BL-01 7482701452: while the missing rates load, the gap text stays and the currency status says the values are updating", () => {
    const status = (html: string) => /data-testid="currency-status"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
    const loading = renderToStaticMarkup(<DeadList scan={scan} records={dead} held={held} values={valuesOf(held, "inr")} fiat="inr" ratesLoading />);
    expect(status(loading)).toBe("Updating values to INR…");
    expect(text(loading).match(/No INR rate for that hour/g)).toHaveLength(8);
    expect(text(loading)).not.toMatch(/₹/);
    expect(status(list(dead, held, "inr"))).toBe("");
    const rec = renderToStaticMarkup(
      <DeadRecordView scan={scan} record={row(MINTS.thad)} receipts={receiptsOf(row(MINTS.thad))} held={null} value={valueOf(row(MINTS.thad), { raw: "1", decimals: 0 }, "inr")} series={seriesOf(row(MINTS.thad), "inr")} generatedAt={new Date("2026-12-07T12:00:00Z")} ratesLoading />,
    );
    expect(status(rec)).toBe("Updating values to INR…");
    expect(text(rec)).toContain("No INR rate is stored for the hour of the last trade, so no INR value is shown.");
  });

  it("BL-01 7482701452: the page re-reads every 5 s while visible, skips hidden ticks, and stops after 2 minutes", () => {
    expect(FX_REFRESH_MS).toBe(5000);
    expect(FX_REFRESH_MS * FX_REFRESH_MAX).toBe(120_000);
    expect(fxRefreshTick(1, true)).toBe("refresh");
    expect(fxRefreshTick(3, false)).toBe("skip");
    expect(fxRefreshTick(FX_REFRESH_MAX, true)).toBe("refresh");
    expect(fxRefreshTick(FX_REFRESH_MAX + 1, true)).toBe("stop");
  });

  it("M3-09: a negative held amount is Not known, and a token without a recorded price says so", () => {
    const negative = new Map<string, HeldAmount>([[MINTS.thad, { raw: "-5", decimals: 9 }]]);
    expect(text(list(dead, negative))).toContain("Not known: this wallet's earlier history is incomplete");
    const noPrice = { ...row(MINTS.thad), lastTradePriceUsd: null, lastTradePriceSource: null };
    const html2 = renderToStaticMarkup(<DeadList scan={scan} records={[noPrice]} held={new Map()} values={new Map([[MINTS.thad, valueOf(noPrice, undefined)]])} fiat="usd" />);
    expect(text(html2)).toContain("No price at the last trade was recorded, so no value is shown.");
  });

  it("BL-01 7513620467: a token the wallet held none of at its last trade reads 0 tokens, never None", () => {
    // Only SOLC is held in this map; the other three had no ledger row up to their last trade.
    const t = text(html);
    expect(t.match(/Amount held: 0 tokens/g)).toHaveLength(6); // 3 tokens × (card + table row)
    expect(t).not.toContain("None");
    const rec = text(record(MINTS.thad));
    expect(rec).toContain("Held by this wallet at the last trade 0 tokens");
    expect(rec).not.toContain("None");
  });

  it("BL-01 7488037551: while a rate loads, the record's gap fact says the rate is loading; once loading stops, it does not", () => {
    const view = (ratesLoading: boolean) =>
      renderToStaticMarkup(
        <DeadRecordView scan={scan} record={row(MINTS.thad)} receipts={receiptsOf(row(MINTS.thad))} held={null} value={valueOf(row(MINTS.thad), { raw: "1", decimals: 0 }, "inr")} series={seriesOf(row(MINTS.thad), "inr")} generatedAt={new Date("2026-12-07T12:00:00Z")} ratesLoading={ratesLoading} />,
      );
    const loading = text(view(true));
    expect(loading).toContain("No INR rate is stored for the hour of the last trade, so no INR value is shown. Loading the INR rate for that hour now.");
    expect(view(true)).toContain('data-testid="dead-value-loading"');
    expect(text(view(false))).not.toContain("Loading the INR rate");
  });

  it("shows Data by CoinGecko API", () => {
    expect(text(html)).toContain("Data by CoinGecko API");
    expect(html).toContain('href="https://www.coingecko.com/en/api"');
  });

  it("shows the empty state when the scan has no dead tokens", () => {
    const empty = list([], new Map());
    expect(empty).toContain('data-testid="dead-empty"');
    expect(text(empty)).toContain("No tokens in this wallet stopped trading.");
    expect(text(empty)).toContain("A token is listed when it has had no regular trade for 30 days or more");
    expect(empty).not.toContain('data-testid="dead-row"');
    expect(text(empty)).toContain("Data by CoinGecko API");
  });

  it("says records are not written yet while the scan is still running", () => {
    const running = list([], new Map(), "usd", [], { ...scan, status: "pricing" });
    expect(running).toContain('data-testid="dead-running"');
    expect(running).not.toContain('data-testid="dead-empty"');
  });

  it("keeps the incomplete-history and partial-recording notes visible", () => {
    const partial = list(dead, held, "usd", [], { ...scan, status: "partial", historyCoverage: "pre_2022_gap" });
    expect(partial).toContain('data-testid="dead-history-banner"');
    expect(partial).toContain('data-testid="dead-partial-banner"');
  });
});

describe("dead-token record page (M3-02)", () => {
  it("renders the facts of a fully covered record (SOLC) with the disclaimer and attribution", () => {
    const html = record(MINTS.solc);
    const t = text(html);
    expect(t).toContain(`Market record: ${MINTS.solc.slice(0, 6)}…${MINTS.solc.slice(-6)}`);
    expect(html).toContain(MINTS.solc);
    expect(t).toContain("Facts only. This is not tax advice.");
    expect(t).toContain("Data by CoinGecko API");
    // M3-08: a print-only attribution beside the chart, so page 1 carries it even when the footer spills (Letter).
    expect(html).toMatch(/class="print-only" data-testid="dead-print-attribution">Data by CoinGecko API</);
    expect(t).toContain("$7.83 across all its markets");
    expect(t).toContain("Top 10 holders hold 37.84%");
    expect(html).toContain('data-testid="dead-chart"');
    expect(html).toContain('role="img"');
    expect(html.match(/data-testid="dead-gap-/g)).toBeNull();
  });

  it("gives every fact a working receipt link: its endpoint's reference page and a public page", () => {
    for (const mint of Object.values(MINTS)) {
      const r = row(mint);
      const views = factViews(r, receiptsOf(r));
      expect(views.map((v) => v.fact).sort()).toEqual([...RECORD_FACTS].sort());
      const html = record(mint);
      for (const v of views) {
        if (v.gap) continue;
        expect(v.sources.length, `${mint} ${v.fact}`).toBeGreaterThan(0);
        // The fact cites its numbered sources, and each cited source is on the page.
        const refs = html.match(new RegExp(`data-testid="dead-refs-${v.fact}"[^]*?</span></span>`))?.[0] ?? "";
        expect(refs, `${mint} ${v.fact} refs`).toMatch(/href="#dead-src-\d+"/);
        for (const [, n] of refs.matchAll(/href="#dead-src-(\d+)"/g)) expect(html).toContain(`id="dead-src-${n}"`);
        for (const s of v.sources) {
          expect(s.docsUrl, s.request.full).toMatch(/^https:\/\/docs\.coingecko\.com\/reference\/[a-z-]+$/);
          expect(html).toContain(`href="${s.docsUrl}"`);
          expect(s.pages.length).toBeGreaterThan(0);
          for (const p of s.pages) {
            expect(p.url).toMatch(/^https:\/\/www\.geckoterminal\.com\/solana\/(pools|tokens)\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
            expect(html).toContain(`href="${p.url}"`);
          }
        }
      }
    }
  });

  it("renders each record_coverage gap as text, in the facts and in Sources", () => {
    const thad = record(MINTS.thad);
    expect(row(MINTS.thad).recordCoverage).toEqual(["last_trade_usd"]);
    expect(text(thad)).toContain("CoinGecko had no data for the size of the last trade.");
    const dinger = record(MINTS.dinger);
    expect(text(dinger)).toContain("CoinGecko had no data for the top-10 holder share.");
    const gaza = record(MINTS.gaza);
    expect(text(gaza)).toContain("CoinGecko had no data for the security flags.");
    expect(gaza.match(/data-testid="dead-gap-security_flags"/g)).toHaveLength(2);
  });

  it("names Graduated only when CoinGecko says so, and labels a pool's reserve as CoinGecko's per-pool figure", () => {
    const dinger = text(record(MINTS.dinger));
    expect(dinger).toContain("Bonding curve");
    expect(dinger).not.toContain("Graduated");
    const gaza = text(record(MINTS.gaza));
    expect(gaza).not.toContain("Graduated");
    expect(gaza).toContain("as reported by CoinGecko for this pool");
    expect(gaza).toContain("Less than $100 left in all its markets");
  });

  it("has a print button, a print footer with the scan id and the series table under the chart", () => {
    const html = record(MINTS.thad);
    expect(html).toContain('data-testid="dead-print"');
    expect(text(html)).toContain("Scan scan-m302-fixture, generated 7 Dec 2026, 12:00:00 UTC");
    expect(html).toContain('data-testid="dead-series-table"');
    expect(html.match(/<tr class="border-b border-line">/g)).toHaveLength(17);
  });

  it("M3-09: the Last trade section shows the price, its source label and the value; Sources show the request and the response hash", () => {
    const thad = record(MINTS.thad, { raw: "2000000000000", decimals: 9 });
    const t = text(thad);
    expect(t).toContain("Price: $0.00000001331 per token (USD)");
    expect(t).toContain("Day close on the last trade day (CoinGecko pool candle)");
    // 2,000 THAD × $0.000000013311008579422799 = $0.0000266...: shown with its significant digits, never as $0.00.
    expect(t).toMatch(/Value at last trade \(USD\): \$0\.0000266/);
    // Only the steps taken: the day close, and no FX step in USD.
    expect(t).toContain("Amount held × day close on the last trade day.");
    expect(t).not.toContain("hourly USD to");
    expect(text(record(MINTS.dinger, { raw: "1000000", decimals: 6 }))).toContain("Amount held × price of the last trade.");
    expect(t).toContain("2,000 tokens");
    expect(text(record(MINTS.thad, { raw: "1000000000", decimals: 9 }))).toContain("1 token ");
    expect(thad).toContain('data-testid="dead-refs-last_trade_price_usd"');
    const thadPriceReceipt = receipts.find((x) => x.id === row(MINTS.thad).factReceipts.last_trade_price_usd![0])!;
    expect(thadPriceReceipt.params).toMatchObject({ token: MINTS.thad });
    expect(thad).toContain(thadPriceReceipt.responseSha256);
    expect(t).toContain("Response hash (SHA-256):");
    expect(t).toContain(`token=${MINTS.thad.slice(0, 4)}`);
    const dinger = text(record(MINTS.dinger));
    expect(dinger).toContain("Price of the last trade (CoinGecko trades)");
    expect(dinger).toContain("Price at last trade");
  });

  it("maps each recording-step endpoint to its CoinGecko reference page", () => {
    expect(endpointDocs("/onchain/networks/solana/tokens/multi/a,b")).toMatch(/tokens-data-contract-addresses$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P/trades/range")).toMatch(/pool-trades-contract-address-range$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P")).toMatch(/pool-address$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P/ohlcv/day")).toMatch(/pool-ohlcv-contract-address$/);
  });
});

describe("BL-01 sweep: links keep the shown currency, the chart follows it", () => {
  const held = new Map<string, HeldAmount>();
  /** A stored INR rate at 00:00 UTC of each of THAD's series days. */
  const thadDayRates = volumeDays(row(MINTS.thad).liquiditySeries).map((p) => ({ hour: new Date(`${p.day}T00:00:00Z`), usdToFiat: "83" }));

  it("7522801164: every link on the list carries the currency it shows, USD included", () => {
    for (const fiat of ["usd", "inr"] as const) {
      const html = list(dead, held, fiat);
      for (const mint of Object.values(MINTS)) expect(html).toContain(`href="/scan/scan-m302-fixture/dead/${mint}?fiat=${fiat}"`);
      expect(html).toContain(`href="/scan/scan-m302-fixture?fiat=${fiat}"`);
    }
  });

  it("7522801164: the record's link back to the list carries its currency", () => {
    expect(record(MINTS.thad, null, "inr")).toContain('href="/scan/scan-m302-fixture/dead?fiat=inr"');
  });

  it("7524241395: in INR the chart, its table and its label are in rupees, each day at the rate at its start", () => {
    const html = record(MINTS.thad, null, "inr", thadDayRates);
    expect(html).toContain('data-fiat="inr"');
    expect(html).toMatch(/aria-label="Daily traded volume in INR, 17 days with trades: ₹/);
    expect(text(html)).toContain("Traded volume (INR)");
    expect(text(html)).toContain("Each day's volume × the hourly USD to INR rate at 00:00 UTC that day (FX: hourly, CoinGecko).");
    // the stored 934.1152693253855 USD × 83 on 14 Mar 2024 = 77,531.5673…, exact until display
    expect(text(html)).toMatch(/Mar 14, 2024 ₹77,531\.57/);
    expect(html).not.toMatch(/<text[^>]*>\$/);
  });

  it("7524241395: a day without a stored rate keeps the chart in US dollars and says why", () => {
    const html = record(MINTS.thad, null, "inr", thadDayRates.slice(1));
    expect(html).toContain('data-fiat="usd"');
    expect(text(html)).toContain("Some days in this series have no INR rate stored yet, so the chart and table stay in US dollars until they load.");
    expect(text(html)).toContain("Traded volume (USD)");
  });

  it("7524241395: USD shows no FX note", () => {
    expect(record(MINTS.thad)).not.toContain('data-testid="dead-chart-fx"');
  });
});
