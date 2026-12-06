---
title: "M4-01 · /api/rpc allowlist proxy + CSP (nonce on dynamic routes)"
milestone: "M4 · Cleanup & Hardening"
labels: ["security", "backend"]
blocked_by: ["M3-GATE"]
estimate: "3h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10", "P-15"]
---

## Context

The cleanup flow needs a few RPC reads and a simulation from the browser, but the Helius key must
never reach the client: a leaked key disqualifies the entry (CLAUDE.md). A narrow proxy plus a strict
CSP closes that path and limits abuse (B6 #7, ADR 0009). Supports **Solana integration** and
**Execution** (a judge can run it safely).

## Scope

- `src/app/api/rpc/route.ts`: a JSON-RPC proxy to `SOLANA_RPC_URL` (server-side env only).
  - Method allowlist exactly: `getLatestBlockhash`, `getMultipleAccounts`, `getSignatureStatuses`,
    `simulateTransaction`. Anything else returns 403 `{code:"method_not_allowed",message}`.
  - zod-validated JSON-RPC 2.0 body; no batch arrays (400); body ≤ 64 KB; `simulateTransaction`
    params forced to `sigVerify:false`, `replaceRecentBlockhash` as the client sent it, and a
    `commitment` from an allowlist.
  - Per-IP token bucket (the shared `rate_buckets` table) and the shared Helius bucket (9 RPS);
    timeout, backoff with jitter; 429 with `Retry-After` when limited.
  - Responses are passed through unchanged; upstream errors are mapped to `{code,message}` with no
    upstream URL in them.
  - pino logs with method, status and duration; never params or the upstream URL.
- CSP:
  - Static routes get a strict CSP header from `next.config`.
  - Dynamic routes get a per-request nonce via `src/middleware.ts` (or the Next.js 16 equivalent).
  - `connect-src 'self'` plus the wallet origins that the Wallet Standard wallets need (documented).
  - `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`.
  - Plus `Referrer-Policy`, `X-Content-Type-Options` and `Permissions-Policy`.
- Client: the Solana RPC client in the browser is created against `/api/rpc` only.

## Out of scope

- The cleanup planner and transactions: M4-02. The cleanup UI: M4-03.
- The STRIDE document and verification of the other limits: M4-04.

## Acceptance Criteria

- [ ] Route tests: each allowed method passes through (replayed upstream fixtures); `sendTransaction`, `getProgramAccounts`, a batch array and a 65 KB body are rejected with the right codes (`pnpm vitest run src/app/api/rpc`)
- [ ] The per-IP limit returns 429 with `Retry-After` after the configured burst (test)
- [ ] A production build's client bundle contains neither the Helius host with a key parameter nor any `HELIUS_API_KEY` value: `grep -rE "api-key=|helius-rpc\.com/\?" .next/static` prints nothing
- [ ] `curl -sI` of a dynamic route on local `pnpm build && pnpm start` shows a CSP with a fresh nonce per request (two requests, two nonces) and `connect-src 'self'`; a static route shows the static CSP
- [ ] The landing, scan and cleanup pages load with 0 CSP violations in the browser console (Playwright console check, local)

## Deliverables

- `src/app/api/rpc/route.ts` + tests
- `src/middleware.ts` (CSP nonce), the `next.config` headers
- The browser RPC client factory pointing at `/api/rpc`

## Validation Gate

```bash
set -euo pipefail
pnpm vitest run src/app/api/rpc
pnpm run typecheck && pnpm run lint
pnpm build
! grep -rE "api-key=|helius-rpc\.com/\?" .next/static || exit 1
APP_PORT=$((3000 + ${PORT_OFFSET:-0}))   # this worktree's app port (BL-01)
PORT=$APP_PORT pnpm start >"$TMPDIR/m4-01-start.log" 2>&1 & PID=$!
until curl -fsS localhost:$APP_PORT/api/health >/dev/null; do sleep 1; done
n1=$(curl -sI localhost:$APP_PORT/scan/x | grep -i '^content-security-policy' | grep -oE "nonce-[A-Za-z0-9+/=]+" | head -1)
n2=$(curl -sI localhost:$APP_PORT/scan/x | grep -i '^content-security-policy' | grep -oE "nonce-[A-Za-z0-9+/=]+" | head -1)
[ -n "$n1" ] && [ "$n1" != "$n2" ]
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:$APP_PORT/api/rpc -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"sendTransaction","params":[]}')
[ "$code" = 403 ]
kill $PID
```

## Handoff

- **M4-02 / M4-03** build and simulate transactions through `/api/rpc` only.
- **M4-04** cites the allowlist and CSP in `docs/security.md`.
