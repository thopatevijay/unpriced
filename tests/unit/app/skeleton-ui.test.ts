// M1-05: the pure parts of the skeleton UI (polling cadence, wallet check, copy lookup, error mapping,
// progress view model, amount formatting).
import { describe, expect, it } from "vitest";
import { compactAmount, exactAmount, shortenMiddle } from "@/app/lib/format";
import { hasMessage, t } from "@/app/lib/messages";
import { retryAfterSeconds, startErrorFor } from "@/app/lib/start-errors";
import { checkWallet, normaliseWalletInput } from "@/app/lib/wallet-input";
import { pollInterval } from "@/app/scan/[id]/_components/polling";
import { currentStepIndex, pricedCounter, quarterPercent, stepStates, txCounter } from "@/app/scan/[id]/_components/view-model";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";

const WALLET = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";

describe("pollInterval (ADR 0010)", () => {
  it("polls every 2 s for the first 2 minutes, then 5 s, then 10 s after 5 minutes", () => {
    expect(pollInterval({ status: "reading", elapsedMs: 0, notFound: false })).toBe(2000);
    expect(pollInterval({ status: "reading", elapsedMs: 119_999, notFound: false })).toBe(2000);
    expect(pollInterval({ status: "reading", elapsedMs: 120_000, notFound: false })).toBe(5000);
    expect(pollInterval({ status: "waiting_for_data", elapsedMs: 300_000, notFound: false })).toBe(10_000);
    expect(pollInterval({ status: undefined, elapsedMs: 0, notFound: false })).toBe(2000);
  });
  it("stops on a terminal status or a 404", () => {
    expect(pollInterval({ status: "complete", elapsedMs: 0, notFound: false })).toBe(false);
    expect(pollInterval({ status: "failed", elapsedMs: 0, notFound: false })).toBe(false);
    expect(pollInterval({ status: undefined, elapsedMs: 0, notFound: true })).toBe(false);
  });
});

describe("wallet input", () => {
  it("trims spaces and a solana: prefix", () => {
    expect(normaliseWalletInput(` solana:${WALLET}?amount=1 `)).toBe(WALLET);
    expect(normaliseWalletInput(`${WALLET.slice(0, 10)} ${WALLET.slice(10)}`)).toBe(WALLET);
  });
  it("accepts base58 of 32 to 44 characters and names a bad character", () => {
    expect(checkWallet(WALLET)).toEqual({ ok: true });
    expect(checkWallet(WALLET.slice(0, 20))).toEqual({ ok: false, reason: "invalidAddress" });
    expect(checkWallet(`${WALLET.slice(0, 40)}0OIl`)).toEqual({ ok: false, reason: "invalidCharacter", char: "0" });
  });
});

describe("messages", () => {
  it("substitutes values, groups numbers and picks plurals", () => {
    expect(t("scanProgress.counter.transactionsValue", { read: 4000, total: 8622 })).toBe("4,000 of 8,622");
    expect(t("scanProgress.events.count", { count: 1 })).toBe("1 event read.");
    expect(t("scanProgress.events.count", { count: 1208 })).toBe("1,208 events read.");
    expect(hasMessage("eventKind.swap")).toBe(true);
    expect(hasMessage("eventKind.nope")).toBe(false);
  });
});

describe("start errors", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  it("maps each API error to its designed banner", () => {
    const rl = startErrorFor(429, "rate_limited", "1800", now);
    expect(rl).toMatchObject({ kind: "banner", code: "rate_limited", title: "Too many scans from this network" });
    expect(rl.kind === "banner" && rl.body).toMatch(/\(30 min\)\.$/);
    expect(startErrorFor(503, "daily_cap", "50400", now)).toMatchObject({ code: "daily_cap", body: expect.stringContaining("after 00:00 UTC") });
    expect(startErrorFor(403, "bot", null, now)).toMatchObject({ code: "bot_check" });
    expect(startErrorFor(400, "invalid_wallet", null, now)).toEqual({ kind: "inline" });
    expect(startErrorFor(500, "internal", null, now)).toMatchObject({ code: "internal" });
    expect(retryAfterSeconds("Wed, 21 Oct 2015 07:28:00 GMT")).toBeNull();
  });
});

const scan = (over: Partial<ScanStatusResponse>): ScanStatusResponse => ({
  id: "0123456789abcdefghjkmnpqrstvwxyz",
  wallet: WALLET,
  status: "reading",
  historyCoverage: null,
  historyCoverageReason: null,
  historyGapTransactions: null,
  legsTotal: null,
  pricingCoverage: {},
  counters: { txTotal: 0, txRead: 0, legsPriced: 0, cgCalls: 0, cgCacheHits: 0, heliusCredits: 0, stepCount: 1 },
  errorCode: null,
  createdAt: "2026-12-06T10:00:00.000Z",
  updatedAt: "2026-12-06T10:00:00.000Z",
  expiresAt: "2027-01-05T10:00:00.000Z",
  ...over,
});

