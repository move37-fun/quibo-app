---
paths:
  - ".githooks/**"
  - "scripts/git-sync-prune.sh"
  - ".claude/commands/commit-push-pr.md"
  - ".claude/commands/release.md"
  - ".claude/commands/sync.md"
  - ".claude/agents/git-janitor.md"
---

# Branching & Git Workflow

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

The core rule, the flow diagram, and branch naming live in CLAUDE.md's **Branching & Git Workflow** section. This file holds the *why* behind the shape — the GitHub merge-policy configuration, how `develop` and `main` stay in sync under squash-merging, and the local-checkout janitor. Most of the mechanics are encoded in [`/commit-push-pr`](../../.claude/commands/commit-push-pr.md) and [`/release`](../../.claude/commands/release.md) and enforced by the committed `post-merge` hook — you rarely need this detail unless you're changing the workflow itself.

**Merge policy:** the repo is **squash-merge only** — merge-commit and rebase-merge are disabled at the GitHub level (`allow_merge_commit=false`, `allow_rebase_merge=false`). Every PR lands as **one commit** on its target, and GitHub is configured so the squashed commit's **message is the PR title** (`squash_merge_commit_title=PR_TITLE`) and its body is the PR description (`squash_merge_commit_message=PR_BODY`). So the **PR title must be a Conventional Commit** (`feat:`, `fix:`, `chore:`, …) — it *is* the commit message. The remote branch is deleted automatically on merge (`delete_branch_on_merge=true`).

**How `develop` and `main` stay in sync under squash:** squash-merging `develop → main` makes each release **one commit on `main`**, whose parent chain diverges from `develop`'s history. That is expected, not a problem. `develop` is the single source of truth and is **never reset, rebased, or back-merged from `main`**; each release is a squashed **snapshot** of `develop`'s tree onto `main`. Because GitHub diffs *trees* (not commit ancestry), the next release PR's diff is exactly the changes since the last release — so the two stay correctly in sync **without any `main → develop` back-merge** (never do one; it only adds noise).

**Keeping the local checkout tidy:** a committed `post-merge` git hook ([.githooks/post-merge](../../.githooks/post-merge)) runs [scripts/git-sync-prune.sh](../../scripts/git-sync-prune.sh) after any pull that lands on `develop`/`main`. It `fetch --prune`s, fast-forwards local branches to their upstream, and removes worktrees / deletes branches it detects as **done** — never touching unmerged, dirty, locked, or the active worktree. Because a squash-merged branch is never an ancestor of `develop`/`main`, "done" is detected by **remote state**, not ancestry: an upstream that `fetch --prune` removed (GitHub deletes it on squash-merge, since `delete_branch_on_merge=true`), or — for a never-pushed branch — a merged PR reported by `gh`. Deletion uses `git branch -D` **gated by** that remote-state check (the gate is the safety, since `-d` would always refuse a squashed branch). Run it any time with [`/sync`](../../.claude/commands/sync.md), `npm run git:prune`, or via the [git-janitor](../../.claude/agents/git-janitor.md) subagent. **One-time per clone**, enable the hook with `git config core.hooksPath .githooks` (hook paths aren't shared by git).
