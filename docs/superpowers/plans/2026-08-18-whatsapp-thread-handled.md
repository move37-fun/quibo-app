# WhatsApp thread "no reply needed" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin mark a WhatsApp thread as needing no reply, so the sidebar's "N threads awaiting a reply" badge can clear — including for the threads whose 24h window has closed and which therefore cannot be answered at all.

**Architecture:** Two nullable columns (`handled_at`, `handled_by`) on the newest **inbound** message row carry the state. A thread awaits a reply iff its newest message is inbound *and* that message is unhandled — so a new inbound message re-raises the badge for free, with no key to maintain. One pure predicate on `Conversation` feeds all three surfaces (sidebar badge, overview action queue, inbox row dots). A single admin route stamps the row server-side and writes an audit row.

**Tech Stack:** Next.js 16 App Router (React 19), TypeScript strict, Supabase (service-role reads/writes, RLS-on-no-policies), Vitest (+ jsdom for components), Biome, Tailwind v4 + shadcn `base-nova` on Base UI.

**Spec:** [docs/superpowers/specs/2026-08-18-whatsapp-thread-handled-design.md](../specs/2026-08-18-whatsapp-thread-handled-design.md)

## Global Constraints

- **British English in all prose and our own identifiers** (`handled`, `unmodelled`, `judgement`, `categorise`) — but never respell external names: the `authorization` header, `organizeImports`, `unoptimized` stay as their source spells them.
- **Never commit to `develop` or `main`.** Work on `feature/mark-whatsapp-threads-handled`, PR into `develop`. A PreToolUse hook blocks commits on protected branches.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before each commit. `npm run build` before the PR.
- **DO NOT apply the migration to quibo-test by hand** (no `supabase db push`, no `apply_migration` MCP call). Applying a feature branch's migration to the shared test project before merge makes the `develop` Deploy fail at "Apply database migrations" with orphan history rows. The pipeline applies it on merge.
- **`admin_audit_log.action` has no CHECK constraint on purpose.** The TS union in `lib/admin/audit.ts` is the source of truth; the column comment mirrors it.
- **`comment on` is last-writer-wins and cannot append.** A new vocabulary migration must restate the **entire superset** of actions, not just the new one.
- Worktree note: `next build` needs `npm ci` inside the worktree (test/typecheck/lint resolve from the parent checkout, Turbopack does not).

---

### Task 1: Migration — columns + audit vocabulary

**Files:**
- Create: `supabase/migrations/20260818120000_whatsapp_thread_handled.sql`

**Interfaces:**
- Consumes: nothing.
- Produces: `public.whatsapp_messages.handled_at timestamptz null`, `public.whatsapp_messages.handled_by uuid null references public.profiles(id) on delete set null`, and an `admin_audit_log.action` comment that includes `thread_handled`.

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260818120000_whatsapp_thread_handled.sql`:

```sql
-- Staff dismissal state for a WhatsApp thread: "this message needs no reply".
--
-- WHY THIS EXISTS. The sidebar badge counts threads whose NEWEST message is inbound
-- (lib/admin/action-queue.ts, buildUnansweredInbound). Replying clears a thread — but
-- Twilio refuses a free-form WhatsApp reply outside the 24h customer-service window and
-- no approved-template flow is built (PHASE2.md), so a thread that went unanswered for a
-- day can never be cleared by replying. On quibo-live (18 Aug 2026) all 3 counted threads
-- were in exactly that state, the oldest 41 days old. This is the way out: staff mark the
-- inbound message as needing no reply.
--
-- WHY ON THE MESSAGE, not a whatsapp_thread_dismissals table. The one correctness risk is
-- a dismissal swallowing the customer's NEXT message. Stamping the inbound row makes that
-- impossible by construction: a new inbound message arrives with handled_at null, so the
-- thread re-raises itself with no key to maintain. It also keeps newestMessages() a single
-- query — it runs in the admin LAYOUT, on every admin navigation.
--
-- THE BACKFILL MUST NOT CLOBBER THIS. scripts/backfill-whatsapp.mjs upserts chunks with
-- { onConflict: "twilio_sid" }, and Supabase updates only the columns present in the
-- payload — it never sends these two, so re-running it cannot un-handle a thread. A future
-- change that builds its chunks from a full-row read WOULD silently wipe staff state.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database where
-- a prior run already added the columns, and `db push` must succeed either way.

alter table public.whatsapp_messages
  add column if not exists handled_at timestamptz;

-- ON DELETE SET NULL, matching leads.assigned_to and lead_notes.author_id: removing an
-- admin must never delete a customer's message, and must not rewrite the fact that
-- someone dismissed it — it just stops naming who.
alter table public.whatsapp_messages
  add column if not exists handled_by uuid references public.profiles (id) on delete set null;

comment on column public.whatsapp_messages.handled_at is
  'When staff marked this INBOUND message as needing no reply, clearing it from the '
  'awaiting-reply badge and the overview action queue. Null = still awaiting. Meaningless '
  'on an outbound row (nothing reads it there). Set/cleared only by '
  'POST /api/admin/whatsapp/handled; never written by the Twilio backfill or webhook.';

comment on column public.whatsapp_messages.handled_by is
  'The admin who marked this message as needing no reply. Nulled if that profile is '
  'deleted — the dismissal survives, the attribution does not.';

