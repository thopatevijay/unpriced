// Display formatting (docs/design/README.md §9). Amounts stay raw u64 + decimals until here, and the exact
// decimal string comes from bigint arithmetic (src/core/amount.ts); only the compact list form uses a float.
// M3-06 adds the user's locale; today everything is English.
import { formatRawAmount } from "@/core/amount";

const LOCALE = "en";
/** Day-month-year order, as the design specs write dates ("5 Dec 2026, 16:04"). */
const DATE_LOCALE = "en-GB";

/** First 6 and last 6 characters around an ellipsis: `5EAsWQ…3Lpump`. */
export function shortenMiddle(value: string, keep = 6): string {
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

/** The exact amount, grouped: `7,818,946.429966`. */
export function exactAmount(raw: string, decimals: number): string {
  const [whole = "0", fraction] = formatRawAmount(raw, decimals).split(".");
  const grouped = BigInt(whole).toLocaleString(LOCALE);
  return fraction ? `${grouped}.${fraction}` : grouped;
}

const compactFormat = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumSignificantDigits: 4 });
const smallFormat = new Intl.NumberFormat(LOCALE, { maximumSignificantDigits: 4 });

/** The list form: `7.8M`, `0.5543`, `0.000005`. Never scientific notation. */
export function compactAmount(raw: string, decimals: number): string {
  const exact = formatRawAmount(raw, decimals);
  const n = Number(exact);
  if (n === 0) return "0";
  return n >= 1000 ? compactFormat.format(n) : smallFormat.format(n);
}

export function formatCount(n: number): string {
  return n.toLocaleString(LOCALE);
}

const localFormat = new Intl.DateTimeFormat(DATE_LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});
const utcFormat = new Intl.DateTimeFormat(DATE_LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** "5 Dec 2026, 16:04 GMT+5:30" in the viewer's zone, and "5 Dec 2026, 10:34" in UTC. */
export function dateTimeParts(iso: string): { local: string; utc: string } {
  const d = new Date(iso);
  return { local: localFormat.format(d), utc: `${utcFormat.format(d)} UTC` };
}

const dateOnly = new Intl.DateTimeFormat(DATE_LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function formatDateUtc(iso: string): string {
  return dateOnly.format(new Date(iso));
}

/** "HH:MM" in UTC, or "HH:MM GMT+5:30" in the viewer's zone (with its zone name). */
export function clockTime(date: Date, timeZone?: string): string {
  const timeZoneName = timeZone ? undefined : ("short" as const);
  return new Intl.DateTimeFormat(DATE_LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone, timeZoneName }).format(date);
}

/** "3 minutes ago" style, for the cached-scan line only (never for event times). */
export function timeAgo(from: Date, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - from.getTime()) / 1000));
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  if (seconds < 60) return rtf.format(-seconds, "second");
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  return rtf.format(-Math.round(seconds / 3600), "hour");
}
