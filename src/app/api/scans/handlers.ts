import { createHash } from "node:crypto";
import type { Logger } from "pino";
import {
  failScan,
  countTransactionsBeforeSlot,
  findLiveScanByDedupeKey,
  fxGapRange,
  getFiatValues,
  getScan,
  incrementCapped,
  insertScan,
  listEventsPage,
  releaseExpiredDedupeKey,
  takeTokens,
  type AnyDb,
  type BucketConfig,
  type LegFiatValue,
} from "@/adapters/db";
import { checkBot, type BotVerdict } from "@/adapters/botid/check";
import { logger as rootLogger, scanLogger } from "@/adapters/logging/logger";
import {
  createScanBodySchema,
  decodeEventCursor,
  encodeEventCursor,
  eventsQuerySchema,
  EVENTS_PAGE_MAX,
  scanIdSchema,
  type EventsResponse,
  type LegResponse,
  type ApiErrorCode,
  type CreateScanResponse,
  type ScanStatusResponse,
} from "@/core/scans/api-schemas";
import { PRE_2022_SLOT } from "@/core/ledger/coverage";
import { newScanId, scanDedupeKey, utcDay } from "@/core/scans/ids";
import { DEFAULT_FIAT, isSupportedFiat, type Fiat } from "@/core/pricing/currencies";
import { floorHour, FX_LABEL } from "@/core/pricing/fx";
import type { FxJobRunner, JobRunner } from "@/core/scans/job-runner";
import { IP_BUCKET, resolveDailyCap } from "@/core/scans/limits";
import type { Scan } from "@/core/scans/types";
import { getDb } from "@/db/client";

// /api/scans logic, kept out of the route files so tests can inject the logger, the bot check and the
// limits (Next route modules may only export handlers). Order on POST: validate → BotID → per-IP bucket
// → dedupe (returns the existing scan) → daily cap → insert `queued` → start the workflow.

export interface ScanApiDeps {
  db: () => AnyDb;
  jobRunner: () => Promise<JobRunner>;
  /** Background FX loads (M2-03); defaults to the Workflow runner, loaded on first use. */
  fxRunner?: () => Promise<FxJobRunner>;
  checkBot: () => Promise<BotVerdict>;
  logger: Logger;
  dailyCap: () => number;
  now: () => Date;
}

export function defaultScanApiDeps(): ScanApiDeps {
  return {
    db: () => getDb(),
    // Loaded on first POST: GET and the error paths never pull in the Workflow runtime.
    jobRunner: async () => (await import("@/adapters/workflow/job-runner")).workflowJobRunner,
    checkBot: () => checkBot(),
    logger: rootLogger,
    dailyCap: () => resolveDailyCap(process.env.SCAN_DAILY_CAP),
    now: () => new Date(),
  };
}

export function apiError(status: number, code: ApiErrorCode, message: string, headers?: HeadersInit): Response {
  return Response.json({ code, message }, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** The client IP as Vercel reports it (first `x-forwarded-for` hop), hashed: raw IPs are never stored or logged. */
export function ipHash(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(ip).digest("hex");
}

function secondsToNextUtcDay(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

function pgErrorCode(error: unknown): string | undefined {
  let e: unknown = error;
  for (let depth = 0; e instanceof Error && depth < 5; depth++) {
    const code = (e as Error & { code?: unknown }).code;
    if (typeof code === "string") return code;
    e = e.cause;
  }
  return undefined;
}

async function readWallet(request: Request): Promise<{ wallet: string } | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "invalid_request", "Body must be JSON: {\"wallet\": \"<Solana address>\"}.");
  }
  if (typeof body !== "object" || body === null) {
    return apiError(400, "invalid_request", "Body must be a JSON object.");
  }
  const parsed = createScanBodySchema.safeParse(body);
  if (!parsed.success) return apiError(400, "invalid_wallet", "That is not a Solana wallet address.");
  return parsed.data;
}

const accepted = (scan: Scan, status: 200 | 202): Response =>
  Response.json({ id: scan.id, status: scan.status } satisfies CreateScanResponse, {
    status,
    headers: { "cache-control": "no-store" },
  });

