// M4-01 AC2: the per-IP token bucket on /api/rpc (the shared `rate_buckets` table, real Postgres) lets the
// configured burst through, then answers 429 with Retry-After. Another IP is unaffected.
// Runs against a LOCAL Postgres (TEST_DATABASE_URL); with VITEST_REQUIRE_DB=1 a missing one fails instead of skipping.
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { takeTokens } from "@/adapters/db";
import { createLogger } from "@/adapters/logging/logger";
import { createRpcUpstream } from "@/adapters/solana/rpc-upstream";
import { RPC_IP_BUCKET } from "@/core/rpc/proxy-request";
import { getDb } from "@/db/client";
import { resolveLocalDb } from "../../../../tests/helpers/local-db";
import { scratchDb } from "../../../../tests/records/helpers";
import { createRpcProxy } from "./handler";

const { url: baseUrl, isLocal } = resolveLocalDb();
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
let admin: Pool;
let probe: Pool;

const recorded = readFileSync("tests/fixtures/helius/rpc-proxy/getLatestBlockhash.json", "utf8");
const { clientBody, body } = JSON.parse(recorded) as { clientBody: unknown; body: unknown };

describe.skipIf(!isLocal)("/api/rpc per-IP limit (M4-01)", () => {
  beforeAll(async () => {
    ({ admin, probe } = await scratchDb("unpriced_m401_rpc_limit", baseUrl));
  });
  afterAll(async () => {
    await probe?.end();
    await admin?.end();
  });

  it(`allows a burst of ${RPC_IP_BUCKET.capacity}, then 429 with Retry-After; another IP still passes`, async () => {
    let upstreamCalls = 0;
    const forward = createRpcUpstream({
      rpcUrl: "https://rpc.invalid/?api-key=m401-sentinel",
      acquire: async () => ({ allowed: true }),
      fetch: (async () => (upstreamCalls++, new Response(JSON.stringify(body), { status: 200 }))) as typeof fetch,
    });
    const post = createRpcProxy({ forward: () => forward, takeIp: (key, config) => takeTokens(getDb(), key, config), logger: createLogger({ level: "silent" }) });
    const call = (ip: string) =>
      post(new Request("http://localhost/api/rpc", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(clientBody) }));

    const started = Date.now();
    const statuses: number[] = [];
    for (let i = 0; i < RPC_IP_BUCKET.capacity; i++) statuses.push((await call("198.51.100.1")).status);
    expect(statuses.every((s) => s === 200)).toBe(true);

    // The bucket refills at 1/s while the burst runs, so a slow machine may earn a token or two back.
    let limited = await call("198.51.100.1");
    let extra = 0;
    while (limited.status === 200 && extra < 10) {
      extra++;
      limited = await call("198.51.100.1");
    }
    const elapsedS = (Date.now() - started) / 1000;
    expect(extra).toBeLessThanOrEqual(Math.ceil(elapsedS * RPC_IP_BUCKET.refillPerSecond));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await limited.json()).toMatchObject({ code: "rate_limited" });
    expect(upstreamCalls).toBe(RPC_IP_BUCKET.capacity + extra);

    expect((await call("198.51.100.2")).status).toBe(200);
    const { rows } = await probe.query<{ n: number }>("SELECT count(*)::int AS n FROM rate_buckets WHERE key LIKE 'rpc:ip:%'");
    expect(rows[0]!.n).toBe(2);
  });
});
