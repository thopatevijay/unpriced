"use client";
// M3-05: matches the Koinly rows (held on this device) to this scan's events, in the browser. The scan's events are
// read from the events API (every page of `all`, and of `spam` to tell spam apart); those requests carry only the
// scan id, the page cursor, the view and the currency. No Koinly row, hash or count is sent.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { eventKey, matchKoinlyRows, type MatchEvent, type MatchResult } from "@/core/exports/koinly-missing-rates";
import type { EventResponse } from "@/core/scans/api-schemas";
import { fetchFixPage } from "../api";
import { useKoinlyFile } from "./koinly-store";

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
  result: MatchResult;
  /** Every event of the scan (fix-list order: value at stake, descending). */
  all: EventResponse[];
  /** How many of them a Koinly row matched (the "Only my Koinly errors" count). */
  shown: number;
  keys: ReadonlySet<string>;
  /** Matched events whose every matched row is their SOL/USDC/USDT side (marked as such). */
  refKeys: ReadonlySet<string>;
  total: number;
}

/** Events every matched row of which is `already_priced` (the SOL/USDC/USDT side of the transaction). */
export function referenceOnlyKeys(result: MatchResult): Set<string> {
  const ref = new Set<string>();
  const other = new Set<string>();
  for (const r of result.rows) {
    if (!r.event || r.status === "unmatched") continue;
    const k = eventKey(r.event.signature, r.event.ixIndex);
    (r.status === "already_priced" ? ref : other).add(k);
  }
  return new Set([...ref].filter((k) => !other.has(k)));
}

/** Events a Koinly row was matched to, in the order given (value at stake, descending). */
export function koinlyOnlyEvents(events: readonly EventResponse[], keys: ReadonlySet<string>): EventResponse[] {
  return events.filter((e) => keys.has(eventKey(e.signature, e.ixIndex)));
}

export function useKoinlyMatch(id: string, fiat: string) {
  const file = useKoinlyFile();
  const ready = file.status === "ready";
  const query = useQuery({
    queryKey: ["koinly-events", id, fiat],
    queryFn: async () => {
      const [all, spam] = await Promise.all([allEvents(id, "all", fiat), allEvents(id, "spam", "usd")]);
      return { all, spamKeys: new Set(spam.map((e) => eventKey(e.signature, e.ixIndex))) };
    },
    enabled: ready,
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev,
  });
  const match = useMemo((): KoinlyMatch | null => {
    if (file.status !== "ready" || !query.data) return null;
    const result = matchKoinlyRows(file.rows, toMatchEvents(query.data.all, query.data.spamKeys));
    const keys = new Set(result.eventKeys);
    return { result, all: query.data.all, shown: koinlyOnlyEvents(query.data.all, keys).length, keys, refKeys: referenceOnlyKeys(result), total: file.rows.length };
  }, [file, query.data]);
  return { file, query, match };
}
