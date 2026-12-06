---
title: "M5-GATE · Final gate from a clean clone"
milestone: "M5 · Submission"
labels: ["gate"]
blocked_by: ["M5-CLEANUP"]
estimate: "1h"
resources: ["HELIUS", "COINGECKO"]
needs: ["P-01", "P-02", "P-03", "P-04", "P-05", "P-06", "P-07", "P-10", "P-14", "P-15", "P-19", "P-20"]
---

## Context

This is the last proof before submission: what a judge gets from the repo must build, run and hold no
leaked key, and every link a judge clicks must work. A failed build or a leaked key disqualifies
(PROJECT.md §1). It runs **after M5-CLEANUP, from a clean clone** of the GitHub repo (not the working
tree), exactly as a judge would. Covers **Execution** end to end.

## Scope

1. A fresh clone of `main` from GitHub into `$TMPDIR`. Install with `pnpm install --frozen-lockfile`.
2. Landing checks, full level, in the clone: secret scan, typecheck, lint, unit tests, `test:chain`,
   `eval:accuracy`, and `test:e2e` (keyless; run path 3).
3. Leak checks over **all history**: gitleaks, plus a CoinGecko-key pattern grep.
4. The public tree has no internal paths (M5-CLEANUP's list).
5. README:
   - no placeholders left
   - all relative links resolve in the clone
   - the live URL, video URL and screenshots respond / exist
6. Production (run path 1):
   - `/api/health` is 200
   - a demo-wallet scan completes with 0 live CoinGecko calls
   - "Data by CoinGecko API" is on the page
7. Run path 2, read through: every env var the README names exists in `.env.example`.

## Out of scope

- Fixing findings: back to the owning ticket; a fix lands and the gate re-runs from a new clone.
- Making the repo public and submitting: M5-SUBMIT (owner).

## Acceptance Criteria

- [ ] The clone installs with `--frozen-lockfile`, and `./scripts/landing-checks.sh` (full) passes in it
- [ ] `pnpm test:e2e` passes in the clone with no key env vars set
- [ ] `gitleaks git` over all history reports no leaks, and the CoinGecko-key grep finds nothing
- [ ] No internal path is tracked
- [ ] README has no `Filled by`, `(M5-02)` or `(M5-03)` placeholder; links resolve; the live URL and video URL return 200 logged out
- [ ] Production health 200; demo scan `complete`/`partial` with `coingecko_calls = 0`; attribution visible
- [ ] Every env var named in the README exists in `.env.example`
- [ ] Results table posted on the issue with the clone's commit SHA

## Deliverables

- Gate comment with the results table and the commit SHA

## Validation Gate

```bash
set -euo pipefail
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
tmp=$(mktemp -d "$TMPDIR/m5-gate.XXXX")
gh repo clone "$REPO" "$tmp/c" -- -q
cd "$tmp/c"
git rev-parse HEAD
pnpm install --frozen-lockfile
INTERNAL='^(\.github/plan/|PROJECT\.md$|WORKFLOW\.md$|CLAUDE\.md$|\.claude/(commands|agents)/|scripts/(waves|bootstrap_github|check-prereqs|check-plan)\.py$|docs/(engineering-standards|PREREQS|budget)\.md$)'
if git ls-files | grep -E "$INTERNAL"; then echo "internal paths tracked"; exit 1; fi
docker compose up -d --wait postgres
export TEST_DATABASE_URL="postgres://postgres:postgres@localhost:${PG_PORT:-5432}/unpriced" VITEST_REQUIRE_DB=1  # DB tests fail, never skip (BL-01)
env -u COINGECKO_API_KEY -u HELIUS_API_KEY ./scripts/landing-checks.sh
gitleaks git --redact --no-banner .
! git log -p --all | grep -qE 'CG-[A-Za-z0-9]{20,}' || exit 1
! grep -nE 'Filled by|\(M5-0[23]\)' README.md || exit 1
grep -oE '\]\([^)#]+' README.md | sed 's/^](//' | grep -vE '^(https?:|mailto:)' | sort -u \
  | while read -r l; do test -e "$l" || { echo "broken: $l"; exit 1; }; done
grep -oE '\b[A-Z][A-Z0-9_]{3,}=' README.md | tr -d '=' | sort -u \
  | while read -r v; do grep -q "^$v=" .env.example || { echo "not in .env.example: $v"; exit 1; }; done
LIVE_URL=$(grep -oE 'https://[a-z0-9.-]+\.vercel\.app' README.md | head -1); [ -n "$LIVE_URL" ]
VIDEO=$(grep -oE 'https://(www\.)?(youtube\.com|youtu\.be|loom\.com|x\.com)/[^) ]+' README.md | head -1)
for u in "$LIVE_URL" "$LIVE_URL/api/health" "$VIDEO"; do
  [ "$(curl -s -o /dev/null -w '%{http_code}' -L "$u")" = 200 ] || { echo "not 200: $u"; exit 1; }
done
curl -fsS "$LIVE_URL/" | grep -q "Data by CoinGecko API"
DEMO=$(jq -r .demo tests/fixtures/wallets.json)
ID=$(curl -fsS -X POST "$LIVE_URL/api/scans" -H 'content-type: application/json' -d "{\"wallet\":\"$DEMO\"}" | jq -r .id)
until S=$(curl -fsS "$LIVE_URL/api/scans/$ID" | jq -r .status); [[ $S =~ ^(complete|partial|failed)$ ]]; do sleep 5; done
[ "$S" != failed ]
[ "$(curl -fsS "$LIVE_URL/api/scans/$ID" | jq -e .counters.cgCalls)" = 0 ]
```

## Handoff

- **M5-SUBMIT** (owner) runs only after this gate passes; the comment gives the commit SHA, the live
  URL and the video URL to submit.
