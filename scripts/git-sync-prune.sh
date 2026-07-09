#!/usr/bin/env bash
#
# git-sync-prune.sh — keep the local checkout tidy after PR merges.
#
# Merges land on develop/main via GitHub PRs (--no-ff merge commits); the local
# repo only sees them when you pull. This script, run after such a pull (by the
# .githooks/post-merge hook) or on demand (npm run git:prune / git-janitor
# subagent):
#
#   1. fetches all remotes and prunes deleted remote-tracking refs;
#   2. fast-forwards every local branch that cleanly tracks its upstream;
#   3. removes clean worktrees whose branch is fully merged into develop/main;
#   4. deletes local branches fully merged into develop/main.
#
# Safe & idempotent by design: only `git branch -d` (never -D/force), only
# clean+merged worktrees, and it never touches develop, main, the current
# branch, the current worktree, or any unmerged / dirty / locked work.
#
set -euo pipefail

# --- Re-entrancy guard -------------------------------------------------------
# The fast-forward step below can itself be a merge, which would re-fire the
# post-merge hook. Bail out if we're already running.
if [ -n "${GIT_SYNC_PRUNE_RUNNING:-}" ]; then
  exit 0
fi
export GIT_SYNC_PRUNE_RUNNING=1

# Run from the repo root regardless of where we were invoked.
REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

BASES=(develop main)

# Report accumulators.
FF_DONE=()
BRANCHES_DELETED=()
WORKTREES_REMOVED=()
SKIPPED=()

current_branch="$(git symbolic-ref --quiet --short HEAD || echo "")"
current_worktree="$(git rev-parse --show-toplevel)"

# is_base <branch> — true if the branch is develop or main.
is_base() {
  local b="$1"
  for base in "${BASES[@]}"; do [ "$b" = "$base" ] && return 0; done
  return 1
}

# merged_into_base <ref> — true if <ref> is an ancestor of develop or main
# (i.e. already merged). Uses local base refs; those were just fast-forwarded.
merged_into_base() {
  local ref="$1"
  for base in "${BASES[@]}"; do
    git show-ref --verify --quiet "refs/heads/$base" || continue
    if git merge-base --is-ancestor "$ref" "$base" 2>/dev/null; then
      return 0
    fi
  done
  return 1
}

# Branches currently checked out in *any* worktree (can't be deleted or
# ref-updated without corrupting that worktree). One "refs/heads/x" per line.
checked_out_branches() {
  git worktree list --porcelain | awk '/^branch /{print $2}'
}

echo "▶ git-sync-prune (root: $REPO_ROOT)"

# --- 1. Fetch + prune --------------------------------------------------------
git fetch --all --prune --quiet

CHECKED_OUT="$(checked_out_branches)"

# --- 2. Fast-forward local branches to their upstream ------------------------
while IFS= read -r b; do
  upstream="$(git rev-parse --abbrev-ref --symbolic-full-name "${b}@{upstream}" 2>/dev/null || echo "")"
  [ -z "$upstream" ] && continue                       # no tracking branch
  git show-ref --verify --quiet "refs/remotes/$upstream" || continue

  # Already up to date?
  if [ "$(git rev-parse "$b")" = "$(git rev-parse "$upstream")" ]; then
    continue
  fi

  if [ "$b" = "$current_branch" ]; then
    if git merge --ff-only "$upstream" --quiet 2>/dev/null; then
      FF_DONE+=("$b → $upstream")
    else
      SKIPPED+=("branch $b: diverged from $upstream (not fast-forwardable)")
    fi
  elif printf '%s\n' "$CHECKED_OUT" | grep -qxF "refs/heads/$b"; then
    SKIPPED+=("branch $b: checked out in another worktree (left to it)")
  elif git merge-base --is-ancestor "$b" "$upstream"; then
    git update-ref "refs/heads/$b" "$upstream"
    FF_DONE+=("$b → $upstream")
  else
    SKIPPED+=("branch $b: diverged from $upstream (not fast-forwardable)")
  fi
done < <(git for-each-ref --format='%(refname:short)' refs/heads/)

# --- 3. Worktree cleanup -----------------------------------------------------
git worktree prune

# Parse `git worktree list --porcelain` into (path, branch, locked) records.
wt_path=""; wt_branch=""; wt_locked=0
process_worktree() {
  local path="$1" branch="$2" locked="$3"
  [ -z "$path" ] && return
  [ "$path" = "$current_worktree" ] && return          # never the active one
  # The main checkout is where core.git lives; leave it alone.
  [ "$path" = "$REPO_ROOT" ] && return
  if [ -z "$branch" ]; then
    SKIPPED+=("worktree $path: detached HEAD"); return
  fi
  local short="${branch#refs/heads/}"
  if is_base "$short"; then
    SKIPPED+=("worktree $path: on base branch $short"); return
  fi
  if [ "$locked" = "1" ]; then
    SKIPPED+=("worktree $path: locked"); return
  fi
  if [ -n "$(git -C "$path" status --porcelain 2>/dev/null)" ]; then
    SKIPPED+=("worktree $path: uncommitted changes"); return
  fi
  if merged_into_base "$branch"; then
    git worktree remove "$path"
    WORKTREES_REMOVED+=("$path ($short)")
  else
    SKIPPED+=("worktree $path: $short not merged into develop/main")
  fi
}

while IFS= read -r line; do
  case "$line" in
    "worktree "*)
      process_worktree "$wt_path" "$wt_branch" "$wt_locked"
      wt_path="${line#worktree }"; wt_branch=""; wt_locked=0 ;;
    "branch "*)   wt_branch="${line#branch }" ;;
    "locked"*)    wt_locked=1 ;;
    "") ;;                                              # record separator
  esac
done < <(git worktree list --porcelain)
process_worktree "$wt_path" "$wt_branch" "$wt_locked"   # flush last record

# Refresh the checked-out set: removing worktrees frees their branches.
CHECKED_OUT="$(checked_out_branches)"

# --- 4. Delete merged branches -----------------------------------------------
while IFS= read -r b; do
  is_base "$b" && continue
  [ "$b" = "$current_branch" ] && continue
  if printf '%s\n' "$CHECKED_OUT" | grep -qxF "refs/heads/$b"; then
    continue                                            # still checked out
  fi
  if merged_into_base "$b"; then
    if git branch -d "$b" >/dev/null 2>&1; then
      BRANCHES_DELETED+=("$b")
    else
      SKIPPED+=("branch $b: git refused safe delete (unmerged tip)")
    fi
  fi
done < <(git for-each-ref --format='%(refname:short)' refs/heads/)

# --- 5. Report ---------------------------------------------------------------
report_section() {
  local title="$1"; shift
  if [ "$#" -gt 0 ]; then
    echo "  $title:"
    printf '    • %s\n' "$@"
  fi
}

echo "── git-sync-prune summary ──"
report_section "fast-forwarded" "${FF_DONE[@]+"${FF_DONE[@]}"}"
report_section "branches deleted" "${BRANCHES_DELETED[@]+"${BRANCHES_DELETED[@]}"}"
report_section "worktrees removed" "${WORKTREES_REMOVED[@]+"${WORKTREES_REMOVED[@]}"}"
report_section "skipped" "${SKIPPED[@]+"${SKIPPED[@]}"}"

if [ "${#FF_DONE[@]}" -eq 0 ] && [ "${#BRANCHES_DELETED[@]}" -eq 0 ] && [ "${#WORKTREES_REMOVED[@]}" -eq 0 ]; then
  echo "  nothing to update or delete — already tidy"
fi
