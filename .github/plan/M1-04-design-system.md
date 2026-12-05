---
title: "M1-04 · Design system + hero screen specs (ux-designer)"
milestone: "M1 · Walking Skeleton"
labels: ["frontend", "docs"]
blocked_by: ["M0-GATE"]
estimate: "4h"
resources: []
needs: ["P-01", "P-02", "P-03", "P-06", "P-07", "P-10"]
---

## Context

"Design and demo" is a rubric criterion. The consumer lens asks: "Could someone new to crypto use it without help?" The design comes before any UI ticket, so every screen builds to one system and `ui-reviewer` has a spec to judge against (PROJECT.md §7). This ticket is produced by the `ux-designer` agent (`.claude/agents/ux-designer.md`), which loads the `frontend-design` skill first.

## Scope

- `docs/design/README.md` covers:
  - **Users and jobs:** self-custody trader with a tax tool full of errors; casual holder with no tax tool; the hackathon judge with three minutes.
  - **Direction and principles:** the agent's 9 principles applied to this product.
  - **Copy rules:**
    - plain language and no tax jargon
    - no tax advice or tax-outcome claims
    - claims discipline
  - **Evidence tier vocabulary:**
    - Each tier has an icon, a label, a colour and a one-line plain explanation.
    - The tiers are `own_fill`, `own_fill_candle_ref`, `implied_fill`, `same_block`, `candle`, `inactive_source` and `needs_review` with its reasons.
    - Status is never shown by colour alone.
  - **Coverage language:**
    - the `history_coverage` banners: complete / pre-Dec-2022 gap / truncated
    - the `pricing_coverage` summary
  - **Dead-token language:** the dead rule in plain words, stated as facts only.
  - **Global rules:**
    - "FX: hourly, CoinGecko" label
    - "Data by CoinGecko API" attribution placement
    - Intl number and date formats
    - UTC plus the user's time zone
    - i18n key naming
    - long-string and script rendering (Devanagari, Latin with diacritics)
  - **Accessibility:** WCAG 2.2 AA; 44 px targets on mobile.
- Tokens:
  - `src/app/styles/tokens.css`: CSS custom properties for colour (light and dark, colour-blind-safe tier palette with contrast ratios listed), type scale, spacing, radius, elevation and motion (reduced-motion variant).
  - The Tailwind theme mapping to those tokens.
- `docs/design/specimen.html` is a static page that uses `tokens.css`. It shows type, colour, tier badges, banners, buttons, inputs, the table row and the drawer shell, so the system can be screenshotted and reviewed before any product screen exists. It is not a product route.
- Screen specs in `docs/design/screens/`: `start.md`, `scan-progress.md`, `fix-list.md`, `receipt-drawer.md`, `dead-tokens.md`, `export.md` and `cleanup.md`. Each spec covers:
  - purpose and the five-second message
  - layout at 375 / 768 / 1440
  - components and states: loading, empty, error, partial, success, plus `waiting_for_data` for scans
  - interactions and keyboard path
  - copy, with i18n keys
  - accessibility notes
- Specific content the specs must hold:
  - **start:** paste or connect a wallet, the optional Koinly file ("stays on your device"), and what the scan reads.
  - **scan-progress:** live counters (transactions read / total, legs priced) and the state names in plain words. No spinner without context.
  - **fix-list:**
    - sorted by value at stake
    - tier filter
    - currency switch
    - spam shown as a collapsed count
    - coverage banner
    - the before/after unpriced count
  - **receipt-drawer:**
    - the user's transaction and amounts ("1.2M tokens for 0.48 SOL")
    - the reference price at that second
    - the value and the tier
    - the matched CoinGecko trade, with endpoint and params (never a key)
    - the public GeckoTerminal / CoinGecko / explorer links
    - "FX: hourly, CoinGecko"
  - **dead-tokens:** last trade, the liquidity series, reserve now, pool status, and the print layout.
  - **export:**
    - format chooser by tax tool
    - Koinly Custom Prices guided per-token steps, with the upload count up front
    - CoinTracker checklist
    - incomplete-history banner
  - **cleanup:**
    - connected wallet must equal the scanned wallet
    - list of empty accounts with lamports per account
    - simulate, then sign, in sequential batches
    - exclusions explained
    - never "burn"

## Out of scope

- Product routes and components in React (M1-05, M2-07, M3-02, M3-03, M3-05, M3-06, M4-03 build to these specs).
- next-intl wiring (M3-06).

## Acceptance Criteria

- [ ] `docs/design/README.md` and all 7 screen specs exist. Each spec names all five states, the 375/768/1440 layouts and the i18n keys. The validation gate's grep checks this.
- [ ] Every tier and every `needs_review` reason listed in `docs/architecture.md` §2 has an icon, label, colour token and plain explanation in the README. The grep checks each tier name.
- [ ] Each tier colour token in light and dark meets 4.5:1 against its background. A script checks the contrast pairs listed in `tokens.css` and exits 0.
- [ ] No spec or README contains tax-advice wording. The validation gate greps for "tax loss", "deductible", "you can claim", "you owe" and expects zero hits.
- [ ] `docs/design/specimen.html` has screenshots at 375/768/1440 in light and dark under `.review/M1-04/`, and axe reports zero serious or critical violations on it.
- [ ] `ui-reviewer` returns `VERDICT: PASS` on the specimen screenshots, axe JSON and specs. It runs in a fresh context, never the `ux-designer` context. Post the verdict on the PR.
- [ ] `./scripts/landing-checks.sh` passes.

## Deliverables

- `docs/design/README.md`, `docs/design/screens/{start,scan-progress,fix-list,receipt-drawer,dead-tokens,export,cleanup}.md`
- `docs/design/specimen.html`, `src/app/styles/tokens.css`, the Tailwind theme config, `scripts/check-contrast.mjs`

## Validation Gate

```bash
set -euo pipefail
for s in start scan-progress fix-list receipt-drawer dead-tokens export cleanup; do
  f="docs/design/screens/$s.md"; test -f "$f"
  for w in loading empty error 375 768 1440; do grep -qi "$w" "$f" || { echo "$f missing $w"; exit 1; }; done
done
for t in own_fill own_fill_candle_ref implied_fill same_block candle inactive_source needs_review; do grep -q "$t" docs/design/README.md; done
! grep -rniE "tax loss|deductible|you can claim|you owe" docs/design || exit 1
node scripts/check-contrast.mjs src/app/styles/tokens.css
pnpm exec playwright test tests/e2e/design-specimen.spec.ts --reporter=line   # writes .review/M1-04/ screenshots + axe.json
./scripts/landing-checks.sh
```

## Handoff

- M1-05, M2-07, M3-02, M3-03, M3-05, M3-06 and M4-03 build to `docs/design/screens/*.md` and use `tokens.css`. Each of them passes `ui-reviewer`.
- Post the tier palette, with its contrast ratios, on the issue.