describe("progress view model", () => {
  it("counts before the pre-flight total, then shows read of total", () => {
    expect(txCounter(scan({ status: "queued" }))).toEqual({ kind: "hidden" });
    expect(txCounter(scan({}))).toEqual({ kind: "counting" });
    const counters = { txTotal: 208, txRead: 50, legsPriced: 0, cgCalls: 0, cgCacheHits: 0, heliusCredits: 0, stepCount: 1 };
    expect(txCounter(scan({ counters }))).toEqual({ kind: "value", read: 50, total: 208 });
    // Once the read is done the counter is the final count alone, never "100 of 208".
    expect(txCounter(scan({ status: "complete", historyCoverage: "complete", counters: { ...counters, txRead: 100 } }))).toEqual({ kind: "final", read: 100 });
  });
  it("derives step states, including paused and stopped scans", () => {
    expect(currentStepIndex(scan({ status: "queued" }))).toBe(-1);
    expect(stepStates(scan({ status: "pricing", historyCoverage: "complete" }))).toEqual({ reading: "done", pricing: "current", recording: "next" });
    expect(stepStates(scan({ status: "failed" }))).toEqual({ reading: "stopped", pricing: "next", recording: "next" });
    // Pricing that priced nothing and called CoinGecko 0 times is never ticked.
    expect(stepStates(scan({ status: "complete", historyCoverage: "complete" }))).toEqual({ reading: "done", pricing: "noop", recording: "done" });
    const priced = { txTotal: 9, txRead: 9, legsPriced: 4, cgCalls: 2, cgCacheHits: 0, heliusCredits: 0, stepCount: 3 };
    expect(stepStates(scan({ status: "complete", historyCoverage: "complete", counters: priced }))).toEqual({ reading: "done", pricing: "done", recording: "done" });
  });
  it("shows token movements priced of the API's total, never an estimate", () => {
    const counters = { txTotal: 9, txRead: 9, legsPriced: 120, cgCalls: 4, cgCacheHits: 0, heliusCredits: 0, stepCount: 2 };
    expect(pricedCounter(scan({ status: "reading" }))).toEqual({ kind: "pending" });
    expect(pricedCounter(scan({ status: "failed" }))).toEqual({ kind: "notStarted" });
    const pricing = { status: "pricing" as const, historyCoverage: "complete" as const, counters };
    expect(pricedCounter(scan({ ...pricing, legsTotal: 300 }))).toEqual({ kind: "value", priced: 120, total: 300, bar: true });
    expect(pricedCounter(scan({ ...pricing, status: "waiting_for_data", legsTotal: 300 }))).toEqual({ kind: "value", priced: 120, total: 300, bar: true });
    // Total unknown: the "of {total}" value and its bar are hidden.
    expect(pricedCounter(scan({ ...pricing, legsTotal: null }))).toEqual({ kind: "soFar", priced: 120 });
    expect(pricedCounter(scan({ ...pricing, status: "recording", legsTotal: 300 }))).toEqual({ kind: "value", priced: 120, total: 300, bar: false });
    expect(pricedCounter(scan({ status: "complete", historyCoverage: "complete", legsTotal: 0 }))).toEqual({ kind: "none" });
    expect(t("scanProgress.counter.pricedValue", { priced: 1200, total: 8622 })).toBe("1,200 of 8,622");
  });
  it("announces quarters only", () => {
    expect([0, 24, 49, 50, 99, 100].map((r) => quarterPercent(r, 100))).toEqual([0, 0, 25, 50, 75, 100]);
    expect(quarterPercent(5, 0)).toBe(0);
  });
});

describe("format", () => {
  it("formats amounts from raw + decimals", () => {
    expect(exactAmount("7818946429966", 6)).toBe("7,818,946.429966");
    expect(compactAmount("7818946429966", 6)).toBe("7.819M");
    expect(compactAmount("554312780", 9)).toBe("0.5543");
    expect(compactAmount("5000", 9)).toBe("0.000005");
    expect(compactAmount("0", 9)).toBe("0");
    expect(shortenMiddle("5EAsWQNYjJNfFxUeCqtBXw5muLhWAup8JYfBeV3Lpump")).toBe("5EAsWQ…3Lpump");
  });
});
