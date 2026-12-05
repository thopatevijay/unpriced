// The gTFA client (M1-03) against recorded responses: pagination envelope, credits, the JSON-RPC error
// on HTTP 200, the plain-text 429 with Retry-After, and key-free errors.
import { describe, expect, it } from "vitest";
import {
  createHeliusClient,
  gtfaCredits,
  heliusRpcUrl,
  HeliusError,
  parseRetryAfter,
  retryDelayMs,
} from "@/adapters/helius/client";
import { replayFetch, WALLET_SCRIPTS } from "../../helpers/helius-replay";

const KEY = "unit-test-key-3f9a";
const RPC = `https://mainnet.helius-rpc.com/?api-key=${KEY}`;
const pumpfun = WALLET_SCRIPTS["pumpfun-trader"]!;
const req = { sortOrder: "desc" as const, limit: 1000, filters: { tokenAccounts: "balanceChanged" as const } };

describe("Helius gTFA client", () => {
  it("pages signatures to the null token and meters 10 credits per call", async () => {
    const { fetch, calls } = replayFetch(pumpfun.script);
    const client = createHeliusClient({ rpcUrl: RPC, fetch });
    const p1 = await client.signatures(pumpfun.address, req);
    expect(p1.data).toHaveLength(208);
    expect(p1.paginationToken).toBe("477038862:151");
    const p2 = await client.signatures(pumpfun.address, { ...req, paginationToken: p1.paginationToken });
    expect(p2).toMatchObject({ data: [], paginationToken: null, credits: 10 });
    expect(calls.map((c) => c.paginationToken)).toEqual([null, "477038862:151"]);
  });

  it("sends full mode with jsonParsed, maxSupportedTransactionVersion 1 and the filters", async () => {
    const { fetch, calls } = replayFetch(pumpfun.script);
    const client = createHeliusClient({ rpcUrl: RPC, fetch });
    const page = await client.full(pumpfun.address, { ...req, sortOrder: "asc", filters: { tokenAccounts: "balanceChanged", slot: { gte: 1, lte: 2 } } });
    expect(page.data).toHaveLength(50);
    expect(page.credits).toBe(10);
    expect(calls[0]?.params).toMatchObject({
      transactionDetails: "full",
      encoding: "jsonParsed",
      maxSupportedTransactionVersion: 1,
      sortOrder: "asc",
      filters: { tokenAccounts: "balanceChanged", slot: { gte: 1, lte: 2 } },
    });
  });

  it("credits: signatures flat 10; full 10 per 100 transactions, minimum 10", () => {
    expect(gtfaCredits("signatures", 1000)).toBe(10);
    expect(gtfaCredits("full", 0)).toBe(10);
    expect(gtfaCredits("full", 100)).toBe(10);
    expect(gtfaCredits("full", 101)).toBe(20);
    expect(gtfaCredits("full", 1000)).toBe(100);
  });

  it("a JSON-RPC error on HTTP 200 is an error, not an empty page, and is not retried", async () => {
    const { fetch, calls } = replayFetch({ ...pumpfun.script, inject: { 0: "errors-and-limits/error-invalid-limit.json" } });
    const client = createHeliusClient({ rpcUrl: RPC, fetch, sleep: async () => {} });
    const err = await client.signatures(pumpfun.address, req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HeliusError);
    expect(err).toMatchObject({ code: "rpc", rpcCode: -32602 });
    expect(calls).toHaveLength(1);
  });

  it("a plain-text 429 waits at least Retry-After, then succeeds", async () => {
    const { fetch, calls } = replayFetch({ ...pumpfun.script, inject: { 0: "errors-and-limits/error-429-retry-after-2.json" } });
    const waits: number[] = [];
    const client = createHeliusClient({ rpcUrl: RPC, fetch, sleep: async (ms) => void waits.push(ms) });
    const page = await client.signatures(pumpfun.address, req);
    expect(page.data).toHaveLength(208);
    expect(page.attempts).toBe(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
    expect(calls).toHaveLength(2);
  });

  it("backoff has jitter, grows, and never undercuts Retry-After", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:27:58 GMT"))).toBe(2000);
    expect(retryDelayMs(1, 2000, () => 0)).toBe(2000);
    expect(retryDelayMs(1, null, () => 0)).toBe(250);
    expect(retryDelayMs(1, null, () => 1)).toBe(500);
    expect(retryDelayMs(4, null, () => 0)).toBe(2000);
  });

  it("network errors are retried, then surface without the URL or the key", async () => {
    const { fetch } = replayFetch(pumpfun.script, (url) => {
      throw new TypeError(`fetch failed for ${url} (key ${KEY})`);
    });
    const client = createHeliusClient({ rpcUrl: RPC, fetch, sleep: async () => {}, maxAttempts: 3 });
    const err = (await client.signatures(pumpfun.address, req).catch((e: unknown) => e)) as HeliusError;
    expect(err.code).toBe("network");
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain("helius-rpc.com/?");
  });

  it("builds the RPC URL from SOLANA_RPC_URL or HELIUS_API_KEY, and fails clearly without either", () => {
    expect(heliusRpcUrl({ SOLANA_RPC_URL: "http://127.0.0.1:9/" })).toBe("http://127.0.0.1:9/");
    expect(heliusRpcUrl({ HELIUS_API_KEY: "k" })).toBe("https://mainnet.helius-rpc.com/?api-key=k");
    expect(() => heliusRpcUrl({})).toThrow(/HELIUS_API_KEY/);
  });
});
