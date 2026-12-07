// GET /api/scans/:id/exports/:format?fiat= (M3-04): generates one export file on request (no exports table) from
// the scan's stored events, assignments, fx_hourly and dead records. Params and query are zod-validated; errors use
// the shared { code, message } shape. Read-only: no outbound call, so no slow work in the request.
import { z } from "zod";
import { loadExportScan } from "@/adapters/db/exports";
import { FORMAT_SPECS, exportFormatSchema } from "@/core/exports/formats";
import { DEFAULT_FIAT, isSupportedFiat } from "@/core/pricing/currencies";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { apiError, defaultScanApiDeps, type ScanApiDeps } from "./handlers";

const exportQuerySchema = z.object({ fiat: z.string().max(8).optional() }).strict();

/** `attachment` with an ASCII fallback name and the exact UTF-8 name (RFC 6266). */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "-").replace(/["\\]/g, "-");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function createExportHandler(deps: Pick<ScanApiDeps, "db" | "now"> = defaultScanApiDeps()) {
  return async function exportFile(rawId: string, rawFormat: string, url: URL): Promise<Response> {
    if (!scanIdSchema.safeParse(rawId).success) return apiError(404, "not_found", "No scan with that id.");
    const format = exportFormatSchema.safeParse(rawFormat);
    if (!format.success) return apiError(404, "not_found", `Unknown export format. Use one of: ${exportFormatSchema.options.join(", ")}.`);
    const query = exportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) return apiError(400, "invalid_request", "The only query parameter is fiat.");
    const requested = (query.data.fiat ?? DEFAULT_FIAT).toLowerCase();
    if (!isSupportedFiat(requested)) return apiError(400, "unsupported_fiat", "That currency is not supported.");
    const spec = FORMAT_SPECS[format.data];
    const scan = await loadExportScan(deps.db(), rawId, { fiat: spec.fiat(requested), origin: url.origin, now: deps.now() });
    if (!scan) return apiError(404, "not_found", "No scan with that id.");
    const file = spec.render(scan);
    return new Response(file.body, {
      headers: {
        "content-type": file.contentType,
        "content-disposition": contentDisposition(file.filename),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  };
}
