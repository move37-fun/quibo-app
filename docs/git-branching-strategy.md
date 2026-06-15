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

**Pre-launch (optional):** `fix/*` or `chore/*` branches **from `prelaunch`** → PR into `prelaunch` → when the launch milestone is done, merge `prelaunch` into `develop` (rebase or merge as your team prefers), then continue the normal `develop` → `main` flow.

1. Create feature branches from `develop`
2. Merge feature branches into `develop` via Pull Request
3. After testing, merge `develop` into `main` via Pull Request
4. Deploy `main` to production

## App version on `develop`

Each merge to `develop` triggers a GitHub Action that bumps the **marketing** semver in `app.json` (and keeps `package.json` `version` in sync). By default the bump is **patch** (`1.0.2` → `1.0.3`).

- **Minor / major** (e.g. `1.1.0` or `2.0.0`): add the GitHub label **`release:minor`** or **`release:major`** to the PR **before** merging into `develop`. (Create these labels once under **Issues → Labels** if they do not exist. If both labels are present, **major** wins.)
- **Release notes / changelog** in `src/lib/release-notes.ts` are **not** updated by the version bump. Add **one entry per new marketing semver** (newest first), in the **same PR to `develop`** that ships the changes. Set `title` to the **next** semver (read `expo.version` on `develop`, then apply patch/minor/major per PR labels—same rules as CI). User-facing bullets in `description`; omit `showOnWeb` to show on the web changelog (default). See [.cursor/rules/release-notes.mdc](../.cursor/rules/release-notes.mdc) and [CLAUDE.md](../CLAUDE.md).

EAS preview builds on `develop` use the version from the repo (`eas.json` `appVersionSource: local`). Native build numbers are still managed by EAS `autoIncrement` on preview/production profiles.

## Setting Up Branch Protection Rules

### Step 1: Change Default Branch to `develop`

1. Go to your repository on GitHub: `https://github.com/gabrielguerin/wandr-app`
2. Navigate to **Settings** → **Branches**
3. Under "Default branch", click **Switch to another branch**
4. Select `develop` and click **Update**
5. Confirm the change

### Step 2: Protect `main` Branch

Still in **Settings** → **Branches**:

1. Click **Add branch protection rule**
2. **Branch name pattern**: enter `main`
   - **Rule name** (optional): `Protect main branch` or `Production Branch Protection`
   - Note: GitHub doesn't require a separate name field, but you can see the rule name in the list
3. Configure the following settings:

   **Required Settings:**
   - ✅ **Require a pull request before merging**
     - Require approvals: `1` (or more if you have a team)
     - Dismiss stale pull request approvals when new commits are pushed
     - Require review from Code Owners (if you have a CODEOWNERS file)
   
   - ✅ **Require status checks to pass before merging**
     - ✅ **Require branches to be up to date before merging**
     - **Status checks that are required:**
       - `CI / lint-and-typecheck` (this will appear after you push the CI workflow)
       - To add: Type the check name in the search box, or wait for it to appear after your first PR
       - **Important**: After pushing the `.github/workflows/ci.yml` file and creating your first PR, GitHub Actions will run and you'll see status checks appear. Then you can come back here and select them.
   
   - ✅ **Require conversation resolution before merging**
   
   - ✅ **Do not allow bypassing the above settings** (or allow only admins)

   **Optional but Recommended:**
   - ✅ **Restrict who can push to matching branches**
   - ✅ **Require linear history** (prevents merge commits)
   - ✅ **Include administrators** (applies rules to admins too)

4. Click **Create** or **Save changes**

### Step 3: (Optional) Protect `develop` Branch

You can also add some protection to `develop`:

1. Click **Add branch protection rule**
2. **Branch name pattern**: enter `develop`
   - **Rule name** (optional): `Protect develop branch` or `Development Branch Protection`
3. Configure:
   - ✅ **Require a pull request before merging**
     - Require approvals: `1`
   - ✅ **Require conversation resolution before merging**
   - ⚠️ **Do NOT require status checks** (for faster development iteration)
   - ⚠️ **Allow administrators to bypass** (for flexibility)

4. Click **Create** or **Save changes**

## Setting Up CI/CD Status Checks

### How CI/CD Status Checks Work

After you push the `.github/workflows/ci.yml` file to your repository:

1. **The workflow will run automatically** on pushes and pull requests to `main` and `develop`
2. **Status checks will appear** in Pull Requests:
   - `CI / lint-and-typecheck` - Runs ESLint and TypeScript type checking
3. **You can then require these checks** in branch protection rules

### Step-by-Step: Adding Status Checks to Branch Protection

1. **First**: Push the CI workflow file to your repository:
   ```bash
   git add .github/workflows/ci.yml
   git commit -m "Add CI workflow for linting and type checking"
   git push origin develop
   ```

2. **Create a test Pull Request** (optional, but helps generate the check):
   - Create a feature branch
   - Make a small change
   - Open a PR to `develop`
   - Watch the GitHub Actions tab - you'll see the workflow run

3. **Go back to Branch Protection**:
   - Settings → Branches → Edit your `main` branch rule
   - Under "Require status checks to pass before merging"
   - Check the box for `CI / lint-and-typecheck`
   - You may need to wait for the workflow to run at least once before it appears

### Available Status Checks

After the CI workflow runs, you'll see these checks available:

- **`CI / lint-and-typecheck`** - Runs ESLint and TypeScript compilation check
  - This ensures code quality and catches type errors before merging

### Adding More Checks Later

If you add more CI jobs (like tests), they'll automatically appear as status checks you can require:
- `CI / test` (if you add a test job)
- `CI / build` (if you add a build job)
- Any custom job names you create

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
2. Get code review approval
3. Merge the PR
4. Delete the feature branch after merging

### Merging Develop to Main (Production Release)

1. Ensure `develop` is tested and stable
2. Create a Pull Request:
   - Base: `main`
   - Compare: `develop`
3. Get approval (required by protection rules)
4. Ensure all CI/CD checks pass
5. Merge the PR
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

- **Never commit directly to `main`** - always use Pull Requests
- Keep feature branches small and focused (one feature per branch)
- Delete feature branches after merging
- Use descriptive commit messages
- Keep `develop` synchronized with `main` regularly

