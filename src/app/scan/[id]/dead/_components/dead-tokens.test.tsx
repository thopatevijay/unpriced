// M3-02 component tests: the dead-token list and record page rendered (server markup) from the `dead_records` rows and
// receipts M3-01's recording step stores for the recorded CoinGecko responses (tests/records/dump-dead-records.ts).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HeldAmount, StoredReceipt } from "@/adapters/db";
import type { DeadRecordRow } from "@/db/schema";
import { RECORD_FACTS } from "@/core/records/types";
import { DeadList } from "./DeadList";
import { DeadRecordView } from "./DeadRecordView";
import { endpointDocs, factViews, heldView, rulesMet } from "./view-model";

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
const record = (mint: string) =>
  renderToStaticMarkup(<DeadRecordView scan={scan} record={row(mint)} receipts={receiptsOf(row(mint))} held={heldView(null)} generatedAt={new Date("2026-12-07T12:00:00Z")} />);

describe("dead-token list (M3-02)", () => {
  const held = new Map<string, HeldAmount>([[MINTS.solc, { raw: "1234500000", decimals: 6 }]]);
  const html = renderToStaticMarkup(<DeadList scan={scan} records={dead} held={held} />);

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
    expect(t).toContain("1,234.5 tokens");
    expect(t).toContain("No price at the last trade was recorded");
  });

  it("shows Data by CoinGecko API", () => {
    expect(text(html)).toContain("Data by CoinGecko API");
    expect(html).toContain('href="https://www.coingecko.com/en/api"');
  });

  it("shows the empty state when the scan has no dead tokens", () => {
    const empty = renderToStaticMarkup(<DeadList scan={scan} records={[]} held={new Map()} />);
    expect(empty).toContain('data-testid="dead-empty"');
    expect(text(empty)).toContain("No tokens in this wallet stopped trading.");
    expect(text(empty)).toContain("A token is listed when it has had no regular trade for 30 days or more");
    expect(empty).not.toContain('data-testid="dead-row"');
    expect(text(empty)).toContain("Data by CoinGecko API");
  });

  it("says records are not written yet while the scan is still running", () => {
    const running = renderToStaticMarkup(<DeadList scan={{ ...scan, status: "pricing" }} records={[]} held={new Map()} />);
    expect(running).toContain('data-testid="dead-running"');
    expect(running).not.toContain('data-testid="dead-empty"');
  });

  it("keeps the incomplete-history and partial-recording notes visible", () => {
    const partial = renderToStaticMarkup(<DeadList scan={{ ...scan, status: "partial", historyCoverage: "pre_2022_gap" }} records={dead} held={held} />);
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

  it("maps each recording-step endpoint to its CoinGecko reference page", () => {
    expect(endpointDocs("/onchain/networks/solana/tokens/multi/a,b")).toMatch(/tokens-data-contract-addresses$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P/trades/range")).toMatch(/pool-trades-contract-address-range$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P")).toMatch(/pool-address$/);
    expect(endpointDocs("/onchain/networks/solana/pools/P/ohlcv/day")).toMatch(/pool-ohlcv-contract-address$/);
  });
});
