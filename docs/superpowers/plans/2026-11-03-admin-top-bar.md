# Admin Top Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match the ZIP's `default-layout` floating admin top bar while moving breadcrumbs above page headers and account controls to the right.

**Architecture:** Keep the existing admin shell and theme provider. Extract the current account dropdown from `AppSidebar` into its own component, add a direct mode toggle, and relocate `AdminBreadcrumb` to the content wrapper in `app/admin/layout.tsx`.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind v4, Base UI shadcn, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-03-admin-top-bar-design.md`

## Global Constraints

- Stay on `feature/admin-dashboard-refresh` in its dedicated worktree.
- Keep the breadcrumb above each page's section header and outside the sticky top bar.
- Keep account actions and System theme choice functional; theme switching stays admin-scoped.
- Do not add demo-only controls.

## Review Focus

- Mobile sidebar opens with the top-bar trigger; the account menu remains reachable.
- System theme resolves correctly before the direct light/dark toggle is clicked.
- Account menu keeps profile, verified email, role and sign out.
- Breadcrumbs update on client navigation and scroll with the page content.
- Light/dark choice persists across reloads and never changes marketing pages.

---

### Task 1: Extract account menu and add direct mode toggle

**Files:** `components/admin/AppSidebar.tsx`, `components/admin/AdminAccountMenu.tsx` (new), `components/admin/AdminModeToggle.tsx` (new), focused component tests.

- [ ] Write failing tests for a standalone account menu and direct mode toggle.
- [ ] Run focused tests and confirm failure.
- [ ] Extract the existing dropdown without changing its actions, and implement a toggle using `resolved` and `setTheme` from `useAdminTheme`.
- [ ] Run focused tests and confirm pass.

### Task 2: Update shell layout

**Files:** `app/admin/layout.tsx`, `components/admin/AdminBreadcrumb.tsx`, relevant shell tests.

- [ ] Add a focused test or structural assertion for breadcrumb placement and top-right controls.
- [ ] Run it and confirm failure.
- [ ] Move breadcrumb above `{children}` in the content wrapper and place mode toggle plus account menu at the top-right. Match `default-layout`'s light canvas, floating rounded navbar card, and compact layout.
- [ ] Run focused tests and confirm pass.

### Task 3: Verify and hand off

- [ ] Run tests, lint, typecheck, and build.
- [ ] Verify desktop/mobile controls and theme behavior in the dedicated Edge profile; capture sanitized review screenshots.
- [ ] Commit the scoped change and keep the worktree Fast Refresh server running.
