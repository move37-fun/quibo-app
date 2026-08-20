# Marking a WhatsApp thread handled, so the sidebar badge can clear

**Date:** 2026-08-18
**Status:** design approved, implementation pending
**Task:** Things — "Add a way to mark WhatsApp threads as read so the sidebar badge clears" (project: Admin dashboard)

## The problem, restated correctly

The admin sidebar shows "3 threads awaiting a reply" and that number never moves. The
task that captured this assumed the cause was a missing read state — "no action in the
dashboard marks a WhatsApp thread as read". That diagnosis is wrong in one direction and
understated in the other.

**Replying already clears the badge.** `awaitingReplyCount` delegates to
`buildUnansweredInbound` ([lib/admin/action-queue.ts](../../../lib/admin/action-queue.ts)),
which counts conversations whose `lastDirection === "inbound"`. Any outbound row flips a
thread out of the count, and the dashboard can already write one — the `ChatThread`
composer posts to `POST /api/admin/whatsapp/send`, over WhatsApp or SMS. So a clearing
action exists and works.

**The badge is nevertheless permanent, for a sharper reason.** Counted on quibo-live on
18 Aug 2026: 30 threads, 3 awaiting a reply, and **all 3 have a closed 24-hour window**
(oldest inbound 8 Jul 2026, 41 days). The send route refuses a free-form WhatsApp reply
outside Twilio's 24h customer-service window — a 409, with an approved-template flow
still unbuilt (PHASE2.md). The one action that clears the badge is therefore structurally
unavailable for precisely the threads sitting in it. The count is not stuck because
"handled" is unmodelled; it is stuck because those threads are unanswerable on WhatsApp.

That reframing matters for the fix: what is missing is not a read receipt but a way for
staff to say **"this needs no reply"** about a thread they cannot or should not answer.

## What "cleared" means

Decided during brainstorming, and deliberately narrow:

