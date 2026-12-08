// The POST /api/scans/:id/cleanup-plan contract (M4-02). M4-03 parses the response with this schema and hands
// `plan` unchanged to the transaction builder (src/adapters/solana/cleanup-tx.ts).
import { z } from "zod";
import { EXCLUSION_REASONS, type CloseAccountPlan, type ExclusionReason } from "./types";

/** Per-IP budget on the plan endpoint: each call costs 2 Helius credits. A burst of 10, then 1 every 6 s. */
export const CLEANUP_PLAN_IP_BUCKET = { capacity: 10, refillPerSecond: 1 / 6 } as const;
export const cleanupPlanIpBucketKey = (ipHash: string): string => `cleanup-plan:ip:${ipHash}`;

const u64 = z.string().regex(/^\d{1,20}$/);
const program = z.enum(["token", "token-2022"]);
const candidate = z.object({ address: z.string(), program, mint: z.string(), lamports: u64, harvest: z.boolean() }).strict();

export const closeAccountPlanSchema = z
  .object({
    owner: z.string(),
    accounts: z.array(candidate),
    totalLamports: u64,
    batches: z.array(z.object({ accounts: z.array(candidate).min(1), lamports: u64 }).strict()),
    exclusions: z.array(
      z.object({ address: z.string(), program, mint: z.string(), amount: u64, lamports: u64, reasons: z.array(z.enum(EXCLUSION_REASONS)).min(1) }).strict(),
    ),
  })
  .strict();

export const cleanupPlanResponseSchema = z
  .object({
    plan: closeAccountPlanSchema,
    /** Plain-language text for every exclusion reason code. */
    reasons: z.record(z.enum(EXCLUSION_REASONS), z.string()),
    /** Accounts were read at this ISO time; the plan is only as fresh as this. */
    readAt: z.string(),
  })
  .strict();

export interface CleanupPlanResponse {
  plan: CloseAccountPlan;
  reasons: Record<ExclusionReason, string>;
  readAt: string;
}
