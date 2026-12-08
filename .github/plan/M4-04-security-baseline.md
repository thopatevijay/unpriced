---
title: "M4-04 · Security baseline: STRIDE doc, limits verified, 30-day retention cron, metadata sanitising"
milestone: "M4 · Cleanup & Hardening"
labels: ["security"]
blocked_by: ["M3-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-05", "P-06", "P-10", "P-18"]
---

## Context

An account-less product still has a paid API budget, attacker-controlled token metadata, a browser
RPC path and a signing flow (ADR 0009). A leaked key or a poisoned symbol in an export would hurt
users and, for the key, disqualify the entry. This ticket writes the threat model, proves each limit
works, and adds the retention job the architecture promises. Scores on **Execution** (production-ready).

## Scope

- `docs/security.md`: a STRIDE model of the core flow.
  - Surfaces: paste → scan → read → export → cleanup sign; `/api/rpc`; the Koinly file in the browser;
    token metadata; the cron route.
  - Each threat has its control and the test or evidence that proves it (link the test files).
  - Covers key exposure in logs, receipts, CSP and the bundle.
- Limits verified (tests, not just config):
  - per-IP scan limit (5/hour: the 6th returns 429)
  - BotID on `POST /api/scans`
  - the per-scan CoinGecko call cap (`SCAN_MAX_CG_CALLS`) and the transaction cap
    (`SCAN_MAX_TRANSACTIONS`)
  - `/api/rpc` limits (from M4-01)
  - the size cap on the Koinly matched-rows payload
  - unguessable scan ids (≥ 128 bits of randomness)
- Retention:
  - `src/app/api/cron/retention/route.ts`, authorised by `Authorization: Bearer $CRON_SECRET`;
    anything else gets 401
  - deletes scans past `expires_at` (30 days) together with their events, legs, price assignments,
    receipts and dead records, in one transaction, batched
  - keeps the shared caches (`ohlc_cache`, `trade_price_cache`, `fx_hourly`)
  - scheduled daily in `vercel.json` crons
  - logs counts only
- Metadata sanitising in `src/core/ledger/` (one sanitiser, used by UI and exports):
  - strip URLs, control characters and bidi overrides
  - NFKC-normalise; cap the length (e.g. 16 chars)
  - fall back to the shortened mint
  - names get the same treatment
  - `spam`-classified tokens stay excluded from pricing and shown as a collapsed count
  - tests use malicious fixtures (RTL override, `=cmd|…`, a 2 KB symbol, a phishing URL in the name)
- CI: add `pnpm audit --prod --audit-level=high` (or the equivalent) next to gitleaks in
  `.github/workflows/ci.yml`.

## Out of scope

- The RPC proxy and CSP themselves: M4-01. The budget guard (credit alerts, wallet cache): M4-05.
- The CSV injection guard implementation: M3-04 (reviewed here, not rewritten).

## Acceptance Criteria

- [ ] `docs/security.md` has a STRIDE table in which every row links to an existing test file or evidence; the link check below passes
- [ ] Limit tests pass: 6th scan from one IP → 429; over-cap scan → its remaining legs are `needs_review` "budget"; oversized Koinly input is refused by the browser caps (file > 30 MiB before it is read, > 100,000 rows, a matched-rows payload over the row cap or off the row schema); Koinly rows are never uploaded, so no server endpoint and no 413 exist (owner decision 2026-12-08, BL-01 7506135154) (`pnpm vitest run tests/security`)
- [ ] Retention: a test inserts a scan with `expires_at` in the past and one in the future; the cron deletes only the first and all its children; a wrong or missing bearer gives 401
- [ ] `vercel.json` declares the daily retention cron
- [ ] Sanitiser tests pass for every malicious fixture, and the sanitised symbol appears in the UI and exports (one shared function: `grep -rn "function sanitize" src | wc -l` = 1)
- [ ] CI runs the dependency audit; there are no high/critical findings, or each one is listed on the issue with its disposition
- [ ] `grep -rnE "COINGECKO_API_KEY|HELIUS_API_KEY" src --include='*.tsx'` prints nothing (keys never referenced from client components)

## Deliverables

- `docs/security.md`
- `src/app/api/cron/retention/route.ts`, `vercel.json` cron entry
- The sanitiser in `src/core/ledger/` + tests; `tests/security/`
- The CI audit step

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run tests/security src/core/ledger
pnpm run typecheck && pnpm run lint
jq -e '.crons[] | select(.path=="/api/cron/retention")' vercel.json >/dev/null
# every path linked from docs/security.md exists
grep -oE '\((\.\./)?(src|tests|docs)/[^)#]+' docs/security.md | tr -d '(' | sed 's#^\.\./##' | sort -u \
  | while read -r p; do [ -e "$p" ] || { echo "missing: $p"; exit 1; }; done
! grep -rnE "COINGECKO_API_KEY|HELIUS_API_KEY" src --include='*.tsx' || exit 1
[ "$(grep -rn "function sanitize" src | wc -l | tr -d ' ')" = 1 ]
pnpm audit --prod --audit-level=high
```

## Handoff

- **M4-GATE** re-runs the limit and retention tests.
- **M5-02** links `docs/security.md` from the README architecture section.
- **M5-CLEANUP** keeps `docs/security.md` tracked (cited by `docs/architecture.md` and ADR 0009).
