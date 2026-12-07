ALTER TABLE "ohlc_cache" ADD COLUMN "token" text DEFAULT 'base' NOT NULL;--> statement-breakpoint
ALTER TABLE "ohlc_cache_windows" ADD COLUMN "token" text DEFAULT 'base' NOT NULL;--> statement-breakpoint
ALTER TABLE "ohlc_cache" DROP CONSTRAINT "ohlc_cache_pool_timeframe_ts_pk";--> statement-breakpoint
ALTER TABLE "ohlc_cache_windows" DROP CONSTRAINT "ohlc_cache_windows_pool_timeframe_before_ts_lim_pk";--> statement-breakpoint
ALTER TABLE "ohlc_cache" ADD CONSTRAINT "ohlc_cache_pool_timeframe_token_ts_pk" PRIMARY KEY("pool","timeframe","token","ts");--> statement-breakpoint
ALTER TABLE "ohlc_cache_windows" ADD CONSTRAINT "ohlc_cache_windows_pool_timeframe_token_before_ts_lim_pk" PRIMARY KEY("pool","timeframe","token","before_ts","lim");--> statement-breakpoint
ALTER TABLE "dead_records" ADD COLUMN "last_trade_price_usd" numeric;--> statement-breakpoint
ALTER TABLE "dead_records" ADD COLUMN "last_trade_price_source" text;
