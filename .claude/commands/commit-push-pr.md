---
description: Commit, push, and open a squash-ready PR into develop, running the pre-PR checks first. Branches off develop when on a protected branch; never commits or pushes to develop/main directly.
argument-hint: "[conventional-commit summary, e.g. \"feat(file-help): box-by-box assist\"]"
allowed-tools: Bash, Read, Grep, Glob
---

# /commit-push-pr — ship the current change

You are shipping the work in the current checkout as a pull request into `develop`,
following the Branching & Git Workflow rules in [CLAUDE.md](../../CLAUDE.md). `develop`
and `main` are **protected, integration-only** branches: they change **only** via a
merged PR, never a direct commit or push. This command commits on a feature branch,
pushes it, and opens the PR — it must **never** commit on, push to, or force-push
`develop`/`main`.

The repo is **squash-merge only** (`allow_merge_commit: false`, `allow_squash_merge: true`,
`squash_merge_commit_title = PR_TITLE`). So the **PR title becomes the single squashed
commit** landed on `develop` — the PR title MUST be a valid Conventional Commit.

Optional argument `$ARGUMENTS`: the Conventional Commit summary to use for the commit and
the PR title (e.g. `feat(file-help): box-by-box SA103S assist`).

## Steps

1. **Detect the current branch.**
   - `git rev-parse --abbrev-ref HEAD`.

2. **Decide the Conventional Commit** (`type(scope): summary`).
   - Use `$ARGUMENTS` verbatim if given. Otherwise compose one from `git status --short`
     and `git diff` (staged + unstaged).
   - Valid types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`, `build`,
     `ci`, `style`. This same string is both the commit subject and the PR title.

3. **Ensure you are on a feature branch, off `develop`.**
   - If the current branch is **`develop`** or **`main`** (protected — never commit here):
     branch off `develop`. If currently on `main`, `git switch develop` first (working-tree
     changes follow you), then create the branch. If on `develop`, create it directly:
     - `git switch -c <prefix>/<kebab-summary>`, where `<prefix>` maps from the commit type:
       `feat` → `feature/`, `fix` → `fix/`, `docs` → `docs/`, everything else → `chore/`
       (only `feature|fix|docs|chore` prefixes are sanctioned by CLAUDE.md's Naming section),
       and `<kebab-summary>` is the summary kebab-cased.
   - If already on a valid working branch, keep it — do not create a new one.

4. **Run the pre-PR checks (the gate).** Run all three; require each to pass. Abort on the
   first failure, showing its output — do **not** commit, push, or open a PR when red.
   (If a `/pre-pr` command is later added, invoke that instead of these three.)
   - `npm test`
   - `npm run typecheck`
   - `npm run build`

5. **Commit** on the feature branch.
   - `git add -A` (or stage the intended files), then `git commit` with the Conventional
     Commit from step 2 as the subject, an optional body explaining the change, ending with:
     ```
     Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>
     ```

6. **Push** the feature branch.
   - `git push -u origin <branch>`. Never push `develop`/`main`; never force-push.

7. **Open the PR into `develop`** (never merge it yourself), **ready for review**:
   ```bash
   gh pr create --base develop --head <branch> \
     --title "<Conventional-Commit from step 2>" \
     --body "<what changed and why; include \$ARGUMENTS context if given>"
   ```
   - The `--title` MUST be the Conventional Commit — under squash-merge it becomes the
     commit landed on `develop`.
   - If a PR for this branch is already open, report its URL instead of opening a duplicate.

8. **Report** the PR URL.

## Never

- Never commit on, `git push origin develop`/`git push origin main`, or `git merge`/`--ff`
  locally onto `develop`/`main`. The only writes this command makes are on the feature
  branch plus opening (not merging) a PR.
- Never force-push.
- Never commit, push, or open the PR when the pre-PR checks are red — stop and report.
