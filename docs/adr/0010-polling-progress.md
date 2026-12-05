# ADR 0010: Scan progress by polling

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Fewer than 50 concurrent scans at launch, and Neon compute hours are limited.

## Decision
Poll GET /api/scans/:id every 2 s; back off to 5–10 s after 2 minutes; stop when the scan is terminal or the tab is hidden.

## Alternatives rejected
Server-sent events or WebSocket (added when >200 concurrent scans).

## Consequences
Cost to reverse: Low.
