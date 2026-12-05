# ADR 0003: Neon Postgres with Drizzle

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
The report joins events, legs, prices and receipts. Scan state needs transactions. Free tier required.

## Decision
Neon Postgres over `@neondatabase/serverless` (HTTP/pooled), Drizzle ORM 0.45 with drizzle-kit migrations, a Neon dev branch per environment, and 30-day retention via a daily cron.

## Alternatives rejected
KV/Redis (no joins); Supabase (pauses after a week idle; larger surface); Prisma (`latest` is an RC today).

## Consequences
Cost to reverse: Medium: SQL is portable; Drizzle schemas are plain TypeScript.
