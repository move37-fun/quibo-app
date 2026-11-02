# WhatsApp Link Click Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a separate recorded-click status for every new outbound WhatsApp message containing a Quibo link, including automated and staff sends.

**Architecture:** The WhatsApp send boundary replaces same-origin Quibo URLs with opaque first-party `/go/<id>` URLs after storing a mapping. The redirect records eligible visits and forwards to the original destination. Message history joins click timestamps by a preassigned message UUID; provider delivery/read status remains independent.

**Tech Stack:** Next.js 16 App Router, TypeScript, Supabase PostgreSQL, Vitest, Cloudflare Workers, Meta Cloud API, Twilio.

**Spec:** `docs/superpowers/specs/2026-10-30-whatsapp-link-click-tracking-design.md`

## Global Constraints

- Production tracked origin is exactly `https://quibo.co.uk`; staging is exactly `https://staging.quibo.co.uk`. Track both public and private paths, excluding `/go` itself.
- The original destination may contain a 90-day case credential. Keep it in a service-role-only mapping and redirect `Location`; never copy it into analytics, audit metadata, click logs, or staff status fields.
- Tracking applies to outbound WhatsApp only. SMS, inbound messages, foreign hosts, old messages, and messages without Quibo URLs are unchanged.
- If mapping creation fails, do not send an unusable tracked URL. If message-history persistence fails after provider acceptance, the link still resolves.
- No interstitial or optional analytics cookie. Staff wording is **Click recorded**, **No click recorded**, or **Not tracked**; delivery/read status stays separate.
- Do not introduce a Meta Pixel event on credential routes. Add `/go` to the analytics-only credential route suppression list because its URL is an access credential.

## Review Focus

- Punctuation next to a URL must remain in the message and must not enter the redirect destination (Task 2 test).
- A URL with a lookalike host, userinfo, non-HTTPS scheme, or `/go` path must not be rewritten or accepted as an open redirect (Tasks 2–3 tests).
- A provider-accepted send followed by a message insert failure must still leave a working redirect and an audit correlation (Task 4 test).
- A preview fetch must leave **No click recorded** while a later normal browser visit changes only that message to **Click recorded** (Tasks 3 and 5 tests).
- A resend to the same private destination must receive an independent click status (Tasks 2 and 5 tests).

---

### Task 1: Mapping schema and approved design status

**Files:**
- Create: `supabase/migrations/20261030120000_whatsapp_tracked_links.sql`
- Modify: `docs/superpowers/specs/2026-10-30-whatsapp-link-click-tracking-design.md`
- Test: `test/whatsapp-tracked-links-schema.test.ts`

**Interfaces:**
- Produces table `public.whatsapp_tracked_links`: `id text primary key`, `message_id uuid not null`, `destination_url text not null`, `created_at timestamptz not null`, `first_clicked_at timestamptz`, `preview_count integer not null default 0`; index on `message_id`; RLS enabled, no policies, anon/authenticated revoked. `message_id` is deliberately not an FK because mapping precedes the outbound message row.

- [ ] **Step 1: Write a schema test** that reads the migration and asserts the private table, no client grants or policies, and `message_id` index; run `npx vitest run test/whatsapp-tracked-links-schema.test.ts` and see it fail.
- [ ] **Step 2: Add the migration** with comments explaining pre-send creation and secret destination storage. Mark the design status Approved. Run the schema test and `git diff --check`; expect success.
- [ ] **Step 3: Commit** the schema and design status.

### Task 2: Safe URL extraction and per-message preparation

**Files:**
- Create: `lib/whatsapp/tracked-links.ts`, `lib/whatsapp/tracked-links.test.ts`
- Modify: `lib/whatsapp/send.ts`, `lib/whatsapp/send.test.ts`

**Interfaces:**
- Produces `prepareTrackedWhatsAppPayload(payload: SendPayload, origin: string): Promise<{ payload: SendPayload; messageId: string | null; trackingIds: string[] }>`; throws a safe, non-PII error when a needed mapping cannot be created. `SendResult` gains `trackingMessageId?: string` and `trackingIds?: string[]` for existing persistence callers.
- Uses `getServiceSupabase()` and `crypto.randomUUID()` for preassigned message UUID; use cryptographically random URL-safe IDs of at least 128 bits for links.

- [ ] **Step 1: Write failing tests** for free-form text, template variables, multiple links, punctuation, foreign/lookalike hosts, userinfo, non-HTTPS, already-tracked paths, resends, and failed mapping writes; run focused Vitest and confirm failure.
- [ ] **Step 2: Implement URL preparation** with exact-origin validation and one mapping row per eligible URL. Rewrite only eligible URLs; leave text and variable positions intact. Throw before provider submission on a failed mapping write. Run focused tests; expect success.
- [ ] **Step 3: Integrate preparation** into `sendWhatsAppMessage` and `sendWhatsAppTemplate`, before provider selection, and return correlation fields on success. Approved templates with fixed Quibo URLs must be detected before send and refused until a trackable version is approved. Test Meta and Twilio branches; expect success.
- [ ] **Step 4: Commit** URL preparation and send-boundary integration.

### Task 3: Redirect and visit classification

