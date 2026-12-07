"use client";
// The currency select on the dead-token pages (M3-09, BL-01 7480918951 item 9): M3-06's picker. The choice is in the URL
// as `?fiat=` and in local storage, as on the fix list. Switching re-renders the same page from the database (values at
// the last trade × the stored hourly rate); it never starts a scan, a rate load or any CoinGecko call.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useTransition } from "react";
import { FIAT_STORAGE_KEY, storedFiat } from "@/app/lib/currency-options";
import { DEFAULT_FIAT, type Fiat } from "@/core/pricing/currencies";
import { CurrencySwitch } from "../../_components/CurrencySwitch";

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

export function DeadCurrency({ fiat }: { fiat: Fiat }) {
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
  return (
    <div className="no-print" data-testid="dead-currency">
      <CurrencySwitch
        fiat={fiat}
        onChange={(next) => {
          remember(next);
          go(next);
        }}
        updating={pending}
        ratesLoading={false}
      />
    </div>
  );
}
