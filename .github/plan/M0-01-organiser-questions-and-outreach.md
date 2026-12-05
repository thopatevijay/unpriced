---
title: "M0-01 · Organiser questions and user outreach drafts (owner sends)"
milestone: "M0 · Recon & Bootstrap"
labels: ["owner", "docs"]
blocked_by: ["M0-00"]
estimate: "1h"
resources: []
needs: ["P-10", "P-23"]
---

## Context

Four open questions decide how we enter and how a judge runs the product. A wrong track entry or a
rejected hosted-key setup costs **Execution** and risks a disqualifier ("one project in several
tracks"; the Analyst key "must not be shared, published or used to resell data"). Real traders'
words decide **Usefulness**, and M5-01 needs 3–5 of them lined up early. The worker drafts; the
owner sends from their own accounts (Builders Telegram, X, Earn). Answers come back days later, so
this goes out on day 1.

## Scope

Draft, into gitignored `docs/outreach/`:

1. `docs/outreach/organiser-questions.md`: one short message for the Builders Telegram
   (https://t.me/+uEoXo_kXpe84NjM9) and a copy for support@coingecko.com, asking:
   - **Consumer Apps vs Trading**: is a wallet-records/pricing tool for traders a Consumer Apps entry? (one project, one track)
   - **CSV export of CoinGecko-derived prices**: may users download per-trade prices derived from CoinGecko data for their own tax tool (attribution "Data by CoinGecko API" in every file; only the user's own event values, never bulk series)?
   - **Hosted demo with a server-side key**: may the live app judges use call the API with our Analyst key held server-side (never exposed), under per-scan caps?
   - **Rubric weights**: are the five criteria equally weighted?
   - **Recorded responses as test fixtures**: may a small set of trimmed real API responses live in the public repo so `pnpm test:e2e` runs without a key (ADR 0011 route 3)?
   - State in the message that the Seeker close date is **irrelevant** to us (no Seeker/mobile entry), so nobody answers about it.
2. `docs/outreach/user-outreach.md`: three variants (Telegram DM, X post, Koinly/Reddit community
   reply) inviting Solana traders with a tax tool full of "Missing market price" errors to try a
   wallet scan in M5-01. Plain language, no tax advice, no promise of tax outcomes, no request for
   private keys, seed phrases or personal data; ask only for a public wallet address and, optionally,
   their Koinly "Missing rates" export (parsed in their browser, never uploaded).
3. `docs/outreach/tracker.md`: a table (question / channel / sent at / answer / decision / ticket affected).
4. A comment on this issue listing what to send where, for the owner.

## Out of scope

- Sending anything (owner)
- Acting on answers: a "no" on the hosted key changes ADR 0011 route 1 (owner decision, logged to BL-01, owned by M5-02); a track answer is applied in M5-04
- Running user sessions: M5-01

## Acceptance Criteria

- [ ] `docs/outreach/organiser-questions.md` contains all five questions plus the Seeker note, each answerable yes/no
- [ ] `docs/outreach/user-outreach.md` has three variants, each ≤ 600 characters, none asking for keys, seeds, names or emails
- [ ] No file under `docs/outreach/` is tracked by git
- [ ] No draft contains a secret or a `.env` value (`./scripts/check-no-secrets.sh` passes)
- [ ] The owner's send-list comment is posted on this issue

## Deliverables

- `docs/outreach/organiser-questions.md`, `docs/outreach/user-outreach.md`, `docs/outreach/tracker.md` (all gitignored)

## Validation Gate

```bash
test -s docs/outreach/organiser-questions.md && test -s docs/outreach/user-outreach.md && test -s docs/outreach/tracker.md
git check-ignore -q docs/outreach/organiser-questions.md && echo ignored
test -z "$(git ls-files docs/outreach)" && echo "nothing tracked"
for k in Consumer CSV server-side weight fixture Seeker; do grep -qi "$k" docs/outreach/organiser-questions.md || echo "missing: $k"; done
grep -niE 'seed phrase|private key' docs/outreach/user-outreach.md | grep -viE "never|don't|do not|not ask" && echo "FAIL: asks for secrets" || true
./scripts/check-no-secrets.sh
```

## Handoff

- **Owner**: sends the drafts and fills `tracker.md` with answers.
- **M5-01**: uses the user-outreach list of people who replied.
- **M5-02 / M5-04**: read the answers (track, hosted key, CSV export, fixtures) before writing the README and the Earn form.
