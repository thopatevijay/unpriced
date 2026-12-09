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

## Amendment 2026-12-09: every excluded path, and how the snapshot is made (BL-01 7543964588, 7543965168)
The decision above named only `tests/fixtures/coingecko/`. A search of every tracked file for CoinGecko response shapes
(JSON keys such as `ohlcv_list`, `total_volumes`, `market_caps`, `reserve_in_usd`, `price_from_in_usd`,
`last_trade_timestamp`) found raw response bodies in two folders and nowhere else: no test, doc, evidence file, export
golden or Helius fixture embeds one (code and docs name single fields or quote single values with their source).

Excluded from the snapshot:
- `tests/fixtures/coingecko/`: 278 recorded responses (plus its manifests' validation suites `fixtures.test.ts`,
  `findings.test.ts` and `schemas.ts`), replayed by the unit, integration, records and e2e tests.
- `tests/fixtures/ground-truth/coingecko/`: 496 recorded responses (wallet trades, pool lists, OHLCV, coin charts)
  that the accuracy eval (`pnpm eval:accuracy`, M2-08) scores against. The ground truth's Helius pages and its
  `manifest.json` stay.
- `.claude/settings.json`: local agent settings. Its `claudeMdExcludes` entries are the owner's absolute home paths,
  and no relative or `~` form is documented to match exactly the same files, so the file stays private rather than
  being rewritten.

The snapshot is made by `scripts/make-public-snapshot.sh <target-dir> [<ref>]`. It extracts the files of one commit
(`git archive`, default `HEAD`, so no uncommitted change and no history) minus the excluded paths into a new directory
outside the checkout, then fails if an excluded path exists there, or if any file holds a CoinGecko response shape or an absolute home
path (`/Users/<name>/`, `/home/<name>/`).
It runs `git init -b main` and stages every file with no commit and no remote; the owner makes the first public
commit and creates the public repo at M5-SUBMIT. The script itself publishes nothing.

In the snapshot, beyond path 3 above:
- `pnpm test` (vitest): the suites listed in `tests/helpers/cg-fixtures.ts` are left out by `vitest.config.ts` and
  reported as skipped tests by `tests/public-snapshot-skips.test.ts`, each with the message "CoinGecko response
  fixtures are not in the public snapshot (ADR 0016); run in the private repo". Tests that need a recording in an
  otherwise runnable suite skip themselves with the same message. With the recordings present nothing is left out,
  and the same test checks that every listed suite still exists.
- `pnpm eval:accuracy` prints `SKIPPED` with that message and exits 0 without writing `docs/evidence/accuracy.md`;
  the published report is the private repo's last measured run.
- `tests/eval/validate-manifest.ts` checks the ground truth's Helius half in full and prints `CoinGecko checks SKIPPED`
  with that message for the other half.
- Docs that cite a recorded file by path (for example ADR 0014, the design specs) keep the citation; the file is in
  the private repo, and `pnpm fixtures:record` does not recreate those folders.

## Amendment 2026-12-09 (2): the public repo carries the build's history, filtered (owner decision 2026-12-09)
The public repo now shows how the product was built: it carries this repo's `main` history, filtered, instead of the
history-less snapshot above. CoinGecko's request (BL-01 7461224963) applies to every public commit, not only the tip,
so no commit may hold a recorded response.

The history is made by `scripts/make-public-history.sh <target-dir> [<ref>]`. It clones `main` into a new directory
outside the checkout (default tip `origin/main`), removes the clone's remote before any rewrite, and rewrites every
commit with `git filter-branch`:
- the same excluded paths as the snapshot are removed from every commit (`tests/fixtures/coingecko/`,
  `tests/fixtures/ground-truth/coingecko/`, `.claude/settings.json`); one list, `scripts/public-tree-rules.sh`, is
  sourced by both scripts, with the response-shape and home-path patterns;
- an absolute home path (`/Users/<name>/`, `/home/<name>/`) in any text file is replaced with `~/`;
- empty commits are dropped (`--prune-empty`: those left empty by the filter and those that were already empty, such
  as PRs whose deliverables are gitignored; the build log still lists their PRs); author, author date, committer,
  committer date and message are kept;
- the old objects are dropped (`refs/original`, reflog, `git gc --prune=now`).

It then verifies every blob reachable from every commit, not just the tip: no excluded path in any commit's tree, no
CoinGecko response shape, no home path (also in commit messages and identities), no object left that no commit
reaches, and `gitleaks git --redact` reports no leaks. The tip tree must equal, file by file (mode and blob id), the
tree `make-public-snapshot.sh` builds for the same commit, so the snapshot rules above still define the public tip;
that script stays. Any failure exits non-zero and leaves the directory for inspection. The script pushes nothing; it
prints the command the owner runs to publish (a force push of the rebuilt history to the public repo).

Consequences:
- Pull requests and issues stay in the private repo. `docs/build-log.md`, generated by `scripts/make-build-log.sh`
  from the private repo's GitHub data, lists every merged pull request by milestone and the milestone gates. Issues are listed in `docs/issues-log.md`
  (`scripts/make-issues-log.sh`): titles, labels, states and dates, the gate results and two backlog counts, no bodies
  or comment text.
- Commit ids change in the rewrite: ids, PR numbers and issue numbers quoted in docs and commit messages refer to the
  private build repo.
- This private repo's history is never rewritten. Only the public copy is rebuilt, from scratch, by the script.
- The workflow files untracked at M5-CLEANUP (plans, `CLAUDE.md`, agent commands) remain in the older public commits,
  as M5-CLEANUP recorded ("the history holds the same content"), with home paths replaced.
