// M3-05 AC4 (component test): with the fixture Koinly file matched to the pumpfun-trader golden scan, the fix list's
// "Only my Koinly errors" filter shows exactly the matched events, each marked; the full list marks the same events
// and no others; the filter button carries the count; the panel states the summary and the unmatched rows' reasons.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FixSummary } from "@/core/scans/api-schemas";
import { goldenEventResponses, koinlySample } from "../../../../../../tests/helpers/koinly-missing";
import { FixListBody, TierFilter } from "../FixList";
import { KoinlyOnlyRows, KoinlySummary } from "./KoinlyPanel";
import { handleMatch, handleParse } from "./koinly-worker-core";
import { toKoinlyMatch, toMatchEvents } from "./use-koinly-match";

const all = goldenEventResponses();
// The worker's two steps, as the page runs them (M3-08): parse, then match the rows string to the scan's events.
const parsed = await handleParse(new Blob([koinlySample()]));
if (!parsed.ok) throw new Error("fixture did not parse");
const reply = handleMatch(parsed.rows, toMatchEvents(all, new Set()));
if (!reply.ok) throw new Error("fixture did not match");
const match = toKoinlyMatch(reply.result, all, parsed.kept);
const { keys, refKeys } = match;

/** The `data-event` keys of the rendered rows (each row renders as a card and a table row). */
const rowKeys = (html: string, attr = "data-event") => new Set([...html.matchAll(new RegExp(`${attr}="([^"]+)"`, "g"))].map((m) => m[1]));
const marked = (html: string) => new Set([...html.matchAll(/data-event="([^"]+)" data-koinly="true"/g)].map((m) => m[1]));
const noop = () => undefined;

describe("Only my Koinly errors", () => {
  it("shows exactly the matched events, all marked", () => {
    const html = renderToStaticMarkup(createElement(KoinlyOnlyRows, { all, keys, fiat: "usd", onOpen: noop }));
    expect(keys.size).toBe(16);
    expect(rowKeys(html)).toEqual(keys);
    expect(marked(html)).toEqual(keys);
    expect(html.match(/data-testid="fix-row"/g)).toHaveLength(2 * 16);
  });

  it("marks the event matched only by its USDC side as such", () => {
    expect(refKeys.size).toBe(1);
    const html = renderToStaticMarkup(createElement(KoinlyOnlyRows, { all, keys, refKeys, fiat: "usd", onOpen: noop }));
    expect(html.match(/In your Koinly file: SOL, USDC or USDT side/g)).toHaveLength(2);
  });

  it("the full list marks the same events and no others", () => {
    const summary: FixSummary = { events: all.length, before: 0, after: 0, tiers: {}, reasons: {}, spam: 0, oldestBlockTime: null };
    const html = renderToStaticMarkup(createElement(FixListBody, { events: all, summary, fiat: "usd", tiers: [], reason: null, focusIndex: null, onOpen: noop, onClear: noop, marked: keys }));
    expect(rowKeys(html).size).toBe(all.length);
    expect(marked(html)).toEqual(keys);
  });

  it("the filter button appears with the count, pressed when on, and un-presses All", () => {
    const summary: FixSummary = { events: all.length, before: 0, after: 0, tiers: { own_fill: 3 }, reasons: {}, spam: 0, oldestBlockTime: null };
    const on = renderToStaticMarkup(createElement(TierFilter, { summary, tiers: [], reason: null, onTiers: noop, koinly: { on: true, count: 16, onToggle: noop } }));
    expect(on).toMatch(/aria-pressed="true"[^>]*data-testid="koinly-filter"/);
    expect(on).toContain("Only my Koinly errors, 16");
    expect(on.match(/aria-pressed="true"/g)).toHaveLength(1);
    const none = renderToStaticMarkup(createElement(TierFilter, { summary, tiers: [], reason: null, onTiers: noop }));
    expect(none).not.toContain("koinly-filter");
  });

  it("the summary states the fixed count, the uploads, and each unmatched row's reason", () => {
    const html = renderToStaticMarkup(createElement(KoinlySummary, { scanId: "abc", match, unmatchedOpen: true }));
    expect(html).toContain("12 of your 21 Koinly errors now have a price; fixed by 10 Custom Prices uploads.");
    expect(html).toContain('href="/scan/abc/export/koinly"');
    expect(html).toContain("17 rows of your file match 16 events in this scan");
    expect(html.match(/data-testid="koinly-unmatched-row"/g)).toHaveLength(4);
    expect(html).toContain("This transaction isn&#x27;t in this wallet&#x27;s scan.");
    expect(html).toContain("The transaction is in the scan, but it didn&#x27;t move this currency.");
  });
});
