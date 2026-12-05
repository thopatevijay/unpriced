---
title: "M0-00 · Prerequisites, budget, standing approvals"
milestone: "M0 · Recon & Bootstrap"
labels: ["meta", "owner"]
blocked_by: []
estimate: "2h"
resources: []
needs: ["P-03", "P-06", "P-10"]
---

## Context

`/start-milestone` is meant to run for hours without the owner. It stalls when a worker reaches a
step that needs something only the owner can provide (a key in `.env`, a console toggle, a CLI
login, a paid plan) and waits there unseen. This ticket finds **every** such dependency up front so
the owner can provide them in one sitting, and every later ticket checks its own prerequisites in
its first minute (`/start` Phase 1, `scripts/waves.py` holds).

Rubric tie: **Execution** ("a judge can run it from the README") and the disqualifier "leaked API
keys". A hosted app that runs through judging week needs its keys, quotas and budget guards decided
now, and no value may ever land in the repo.

This ticket **gathers and decides**. It installs, enables, registers and buys nothing.

## Scope

Read **every ticket in `.github/plan/`** plus `PROJECT.md` §5 (services and spend),
`docs/architecture.md` §11 (cost at 100×) and `.env.example`, and inventory:

1. **Cloud services and APIs** per ticket, with plan constraints (Helius Free 10 RPS / 1M credits;
   CoinGecko Analyst 500 RPM / 500k calls; Vercel Hobby 300 s per step and 50k Workflow events per
   month; Neon Free 1 GB storage and 100 CU-hours per project, scale-to-zero, 10 branches, per
   `docs/research/notes/kickoff-stack.md`)
2. **Accounts and registrations** and their lead times: Superteam Earn profile, CoinGecko Analyst
   key form, Helius, Neon, Vercel, Sentry, Koinly (M0-06), YouTube/Loom for the video (M5-03), X
   handle for the Earn form (M5-SUBMIT)
3. **Credentials and where each lives**: the `.env` key name from `.env.example`, the Vercel
   environment(s) it is copied to (Production / Preview / Development), and any CLI login
   (`gh` scopes, `vercel`, `neonctl`, `sentry-cli`). Who creates each, and how. **Never record a value**
4. **Console-only steps** no CLI can do, with the exact console path
5. **Local tools** with minimum versions (Node 24, pnpm 10, Docker daemon for `make up`, gitleaks,
   Playwright browsers, Solana CLI for devnet, ffmpeg for the video)
6. **Purchases**: buy / don't buy, and why (Helius Developer $49 only if M0-03 proves gTFA is not on Free)
7. **Running costs** for development **and** for the judging window (15 Dec → 22 Dec): CoinGecko
   calls, Helius credits, Workflow events, Neon CU-hours, Sentry events. Free-tier status and
   expiry (the Analyst key ends 31 Dec 2026)
8. **Owner decisions**: budget ceiling; the app stays live through results (22 Dec 12:00 UTC); the
   daily global scan cap that protects the CoinGecko budget
9. **Standing approvals** (below): the owner confirms or declines each class once

### Known so far

