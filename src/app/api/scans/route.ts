import { createScanHandlers, defaultScanApiDeps } from "./handlers";

// POST /api/scans {wallet} → 202 {id, status} (new scan) or 200 {id, status} (same wallet, same UTC day).
// Errors: {code, message}; see src/core/scans/api-schemas.ts for the codes.
export const dynamic = "force-dynamic";

let handlers: ReturnType<typeof createScanHandlers> | undefined;

export async function POST(request: Request): Promise<Response> {
  handlers ??= createScanHandlers(defaultScanApiDeps());
  return handlers.create(request);
}
