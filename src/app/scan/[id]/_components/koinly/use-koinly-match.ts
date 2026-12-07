"use client";
// M3-05 / M3-08: matches the Koinly rows (held on this device) to this scan's events, in the browser. The scan's
// events are read from the events API (every page of `all`, and of `spam` to tell spam apart); those requests carry
// only the scan id, the page cursor, the view and the currency. Matching runs in the Koinly Web Worker: the main thread
// posts the rows string and the events, and receives only the match result. No Koinly row, hash or count is sent.
import { useQuery } from "@tanstack/react-query";
import { eventKey, type MatchEvent } from "@/core/exports/koinly-missing-rates";
import type { EventResponse } from "@/core/scans/api-schemas";
import { fetchFixPage } from "../api";
import { matchInWorker, useKoinlyFile } from "./koinly-store";
import type { MatchSummary } from "./koinly-worker-core";

/** At most this many pages of 50 are read for matching (a scan holds at most a few thousand events). */
const MAX_PAGES = 200;

async function allEvents(id: string, view: "all" | "spam", fiat: string): Promise<EventResponse[]> {
  const out: EventResponse[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetchFixPage(id, { view, fiat }, cursor);
    out.push(...res.events);
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return out;
}

/** The events API's shape → the matcher's. */
export function toMatchEvents(events: readonly EventResponse[], spamKeys: ReadonlySet<string>): MatchEvent[] {
  return events.map((e) => ({
    signature: e.signature,
    ixIndex: e.ixIndex,
    spam: spamKeys.has(eventKey(e.signature, e.ixIndex)),
    legs: e.legs.map((l) => ({ n: l.n, mint: l.mint, symbol: l.symbol, role: l.role, tier: l.price?.tier ?? null, reason: l.price?.reason ?? null })),
  }));
}

export interface KoinlyMatch {
  result: MatchSummary;
  /** Every event of the scan (fix-list order: value at stake, descending). */
  all: EventResponse[];
  /** How many of them a Koinly row matched (the "Only my Koinly errors" count). */
  shown: number;
  keys: ReadonlySet<string>;
  /** Matched events whose every matched row is their SOL/USDC/USDT side (marked as such). */
  refKeys: ReadonlySet<string>;
  total: number;
}

/** Events a Koinly row was matched to, in the order given (value at stake, descending). */
export function koinlyOnlyEvents(events: readonly EventResponse[], keys: ReadonlySet<string>): EventResponse[] {
  return events.filter((e) => keys.has(eventKey(e.signature, e.ixIndex)));
}

/** The worker's match result with the scan's events → what the fix list shows. */
export function toKoinlyMatch(result: MatchSummary, all: EventResponse[], total: number): KoinlyMatch {
  const keys = new Set(result.eventKeys);
  return { result, all, shown: koinlyOnlyEvents(all, keys).length, keys, refKeys: new Set(result.refKeys), total };
}

export function useKoinlyMatch(id: string, fiat: string) {
  const file = useKoinlyFile();
  const ready = file.status === "ready";
  const fileId = ready ? file.id : 0;
  const events = useQuery({
    queryKey: ["koinly-events", id, fiat],
    queryFn: async () => {
      const [all, spam] = await Promise.all([allEvents(id, "all", fiat), allEvents(id, "spam", "usd")]);
      return { all, spamKeys: new Set(spam.map((e) => eventKey(e.signature, e.ixIndex))) };
    },
    enabled: ready,
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev,
  });
  const matched = useQuery({
    queryKey: ["koinly-match", id, fiat, fileId, events.dataUpdatedAt],
    queryFn: async () => {
      if (file.status !== "ready" || !events.data) throw new Error("nothing to match");
      const result = await matchInWorker(file.rows, toMatchEvents(events.data.all, events.data.spamKeys));
      return toKoinlyMatch(result, events.data.all, file.kept);
    },
    enabled: ready && events.data !== undefined,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    // Keep the last result while the currency changes; never show another file's result.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[3] === fileId ? prev : undefined),
  });
  const retry = () => void (events.isError ? events.refetch() : matched.refetch());
  return {
    file,
    match: ready ? (matched.data ?? null) : null,
    loading: events.isFetching || matched.isFetching,
    failed: events.isError || matched.isError,
    retry,
  };
}