-- FK-covering index, per the convention in 20260703080909_add_fk_covering_indexes.sql.
create index if not exists whatsapp_messages_handled_by_idx
  on public.whatsapp_messages (handled_by);

-- ---------------------------------------------------------------------------
-- Audit vocabulary: 'thread_handled' joins the AuditAction union in lib/admin/audit.ts.
-- ---------------------------------------------------------------------------
-- COMMENT ONLY — admin_audit_log deliberately has NO CHECK on `action` (a vocabulary
-- drift would take fail-closed file access down), so the TS union plus this comment are
-- the source of truth.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so it is the
-- one that decides the deployed comment — the list below must therefore be the full
-- SUPERSET of every action, not just this one's addition. The 15 inherited here were last
-- restated by 20260811090100_audit_categorise_proposed_vocabulary.sql. Adding an action
-- later means a NEW migration restating the whole list again.

comment on column public.admin_audit_log.action is
  'What happened: file_opened | message_sent | admin_invited | admin_role_changed | profile_updated | lead_status_changed | lead_owner_changed | lead_note_added | table_exported | signed_in | signed_out | login_link_generated | upload_link_generated | statements_parsed | categorise_proposed | thread_handled. No CHECK constraint on purpose — see lib/admin/audit.ts.';
```

- [ ] **Step 2: Verify it is idempotent and self-consistent — do NOT apply it**

Run: `rtk proxy grep -n "if not exists" supabase/migrations/20260818120000_whatsapp_thread_handled.sql`
Expected: 3 DDL clauses (two column adds + the index). Use `grep -n`, not `grep -c`: the rationale comment quotes the phrase "if not exists" in prose, so a count returns 4 and reads as a defect that isn't one.

Run: `rtk proxy grep -o "categorise_proposed | thread_handled" supabase/migrations/20260818120000_whatsapp_thread_handled.sql`
Expected: one match — proof the new action was appended to the inherited list rather than replacing it.

Confirm the superset is complete by diffing against the previous vocabulary migration:

Run: `rtk proxy grep "What happened" supabase/migrations/20260811090100_audit_categorise_proposed_vocabulary.sql`
Expected: the 15-action list. Every one of those 15 must appear in the new file's comment, in the same order, with `thread_handled` added at the end.

**Do not run `supabase db push` and do not call any `apply_migration` MCP tool.** See Global Constraints.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20260818120000_whatsapp_thread_handled.sql
git commit -m "feat(admin): add handled_at/handled_by to whatsapp_messages"
```

---

### Task 2: The pure rule — `awaitingReply` on a conversation

**Files:**
- Modify: `lib/whatsapp/thread.ts` (the `WaMessage` and `Conversation` interfaces, `buildConversations`)
- Modify: `lib/admin/action-queue.ts` (`buildUnansweredInbound`, and the `awaitingReplyCount` doc comment)
- Test: `lib/whatsapp/thread.test.ts`, `lib/admin/action-queue.test.ts`

**Interfaces:**
- Consumes: the column names from Task 1 (`handled_at`).
- Produces: `WaMessage.handled_at: string | null`; `Conversation.awaitingReply: boolean` (true iff the newest message is inbound and its `handled_at` is null). `Conversation.lastDirection` **stays** — the thread view still needs to know who spoke last. Task 3 and Task 5 both read `awaitingReply`.

- [ ] **Step 1: Write the failing tests**

