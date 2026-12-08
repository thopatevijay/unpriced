ALTER TABLE "scans" ADD COLUMN "cg_cache_hits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "retention_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "scans_wallet_created_at_idx" ON "scans" USING btree ("wallet","created_at");