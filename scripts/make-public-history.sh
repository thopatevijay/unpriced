#!/usr/bin/env bash
# Builds the public repo of ADR 0016 (amendment 2026-12-09 #2): this repo's `main` history, filtered, in a new
# directory. It publishes nothing: the clone's remote is removed before any rewrite, and nothing is pushed.
#
# Usage: ./scripts/make-public-history.sh <target-dir> [<ref>]
#   <target-dir>  must not exist yet (or be empty) and must be outside this checkout.
#   <ref>         the commit that becomes the public tip, resolved in this checkout (default origin/main: the build
#                 repo's main as last fetched). The clone takes local `main`; a commit it lacks is fetched by id.
#
# Every commit is rewritten with git filter-branch: the excluded paths of scripts/public-tree-rules.sh are removed,
# any absolute home path in a text file becomes `~/`, and empty commits are dropped. Author, author date,
# committer, committer date and message are kept. Then every blob reachable from every commit is verified (no
# excluded path, no CoinGecko response shape, no home path, gitleaks clean) and the tip tree must equal the tree
# make-public-snapshot.sh builds for the same commit. Any failure exits non-zero and leaves the directory.
#
# Sourcing this file defines rewrite_history and verify_history only (used by make-public-history.test.ts).
set -euo pipefail

HISTORY_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/public-tree-rules.sh
source "$HISTORY_SCRIPTS_DIR/public-tree-rules.sh"

log() { echo "make-public-history: $*"; }
fail() { echo "make-public-history: FAIL: $*" >&2; }

# Writes "<old blob> <new blob>" for every text blob outside the excluded paths that holds a home path.
build_blob_map() {
  local repo="$1" map="$2" hits blobs pathspec=(.) p old new
  for p in "${PUBLIC_EXCLUDED[@]}"; do pathspec+=(":(exclude)$p"); done
  hits="$map.hits"; blobs="$map.blobs"
  # shellcheck disable=SC2046 # one argument per commit
  git -C "$repo" grep -z -lIE "$PUBLIC_HOME_PATH" $(git -C "$repo" rev-list main) -- "${pathspec[@]}" >"$hits" || [ $? -eq 1 ]
  while IFS= read -r -d '' p; do git -C "$repo" rev-parse "$p"; done <"$hits" | sort -u >"$blobs"
  : >"$map"
  while read -r old; do
    new=$(git -C "$repo" cat-file blob "$old" | RE="$PUBLIC_HOME_PATH" perl -pe 's#$ENV{RE}#~/#g' |
      git -C "$repo" hash-object -w --no-filters --stdin)
    echo "$old $new" >>"$map"
  done <"$blobs"
  rm -f "$hits" "$blobs"
}

# rewrite_history <repo>: rewrites branch `main` of <repo> in place, then drops every trace of the old objects.
rewrite_history() {
  local repo="$1" gitdir map filter quoted r
  gitdir="$(git -C "$repo" rev-parse --absolute-git-dir)"
  map="$gitdir/public-history-blob-map"; filter="$gitdir/public-history-index-filter.sh"
  build_blob_map "$repo" "$map"
  quoted=$(printf '%q ' "${PUBLIC_EXCLUDED[@]}")
  cat >"$filter" <<EOF
set -euo pipefail
git rm -r -q --cached --ignore-unmatch -- $quoted
git ls-files -s | awk -F '\t' -v map=$(printf '%q' "$map") '
  BEGIN { while ((getline l < map) > 0) { split(l, a, " "); m[a[1]] = a[2] } }
  { split(\$1, f, " "); if (f[2] in m) printf "%s %s %s\t%s\n", f[1], m[f[2]], f[3], substr(\$0, length(\$1) + 2) }
' | git update-index --index-info
EOF
  (cd "$repo" && FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --prune-empty \
    --index-filter "bash $(printf '%q' "$filter")" -- main) >"$gitdir/public-history-filter.log" 2>&1 ||
    { fail "git filter-branch failed (log: $gitdir/public-history-filter.log)"; return 1; }
  REWRITTEN_BLOBS=$(wc -l <"$map" | tr -d ' ')
  git -C "$repo" for-each-ref --format='%(refname)' refs/original/ | while read -r r; do git -C "$repo" update-ref -d "$r"; done
  rm -f "$map" "$filter" "$gitdir/FETCH_HEAD" "$gitdir/ORIG_HEAD"
  git -C "$repo" reflog expire --expire=now --all
  git -C "$repo" gc -q --prune=now
}

