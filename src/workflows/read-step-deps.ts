// Production wiring of the read step (imported inside the step, never by the workflow body): the Helius
// client from the environment, the shared Postgres token bucket, and the env limits.
import type { Logger } from "pino";
import type { AnyDb } from "@/adapters/db";
import { heliusBucket, resolveHeliusRps } from "@/adapters/helius/bucket";
import { createHeliusClient, heliusRpcUrl } from "@/adapters/helius/client";
import { DEFAULT_MAX_TRANSACTIONS } from "@/core/ledger/coverage";
import { parsePositiveInt } from "@/core/scans/limits";
import type { ReadDeps } from "./read-history";

export { runReadChunk } from "./read-history";

export function readDepsFromEnv(db: AnyDb, log: Logger, env: Record<string, string | undefined> = process.env): ReadDeps {
  const client = createHeliusClient({
    rpcUrl: heliusRpcUrl(env),
    acquire: heliusBucket(db, resolveHeliusRps(env.HELIUS_RPS_LIMIT)),
    onAttempt: (a) => {
      if (a.error) log.warn({ helius: a }, "helius attempt failed");
      else log.debug({ helius: a }, "helius call");
    },
  });
  return { db, client, log, maxTransactions: parsePositiveInt(env.SCAN_MAX_TRANSACTIONS, DEFAULT_MAX_TRANSACTIONS) };
}
