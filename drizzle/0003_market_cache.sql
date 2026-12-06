CREATE TABLE "ohlc_cache_windows" (
	"pool" text NOT NULL,
	"timeframe" text NOT NULL,
	"before_ts" timestamp with time zone NOT NULL,
	"lim" integer NOT NULL,
	"candle_count" integer NOT NULL,
	"oldest_ts" timestamp with time zone,
	"newest_ts" timestamp with time zone,
	"receipt_id" bigint NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ohlc_cache_windows_pool_timeframe_before_ts_lim_pk" PRIMARY KEY("pool","timeframe","before_ts","lim")
);
--> statement-breakpoint
ALTER TABLE "trade_price_cache" ADD COLUMN "receipt_id" bigint;--> statement-breakpoint
ALTER TABLE "ohlc_cache_windows" ADD CONSTRAINT "ohlc_cache_windows_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_price_cache" ADD CONSTRAINT "trade_price_cache_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE restrict ON UPDATE no action;