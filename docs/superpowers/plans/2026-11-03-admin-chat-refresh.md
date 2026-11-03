# Admin Chat Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the admin inbox's frame, entry motion, header, channel default, and composer close to the supplied chat reference.

**Architecture:** Keep the server-rendered inbox and existing `ChatThread` send logic. Adjust the inbox pane transitions, fold the mobile back control into the thread header, and restyle the composer with existing shadcn controls.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind v4, Base UI shadcn, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-03-admin-chat-refresh-design.md`

## Global Constraints

- Work in a dedicated reusable admin-dashboard branch and worktree.
- Preserve URL selection, Back behavior, send confirmation, channel and template rules.
- Respect reduced motion and keyboard accessibility.
- Do not add demo-only actions without working backend support.

## Review Focus

- Opening a thread on mobile shows one header and the back icon returns to the list.
- Switching desktop conversations animates entry without hiding or blocking controls.
- A closed WhatsApp window still starts on WhatsApp and offers templates.
- SMS remains selectable and its configured state still governs sending.
- Reduced-motion users get immediate navigation without a sliding transition.

---

### Task 1: Isolated worktree and inbox frame

**Files:** `app/admin/whatsapp/page.tsx`, `docs/superpowers/specs/2026-11-03-admin-chat-refresh-design.md`, `docs/superpowers/plans/2026-11-03-admin-chat-refresh.md`

- [ ] Create the admin-dashboard branch and worktree, carrying the approved spec and plan into it.
- [ ] Remove the outer shadow and implement the mobile pane slide, plus a subtle desktop thread entry animation, with reduced-motion handling.
- [ ] Verify the mobile URL-selected and bare inbox states manually.

### Task 2: One thread header and channel default

**Files:** `components/admin/ChatThread.tsx`, `components/admin/ChatThread.test.tsx`, `app/admin/whatsapp/page.tsx`

- [ ] Add focused tests: back icon is present for mobile thread, no duplicate back bar, WhatsApp selected with a closed window.
- [ ] Run focused tests and verify the new expectations fail.
- [ ] Move the back link into `ChatThreadHeader`, retain identity/status/lead/dismiss controls, and default channel state to WhatsApp.
- [ ] Run focused tests and verify they pass.

### Task 3: Composer and verification

**Files:** `components/admin/ChatThread.tsx`, `components/admin/ChatThread.test.tsx`

- [ ] Add focused tests for composer visibility and preserved confirmation/channel behavior where existing coverage is insufficient.
- [ ] Restyle the textarea and send area toward the reference's borderless input and compact toolbar while retaining working controls.
- [ ] Run focused tests, lint, typecheck, build, and runtime preview if the changed page requires it.
- [ ] Start the worktree dev server, verify desktop/mobile in the Edge test profile, and capture screenshots for review.
