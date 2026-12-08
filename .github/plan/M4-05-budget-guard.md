---
title: "M4-05 · Budget guard: credit alerts 50/80%, 24 h wallet cache, demo wallet served from cache"
milestone: "M4 · Cleanup & Hardening"
labels: ["backend"]
blocked_by: ["M3-GATE"]
estimate: "3h"
resources: ["COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-14", "P-16", "P-18", "P-27", "P-29", "P-30"]
---

## Context

Judging week is when the hosted app must work, and it runs on one CoinGecko Analyst key (500k
calls/month, 500 RPM) that must not be shared or exhausted. If the budget runs out, the live demo
dies and **Execution** fails. This ticket implements B6 #9: credit alerts, a per-wallet result
cache, a global daily scan cap, and a demo wallet that costs zero live CoinGecko calls.

## Scope

- Credit monitoring, `src/adapters/coingecko/key-usage.ts`:
  - calls `GET /key` at most once per completed scan (throttled to ≤ 1 call / 10 min via
    `rate_buckets`) and in the daily cron
  - computes used / monthly credit
  - at ≥ 50% and ≥ 80% it sends one Sentry message per threshold per month (deduped in the DB) and
    logs `cg_credit_threshold`
- Global daily scan cap:
  - counted in `rate_buckets`; when reached, `POST /api/scans` returns 503
    `{code:"daily_cap",message}` with plain copy ("Busy today, try again tomorrow")
  - a wallet that already has a cached scan is still served
  - the cap value comes from a new env var (listed in `.env.example` with a default in code)
- 24 h wallet cache:
  - `POST /api/scans` for a wallet with a `complete`/`partial` scan created within 24 h (same
    matched-rows hash) returns that scan id, with no new workflow run
  - fiat is read-time, so a currency change never re-scans
- Demo wallet:
  - the address comes from the fixture list (`tests/fixtures/wallets.json`, `demo`)
  - its scan is served from the 24 h scan cache; when a re-scan is needed, it runs entirely from the
    normalised caches (`ohlc_cache`, `trade_price_cache`, `fx_hourly`, all immutable past 3 days), so
    it makes **0 live CoinGecko calls** once warm
  - the demo scan is exempt from 30-day retention (flag on the scan; still real data, not a mode)
  - a daily cron warms it so judges never hit a cold path
- Per-scan metrics record `coingecko_calls` and `coingecko_cache_hits` (the counter M3-GATE reads).

## Out of scope

- The per-scan CoinGecko cap itself (M2-02) and the per-IP limit (M1-02): verified in M4-04.
- SLO alerts: M4-08. The load test of these limits: M4-07.

## Acceptance Criteria

- [ ] Threshold tests: replayed `/key` fixtures at 49%, 50% and 81% fire exactly the 50% and 80% alerts once each; a repeat does not re-fire (`pnpm vitest run src/adapters/coingecko tests/budget`)
- [ ] Daily cap test: scan N+1 of the day returns 503 `daily_cap`; a cached wallet is still served
- [ ] Cache test: a second POST for the same wallet within 24 h returns the same id and starts no workflow run
- [ ] Live check (local, real key): after warming, a demo-wallet `POST /api/scans` is served from the 24 h scan cache: same scan id, no new workflow run, 0 CoinGecko calls; posted on the issue (AC restated by the owner 2026-12-08, #39)
- [ ] The demo scan survives a retention cron run (test)
- [ ] One live `GET /key` reading posted on the issue (used / monthly; no key shown)

## Deliverables

- `src/adapters/coingecko/key-usage.ts` + tests
- Cap and cache logic in the scan API; the retention exemption; the warm cron entry in `vercel.json`
- The `.env.example` entry for the daily cap; `tests/budget/`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/adapters/coingecko tests/budget
pnpm run typecheck && pnpm run lint
grep -q '^SCAN_DAILY_CAP=' .env.example
jq -e '.demo' tests/fixtures/wallets.json >/dev/null
```

## Handoff

- **M4-07** load-tests the cap, the cache and the shared buckets.
- **M4-08** reuses the Sentry alert plumbing.
- **M5-02** README run path 1 (the hosted app) relies on the warm demo wallet.
- **M5-GATE** checks that the demo scan on production costs 0 live calls.
