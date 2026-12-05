---
title: "BL-01 · Backlog: bugs, gaps, pitfalls and constraints found during the build"
milestone: "M0 · Recon & Bootstrap"
labels: ["meta"]
blocked_by: []
estimate: "0h"
resources: []
needs: []
---

## Context

During a ten-day build every discovered problem is a fork: fix it now and lose the ticket, or
forget it and lose the finding. This issue is the third option. Its entries feed two scored assets
at submission: the README's "What this does not do" section and the **Future vision** roadmap
(M5-02). A limitation found and stated is a strength; the same limitation found by a judge is a
hole. It also protects "no fabricated results": a wrong assumption logged here is corrected in
`PROJECT.md` instead of shipped.

This issue stays open for the whole build. It is never "done"; each entry's status changes.

## Scope

Entries are posted as comments with `/backlog <what you found>` (`.claude/commands/backlog.md`),
one comment per finding, in exactly this format:

```markdown
### <YYYY-MM-DD HH:MM> · found in <TICKET-ID> · <type>
**What:**        <one line>
**Impact:**      <what breaks or is at risk>
**Workaround:**  <what we did instead, or "none — deferred">
**Action:**      <fix now | fix before submission | accept as limitation | document in HLD>
**Owner ticket:** <ticket id whose scope it belongs to, or "this ticket">
**Status:** open
```

- **type** is exactly one of: `bug` · `gap` · `pitfall` · `constraint` · `assumption-wrong` · `perf` · `security` · `data-quality`
- **Triage rule**: blocks the current ticket's AC → fix now and still log; breaks a later ticket →
  log here **and** post a `blocker` comment on that ticket; neither → log and defer
- **Owner ticket** names the ticket whose scope the fix belongs to (e.g. a Koinly matching surprise → `M3-03`)
- **Status** changes in place (edit the comment via `gh api -X PATCH repos/$REPO/issues/comments/<id>`), never deleted:
  `open` → `fixed in #<pr>` / `deferred → <ticket> (<blocker>)` / `accepted limitation (<reason>)`
- A finding that invalidates `PROJECT.md` is corrected in `PROJECT.md` in the same commit as the current ticket's work
- No secrets, keys, raw API bodies, Koinly rows or personal data in any entry

Sweeps: `/start` Phase 7b fixes what it can per ticket; `/gate` sweeps after every passed milestone
gate; M5-02 triages what remains into "What this does not do" and the roadmap.

## Out of scope

- Fixing entries here: each fix happens in its owner ticket's branch and PR
- Vague notes ("perf could be better"): not a finding until specific enough to triage
- Changing product scope: features are never cut; an entry can only move work to a named ticket

## Acceptance Criteria

- [ ] Every comment on this issue matches the format above (heading line, six bold fields, type from the list)
- [ ] Every entry has a non-empty `**Owner ticket:**` that is a real ticket id or "this ticket"
- [ ] No entry with `**Status:** open` remains whose owner ticket is closed, at each milestone gate
- [ ] No entry contains a secret (`./scripts/check-no-secrets.sh` over the exported comments)

## Deliverables

- This issue's comment thread (no files)

## Validation Gate

```bash
set -e
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
N=$(python3 -c "import json;print(json.load(open('.github/plan/issue-map.json'))['BL-01'])")
gh api "repos/$REPO/issues/$N/comments" --paginate -q '.[].body' > "$TMPDIR/bl01.md"
python3 - "$TMPDIR/bl01.md" <<'PY'
import re, sys
text = open(sys.argv[1]).read()
entries = [e for e in re.split(r'(?m)^(?=### \d{4}-\d{2}-\d{2} \d{2}:\d{2} · found in )', text) if e.startswith('### ')]
types = r'(bug|gap|pitfall|constraint|assumption-wrong|perf|security|data-quality)'
bad = 0
for e in entries:
    ok = re.match(rf'### \d{{4}}-\d{{2}}-\d{{2}} \d{{2}}:\d{{2}} · found in \S+ · {types}\s*$', e.splitlines()[0])
    for f in ('What', 'Impact', 'Workaround', 'Action', 'Owner ticket', 'Status'):
        ok = ok and re.search(rf'^\*\*{f}:\*\*\s+\S', e, re.M)
    if not ok:
        bad += 1; print('malformed:', e.splitlines()[0])
print(f'{len(entries)} entries, {bad} malformed'); sys.exit(1 if bad else 0)
PY
gitleaks detect --no-git --no-banner --redact --source "$TMPDIR/bl01.md"
```

## Handoff

- **Every ticket**: log findings here with `/backlog`; read open entries whose owner ticket is yours before starting (`/start` Phase 1).
- **Every `M<n>-GATE`**: sweeps entries and checks none is `open` against a closed owner ticket.
- **M5-02**: turns accepted limitations into "What this does not do" and deferred items into the Future vision.
