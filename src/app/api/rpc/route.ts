import { createRpcProxy, defaultRpcProxyDeps } from "./handler";

// POST /api/rpc: the browser's only path to Solana RPC (M4-01, ADR 0009). One JSON-RPC 2.0 call per request,
// methods getLatestBlockhash / getMultipleAccounts / getSignatureStatuses / simulateTransaction only.
// Success: the upstream JSON-RPC body unchanged. Errors: {code, message}; see src/core/rpc/proxy-request.ts.
export const dynamic = "force-dynamic";

let post: ReturnType<typeof createRpcProxy> | undefined;

export async function POST(request: Request): Promise<Response> {
  post ??= createRpcProxy(defaultRpcProxyDeps());
  return post(request);
}