**Files:**
- Create: `app/go/[id]/route.ts`, `app/go/[id]/route.test.ts`
- Modify: `config/consent.ts`, `lib/consent/routes.test.ts`, `test/no-soft-nav-into-internal-routes.test.ts`

**Interfaces:**
- Consumes the Task 1 mapping. GET looks up opaque `id` with the service-role client, validates the stored destination against the exact configured origin, classifies known previews, records first eligible click or increments preview count, then returns a non-cacheable HTTP redirect. Invalid/unknown IDs return 404; a storage outage returns 503 without revealing the destination.

- [ ] **Step 1: Write failing tests** for an eligible visit, repeat visit, preview then visit, unknown ID, service failure, malicious stored destination, revoked/expired journey destination pass-through, and no token in logs. Confirm focused Vitest fails.
- [ ] **Step 2: Implement the route** with no caller-provided destination, no cookies, and no third-party analytics. Use a redirect status that preserves ordinary navigation and `Cache-Control: no-store`. Keep private-token validation in the destination's existing route. Run focused tests; expect success.
- [ ] **Step 3: Add `/go` to `CREDENTIAL_ROUTE_PREFIXES`** and pin analytics suppression in route tests. Run focused tests; expect success.
- [ ] **Step 4: Commit** the redirect and suppression gate.

### Task 4: Persist correlation for all current outbound paths

**Files:**
- Modify: `lib/whatsapp/intake-send.ts`, `lib/whatsapp/intake-send.test.ts`
- Modify: `app/api/admin/whatsapp/send/route.ts`, `app/api/admin/whatsapp/send/route.test.ts`
- Check: `app/api/twilio/incoming/route.ts`, `app/api/meta/whatsapp/route.ts` (automatic STOP acknowledgments should remain untracked unless their content includes a Quibo URL).

**Interfaces:**
- Consumes `SendResult.trackingMessageId` and `trackingIds`. Both persistence paths insert `whatsapp_messages.id = trackingMessageId` when present, store the provider-rendered tracked body, and put only the opaque correlation ID into audit metadata if persistence fails. SMS continues unchanged.

- [ ] **Step 1: Write failing tests** for an automated template, a staff template, staff free-form text, no-link WhatsApp, SMS, provider refusal, and provider acceptance followed by message-row failure. Confirm focused Vitest fails.
- [ ] **Step 2: Update both persistence paths** to use the preassigned UUID and actual sent body. Preserve existing consent, STOP, 24-hour window, provider SID, and audit behavior. Run focused tests; expect success.
- [ ] **Step 3: Verify all production call sites** of `sendWhatsAppMessage` and `sendWhatsAppTemplate`; add a test for any Quibo-link-bearing path not covered by the two primary persistence callers. Commit.

### Task 5: Admin click status and privacy copy

**Files:**
- Modify: `lib/whatsapp/conversations.ts`, `lib/whatsapp/thread.ts`, `components/admin/ChatThread.tsx`
- Modify: `app/admin/whatsapp/page.tsx`, `app/admin/leads/[id]/page.tsx`, `app/api/admin/whatsapp/send/route.ts`
- Modify: `app/privacy/page.tsx`
- Test: related `*.test.ts` and `*.test.tsx` files.

**Interfaces:**
- Message query obtains a per-message aggregate of tracking rows and first eligible click without N+1 requests. `ChatMessage` gains `linkClickStatus: "not_tracked" | "no_click_recorded" | "click_recorded"` and `firstClickedAt: string | null`.

- [ ] **Step 1: Write failing tests** for the three statuses, timestamps, repeat sends with one click, multiple links in one message, preview-only visits, and both admin surfaces. Confirm focused Vitest fails.
- [ ] **Step 2: Add a bounded, batched click-summary query** and thread the result through both admin pages and optimistic staff-send responses. Render the status beside each outbound WhatsApp bubble with accessible text; no click badge on SMS/inbound rows. Run focused tests; expect success.
- [ ] **Step 3: Update privacy copy** to disclose first-party message link engagement measurement and its limits. Run the relevant privacy tests and `npm run lint`; expect success.
- [ ] **Step 4: Commit** admin status and privacy copy.

### Task 6: End-to-end verification and release

**Files:**
- Modify: `docs/deployment.md` or the existing WhatsApp runbook with schema-first rollout and rollback instructions.
- Add focused browser screenshots to a visible review folder per `docs/browser-testing.md`.

- [ ] **Step 1: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview` because the Worker runtime handles the redirect and send. Fix any regression and rerun its owning check.
- [ ] **Step 2: In the dedicated Edge test profile, verify** synthetic desktop and mobile admin conversations. Capture and share the original screenshot paths. Validate one clicked and one unclicked resend with a controlled synthetic WhatsApp recipient on staging when the provider and staging deployment are available; do not claim handset verification from tests alone.
- [ ] **Step 3: Review migration and privacy copy, deploy additive schema before code, and verify that a live staging redirect reaches the intended page without sending its token to Meta Pixel.** Production enablement follows the approved design's real staging proof.
- [ ] **Step 4: Commit** the runbook, push the branch, and update the draft PR with implementation and verification evidence.
