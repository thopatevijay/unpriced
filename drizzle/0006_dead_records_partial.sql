ALTER TYPE "public"."scan_status" ADD VALUE 'partial';--> statement-breakpoint
ALTER TABLE "dead_records" ADD COLUMN "fact_receipts" jsonb DEFAULT '{}'::jsonb NOT NULL;