Append to `lib/whatsapp/thread.test.ts` (reuse that file's existing `msg`-style helper if it has one; the fixture below is self-contained if not):

```ts
describe("awaitingReply", () => {
  /** A WaMessage with sane defaults; `over` supplies what the case is about. */
  function m(over: Partial<WaMessage> & { id: string }): WaMessage {
    return {
      lead_id: null,
      direction: "inbound",
      channel: "whatsapp",
      from_number: "+447700900001",
      to_number: "+447728327316",
      body: "hello",
      status: "received",
      sent_at: "2026-08-01T10:00:00.000Z",
      handled_at: null,
      ...over,
    };
  }
  const NOW = Date.parse("2026-08-18T12:00:00.000Z");

  it("is true when the customer spoke last and nobody handled it", () => {
    const [c] = buildConversations([m({ id: "a" })], NOW);
    expect(c.awaitingReply).toBe(true);
  });

  it("is false once that inbound message is marked handled", () => {
    const [c] = buildConversations(
      [m({ id: "a", handled_at: "2026-08-18T09:00:00.000Z" })],
      NOW,
    );
    expect(c.awaitingReply).toBe(false);
    // The thread state is unchanged — only the action on it is.
    expect(c.lastDirection).toBe("inbound");
  });

  it("is true again when a NEWER inbound message arrives after a dismissal", () => {
    const [c] = buildConversations(
      [
        m({
          id: "a",
          sent_at: "2026-08-01T10:00:00.000Z",
          handled_at: "2026-08-01T11:00:00.000Z",
        }),
        m({ id: "b", sent_at: "2026-08-17T10:00:00.000Z" }),
      ],
      NOW,
    );
    expect(c.awaitingReply).toBe(true);
  });

  it("is false when we spoke last, handled or not", () => {
    const outbound = m({
      id: "b",
      direction: "outbound",
      to_number: "+447700900001",
      sent_at: "2026-08-17T10:00:00.000Z",
    });
    const [replied] = buildConversations(
      [m({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }), outbound],
      NOW,
    );
    expect(replied.awaitingReply).toBe(false);
    // handled_at on an OUTBOUND row means nothing and must not change the answer.
    const [alsoReplied] = buildConversations(
      [
        m({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }),
        { ...outbound, handled_at: "2026-08-17T11:00:00.000Z" },
      ],
      NOW,
    );
    expect(alsoReplied.awaitingReply).toBe(false);
  });
});
```

Append to `lib/admin/action-queue.test.ts`, inside the existing `describe("awaitingReplyCount")` block (its `msg()` helper needs `handled_at: null` added to the defaults):

```ts
  it("does not count a thread whose newest inbound message is handled", () => {
    const handled = [
      msg({
        id: "1",
        from_number: "+4477001",
        sent_at: daysAgo(2),
        handled_at: daysAgo(1),
      }),
    ];
    expect(awaitingReplyCount(handled, NOW)).toBe(0);
    // The badge and the overview's queue must agree, always.
    const queue = buildActionQueue(queueInput(handled));
    expect(queue.groups.find((g) => g.key === "unanswered")).toBeUndefined();
  });

  it("counts it again once a newer inbound message arrives", () => {
    const reopened = [
      msg({
        id: "1",
        from_number: "+4477001",
        sent_at: daysAgo(30),
        handled_at: daysAgo(29),
      }),
      msg({ id: "2", from_number: "+4477001", sent_at: daysAgo(1) }),
    ];
    expect(awaitingReplyCount(reopened, NOW)).toBe(1);
  });

  it("still counts a closed-window thread that nobody has handled", () => {
    // The whole point: a 41-day-old unanswered message is unanswerable on WhatsApp but
    // is still work, so only an explicit dismissal may clear it.
    const stale = [
      msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(41) }),
    ];
    expect(awaitingReplyCount(stale, NOW)).toBe(1);
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/whatsapp/thread.test.ts lib/admin/action-queue.test.ts`
Expected: FAIL — TypeScript/assertion errors on `handled_at` not existing on `WaMessage` and `awaitingReply` not existing on `Conversation`.

- [ ] **Step 3: Add the field to the message type**

In `lib/whatsapp/thread.ts`, inside `interface WaMessage`, after `status`:

```ts
  /**
   * Set when staff marked this INBOUND message as needing no reply. Read only on the
   * newest message of a thread (see awaitingReply below); meaningless on an outbound row.
   */
  handled_at: string | null;
```

- [ ] **Step 4: Add the derived predicate to the conversation type**

In the same file, inside `interface Conversation`, after `lastDirection`:

```ts
  /**
   * Whether this thread is work: the customer spoke last AND nobody has marked that
   * message as needing no reply. THE one rule behind the sidebar badge, the overview's
   * unanswered group and the inbox row dots — read this rather than restating it, so the
   * three surfaces cannot disagree about a single thread.
   */
  awaitingReply: boolean;
```

- [ ] **Step 5: Compute it in `buildConversations`**

In `buildConversations`, in the object pushed to `convos`, after `lastDirection: last.direction,`:

```ts
      // `last` is the newest message, so a dismissal is scoped to it: the next inbound
      // message arrives with handled_at null and re-raises the thread by itself.
      awaitingReply: last.direction === "inbound" && !last.handled_at,
```

- [ ] **Step 6: Read it in the action queue**

In `lib/admin/action-queue.ts`, in `buildUnansweredInbound`, replace the filter:

```ts
    .filter((c) => c.awaitingReply)
```

Update that function's doc comment — its first line currently reads "Threads whose newest message came FROM the customer — i.e. nobody has replied.":

```ts
/**
 * Threads that are still work: the customer spoke last, and nobody has replied OR marked
 * the message as needing no reply. The rule itself lives on Conversation.awaitingReply so
 * this and the inbox's row dots cannot drift apart.
 *
 * Carries the 24h window through from buildConversations: once it closes, Twilio
 * refuses free-form replies and an approved template is required (not built — see
 * PHASE2.md), so a closed window changes what the admin can actually do. Those threads
 * are exactly the ones a dismissal exists for — replying to them is impossible.
 */
```

And correct `awaitingReplyCount`'s doc comment, whose last paragraph currently asserts the opposite of what now ships. Replace that paragraph:

```ts
 * Note what this count is NOT: it is "threads that are still work", not "messages you have
 * not looked at". Opening the inbox clears nothing — the badge is an action queue, and a
 * thread you glanced at without answering is still owed a reply. Two things clear a thread:
 * replying to it, or an admin marking it as needing no reply
 * (POST /api/admin/whatsapp/handled → whatsapp_messages.handled_at). The label must
 * therefore say "awaiting reply", never "unread".
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run lib/whatsapp/thread.test.ts lib/admin/action-queue.test.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS. If it fails in `app/admin/whatsapp/page.tsx` or a test fixture, that is the compiler finding every place a `WaMessage` is constructed — add `handled_at: null` to those literals. Leave `page.tsx`'s `awaitingReply: c.lastDirection === "inbound"` mapping for Task 5.

- [ ] **Step 8: Commit**

```bash
git add lib/whatsapp/thread.ts lib/whatsapp/thread.test.ts lib/admin/action-queue.ts lib/admin/action-queue.test.ts
git commit -m "feat(admin): derive awaiting-reply from a thread's handled state"
```

---

### Task 3: Data layer — project the columns, and write them

**Files:**
- Modify: `lib/whatsapp/conversations.ts` (`MESSAGE_SELECT`)
- Create: `lib/whatsapp/handled.ts`
- Modify: `test/stubs/supabase-chain.ts` (add `update` to `METHODS`)
- Test: `lib/whatsapp/handled.test.ts`, `lib/whatsapp/conversations.test.ts`

**Interfaces:**
- Consumes: `WaMessage.handled_at` (Task 2), the columns (Task 1).
- Produces:
  - `setThreadHandled(contact: string, handled: boolean, adminId: string | null): Promise<SetHandledResult>` where `type SetHandledResult = { ok: true; messageId: string } | { ok: false; reason: "no_inbound" | "read_failed" | "write_failed" }`. Task 4 maps those reasons to status codes.

- [ ] **Step 1: Write the failing tests**

Create `lib/whatsapp/handled.test.ts`:

```ts
/**
 * Unit tests for the thread-dismissal write, against the stubbed Supabase builder
 * (test/stubs/supabase-chain.ts).
 *
 * The behaviour that matters: the NEWEST inbound message is the one stamped. The client
 * never names a row, so a stale tab cannot mark an older message and leave the newest one
 * counted — which would clear the badge for a thread that is still owed a reply.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

const h = vi.hoisted(() => ({ queue: [] as unknown[], calls: [] as unknown[] }));

vi.mock("@/lib/admin/data", async () => {
  const { chainClient } = await import("../../test/stubs/supabase-chain");
  return {
    DEFAULT_ROW_CAP: 2000,
    getAdminSupabase: () =>
      chainClient(h.queue as ChainResult[], h.calls as ChainCall[]),
  };
});

import { setThreadHandled } from "./handled";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];
const CONTACT = "+447700900001";
const ADMIN = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

function ok(data: unknown): ChainResult {
  return { data, error: null };
}

describe("setThreadHandled", () => {
  it("stamps the newest inbound message and reports its id", async () => {
    queue.push(ok([{ id: "m9" }])); // the newest-inbound read
    queue.push(ok(null)); // the update
    const result = await setThreadHandled(CONTACT, true, ADMIN);
    expect(result).toEqual({ ok: true, messageId: "m9" });

    // Read: inbound only, this contact, newest first, one row.
    const read = calls[0];
    expect(read.table).toBe("whatsapp_messages");
    const eqs = read.methods.filter((m) => m.name === "eq").map((m) => m.args);
    expect(eqs).toEqual([
      ["direction", "inbound"],
      ["from_number", CONTACT],
    ]);
    // NEWEST first is the whole correctness property — without this assertion, deleting
    // the .order(...) from the implementation leaves every test passing.
    expect(read.methods.find((m) => m.name === "order")?.args).toEqual([
      "sent_at",
      { ascending: false },
    ]);
    expect(read.methods.find((m) => m.name === "limit")?.args).toEqual([1]);

    // Write: the timestamp and the actor, scoped to that one row.
    const write = calls[1];
    const payload = write.methods.find((m) => m.name === "update")
      ?.args[0] as Record<string, unknown>;
    expect(typeof payload.handled_at).toBe("string");
    expect(payload.handled_by).toBe(ADMIN);
    expect(
      write.methods.filter((m) => m.name === "eq").map((m) => m.args),
    ).toEqual([["id", "m9"]]);
  });

  it("clears both columns when undoing", async () => {
    queue.push(ok([{ id: "m9" }]));
    queue.push(ok(null));
    await setThreadHandled(CONTACT, false, ADMIN);
    const payload = calls[1].methods.find((m) => m.name === "update")
      ?.args[0] as Record<string, unknown>;
    // Null, not the actor: an undone dismissal must not keep naming who made it.
    expect(payload).toEqual({ handled_at: null, handled_by: null });
  });

  it("reports no_inbound when the contact has never written to us", async () => {
    queue.push(ok([]));
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "no_inbound",
    });
    // Nothing was written.
    expect(calls).toHaveLength(1);
  });

  it("reports read_failed without attempting a write", async () => {
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "read_failed",
    });
    expect(calls).toHaveLength(1);
  });

  it("reports write_failed when the update errors", async () => {
    queue.push(ok([{ id: "m9" }]));
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "write_failed",
    });
  });

  it("does not throw when the client rejects", async () => {
    queue.push({ data: null, error: null, throws: true });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });
});
```

Add to `lib/whatsapp/conversations.test.ts`, alongside the existing projection assertion:

```ts
  it("projects handled_at, so the badge can tell a dismissed thread from a live one", async () => {
    queue.push(ok([waRow()]));
    await newestMessages();
    const select = calls[0].methods.find((m) => m.name === "select");
    expect(String(select?.args[0])).toContain("handled_at");
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/whatsapp/handled.test.ts lib/whatsapp/conversations.test.ts`
Expected: FAIL — `Cannot find module './handled'`, and the projection assertion fails on the current `MESSAGE_SELECT`.

- [ ] **Step 3: Teach the Supabase stub about `update`**

`test/stubs/supabase-chain.ts`'s `METHODS` list is read-only builder methods, so `.update()` would be `undefined` and the test would throw. Add it:

```ts
/** The builder methods the admin reads use, plus `update` for the one write that is stubbed. */
const METHODS = [
  "select",
  "order",
  "range",
  "in",
  "eq",
  "limit",
  "maybeSingle",
  "update",
] as const;
```

- [ ] **Step 4: Project the new columns**

In `lib/whatsapp/conversations.ts`, extend `MESSAGE_SELECT`:

```ts
const MESSAGE_SELECT =
  "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at, handled_at";
```

`handled_by` is deliberately NOT projected: nothing renders who dismissed a thread (the audit trail answers that), and this projection feeds the layout's per-navigation read.

- [ ] **Step 5: Write the dismissal helper**

Create `lib/whatsapp/handled.ts`:

```ts
/**
 * Marking a WhatsApp thread as needing no reply — the only thing besides an actual reply
 * that clears the awaiting-reply badge. Server-only.
 *
 * THE NEWEST INBOUND MESSAGE IS RESOLVED HERE, NOT SENT BY THE CLIENT. A stale browser tab
 * would otherwise stamp an older message while a newer one — arrived since the staff member
 * last looked — stayed unhandled and still counted. Worse, the badge would clear for a
 * thread that is genuinely owed a reply. So the caller names a contact; this names the row.
 *
 * Undo clears BOTH columns rather than keeping the actor: an undone dismissal is not a
 * dismissal by someone, and the audit trail already records both directions.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";

export type SetHandledResult =
  | { ok: true; messageId: string }
  | { ok: false; reason: "no_inbound" | "read_failed" | "write_failed" };

/**
 * Stamp (or clear) `handled_at`/`handled_by` on the newest inbound message from `contact`.
 *
 * @param contact The customer's E.164 number — inbound messages carry it as `from_number`.
 * @param handled True to dismiss, false to undo.
 * @param adminId The acting admin's profile id, recorded in `handled_by`.
 */
export async function setThreadHandled(
  contact: string,
  handled: boolean,
  adminId: string | null,
): Promise<SetHandledResult> {
  try {
    // INSIDE the try: getAdminSupabase() throws synchronously when Supabase is
    // unconfigured (lib/admin/data.ts), and this helper must never throw. Same placement
    // as newestMessages() and leadNamesFor() in lib/whatsapp/conversations.ts.
    const db = getAdminSupabase();
    const { data, error } = await db
      .from("whatsapp_messages")
      .select("id")
      .eq("direction", "inbound")
      .eq("from_number", contact)
      .order("sent_at", { ascending: false })
      .limit(1);
    if (error || !data) return { ok: false, reason: "read_failed" };
    const newest = (data as { id: string }[])[0];
    // No inbound message means there is no thread to dismiss — a 404 for the caller,
    // not a silent success that would imply state we never wrote.
    if (!newest) return { ok: false, reason: "no_inbound" };

    const { error: writeError } = await db
      .from("whatsapp_messages")
      .update(
        handled
          ? { handled_at: new Date().toISOString(), handled_by: adminId }
          : { handled_at: null, handled_by: null },
      )
      .eq("id", newest.id);
    if (writeError) return { ok: false, reason: "write_failed" };
    return { ok: true, messageId: newest.id };
  } catch {
    // Mirrors newestMessages(): a thrown client must not become a 500 for the caller.
    return { ok: false, reason: "read_failed" };
  }
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/whatsapp/handled.test.ts lib/whatsapp/conversations.test.ts`
Expected: PASS.

Run: `npm test && npm run typecheck && npm run lint`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/whatsapp/handled.ts lib/whatsapp/handled.test.ts lib/whatsapp/conversations.ts lib/whatsapp/conversations.test.ts test/stubs/supabase-chain.ts
git commit -m "feat(admin): resolve and stamp the newest inbound message for a thread"
```

---

### Task 4: The route

**Files:**
- Create: `app/api/admin/whatsapp/handled/route.ts`
- Modify: `lib/admin/audit.ts` (the `AuditAction` union)

**Interfaces:**
- Consumes: `setThreadHandled` (Task 3), `requireAdminApi` from `@/lib/admin/api-guard`, `logAdminAction` from `@/lib/admin/audit`.
- Produces: `POST /api/admin/whatsapp/handled`, body `{ contact: string; handled: boolean }`, returning `{ ok: true; handled: boolean }` on success. Task 5 calls it. New `AuditAction` member `"thread_handled"`.

- [ ] **Step 1: Add the audit action**

In `lib/admin/audit.ts`, append to the `AuditAction` union after `"categorise_proposed"`:

```ts
  /**
   * An admin marked a customer's message as needing no reply (or undid that). Recorded
   * because it is a judgement about a real person that makes them disappear from the
   * queue: without this row, a thread that was dismissed and one that was answered look
   * the same afterwards. `outcome` is always "success" — the refusals here are a bad
   * request or a failed write, not a guard denying a permitted action.
   */
  | "thread_handled";
```

- [ ] **Step 2: Write the route**

Create `app/api/admin/whatsapp/handled/route.ts`:

```ts
/**
 * Admin-only: mark a WhatsApp thread as needing no reply, or undo that. Guarded by
 * requireAdminApi.
 *
 * This is the second of the two ways a thread leaves the awaiting-reply badge, and the
 * only one available for a thread whose 24h window has closed — POST
 * /api/admin/whatsapp/send refuses those, and no approved-template flow exists
 * (PHASE2.md), so before this route those threads could never be cleared at all.
 *
 * The client sends a CONTACT, never a message id: setThreadHandled resolves the newest
 * inbound message server-side, so a stale tab cannot dismiss an older message and leave a
 * newer one counted. See its header.
 *
 * NOT fail-closed on audit, unlike file-url / login-link / cis-documents/link. Those three
 * withhold a CREDENTIAL when the trail fails; here the worst case is a badge that cleared
 * without a log line, and refusing the admin's action over a logging blip would be
 * disproportionate. The audit write is still awaited, and a failure is logged.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { setThreadHandled } from "@/lib/whatsapp/handled";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    contact?: unknown;
    handled?: unknown;
  } | null;
  const contact =
    typeof body?.contact === "string"
      ? body.contact.trim().replace(/^whatsapp:/i, "")
      : "";
  // Explicit boolean, no default: `handled` decides between dismissing a customer and
  // restoring them to the queue, and a typo'd field must not silently pick one.
  if (typeof body?.handled !== "boolean") {
    return NextResponse.json({ error: "invalid_handled" }, { status: 400 });
  }
  // Same shape the send route validates, so the two agree on what a contact is.
  if (!/^\+\d{6,15}$/.test(contact)) {
    return NextResponse.json({ error: "invalid_contact" }, { status: 400 });
  }

  const result = await setThreadHandled(contact, body.handled, profile.id);
  if (!result.ok) {
    if (result.reason === "no_inbound") {
      return NextResponse.json({ error: "no_inbound" }, { status: 404 });
    }
    return NextResponse.json({ error: result.reason }, { status: 502 });
  }

  // The message row, not the contact, is the subject: it is what was actually stamped.
  // No message body or number in metadata — the PII rule in AuditEntry.metadata.
  const recorded = await logAdminAction({
    action: "thread_handled",
    actor: profile,
    subjectType: "message",
    subjectId: result.messageId,
    metadata: { handled: body.handled },
  });
  if (!recorded) {
    console.error("[audit] thread_handled not recorded", {
      actor: profile.email,
      messageId: result.messageId,
    });
  }

  return NextResponse.json({ ok: true, handled: body.handled });
}
```

- [ ] **Step 3: Verify it compiles and the suite stays green**

Run: `npm run typecheck`
Expected: PASS.

Run: `npm test`
Expected: PASS.

Run: `npm run lint`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add app/api/admin/whatsapp/handled/route.ts lib/admin/audit.ts
git commit -m "feat(admin): add POST /api/admin/whatsapp/handled"
```

---

### Task 5: The button in the thread header

**Files:**
- Modify: `components/admin/ChatThread.tsx` (`ChatMessage`, `ChatThread`, `ChatThreadHeader`)
- Modify: `app/admin/whatsapp/page.tsx` (map `handled_at` into `initialMessages`; read `awaitingReply` for the row dots)
- Modify: `app/admin/leads/[id]/page.tsx:609-616` (the lead-detail WhatsApp card builds its own `ChatMessage` literals, so it needs the field too — typecheck will fail without it)
- Test: `components/admin/ChatThread.test.tsx`

**Interfaces:**
- Consumes: `POST /api/admin/whatsapp/handled` (Task 4), `Conversation.awaitingReply` (Task 2).
- Produces: `ChatMessage.handled_at: string | null`. No new `ChatThread` prop — the component derives both "is there anything to dismiss" and "is it already dismissed" from its own `messages` array, so the AutoRefresh re-sync keeps it honest for free.

- [ ] **Step 1: Write the failing tests**

Append to `components/admin/ChatThread.test.tsx`:

```ts
describe("marking a thread as needing no reply", () => {
  /** Minimal fetch stub that records the request and returns the route's success body. */
  function stubFetch() {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        return {
          ok: true,
          json: async () => ({ ok: true, handled: true }),
        } as Response;
      }),
    );
    return calls;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("offers the dismissal when the customer spoke last", () => {
    renderThread([msg({ id: "a" })]);
    expect(screen.getByRole("button", { name: /no reply needed/i })).toBeTruthy();
  });

  it("stays available when the 24h window is closed — that is the whole point", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={false}
      />,
    );
    expect(screen.getByRole("button", { name: /no reply needed/i })).toBeTruthy();
  });

  it("posts the contact once and then offers undo", async () => {
    const calls = stubFetch();
    renderThread([msg({ id: "a" })]);
    screen.getByRole("button", { name: /no reply needed/i }).click();
    await screen.findByRole("button", { name: /undo/i });
    expect(calls).toEqual([
      {
        url: "/api/admin/whatsapp/handled",
        body: { contact: CONTACT, handled: true },
      },
    ]);
  });

  it("offers undo — not a second dismissal — for an already-handled thread", () => {
    renderThread([msg({ id: "a", handled_at: "2026-08-18T09:00:00.000Z" })]);
    expect(screen.getByRole("button", { name: /undo/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /no reply needed/i })).toBeNull();
  });

  it("offers nothing when we spoke last — there is no dismissal to make", () => {
    renderThread([
      msg({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }),
      msg({
        id: "b",
        direction: "outbound",
        sent_at: "2026-08-17T10:00:00.000Z",
      }),
    ]);
    expect(screen.queryByRole("button", { name: /no reply needed/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /undo/i })).toBeNull();
  });
});
```

The file's existing `msg()` helper needs `handled_at: null` in its defaults, and its `vitest` import (line 17: `afterEach, describe, expect, it`) needs `vi` added.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/admin/ChatThread.test.tsx`
Expected: FAIL — no such button, and `handled_at` is not on `ChatMessage`.

