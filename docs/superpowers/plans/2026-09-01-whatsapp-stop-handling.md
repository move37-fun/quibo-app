# WhatsApp STOP Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Honour a customer's WhatsApp STOP (and a later START) in the inbound Twilio webhook, with an append-only consent record and an admin control.

**Architecture:** A pure keyword classifier plus one impure applier, with the webhook route staying thin — mirroring the existing `opt-in.ts` (pure rule) / `opt-in-lookup.ts` (impure resolution) split on the sending side. State lands on `leads.whatsapp_opt_in`, which both existing senders already read; history lands in a new append-only `whatsapp_consent_events` table.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Supabase (service-role), Vitest, Biome. Runs on Cloudflare Workers via OpenNext — no Node-only APIs.

**Spec:** `docs/superpowers/specs/2026-09-01-whatsapp-stop-handling-design.md`

## Global Constraints

- **British English** in prose, comments, commit messages and our own identifiers (`normalise`, `behaviour`, `cancelled`). Never respell external names (`authorization` header, `unoptimized`).
- **Scope is WhatsApp only.** A STOP must not touch SMS permission. The existing guard's rule stands: "a WhatsApp refusal must not block an SMS."
- **Three-state permission, always.** `null` = never asked, `true` = agreed, `false` = withdrawn. Never collapse to a boolean; never convert `null` to `false`.
- **Decline wins.** Where two sources disagree about whether someone opted out, the refusal wins — the same rule `lib/whatsapp/opt-in-lookup.ts` already applies across matched rows.
- **Workers runtime:** no Node `crypto`, no SDKs that need it. Use `fetch` and SubtleCrypto, as `send.ts` and `incoming.ts` already do.
- **Migrations are idempotent** (`if not exists`) and never edit an applied migration — a new migration re-comments a column.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before each commit.
- Run Node from `.nvmrc` (24.15.0); the shell default may be newer and `npm ci` fails on it.

---

### Task 1: Pure keyword classifier

**Files:**
- Create: `lib/whatsapp/opt-out.ts`
- Test: `lib/whatsapp/opt-out.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `export type OptOutKeyword = "stop" | "start"` and
  `export function classifyOptOutKeyword(body: string | null | undefined): OptOutKeyword | null`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { classifyOptOutKeyword } from "@/lib/whatsapp/opt-out";

describe("classifyOptOutKeyword", () => {
  it("recognises the stop keywords whatever the casing or padding", () => {
    for (const body of ["STOP", "stop", " Stop ", "STOP.", "unsubscribe", "OPT OUT", "opt-out", "QUIT", "END", "CANCEL", "STOPALL", "optout"]) {
      expect(classifyOptOutKeyword(body)).toBe("stop");
    }
  });

  it("recognises the start keywords", () => {
    for (const body of ["START", "start", " Start!", "UNSTOP"]) {
      expect(classifyOptOutKeyword(body)).toBe("start");
    }
  });

  // The whole reason this matches the WHOLE message: a keyword inside a sentence
  // is ordinary conversation, and unsubscribing on it would be a silent bug.
  it("ignores a keyword used inside a sentence", () => {
    for (const body of ["stop by tomorrow with the forms", "don't stop chasing HMRC", "I want to cancel my claim not the messages", "when does it end?"]) {
      expect(classifyOptOutKeyword(body)).toBeNull();
    }
  });

  // Excluded on purpose: a "yes" to an unrelated question must never manufacture
  // a consent record on a row that was never asked.
  it("does not treat YES as a start", () => {
    expect(classifyOptOutKeyword("yes")).toBeNull();
  });

  it("handles an empty or absent body", () => {
    expect(classifyOptOutKeyword(null)).toBeNull();
    expect(classifyOptOutKeyword(undefined)).toBeNull();
    expect(classifyOptOutKeyword("")).toBeNull();
    expect(classifyOptOutKeyword("   ")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/whatsapp/opt-out.test.ts`
Expected: FAIL — cannot resolve `@/lib/whatsapp/opt-out`.

- [ ] **Step 3: Write minimal implementation**

