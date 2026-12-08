---
title: "M4-GATE · M4 gate"
milestone: "M4 · Cleanup & Hardening"
labels: ["gate"]
blocked_by: ["M4-01", "M4-02", "M4-03", "M4-04", "M4-05", "M4-06", "M4-07", "M4-08", "M4-09", "M4-10"]
estimate: "1h"
resources: ["HELIUS", "COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-08", "P-10", "P-14", "P-15", "P-16", "P-17", "P-19", "P-20"]
---

## Context

After M4 the product is feature-complete and hardened. M5 only tells the story and submits, so this
gate proves, from a clean state, everything judges will touch:
- the close flow on devnet
- the keyless e2e run path
- the load, security and budget baselines
- the production deploy of `main`

It covers **Execution** and **Solana integration** (PROJECT.md §8: "close flow on devnet; e2e,
load, security baselines").

## Scope

From a clean state (fresh local Postgres, migrations, seed per M0-02/M1-01):

1. Landing checks, full level: typecheck, lint, unit tests, `test:chain` (LiteSVM),
   `eval:accuracy`, `test:e2e` (keyless).
2. The devnet close proof re-run with the test keypair.
3. The load test (all four scenarios).
4. The security tests and the dependency audit.
5. The budget guard: a demo-wallet re-scan costs 0 live CoinGecko calls.
6. The Sentry rules exist (idempotent script reports no changes).
7. Production (the deploy of `main` under the standing approval):
   - `/api/health` is 200
   - the demo wallet scan completes
   - the CSP header is present
   - `/api/rpc` rejects `sendTransaction`
   - the client bundle holds no key

## Out of scope

- Fixing findings: back to the owning M4 ticket or BL-01. Nothing is cut to pass the gate.
- Any mainnet signing by an agent: never.

## Acceptance Criteria

- [ ] `./scripts/landing-checks.sh` (full) passes on the gate commit
- [ ] `pnpm proof:devnet-close` passes again; new devnet signatures are appended to `docs/evidence/devnet-close.md`
- [ ] `pnpm test:load`: all four scenarios pass the M4-07 criteria; the numbers table is posted
- [ ] `pnpm vitest run tests/security tests/budget` and `pnpm audit --prod --audit-level=high` pass
- [ ] Local demo re-scan reports `coingecko_calls = 0`
- [ ] `pnpm tsx scripts/sentry-alerts.ts` reports no changes
- [ ] Production checks in Scope step 7 pass (outputs posted)
- [ ] Numbers table on the issue: the accuracy eval result, e2e duration, load p95, SLO value, devnet lamports reclaimed

## Deliverables

- Gate comment with the numbers table and AC results; screenshots in `.review/M4-GATE/`

## Validation Gate

```bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
make down || true
APP_PORT=$((3000 + ${PORT_OFFSET:-0}))   # make up serves on this port (BL-01)
make up >"$TMPDIR/m4-gate-up.log" 2>&1 &
until curl -fsS localhost:$APP_PORT/api/health >/dev/null; do sleep 2; done
pnpm db:migrate
# landing-checks runs the keyless e2e, which starts its own `next dev` on $APP_PORT; Next 16 refuses a second dev
# server in this directory, so stop make up's server (Postgres keeps its migrated volume) before it (BL-01).
make down
make db-up
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:$((5432 + ${PORT_OFFSET:-0}))/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
./scripts/landing-checks.sh
pnpm -s proof:devnet-close -- --keypair "$HOME/.config/solana/unpriced-devnet.json" --rpc https://api.devnet.solana.com
pnpm vitest run tests/security tests/budget
pnpm audit --prod --audit-level=high
pnpm tsx scripts/sentry-alerts.ts | grep -qi "no changes"
make down
docker compose up -d postgres && env -u COINGECKO_API_KEY -u HELIUS_API_KEY pnpm test:load

# production (live URL from the Vercel project; no key involved)
LIVE_URL=${LIVE_URL:?set LIVE_URL to the production URL}
curl -fsS "$LIVE_URL/api/health" >/dev/null
curl -sI "$LIVE_URL/" | grep -qi '^content-security-policy'
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$LIVE_URL/api/rpc" -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"sendTransaction","params":[]}')" = 403 ]
curl -fsS "$LIVE_URL/" | grep -oE '/_next/static/[^"]+\.js' | sort -u | head -50 \
  | while read -r js; do
      if curl -fsS "$LIVE_URL$js" | grep -qE 'api-key=|CG-[A-Za-z0-9]{20,}'; then echo "key-shaped text in $js"; exit 1; fi
    done
```

## Handoff

- **M5-01, M5-02** start after this gate closes. M5-03 and M5-04 follow M5-02.
- The production URL and the numbers table feed the README (M5-02) and the Earn answers (M5-04).