If instead you see `TypeError: Cannot read properties of null (reading 'useContext')` across many component tests, you have a leftover checkout under `.claude/worktrees/` contributing a second copy of the suite — see the CLAUDE.md corrections list.

- [ ] **Step 3: Carry `handled_at` into the client message shape**

In `components/admin/ChatThread.tsx`, add to `interface ChatMessage`:

```ts
  /** Set when staff marked this inbound message as needing no reply (see the header). */
  handled_at: string | null;
```

- [ ] **Step 4: Derive the state and the action in `ChatThread`**

Add near the other `useState` declarations:

```ts
  // Dismissal state, derived from the messages themselves rather than a prop: the newest
  // message decides, and the AutoRefresh re-sync already keeps `messages` current, so
  // there is nothing extra to keep in step. `pendingHandled` holds the optimistic value
  // between the click and the next server render.
  const [pendingHandled, setPendingHandled] = React.useState<boolean | null>(null);
  // Separate from the composer's `error` — see setHandled below for why.
  const [handledError, setHandledError] = React.useState<string | null>(null);
  const newest = messages[messages.length - 1];
  const canDismiss = newest?.direction === "inbound";
  const isHandled = pendingHandled ?? Boolean(newest?.handled_at);
```

Add the action, beside `send()`:

```ts
  /**
   * Mark the thread as needing no reply, or undo it. Optimistic: the button flips at
   * once and `router.refresh()` re-renders the page so the sidebar badge follows. A
   * failure puts the button back rather than leaving a lie on screen.
   */
  async function setHandled(next: boolean) {
    if (!contact) return;
    setPendingHandled(next);
    // A DEDICATED error state, not the composer's `error`: that one renders only inside
    // the `canSendOnChannel` branch, which is false exactly when the window is closed and
    // SMS is unconfigured — the case this control exists for. Reusing it would revert the
    // button on failure and show the staff member nothing.
    setHandledError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/handled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contact, handled: next }),
      });
      if (!res.ok) {
        setPendingHandled(null);
        setHandledError("Could not update this thread.");
        return;
      }
      router.refresh();
    } catch {
      setPendingHandled(null);
      setHandledError("Could not update this thread.");
    }
  }
```