# grep_paths <repo> <regex> <revs>: the paths (any commit) whose blob matches; fails on a git error, not on no match.
grep_paths() {
  local out
  # shellcheck disable=SC2086 # one argument per commit
  out=$(git -C "$1" grep -a -lE "$2" $3) || [ $? -eq 1 ]
  [ -z "$out" ] || echo "$out" | sed 's/^[0-9a-f]*://' | sort -u
}

# verify_history <repo>: every commit and every reachable blob; prints one line per check, returns 1 on any hit.
verify_history() {
  local repo="$1" bad=0 revs c n hits reachable stored
  revs=$(git -C "$repo" rev-list --all)
  n=0
  for c in $revs; do
    if [ -n "$(git -C "$repo" ls-tree -r --name-only "$c" -- "${PUBLIC_EXCLUDED[@]}")" ]; then n=$((n + 1)); fi
  done
  if [ "$n" -eq 0 ]; then log "verified: no excluded path (${PUBLIC_EXCLUDED[*]}) in any of $(echo "$revs" | wc -l | tr -d ' ') commits"
  else fail "excluded paths in $n commits"; bad=1; fi
  reachable=$(git -C "$repo" rev-list --objects --all | cut -d ' ' -f 1 |
    git -C "$repo" cat-file --batch-check='%(objecttype)' | grep -c '^blob$' || true)
  # Every blob, text or binary (-a), of every commit's tree: together they are every reachable blob.
  hits=$(grep_paths "$repo" "$PUBLIC_CG_SHAPES" "$revs")
  if [ -z "$hits" ]; then log "verified: no CoinGecko response shape in any of $reachable reachable blobs"
  else fail "CoinGecko response shapes in:"; echo "$hits" | sed 's/^/  /' >&2; bad=1; fi
  hits=$(grep_paths "$repo" "$PUBLIC_HOME_PATH" "$revs")
  if [ -z "$hits" ]; then log "verified: no absolute home path in any of $reachable reachable blobs"
  else fail "absolute home paths in:"; echo "$hits" | sed 's/^/  /' >&2; bad=1; fi
  n=$(git -C "$repo" log --all --format='%an%n%ae%n%cn%n%ce%n%B' | grep -cE "$PUBLIC_HOME_PATH|$PUBLIC_CG_SHAPES" || true)
  if [ "$n" -eq 0 ]; then log "verified: no home path or CoinGecko response shape in any commit message or identity"
  else fail "$n commit message or identity lines hold a home path or a CoinGecko response shape"; bad=1; fi
  stored=$(git -C "$repo" cat-file --batch-all-objects --batch-check='%(objectname)' | wc -l | tr -d ' ')
  if [ "$stored" -eq "$(git -C "$repo" rev-list --objects --all | wc -l | tr -d ' ')" ]; then
    log "verified: the object store holds only reachable objects ($stored)"
  else fail "the object store holds $stored objects, some unreachable (old history left)"; bad=1; fi
  return "$bad"
}

verify_gitleaks() {
  local repo="$1" out cfg=()
  [ -f "$repo/.gitleaks.toml" ] && cfg=(--config "$repo/.gitleaks.toml")
  if out=$(gitleaks git --redact --no-banner --exit-code 1 ${cfg[@]+"${cfg[@]}"} "$repo" 2>&1); then
    log "verified: gitleaks git --redact: $(echo "$out" | grep -oE '[0-9]+ commits scanned' | head -n 1), no leaks found"
  else fail "gitleaks git --redact reported leaks (or failed):"; echo "$out" >&2; return 1; fi
}

