---
description: Run the repo's pre-PR gauntlet (rebase develop, tests, typecheck, build, Cloudflare preview when needed)
allowed-tools: Bash(git fetch:*), Bash(git rebase:*), Bash(git status:*), Bash(git diff:*), Bash(git merge-base:*), Bash(npm test:*), Bash(npm run typecheck:*), Bash(npm run build:*), Bash(npm run preview:*), Read
---

# /pre-pr — pre-PR gauntlet

Run the checks `CLAUDE.md` ("Before a PR") requires, in order. **Report a clear pass/fail
summary. Do NOT push if anything fails** — stop and report instead.

## Step 1 — Rebase on latest develop

```
git fetch origin
git rebase origin/develop
```

If there are conflicts, **resolve them locally** (never leave conflict markers for the merge).
If you cannot resolve a conflict confidently, stop and report it to the user rather than guessing.

## Step 2 — Decide which checks apply

Look at what this branch changed vs `develop`:

```
git diff --name-only origin/develop...HEAD
```

- Any code change (`.ts` / `.tsx`, config, tests) → run the core checks (Step 3).
- If any **Cloudflare-runtime** file changed — `wrangler.jsonc`, `open-next.config.ts`,
  `next.config.ts`, anything under `app/api/`, or other server code (per CLAUDE.md, "anything that
  affects the Cloudflare runtime: bindings, config, server code") → also run the worker preview
  (Step 4).
- A docs/config-only change (CLAUDE.md, README, `.claude/`, `.cursor/`, `.gitignore`) may need none
  of these; say so explicitly in the summary rather than skipping silently.

## Step 3 — Core checks

```
npm test
npm run typecheck
npm run build
```

All three must pass — tests green, `tsc --noEmit` clean, build succeeds.

## Step 4 — Cloudflare preview (only if a runtime file changed)

```
npm run preview
```

Must build and boot the worker on the Cloudflare runtime without error.

## Step 5 — Summary

Print a pass/fail line per check that ran and an overall verdict:

- **All green** → tell the user it's safe to push / open the PR (but do not push automatically
  unless they asked).
- **Any failure** → report the failing check with its output and **do not push**. Offer to fix.
