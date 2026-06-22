# Git Branching Strategy

## Branch Structure

- **`main`** - Production-ready code (always deployable)
- **`develop`** - Development/integration branch (default for development)
- **`prelaunch`** - Long-running branch for fixes and polish **before** a public launch. Create it from `develop`, open fix/improvement branches **from `prelaunch`**, merge back via PR, then merge `prelaunch` → `develop` (and eventually `main`) when ready to ship.
- **`feature/*`** - Feature branches (e.g., `feature/user-authentication`)

## Workflow

```
Feature Branch → Develop → Main (Production)
```

**Pre-launch (optional):** `fix/*` or `chore/*` branches **from `prelaunch`** → PR into `prelaunch` → when the launch milestone is done, merge `prelaunch` into `develop` with a **merge commit**, then continue the normal `develop` → `main` flow.

1. Create feature branches from `develop`
2. Merge feature branches into `develop` via Pull Request
3. After testing, merge `develop` into `main` via Pull Request
4. Deploy `main` to production

**Stacked branches (optional):** For large features, use `feature/<name>/<slice>` → PR → `feature/<name>` → PR → `develop`. Merge commits preserve that structure; no ruleset is needed on `feature/*` branches.

## Merge policy

All pull requests **into `develop` and `main`** use **merge commit only** (no squash merge, no rebase merge).

| Topic | Policy |
|-------|--------|
| Allowed merge methods | **Merge commit** only |
| Require linear history | **Off** — incompatible with merge commits |
| Rationale | Preserves PR and integration history for `feature → develop → main`; each `develop → main` promotion is one merge commit |
| Habit | Always click **Create a merge commit**; never squash a `develop → main` PR |
| Ruleset setting | Under **Require a pull request before merging** → **Allowed merge methods** → merge commit only |

## App version on `develop`

Each merge to `develop` triggers a GitHub Action that bumps the **marketing** semver in `app.json` (and keeps `package.json` `version` in sync). By default the bump is **patch** (`1.0.2` → `1.0.3`).

- **Minor / major** (e.g. `1.1.0` or `2.0.0`): add the GitHub label **`release:minor`** or **`release:major`** to the PR **before** merging into `develop`. (Create these labels once under **Issues → Labels** if they do not exist. If both labels are present, **major** wins.)
- **Release notes / changelog** in `src/lib/release-notes.ts` are **not** updated by the version bump. Add **one entry per new marketing semver** (newest first), in the **same PR to `develop`** that ships the changes. Set `title` to the **next** semver (read `expo.version` on `develop`, then apply patch/minor/major per PR labels—same rules as CI). User-facing bullets in `description`; omit `showOnWeb` to show on the web changelog (default). See [.cursor/rules/release-notes.mdc](../.cursor/rules/release-notes.mdc) and [CLAUDE.md](../CLAUDE.md).

EAS preview builds on `develop` use the version from the repo (`eas.json` `appVersionSource: local`). Native build numbers are still managed by EAS `autoIncrement` on preview/production profiles.

## GitHub Rulesets (branch protection)

Use **Settings → Rules → Rulesets** (recommended). Classic **Settings → Branches** branch protection rules are equivalent but deprecated.

Repository: `https://github.com/move37-fun/quibo-app`

### Prerequisites

- **Default branch** is `develop` (**Settings → General → Default branch**).
- At least **one PR** has run CI so status check names appear in the ruleset dropdown.
- **GitHub secrets** for CI are configured (see [supabase-environments.md](supabase-environments.md) — `SUPABASE_ACCESS_TOKEN`, `SUPABASE_LIVE_PROJECT_REF`, test project secrets).

### Ruleset: `Protect main`

**Settings → Rules → Rulesets → New branch ruleset**

| Field | Value |
|-------|--------|
| Ruleset name | `Protect main` |
| Enforcement | Active |
| Target branches | Include by pattern → `main` |
| Bypass list | Empty |

**Rules:**

- **Restrict deletions** — on
- **Require a pull request before merging** — on
  - Required approvals: **1** (or more for a team)
  - Dismiss stale pull request approvals when new commits are pushed
  - Require approval of the most recent reviewable push — on (recommended)
  - Require conversation resolution before merging — on
  - **Allowed merge methods** — **Merge commit** only
