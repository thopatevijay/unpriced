---
title: "M1-01 · Data model + migrations (scans, events, legs, prices, receipts, fx_hourly, ohlc_cache, dead_records, rate_buckets)"
milestone: "M1 · Walking Skeleton"
labels: ["backend", "critical"]
blocked_by: ["M0-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-06", "P-10", "P-20"]
---

## Context

Every later ticket writes to or reads from these tables, so they come first. The rubric's "numbers right / no fabricated results" depends on two invariants being enforced in the schema: one price assignment per leg, and a receipt for every assignment that is not `needs_review`. Execution ("a judge can run it from the README") depends on migrations that apply cleanly to an empty database in under a minute.

## Scope

- `src/db/schema.ts` (Drizzle 0.45) with the tables in `docs/architecture.md` §5. The plan title says "prices"; the table is `price_assignments`. `trade_price_cache` is part of this ticket too (architecture §5):
  - `scans`: `id` (unguessable: ULID + ≥80 bits of randomness, text), `wallet`, `status` enum (`queued`, `reading`, `pricing`, `recording`, `complete`, `waiting_for_data`, `failed`), `history_coverage` (`complete` · `pre_2022_gap` · `truncated`) plus `history_coverage_reason`, `pricing_coverage` (jsonb: needs_review counts by reason), progress counters (`tx_total`, `tx_read`, `legs_priced`, `cg_calls`, `helius_credits`, `step_count`), `dedupe_key` (unique while not expired), `created_at`, `updated_at`, `expires_at` (created + 30 days), `error_code`.
  - `events`: key `(scan_id, signature, ix_index)`; `slot`, `block_time`, `kind` enum (`swap`, `transfer_in`, `transfer_out`, `airdrop_like`, `fee`, `tip`, `rent_deposit`, `rent_refund`, `close`, `failed_tx`, `spam`), `notes` (jsonb, e.g. transfer-fee note).
  - `legs`: key `(event_id, n)`; `mint`, `raw_amount` (numeric(40,0) or text holding a u64; never float), `decimals`, `direction` (`in` / `out`), `ui_multiplier` (nullable numeric), `role` (`trade`, `fee`, `tip`, `rent`, `platform_fee`).
  - `price_assignments`: primary key `leg_id` (exactly one per leg); `usd_unit_price` (numeric, no float), `tier` enum (`own_fill`, `own_fill_candle_ref`, `implied_fill`, `same_block`, `candle`, `inactive_source`, `needs_review`), `receipt_id` (nullable), `reason` (nullable); a CHECK constraint: `tier = 'needs_review' OR receipt_id IS NOT NULL`, and `tier <> 'needs_review' OR reason IS NOT NULL`.
  - `receipts`: endpoint path, params (jsonb, never a key), `fetched_at`, `response_sha256`, `pool`, `dex`, `block`, `candle_ts`, `liquidity_usd`, `public_links` (jsonb).
  - `fx_hourly`: key `(fiat, hour)`; `usd_to_fiat` numeric; source request path+params.
  - `ohlc_cache`: key `(pool, timeframe, ts)`; o/h/l/c/v numeric; `fetched_at`.
  - `trade_price_cache`: key `tx_signature`; matched CG trade prices (from/to USD), pool, block.
  - `dead_records`: key `(scan_id, mint)`; columns per architecture §2 `DeadMarketRecord` (filled by M3-01).
  - `rate_buckets`: key `key` (text); `tokens` numeric, `refilled_at`.
- Foreign keys with `ON DELETE CASCADE` from `events`/`legs`/`price_assignments`/`dead_records` to `scans`, so the 30-day retention delete is one statement.
- Indexes: `events (scan_id, block_time)`, `price_assignments (tier)`, `scans (dedupe_key)`, `scans (expires_at)`, and the cache keys.
- Drizzle-kit migration(s) in the migrations folder M0-07 set up; a repository module `src/adapters/db/` exposing typed insert/upsert helpers keyed on natural keys (idempotent steps rely on them).
- Domain types in `src/core/` (`Scan`, `WalletEvent`, `Leg`, `PriceAssignment`, `Receipt`, tier and reason unions) that the schema maps to; `src/core` stays free of Drizzle imports.

## Out of scope

- Writing scans or events (M1-02, M1-03); filling `dead_records` (M3-01); the retention cron (M4-04).
- Rate-limit logic on `rate_buckets` (M1-02).

## Acceptance Criteria

- [ ] On an empty Postgres (docker, `make up`), the migrations apply with exit 0 in < 60 s, and re-running them is a no-op.
- [ ] An integration test (vitest against the docker Postgres) shows inserting a `price_assignments` row with `tier='own_fill'` and `receipt_id NULL` fails with a CHECK violation, and `tier='needs_review'` without a `reason` fails.
- [ ] Inserting a second assignment for the same `leg_id` fails (one per leg).
- [ ] Deleting a scan removes its events, legs, assignments and dead records (cascade test).
- [ ] Upserting the same event twice by `(scan_id, signature, ix_index)` leaves one row (idempotency test).
- [ ] `raw_amount` round-trips `18446744073709551615` (u64 max) exactly.
- [ ] `pnpm lint` passes, including the `src/core` import boundary (no `drizzle-orm` import under `src/core`).
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `src/db/schema.ts`, the generated migration files, `src/adapters/db/*.ts`, `src/core/**/types.ts`
- `tests/integration/db-schema.test.ts`

## Validation Gate

```bash
set -euo pipefail
make up
pnpm db:migrate
pnpm db:migrate            # second run must be a no-op
pnpm vitest run tests/integration/db-schema.test.ts
grep -rn "drizzle-orm" src/core && { echo "core imports drizzle"; exit 1; } || true
./scripts/landing-checks.sh
```

## Handoff

- M1-02 (scans, `dedupe_key`, `rate_buckets`), M1-03 (events, legs, counters), M2-02/M2-03 (`ohlc_cache`, `trade_price_cache`, `fx_hourly`, `receipts`), M2-04/M2-05/M2-06 (`price_assignments`), M3-01 (`dead_records`) all import from `src/db/schema.ts` and `src/adapters/db/`. Post the table list and migration file names on the issue.