- **X (Twitter) account** for build-in-public posts (owner's own account; posts tag @coingecko_api and @superteam). Needed by M1-06, M2-10, M3-07, M4-09, M5-05 and M5-SUBMIT. Kind: account; who: owner; verify: owner confirms (decision item).

From the `/kickoff` read-only machine and account check (`.kickoff-state.md` "A3"). Verify, do not assume.

| Item | Finding | Prereq to create |
|---|---|---|
| Node / pnpm | v24.22.1 / 10.29.3 | tool, verify `node --version` ≥ 24 |
| Python | 3.15.2 | tool (scripts) |
| Docker | 29.1.3, daemon running (checked outside the sandbox) | tool (`make up`) |
| git / gh | 2.56.0 / 2.103.3; gh logged in as thopatevijay with `gist, read:org, repo, workflow` (`workflow` is needed to push `.github/workflows/`) | credential: gh scopes |
| Vercel CLI | 56.3.1, logged in as thopatevijay | credential: vercel login |
| Solana CLI / Anchor | 3.0.15 (Agave) / 0.32.1; Anchor not needed (no custom program) | tool (devnet proof, M4-03) |
| Secret scanner | gitleaks 8.30.1 | tool (CI + local) |
| ffmpeg | 9.0.2 | tool (M5-03) |
| Chrome | installed | tool (e2e, ui-reviewer) |
| Playwright | `npx --no-install` hit EPERM in the sandbox; unverified | tool: check browsers install outside the sandbox |
| **CoinGecko Analyst key** | **Not yet claimed.** Owner-only form at `tally.so/r/4arjxO`, which needs a Superteam Earn profile first. **Hard deadline: 12 Dec 23:59 UTC**; the key arrives by email (lead time). Claim it today: M0-04 and every `COINGECKO` ticket wait on it | credential → `.env` `COINGECKO_API_KEY` (+ `COINGECKO_BASE_URL`), Vercel Production + Development env; never Preview builds that a fork could read |
| **Helius key** | No paid RPC known; ADR 0004 picks Helius Free. **Open question:** is `getTransactionsForAddress` (gTFA) callable on Free? The docs are silent; sibling `getTransfersByAddress` is Developer+. M0-03 answers it on day 1. **Fallback: Helius Developer $49/month**, an owner purchase decision recorded here in advance (approve-if-needed) so M0-03 does not wait | credential → `.env` `HELIUS_API_KEY`, `SOLANA_RPC_URL`; Vercel Production + Development |
| **Neon project** | Not created yet (not checked at kickoff). M0-07 creates it with a dev branch; needs `neonctl auth` by the owner (or a Vercel Marketplace link, console path recorded) | credential → `.env` `DATABASE_URL`, `DATABASE_URL_UNPOOLED` |
| **Vercel project + Workflow** | CLI logged in; project not created. M0-07 links the project and enables Vercel Workflow (`workflow` 5.9). Record whether any dashboard toggle is needed (Project → Settings) and the Hobby limits (300 s per step, 50k events/month; Pro $20/month if exceeded) | account; decision: Hobby vs Pro |
| **Sentry** | No account/project known. Developer (free) plan. Owner creates the org + Next.js project | credential → `.env` `SENTRY_DSN`, `SENTRY_AUTH_TOKEN` (build-time source maps only; Vercel Production) |
| **Vercel BotID** | Protects `POST /api/scans` (M1-02). Basic mode needs no key; record whether a dashboard step is needed (Project → Firewall / Bot protection) and that Deep Analysis is Pro-only | console step (if any) |
| `CRON_SECRET` | Retention cron (M4-04) and guarded internal routes | credential, generated locally (`openssl rand`), Vercel Production |

### Standing approvals to confirm (owner, once)

| Class | Proposed |
|---|---|
| Merge PRs whose CI is green and whose review passed | approve |
| Vercel preview deploys (one per PR) | approve |
| Production deploy of `main` (resource `DEPLOY`, one at a time) | approve |
| Drizzle migrations on Neon **dev branches** (production migrations only through the deploy pipeline) | approve |
| Devnet transactions with test keypairs (M4-03 proof) | approve |
| **Mainnet signing by any agent** | **never** (only users sign, in their own wallet) |

Approved classes become allow rules in `.claude/settings.json` and a list under "Standing
approvals" in `CLAUDE.md` (both written outside the sandbox). Declined ones stay on the owner list,
batched one sitting per milestone.

Make it enforceable:

- `.github/plan/prereqs.json` (shape documented in `scripts/check-prereqs.py`): each item with a
  `verify` command that proves presence **without printing a value**, e.g.
  `test -n "$HELIUS_API_KEY"` or
  `curl -sf -o /dev/null -H "x-cg-pro-api-key: $COINGECKO_API_KEY" "$COINGECKO_BASE_URL/key"`
- `docs/PREREQS.md` rendered from it: `python3 scripts/check-prereqs.py --render`
- `docs/budget.md`: cost table, assumptions, development total, judging-window total, the ceiling
  the owner approves, the post-31-Dec cost (CoinGecko Analyst $129/month unless the prize plan
  applies), and the guards that enforce it (per-scan CoinGecko call cap, global daily scan cap,
  credit alerts at 50/80% via `GET /key`)
- `needs: [P-..]` frontmatter on **every** ticket (empty list allowed), then re-sync issues
- An **owner checklist** comment on this issue: everything only the owner can do, in dependency
  order (Earn profile → CoinGecko form → Helius → Neon → Vercel → Sentry → Koinly), groupable into one sitting

## Out of scope

- Doing any of the owner's actions, installing tools, enabling services, buying plans
- Changing any ticket's scope (only add `needs:`); a ticket that looks wrong goes to BL-01
- Creating cloud resources: M0-07

## Acceptance Criteria

- [ ] Every ticket file read; each prerequisite lists the tickets that need it (`needed_by`)
- [ ] Every credential says where it lives (`.env` key name + Vercel environment) and contains **no value**
- [ ] Every console-only step has an exact console path
- [ ] The CoinGecko key item carries the 12 Dec 23:59 UTC deadline, the form URL and the Earn-profile dependency
- [ ] The Helius item carries the gTFA-on-Free question and the pre-decided $49 Developer fallback
- [ ] `docs/budget.md` has development and judging-window totals with assumptions, the purchases decision and the approved ceiling
- [ ] `check-prereqs.py` runs every item, exits non-zero while a required item is missing, and prints no secret (canary test below)
- [ ] Every ticket has a `needs:` field; issues re-synced
- [ ] Owner checklist comment posted on this issue
- [ ] Standing approvals decided by the owner, recorded on this issue, present as allow rules in `.claude/settings.json` and listed in `CLAUDE.md`; "never mainnet signing by an agent" stated in both

## Deliverables

- `.github/plan/prereqs.json`, `docs/PREREQS.md`, `docs/budget.md`
- `needs:` frontmatter on every `.github/plan/*.md`
- `.claude/settings.json` allow rules and the `CLAUDE.md` "Standing approvals" list

## Validation Gate

```bash
python3 scripts/check-prereqs.py --render; echo "exit $?"   # non-zero until the owner finishes
python3 scripts/check-prereqs.py --json | jq 'length'
jq -e 'all(.[]; .id and .what and .lands_in != null)' .github/plan/prereqs.json
grep -L '^needs:' .github/plan/*.md | wc -l                  # expect 0
CANARY_SECRET=canary-value-123 python3 scripts/check-prereqs.py > "$TMPDIR/prereqs.out" 2>&1; grep -c canary-value-123 "$TMPDIR/prereqs.out"   # expect 0
grep -q 'mainnet' CLAUDE.md && grep -q 'Standing approvals' CLAUDE.md
./scripts/check-no-secrets.sh
```

## Handoff

- **Every ticket with a non-empty `needs:`**: `/start` Phase 1 runs `python3 scripts/check-prereqs.py --ticket <ID>`.
- **M0-03** needs the Helius key and the $49 decision; **M0-04** needs the CoinGecko key; **M0-06** needs the owner's Koinly account; **M0-07** needs `neonctl`/Vercel logins and the Sentry project for M0-08.
- **M0-GATE**: its validation must include `python3 scripts/check-prereqs.py`.
- Comment on this issue: the owner checklist, the approved budget ceiling, and which `P-` ids each downstream ticket needs.
