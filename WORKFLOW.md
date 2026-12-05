# WORKFLOW: Unpriced

## Where state lives
| State | Location |
|---|---|
| Spec | `PROJECT.md` |
| Design | `docs/architecture.md`, `docs/adr/`, `docs/design/` |
| Tickets | `.github/plan/*.md` → GitHub issues (`.github/plan/issue-map.json`) |
| Prerequisites | `.github/plan/prereqs.json` → `docs/PREREQS.md`; check with `python3 scripts/check-prereqs.py` |
| Shared resources | `.github/plan/resources.json` (DEPLOY exclusive; HELIUS, COINGECKO budgeted) |
| In-flight ticket | its `feat/` branch + `.prp/<ID>.md` |
| Kickoff record | `.kickoff-state.md` (gitignored) |
| Credential locations | `.dev-refs.md` (gitignored; never values) |

## Commands
- `/status`: zero-context status, including the owner list
- `/start <ID>`: one ticket end to end (prerequisite check → PRP → implement → verify each AC → landing checks → design review for `frontend` → PR → backlog pass → merge → handoff)
- `/start-milestone <n>`: run `python3 scripts/waves.py <n>` first; the manager spawns one worktree worker per ticket in parallel waves
- `/gate <n>`: the milestone gate from a clean state (fresh DB, migrations, seed). The last gate runs after `M5-CLEANUP` from a clean clone
- `/backlog`: log an item to BL-01 (format in the BL-01 body)

## Design review
Every ticket labelled `frontend` is reviewed by the `ui-reviewer` agent against `docs/design/` before its PR merges. The builder never reviews its own UI.

## Prerequisites rule
A ticket's `needs:` lists `P-` ids from `prereqs.json`. `/start` Phase 1 and `waves.py` hold any ticket whose prerequisites are missing; it never waits silently. M0-00 builds the inventory and the owner checklist.

## Hard rules
- One ticket = one branch = one PR. Never overlap waves.
- Landing chain: `./scripts/landing-checks.sh` (`--fast` for parallel workers).
- No secrets anywhere (`./scripts/check-no-secrets.sh`). `.env` is never read.
- Features are never cut or deferred to pass a gate; a failing gate means fix, or ask the owner.
- Mainnet signing is never done by an agent.
- Workflow files stay tracked until `M5-CLEANUP`. History is never rewritten.

## Cold-session resume
1. `/status`
2. `git branch -a | grep feat/` and open PRs
3. Read `.prp/<ID>.md` for any in-flight ticket
4. Continue with `/start <ID>` (Phase 0 resumes the branch) or `/start-milestone <n>`

## Keeping the backlog small
- Every ticket runs a best-effort backlog pass before merging (`/start` Phase 7b); it never blocks the merge.
- Every passed gate spawns a post-gate sweep worker (`/gate` step 8): one PR, and owner decisions are asked. It never holds the next milestone.
- Decisions go to the owner list; they are never guessed.
