# ADR 0016: The public repo is a snapshot without CoinGecko responses (amends ADR 0011)

Status: accepted (2026-12-06, owner decision on #40 after the organiser's answer, BL-01 7461224963)

## Context
ADR 0011's path 3 (`pnpm test:e2e`) replays recorded real responses with no keys. CoinGecko asked that no real API
responses be published. The private build repo needs them: CI replays them on every PR.

## Decision
At M5-SUBMIT the owner publishes a fresh public repo from a snapshot of `main`, without `tests/fixtures/coingecko/`
and without this repo's history. This private repo keeps the fixtures, the history and the full replayed CI.

In the snapshot, path 3 behaves as follows:
- `pnpm test:e2e` still runs keyless. The tests that need no CoinGecko response run in full. Each test that needs one
  is skipped with a message naming the missing replay folder and the command that fills it.
- `pnpm fixtures:record` (with the judge's own `COINGECKO_API_KEY`) records the replay set: the keyless e2e runs once
  with the replay server forwarding only unrecorded CoinGecko requests to the live API, under a call cap. After that,
  `pnpm test:e2e` runs the full hero flow from the judge's own recordings, again with no key.
- Synthetic CoinGecko responses are never shipped or generated.

## Alternatives rejected
- Publishing the fixtures: against CoinGecko's request.
- Synthetic responses shaped like CoinGecko's: fabricated data, against the data policy.

## Consequences
The public e2e is weaker until the judge records. Helius fixtures stay public (no such request). Cost to reverse: Low.