/** Inserts the scan; on a dedupe-key collision returns the scan that won, or frees an expired key once. */
async function insertOrExisting(db: AnyDb, id: string, wallet: string, dedupeKey: string): Promise<{ scan: Scan; created: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return { scan: await insertScan(db, { id, wallet, dedupeKey }), created: true };
    } catch (error) {
      if (pgErrorCode(error) !== "23505") throw error;
      const existing = await findLiveScanByDedupeKey(db, dedupeKey);
      if (existing) return { scan: existing, created: false };
      if (!(await releaseExpiredDedupeKey(db, dedupeKey))) throw error;
    }
  }
  throw new Error("insertOrExisting: dedupe key still taken");
}

export function createScanHandlers(deps: ScanApiDeps) {
  async function create(request: Request): Promise<Response> {
    const input = await readWallet(request);
    if (input instanceof Response) return input;
    const { wallet } = input;
    const ip = ipHash(request);
    const log = deps.logger.child({ step: "api", ipHash: ip });

    if ((await deps.checkBot()) === "bot") {
      log.warn("scan refused: bot");
      return apiError(403, "bot", "This request looks automated. Open the page in a browser to start a scan.");
    }

    const db = deps.db();
    const perIp = await takeTokens(db, `ip:${ip}`, IP_BUCKET);
    if (!perIp.allowed) {
      const retryAfter = String(perIp.retryAfterSeconds ?? 3600);
      log.warn({ retryAfter }, "scan refused: per-IP limit");
      return apiError(429, "rate_limited", "Too many scans from this network. Try again later.", { "retry-after": retryAfter });
    }

    const now = deps.now();
    const dedupeKey = await scanDedupeKey(wallet, "", now);
    const existing = await findLiveScanByDedupeKey(db, dedupeKey);
    if (existing) return accepted(existing, 200);

    const cap = deps.dailyCap();
    if ((await incrementCapped(db, `scans:day:${utcDay(now)}`, cap)) === null) {
      log.warn({ cap }, "scan refused: daily cap");
      return apiError(503, "daily_cap", "Today's scan limit is reached. Try again after 00:00 UTC.", {
        "retry-after": String(secondsToNextUtcDay(now)),
      });
    }

    const { scan, created } = await insertOrExisting(db, newScanId(), wallet, dedupeKey);
    if (!created) return accepted(scan, 200);
    const slog = scanLogger(scan.id, "api", log);
    try {
      const { runId } = await (await deps.jobRunner()).start(scan.id);
      slog.info({ wallet, runId }, "scan queued");
    } catch (error) {
      await failScan(db, scan.id, "start_failed");
      slog.error({ err: error }, "scan workflow did not start");
      return apiError(500, "internal", "The scan could not be started. Try again.");
    }
    return accepted(scan, 202);
  }

  async function get(rawId: string): Promise<Response> {
    const notFound = () => apiError(404, "not_found", "No scan with that id.");
    if (!scanIdSchema.safeParse(rawId).success) return notFound();
    const scan = await getScan(deps.db(), rawId);
    if (!scan) return notFound();
    const gap = scan.historyCoverage === "pre_2022_gap" ? await countTransactionsBeforeSlot(deps.db(), scan.id, PRE_2022_SLOT) : null;
    return Response.json(toStatusResponse(scan, gap), { headers: { "cache-control": "no-store" } });
  }

  /**
   * Missing rates for a non-USD fiat start ONE background load (a token per fiat per 5 minutes), never a
   * CoinGecko call inside the request; the page then shows USD with "FX gap" notes and `loading`.
   */
  async function fxStatusFor(db: AnyDb, scanId: string, fiat: Fiat): Promise<EventsResponse["fxStatus"]> {
    const gap = await fxGapRange(db, scanId, fiat);
    if (gap.gaps === 0 || !gap.from || !gap.to) return "ready";
    const slot = await takeTokens(db, `fx:${fiat}`, FX_LOAD_BUCKET);
    if (slot.allowed) {
      try {
        const runner = await (deps.fxRunner ?? defaultFxRunner)();
        const { runId } = await runner.start(fiat, floorHour(gap.from), floorHour(gap.to));
        deps.logger.info({ scanId, fiat, gaps: gap.gaps, runId }, "fx load started");
      } catch (error) {
        deps.logger.error({ err: error, scanId, fiat }, "fx load did not start");
      }
    }
    return "loading";
  }

  /** GET /api/scans/:id/events?cursor=&limit=&fiat= → one keyset page of events and legs, priced in `fiat`. */
  async function listEvents(rawId: string, url: URL): Promise<Response> {
    if (!scanIdSchema.safeParse(rawId).success) return apiError(404, "not_found", "No scan with that id.");
    const query = eventsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) return apiError(400, "invalid_request", `limit must be 1–${EVENTS_PAGE_MAX}; cursor must come from a previous page.`);
    const fiat = (query.data.fiat ?? DEFAULT_FIAT).toLowerCase();
    if (!isSupportedFiat(fiat)) return apiError(400, "unsupported_fiat", "That currency is not supported.");
    const after = query.data.cursor === undefined ? null : decodeEventCursor(query.data.cursor);
    if (query.data.cursor !== undefined && !after) return apiError(400, "invalid_request", "That cursor is not valid.");
    const db = deps.db();
    if (!(await getScan(db, rawId))) return apiError(404, "not_found", "No scan with that id.");
    const rows = await listEventsPage(db, rawId, after, query.data.limit);
    const page = rows.slice(0, query.data.limit);
    const lastRow = page.at(-1);
    const prices = lastRow ? await getFiatValues(db, rawId, fiat, { from: page[0]!.blockTime, to: lastRow.blockTime }) : [];
    const priceOf = new Map(prices.map((p) => [`${p.signature}:${p.ixIndex}:${p.n}`, toLegPrice(p)]));
    const body: EventsResponse = {
      events: page.map((e) => ({
        ...e,
        blockTime: e.blockTime.toISOString(),
        legs: e.legs.map((l) => ({ ...l, price: priceOf.get(`${e.signature}:${e.ixIndex}:${l.n}`) ?? null })),
      })),
      nextCursor: rows.length > query.data.limit && lastRow ? encodeEventCursor(lastRow) : null,
      fiat,
      fxLabel: FX_LABEL,
      fxStatus: fiat === "usd" ? "ready" : await fxStatusFor(db, rawId, fiat),
    };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  }

  return { create, get, listEvents };
}

