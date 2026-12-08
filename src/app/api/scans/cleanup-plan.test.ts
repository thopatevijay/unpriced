// M4-02 AC: POST /api/scans/:id/cleanup-plan returns the plan for a replayed fixture of a real wallet with empty
// accounts. The fixtures are real mainnet `getTokenAccountsByOwner` responses (scripts/spikes/record-cleanup-accounts.ts,
// 2026-12-08) for the public demo wallet; the real handler and the real Helius adapter run, only `fetch`, the scan
// lookup and the per-IP bucket are swapped.
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createHeliusTokenAccountReader, heliusRpcUrl } from "@/adapters/helius/client";
import { createLogger } from "@/adapters/logging/logger";
import { cleanupPlanResponseSchema, CLOSE_BATCH_UNITS, EXCLUSION_MESSAGES, TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from "@/core/cleanup";
import { apiErrorSchema } from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import { createCleanupPlanHandler, type CleanupPlanDeps } from "./cleanup-plan-handler";

const DIR = "tests/fixtures/helius/cleanup";
const DEMO = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk"; // tests/fixtures/wallets.json "demo"
const DEAD = "3MT4Sd5te3tQbo5GXBCB8ASceteC4RYgPB9v7ri5DgjY"; // tests/fixtures/wallets.json "dead_token_wallet"
const SENTINEL = "m402-sentinel-0123456789abcdef";
const RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${SENTINEL}`;

interface Recorded {
  request: { method: string; params: [string, { programId: string }, unknown] };
  httpStatus: number;
  body: { result: { value: { pubkey: string; account: { lamports: number; data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] } };
}
const load = (label: string, program: "token" | "token-2022"): Recorded => JSON.parse(readFileSync(`${DIR}/${label}-${program}.json`, "utf8")) as Recorded;
const FIXTURES: Record<string, string> = { [DEMO]: "demo", [DEAD]: "dead-token-wallet" };

interface Harness {
  post: (id: string, request: Request) => Promise<Response>;
  sent: { url: string; method: string; params: unknown[] }[];
  logs: string[];
}

function harness(overrides: Partial<CleanupPlanDeps> & { status?: number } = {}): Harness {
  const sent: Harness["sent"] = [];
  const logs: string[] = [];
  const sink = new Writable({ write: (chunk: Buffer, _enc, done) => (logs.push(chunk.toString()), done()) });
  const replay = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body)) as { method: string; params: [string, { programId: string }] };
    sent.push({ url: String(url), method: call.method, params: call.params });
    if (overrides.status) return new Response("upstream down", { status: overrides.status });
    const program = call.params[1].programId === TOKEN_2022_PROGRAM_ADDRESS ? "token-2022" : "token";
    const recorded = load(FIXTURES[call.params[0]]!, program);
    return new Response(JSON.stringify(recorded.body), { status: recorded.httpStatus, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const reader = createHeliusTokenAccountReader({ rpcUrl: RPC_URL, fetch: replay, sleep: async () => {}, maxAttempts: 2 });
  const post = createCleanupPlanHandler({
    findScanWallet: async () => DEMO,
    tokenAccounts: () => reader,
    takeIp: async () => ({ allowed: true, remaining: 1, at: new Date() }),
    checkBot: async () => "human",
    logger: createLogger({ level: "info", destination: sink }),
    now: () => new Date("2026-12-08T10:00:00Z"),
    ...overrides,
  });
  return { post, sent, logs };
}

const request = (body?: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/scans/x/cleanup-plan", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9", ...headers }, body });

describe("POST /api/scans/:id/cleanup-plan (M4-02)", () => {
  it("returns the close plan for the demo wallet's real token accounts (recorded mainnet responses)", async () => {
    const h = harness();
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = cleanupPlanResponseSchema.parse(await res.json());

    // The request is exactly the recorded one, once per token program, to the server-side URL.
    expect(h.sent).toEqual([
      { url: RPC_URL, method: load("demo", "token").request.method, params: load("demo", "token").request.params },
      { url: RPC_URL, method: load("demo", "token-2022").request.method, params: load("demo", "token-2022").request.params },
    ]);
    expect(h.sent.map((s) => (s.params[1] as { programId: string }).programId)).toEqual([TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS]);

    // Expected values derived from the fixtures themselves: every zero-amount account is a candidate.
    const recorded = [...load("demo", "token").body.result.value, ...load("demo", "token-2022").body.result.value];
    const empty = recorded.filter((v) => v.account.data.parsed.info.tokenAmount.amount === "0");
    const held = recorded.filter((v) => v.account.data.parsed.info.tokenAmount.amount !== "0");
    const { plan } = body;
    expect(plan.owner).toBe(DEMO);
    expect(plan.accounts.map((a) => a.address).sort()).toEqual(empty.map((v) => v.pubkey).sort());
    expect(plan.accounts).toHaveLength(13);
    expect(plan.accounts.filter((a) => a.program === "token")).toHaveLength(2);
    expect(plan.accounts.every((a) => !a.harvest)).toBe(true);
    expect(plan.totalLamports).toBe(empty.reduce((t, v) => t + BigInt(v.account.lamports), 0n).toString());
    expect(plan.totalLamports).toBe("19654520");
    expect(plan.exclusions).toEqual(held.map((v) => expect.objectContaining({ address: v.pubkey, reasons: ["non_zero_balance"] })));
    expect(plan.batches).toHaveLength(Math.ceil(13 / CLOSE_BATCH_UNITS));
    expect(plan.batches[0]!.lamports).toBe(plan.totalLamports);
    expect(body.reasons).toEqual(EXCLUSION_MESSAGES);
    expect(body.readAt).toBe("2026-12-08T10:00:00.000Z");
  });

  it("a wallet whose accounts mostly still hold tokens: only the empty ones are planned", async () => {
    const h = harness({ findScanWallet: async () => DEAD });
    const { plan } = cleanupPlanResponseSchema.parse(await (await h.post(newScanId(), request("{}"))).json());
    const recorded = load("dead-token-wallet", "token").body.result.value;
    expect(plan.accounts).toHaveLength(recorded.filter((v) => v.account.data.parsed.info.tokenAmount.amount === "0").length);
    expect(plan.exclusions).toHaveLength(recorded.filter((v) => v.account.data.parsed.info.tokenAmount.amount !== "0").length);
    expect(plan.accounts.length + plan.exclusions.length).toBe(14);
  });

  it("never puts the RPC URL or key in a response or a log line", async () => {
    const h = harness({ status: 500 });
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(502);
    expect(apiErrorSchema.parse(await res.json()).code).toBe("upstream_error");
    expect(h.logs.join("\n")).not.toContain(SENTINEL);
    expect(h.logs.join("\n")).not.toContain("helius-rpc.com");
  });

  it.each([
    ["an id that is not a scan id", "nope", undefined, 404, "not_found"],
    ["a body with a parameter", null, JSON.stringify({ wallet: DEMO }), 400, "invalid_request"],
    ["a body that is not JSON", null, "{", 400, "invalid_request"],
  ] as const)("refuses %s", async (_label, id, body, status, code) => {
    const h = harness();
    const res = await h.post(id ?? newScanId(), request(body));
    expect(res.status).toBe(status);
    expect(apiErrorSchema.parse(await res.json()).code).toBe(code);
    expect(h.sent).toEqual([]);
  });

  it("404 for an unknown scan, before any Solana read", async () => {
    const h = harness({ findScanWallet: async () => null });
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(404);
    expect(h.sent).toEqual([]);
  });

  it("403 for a bot (BotID), before the bucket or any Solana read (BL-01 7507024777)", async () => {
    let took = 0;
    const h = harness({ checkBot: async () => "bot", takeIp: async () => ((took += 1), { allowed: true, remaining: 1, at: new Date() }) });
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("bot");
    expect(took).toBe(0);
    expect(h.sent).toEqual([]);
  });

  it("429 with Retry-After when this network's bucket is empty", async () => {
    const h = harness({ takeIp: async () => ({ allowed: false, retryAfterSeconds: 6 }) });
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("6");
    expect(h.sent).toEqual([]);
  });

  it("503 not_configured when the server has no RPC URL", async () => {
    const h = harness({
      // No HELIUS_API_KEY / SOLANA_RPC_URL: heliusRpcUrl throws its `config` error on first use.
      tokenAccounts: () => createHeliusTokenAccountReader({ rpcUrl: heliusRpcUrl({}) }),
    });
    const res = await h.post(newScanId(), request());
    expect(res.status).toBe(503);
    expect(apiErrorSchema.parse(await res.json()).code).toBe("not_configured");
  });
});
