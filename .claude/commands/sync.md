---
description: Sync the local checkout with the remote on demand — fetch+prune, fast-forward tracking branches, delete/report done branches. Manual counterpart to the post-merge hook; never force-pushes or rewrites history.
allowed-tools: Bash(npm run git:prune:*), Bash(git status:*), Bash(git branch:*), Read
---

# /sync — bring the local checkout up to date with the remote

Run the repo's git-sync-prune script on demand — the **same script** the automatic
[`post-merge` hook](../../.githooks/post-merge) fires after a pull lands on `develop`/`main`.
Use this to tidy mid-session instead of waiting for a merge to trigger the hook. It follows
the Branching & Git Workflow rules in [CLAUDE.md](../../CLAUDE.md) and **never** pushes,
force-pushes, rewrites history, or hard-resets.

## What it does (via [scripts/git-sync-prune.sh](../../scripts/git-sync-prune.sh))

1. `git fetch --all --prune` — refresh remotes and drop deleted remote-tracking refs.
2. **Fast-forward** every local branch that cleanly tracks its upstream (`--ff-only` for the
   current branch; `update-ref` for the rest). A **diverged** branch (behind but not
   fast-forwardable) is **reported and left untouched** — never force-updated.
3. Remove clean **worktrees** whose branch is *done*, and delete *done* local branches.
   Under squash-merge, "done" is detected by **remote state** (upstream `[gone]` after
   prune, or a merged PR reported by `gh`) — not ancestry. `git branch -D` runs **only**
   after that gate passes, so unmerged / unpushed / dirty / locked / checked-out branches
   are always kept.

## Step 1 — Run it

```
npm run git:prune
```

## Step 2 — Summarize

Relay the script's summary to the user, grouped:

- **Fast-forwarded** — `<branch> → <upstream>`.
- **Diverged (left as-is)** — behind upstream but not fast-forwardable; rebase/merge
  manually. **Reported, never forced.**
- **Deleted / worktrees removed** — done branches cleaned up (may be none).
- **Skipped** — dirty / locked / checked-out / unconfirmable branches, with the reason.

If nothing changed, say the checkout was already tidy.

## Safety

Never force-pushes, rewrites history, or hard-resets. A dirty or diverged branch is
reported and left untouched — the script stops rather than acting on it. The only deletion
is `git branch -D` on branches proven *done* by remote state (merged + upstream gone), never
on in-flight work.
