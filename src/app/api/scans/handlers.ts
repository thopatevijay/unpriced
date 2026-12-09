import type { Logger } from "pino";
import {
  failScan,
  countScanLegs,
  countTransactionsBeforeSlot,
  findCachedScan,
  findLiveScanByDedupeKey,
  fxGapRange,
  getFiatValues,
  getScan,
  incrementCapped,
  insertScan,
  fixSummary,
  getReceipts,
  listFixPage,
  releaseExpiredDedupeKey,
  takeTokens,
  type AnyDb,
} from "@/adapters/db";
import { checkBot, type BotVerdict } from "@/adapters/botid/check";
import { ipHash } from "@/adapters/http/client-ip";
import { startFxLoad } from "@/adapters/workflow/fx-load";
import { fiatValueIndex, toCoverageResponse, toEventResponse, toLegReceipt, toSummary } from "./events-body";
import { logger as rootLogger, scanLogger } from "@/adapters/logging/logger";
import {
  createScanBodySchema,
  decodeEventCursor,
  encodeEventCursor,
  eventsQuerySchema,
  EVENTS_PAGE_MAX,
  scanIdSchema,
  type EventsResponse,
  type ApiErrorCode,
  type CreateScanResponse,
  type ScanStatusResponse,
} from "@/core/scans/api-schemas";
import { PRE_2022_SLOT } from "@/core/ledger/coverage";
import { newScanId, scanDedupeKey, utcDay } from "@/core/scans/ids";
import { DEFAULT_FIAT, isSupportedFiat, type Fiat } from "@/core/pricing/currencies";
import { FX_LABEL } from "@/core/pricing/fx";
import type { FxJobRunner, JobRunner } from "@/core/scans/job-runner";
import { IP_BUCKET, resolveDailyCap } from "@/core/scans/limits";
import { isDemoWallet, RETENTION_EXEMPT_EXPIRES_AT, SCAN_CACHE_MS } from "@/core/scans/demo";
import type { Scan } from "@/core/scans/types";
import { getDb } from "@/db/client";

// /api/scans logic, kept out of the route files so tests can inject the logger, the bot check and the
// limits (Next route modules may only export handlers). Order on POST: validate → BotID → per-IP bucket
// → dedupe (returns today's scan) → 24 h scan cache (returns a finished scan, M4-05) → daily cap (the demo
// wallet is exempt) → insert `queued` → start the workflow.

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

