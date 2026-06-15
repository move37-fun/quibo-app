# Cursor rules

Rules in `.cursor/rules/` give the AI persistent context. They are `.mdc` files with YAML frontmatter.

## How rules are applied

- **Always applied**: `alwaysApply: true` — the rule is included in every conversation.
- **File-pattern (globs)**: `alwaysApply: false` and `globs` — the rule is included when open or relevant files match the glob pattern(s). Use a **YAML list** for multiple patterns (comma-separated strings can fail).

## Frontmatter

Every rule must have:

| Field           | Type    | Description                                      |
|----------------|---------|--------------------------------------------------|
| `description`  | string  | One clear sentence; used for relevance/picker.   |
| `alwaysApply`  | boolean | If `true`, applies to every session.            |
| `globs`        | list    | Optional. File patterns when `alwaysApply: false`. Use list format: `- "path/**/*.ext"`. |

Example for a file-specific rule:

```yaml
---
description: What the rule does in one sentence.
globs:
  - "src/screens/**/*.tsx"
  - "src/app/**/*.tsx"
alwaysApply: false
---
```

## Body structure (recommended)

Use where it fits; not every rule needs every section.

| Section                    | When to use                                                                 |
|---------------------------|-----------------------------------------------------------------------------|
| **H1**                    | Title; sentence case.                                                       |
| **Short intro**           | One line of principle or scope.                                             |
| **What to do**            | Required for behavioral rules; bullet list.                                 |
| **What to avoid**         | When the rule has clear anti-patterns.                                      |
| **When to break the rule**| For legitimate exceptions. Use "When it's unclear" only for debug/diagnostic rules. |
| **Why**                   | Optional rationale.                                                         |
| **Example**               | When a code example clarifies do/don't.                                      |
| **Quick checklist**       | For "when you change X, do Y" rules; 2–4 items.                             |

## Rules index

| File | Purpose | Applied |
|------|---------|--------|
| `claude-md.mdc` | Read and follow CLAUDE.md (project guide). | Always |
| `claude-md-check-and-update.mdc` | Update CLAUDE.md when commands, structure, conventions, or design system change; keep README vs CLAUDE roles distinct. | Always |
| `comment-on-changes.mdc` | Add or update comments when making code changes. | Always |
| `db-documentation-required.mdc` | Require `COMMENT ON TABLE/COLUMN/POLICY` plus doc updates for DB schema/RLS changes. | Always |
| `debug-one-fix-at-a-time.mdc` | One fix at a time, validate, then iterate when fixing faults. | Always |
| `eslint-warnings.mdc` | ESLint errors vs warnings in PRs; fix worthwhile warnings in touched code; narrow disables. | Always |
| `detailed-summarization.mdc` | Be very detailed when summarizing; do not miss important details. | Always |
| `dont-be-helpful-be-better.mdc` | Prefer correct and precise over merely helpful. | Always |
| `fix-at-cause.mdc` | Fix issues at the cause, not the symptom. | Always |
| `help-articles-sync.mdc` | When changing features documented in Help, update help articles and locales. | Always |
| `karpathy-guidelines.mdc` | Behavioral guidelines to reduce LLM coding mistakes (think first, simplicity, surgical diffs, verifiable goals). | Always |
| `naming-conventions.mdc` | Naming for screens, database, and app structure. | `src/screens/**/*.tsx`, `src/app/**/*.tsx` |
| `prefer-src-components.mdc` | Prefer existing components from `src/components/` when building or changing UI. | Always |
| `readme-check-and-update.mdc` | Check the README and update it when changes affect setup, features, or usage. | Always |
| `supabase-two-projects-migrations.mdc` | Run migrations on test first, then prod (two Supabase projects). | `supabase/migrations/**/*.sql` |
| `testing.mdc` | When and how to update Jest tests; run tests before merging. | Always |
| `typescript-react-native-expo.mdc` | Expert guidance for TypeScript, React Native, Expo, and Mobile UI. | Always |
| `use-design-tokens.mdc` | Use M3 design tokens for colors, spacing, typography, and components. | Always |
| `app-version-develop.mdc` | CI bumps app semver on merge to `develop`; use `release:minor` / `release:major` on PRs for non-patch. | `app.json`, `package.json`, `.github/workflows/**/*.yml` |
| `release-notes.mdc` | One release note row per marketing semver; when and how to edit `release-notes.ts`; web default. | `src/lib/release-notes.ts`, `src/components/landing/ChangelogContent.tsx` |

See [CLAUDE.md](../CLAUDE.md) for project overview and how these rules fit in.
