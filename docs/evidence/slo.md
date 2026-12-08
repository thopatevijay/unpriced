# Scan SLO (M4-08)

**Objective** (architecture §9): 95% of scans with ≤ 2,000 transactions finish within 3 minutes.

- **Eligible:** a finished scan (`complete`, `partial` or `failed`) created in the window, with `tx_total ≤ 2000`.
  A scan still running is not counted until it finishes.
- **Met:** `complete` or `partial` with `duration_ms ≤ 180000`. A `failed` scan never meets it.
- **Alert:** the daily cron (`GET /api/cron/retention`, 03:00 UTC) computes the last 24 h. With **≥ 5 eligible
  scans and < 95%** it sends a Sentry warning tagged `check:slo_breach`, and the Sentry alert
  "Unpriced · SLO breach" emails the owner.
- **Code:** `src/core/scans/slo.ts` (pure, unit-tested) and `src/adapters/db/slo.ts` (loads the rows).
  `scans.duration_ms` is the ms from `created_at` to the last state change. Postgres writes it in the same UPDATE as
  each step transition and the failure. Scans that finished before migration `0010` have `NULL` and are left out
  (a `failed` one still counts against).

## The SQL

```sql
-- SLO over the last 24 h (same rules as src/core/scans/slo.ts)
SELECT
  count(*)                                                                 AS eligible,
  count(*) FILTER (WHERE status IN ('complete', 'partial') AND duration_ms <= 180000) AS within_target,
  count(*) FILTER (WHERE status = 'failed')                                AS failed,
  round(100.0 * count(*) FILTER (WHERE status IN ('complete', 'partial') AND duration_ms <= 180000)
        / NULLIF(count(*), 0), 1)                                          AS pct_within_3_min
FROM scans
WHERE created_at >= now() - interval '24 hours'
  AND tx_total <= 2000
  AND (status = 'failed' OR (status IN ('complete', 'partial') AND duration_ms IS NOT NULL));
```

Per-scan metrics (one row per scan, all on `scans`; no second metrics store):

```sql
SELECT id, status, error_code, duration_ms, tx_total AS tx_count, step_count AS steps,
       cg_calls AS coingecko_calls, cg_cache_hits AS coingecko_cache_hits, helius_credits,
       pricing_coverage->'priced' AS tier_mix, pricing_coverage->'needsReview' AS needs_review
FROM scans ORDER BY created_at DESC;
```

## Measured values

| Run | Scans (eligible) | Within 3 min | SLO | Source |
|---|---|---|---|---|
| M3-GATE, live Helius + CoinGecko, local | 2 (494 tx demo wallet: ~53 s; 111 tx wallet: ~100 s) | 2 | **100%** (2 / 2; below the 5-scan alert minimum) | #34, M3-GATE numbers table (create → last update) |
| M4-08 local run, recorded fixtures, 2026-12-08 | 2 (208 tx `pumpfun-trader`: `partial`, 3,452 ms; 1 deliberately forced failure: 26,636 ms) | 1 | 50% (1 / 2, the forced failure counts against; no alert: < 5 eligible) | cron response `slo: {eligible: 2, withinTarget: 1, failed: 1, share: 0.5, breach: false}` |

**Current value: 100% (2 of 2 live scans within 3 minutes, M3-GATE).** That is too few scans to alert on. The
M4-08 local run exists to prove the metric writes and the failure path; its failure was forced, so it is not a
performance number. **M4-07** (load test, 20 concurrent scans) re-runs the SQL above over its run and adds the row
here.

| Run | Scans (eligible) | Within 3 min | SLO | Source |
|---|---|---|---|---|
| M4-GATE re-run of the M4-07 load test, commit `69a449a`, recorded fixtures, local `next dev`, 2026-12-08 (20 concurrent scans of the 208 tx pump.fun trader per scenario) | 62: steady 20, throttled 20, outage 20, caps 2 | 56: steady 20, throttled 20, outage 14, caps 2 | **90.3%** overall. Steady **100%** (p95 134.4 s); throttled **100%** (p95 145.8 s); outage 70% (p95 233.0 s, a 60 s CoinGecko outage by design; 0 failed) | `docs/evidence/load-test.md` (the SQL above, run verbatim per scenario). **Current value** |
| Earlier M4-07 gate run (superseded by the row above; before the sliding-window limits, #129), recorded fixtures, local `next dev`, 2026-12-08 (20 concurrent scans of the 208 tx pump.fun trader per scenario) | 62: steady 20, throttled 20, outage 20, caps 2 | 31: steady 20, throttled 7, outage 2, caps 2 | **50.0%** overall. Steady **100%** (p95 167.9 s); throttled 35% (p95 198.2 s); outage 10% (p95 338.6 s, a 60 s CoinGecko outage by design) | `docs/evidence/load-test.md` (the SQL above, run verbatim per scenario) |

Under 20 concurrent scans the duration is set by the shared CoinGecko budget (450 RPM; 1,033 CoinGecko requests for the
20 steady scans in the current run), not by the per-scan work: the warm-up scan alone took 10.3 s. The load run's CoinGecko count is inflated by
recording gaps (see the load-test report), so these durations are pessimistic for that mix.