Normalise by lowercasing, trimming, stripping surrounding punctuation, and collapsing inner whitespace/hyphens so `OPT OUT` and `opt-out` reach the same token. Match against two sets. Comment why the match is whole-message and why `YES` is absent.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/whatsapp/opt-out.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/whatsapp/opt-out.ts lib/whatsapp/opt-out.test.ts
git commit -m "feat(whatsapp): classify STOP and START keywords on an inbound message"
```

---

### Task 2: The append-only consent-event table

**Files:**
- Create: `supabase/migrations/20260901120000_whatsapp_consent_events.sql`
- Create: `supabase/migrations/20260901120100_audit_whatsapp_opt_in_vocabulary.sql`
- Modify: `lib/admin/audit.ts` (add `whatsapp_opt_in_changed` to `AuditAction`)

**Interfaces:**
- Produces: table `public.whatsapp_consent_events`; audit action `"whatsapp_opt_in_changed"`.

- [ ] **Step 1: Write the table migration**

Columns per the spec: `id`, `created_at`, `lead_id` (uuid, no FK), `contact_e164` (text not null), `previous_state`/`new_state` (boolean, nullable), `source` (text not null, check in `inbound_stop`/`inbound_start`/`admin`), `actor_email` (text), `message_sid` (text). Then:

```sql
-- Twilio retries the webhook on any non-2xx, so the SAME inbound message can arrive
-- more than once. Without this, each retry appends another identical consent event and
-- the history stops being a history. Partial: an admin change has no message_sid, and
-- several of those legitimately coexist.
create unique index if not exists whatsapp_consent_events_message_sid_key
  on public.whatsapp_consent_events (message_sid)
  where message_sid is not null;

create index if not exists whatsapp_consent_events_contact_created_idx
  on public.whatsapp_consent_events (contact_e164, created_at desc);

alter table public.whatsapp_consent_events enable row level security;
revoke all on public.whatsapp_consent_events from anon, authenticated;
```

Add a `comment on table` explaining that it is append-only, that it is the suppression
record of last resort, and that it must survive an erasure of the lead.

- [ ] **Step 2: Write the audit vocabulary migration**

Re-comment `public.admin_audit_log.action` from a NEW migration (an applied one never
re-runs), listing the existing vocabulary plus `whatsapp_opt_in_changed`.

- [ ] **Step 3: Extend the AuditAction union**

Add `| "whatsapp_opt_in_changed"` to `lib/admin/audit.ts` with a doc comment saying why it
is recorded: a staff member changed a person's messaging permission, which is a decision
about consent and must be attributable.

- [ ] **Step 4: Verify**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations lib/admin/audit.ts
git commit -m "feat(whatsapp): add the append-only consent-event table"
```

---

### Task 3: Declare the new store for erasure

**Files:**
- Modify: `lib/privacy/erasure-map.ts`
- Modify: `lib/privacy/erasure-map.test.ts` (extend `KNOWN_LEAD_LINKED_STORES`)

**Interfaces:**
- Consumes: the table from Task 2.

- [ ] **Step 1: Run the erasure-map test to see it fail**

Run: `npx vitest run lib/privacy/erasure-map.test.ts`
Expected: PASS for now — the inventory is checked in, so add the store name to
`KNOWN_LEAD_LINKED_STORES` FIRST and re-run to get the failure that proves the map is
incomplete.

- [ ] **Step 2: Add the entry with disposition `retain`**

```ts
{
  name: "whatsapp_consent_events",
  kind: "table",
  linkedBy: "lead_id (no FK) + contact_e164",
  disposition: "retain",
  why: "THE SUPPRESSION RECORD, and it must outlive the lead. Deleting it would forget that this person said STOP, so the next import would message them again — the erasure itself would cause the breach it was meant to honour. Kept under Art. 17(3)(b), the same reasoning as admin_audit_log. It holds a phone number and no other identity data, which is the minimum needed to keep honouring the refusal.",
},
```

- [ ] **Step 3: Run the test to verify it passes**

Run: `npx vitest run lib/privacy/erasure-map.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add lib/privacy/erasure-map.ts lib/privacy/erasure-map.test.ts
git commit -m "feat(privacy): declare whatsapp_consent_events as retained on erasure"
```

---

### Task 4: The applier

**Files:**
- Create: `lib/whatsapp/apply-opt-out.ts`
- Test: `lib/whatsapp/apply-opt-out.test.ts`

