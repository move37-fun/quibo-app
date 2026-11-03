# Admin Sidebar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adapt Quibo's admin sidebar to the ZIP's `default-layout` visual and interaction patterns.

**Architecture:** Keep `AppSidebar` and `lib/admin/nav.ts` as the navigation source. Apply template classes to group labels and active states, replace the Records conditional submenu with animated `Collapsible`, and use a Base UI dropdown flyout for Records in collapsed desktop mode.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind v4, Base UI shadcn, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-03-admin-sidebar-design.md`

## Global Constraints

- Keep Quibo's groups, labels, destinations, WhatsApp count and account-menu placement.
- Preserve mobile off-canvas behavior and keyboard navigation.
- Follow the ZIP's `default-layout` only.

## Review Focus

- Active main item uses a filled state; active Records leaf remains visible on navigation.
- Manual Records collapse persists until route navigation, when the active route opens it.
- Collapsed desktop Records opens a keyboard-reachable right-side flyout.
- Mobile Records still expands inline.
- WhatsApp count and accessible tooltip survive the visual change.

---

### Task 1: Template visual treatment

**Files:** `components/admin/AppSidebar.tsx`, `components/admin/AppSidebar.test.tsx` (new or existing).

- [ ] Add a failing test for the active item and Quibo's group/badge content.
- [ ] Apply uppercase group labels, `gap-1` nav spacing, reference logo rhythm, and filled active styles using semantic tokens.
- [ ] Run focused tests until green.

### Task 2: Records interactions

**Files:** `components/admin/AppSidebar.tsx`, `components/admin/AppSidebar.test.tsx`.

- [ ] Add failing tests for inline Records expansion and collapsed flyout availability.
- [ ] Use `Collapsible` for animated inline expansion, preserving route-driven state and manual override.
- [ ] Render a right-side dropdown flyout for icon-collapsed desktop, with existing text-only Records destinations. Make hidden collapsed group labels pointer-inert so they cannot block the flyout trigger.
- [ ] Run focused tests until green.

### Task 3: Verify and hand off

- [ ] Run focused and full tests, lint, typecheck, and build.
- [ ] Verify expanded/collapsed desktop and mobile sidebar in Edge; capture synthetic screenshots.
- [ ] Commit the change and keep the Fast Refresh server running.
