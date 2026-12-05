# ADR 0002: Scans run as Vercel Workflow runs with coarse, checkpointed steps

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
A scan takes 1–10 minutes and needs retries. Hobby allows 300 s per step and 50k events per month. Many small steps would exhaust the event budget (adversarial review #1).

## Decision
One workflow per scan, with at most ~10 steps. Each step does up to ~240 s of work and checkpoints a cursor to Postgres. A per-scan step ceiling applies. Orchestration sits behind a `JobRunner` port; there is no second implementation until one is needed.

## Alternatives rejected
Inngest (second vendor); a queue table plus cron (Hobby cron is daily only); fine-grained steps.

## Consequences
Cost to reverse: Low: the port isolates the runner.
