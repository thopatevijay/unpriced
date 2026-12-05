# ADR 0005: Evidence-tier pricing, USD stored, fiat applied at read time

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
Tax tools fail because they price from coin listings. Judges and users must be able to verify every number ("numbers right"; no fabricated results).

## Decision
Use the tiers own_fill > own_fill_candle_ref > implied_fill > same_block > candle > inactive_source > needs_review (rules in docs/architecture.md §2), computed by a pure function in `src/core/pricing`. Prices are stored in USD; fiat comes from a global (fiat, hour) table built from CoinGecko hourly SOL charts and is labelled "FX: hourly, CoinGecko".

## Alternatives rejected
Coin-level aggregator prices; fiat stored per scan (a re-scan per currency).

## Consequences
Cost to reverse: Low.
