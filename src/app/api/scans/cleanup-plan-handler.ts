// POST /api/scans/:id/cleanup-plan (M4-02, ADR 0008): reads the scanned wallet's current token accounts (SPL Token
// and Token-2022) through the Helius adapter and the shared bucket, and returns the close plan and the exclusions.
// Never builds or signs a transaction: the browser builds them (src/adapters/solana/cleanup-tx.ts) and the user's
// wallet signs. Order: scan id → body → bot check → per-IP bucket → scan lookup → account read → plan. Errors are {code,message}.
import type { Logger } from "pino";
import { getScan, takeTokens, type BucketConfig, type TakeResult } from "@/adapters/db";
import { checkBot, type BotVerdict } from "@/adapters/botid/check";
import { heliusBucket, resolveHeliusRps } from "@/adapters/helius/bucket";
import { createHeliusTokenAccountReader, HeliusError, heliusRpcUrl } from "@/adapters/helius/client";
import { readTokenAccounts, type TokenAccountCaller } from "@/adapters/helius/token-accounts";
import { ipHash } from "@/adapters/http/client-ip";
import { logger as rootLogger } from "@/adapters/logging/logger";
import { CLEANUP_PLAN_IP_BUCKET, cleanupPlanIpBucketKey, EXCLUSION_MESSAGES, planClose, type CleanupPlanResponse } from "@/core/cleanup";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { getDb } from "@/db/client";
import { apiError } from "./handlers";

/** A request waits for Solana at most this long per attempt, twice: no slow work in a request. */
const READ_TIMEOUT_MS = 8_000;
const READ_MAX_ATTEMPTS = 2;
const MAX_BODY_BYTES = 1024;

export interface CleanupPlanDeps {
  /** The scanned wallet, or null when there is no such scan. */
  findScanWallet: (id: string) => Promise<string | null>;
  /** Created on first use: it reads the server-only RPC URL. */
  tokenAccounts: () => TokenAccountCaller;
  takeIp: (key: string, config: BucketConfig) => Promise<TakeResult>;
  /** Vercel BotID (ADR 0009); the page sends the challenge (src/instrumentation-client.ts). */
  checkBot: () => Promise<BotVerdict>;
  logger: Logger;
  now: () => Date;
}

export function defaultCleanupPlanDeps(): CleanupPlanDeps {
  let reader: TokenAccountCaller | undefined;
  return {
    findScanWallet: async (id) => (await getScan(getDb(), id))?.wallet ?? null,
    tokenAccounts: () =>
      (reader ??= createHeliusTokenAccountReader({
        rpcUrl: heliusRpcUrl(process.env),
        acquire: heliusBucket(getDb(), resolveHeliusRps(process.env.HELIUS_RPS_LIMIT)),
        timeoutMs: READ_TIMEOUT_MS,
        maxAttempts: READ_MAX_ATTEMPTS,
      })),
    takeIp: (key, config) => takeTokens(getDb(), key, config),
    checkBot: () => checkBot(),
    logger: rootLogger,
    now: () => new Date(),
  };
}

/** The body is optional; when present it must be an empty JSON object (no parameter is accepted). */
async function checkBody(request: Request): Promise<Response | null> {
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return apiError(400, "invalid_request", "The request body must be empty or {}.");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return apiError(400, "invalid_request", "The request body must be empty or {}.");
  if (text.trim() === "") return null;
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "object" && body !== null && !Array.isArray(body) && Object.keys(body).length === 0) return null;
  } catch {
    // falls through to the error below
  }
  return apiError(400, "invalid_request", "The request body must be empty or {}.");
}

async function readAccounts(deps: CleanupPlanDeps, wallet: string, log: Logger) {
  try {
    return await readTokenAccounts(deps.tokenAccounts(), wallet);
  } catch (error) {
    const code = error instanceof HeliusError ? error.code : "unknown";
    if (code === "config") {
      log.error("cleanup plan: Solana RPC not configured");
      return apiError(503, "not_configured", "The Solana connection is not available right now.");
    }
    log.warn({ code, httpStatus: error instanceof HeliusError ? error.httpStatus : null }, "cleanup plan: account read failed");
    return apiError(502, "upstream_error", "Could not read your token accounts from Solana. Try again.");
  }
}

export function createCleanupPlanHandler(deps: CleanupPlanDeps = defaultCleanupPlanDeps()) {
  async function handle(rawId: string, request: Request, log: Logger): Promise<Response> {
    if (!scanIdSchema.safeParse(rawId).success) return apiError(404, "not_found", "No scan with that id.");
    const badBody = await checkBody(request);
    if (badBody) return badBody;
    if ((await deps.checkBot()) === "bot") {
      log.warn("cleanup plan refused: bot");
      return apiError(403, "bot", "This request looks automated. Open the page in a browser to see your empty accounts.");
    }
    const perIp = await deps.takeIp(cleanupPlanIpBucketKey(ipHash(request)), CLEANUP_PLAN_IP_BUCKET);
    if (!perIp.allowed) {
      const retryAfter = String(perIp.retryAfterSeconds ?? 60);
      return apiError(429, "rate_limited", "Too many requests from this network. Try again shortly.", { "retry-after": retryAfter });
    }
    const wallet = await deps.findScanWallet(rawId);
    if (!wallet) return apiError(404, "not_found", "No scan with that id.");
    const accounts = await readAccounts(deps, wallet, log);
    if (accounts instanceof Response) return accounts;
    const plan = planClose(accounts, wallet);
    log.info({ read: accounts.length, closable: plan.accounts.length, excluded: plan.exclusions.length, batches: plan.batches.length }, "cleanup plan");
    const body: CleanupPlanResponse = { plan, reasons: EXCLUSION_MESSAGES, readAt: deps.now().toISOString() };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  }

  return async function post(rawId: string, request: Request): Promise<Response> {
    const started = Date.now();
    const log = deps.logger.child({ step: "api", route: "cleanup-plan", scanId: rawId.slice(0, 32) });
    const response = await handle(rawId, request, log);
    log.info({ status: response.status, ms: Date.now() - started }, "cleanup plan request");
    return response;
  };
}
