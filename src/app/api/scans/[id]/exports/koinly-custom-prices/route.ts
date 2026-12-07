import { getDb } from "@/db/client";
import { createKoinlyExportHandler } from "../../../koinly-export";

// GET /api/scans/:id/exports/koinly-custom-prices → the per-token upload list (JSON);
// ?mint=<mint> → that token's Koinly Custom Prices CSV. 404 {code,message} for an unknown scan or token.
export const dynamic = "force-dynamic";

let handler: ReturnType<typeof createKoinlyExportHandler> | undefined;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  handler ??= createKoinlyExportHandler(() => getDb());
  const { id } = await context.params;
  return handler(id, new URL(request.url));
}
