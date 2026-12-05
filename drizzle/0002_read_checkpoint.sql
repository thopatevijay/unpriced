ALTER TABLE "scans" ADD COLUMN "read_phase" text DEFAULT 'preflight' NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "read_cursor" text;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "read_floor" text;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "read_ceiling" text;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_read_phase_ck" CHECK ("scans"."read_phase" IN ('preflight', 'reading', 'done'));