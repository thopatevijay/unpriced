"use client";
// The "Done" ticks of the Koinly flow, per scan, kept in local storage only (export.md): never sent anywhere.
// Read through useSyncExternalStore, so the server render and first paint show none ticked and other tabs stay in step.
import { useCallback, useMemo, useSyncExternalStore } from "react";

const key = (scanId: string): string => `unpriced:koinly-done:${scanId}`;
const CHANGE = "unpriced:koinly-done";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

function readRaw(scanId: string): string {
  try {
    return window.localStorage.getItem(key(scanId)) ?? "[]";
  } catch {
    return "[]";
  }
}

function parse(raw: string): Set<string> {
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(Array.isArray(value) ? value.filter((m): m is string => typeof m === "string") : []);
  } catch {
    return new Set();
  }
}

export function useDone(scanId: string): [ReadonlySet<string>, (mint: string, done: boolean) => void] {
  const raw = useSyncExternalStore(subscribe, () => readRaw(scanId), () => "[]");
  const done = useMemo(() => parse(raw), [raw]);
  const toggle = useCallback(
    (mint: string, value: boolean) => {
      const next = parse(readRaw(scanId));
      if (value) next.add(mint);
      else next.delete(mint);
      try {
        window.localStorage.setItem(key(scanId), JSON.stringify([...next]));
      } catch {
        // storage full or blocked: nothing is kept
      }
      window.dispatchEvent(new Event(CHANGE));
    },
    [scanId],
  );
  return [done, toggle];
}
