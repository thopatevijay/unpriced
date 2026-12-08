ALTER TABLE "scans" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "waiting_since" timestamp with time zone;