/** One background FX load per fiat per 5 minutes, across all instances (Postgres bucket, ADR 0009). */
export const FX_LOAD_BUCKET: BucketConfig = { capacity: 1, refillPerSecond: 1 / 300 };

const defaultFxRunner = async (): Promise<FxJobRunner> => (await import("@/adapters/workflow/fx-runner")).workflowFxRunner;

function toLegPrice(p: LegFiatValue): LegResponse["price"] {
  return { tier: p.tier, usdUnitPrice: p.usdUnitPrice, fiatUnitPrice: p.fiatUnitPrice, fx: p.fx, rateHour: p.rateHour?.toISOString() ?? null };
}

export function toStatusResponse(scan: Scan, historyGapTransactions: number | null = null): ScanStatusResponse {
  const pricingCoverage: Record<string, number> = {};
  for (const [reason, n] of Object.entries(scan.pricingCoverage.needsReview ?? {})) if (typeof n === "number") pricingCoverage[reason] = n;
  return {
    id: scan.id,
    wallet: scan.wallet,
    status: scan.status,
    historyCoverage: scan.historyCoverage,
    historyCoverageReason: scan.historyCoverageReason,
    historyGapTransactions,
    pricingCoverage,
    counters: scan.counters,
    errorCode: scan.errorCode,
    createdAt: scan.createdAt.toISOString(),
    updatedAt: scan.updatedAt.toISOString(),
    expiresAt: scan.expiresAt.toISOString(),
  };
}
