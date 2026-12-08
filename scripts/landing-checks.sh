#!/usr/bin/env bash
# The landing checks: ONE chain shared by /start Phase 6 and /start-milestone § 3d, so a manager's
# merge and a worker's merge are held to the same bar. The first failure stops the rest, and the
# secret scan runs first so a leak blocks landing exactly like a failed test.
# Edit per project (add its own checks at the bottom), never per run.
#
# Two levels:
#   ./scripts/landing-checks.sh          full: every workspace plus the slow project checks.
#                                        Standalone /start, the /start-milestone batch gate, CI.
#   ./scripts/landing-checks.sh --fast   only the npm workspaces this branch changed against
#                                        origin/main. /start-milestone workers, and re-runs after a
#                                        rebase or backlog fix. A root config change runs everything.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

# Private-from-day-one paths (research, outreach, recon notes, review screenshots, local state) are
# gitignored by /kickoff and must never be tracked. Workflow files are untracked later, by M<n>-CLEANUP.
if git ls-files | grep -E '^(docs/(research|outreach|recon)/|\.review/|\.prp/|\.dev-refs\.md$|\.kickoff-state\.md$|\.kickoff-ticket-brief\.md$)'; then
  echo "landing-checks: the private paths above are tracked; run 'git rm -r --cached' on them" >&2
  exit 1
fi

./scripts/check-no-secrets.sh

# Prints "ALL", or the changed workspace locations separated by spaces (empty when none changed).
changed_workspaces() {
  local base
  base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main 2>/dev/null) || { echo ALL; return; }
  CHANGED="$(git diff --name-only "$base"; git ls-files --others --exclude-standard)" node -e '
    // Workspaces from package.json, not `npm query` (which needs node_modules). Supports literal
    // paths and one trailing `/*`, the shapes npm workspaces use in practice.
    const fs = require("fs");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const globs = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces?.packages ?? []);
    const ws = globs.flatMap((g) => {
      if (!g.endsWith("/*")) return fs.existsSync(`${g}/package.json`) ? [g] : [];
      const dir = g.slice(0, -2);
      return fs.existsSync(dir)
        ? fs.readdirSync(dir).map((d) => `${dir}/${d}`).filter((p) => fs.existsSync(`${p}/package.json`))
        : [];
    });
    if (ws.length === 0) { console.log("ALL"); process.exit(0); }
    const hit = new Set();
    for (const f of process.env.CHANGED.split("\n").filter(Boolean)) {
      const w = ws.find((l) => f === l || f.startsWith(l + "/"));
      if (w) hit.add(w);
      else if (/^(package(-lock)?\.json|tsconfig[^/]*\.json|eslint\.config\.[cm]?js|\.eslintrc[^/]*)$/.test(f)) {
        console.log("ALL"); process.exit(0);
      }
    }
    console.log([...hit].join(" "));
  ' 2>/dev/null || echo ALL
}

if [ -f package.json ]; then
  scope=ALL
  [ "$FAST" = 1 ] && scope=$(changed_workspaces)
  if [ "$scope" = ALL ]; then
    pnpm run typecheck
    pnpm run lint
    pnpm run test
  elif [ -z "$scope" ]; then
    echo "landing-checks --fast: no workspace changed; pnpm checks skipped"
  else
    for w in $scope; do
      echo "landing-checks --fast: $w"
      pnpm run typecheck
      pnpm run lint
      pnpm run test
    done
  fi
else
  echo "landing-checks: no package.json yet (before the repo-bootstrap ticket): pnpm checks not applicable"
fi

# Project-specific checks below. Guard a check that a later ticket creates with `if [ -x … ]; then …; fi` (never `[ … ] && …`: a false test as the last command fails the script) and say so.
# Put slow checks (emulators, e2e, full-stack runs) inside `if [ "$FAST" = 0 ]; then … fi`.

# Unpriced: the plan stays mechanically valid (cheap; always on while the plan is tracked).
if [ -d .github/plan ]; then
  python3 scripts/check-plan.py >/dev/null || { python3 scripts/check-plan.py; exit 1; }
fi

# Unpriced: core purity is enforced by the ESLint boundary rule (M0-02 adds it to `pnpm run lint`).

# Unpriced: slow suites (full level only). Each is created by a later ticket, hence the guards.
if [ "$FAST" = 0 ]; then
  # LiteSVM close-account tests (M4-02)
  if [ -f package.json ] && grep -q '"test:chain"' package.json; then pnpm run test:chain; fi
  # Accuracy eval against the ground-truth set (M2-08)
  if [ -f package.json ] && grep -q '"eval:accuracy"' package.json; then pnpm run eval:accuracy; fi
  # Playwright e2e replaying recorded responses, no keys (M4-06). CI runs it in its own job on main (LANDING_SKIP_E2E=1
  # in the PR fast path).
  if [ "${LANDING_SKIP_E2E:-0}" != 1 ] && [ -f package.json ] && grep -q '"test:e2e"' package.json; then pnpm run test:e2e; fi
fi
