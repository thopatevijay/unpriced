"use client";
// Polling of GET /api/scans/:id (ADR 0010). The interval comes from `pollInterval`; TanStack Query skips
// interval fetches while `document.visibilityState === "hidden"` (refetchIntervalInBackground: false) and
// refetches once on return. Nothing polls after a terminal status or a 404.
import { useInfiniteQuery, useQuery, type Query } from "@tanstack/react-query";
import { useState } from "react";
import { useNow } from "@/app/lib/use-browser";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";
import { fetchEvents, fetchScan, ScanNotFoundError } from "./api";
import { isTerminal, pollInterval } from "./polling";

export function useScanStatus(id: string) {
  const [startedAt] = useState(() => Date.now());
  const now = useNow(1000);
  const intervalFor = (query: Query<ScanStatusResponse, Error>) => {
    return pollInterval({
      status: query.state.data?.status,
      elapsedMs: Date.now() - startedAt,
      notFound: query.state.error instanceof ScanNotFoundError,
    });
  };
  const query = useQuery({
    queryKey: ["scan", id],
    queryFn: () => fetchScan(id),
    retry: false,
    refetchInterval: intervalFor,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: (q) => intervalFor(q) !== false,
    refetchOnReconnect: (q) => intervalFor(q) !== false,
  });
  const notFound = query.error instanceof ScanNotFoundError;
  const nextPollMs = isTerminal(query.data?.status) ? false : pollInterval({ status: query.data?.status, elapsedMs: now - startedAt, notFound });
  return { query, nextPollMs, notFound, now };
}

export function useScanEvents(id: string) {
  return useInfiniteQuery({
    queryKey: ["events", id],
    queryFn: ({ pageParam }) => fetchEvents(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
  });
}
