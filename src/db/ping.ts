import { sql } from "drizzle-orm";
import { getDb } from "./client";

export type DbStatus = "ok" | "down";

export interface DbPing {
  status: DbStatus;
  /** Round trip of `select 1`, or the time until it failed or timed out. */
  ms: number;
  /** Error class only (never the message: a driver error can quote the host). */
  error?: string;
}

// `select 1` through the runtime client, bounded by `timeoutMs` so a hung database cannot hang the caller.
export async function pingDb(timeoutMs: number): Promise<DbPing> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DbTimeoutError(timeoutMs)), timeoutMs);
  });
  try {
    await Promise.race([getDb().execute(sql`select 1`), timeout]);
    return { status: "ok", ms: Math.round(performance.now() - started) };
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    return { status: "down", ms: Math.round(performance.now() - started), error: name };
  } finally {
    clearTimeout(timer);
  }
}

class DbTimeoutError extends Error {
  override name = "DbTimeoutError";
  constructor(ms: number) {
    super(`database did not answer within ${ms} ms`);
  }
}
