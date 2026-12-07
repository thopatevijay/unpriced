// The currency picker's options (M3-06): only the M2-03 list (currencies with CoinGecko hourly history), each with its
// name in the UI language, searchable by code and name. Pure: no React, no storage.
import { FIAT_CURRENCIES, isSupportedFiat, type Fiat } from "@/core/pricing/currencies";

export interface CurrencyOption {
  code: Fiat;
  /** "Indian Rupee": Intl.DisplayNames in the UI language; the upper-case code where Intl has no name. */
  name: string;
}

export function currencyOptions(locale: string): CurrencyOption[] {
  const names = new Intl.DisplayNames([locale], { type: "currency", fallback: "code" });
  return FIAT_CURRENCIES.map((code) => ({ code, name: names.of(code.toUpperCase()) ?? code.toUpperCase() }));
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * Options matching `query` by code or by any word of the name ("in", "rupee", "real", "bolivar"), codes that start
 * with the query first. Never returns a currency outside `options`, so never one outside the M2-03 list.
 */
export function filterCurrencies(options: readonly CurrencyOption[], query: string): CurrencyOption[] {
  const q = fold(query);
  if (!q) return [...options];
  const byCode = options.filter((o) => o.code.startsWith(q));
  const byName = options.filter((o) => !o.code.startsWith(q) && (o.code.includes(q) || fold(o.name).includes(q)));
  return [...byCode, ...byName];
}

/** The local-storage key for the last chosen currency (the URL's `?fiat=` wins over it). */
export const FIAT_STORAGE_KEY = "unpriced.fiat";

/** A stored value, if it is still a supported currency. */
export function storedFiat(value: string | null): Fiat | null {
  const v = (value ?? "").toLowerCase();
  return isSupportedFiat(v) ? v : null;
}
