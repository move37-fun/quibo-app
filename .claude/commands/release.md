---
description: Promote develop → main by opening the release PR, after verifying develop is green. Never pushes or commits to develop/main directly.
argument-hint: "[optional release note]"
allowed-tools: Bash, Read, Grep, Glob
---

# /release — promote `develop` → `main`

You are cutting a **release PR** that promotes `develop` to `main`, following the
Branching & Git Workflow rules in [CLAUDE.md](../../CLAUDE.md). `main` reflects production
and changes **only** via a merged PR. This command opens that PR — it must **never** push,
commit, fast-forward, or otherwise write to `develop` or `main` directly.

Optional argument `$ARGUMENTS`: a short human summary to include in the PR body.

## Steps

1. **Sync and confirm state.**
   - `git fetch origin --prune`.
   - Confirm the local checkout is clean (`git status --short` empty). If there are
     uncommitted changes, **stop** and report — do not stash or discard.
   - Confirm `develop` is up to date with `origin/develop` (`git rev-list --left-right --count origin/develop...develop`). If local `develop` is behind, fast-forward it with `git switch develop && git pull --ff-only`; if it has commits **not** on origin, stop and report (they belong in a feature PR, not a direct push).

2. **Verify `develop` is green.** Run all three and require each to pass before continuing.
   Abort on the first failure, showing the output:
   - `npm test`
   - `npm run typecheck`
   - `npm run build`

3. **Show the diff summary and confirm with the user.**
   - List the merge commits / PRs on `develop` that are not yet on `main`:
     `git log --first-parent --oneline origin/main..origin/develop`.
   - Summarise `git diff --stat origin/main..origin/develop`.
   - **Ask the user to confirm** before opening the PR. Do not proceed without an explicit yes.

4. **Open the release PR** (never merge it yourself):
   ```bash
   gh pr create --base main --head develop \
     --title "release: develop → main" \
     --body "<summary of merged PRs since the last release; include \$ARGUMENTS if given>"
   ```
   - If a `develop → main` PR is already open, report its URL instead of opening a duplicate.
   - Build the body from step 3's `--first-parent` log (one bullet per merged PR) plus any
     `$ARGUMENTS` note.

5. **Report** the PR URL and remind the user that merging it (via the GitHub UI or
   `gh pr merge --merge`, i.e. a `--no-ff` merge commit) is what performs the promotion.
   Note that merging into `main` triggers the production deploy (`deploy.yml`) with no
   approval gate — so merge only when ready to ship.

## Never

- Never `git push origin develop` / `git push origin main`, never commit on either branch,
  never `git merge`/`--ff` locally onto them. The only mutation this command makes is opening
  (not merging) a PR via `gh`.
