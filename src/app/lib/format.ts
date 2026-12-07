// Display formatting (docs/design/README.md §9), in the viewer's locale. Amounts stay raw u64 + decimals until here,
// and the exact decimal string comes from bigint arithmetic (src/core/amount.ts); only the compact list form uses a
// float. Every helper takes an optional `locale` (tests pin one); by default it is the browser's language, and "en"
// where there is no browser (server render, tests). Time zones default to the viewer's own.
import { formatRawAmount } from "@/core/amount";

const SERVER_LOCALE = "en";

/**
 * The viewer's formatting locale: the browser's first language, or "en" outside a browser. (Node 21+ has a
 * `navigator` too, carrying the server machine's locale, so the check is for `window`.)
 */
export function viewerLocale(): string {
  if (typeof window !== "undefined" && typeof navigator.language === "string" && navigator.language) return navigator.language;
  return SERVER_LOCALE;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = numberFormats.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, f);
  }
  return f;
}

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = dateFormats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, f);
  }
  return f;
}

/** First 6 and last 6 characters around an ellipsis: `5EAsWQ…3Lpump`. */
export function shortenMiddle(value: string, keep = 6): string {
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

function decimalSeparator(locale: string): string {
  return numberFormat(locale, {}).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";
}

/**
 * The exact amount, grouped per locale: `7,818,946.429966` (`en`), `78,18,946.429966` (`en-IN`). Built from the
 * bigint decimal string: the whole part is grouped as a bigint, the fraction is copied digit for digit.
 */
export function exactAmount(raw: string, decimals: number, locale = viewerLocale()): string {
  const [whole = "0", fraction] = formatRawAmount(raw, decimals).split(".");
  const grouped = BigInt(whole).toLocaleString(locale);
  return fraction ? `${grouped}${decimalSeparator(locale)}${fraction}` : grouped;
}

/** The list form: `7.8M`, `0.5543`, `0.000005`. Never scientific notation. */
export function compactAmount(raw: string, decimals: number, locale = viewerLocale()): string {
  const n = Number(formatRawAmount(raw, decimals));
  if (n === 0) return numberFormat(locale, {}).format(0);
  return n >= 1000
    ? numberFormat(locale, { notation: "compact", maximumSignificantDigits: 4 }).format(n)
    : numberFormat(locale, { maximumSignificantDigits: 4 }).format(n);
}

export function formatCount(n: number, locale = viewerLocale()): string {
  return numberFormat(locale, {}).format(n);
}

const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const HM: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const HMS: Intl.DateTimeFormatOptions = { ...HM, second: "2-digit" };

export interface ZoneOptions {
  locale?: string;
  /** IANA zone; the viewer's own when omitted. */
  timeZone?: string;
}

/**
 * Lists (README §9): "5 Dec 2026, 16:04 IST" in the viewer's zone, with the zone name the locale knows ("IST" in
 * `en-IN`, "GMT+5:30" where the locale has no short name), and "5 Dec 2026, 10:34 UTC".
 */
export function dateTimeParts(iso: string, { locale = viewerLocale(), timeZone }: ZoneOptions = {}): { local: string; utc: string } {
  const d = new Date(iso);
  return {
    local: dateFormat(locale, { ...DAY, ...HM, timeZone, timeZoneName: "short" }).format(d),
    utc: `${dateFormat(locale, { ...DAY, ...HM, timeZone: "UTC" }).format(d)} UTC`,
  };
}

export function formatDateUtc(iso: string, locale = viewerLocale()): string {
  return dateFormat(locale, { ...DAY, timeZone: "UTC" }).format(new Date(iso));
}

/** "HH:MM" in UTC (`timeZone: "UTC"`), or "HH:MM IST" in the viewer's zone with its zone name. */
export function clockTime(date: Date, timeZone?: string, locale = viewerLocale()): string {
  const timeZoneName = timeZone ? undefined : ("short" as const);
  return dateFormat(locale, { ...HM, timeZone, timeZoneName }).format(date);
}

/** Receipts (README §9): "5 Dec 2026, 16:04:22 IST (10:34:22 UTC)", local and UTC to the second. */
export function receiptTime(iso: string, { locale = viewerLocale(), timeZone }: ZoneOptions = {}): string {
  const d = new Date(iso);
  const local = dateFormat(locale, { ...DAY, ...HMS, timeZone, timeZoneName: "short" }).format(d);
  return `${local} (${dateFormat(locale, { ...HMS, timeZone: "UTC" }).format(d)} UTC)`;
}

function money(fiat: string, locale: string, unit: boolean): Intl.NumberFormat {
  const currency = fiat.toUpperCase();
  return unit
    ? numberFormat(locale, { style: "currency", currency, maximumSignificantDigits: 4 })
    : numberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * A fiat amount from an exact decimal string (README §9): two fraction digits for totals (`$30.99`, `₹1,23,456.78` in
 * `en-IN`); a value under 1 that would round to 0.00 keeps four significant digits instead, so it never reads as zero.
 */
export function formatMoney(value: string, fiat: string, locale = viewerLocale()): string {
  const n = Number(value);
  return money(fiat, locale, n !== 0 && Math.abs(n) < 0.005).format(n);
}

/** A unit price: four significant digits under 1 (`$0.000003964`), two fraction digits otherwise; never exponent. */
export function formatUnitPrice(value: string, fiat: string, locale = viewerLocale()): string {
  const n = Number(value);
  return money(fiat, locale, n !== 0 && Math.abs(n) < 1).format(n);
}

/** Leading fraction zeros from which a unit price is shown compact: `$0.0₈3964` for `$0.000000003964`. */
export const COMPACT_ZEROS = 6;
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/**
 * A unit price for display plus its full value (README §9). Very small prices (6+ zeros after the decimal point)
 * show the zero run as a count, `$0.0₈3964`, and `full` is every digit of the stored decimal string, `$0.000000003964`,
 * for the tooltip and screen readers. Above that, `text` and `full` are both `formatUnitPrice`.
 */
export function unitPriceParts(value: string, fiat: string, locale = viewerLocale()): { text: string; full: string; compact: boolean } {
  const text = formatUnitPrice(value, fiat, locale);
  const zeros = /^-?0\.(0*)[1-9]/.exec(value.trim())?.[1]?.length ?? 0;
  if (zeros < COMPACT_ZEROS) return { text, full: text, compact: false };
  const currency = fiat.toUpperCase();
  // A numeric string keeps every digit (Intl.NumberFormat v3, ES2023); no float on the way.
  const exact = value.trim() as Intl.StringNumericLiteral;
  const full = numberFormat(locale, { style: "currency", currency, maximumFractionDigits: 100 }).format(exact);
  const parts = numberFormat(locale, { style: "currency", currency, maximumSignificantDigits: 4 }).formatToParts(exact);
  const sub = String(zeros).replace(/\d/g, (d) => SUBSCRIPT[Number(d)]!);
  const short = parts.map((p) => (p.type === "fraction" ? `0${sub}${p.value.slice(zeros)}` : p.value)).join("");
  return { text: short, full, compact: true };
}

/** A plain decimal string with at most `digits` significant digits, never in exponent notation: `0.00000007089`. */
export function significant(value: string, digits = 4, locale = viewerLocale()): string {
  return numberFormat(locale, { maximumSignificantDigits: digits }).format(Number(value));
}

/** "3 minutes ago" style, for the cached-scan line only (never for event times). */
export function timeAgo(from: Date, now: Date = new Date(), locale = viewerLocale()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - from.getTime()) / 1000));
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (seconds < 60) return rtf.format(-seconds, "second");
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  return rtf.format(-Math.round(seconds / 3600), "hour");
}