**Interfaces:**
- Consumes: `classifyOptOutKeyword` (Task 1), the table (Task 2), `normalizeE164` from `@/lib/admin/phone`.
- Produces:

```ts
export interface OptOutApplication {
  /** Lead rows whose permission actually moved. Empty when nothing matched or nothing changed. */
  changedLeadIds: string[];
  /** True when the state write failed — the caller returns 500 so Twilio retries. */
  writeFailed: boolean;
}

export async function applyOptOutKeyword(
  client: SupabaseClient,
  keyword: OptOutKeyword,
  contactE164: string,
  messageSid: string | null,
): Promise<OptOutApplication>;
```

- [ ] **Step 1: Write the failing tests**

Cover, with a hand-rolled Supabase mock in the style of `app/api/admin/whatsapp/send/route.test.ts`:

- STOP writes `false` to EVERY lead row matching the number, not just the first.
- STOP on a number matching no lead still appends an event with `lead_id: null`.
- START moves a `false` row to `true`.
- START leaves a `null` row `null` — asserted explicitly, because this is the rule that
  keeps `true` meaning "agreed to WEB_CONSENT_STATEMENT".
- A repeated `message_sid` does not append a second event (`on conflict do nothing`).
- A failed state write reports `writeFailed: true`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/whatsapp/apply-opt-out.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Select `id, mobile, whatsapp_opt_in` from `leads` (unfiltered — `mobile` is free text, the
same reason `opt-in-lookup.ts` gives), filter in code on `normalizeE164`, compute the
target state, update the rows that actually move, then insert one event per changed row —
or a single `lead_id: null` event when nothing matched. Order: state write first, event
second; a failed state write returns early with `writeFailed`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run lib/whatsapp/apply-opt-out.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/whatsapp/apply-opt-out.ts lib/whatsapp/apply-opt-out.test.ts
git commit -m "feat(whatsapp): apply a STOP or START to every matching lead row"
```

---

### Task 5: Make the send guard honour a suppressed number

**Files:**
- Modify: `lib/whatsapp/opt-in-lookup.ts`
- Test: `lib/whatsapp/opt-in-lookup.test.ts` (create if absent)

**Interfaces:**
- Consumes: `whatsapp_consent_events` (Task 2).
- Produces: unchanged `whatsAppOptInFor` signature — behaviour only.

Without this, a STOP from a number with no lead row is recorded and then ignored, because
the lookup returns `undefined` (allow) when nothing matches.

- [ ] **Step 1: Write the failing test**

A number with a `inbound_stop` event and no lead row resolves to `state: false`. A number
whose newest event is `inbound_start` resolves as before. A lead row saying `true` plus a
newer stop event still resolves `false` — decline wins across sources, not just across rows.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run lib/whatsapp/opt-in-lookup.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

After the existing row merge, query the newest `whatsapp_consent_events` row for the
normalised number. If it is a stop, return `state: false`. Extend the module doc to say
the rule now spans two sources and that decline still wins.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run lib/whatsapp/opt-in-lookup.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/whatsapp/opt-in-lookup.ts lib/whatsapp/opt-in-lookup.test.ts
git commit -m "feat(whatsapp): refuse a send to a number recorded as opted out"
```

---

### Task 6: Wire the webhook and acknowledge

**Files:**
- Modify: `app/api/twilio/incoming/route.ts`
- Create: `app/api/twilio/incoming/route.test.ts` (the route has NO tests today)

**Interfaces:**
- Consumes: Tasks 1 and 4, plus `sendWhatsAppMessage` from `@/lib/whatsapp/send`.

- [ ] **Step 1: Write the failing route test**

Signature failure returns 403 and writes nothing. An ordinary message is upserted and
changes no permission. A `STOP` body upserts the message, sets the permission, appends the
event, and sends exactly one acknowledgement. A failed state write returns 500 (so Twilio
retries). A failed acknowledgement still returns 200 and leaves the opt-out in place.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run app/api/twilio/incoming/route.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

After the existing upsert (so a STOP is always visible in the thread even if the rest
fails), classify `params.Body`. Act only when `row.channel === "whatsapp"` — the scope
decision. On a keyword: apply it, 500 on `writeFailed`, then send the acknowledgement and
record the outbound in `whatsapp_messages`. Comment why this one send is legitimate to
someone who just said stop: the 24h window is open by definition, and one final
confirmation is the accepted practice.

