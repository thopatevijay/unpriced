# ADR 0006: CoinGecko usage: ledger-driven windows, normalised cache, shared limits

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Analyst gives 500 RPM and 500k calls/month. Wallet-trade endpoints take 30-day windows. Raw bodies are large, and storing them sits badly with the no-resale terms.

## Decision
Query only windows that contain parsed events (token filter, match by signature); same-block uses ±1 minute per pool. Cache normalised values only (candles, hourly FX, trade prices), immutable once older than 3 days. Receipts store path, params and a response hash. Shared Postgres token buckets (CoinGecko 450 RPM, Helius 9 RPS). A per-scan call cap and a circuit breaker apply.

## Alternatives rejected
Blind window sweeps; caching raw bodies forever.

## Consequences
Cost to reverse: Low.