That needs a router — add `const router = useRouter();` with the other hooks and `import { useRouter } from "next/navigation";` at the top (the same pattern as `CategoriseButton`).

Clear the optimistic value when server truth arrives, inside the existing `initialMessages` effect:

```ts
  React.useEffect(() => {
    setMessages((shown) => mergeThreadMessages(initialMessages, shown));
    // Server truth supersedes the optimistic flag; keeping it would pin the button to a
    // stale value after an undo made elsewhere (or in another tab).
    setPendingHandled(null);
  }, [initialMessages]);
```

- [ ] **Step 5: Render it in the header**

Pass the state down where `ChatThreadHeader` is rendered:

```tsx
        <ChatThreadHeader
          contact={contact}
          leadName={leadName}
          leadHref={leadHref}
          windowOpen={windowOpen}
          canDismiss={canDismiss}
          isHandled={isHandled}
          onSetHandled={setHandled}
        />
```

Extend `ChatThreadHeader`'s props and add the control. Its doc comment gains a line explaining why the button is not window-gated:

```tsx
function ChatThreadHeader({
  contact,
  leadName,
  leadHref,
  windowOpen,
  canDismiss,
  isHandled,
  onSetHandled,
}: {
  contact: string;
  leadName?: string | null;
  leadHref?: string | null;
  windowOpen: boolean;
  /** Whether the newest message is inbound — there is nothing to dismiss otherwise. */
  canDismiss: boolean;
  isHandled: boolean;
  onSetHandled: (next: boolean) => void;
}) {
```

