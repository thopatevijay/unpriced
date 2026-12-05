# ADR 0011: Three ways for a judge to run it, without a demo mode

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Judges score "a judge can run it from the README", and the core endpoints need an Analyst key, which judges may not have. Data policy: no mocks in the product path.

## Decision
(1) The hosted live app with a server-side key, subject to the organiser question. (2) `make up` with your own keys. (3) `pnpm test:e2e`, which replays recorded real responses end to end with no keys.

## Alternatives rejected
A `DATA_MODE=fixtures` product mode (a demo mode by another name).

## Consequences
Cost to reverse: Low.
