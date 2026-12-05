# ADR 0004: Helius getTransactionsForAddress is the system of record for wallet history

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
CoinGecko wallet endpoints miss SOL transfers, fees and closes, and their history depth is unknown. The getSignaturesForAddress-per-token-account fallback misses closed accounts (adversarial review #2).

## Decision
Read the wallet's own transactions with Helius `getTransactionsForAddress` (`tokenAccounts: balanceChanged`). A signatures-mode pre-flight counts transactions. Scans record `history_coverage` (complete / pre-Dec-2022 gap / truncated). Free-tier access is verified in M0-03; the fallback is the Developer plan ($49/month).

## Alternatives rejected
CoinGecko-only history; per-token-account RPC scanning.

## Consequences
Cost to reverse: Medium: the ledger normaliser consumes standard transaction JSON.
