# Manual Estimate WhatsApp Reminder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin send the requested estimate reminder through the existing approved Utility WhatsApp template picker, with a checked preview and private upload link.

**Architecture:** Add a versioned Meta Utility template payload and a narrow authenticated preparation API for its three variables. Extend `ChatThread` so its template picker is available in either reply-window state and preloads only the named reminder for eligible lead records. Preserve the current generic Utility picker, confirmation, and send-route guards.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, Meta WhatsApp Cloud API, Edge browser QA.

**Spec:** `docs/superpowers/specs/2026-10-27-manual-estimate-whatsapp-reminder-design.md`

## Global Constraints

- No automatic follow-up or new send surface.
- Template is English (UK), body-only Utility, with URL above the exact supplied reminder paragraph.
- Quoted amount is the existing low-to-high GBP range; no sample amount may reach a customer.
- Private links never appear in server-rendered HTML, console output, or audit metadata.
- All approved Utility text templates remain selectable regardless of the 24-hour window; free-form WhatsApp remains window-bound.
- Existing opt-out, STOP, test-lead, authorization, approval, and audit checks remain in force.

## Review Focus

- A lead with a CIS file or bank/card statement cannot receive an automatic “no uploads” prefill; pin with preparation tests.
- An unreadable artifact query is not treated as zero uploaded files; pin with preparation tests.
- Missing or gated estimates never fall back to a provider sample amount; pin with preparation tests.
- A reused token must belong to the selected lead and remain out of audit metadata; pin with route tests.
- Other Utility templates retain editable variables and preview in both window states; pin with component tests.

---

### Task 1: Reminder template source

**Files:** Modify `config/calculator-whatsapp-templates.ts`, `scripts/submit-calculator-whatsapp-templates.mts`; test `config/calculator-whatsapp-templates.test.ts`.

**Interfaces:** Produce `estimateReminderWhatsAppTemplate` with name `calculator_estimate_reminder_v1`, variable order `1` first name, `2` full GBP range, `3` private upload URL.

- [ ] Write failing tests for the exact message, URL above text, example values, Utility category, and variable order.
- [ ] Run `npx vitest run config/calculator-whatsapp-templates.test.ts` and confirm failure.
- [ ] Add the template and a `--reminder` script selection that cannot resubmit signup templates.
- [ ] Run the focused test and preview script; confirm exact output.

### Task 2: Lead-specific reminder preparation

**Files:** Create `lib/admin/estimate-reminder.ts`, `app/api/admin/leads/[id]/estimate-reminder/route.ts` and route tests; read existing estimate, document, token, and audit helpers.

**Interfaces:** `prepareEstimateReminder(leadId: string): Promise<{kind: "ready"; variables: Record<"1"|"2"|"3", string>} | {kind: "unavailable"; reason: string}>` for the authenticated route. The route returns values only when the lead is a calculator signup with known zero document receipts/batches and a quotable estimate. It reuses an active token or mints and audits one before returning a URL.

- [ ] Write failing tests for ready, uploaded document, unreadable document state, non-calculator lead, missing/gated/no-refund estimate, token reuse, mint and audit failure, and unauthenticated access.
- [ ] Run the focused route tests and confirm failure.
- [ ] Implement the minimal preparation and authenticated route, using `loadDeclaredMonthlyPay`, `declaredEstimateFrom`, and the shared GBP formatting.
- [ ] Run focused tests and confirm pass.

### Task 3: Picker and preview

**Files:** Modify `components/admin/ChatThread.tsx` and focused component tests.

**Interfaces:** `ChatThread` keeps its current props. For `calculator_estimate_reminder_v1` on a lead-detail thread, it POSTs to Task 2's route to fill three editable variables; other templates keep existing behavior.

- [ ] Write failing component tests for picker availability in open/closed windows, all approved Utility options, prepared reminder preview with link before confirmation, editable fields, and failed preparation leaving blanks.
- [ ] Run focused component tests and confirm failure.
- [ ] Expose a template toggle in both window states, keep free-form replies only in open windows, and use the prepared values only for the exact reminder name.
- [ ] Run focused tests and confirm pass.

### Task 4: Integration, provider submission, and visual verification

**Files:** Update `docs/calculator-whatsapp.md` with manual send and provider approval status; update relevant comments.

- [ ] Run `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`; fix concrete failures one at a time.
- [ ] Submit only the reminder template to Quibo's Meta WABA when configured, then read back status and confirm it appears as approved Utility text. If approval is pending, document that live send cannot yet succeed.
- [ ] Verify an allowlisted synthetic-recipient send if the template is approved and an allowlisted sender is available; confirm the actual outbound row and audit event.
- [ ] Verify lead-detail and inbox pickers in the dedicated Edge profile at desktop and mobile widths, including preview and confirmation; capture visible-folder screenshots.
- [ ] Review the final diff and report any provider or browser blocker accurately.
