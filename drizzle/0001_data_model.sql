CREATE TYPE "public"."event_kind" AS ENUM('swap', 'transfer_in', 'transfer_out', 'airdrop_like', 'fee', 'tip', 'rent_deposit', 'rent_refund', 'close', 'failed_tx', 'spam');--> statement-breakpoint
CREATE TYPE "public"."history_coverage" AS ENUM('complete', 'pre_2022_gap', 'truncated');--> statement-breakpoint
CREATE TYPE "public"."leg_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."leg_role" AS ENUM('trade', 'fee', 'tip', 'rent', 'platform_fee');--> statement-breakpoint
CREATE TYPE "public"."price_tier" AS ENUM('own_fill', 'own_fill_candle_ref', 'implied_fill', 'same_block', 'candle', 'inactive_source', 'needs_review');--> statement-breakpoint
CREATE TYPE "public"."scan_status" AS ENUM('queued', 'reading', 'pricing', 'recording', 'complete', 'waiting_for_data', 'failed');--> statement-breakpoint
CREATE TABLE "dead_records" (
	"scan_id" text NOT NULL,
	"mint" text NOT NULL,
	"last_trade_at" timestamp with time zone,
	"last_trade_usd" numeric,
	"liquidity_series" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reserve_usd_now" numeric,
	"pool_status" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"top_holder_share" numeric,
	"security_flags" jsonb,
	"dead_rule" text,
	"record_coverage" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"receipt_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dead_records_scan_id_mint_pk" PRIMARY KEY("scan_id","mint")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"scan_id" text NOT NULL,
	"signature" text NOT NULL,
	"ix_index" integer NOT NULL,
	"slot" bigint NOT NULL,
	"block_time" timestamp with time zone NOT NULL,
	"kind" "event_kind" NOT NULL,
	"notes" jsonb
);
--> statement-breakpoint
CREATE TABLE "fx_hourly" (
	"fiat" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"usd_to_fiat" numeric NOT NULL,
	"source_path" text NOT NULL,
	"source_params" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_hourly_fiat_hour_pk" PRIMARY KEY("fiat","hour")
);
--> statement-breakpoint
CREATE TABLE "legs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "legs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"event_id" bigint NOT NULL,
	"n" smallint NOT NULL,
	"mint" text NOT NULL,
	"raw_amount" numeric(40, 0) NOT NULL,
	"decimals" smallint NOT NULL,
	"direction" "leg_direction" NOT NULL,
	"ui_multiplier" numeric,
	"role" "leg_role" NOT NULL,
	CONSTRAINT "legs_raw_amount_u64" CHECK ("legs"."raw_amount" >= 0 AND "legs"."raw_amount" <= 18446744073709551615),
	CONSTRAINT "legs_decimals_range" CHECK ("legs"."decimals" BETWEEN 0 AND 255),
	CONSTRAINT "legs_n_nonnegative" CHECK ("legs"."n" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ohlc_cache" (
	"pool" text NOT NULL,
	"timeframe" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"o" numeric NOT NULL,
	"h" numeric NOT NULL,
	"l" numeric NOT NULL,
	"c" numeric NOT NULL,
	"v" numeric NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ohlc_cache_pool_timeframe_ts_pk" PRIMARY KEY("pool","timeframe","ts")
);
--> statement-breakpoint
CREATE TABLE "price_assignments" (
	"leg_id" bigint PRIMARY KEY NOT NULL,
	"usd_unit_price" numeric,
	"tier" "price_tier" NOT NULL,
	"receipt_id" bigint,
	"reason" text,
	CONSTRAINT "price_assignments_receipt_required" CHECK ("price_assignments"."tier" = 'needs_review' OR "price_assignments"."receipt_id" IS NOT NULL),
	CONSTRAINT "price_assignments_reason_required" CHECK ("price_assignments"."tier" <> 'needs_review' OR "price_assignments"."reason" IS NOT NULL),
	CONSTRAINT "price_assignments_price_required" CHECK ("price_assignments"."tier" = 'needs_review' OR "price_assignments"."usd_unit_price" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "rate_buckets" (
	"key" text PRIMARY KEY NOT NULL,
	"tokens" numeric NOT NULL,
	"refilled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "receipts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"endpoint" text NOT NULL,
	"params" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"response_sha256" text NOT NULL,
	"pool" text,
	"dex" text,
	"block" bigint,
	"candle_ts" timestamp with time zone,
	"liquidity_usd" numeric,
	"public_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "receipts_sha256_hex" CHECK ("receipts"."response_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "scans" (
	"id" text PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"status" "scan_status" DEFAULT 'queued' NOT NULL,
	"history_coverage" "history_coverage",
	"history_coverage_reason" text,
	"pricing_coverage" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tx_total" integer DEFAULT 0 NOT NULL,
	"tx_read" integer DEFAULT 0 NOT NULL,
	"legs_priced" integer DEFAULT 0 NOT NULL,
	"cg_calls" integer DEFAULT 0 NOT NULL,
	"helius_credits" integer DEFAULT 0 NOT NULL,
	"step_count" integer DEFAULT 0 NOT NULL,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '30 days' NOT NULL,
	"error_code" text
);
--> statement-breakpoint
CREATE TABLE "trade_price_cache" (
	"tx_signature" text PRIMARY KEY NOT NULL,
	"pool" text NOT NULL,
	"block" bigint NOT NULL,
	"from_token_usd" numeric,
	"to_token_usd" numeric,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dead_records" ADD CONSTRAINT "dead_records_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legs" ADD CONSTRAINT "legs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_assignments" ADD CONSTRAINT "price_assignments_leg_id_legs_id_fk" FOREIGN KEY ("leg_id") REFERENCES "public"."legs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_assignments" ADD CONSTRAINT "price_assignments_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "events_natural_uq" ON "events" USING btree ("scan_id","signature","ix_index");--> statement-breakpoint
CREATE INDEX "events_scan_block_time_idx" ON "events" USING btree ("scan_id","block_time");--> statement-breakpoint
CREATE UNIQUE INDEX "legs_natural_uq" ON "legs" USING btree ("event_id","n");--> statement-breakpoint
CREATE INDEX "price_assignments_tier_idx" ON "price_assignments" USING btree ("tier");--> statement-breakpoint
CREATE INDEX "price_assignments_receipt_idx" ON "price_assignments" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_natural_uq" ON "receipts" USING btree ("endpoint","response_sha256","params");--> statement-breakpoint
CREATE UNIQUE INDEX "scans_dedupe_key_uq" ON "scans" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "scans_expires_at_idx" ON "scans" USING btree ("expires_at");