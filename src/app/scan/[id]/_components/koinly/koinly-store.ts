"use client";
// M3-05: the Koinly file's parsed rows, held on this device only. The start page and the fix list share one store:
// module memory (survives client navigation from `/` to `/scan/{id}`), mirrored to sessionStorage when it fits so a
// reload keeps it. Nothing here is ever sent to the server.
import { useSyncExternalStore } from "react";
import { koinlyRowSchema, SKIP_REASONS, type KoinlyRow, type SkipReason } from "@/core/exports/koinly-missing-rates";
import { z } from "zod";
import type { WorkerReply } from "./koinly.worker";

export type KoinlyError = "not_koinly" | "too_large" | "empty" | "read";

export type KoinlyFileState =
  | { status: "idle" }
  | { status: "reading" }
  | { status: "error"; error: KoinlyError }
  | { status: "ready"; rows: KoinlyRow[]; read: number; skipped: Partial<Record<SkipReason, number>> };

const KEY = "unpriced:koinly-missing-prices";
const IDLE: KoinlyFileState = { status: "idle" };

const storedSchema = z.object({
  rows: z.array(koinlyRowSchema).max(100_000),
  read: z.number().int().nonnegative(),
  skipped: z.partialRecord(z.enum(SKIP_REASONS), z.number().int().nonnegative()),
});

let state: KoinlyFileState | null = null;
const listeners = new Set<() => void>();

function restore(): KoinlyFileState {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const parsed = raw ? storedSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? { status: "ready", ...parsed.data } : IDLE;
  } catch {
    return IDLE;
  }
}

function current(): KoinlyFileState {
  state ??= typeof window === "undefined" ? IDLE : restore();
  return state;
}

function set(next: KoinlyFileState): void {
  state = next;
  try {
    if (next.status === "ready") window.sessionStorage.setItem(KEY, JSON.stringify({ rows: next.rows, read: next.read, skipped: next.skipped }));
    else if (next.status !== "reading") window.sessionStorage.removeItem(KEY);
  } catch {
    // Over the storage quota: memory only (a reload drops the file; the user adds it again).
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Parses `file` in a Web Worker so the page stays responsive. */
export function addKoinlyFile(file: File): Promise<void> {
  set({ status: "reading" });
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./koinly.worker.ts", import.meta.url), { type: "module" });
    } catch {
      set({ status: "error", error: "read" });
      return resolve();
    }
    const done = (next: KoinlyFileState) => {
      worker.terminate();
      set(next);
      resolve();
    };
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const r = e.data;
      done(r.ok ? { status: "ready", rows: r.rows, read: r.read, skipped: r.skipped } : { status: "error", error: r.error });
    };
    worker.onerror = () => done({ status: "error", error: "read" });
    worker.postMessage(file);
  });
}

export const removeKoinlyFile = (): void => set(IDLE);

export function useKoinlyFile(): KoinlyFileState {
  return useSyncExternalStore(subscribe, current, () => IDLE);
}
