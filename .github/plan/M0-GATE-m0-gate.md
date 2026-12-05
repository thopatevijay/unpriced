---
title: "M0-GATE · M0 gate: prerequisites present, spikes recorded, hello-world in production"
milestone: "M0 · Recon & Bootstrap"
labels: ["gate"]
blocked_by: ["M0-00", "M0-01", "M0-02", "M0-03", "M0-04", "M0-05", "M0-06", "M0-07", "M0-08"]
estimate: "1h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-10", "P-14", "P-15", "P-16", "P-17", "P-18", "P-19", "P-20"]
---

## Context

M1 builds the walking skeleton on top of everything M0 proves: keys present, the history and
market-data behaviours known, real fixtures recorded, CI green and a production deploy path that
works. Starting M1 on an unproven assumption (gTFA on Free, CoinGecko wallet depth, Workflow on
Hobby) risks **Execution** for the whole build. This gate checks it from a clean state, not from a
worker's warm machine.

## Scope

From a fresh clone of `main` in `$TMPDIR`:
1. `python3 scripts/check-prereqs.py`: every required item present (exit 0)
2. `pnpm install --frozen-lockfile && pnpm check` (lint incl. the `src/core` boundary, typecheck, tests)
3. Fresh database: Docker Postgres from `docker-compose.yml`, `pnpm db:migrate` from zero; no seed
   exists at M0 (seeding starts in M1)
4. Fixture replay offline: `tests/fixtures/helius` (5 wallets + `token2022-scaled`) and
   `tests/fixtures/coingecko` pass with no keys in the environment
5. Evidence present: `docs/evidence/helius-gtfa.md`, `docs/evidence/coingecko-live.md`,
   `docs/evidence/token2022-scaled-ui-amount.md`, `docs/evidence/koinly-custom-prices.md`
6. Production: `/` returns 200 with the attribution, `/api/health` reports `db: "ok"`
7. Secret hygiene: gitleaks over the full history, `./scripts/check-no-secrets.sh`
8. Plan hygiene: `python3 scripts/check-plan.py`; every M0 BL-01 entry has an owner ticket and status
9. Owner items: M0-01 messages sent (tracker has "sent at" dates); M0-06 owner results filed

## Out of scope

- Fixing failures: each goes back to its ticket (or to BL-01 with an owner ticket)
- Anything from M1

## Acceptance Criteria

- [ ] `python3 scripts/check-prereqs.py` exits 0
- [ ] Clean-clone `pnpm check` passes
- [ ] Migrations apply to an empty database
- [ ] All fixture suites pass with no network keys set
- [ ] The four evidence files exist and none says "unknown" without a BL-01 entry
- [ ] Production `/` and `/api/health` healthy
- [ ] gitleaks and `check-no-secrets.sh` report zero findings
- [ ] Every M0 ticket closed; result posted on this issue with the commit SHA

## Deliverables

- A gate report comment on this issue (commands run, results, commit SHA)

## Validation Gate

```bash
set -e
python3 scripts/check-prereqs.py
REPO_URL=$(git remote get-url origin)
GATE_DIR="$TMPDIR/m0-gate-$(date +%s)"; git clone --quiet "$REPO_URL" "$GATE_DIR"
cp .env "$GATE_DIR/.env" 2>/dev/null || true      # presence only; never printed
cd "$GATE_DIR"
pnpm install --frozen-lockfile
pnpm check
PG_PORT=$((5432 + ${PORT_OFFSET:-0})); export PG_PORT
docker compose up -d --wait postgres
DATABASE_URL_UNPOOLED=postgres://postgres:postgres@localhost:$PG_PORT/postgres pnpm db:migrate
env -u HELIUS_API_KEY -u COINGECKO_API_KEY -u SOLANA_RPC_URL pnpm vitest run tests/fixtures
for f in helius-gtfa coingecko-live token2022-scaled-ui-amount koinly-custom-prices; do test -s "docs/evidence/$f.md"; done
cd - >/dev/null
PROD_URL=$(grep -m1 -oE 'https://[a-z0-9.-]+\.vercel\.app' .dev-refs.md)
curl -sf "$PROD_URL/" | grep -q 'Data by CoinGecko API'
curl -sf "$PROD_URL/api/health" | jq -e '.db=="ok"'
gitleaks detect --no-banner --redact --source "$GATE_DIR"
./scripts/check-no-secrets.sh
python3 scripts/check-plan.py
(cd "$GATE_DIR" && docker compose down -v)
```

## Handoff

- **M1-01** and **M1-04** unblock when this closes.
- Post on this issue: the commit SHA, the production URL (no secrets), and any BL-01 entries M1 must read first (e.g. a gTFA or wallet-depth surprise).
