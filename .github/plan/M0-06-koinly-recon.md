---
title: "M0-06 · Koinly recon (owner-run): Custom Prices matching rule; count a \"Missing rates\" export by row kind"
milestone: "M0 · Recon & Bootstrap"
labels: ["recon", "owner"]
blocked_by: ["M0-00"]
estimate: "2h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-10", "P-21"]
---

## Context

The hero story for **Usefulness** is "Koinly can't price these trades; Unpriced can". Two
assumptions carry it and neither is verified (`docs/research/notes/kickoff-tax-formats.md` §1c and
open items): (1) Koinly's **Custom Prices** (`Date,Rate` per token, Settings → Custom prices)
applies a rate to a transaction by some matching rule (nearest or preceding timestamp?), is
available on the owner's plan, and its token picker finds an unlisted pump.fun mint by contract
address; (2) the rows in a real "Missing rates" export are mostly SOL↔token swaps (priceable as
`own_fill`) rather than token↔token swaps or airdrops (`implied_fill` / `candle`). The success
metric "a Custom Prices file imports with 0 errors" is only claimable after this test. This needs
the owner's own Koinly account, so the owner runs it; a worker prepares everything.

## Scope

Worker (drafts, no account access):
1. `docs/outreach/koinly-recon-runbook.md` (gitignored): step-by-step for the owner: add an M0-03
   wallet to Koinly (or use the owner's own), filter **Warning: Missing rates**, **Bulk edit in
   Excel** export, and a Custom Prices test: one token, a 3-row `Date,Rate` CSV (UTC,
   `YYYY-MM-DD HH:mm:ss`, USD) with one row exactly at a trade timestamp, one 1 h before, one 1 h
   after; record which rate Koinly applied, plan gate, picker behaviour by contract address, and
   behaviour on two rows with the same timestamp.
2. `scripts/spikes/count-koinly-missing.ts`: reads the exported file from a local path given as an
   argument (never committed), classifies each row by kind (SOL/USDC↔token swap, token↔token,
   airdrop/receive, send, other) and prints counts only, never row contents.

Owner (runs):
3. Follows the runbook, runs the count script on the export, and pastes results (counts and
   Koinly's observed behaviour, no wallet IDs or descriptions) into `docs/recon/koinly.md`.

Worker (writes up):
4. `docs/evidence/koinly-custom-prices.md`: the matching rule, plan gate, picker result,
   timestamp-collision behaviour, and the row-kind percentages. If the matching rule differs from
   the plan's assumption (one rate row per trade timestamp, collisions +1 s), log to BL-01 with
   owner ticket M3-03.

## Out of scope

- The Koinly Custom Prices exporter: M3-03
- The in-browser "Missing rates" parser: M3-05
- Storing or committing any Koinly export (it can contain wallet IDs and descriptions; stays local, e.g. under gitignored `data/raw/`)

## Acceptance Criteria

- [ ] Runbook and count script exist; `node scripts/spikes/count-koinly-missing.ts <file>` prints only counts per kind (checked on a synthetic 5-row sample in `$TMPDIR`, never committed)
- [ ] `docs/evidence/koinly-custom-prices.md` states the matching rule (nearest / preceding / exact), plan availability, picker-by-mint result and collision behaviour, each marked "observed by owner on <date>"
- [ ] Row-kind percentages from a real export are recorded (counts only)
- [ ] No Koinly export, wallet ID or description is tracked by git

## Deliverables

- `docs/outreach/koinly-recon-runbook.md` (gitignored), `scripts/spikes/count-koinly-missing.ts`
- `docs/recon/koinly.md` (gitignored, owner-filled), `docs/evidence/koinly-custom-prices.md` (tracked)

## Validation Gate

```bash
set -e
test -s docs/outreach/koinly-recon-runbook.md && git check-ignore -q docs/outreach/koinly-recon-runbook.md
printf 'Date,Type,Sent Amount,Sent Currency,Received Amount,Received Currency,TxHash\n2025-01-01 10:00:00,exchange,1,SOL,1000,TOKA,sigA\n2025-01-02 10:00:00,exchange,500,TOKA,20,TOKB,sigB\n2025-01-03 10:00:00,deposit,,,50,TOKC,sigC\n2025-01-04 10:00:00,withdrawal,5,TOKC,,,sigD\n2025-01-05 10:00:00,exchange,10,USDC,300,TOKD,sigE\n' > "$TMPDIR/koinly-sample.csv"
node scripts/spikes/count-koinly-missing.ts "$TMPDIR/koinly-sample.csv" | tee "$TMPDIR/koinly-count.out"
! grep -q 'sig[A-E]' "$TMPDIR/koinly-count.out" || exit 1  # counts only, no row contents
grep -qiE 'matching rule' docs/evidence/koinly-custom-prices.md
test -z "$(git ls-files | grep -iE 'koinly.*\.(csv|xlsx)$')"
```

## Handoff

- **M3-03** builds the Custom Prices exporter to the observed matching rule and collision behaviour.
- **M3-05** parses the export format the owner actually downloaded (header names noted in the evidence file).
- **M5-02 / M5-03** may claim "imports with 0 errors" only if this evidence shows it.
