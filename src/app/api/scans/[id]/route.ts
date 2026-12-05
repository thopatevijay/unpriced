import { createScanHandlers, defaultScanApiDeps } from "../handlers";

// GET /api/scans/:id → status, coverage fields and counters; 404 {code:"not_found"} for unknown ids.
// Polled by the client (ADR 0010), so never cached.
export const dynamic = "force-dynamic";

let handlers: ReturnType<typeof createScanHandlers> | undefined;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  handlers ??= createScanHandlers(defaultScanApiDeps());
  const { id } = await context.params;
  return handlers.get(id);
}
