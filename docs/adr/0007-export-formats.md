# ADR 0007: Export formats that avoid duplicates in tax tools

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Koinly says "API or CSV, never both", and synced transactions accept only tag/description edits. CoinTracker has no value column. Awaken and KoinX accept per-row fiat values.

## Decision
Koinly: Custom Prices files (`Date,Rate` per token, USD, with a Source column) through a guided per-token flow ordered by value at stake. Awaken and KoinX: a full-wallet CSV with values that replaces the synced wallet, with a warning. CoinTracker: a manual-edit checklist. Also a generic CSV/JSON and a print-CSS record page. All carry "Data by CoinGecko API" and only the user's own event values; CSV formula injection is guarded.

## Alternatives rejected
Transaction CSV re-import into Koinly; a PDF rendering engine.

## Consequences
Cost to reverse: Low: the formatters are pure.