Inside the header's right-hand side, before the `leadHref` link:

```tsx
      {/* Deliberately NOT gated on the 24h window. A closed window is exactly when this
          is the only way to clear the thread — the composer cannot send there — and an
          open-window thread may still need no reply ("ok, thanks"). Undo is always
          offered: a mis-click would otherwise bury a real customer permanently, since the
          badge is the only thing that would have surfaced them. */}
      {canDismiss ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => onSetHandled(!isHandled)}
        >
          {isHandled ? "Undo no reply needed" : "No reply needed"}
        </Button>
      ) : null}
```

- [ ] **Step 6: Wire the page**

In `app/admin/whatsapp/page.tsx`, read the shared rule for the row dots — replacing the hand-restated `c.lastDirection === "inbound"` and its now-outdated comment:

```tsx
            // The ONE rule (Conversation.awaitingReply), not a restatement of it, so a dot
            // and the sidebar badge cannot disagree about a thread. Not the same READ,
            // though: dots come from getAllMessages() (uncapped, this page's own read),
            // while the badge comes from newestMessages() (capped at DEFAULT_ROW_CAP) — so
            // past that many messages the badge can undercount while a dot still shows.
            awaitingReply: c.awaitingReply,
```

And carry the column into the thread:

```tsx
              initialMessages={thread.map((m) => ({
                id: m.id,
                direction: m.direction,
                channel: m.channel,
                body: m.body,
                status: m.status,
                sent_at: m.sent_at,
                handled_at: m.handled_at,
              }))}
```

