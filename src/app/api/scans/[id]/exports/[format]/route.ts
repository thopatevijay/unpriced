import { createExportHandler } from "../../../exports-handler";

// GET /api/scans/:id/exports/:format?fiat= → one export file (awaken, koinx, cointracker-checklist, generic-csv,
// json), generated on request. 404 {code:"not_found"} for an unknown scan or format.
export const dynamic = "force-dynamic";

let handler: ReturnType<typeof createExportHandler> | undefined;

export async function GET(request: Request, context: { params: Promise<{ id: string; format: string }> }): Promise<Response> {
  handler ??= createExportHandler();
  const { id, format } = await context.params;
  return handler(id, format, new URL(request.url));
}
