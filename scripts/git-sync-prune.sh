#!/usr/bin/env bash
#
# git-sync-prune.sh — keep the local checkout tidy after PR merges.
#
# PRs are SQUASH-merged into develop/main via GitHub, which lands one new commit
# on the target and (with delete_branch_on_merge=true) deletes the remote branch.
# The squashed commit is NOT the branch's tip, so a merged branch is never an
# ancestor of develop/main — git ancestry checks (`git branch --merged`,
# `git branch -d`) can no longer recognise it as merged. This script therefore
# detects "done" branches by REMOTE STATE, not ancestry. Run after a pull that
# lands on develop/main (via .githooks/post-merge) or on demand (npm run
# git:prune / git-janitor subagent), it:
#
#   1. fetches all remotes and prunes deleted remote-tracking refs;
#   2. fast-forwards every local branch that cleanly tracks its upstream;
#   3. removes clean worktrees whose branch is "done" (see below);
#   4. deletes local branches that are "done".
#
# A branch is "done" when either:
#   • its upstream is GONE — it had a remote counterpart that `fetch --prune`
#     removed, i.e. GitHub deleted it on squash-merge (the reliable signal); or
#   • it has NO upstream (never pushed) AND `gh` reports a MERGED PR from it.
# Anything else — a live upstream (in sync / ahead / behind) or a local-only
# branch with no merged PR — is treated as in-flight work and kept.
#
# Deletion uses `git branch -D` (force): under squash-merge `-d` would always
# refuse, since the branch is never in develop/main's ancestry. The "done" check
# above is the ONLY safety gate — `-D` runs strictly after it passes, so an
# unmerged / unpushed branch is never force-deleted. The script still never
# touches develop, main, the current branch, the active/main worktree, or any
# branch checked out, dirty, or locked in a worktree.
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

# gh is needed only to confirm merged PRs for branches with no upstream. Detect
# it once (installed AND authenticated); when absent we never delete such a
# branch — we keep it and report why.
HAVE_GH=0
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  HAVE_GH=1
fi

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

# branch_has_merged_pr <short> — true if gh reports a merged PR from this head.
branch_has_merged_pr() {
  local b="$1" out
  out="$(gh pr list --state merged --head "$b" --json number --limit 1 2>/dev/null || echo "[]")"
  [ -n "$out" ] && [ "$out" != "[]" ]
}

# branch_is_done <short> — is this local branch safe to remove? Returns 0 (yes)
# / 1 (no). Squash-safe: uses remote state, never ancestry. On a "no" that is
# worth surfacing (gh unavailable), sets DONE_SKIP to a human reason; otherwise
# leaves it empty (ordinary in-flight branch, reported silently).
DONE_SKIP=""
branch_is_done() {
  local b="$1" upstream track
  DONE_SKIP=""
  upstream="$(git for-each-ref --format='%(upstream)' "refs/heads/$b")"
  if [ -n "$upstream" ]; then
    # Branch tracks a remote. `git fetch --prune` (step 1) removed its
    # remote-tracking ref iff GitHub deleted the branch — which, with
    # delete_branch_on_merge=true, happens on squash-merge.
    track="$(git for-each-ref --format='%(upstream:track)' "refs/heads/$b")"
    [ "$track" = "[gone]" ] && return 0   # merged + auto-deleted → done
    return 1                              # live upstream → in-flight, keep
  fi
  # No upstream: never pushed. Only a merged PR proves it's done.
  if [ "$HAVE_GH" != "1" ]; then
    DONE_SKIP="no upstream and gh unavailable — cannot confirm merged; kept"
    return 1
  fi
  branch_has_merged_pr "$b" && return 0
  return 1                                # local-only, no merged PR → keep
}

# Branches currently checked out in *any* worktree (can't be deleted or
# ref-updated without corrupting that worktree). One "refs/heads/x" per line.
checked_out_branches() {
  git worktree list --porcelain | awk '/^branch /{print $2}'
}

echo "▶ git-sync-prune (root: $REPO_ROOT)"
[ "$HAVE_GH" = "1" ] || echo "  (gh unavailable — local-only branches can't be confirmed merged; they'll be kept)"

# --- 1. Fetch + prune --------------------------------------------------------
git fetch --all --prune --quiet

CHECKED_OUT="$(checked_out_branches)"

# --- 2. Fast-forward local branches to their upstream ------------------------
# Branches whose upstream is gone (squash-merged + deleted) have no
# remote-tracking ref and fall through the guard below — they're handled in
# step 4, not here.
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
  if branch_is_done "$short"; then
    git worktree remove "$path"
    WORKTREES_REMOVED+=("$path ($short)")
  elif [ -n "$DONE_SKIP" ]; then
    SKIPPED+=("worktree $path: $short — $DONE_SKIP")
  else
    SKIPPED+=("worktree $path: $short still active (not merged)")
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

# --- 4. Delete done branches -------------------------------------------------
# `git branch -D` (force) is REQUIRED here: a squash-merged branch is never an
# ancestor of develop/main, so `-d` would always refuse. branch_is_done()
# (upstream-gone, or merged-PR for a never-pushed branch) IS the safety gate —
# force-delete runs only after it returns true, so unmerged/unpushed work is
# never removed.
while IFS= read -r b; do
  is_base "$b" && continue
  [ "$b" = "$current_branch" ] && continue
  if printf '%s\n' "$CHECKED_OUT" | grep -qxF "refs/heads/$b"; then
    continue                                            # still checked out
  fi
  if branch_is_done "$b"; then
    if git branch -D "$b" >/dev/null 2>&1; then
      BRANCHES_DELETED+=("$b")
    else
      SKIPPED+=("branch $b: git branch -D failed unexpectedly")
    fi
  elif [ -n "$DONE_SKIP" ]; then
    SKIPPED+=("branch $b: $DONE_SKIP")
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