- [ ] **Step 7: Wire the lead-detail card**

`app/admin/leads/[id]/page.tsx:609-616` builds its own `ChatMessage` literals, so it will not compile until it carries the field. Add to that `map`:

```tsx
                  handled_at: (m.handled_at as string) ?? null,
```

The card gets the button for free, which is correct — dismissing a thread is the same action wherever the thread is read from. That page's own message read must therefore project `handled_at`; check it (`rtk proxy grep -n "select" app/admin/leads/\[id\]/page.tsx`) and add the column if that read does not go through `MESSAGE_SELECT`.

- [ ] **Step 8: Run the tests to verify they pass**

Run: `npx vitest run components/admin/ChatThread.test.tsx`
Expected: PASS.

Run: `npm test && npm run typecheck && npm run lint`
Expected: all PASS.

- [ ] **Step 9: Commit**

```bash
git add components/admin/ChatThread.tsx components/admin/ChatThread.test.tsx app/admin/whatsapp/page.tsx "app/admin/leads/[id]/page.tsx"
git commit -m "feat(admin): offer \"No reply needed\" on a WhatsApp thread"
```

---

### Task 6: Docs, then the PR

**Files:**
- Modify: `.claude/rules/admin-dashboard.md`
- Modify: `CLAUDE.md` (only if a claim there is now false — check, do not assume)