- **Require status checks to pass** — on; **Require branches to be up to date before merging** — on (see [Required CI status checks](#required-ci-status-checks))
- **Block force pushes** — on
- **Require linear history** — **off**

### Ruleset: `Protect develop`

| Field | Value |
|-------|--------|
| Ruleset name | `Protect develop` |
| Enforcement | Active |
| Target branches | Include by pattern → `develop` |
| Bypass list | **Repository admin** (for version-bump automation — see [Version bump on protected `develop`](#version-bump-on-protected-develop)) |

**Rules:** Same as `Protect main`, except:

- Required approvals: **0** (solo) or **1** (team)
- Bypass list includes **Repository admin**

**Require linear history** — **off** on both rulesets.

## Required CI status checks

CI runs on pushes and pull requests to `develop` and `main` ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)). After at least one PR has run, require these checks in **both** rulesets (names must match exactly):

| Require | Status check name |
|---------|-------------------|
| Yes | `CI / Patch integrity` |
| Yes | `CI / Lint and Type Check` |
| Yes | `CI / Test` |
| Yes | `CI / Migration hygiene` |
| Yes | `CI / Supabase types up to date` |
| No | `CI / Deploy migrations (test)` — runs after merge on push to `develop` |
| No | `CI / Deploy migrations (live)` — runs after merge on push to `main` |
| No | `Version bump (develop) / Bump app version` — post-merge only |

To add checks: open a test PR, wait for CI to finish, then edit the ruleset and select each check from the dropdown.

## Version bump on protected `develop`

[`.github/workflows/version-bump.yml`](../.github/workflows/version-bump.yml) pushes directly to `develop` after each feature merge (`chore: bump version to …`). With **Require a pull request before merging** enabled, that push is blocked unless the pusher is a **Ruleset bypass actor**.

**`github-actions[bot]` cannot be added to the Ruleset bypass list.** Do not search for “GitHub Actions” in the bypass UI. Bypass actors are repository roles, teams, GitHub Apps, or Dependabot only.

### Standard approach (this repo)

1. **Bypass list** on the `develop` ruleset: **Repository admin**.
2. Create a **fine-grained PAT** (repository admin account) with **Contents: Read and write** on this repo only.
3. Add repo secret **`VERSION_BUMP_PAT`** with that token.
4. Update `version-bump.yml` to use `VERSION_BUMP_PAT` for `actions/checkout` (`token:`) and `git push` so pushes authenticate as the admin bypass actor.

**Follow-up:** The workflow still uses `GITHUB_TOKEN` until a separate PR wires `VERSION_BUMP_PAT`. This doc describes the intended setup.

**Settings → Actions → General:** Keep **Allow GitHub Actions to create and approve pull requests** **disabled** (security best practice).

**Alternatives (not the default):** A dedicated GitHub App on the bypass list, or changing the workflow to open an auto-merge PR instead of pushing directly.

## Daily Workflow

### Creating a Feature Branch

```bash
# Make sure you're on develop and up to date
git checkout develop
git pull origin develop

# Create and switch to new feature branch
git checkout -b feature/your-feature-name

# Make your changes, commit, and push
git add .
git commit -m "Add feature: your feature description"
git push -u origin feature/your-feature-name
```

### Merging Feature to Develop

1. Create a Pull Request on GitHub:
   - Base: `develop`
   - Compare: `feature/your-feature-name`
2. Get code review approval (if required by your ruleset)
3. Merge the PR with **Create a merge commit** (only allowed method)
4. Delete the feature branch after merging

### Merging Develop to Main (Production Release)

1. Ensure `develop` is tested and stable
2. Create a Pull Request:
   - Base: `main`
   - Compare: `develop`
3. Get approval (required by protection rules)
4. Ensure all CI checks pass
5. Merge the PR with **Create a merge commit** — do not squash
6. Tag the release:
   ```bash
   git checkout main
   git pull origin main
   git tag -a v1.0.0 -m "Release version 1.0.0"
   git push origin v1.0.0
   ```

## Quick Reference Commands

```bash
# Switch to develop
git checkout develop
git pull origin develop

# Create feature branch
git checkout -b feature/feature-name

# Push feature branch
git push -u origin feature/feature-name

# After PR merge, clean up local branches
git checkout develop
git pull origin develop
git branch -d feature/feature-name  # Delete local branch
```

## Notes

- **Never commit directly to `main`** — always use pull requests
- **Merge commit only** on PRs into `develop` and `main` (see [Merge policy](#merge-policy))
- Keep feature branches small and focused (one feature per branch)
- Delete feature branches after merging
- Use descriptive commit messages
- Promote `develop` → `main` when preview/test builds look good; merge back `main` → `develop` if hotfixes land on `main` only
