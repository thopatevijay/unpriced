// Client reads of the scan API (contracts in src/core/scans/api-schemas.ts; M1-02 #13, M1-03 #14).
// Responses are validated with the shared zod schemas, so the page never renders a shape it didn't expect.
import { eventsResponseSchema, scanStatusResponseSchema, type EventsResponse, type ScanStatusResponse } from "@/core/scans/api-schemas";

/** Events per page in the raw list. */
export const EVENTS_PAGE_SIZE = 50;

/** GET /api/scans/:id answered 404: unknown or expired scan. Polling stops. */
export class ScanNotFoundError extends Error {
  constructor() {
    super("scan not found");
    this.name = "ScanNotFoundError";
  }
}

export async function fetchScan(id: string): Promise<ScanStatusResponse> {
  const res = await fetch(`/api/scans/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (res.status === 404) throw new ScanNotFoundError();
  if (!res.ok) throw new Error(`scan status ${res.status}`);
  return scanStatusResponseSchema.parse(await res.json());
}

export async function fetchEvents(id: string, cursor: string | null): Promise<EventsResponse> {
  const params = new URLSearchParams({ limit: String(EVENTS_PAGE_SIZE) });
  if (cursor) params.set("cursor", cursor);
  const res = await fetch(`/api/scans/${encodeURIComponent(id)}/events?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`events ${res.status}`);
  return eventsResponseSchema.parse(await res.json());
}

/** Starts a new scan of the same wallet ("Scan again"); resolves to the new id, or null on any error. */
export async function rescan(wallet: string): Promise<string | null> {
  try {
    const res = await fetch("/api/scans", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet }),
    });
    const body = (await res.json()) as { id?: unknown };
    return res.ok && typeof body.id === "string" ? body.id : null;
  } catch {
    return null;
  }
}
