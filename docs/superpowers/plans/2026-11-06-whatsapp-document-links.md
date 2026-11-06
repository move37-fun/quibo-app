# WhatsApp Document Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make future inbound Meta WhatsApp documents openable from both admin message views, with durable private storage and audited new-tab access.

**Architecture:** The verified webhook records the provider media ID, copies the bytes into a private Supabase bucket, and marks the message ready only after storage succeeds. The admin file URL route resolves a message ID to that object and mints an audited signed URL. Both admin views project the same file state into `ChatThread`.

**Tech Stack:** Next.js 16, TypeScript, Cloudflare Workers, Meta Graph API, Supabase Postgres/Storage, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-06-whatsapp-document-links-design.md`

## Global Constraints

- Only future inbound Meta `document` messages; do not backfill old rows or change text, SMS, other media, consent, or reply-window behavior.
- New bucket is private and service-role only. Never expose a Meta token, raw media URL, or public storage URL.
- Admin opens require the existing role gate, fail-closed audit, a 60-second signed URL, and a canonical message-ID lookup. The new bucket must not be accepted through the client-supplied `{ bucket, path }` mode.
- An unmatched sender can still have an openable document. A failed copy leaves a visible, non-clickable message and a safe diagnostic.
- Use a 15 MiB ingestion limit for this first release, matching the existing private `contact-documents` bucket. Clearly show larger files as unavailable; do not buffer a file beyond this limit in Worker memory.
- Leave unrelated workspace edits alone. Apply the additive migration before deploying the Worker.

## Review Focus

1. A document webhook with no `filename` still gets a useful link label once stored (Task 4).
2. Duplicate/concurrent delivery after a partial upload never creates a second message or points at a different object (Task 2).
3. A Meta download redirect, wrong MIME/size, or failed upload never exposes an unverified link (Tasks 1–2).
4. A staff file-open request for an SMS, outbound, historic, or pending row cannot mint a URL (Task 3).
5. A document from a number with no lead can be opened and audited with a null lead ID (Tasks 2–3).

---

### Task 1: Private bucket and bounded Meta media transfer

**Files:**
- Create: `supabase/migrations/20261106120000_whatsapp_document_media.sql`
- Create: `lib/whatsapp/meta-media.ts`
- Test: `lib/whatsapp/meta-media.test.ts`

**Interfaces:**
- Produces `copyMetaDocument(client, { mediaId, messageId, claimedMimeType }): Promise<{ storagePath: string; mimeType: string } | { unavailable: true; reason: "too_large" | "unsupported" }>`; transient fetch/storage failures throw.
- `messageId` is the canonical `whatsapp_messages.id` UUID. Object path is `messages/${messageId}` in `whatsapp-documents`.

- [ ] **Step 1: Write failing transfer tests.** Assert a successful metadata lookup and authenticated download create the one expected private object; a redirect is not followed; a size over 15 MiB is `too_large`; mismatched content type is `unsupported`; download/upload failure throws without logging tokens or document contents.
- [ ] **Step 2: Run `npx vitest run lib/whatsapp/meta-media.test.ts`; confirm the new tests fail.**
- [ ] **Step 3: Add migration and `copyMetaDocument` implementation.** Add nullable `media_id`, `media_filename`, `media_mime_type`, `media_storage_path`, and `media_state` (`pending | ready | unavailable`) columns to `whatsapp_messages`; create a private `whatsapp-documents` bucket with a 15 MiB limit and no storage policies. Use `META_WHATSAPP_GRAPH_VERSION` and `META_WHATSAPP_ACCESS_TOKEN`; allow only Meta's expected media host for the authenticated second fetch; use manual redirects and a bounded stream. Deterministic path and idempotent upload make retries safe.
- [ ] **Step 4: Run `npx vitest run lib/whatsapp/meta-media.test.ts`; confirm pass.**
- [ ] **Step 5: Commit only this task's three files.**

### Task 2: Persist future documents through the webhook

**Files:**
- Modify: `app/api/meta/whatsapp/route.ts`
- Test: `app/api/meta/whatsapp/route.test.ts`

**Interfaces:**
- Consumes `copyMetaDocument` from Task 1.
- Produces `whatsapp_messages.media_state = 'ready'` plus `media_storage_path` only after the private copy exists; `unavailable` has no path.

- [ ] **Step 1: Write failing signed-webhook tests.** Assert `document.id`/filename are retained; a ready row is created for an unmatched lead; duplicate and partial-retry deliveries use one row and path; permanent over-limit and missing media ID remain visible as unavailable; transient transfer failure returns 500 with a retryable row; text/STOP behavior remains intact.
- [ ] **Step 2: Run `npx vitest run app/api/meta/whatsapp/route.test.ts`; confirm the new tests fail.**
- [ ] **Step 3: Extend the Zod message schema and webhook state transition.** Insert the pending message before transfer, resolve its canonical UUID, call `copyMetaDocument`, then update media fields and `status` together. A received-ready duplicate exits early; an incomplete document is retryable. Never treat the filename or MIME supplied by the webhook as a trusted storage path or download URL.
- [ ] **Step 4: Run `npx vitest run app/api/meta/whatsapp/route.test.ts`; confirm pass.**
- [ ] **Step 5: Commit only this task's route and test.**

### Task 3: Resolve and audit document opens by message ID

**Files:**
- Modify: `app/api/admin/file-url/route.ts`
- Modify: `lib/admin/files.ts`
- Test: `app/api/admin/file-url/route.test.ts`

**Interfaces:**
- Produces `POST /api/admin/file-url` body `{ messageId: string }`, returning `{ url }` only for a ready inbound Meta WhatsApp document.
- Existing `{ documentId }` and `{ bucket, path }` bodies keep their behavior; `whatsapp-documents` is rejected in the latter mode.

- [ ] **Step 1: Write failing route tests.** Assert ready message opens with a signed URL and `file_opened` audit (including null `leadId` for unmatched senders); non-admin, outbound/SMS/historic/pending/unavailable rows fail; audit failure returns 503 without URL; arbitrary `whatsapp-documents` paths fail.
- [ ] **Step 2: Run `npx vitest run app/api/admin/file-url/route.test.ts`; confirm the new tests fail.**
- [ ] **Step 3: Add canonical message lookup and bucket-specific signing.** Select only the fields needed for eligibility, derive `leadId` from the row, and keep mint → audit → disclose ordering. Do not add `whatsapp-documents` to `ADMIN_BUCKETS`.
- [ ] **Step 4: Run `npx vitest run app/api/admin/file-url/route.test.ts`; confirm pass.**
- [ ] **Step 5: Commit only this task's route, helper, and test.**

### Task 4: Show file links in both admin threads

**Files:**
- Modify: `lib/whatsapp/conversations.ts`, `lib/whatsapp/thread.ts`, `lib/admin/lead-detail.ts`
- Modify: `app/admin/whatsapp/page.tsx`, `app/admin/leads/[id]/page.tsx`
- Modify: `components/admin/FileLink.tsx`, `components/admin/ChatThread.tsx`
- Test: `components/admin/ChatThread.test.tsx`, `components/admin/FileLink.test.tsx`

**Interfaces:**
- `WaMessage`/`ChatMessage` gain nullable `media_state` and `media_filename`; the server sends no storage path to the browser.
- `FileLink` gains `messageId?: string` and sends `{ messageId }` when present.

- [ ] **Step 1: Write failing component tests.** Assert a ready document displays its filename as an accessible new-tab opener, missing filename displays `Open document`, pending/unavailable/historic documents have no opener, and `FileLink` posts only `{ messageId }` for this case.
- [ ] **Step 2: Run `npx vitest run components/admin/ChatThread.test.tsx components/admin/FileLink.test.tsx`; confirm the new tests fail.**
- [ ] **Step 3: Project media state/name through both server reads and render the link.** In the lead-detail path use the same projection when it falls back to lead-scoped messages. Preserve plain message bodies for other message types and all existing composer behavior.
- [ ] **Step 4: Run the two component suites and relevant conversation/lead-detail suites; confirm pass.**
- [ ] **Step 5: Commit only this task's source and test files.**

### Task 5: End-to-end verification and handoff

**Files:**
- Modify: `.claude/rules/admin-dashboard.md` and `docs/deployment.md` only where the shipped behavior or rollout instructions require updates.

- [ ] **Step 1: Run `npm test`, `npm run typecheck`, `npm run build`, and `npm run preview`; confirm all pass.**
- [ ] **Step 2: In the dedicated Edge testing profile, verify a synthetic ready document opens in a new tab from the admin inbox and lead detail at desktop/mobile widths; capture both widths to a visible review folder.** If production credentials or media are unavailable locally, use a synthetic private test object and state exactly which live Meta checks remain.
- [ ] **Step 3: Review the diff for credentials, private URLs, unrelated edits, and migration-first rollout; update the two docs and commit any needed changes.**
- [ ] **Step 4: Report test results, screenshots with visible absolute paths, and any remaining production deployment or live-media verification steps.**
