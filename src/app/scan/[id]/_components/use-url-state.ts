"use client";
// The fix list's view state lives in the URL (fix-list.md): `?fiat=`, `?tier=`, `?reason=` and the open receipt
// `?receipt=<legId>`, so a link reproduces the view. Writes use the History API, which Next.js syncs with
// `useSearchParams` without a server round trip. Filters and currency replace the entry; opening a receipt pushes
// one, so browser Back closes the drawer before leaving the page. The currency is also kept in local storage (M3-06):
// a page opened without `?fiat=` takes the last chosen one.
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo } from "react";
import { FIAT_STORAGE_KEY, storedFiat } from "@/app/lib/currency-options";
import { DEFAULT_FIAT, isSupportedFiat, type Fiat } from "@/core/pricing/currencies";
import { NEEDS_REVIEW_REASONS, PRICE_TIERS, type NeedsReviewReason, type PriceTier } from "@/core/pricing/types";

export interface FixUrlState {
  fiat: Fiat;
  tiers: PriceTier[];
  reason: NeedsReviewReason | null;
  receipt: number | null;
}

function parse(params: URLSearchParams): FixUrlState {
  const fiat = (params.get("fiat") ?? "").toLowerCase();
  const tiers = (params.get("tier") ?? "").split(",").filter((x): x is PriceTier => (PRICE_TIERS as readonly string[]).includes(x));
  const reason = params.get("reason");
  const receipt = Number(params.get("receipt"));
  return {
    fiat: isSupportedFiat(fiat) ? fiat : DEFAULT_FIAT,
    tiers: [...new Set(tiers)],
    reason: (NEEDS_REVIEW_REASONS as readonly string[]).includes(reason ?? "") ? (reason as NeedsReviewReason) : null,
    receipt: Number.isSafeInteger(receipt) && receipt > 0 ? receipt : null,
  };
}

function remember(fiat: Fiat): void {
  try {
    window.localStorage.setItem(FIAT_STORAGE_KEY, fiat);
  } catch {
    // storage off (private mode, quota): the URL still carries the choice
  }
}

function recalled(): Fiat | null {
  try {
    return storedFiat(window.localStorage.getItem(FIAT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function write(next: Partial<FixUrlState>, mode: "push" | "replace"): void {
  const url = new URL(window.location.href);
  const set = (key: string, value: string | null) => (value ? url.searchParams.set(key, value) : url.searchParams.delete(key));
  if (next.fiat !== undefined) {
    set("fiat", next.fiat === DEFAULT_FIAT ? null : next.fiat);
    remember(next.fiat);
  }
  if (next.tiers !== undefined) set("tier", next.tiers.length > 0 ? next.tiers.join(",") : null);
  if (next.reason !== undefined) set("reason", next.reason);
  if (next.receipt !== undefined) set("receipt", next.receipt === null ? null : String(next.receipt));
  const href = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "push") window.history.pushState(null, "", href);
  else window.history.replaceState(null, "", href);
}

export function useFixUrlState() {
  const params = useSearchParams();
  const state = useMemo(() => parse(new URLSearchParams(params.toString())), [params]);
  const update = useCallback((next: Partial<FixUrlState>, mode: "push" | "replace" = "replace") => write(next, mode), []);
  const hasFiat = params.has("fiat");
  useEffect(() => {
    const stored = hasFiat ? null : recalled();
    if (stored && stored !== DEFAULT_FIAT) write({ fiat: stored }, "replace");
  }, [hasFiat]);
  return { state, update };
}
