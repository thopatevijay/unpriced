import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
// Relative imports: drizzle-kit loads this file without the `@/` path alias.
import { EVENT_KINDS, LEG_DIRECTIONS, LEG_ROLES, type ReadPhase } from "../core/ledger/types";
import type { PricePhase } from "../core/scans/types";
import type { FxHourly, PublicLink } from "../core/market/types";
import { PRICE_TIERS, type PriceReceipt } from "../core/pricing/types";
import type { LastTradePriceSource } from "../core/records/price";
import type { LiquidityPoint, PoolStatus, RecordFact, SecurityFlags } from "../core/records/types";
import { HISTORY_COVERAGES, SCAN_STATUSES, type PricingCoverage } from "../core/scans/types";

// Data model (architecture §5, M1-01). Enum values come from src/core, so the domain unions and the
// database cannot drift. Amounts and prices are numeric read as strings: never a float.

const tz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const decimal = (name: string) => numeric(name, { mode: "string" });

export const scanStatus = pgEnum("scan_status", SCAN_STATUSES);
export const historyCoverage = pgEnum("history_coverage", HISTORY_COVERAGES);
export const eventKind = pgEnum("event_kind", EVENT_KINDS);
export const legDirection = pgEnum("leg_direction", LEG_DIRECTIONS);
export const legRole = pgEnum("leg_role", LEG_ROLES);
export const priceTier = pgEnum("price_tier", PRICE_TIERS);

// Bootstrap table (M0-07). Kept: the hello workflow writes to it until M1-02 replaces that proof.
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

