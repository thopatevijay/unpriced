// Client reads for the Koinly guided flow (M3-03), validated with the shared zod contract.
import { koinlyIndexResponseSchema, type KoinlyIndexResponse } from "@/core/scans/api-schemas";

export const koinlyExportPath = (scanId: string): string => `/api/scans/${encodeURIComponent(scanId)}/exports/koinly-custom-prices`;

/** The per-token CSV download (an `<a download>` target, so it works without JavaScript). */
export const koinlyCsvHref = (scanId: string, mint: string): string => `${koinlyExportPath(scanId)}?mint=${encodeURIComponent(mint)}`;

export async function fetchKoinlyIndex(scanId: string): Promise<KoinlyIndexResponse> {
  const res = await fetch(koinlyExportPath(scanId), { cache: "no-store" });
  if (!res.ok) throw new Error(`koinly index ${res.status}`);
  return koinlyIndexResponseSchema.parse(await res.json());
}