export { ipHash };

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
export async function insertOrExisting(db: AnyDb, id: string, wallet: string, dedupeKey: string): Promise<{ scan: Scan; created: boolean }> {
  // The demo scan is kept past retention (M4-05): a flag, and an expiry no retention run reaches.
  const exempt = isDemoWallet(wallet) ? { retentionExempt: true, expiresAt: RETENTION_EXEMPT_EXPIRES_AT } : {};
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return { scan: await insertScan(db, { id, wallet, dedupeKey, ...exempt }), created: true };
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
    // Fiat is applied at read time, so a finished scan of the last 24 h answers any currency: no new run.
    const cached = await findCachedScan(db, wallet, new Date(now.getTime() - SCAN_CACHE_MS));
    if (cached) {
      log.info({ scanId: cached.id }, "scan served from the 24 h cache");
      return accepted(cached, 200);
    }

    const cap = deps.dailyCap();
    if (!isDemoWallet(wallet) && (await incrementCapped(db, `scans:day:${utcDay(now)}`, cap)) === null) {
      log.warn({ cap }, "scan refused: daily cap");
      return apiError(503, "daily_cap", "Busy today, try again tomorrow (after 00:00 UTC).", {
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
    return Response.json(toStatusResponse(scan, gap, await legsTotalOf(deps.db(), scan)), { headers: { "cache-control": "no-store" } });
  }

  /**
   * Missing rates for a non-USD fiat start ONE background load (a token per fiat per 5 minutes), never a
   * CoinGecko call inside the request; the page then shows USD with "FX gap" notes and `loading`.
   */
  async function fxStatusFor(db: AnyDb, scanId: string, fiat: Fiat): Promise<EventsResponse["fxStatus"]> {
    const gap = await fxGapRange(db, scanId, fiat);
    if (gap.gaps === 0 || !gap.from || !gap.to) return "ready";
    await startFxLoad({ db, logger: deps.logger, fxRunner: deps.fxRunner }, `fx:${fiat}`, fiat, { from: gap.from, to: gap.to }, { scanId, gaps: gap.gaps });
    return "loading";
  }

  /**
   * GET /api/scans/:id/events?cursor=&limit=&fiat=&view=&tier=&reason=&leg= → one keyset page of events in fix-list
   * order (value at stake, descending), priced in `fiat`. The first page carries the fix-list summary; `leg` returns
   * that leg's event with its full receipt (the drawer).
   */
  async function listEvents(rawId: string, url: URL): Promise<Response> {
    if (!scanIdSchema.safeParse(rawId).success) return apiError(404, "not_found", "No scan with that id.");
    const query = eventsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) return apiError(400, "invalid_request", `limit must be 1–${EVENTS_PAGE_MAX}; cursor must come from a previous page; view, tier and reason must be known values.`);
    const q = query.data;
    const fiat = (q.fiat ?? DEFAULT_FIAT).toLowerCase();
    if (!isSupportedFiat(fiat)) return apiError(400, "unsupported_fiat", "That currency is not supported.");
    const after = q.cursor === undefined ? null : decodeEventCursor(q.cursor);
    if (q.cursor !== undefined && !after) return apiError(400, "invalid_request", "That cursor is not valid.");
    const db = deps.db();
    const scan = await getScan(db, rawId);
    if (!scan) return apiError(404, "not_found", "No scan with that id.");
    const rows = await listFixPage(db, rawId, { view: q.leg ? "all" : q.view, tiers: q.tier, reason: q.reason, after, limit: q.limit, legId: q.leg });
    const page = rows.slice(0, q.limit);
    const leg = q.leg ? page[0]?.legs.find((l) => l.id === q.leg) : undefined;
    if (q.leg && !leg) return apiError(404, "not_found", "No token movement with that id in this scan.");
    // Status BEFORE values: rates only ever get added, so a "ready" decided first means every value read
    // after it has its rate. The other order let a load finish between the reads and answer "ready" with
    // USD fallbacks, and the client stops polling on "ready" (BL-01 7545350077).
    const fxStatus = fiat === "usd" ? "ready" : await fxStatusFor(db, rawId, fiat);
    const legIds = page.flatMap((e) => e.legs.map((l) => l.id));
    const fiatValues = fiatValueIndex(legIds.length > 0 ? await getFiatValues(db, rawId, fiat, { legIds }) : []);
    const lastRow = page.at(-1);
    const body: EventsResponse = {
      events: page.map((e) => toEventResponse(e, fiatValues)),
      nextCursor: rows.length > q.limit && lastRow ? encodeEventCursor({ ...lastRow, valueUsd: lastRow.sortValue }) : null,
      fiat,
      fxLabel: FX_LABEL,
      fxStatus,
      summary: !q.cursor && !q.leg ? toSummary(await fixSummary(db, rawId)) : null,
      coverage: toCoverageResponse(scan.pricingCoverage),
      receipt: leg && page[0] ? toLegReceipt(page[0], leg, await getReceipts(db, leg.receipt?.receiptIds ?? [])) : null,
    };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  }

  return { create, get, listEvents };
}

/**
 * The token movements to price: fixed once the read has finished (pricing adds no legs). The finished price step
 * stores it in its coverage; until then one indexed count. Null while reading: no total is estimated.
 */
async function legsTotalOf(db: AnyDb, scan: Scan): Promise<number | null> {
  if (typeof scan.pricingCoverage.legsTotal === "number") return scan.pricingCoverage.legsTotal;
  return scan.historyCoverage === null ? null : countScanLegs(db, scan.id);
}

export function toStatusResponse(scan: Scan, historyGapTransactions: number | null = null, legsTotal: number | null = null): ScanStatusResponse {
  const pricingCoverage: Record<string, number> = {};
  for (const [reason, n] of Object.entries(scan.pricingCoverage.needsReview ?? {})) if (typeof n === "number") pricingCoverage[reason] = n;
  return {
    id: scan.id,
    wallet: scan.wallet,
    status: scan.status,
    historyCoverage: scan.historyCoverage,
    historyCoverageReason: scan.historyCoverageReason,
    historyGapTransactions,
    legsTotal,
    pricingCoverage,
    counters: scan.counters,
    errorCode: scan.errorCode,
    createdAt: scan.createdAt.toISOString(),
    updatedAt: scan.updatedAt.toISOString(),
    expiresAt: scan.expiresAt.toISOString(),
  };
}