**Interfaces:**
- Consumes: everything above.
- Produces: no code.

- [ ] **Step 1: Check what the docs currently claim**

Run: `rtk proxy grep -rn "awaiting a reply\|awaitingReply\|unread" CLAUDE.md .claude/rules/`
Read each hit and fix only the ones that are now false. Expect the admin-dashboard rule to need the new route and the `thread_handled` action; CLAUDE.md may need nothing, in which case change nothing there.

- [ ] **Step 2: Record the route and the action in the admin-dashboard rule**

Add `POST /api/admin/whatsapp/handled` wherever that file lists the admin routes, and `thread_handled` wherever it lists audit actions, with one line of why: it is the only way to clear a thread whose 24h window has closed, and it is not fail-closed on audit because it hands back no credential.

- [ ] **Step 3: Verify the whole gauntlet, including the worker bundle**

Run: `npm ci` (in the worktree — Turbopack will not resolve from the parent checkout)
Run: `npm test`
Expected: PASS.
Run: `npm run typecheck`
Expected: PASS.
Run: `npm run lint`
Expected: PASS.
Run: `npm run build`
Expected: PASS. If it fails at `PrepareReturnForm.tsx` with `Response.json()` returning `unknown`, a regenerated `cloudflare-env.d.ts` is present — delete that file and rebuild.

- [ ] **Step 4: Commit and open the PR**

```bash
git add -A
git commit -m "docs(admin): record the thread-handled route and audit action"
```

Then open the PR into `develop` with a Conventional-Commit title — it becomes the squashed commit:

`feat(admin): let staff mark a WhatsApp thread as needing no reply`

The body should say what the badge counted before, that all three live threads had a closed 24h window and so were unclearable, and that the approved-template flow (PHASE2.md) is still the missing piece for actually reaching those customers.

---

## Self-review

**Spec coverage:** the columns and their FK/index (Task 1); the audit vocabulary superset (Task 1); the pure `awaitingReply` rule and all three surfaces reading it (Tasks 2 and 5); `MESSAGE_SELECT` (Task 3); server-side resolution of the newest inbound message (Task 3); the route, its status codes, and the not-fail-closed-on-audit decision (Task 4); the button, its window-independence, and undo (Task 5); the doc corrections including the `awaitingReplyCount` comment, which Task 2 rewrites at the moment it stops being true (not deferred to Task 6). The spec's out-of-scope list stays out.

**Deliberately not built:** bulk dismissal, a dismissal reason, per-user read state, and anything touching the template flow.

**Type consistency:** `handled_at: string | null` on both `WaMessage` (Task 2) and `ChatMessage` (Task 5); `awaitingReply: boolean` produced in Task 2 and consumed in Tasks 2 and 5; `SetHandledResult`'s three reasons (`no_inbound`, `read_failed`, `write_failed`) produced in Task 3 and each mapped in Task 4; `setThreadHandled(contact, handled, adminId)` called with exactly that arity in Task 4; `"thread_handled"` spelled identically in the migration comment, the union, and the route.