Copy:
- STOP — "You're unsubscribed from Quibo WhatsApp messages. We won't message you here again. Reply START if you change your mind, or email hello@quibo.co.uk."
- START — "You're subscribed to Quibo WhatsApp messages again. Reply STOP at any time."

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run app/api/twilio/incoming/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/twilio/incoming
git commit -m "feat(whatsapp): honour a STOP or START in the inbound webhook"
```

---

### Task 7: The admin control

**Files:**
- Create: `app/api/admin/leads/[id]/whatsapp-opt-in/route.ts`
- Create: `app/api/admin/leads/[id]/whatsapp-opt-in/route.test.ts`
- Create: `components/admin/WhatsAppOptInControl.tsx`
- Modify: `app/admin/leads/[id]/page.tsx` (swap the read-only badge for the control)

**Interfaces:**
- Consumes: Task 2's table and audit action; `requireAdminApi` from `@/lib/admin/api-guard`; `logAdminAction` from `@/lib/admin/audit`.
- Produces: `PATCH /api/admin/leads/[id]/whatsapp-opt-in`, body `{ optIn: boolean }`.

- [ ] **Step 1: Write the failing route test**

Flag off ⇒ 404. Non-admin ⇒ 403. A non-boolean `optIn` ⇒ 400 (`invalid_opt_in`) — `null`
is rejected too, because "never asked" is a fact about the past and cannot be restored.
A real change writes the lead, appends a `source: "admin"` event carrying `actor_email`,
and logs `whatsapp_opt_in_changed`. Re-picking the same value writes no audit row, matching
the existing lead PATCH's `changed` rule.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run "app/api/admin/leads/[id]/whatsapp-opt-in/route.test.ts"`
Expected: FAIL.

- [ ] **Step 3: Implement the route, mirroring `app/api/admin/leads/[id]/route.ts`**

Gate first, then validate, then write, then audit.

- [ ] **Step 4: Implement the control and mount it**

A small client component in the style of `components/admin/LeadWorkflowCard.tsx`: the
existing badge plus "Record opt-out" / "Restore opt-in", whichever is applicable, calling
the route and refreshing. No control offers `null`.

- [ ] **Step 5: Run the suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add app/api/admin/leads components/admin/WhatsAppOptInControl.tsx "app/admin/leads/[id]/page.tsx"
git commit -m "feat(admin): let staff record or restore a lead's WhatsApp permission"
```

---

### Task 8: Correct the documentation

**Files:**
- Modify: `CLAUDE.md` (Lead Capture section)
- Modify: `.claude/rules/lead-capture.md`

Both currently say STOP/opt-out handling is not built. A doc that understates a compliance
control invites someone to build it twice.

- [ ] **Step 1: Replace the "Still NOT built" claims**

State what now exists: the keyword set, that scope is WhatsApp only, that START restores
but never invents a `true` on a `null` row, the append-only table, and that the suppression
record is retained on erasure. Record the remaining gap honestly: **a STOP arriving over
SMS is still not honoured**, and the SMS send path has no opt-out check.

- [ ] **Step 2: Run the full gauntlet**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: all PASS.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md .claude/rules/lead-capture.md
git commit -m "docs: record that a WhatsApp STOP is now honoured"
```

---

## Self-review

**Spec coverage:** classifier → Task 1; table → Task 2; erasure `retain` → Task 3; applier
and the all-matching-rows / `null`-safe START rules → Task 4; unmatched-number suppression
→ Task 5; webhook, ordering, acknowledgement → Task 6; admin route and UI → Task 7; docs →
Task 8. No spec section is unimplemented.

**Type consistency:** `OptOutKeyword` (Task 1) is the parameter type of
`applyOptOutKeyword` (Task 4) and the return of `classifyOptOutKeyword`. `OptOutApplication`
is produced in Task 4 and consumed in Task 6. `whatsAppOptInFor`'s signature is unchanged
in Task 5, so its two existing callers need no edit.

**Known follow-ups, deliberately not tasks here:** honouring a STOP over SMS; a
customer-facing opt-out surface. Both to be filed in Things.
