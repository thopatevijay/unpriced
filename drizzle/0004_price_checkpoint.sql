CREATE TABLE "scan_market_requests" (
	"scan_id" text NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scan_market_requests_scan_id_key_pk" PRIMARY KEY("scan_id","key")
);
--> statement-breakpoint
ALTER TABLE "price_assignments" ADD COLUMN "receipt_detail" jsonb;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "price_phase" text DEFAULT 'fetch' NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "price_cursor" bigint;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "price_stop" text;--> statement-breakpoint
ALTER TABLE "scan_market_requests" ADD CONSTRAINT "scan_market_requests_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_price_phase_ck" CHECK ("scans"."price_phase" IN ('fetch', 'assign', 'done'));