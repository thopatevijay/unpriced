"use client";
// CurrencySwitch (fix-list.md, M2-07 minimal form; M3-06 replaces it with the searchable picker) and FxLabel
// (README §9). The currency is in the URL as `?fiat=`; switching re-reads the values of the same scan, it never
// starts a new one. "FX: hourly, CoinGecko" shows whenever values were converted from USD, and opens its
// explanation in place.
import { useId, useState } from "react";
import { t } from "@/app/lib/messages";
import { FIAT_CURRENCIES, type Fiat } from "@/core/pricing/currencies";

interface Props {
  fiat: Fiat;
  onChange: (fiat: Fiat) => void;
  /** Values for a new currency are on their way: "Updating values to {fiat}…". */
  updating: boolean;
  /** Rates for this currency are still being loaded in the background. */
  ratesLoading: boolean;
}

export function FxLabel({ fiat }: { fiat: Fiat }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (fiat === "usd") return null;
  return (
    <span className="inline-grid gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="inline-flex min-h-target items-center self-start text-sm text-link underline underline-offset-2 md:min-h-target-dense"
        data-testid="fx-label"
      >
        {t("fx.label")}
      </button>
      <span id={id} hidden={!open} className="max-w-measure text-sm text-ink-muted">
        {t("fx.explain")}
      </span>
    </span>
  );
}

export function CurrencySwitch({ fiat, onChange, updating, ratesLoading }: Props) {
  const id = useId();
  const code = fiat.toUpperCase();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {t("fixList.currency.label")}
      </label>
      <select
        id={id}
        value={fiat}
        onChange={(e) => onChange(e.target.value as Fiat)}
        className="min-h-target rounded-sm border border-line-strong bg-surface px-3 text-ink md:min-h-target-dense"
        data-testid="currency-select"
      >
        {FIAT_CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c.toUpperCase()}
          </option>
        ))}
      </select>
      <span role="status" aria-live="polite" className="text-sm text-ink-muted" data-testid="currency-status">
        {updating ? t("fixList.loading.currency", { fiat: code }) : ratesLoading ? t("fixList.loading.currency", { fiat: code }) : ""}
      </span>
      <FxLabel fiat={fiat} />
    </div>
  );
}
