"use client";
// M3-05 / M3-08: the Koinly file's kept rows, held on this device only. The start page and the fix list share one
// store: module memory (survives client navigation from `/` to `/scan/{id}`), mirrored to sessionStorage when it fits
// so a reload keeps it. The rows stay one JSON string from the worker that parsed them (the main thread never builds
// them as objects); the worker re-checks them when it matches. Nothing here is ever sent to the server.
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { KOINLY_MAX_ROWS, SKIP_REASONS, type MatchEvent, type SkipReason } from "@/core/exports/koinly-missing-rates";
import type { MatchReply, MatchSummary, ParseReply, WorkerRequest } from "./koinly-worker-core";

export type KoinlyError = "not_koinly" | "too_large" | "empty" | "read";

export type KoinlyFileState =
  | { status: "idle" }
  | { status: "reading" }
  | { status: "error"; error: KoinlyError }
  | {
      status: "ready";
      /** Changes with every file added (a match is for one file). */
      id: number;
      /** The kept rows, `KoinlyRow[]` as JSON (only the worker reads it). */
      rows: string;
      kept: number;
      read: number;
      skipped: Partial<Record<SkipReason, number>>;
    };

const KEY = "unpriced:koinly-missing-prices";
const ROWS_KEY = `${KEY}:rows`;
const IDLE: KoinlyFileState = { status: "idle" };

const storedSchema = z.object({
  kept: z.number().int().nonnegative().max(KOINLY_MAX_ROWS),
  read: z.number().int().nonnegative(),
  skipped: z.partialRecord(z.enum(SKIP_REASONS), z.number().int().nonnegative()),
});

let state: KoinlyFileState | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function restore(): KoinlyFileState {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const rows = window.sessionStorage.getItem(ROWS_KEY);
    if (!raw || rows === null) return IDLE;
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { status: "ready", id: nextId++, rows, ...parsed.data } : IDLE;
  } catch {
    return IDLE;
  }
}

function current(): KoinlyFileState {
  state ??= typeof window === "undefined" ? IDLE : restore();
  return state;
}

function persist(next: KoinlyFileState): void {
  const s = window.sessionStorage;
  s.removeItem(KEY);
  s.removeItem(ROWS_KEY);
  if (next.status !== "ready") return;
  s.setItem(ROWS_KEY, next.rows);
  s.setItem(KEY, JSON.stringify({ kept: next.kept, read: next.read, skipped: next.skipped }));
}

function set(next: KoinlyFileState): void {
  state = next;
  if (next.status !== "reading") {
    try {
      persist(next);
    } catch {
      // Over the storage quota (a large file): memory only. A reload drops the file; the user adds it again.
      try {
        window.sessionStorage.removeItem(ROWS_KEY);
      } catch {
        // storage unavailable
      }
    }
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One request to a fresh Koinly worker, one reply (null when the worker failed); the worker is ended either way. */
function askWorker<R>(request: WorkerRequest): Promise<R | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./koinly.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return resolve(null);
    }
    const done = (reply: R | null) => {
      worker.terminate();
      resolve(reply);
    };
    worker.onmessage = (e: MessageEvent<R>) => done(e.data);
    worker.onerror = () => done(null);
    worker.postMessage(request);
  });
}

/** Parses `file` in the Web Worker so the page stays responsive. */
export async function addKoinlyFile(file: File): Promise<void> {
  set({ status: "reading" });
  const r = await askWorker<ParseReply>({ kind: "parse", file });
  if (!r) return set({ status: "error", error: "read" });
  set(r.ok ? { status: "ready", id: nextId++, rows: r.rows, kept: r.kept, read: r.read, skipped: r.skipped } : { status: "error", error: r.error });
}

/** Matches the kept rows to the scan's events in the worker; the main thread receives only the match result. */
export async function matchInWorker(rows: string, events: MatchEvent[]): Promise<MatchSummary> {
  const r = await askWorker<MatchReply>({ kind: "match", rows, events });
  if (!r?.ok) throw new Error("Koinly match failed in the worker");
  return r.result;
}

export const removeKoinlyFile = (): void => set(IDLE);

export function useKoinlyFile(): KoinlyFileState {
  return useSyncExternalStore(subscribe, current, () => IDLE);
}
