import { createScanHandlers, defaultScanApiDeps } from "../../handlers";

// GET /api/scans/:id/events?cursor=&limit= → the scan's raw events and legs, oldest first, keyset-paginated
// on (block_time, signature, ix_index). Errors use the shared { code, message } shape.
export const dynamic = "force-dynamic";

let handlers: ReturnType<typeof createScanHandlers> | undefined;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  handlers ??= createScanHandlers(defaultScanApiDeps());
  const { id } = await context.params;
  return handlers.listEvents(id, new URL(request.url));
}
