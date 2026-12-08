"use client";
// A record time in the viewer's zone and UTC to the second (README §9 "Dates and time zones"). The server knows no
// viewer zone, so its render (and a print made before hydration) shows UTC only; the browser adds the local time.
import { useSyncExternalStore } from "react";
import { receiptTime } from "@/app/lib/format";
import "./local-time.css";

const noop = () => () => {};

function utcSeconds(iso: string): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(d);
  return `${date}, ${time} UTC`;
}

/** The viewer's local time of day with its zone, e.g. "18:55:02 GMT+5:30". */
function localSeconds(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(new Date(iso));
}

export function LocalTime({ iso, dateOnly = false }: { iso: string; dateOnly?: boolean }) {
  const browser = useSyncExternalStore(noop, () => true, () => false);
  if (dateOnly || !browser) {
    const text = dateOnly ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso)) : utcSeconds(iso);
    return (
      <time dateTime={iso} suppressHydrationWarning>
        {text}
      </time>
    );
  }
  // Screen: local first, UTC in brackets. Print (dead-tokens.md): UTC first, the local time in brackets (M3-08).
  return (
    <time dateTime={iso} suppressHydrationWarning>
      <span className="time-screen">{receiptTime(iso)}</span>
      <span className="time-print">
        {utcSeconds(iso)} ({localSeconds(iso)})
      </span>
    </time>
  );
}
