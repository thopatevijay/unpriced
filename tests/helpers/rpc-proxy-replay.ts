// A @solana/kit RPC that answers from the recorded /api/rpc bodies (tests/fixtures/helius/rpc-proxy, M4-01/M4-03),
// exactly as the e2e replay server does: the client's JSON-RPC call is first normalised by the proxy's own
// `decideRpcRequest` (what /api/rpc forwards upstream), then looked up by method + params. An unrecorded call
// throws, naming it, unless a `fallback` is given (the M4-03 recorder forwards it live and saves the response).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSolanaRpcFromTransport, type RpcTransport } from "@solana/kit";
import { decideRpcRequest, type ForwardCall } from "@/core/rpc/proxy-request";
import { rpcKey } from "../e2e/replay-server";

export const RPC_PROXY_DIR = "tests/fixtures/helius/rpc-proxy";

export interface RecordedRpc {
  file: string;
  request: { method: string; params: unknown };
  httpStatus: number;
  body: Record<string, unknown>;
}

/** Every recorded body, keyed like the replay server keys them. */
export function loadRpcProxyFixtures(dir = RPC_PROXY_DIR): Map<string, RecordedRpc> {
  const out = new Map<string, RecordedRpc>();
  for (const file of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const fx = JSON.parse(readFileSync(join(dir, file), "utf8")) as Omit<RecordedRpc, "file">;
    if (fx.request?.method && fx.body) out.set(rpcKey(fx.request.method, fx.request.params), { ...fx, file });
  }
  return out;
}

export type LiveFallback = (call: ForwardCall) => Promise<Record<string, unknown>>;

/** A kit RPC over the recordings (the browser's view of /api/rpc in the keyless e2e). */
export function replayRpc(fallback?: LiveFallback, fixtures = loadRpcProxyFixtures()) {
  const transport: RpcTransport = async <T,>({ payload }: { payload: unknown }): Promise<T> => {
    const decision = decideRpcRequest(payload);
    if (!decision.ok) throw new Error(`/api/rpc would refuse this call: ${decision.code}`);
    const key = rpcKey(decision.call.method, decision.call.params);
    const found = fixtures.get(key)?.body ?? (fallback ? await fallback(decision.call) : undefined);
    if (!found) throw new Error(`unrecorded RPC call: ${key.slice(0, 160)}`);
    return { ...found, id: decision.call.id } as T;
  };
  return createSolanaRpcFromTransport(transport);
}
