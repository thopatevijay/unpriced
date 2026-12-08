import type { Logger } from "pino";
import { takeTokens, takeWindow, type AnyDb, type BucketConfig, type TakeResult } from "@/adapters/db";
import { HELIUS_BUCKET_KEY, heliusBucketConfig, resolveHeliusRps } from "@/adapters/helius/bucket";
import { heliusRpcUrl } from "@/adapters/helius/client";
import { ipHash } from "@/adapters/http/client-ip";
import { logger as rootLogger } from "@/adapters/logging/logger";
import { createRpcUpstream, type Acquire, type RpcForward } from "@/adapters/solana/rpc-upstream";
import { decideRpcRequest, RPC_IP_BUCKET, RPC_MAX_BODY_BYTES, rpcIpBucketKey, type RpcProxyErrorCode } from "@/core/rpc/proxy-request";
import { getDb } from "@/db/client";

// POST /api/rpc logic (M4-01, ADR 0009), kept out of route.ts so tests inject the upstream and the buckets.
// Order: size → JSON → batch/envelope → method allowlist → params → per-IP bucket → upstream (shared Helius
// bucket per attempt). Logs carry method, status and duration only: never params, the body or the URL.

export interface RpcProxyDeps {
  /** Forwards one allowlisted call; created on first use (it reads the server-only RPC URL). */
  forward: () => RpcForward;
  /** One token from this IP's bucket. */
  takeIp: (key: string, config: BucketConfig) => Promise<TakeResult>;
  logger: Logger;
}

/** One token from the shared Helius bucket; when empty, waits once (≤ 1 s) before giving up. */
export function heliusAcquire(db: () => AnyDb, rps: number, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Acquire {
  const config = heliusBucketConfig(rps);
  return async () => {
    for (let tries = 0; ; tries++) {
      const take = await takeWindow(db(), HELIUS_BUCKET_KEY, config);
      if (take.allowed) return { allowed: true };
      const retryAfterSeconds = take.retryAfterSeconds ?? 1;
      // Retry-After is whole seconds.
      if (tries >= 1) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)) };
      await sleep(Math.min(1, retryAfterSeconds) * 1000);
    }
  };
}

export function defaultRpcProxyDeps(): RpcProxyDeps {
  let forward: RpcForward | undefined;
  return {
    forward: () =>
      (forward ??= createRpcUpstream({ rpcUrl: heliusRpcUrl(process.env), acquire: heliusAcquire(getDb, resolveHeliusRps(process.env.HELIUS_RPS_LIMIT)) })),
    takeIp: (key, config) => takeTokens(getDb(), key, config),
    logger: rootLogger,
  };
}

function rpcError(status: number, code: RpcProxyErrorCode, message: string, headers?: HeadersInit): Response {
  return Response.json({ code, message }, { status, headers: { "cache-control": "no-store", ...headers } });
}

const tooLarge = () => rpcError(413, "payload_too_large", `The request body must be at most ${RPC_MAX_BODY_BYTES} bytes.`);

/** The body as text, or null when it is larger than the limit (counted on the stream, not trusted from headers). */
async function readLimited(request: Request, limit: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function parseBody(request: Request): Promise<{ body: unknown } | Response> {
  const text = await readLimited(request, RPC_MAX_BODY_BYTES);
  if (text === null) return tooLarge();
  try {
    return { body: JSON.parse(text) as unknown };
  } catch {
    return rpcError(400, "invalid_request", "Body must be JSON.");
  }
}

export function createRpcProxy(deps: RpcProxyDeps) {
  async function handle(request: Request, log: Logger): Promise<{ response: Response; method: string | null }> {
    const parsed = await parseBody(request);
    if (parsed instanceof Response) return { response: parsed, method: null };
    const decision = decideRpcRequest(parsed.body);
    if (!decision.ok) return { response: rpcError(decision.status, decision.code, decision.message), method: null };
    const { method } = decision.call;

    const perIp = await deps.takeIp(rpcIpBucketKey(ipHash(request)), RPC_IP_BUCKET);
    if (!perIp.allowed) {
      const retryAfter = String(perIp.retryAfterSeconds ?? 60);
      return { response: rpcError(429, "rate_limited", "Too many requests from this network. Try again shortly.", { "retry-after": retryAfter }), method };
    }

    let forward: RpcForward;
    try {
      forward = deps.forward();
    } catch {
      log.error({ method }, "rpc proxy: upstream not configured");
      return { response: rpcError(503, "not_configured", "The Solana connection is not available right now."), method };
    }
    const out = await forward(decision.call);
    if (out.ok) return { response: new Response(out.body, { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } }), method };
    if (out.code === "rate_limited") {
      return { response: rpcError(429, "rate_limited", "The Solana connection is busy. Try again shortly.", { "retry-after": String(out.retryAfterSeconds) }), method };
    }
    log.warn({ method, upstreamStatus: out.httpStatus, attempts: out.attempts, code: out.code }, "rpc proxy: upstream failed");
    return out.code === "upstream_timeout"
      ? { response: rpcError(504, "upstream_timeout", "The Solana connection timed out. Try again."), method }
      : { response: rpcError(502, "upstream_error", "The Solana connection returned an error. Try again."), method };
  }

  return async function post(request: Request): Promise<Response> {
    const started = Date.now();
    const log = deps.logger.child({ step: "api", route: "rpc" });
    const { response, method } = await handle(request, log);
    log.info({ method, status: response.status, ms: Date.now() - started }, "rpc proxy");
    return response;
  };
}
