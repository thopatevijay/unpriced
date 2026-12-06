// Fiat currencies a report can be shown in (M2-03). Pure data: no framework, SDK or I/O (ADR 0001).
//
// Source: https://docs.coingecko.com/docs/fiat-currencies-support.md, table "All Coingecko Endpoints"
// (46 codes), checked 2026-12-06. Only these have history on `/coins/{id}/market_chart/range`, which the
// hourly FX table needs. The "Selected Endpoints Only" table (`ghs`, `kzt`, `egp`, `xof`, … added
// 20 Oct 2026; 34 rows on the page that day) works only on /simple/price, /simple/token_price and
// /exchange_rates, which are current prices: they are excluded, since a past trade can't be converted.

export const FIAT_CURRENCIES = [
  "usd", "aed", "ars", "aud", "bdt", "bhd", "bmd", "brl", "cad", "chf", "clp", "cny", "czk", "dkk", "eur", "gbp",
  "gel", "hkd", "huf", "idr", "ils", "inr", "jpy", "krw", "kwd", "lkr", "mmk", "mxn", "myr", "ngn", "nok", "nzd",
  "php", "pkr", "pln", "rub", "sar", "sek", "sgd", "thb", "try", "twd", "uah", "vef", "vnd", "zar",
] as const;

/** A lowercase CoinGecko `vs_currency` with hourly history. */
export type Fiat = (typeof FIAT_CURRENCIES)[number];

export const DEFAULT_FIAT: Fiat = "usd";

const FIAT_SET: ReadonlySet<string> = new Set(FIAT_CURRENCIES);

export function isSupportedFiat(code: string): code is Fiat {
  return FIAT_SET.has(code);
}