export const scans = pgTable(
  "scans",
  {
    id: text("id").primaryKey(),
    wallet: text("wallet").notNull(),
    status: scanStatus("status").notNull().default("queued"),
    historyCoverage: historyCoverage("history_coverage"),
    historyCoverageReason: text("history_coverage_reason"),
    pricingCoverage: jsonb("pricing_coverage").$type<PricingCoverage>().notNull().default({}),
    txTotal: integer("tx_total").notNull().default(0),
    txRead: integer("tx_read").notNull().default(0),
    legsPriced: integer("legs_priced").notNull().default(0),
    cgCalls: integer("cg_calls").notNull().default(0),
    // M4-05: answers served from the normalised CoinGecko caches (OHLCV windows, trade prices) at 0 calls.
    cgCacheHits: integer("cg_cache_hits").notNull().default(0),
    heliusCredits: integer("helius_credits").notNull().default(0),
    stepCount: integer("step_count").notNull().default(0),
    // Unique while set; the key embeds the UTC day, and expired scans are deleted by retention.
    dedupeKey: text("dedupe_key"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
    expiresAt: tz("expires_at").notNull().default(sql`now() + interval '30 days'`),
    errorCode: text("error_code"),
    // M4-05: the demo wallet's scan is kept past the 30-day retention (its expires_at is 'infinity'). Still real data.
    retentionExempt: boolean("retention_exempt").notNull().default(false),
    // M4-08 SLO metrics: ms from created_at to the last state change, written in the same UPDATE as every step
    // transition and the failure (final once the scan is finished); and when the current waiting_for_data spell began.
    durationMs: integer("duration_ms"),
    waitingSince: tz("waiting_since"),
    // History read checkpoint (M1-03): phase, the gTFA paginationToken, and the pre-flight window
    // ("<slot>:<transactionIndex>", oldest and newest transaction included).
    readPhase: text("read_phase").$type<ReadPhase>().notNull().default("preflight"),
    readCursor: text("read_cursor"),
    readFloor: text("read_floor"),
    readCeiling: text("read_ceiling"),
    // Pricing checkpoint (M2-06): `fetch` gathers evidence, `assign` writes assignments after the event id in
    // `price_cursor`, `done` when every leg has one. `price_stop` says why fetching stopped early (budget, time).
    pricePhase: text("price_phase").$type<PricePhase>().notNull().default("fetch"),
    priceCursor: bigint("price_cursor", { mode: "number" }),
    priceStop: text("price_stop"),
  },
  (t) => [
    uniqueIndex("scans_dedupe_key_uq").on(t.dedupeKey),
    index("scans_expires_at_idx").on(t.expiresAt),
    index("scans_wallet_created_at_idx").on(t.wallet, t.createdAt),
    check("scans_read_phase_ck", sql`${t.readPhase} IN ('preflight', 'reading', 'done')`),
    check("scans_price_phase_ck", sql`${t.pricePhase} IN ('fetch', 'assign', 'done')`),
  ],
);

export const events = pgTable(
  "events",
  {
    id: id(),
    scanId: text("scan_id")
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    signature: text("signature").notNull(),
    ixIndex: integer("ix_index").notNull(),
    slot: bigint("slot", { mode: "number" }).notNull(),
    blockTime: tz("block_time").notNull(),
    kind: eventKind("kind").notNull(),
    notes: jsonb("notes").$type<Record<string, unknown>>(),
  },
  (t) => [
    uniqueIndex("events_natural_uq").on(t.scanId, t.signature, t.ixIndex),
    index("events_scan_block_time_idx").on(t.scanId, t.blockTime),
  ],
);

export const legs = pgTable(
  "legs",
  {
    id: id(),
    eventId: bigint("event_id", { mode: "number" })
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    n: smallint("n").notNull(),
    mint: text("mint").notNull(),
    rawAmount: numeric("raw_amount", { precision: 40, scale: 0, mode: "string" }).notNull(),
    decimals: smallint("decimals").notNull(),
    direction: legDirection("direction").notNull(),
    uiMultiplier: decimal("ui_multiplier"),
    role: legRole("role").notNull(),
  },
  (t) => [
    uniqueIndex("legs_natural_uq").on(t.eventId, t.n),
    check("legs_raw_amount_u64", sql`${t.rawAmount} >= 0 AND ${t.rawAmount} <= 18446744073709551615`),
    check("legs_decimals_range", sql`${t.decimals} BETWEEN 0 AND 255`),
    check("legs_n_nonnegative", sql`${t.n} >= 0`),
  ],
);

export const receipts = pgTable(
  "receipts",
  {
    id: id(),
    endpoint: text("endpoint").notNull(),
    params: jsonb("params").$type<Record<string, unknown>>().notNull(),
    fetchedAt: tz("fetched_at").notNull(),
    responseSha256: text("response_sha256").notNull(),
    pool: text("pool"),
    dex: text("dex"),
    block: bigint("block", { mode: "number" }),
    candleTs: tz("candle_ts"),
    liquidityUsd: decimal("liquidity_usd"),
    publicLinks: jsonb("public_links").$type<PublicLink[]>().notNull().default([]),
  },
  (t) => [
    // Natural key, so a re-run step reuses the receipt instead of adding a copy.
    uniqueIndex("receipts_natural_uq").on(t.endpoint, t.responseSha256, t.params),
    check("receipts_sha256_hex", sql`${t.responseSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const priceAssignments = pgTable(
  "price_assignments",
  {
    // Primary key on the leg: exactly one assignment per leg.
    legId: bigint("leg_id", { mode: "number" })
      .primaryKey()
      .references(() => legs.id, { onDelete: "cascade" }),
    usdUnitPrice: decimal("usd_unit_price"),
    tier: priceTier("tier").notNull(),
    receiptId: bigint("receipt_id", { mode: "number" }).references(() => receipts.id, {
      onDelete: "restrict",
    }),
    reason: text("reason"),
    // What the number rests on (M2-06, shown by M2-07's receipt drawer); null exactly for needs_review.
    receiptDetail: jsonb("receipt_detail").$type<PriceReceipt>(),
  },
  (t) => [
    index("price_assignments_tier_idx").on(t.tier),
    index("price_assignments_receipt_idx").on(t.receiptId),
    check("price_assignments_receipt_required", sql`${t.tier} = 'needs_review' OR ${t.receiptId} IS NOT NULL`),
    check("price_assignments_reason_required", sql`${t.tier} <> 'needs_review' OR ${t.reason} IS NOT NULL`),
    check("price_assignments_price_required", sql`${t.tier} = 'needs_review' OR ${t.usdUnitPrice} IS NOT NULL`),
  ],
);

// What each CoinGecko request of a scan returned (M2-06): normalised values trimmed to the scan's event times,
// never a raw body. A resumed price step re-plans from these rows and repeats no request. Deleted with the scan.
export const scanMarketRequests = pgTable(
  "scan_market_requests",
  {
    scanId: text("scan_id")
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    ok: boolean("ok").notNull(),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scanId, t.key] })],
);

export const fxHourly = pgTable(
  "fx_hourly",
  {
    fiat: text("fiat").notNull(),
    hour: tz("hour").notNull(),
    usdToFiat: decimal("usd_to_fiat").notNull(),
    sourcePath: text("source_path").notNull(),
    sourceParams: jsonb("source_params").$type<FxHourly["sourceParams"]>().notNull(),
    fetchedAt: tz("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.fiat, t.hour] })],
);

export const ohlcCache = pgTable(
  "ohlc_cache",
  {
    pool: text("pool").notNull(),
    timeframe: text("timeframe").notNull(),
    // M3-09: the side the candle prices (OHLCV `token` param: base, quote or a token address).
    token: text("token").notNull().default("base"),
    ts: tz("ts").notNull(),
    open: decimal("o").notNull(),
    high: decimal("h").notNull(),
    low: decimal("l").notNull(),
    close: decimal("c").notNull(),
    volume: decimal("v").notNull(),
    fetchedAt: tz("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.pool, t.timeframe, t.token, t.ts] })],
);

// Which OHLCV request a set of cached candles answered (M2-02). Responses are sparse (only traded
// intervals), so the candles alone cannot say whether a range is complete; this row can, and it keeps
// the receipt a cache hit must still return.
export const ohlcCacheWindows = pgTable(
  "ohlc_cache_windows",
  {
    pool: text("pool").notNull(),
    timeframe: text("timeframe").notNull(),
    token: text("token").notNull().default("base"),
    beforeTs: tz("before_ts").notNull(),
    limit: integer("lim").notNull(),
    candleCount: integer("candle_count").notNull(),
    oldestTs: tz("oldest_ts"),
    newestTs: tz("newest_ts"),
    receiptId: bigint("receipt_id", { mode: "number" })
      .notNull()
      .references(() => receipts.id, { onDelete: "restrict" }),
    fetchedAt: tz("fetched_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.pool, t.timeframe, t.token, t.beforeTs, t.limit] })],
);

export const tradePriceCache = pgTable("trade_price_cache", {
  txSignature: text("tx_signature").primaryKey(),
  pool: text("pool").notNull(),
  block: bigint("block", { mode: "number" }).notNull(),
  fromTokenUsd: decimal("from_token_usd"),
  toTokenUsd: decimal("to_token_usd"),
  // The mints the two prices belong to: a row is matched to a leg by mint, never by direction (a routed
  // trade's hop need not start with the token the wallet sold). Null on rows written before 0008: unused.
  fromToken: text("from_token"),
  toToken: text("to_token"),
  fetchedAt: tz("fetched_at").notNull().defaultNow(),
  // The receipt of the response the prices came from (M2-02): a cached price still carries its proof.
  receiptId: bigint("receipt_id", { mode: "number" }).references(() => receipts.id, { onDelete: "restrict" }),
});

export const deadRecords = pgTable(
  "dead_records",
  {
    scanId: text("scan_id")
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    mint: text("mint").notNull(),
    lastTradeAt: tz("last_trade_at"),
    lastTradeUsd: decimal("last_trade_usd"),
    // M3-09: the USD unit price at the last trade and where it comes from (`trade` | `day_close`).
    lastTradePriceUsd: decimal("last_trade_price_usd"),
    lastTradePriceSource: text("last_trade_price_source").$type<LastTradePriceSource>(),
    liquiditySeries: jsonb("liquidity_series").$type<LiquidityPoint[]>().notNull().default([]),
    reserveUsdNow: decimal("reserve_usd_now"),
    poolStatus: jsonb("pool_status").$type<PoolStatus[]>().notNull().default([]),
    topHolderShare: decimal("top_holder_share"),
    securityFlags: jsonb("security_flags").$type<SecurityFlags>(),
    deadRule: text("dead_rule"),
    recordCoverage: jsonb("record_coverage").$type<RecordFact[]>().notNull().default([]),
    receiptIds: jsonb("receipt_ids").$type<number[]>().notNull().default([]),
    // M3-01: the receipts behind each fact (RecordFact → receipt ids); a fact absent here is in record_coverage.
    factReceipts: jsonb("fact_receipts").$type<Partial<Record<RecordFact, number[]>>>().notNull().default({}),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scanId, t.mint] })],
);

export const rateBuckets = pgTable("rate_buckets", {
  key: text("key").primaryKey(),
  tokens: decimal("tokens").notNull(),
  refilledAt: tz("refilled_at").notNull().defaultNow(),
  /** Sliding-window log of a vendor limit (ADR 0017): grant times still inside the window. Null for token buckets. */
  grants: tz("grants").array(),
});

export type AppMetaRow = typeof appMeta.$inferSelect;
export type ScanRow = typeof scans.$inferSelect;
export type NewScanRow = typeof scans.$inferInsert;
export type EventRow = typeof events.$inferSelect;
export type LegRow = typeof legs.$inferSelect;
export type PriceAssignmentRow = typeof priceAssignments.$inferSelect;
export type ReceiptRow = typeof receipts.$inferSelect;
export type FxHourlyRow = typeof fxHourly.$inferSelect;
export type OhlcRow = typeof ohlcCache.$inferSelect;
export type TradePriceRow = typeof tradePriceCache.$inferSelect;
export type NewTradePriceRow = typeof tradePriceCache.$inferInsert;
export type OhlcWindowRow = typeof ohlcCacheWindows.$inferSelect;
export type DeadRecordRow = typeof deadRecords.$inferSelect;
export type ScanMarketRequestRow = typeof scanMarketRequests.$inferSelect;
export type RateBucketRow = typeof rateBuckets.$inferSelect;
