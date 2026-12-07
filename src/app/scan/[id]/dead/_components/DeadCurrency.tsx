"use client";
// The currency select on the dead-token pages (M3-09, BL-01 7480918951 item 9): M3-06's picker. The choice is in the URL
// as `?fiat=` and in local storage, as on the fix list. Switching re-renders the same page from the database (values at
// the last trade × the stored hourly rate); it never starts a scan or calls CoinGecko itself. When the server started a
// background load for missing last-trade hours (BL-01 7482701452), the page re-reads itself every 5 s, like the fix
// list's `fxStatus: "loading"` re-poll, until the rates are in (paused while the tab is hidden, at most 2 minutes).
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useTransition } from "react";
import { FIAT_STORAGE_KEY, storedFiat } from "@/app/lib/currency-options";
import { DEFAULT_FIAT, type Fiat } from "@/core/pricing/currencies";
import { CurrencySwitch } from "../../_components/CurrencySwitch";

/** Rates still loading: re-read the page every 5 s, as the fix list does (M2-03 `fxStatus`). */
export const FX_REFRESH_MS = 5000;
/** At most 2 minutes of re-reads: a load that finds no rate leaves the honest FX-gap text, not a busy status. */
export const FX_REFRESH_MAX = 24;

/** What a tick of the re-read timer does, `n` being the visible ticks so far (1-based). */
export function fxRefreshTick(n: number, visible: boolean): "refresh" | "skip" | "stop" {
  if (n > FX_REFRESH_MAX) return "stop";
  return visible ? "refresh" : "skip";
}

/** Re-renders the server page while `loading`; stops once the page says the rates are in (or after the cap). */
function useFxRefresh(loading: boolean, refresh: () => void): void {
  useEffect(() => {
    if (!loading) return;
    let n = 0;
    const timer = window.setInterval(() => {
      const visible = document.visibilityState === "visible";
      if (visible) n += 1;
      const step = fxRefreshTick(n, visible);
      if (step === "stop") window.clearInterval(timer);
      else if (step === "refresh") refresh();
    }, FX_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loading, refresh]);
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

export function DeadCurrency({ fiat, ratesLoading = false }: { fiat: Fiat; ratesLoading?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const go = (next: Fiat) => {
    const q = new URLSearchParams(params.toString());
    if (next === DEFAULT_FIAT) q.delete("fiat");
    else q.set("fiat", next);
    const search = q.toString();
    startTransition(() => router.replace(`${pathname}${search ? `?${search}` : ""}`, { scroll: false }));
  };
  const hasFiat = params.has("fiat");
  useEffect(() => {
    // A page opened without `?fiat=` takes the last chosen currency (M3-06).
    const stored = hasFiat ? null : recalled();
    if (stored && stored !== DEFAULT_FIAT) go(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page open, like the fix list
  }, [hasFiat]);
  const refresh = useCallback(() => router.refresh(), [router]);
  useFxRefresh(ratesLoading, refresh);
  return (
    <div className="no-print" data-testid="dead-currency">
      <CurrencySwitch
        fiat={fiat}
        onChange={(next) => {
          remember(next);
          go(next);
        }}
        updating={pending}
        ratesLoading={ratesLoading}
      />
    </div>
  );
}