# The public tip must be exactly what make-public-snapshot.sh builds for the same commit (mode, blob id, path).
verify_tip_matches_snapshot() {
  local repo="$1" sha="$2" src="$3" snap
  snap=$(mktemp -d "${TMPDIR:-/tmp}/public-snapshot.XXXXXX")
  (cd "$src" && ./scripts/make-public-snapshot.sh "$snap" "$sha") >"$snap.log" 2>&1 ||
    { fail "make-public-snapshot.sh failed for $sha (log: $snap.log)"; return 1; }
  git -C "$snap" ls-files -s | sed -E 's/^([0-7]+) ([0-9a-f]+) [0-9]+\t/\1 \2\t/' >"$snap.snapshot-list"
  git -C "$repo" ls-tree -r main | sed -E 's/^([0-7]+) blob ([0-9a-f]+)\t/\1 \2\t/' >"$snap.history-list"
  if ! diff -u "$snap.snapshot-list" "$snap.history-list" >"$snap.diff"; then
    fail "the tip tree differs from make-public-snapshot.sh $sha (diff: $snap.diff, snapshot: $snap)"; return 1
  fi
  log "verified: tip tree equals make-public-snapshot.sh for $(git -C "$src" rev-parse --short "$sha") ($(wc -l <"$snap.history-list" | tr -d ' ') files, same modes and blob ids)"
  rm -rf "$snap" "$snap".*
}

main() {
  cd "$(git rev-parse --show-toplevel)"
  local src target ref sha before
  src="$(pwd -P)"; target="${1:-}"; ref="${2:-origin/main}"
  [ -n "$target" ] || { echo "usage: $0 <target-dir> [<ref>]" >&2; exit 2; }
  if [ -e "$target" ] && [ -n "$(ls -A "$target")" ]; then echo "make-public-history: $target is not empty" >&2; exit 2; fi
  command -v gitleaks >/dev/null || { echo "make-public-history: gitleaks is required" >&2; exit 2; }
  mkdir -p "$target"
  target="$(cd "$target" && pwd -P)"
  case "$target/" in "$src/"*) echo "make-public-history: $target is inside this checkout" >&2; exit 2 ;; esac
  sha=$(git rev-parse --verify --quiet "$ref^{commit}") || { echo "make-public-history: unknown ref $ref" >&2; exit 2; }

  git clone -q --no-local --no-tags --single-branch --branch main "$src" "$target"
  git -C "$target" cat-file -e "$sha^{commit}" 2>/dev/null || git -C "$target" fetch -q --no-tags origin "$sha"
  git -C "$target" checkout -q -B main "$sha"
  git -C "$target" remote remove origin
  before=$(git -C "$target" rev-list --count main)
  log "cloned $(git rev-parse --short "$sha") ($ref) with $before commits into $target; remote removed"

  rewrite_history "$target"
  log "rewritten: $before commits -> $(git -C "$target" rev-list --count main) ($((before - $(git -C "$target" rev-list --count main))) empty after filtering, or empty already, and dropped by --prune-empty); $REWRITTEN_BLOBS blob versions had a home path replaced by ~/"
  verify_history "$target"
  verify_gitleaks "$target"
  verify_tip_matches_snapshot "$target" "$sha" "$src"

  log "commits: $(git -C "$target" rev-list --count main)"
  log "first commit: $(git -C "$target" log --format='%aI' main | tail -n 1) (author date)"
  log "last commit:  $(git -C "$target" log -1 --format='%aI' main) (author date)"
  log "tip: $(git -C "$target" rev-parse --short main), tree $(git -C "$target" rev-parse 'main^{tree}')"
  log "remotes: $(git -C "$target" remote | wc -l | tr -d ' '); nothing was pushed"
  echo "The owner publishes it (never this script):"
  echo "  cd $target && git push --force https://github.com/thopatevijay/unpriced.git HEAD:main"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
