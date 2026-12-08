// M4-01 AC1: /api/rpc passes the four allowlisted methods through (real mainnet responses recorded by
// scripts/spikes/record-rpc-proxy.ts and replayed here) and refuses everything else with the right code.
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "@/adapters/logging/logger";
import { createRpcUpstream } from "@/adapters/solana/rpc-upstream";
import { RPC_ALLOWED_METHODS, RPC_MAX_BODY_BYTES, type ForwardCall } from "@/core/rpc/proxy-request";
import { createRpcProxy, type RpcProxyDeps } from "./handler";

const FIXTURES = "tests/fixtures/helius/rpc-proxy";
const SECRET_KEY = "m401-sentinel-key-0123456789abcdef";
const RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${SECRET_KEY}`;

interface Fixture {
  clientBody: { jsonrpc: "2.0"; id: number; method: string; params: unknown[] };
  request: { method: string; params: unknown[] };
  httpStatus: number;
  body: unknown;
}
const fixture = (method: string): Fixture => JSON.parse(readFileSync(`${FIXTURES}/${method}.json`, "utf8")) as Fixture;

interface Harness {
  post: (request: Request) => Promise<Response>;
  sent: { url: string; body: ForwardCall & { jsonrpc: string } }[];
  logs: string[];
}

/** The real handler and upstream adapter; only `fetch`, the buckets and the log sink are swapped. */
function harness(reply: (call: ForwardCall) => Response | Promise<Response>, deps: Partial<RpcProxyDeps> = {}): Harness {
  const sent: Harness["sent"] = [];
  const logs: string[] = [];
  const sink = new Writable({ write: (chunk: Buffer, _enc, done) => (logs.push(chunk.toString()), done()) });
  const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as ForwardCall & { jsonrpc: string };
    sent.push({ url: String(url), body });
    // Like real fetch, the call rejects when its timeout signal fires.
    const signal = init?.signal;
    const aborted = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));
    return Promise.race([reply(body), aborted]);
  }) as typeof fetch;
  const forward = createRpcUpstream({ rpcUrl: RPC_URL, acquire: async () => ({ allowed: true }), fetch: fetchFake, sleep: async () => {}, timeoutMs: 50 });
  const post = createRpcProxy({
    forward: () => forward,
    takeIp: async () => ({ allowed: true, remaining: 1, at: new Date() }),
    logger: createLogger({ level: "info", destination: sink }),
    ...deps,
  });
  return { post, sent, logs };
}

const rpcRequest = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers }, body });

const replayFixtures = (call: ForwardCall) => new Response(JSON.stringify(fixture(call.method).body), { status: 200, headers: { "content-type": "application/json" } });

describe("/api/rpc allowlist proxy (M4-01)", () => {
  it.each(RPC_ALLOWED_METHODS)("%s passes through unchanged (recorded mainnet response)", async (method) => {
    const f = fixture(method);
    const h = harness(replayFixtures);
    const res = await h.post(rpcRequest(JSON.stringify(f.clientBody)));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.text()).toBe(JSON.stringify(f.body));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.url).toBe(RPC_URL);
    expect(h.sent[0]!.body).toEqual({ jsonrpc: "2.0", id: f.clientBody.id, method, params: f.request.params });
  });

  it("simulateTransaction is forwarded with sigVerify:false, the client's replaceRecentBlockhash and an allowlisted commitment", async () => {
    const f = fixture("simulateTransaction");
    const tx = f.clientBody.params[0] as string;
    const h = harness(replayFixtures);
    await h.post(rpcRequest(JSON.stringify({ ...f.clientBody, params: [tx, { sigVerify: true, replaceRecentBlockhash: false }] })));
    await h.post(rpcRequest(JSON.stringify({ ...f.clientBody, params: [tx] })));
    expect(h.sent.map((s) => s.body.params[1])).toEqual([
      { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" },
      { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" },
    ]);
    const bad = await h.post(rpcRequest(JSON.stringify({ ...f.clientBody, params: [tx, { commitment: "recent" }] })));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: "invalid_params" });
  });

  it.each([
    ["sendTransaction", [fixture("simulateTransaction").clientBody.params[0]]],
    ["getProgramAccounts", ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"]],
    ["requestAirdrop", ["21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk", 1]],
  ])("%s is refused with 403 method_not_allowed and never reaches the upstream", async (method, params) => {
    const h = harness(replayFixtures);
    const res = await h.post(rpcRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("method_not_allowed");
    expect(body.message).toContain("getLatestBlockhash");
    expect(h.sent).toHaveLength(0);
  });

  it("a batch array is refused with 400 batch_not_supported, even when every call in it is allowed", async () => {
    const h = harness(replayFixtures);
    const res = await h.post(rpcRequest(JSON.stringify([fixture("getLatestBlockhash").clientBody, fixture("getLatestBlockhash").clientBody])));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "batch_not_supported" });
    expect(h.sent).toHaveLength(0);
  });

  it("a 65 KB body is refused with 413 payload_too_large, with or without a content-length", async () => {
    const h = harness(replayFixtures);
    const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [], pad: "x".repeat(65 * 1024) });
    expect(Buffer.byteLength(big)).toBeGreaterThan(RPC_MAX_BODY_BYTES);
    const declared = await h.post(rpcRequest(big, { "content-length": String(Buffer.byteLength(big)) }));
    expect(declared.status).toBe(413);
    expect(await declared.json()).toMatchObject({ code: "payload_too_large" });
    const streamed = new Request("http://localhost/api/rpc", {
      method: "POST",
      body: new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) }),
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect(streamed.headers.get("content-length")).toBeNull();
    expect((await h.post(streamed)).status).toBe(413);
    expect(h.sent).toHaveLength(0);
  });

  it("malformed bodies are 400 invalid_request / invalid_params", async () => {
    const h = harness(replayFixtures);
    const cases: [string, string][] = [
      ["not json", "invalid_request"],
      [JSON.stringify({ id: 1, method: "getLatestBlockhash" }), "invalid_request"],
      [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [["not-an-address"]] }), "invalid_params"],
      [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [Array(101).fill("21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk")] }), "invalid_params"],
      [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignatureStatuses", params: [["abc"]] }), "invalid_params"],
    ];
    for (const [body, code] of cases) {
      const res = await h.post(rpcRequest(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code });
    }
    expect(h.sent).toHaveLength(0);
  });

  it("upstream failures map to {code,message} with no upstream URL or key; 5xx is retried with backoff", async () => {
    const f = fixture("getLatestBlockhash");
    const fail = harness(() => new Response(`upstream ${RPC_URL} exploded`, { status: 503 }));
    const res = await fail.post(rpcRequest(JSON.stringify(f.clientBody)));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ code: "upstream_error" });
    expect(text).not.toContain("helius");
    expect(text).not.toContain(SECRET_KEY);
    expect(fail.sent).toHaveLength(3);

    const slow = harness((call) => new Promise<Response>((resolve) => setTimeout(() => resolve(replayFixtures(call)), 500)));
    const timedOut = await slow.post(rpcRequest(JSON.stringify(f.clientBody)));
    expect(timedOut.status).toBe(504);
    expect(await timedOut.json()).toMatchObject({ code: "upstream_timeout" });

    const echo = harness(() => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: RPC_URL } }), { status: 200 }));
    const echoed = await echo.post(rpcRequest(JSON.stringify(f.clientBody)));
    expect(echoed.status).toBe(502);
    expect(await echoed.text()).not.toContain(SECRET_KEY);
  });

  it("an empty shared Helius bucket answers 429 with Retry-After", async () => {
    const f = fixture("getLatestBlockhash");
    const forward = createRpcUpstream({ rpcUrl: RPC_URL, acquire: async () => ({ allowed: false, retryAfterSeconds: 1 }) });
    const h = harness(replayFixtures, { forward: () => forward });
    const res = await h.post(rpcRequest(JSON.stringify(f.clientBody)));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("1");
    expect(await res.json()).toMatchObject({ code: "rate_limited" });
  });

  it("logs method, status and duration only: never params, the body, the URL or the key", async () => {
    const f = fixture("simulateTransaction");
    const h = harness(replayFixtures);
    await h.post(rpcRequest(JSON.stringify(f.clientBody)));
    await h.post(rpcRequest(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "sendTransaction", params: [f.clientBody.params[0]] })));
    const lines = h.logs.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.map((l) => [l.method, l.status, typeof l.ms])).toEqual([
      ["simulateTransaction", 200, "number"],
      [null, 403, "number"],
    ]);
    const all = h.logs.join("\n");
    for (const secret of [String(f.clientBody.params[0]).slice(0, 40), "helius-rpc.com", SECRET_KEY, "params"]) expect(all).not.toContain(secret);
  });
});