- **Dismissal, not read.** Opening a thread does not clear it. The badge is an action
  queue, not an unread counter — its own label says "awaiting a reply", the same rule
  feeds the overview's "Unanswered messages" group and the per-row dots in the inbox, and
  a thread you glanced at without answering is still work. The existing doc comment on
  `awaitingReplyCount` already argued this ("no read state in the schema and none is
  wanted"); this design keeps that position and adds the narrower concept instead.
- **Team-wide, not per-user.** "Handled" is a property of the thread. Per-user state would
  let two staff chase the same customer, and would make the overview's queue differ by
  viewer. The acting admin is still recorded, for accountability.
- **Self-resetting.** A dismissal covers the inbound message it was made against. A *new*
  message from that customer re-raises the badge, because a fresh thread state is exactly
  what a new message represents.

## Mechanism: state on the inbound message row

Two columns on `public.whatsapp_messages`:

| Column | Type | Meaning |
| --- | --- | --- |
| `handled_at` | `timestamptz` null | When staff marked this inbound message as needing no reply. |
| `handled_by` | `uuid` null → `profiles(id)` `on delete set null` | Who marked it. Null-on-delete for the same reason as `leads.assigned_to`: removing an admin must not delete anything, and must not rewrite history into a lie. |

A thread awaits a reply iff its newest message is inbound **and** that message's
`handled_at` is null.

**Why on the message rather than in a `whatsapp_thread_dismissals` table.** The
requirement "a dismissal must not swallow the customer's next message" is the whole
correctness risk in this feature, and putting the state on the inbound row satisfies it
structurally: a new inbound message arrives with `handled_at` null, so there is no key to
maintain and no query that can get the resetting rule subtly wrong. It also keeps
`newestMessages()` a single query — it runs in the admin *layout*, on every admin
navigation, so a second read or a join there is a real cost. Undo is `handled_at = null`.

The cost accepted: staff state now lives in a table documented as a Twilio mirror. That
boundary is already crossed — `lead_id` is app-assigned by phone matching, not Twilio
data — so this widens an existing seam rather than opening a new one.

**The backfill is safe, and this must stay true.** `scripts/backfill-whatsapp.mjs`
upserts chunks with `{ onConflict: "twilio_sid" }`, and Supabase's upsert updates only the
columns present in the payload. The backfill never sends `handled_at`/`handled_by`, so
re-running it cannot un-handle a thread. A future change that builds its chunks from a
full-row read would clobber staff state silently — the migration comment says so.

## Surfaces

Three derivations read the same rule and must not diverge. All three already route
through the pure functions, which is what makes this cheap:

1. **Sidebar badge** — `awaitingReplyCount(await newestMessages(), Date.now())` in
   [app/admin/layout.tsx](../../../app/admin/layout.tsx). Unchanged call site.
2. **Overview action queue** — the `unanswered` group, same `buildUnansweredInbound`.
3. **Inbox per-row dots** — `app/admin/whatsapp/page.tsx` maps `awaitingReply:
   c.lastDirection === "inbound"`. This is the one place the rule is restated by hand
   rather than imported, so it must gain the same predicate. Better: expose the rule as a
   single field on `Conversation` and have the page read it, so the restatement
   disappears.

### Pure logic

`Conversation` ([lib/whatsapp/thread.ts](../../../lib/whatsapp/thread.ts)) gains
`awaitingReply: boolean`, computed in `buildConversations` from the newest message's
direction and `handled_at`. `buildUnansweredInbound` filters on `c.awaitingReply` instead
of `c.lastDirection === "inbound"`, and the inbox page reads the same field. `WaMessage`
gains `handled_at: string | null` (and `handled_by` where needed for display).
`MESSAGE_SELECT` in [lib/whatsapp/conversations.ts](../../../lib/whatsapp/conversations.ts)
gains the columns — it is shared by `getAllMessages()` and `newestMessages()` precisely so
the two reads cannot drift, and the read is cast `as unknown as WaMessage[]`, so
TypeScript will not catch an omission here.

`lastDirection` stays on `Conversation`: the thread view still needs to know who spoke
last, and collapsing it into `awaitingReply` would lose that.

### Write path

`POST /api/admin/whatsapp/handled`, guarded by `requireAdminApi`. Body: the contact E.164
plus the intended state (`handled: true | false`, so undo is the same endpoint).

- Resolves the newest inbound message for that contact **server-side** and stamps it. The
  client does not choose which row is written: a stale browser tab would otherwise mark
  an older message and leave the newest one counted, or mark a message that arrived after
  the staff member last looked.
- Writes an `admin_audit_log` row with a new `thread_handled` action. Dismissing a
  customer's message is a judgement call about a real person, and the audit trail is where
  those live. This is **not** made fail-closed on audit — that pattern is reserved for the
  three routes that hand out credentials (`file-url`, `login-link`,
  `cis-documents/link`); refusing to clear a badge because a log write failed would be
  disproportionate. The audit write is still awaited, and logged on failure.
- 404s when the contact has no inbound message. 400 on a malformed contact, matching the
  `/^\+\d{6,15}$/` validation the send route already applies.

Adding an audit action requires a migration restating the **entire** vocabulary comment as
a superset — `comment on` is last-writer-wins and cannot append, and the newest such
migration is the one that decides the deployed comment (the trap documented in
`20260811090100_audit_categorise_proposed_vocabulary.sql`). There is deliberately no CHECK
constraint on `action`; the TypeScript union in `lib/admin/audit.ts` is the source of
truth.

### UI

A **"No reply needed"** button in the `ChatThread` header, beside the existing window
badge. When the thread is already handled the header shows that state and offers **Undo**,
because a mis-click would otherwise bury a real customer permanently and the badge is the
only thing that would have surfaced them.

The button is meaningful whether or not the window is open: an open-window thread may
still deserve dismissal (an "ok, thanks" needs no reply), and a closed-window thread has
no other route to clearing. It is not a substitute for answering — the composer stays the
primary action.

The inbox refreshes itself on a timer (`AutoRefresh`), so the sidebar badge catches up on
the next tick without a manual reload; the button also refreshes the route so the change
is immediate.

## Testing

- `lib/admin/action-queue.test.ts` — an unhandled inbound-last thread counts; the same
  thread with `handled_at` set does not; a handled thread with a **newer** inbound message
  counts again (the self-resetting property, the regression that would hurt most);
  `handled_at` on an *outbound* message changes nothing.
- `lib/whatsapp/thread.test.ts` — `buildConversations` sets `awaitingReply` correctly
  across those cases, including the newest-message-decides rule when older inbound
  messages in the thread are unhandled.
- `components/admin/ChatThread.test.tsx` — the button renders, posts once, and flips to
  the undo affordance; it stays available with the window closed.
- The badge and the inbox dots are asserted to agree — one shared field, so the test is
  that both call sites read it rather than restating the rule.

Not covered by tests, and accepted: `newestMessages()` is capped at `DEFAULT_ROW_CAP`
(2000) while the inbox reads uncapped, so past that many messages the badge can undercount
relative to a dot. That pre-existing asymmetry is documented at both call sites and is not
made worse here.

## Docs to update

- The `awaitingReplyCount` doc comment says "There is no read state in the schema and none
  is wanted". It becomes the explanation of why this is *dismissal* rather than *read* —
  the position is unchanged, but the sentence as written will read as false once the
  columns exist.
- [.claude/rules/admin-dashboard.md](../../../.claude/rules/admin-dashboard.md) — the new
  route and the audit action.

## Out of scope

- **The approved-template flow** (PHASE2.md). It is the actual reason these three threads
  are unanswerable on WhatsApp. Dismissal lets staff clear the queue honestly; it does not
  give them a way to reach those customers. SMS remains the only live route.
- **Twilio delivery-status callbacks** — separate Things task; `status` still never
  updates after insert.
- **Bulk dismissal.** Three threads. If the inbox ever grows to where clearing one at a
  time is the bottleneck, that is the moment to add it.
- **A reason/note on the dismissal.** `lead_notes` already exists for anything worth
  saying about a customer, and a free-text field on a badge-clearing click would mostly
  collect empty strings.
- **Erasure.** `whatsapp_messages` is already listed in
  [lib/privacy/erasure-map.ts](../../../lib/privacy/erasure-map.ts) as needing an explicit
  delete matched on the customer's E.164 number; two staff-state columns on the same row
  change nothing about that entry, and `handled_by` is staff data, not the data subject's.
