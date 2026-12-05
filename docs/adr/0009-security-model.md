# ADR 0009: Security model for an account-less product

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
No PII, but there is a paid API budget, untrusted token metadata, a browser RPC need and a signing flow.

## Decision
Unguessable scan IDs; Vercel BotID and a per-IP token bucket on POST /api/scans; results cached per wallet for 24 h; credit alerts; keys server-side only; `/api/rpc` allowlist (getLatestBlockhash, getMultipleAccounts, getSignatureStatuses, simulateTransaction); CSP with nonces on dynamic routes; mint as identity and sanitised symbols; Koinly export parsed client-side; gitleaks and dependency scanning in CI; STRIDE in docs/security.md.

## Alternatives rejected
User accounts; a CAPTCHA-only defence.

## Consequences
Cost to reverse: Low.
