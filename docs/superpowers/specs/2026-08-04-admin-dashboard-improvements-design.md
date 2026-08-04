# Admin dashboard: awaiting-reply badge, chat restyle, and inbox identity

**Date:** 2026-08-04
**Status:** approved

## Problem

The Quibo "Admin dashboard" project held seven tasks. An audit against `develop` on
2026-08-04 found that two of them did not describe the codebase, and one was blocked on a
policy question rather than on code. This spec covers what is genuinely left, plus four
improvements found during the audit.

### What the audit resolved before any code

- **"Add an app-wide ⌘K search"** — already shipped. `components/admin/CommandPalette.tsx`
  and [lib/admin/search.ts](../../../lib/admin/search.ts) landed in PR #179 (commit
  `66e2d5d`, 2026-07-28), two days *before* the task was captured. It searches leads +
  contact enquiries + WhatsApp contacts from one input, with destinations derived from
  [lib/admin/nav.ts](../../../lib/admin/nav.ts). Closed as a duplicate capture.
- **"Add padding around the trash icon button in table rows"** — describes a control that
  does not exist here. A repo-wide search for `Trash`/`trash` across every `.ts`/`.tsx`
  file returns zero hits, and [components/admin/DataTableClient.tsx](../../../components/admin/DataTableClient.tsx)
  renders no per-row icon buttons at all (the record tables are read-only; the only
  per-row controls anywhere are the two *text* buttons on `/admin/admins`). Refiled to the
  Kakeibo project, which is where the observation belongs.
- **"Create a lead from inside the admin dashboard"** — cancelled as a deliberate scope
  decision, recorded in §7 below.

### What is actually broken or missing

1. **No unread/awaiting-reply signal in the nav.** Verified: neither
   [lib/admin/nav.ts](../../../lib/admin/nav.ts) nor
   [components/admin/AppSidebar.tsx](../../../components/admin/AppSidebar.tsx) contains any
   badge logic. An admin has to open `/admin/whatsapp` to discover a customer is waiting.
2. **The inbox identifies nobody.** `ConversationList` renders `c.contact` — the raw E.164
   number — as the only label, even when `leadId` is known. `ChatThread` has **no header at
   all**; it opens straight into the message list. `leadId` is passed into `ChatThread` and
   used only in the send payload, so the pane never says who you are talking to and offers
   no route to the lead.
3. **Two pages sit outside the shared title rhythm.** `/admin/whatsapp` uses a bare
   `<h1 className="text-xl font-semibold">`, and `/admin/admins` has no header component,
   while `/admin`, `/admin/leads/[id]`, `/admin/profile` and every table page go through
   [components/admin/PageHeader.tsx](../../../components/admin/PageHeader.tsx).
4. **The chat surface is visually plain** relative to the reference the task cites.

No migration is required for any of this — which matters, because the project note records
that applying a migration to the shared quibo-test project from a feature branch while
other branches are in flight is what makes the `develop` Deploy fail at "Apply database
migrations".

## Design

### 1. Awaiting-reply badge on the WhatsApp nav item

**Definition.** The count is `buildUnansweredInbound()`
([lib/admin/action-queue.ts](../../../lib/admin/action-queue.ts), pure + already
unit-tested): threads whose newest message came *from* the customer. This introduces **no
read state** — no `read_at`, no `is_read`, no per-admin seen, no notifications table.
`whatsapp_messages` has no such column and a two-to-three person team does not need one.

**Consequence to accept up front, not paper over.** The count is "threads awaiting a
reply", not "messages you personally have not looked at", so it does **not** clear merely
by opening the inbox. The label therefore reads **"awaiting reply"**, never "unread". A
label that promises inbox-clearing behaviour the count does not have would read as a bug
every single day.

**Data path — one read shape, not two.** `queueMessages()` in
[lib/admin/overview.ts](../../../lib/admin/overview.ts) already performs exactly the read
the badge needs, and documents why it is exact: newest-first, capped at `DEFAULT_ROW_CAP`,
because the queue only needs the *last* message per contact, so the newest window is exact
for every contact appearing in it. It is currently private to that module.

Extract it into a shared server-only `newestMessages()` in
[lib/whatsapp/conversations.ts](../../../lib/whatsapp/conversations.ts), and have
`getOverview()` call that instead of its private copy. Two independent capped reads with
the same intent would drift the first time one projection changed.

Note the contrast with the existing `getAllMessages()` in the same module, which is
**uncapped** — that is the inbox page's read, where every message is genuinely rendered.
The badge must not use it.

No import cycle results, and this was checked rather than assumed:
`lib/whatsapp/conversations.ts` already imports `getAdminSupabase` from
[lib/admin/data.ts](../../../lib/admin/data.ts), which additionally exports
`DEFAULT_ROW_CAP`; `data.ts` itself imports only `server-only`, the Supabase types and
`lib/supabase/server`, and nothing from `lib/whatsapp/`.

**Where the count is computed.** [app/admin/layout.tsx](../../../app/admin/layout.tsx)
(server) resolves `awaitingReplyCount` and passes it to `AppSidebar` as a prop.

The count is deliberately **not** added to `nav.ts`. That module is pure data with no I/O,
it is imported by [lib/admin/palette-items.ts](../../../lib/admin/palette-items.ts) to
derive the command palette's destinations, and it is unit-tested as pure
([lib/admin/nav.test.ts](../../../lib/admin/nav.test.ts)). Giving its entries live counts
would couple the palette to a database read. `AppSidebar` instead matches
`href === "/admin/whatsapp"` and renders the badge on that item. `nav.test.ts` is expected
to need **no change**, and that is precisely what proves the purity held.

**Live updates come free.** `router.refresh()` in
[components/admin/AutoRefresh.tsx](../../../components/admin/AutoRefresh.tsx) refetches the
current route *including its layouts*, so while an admin is on the inbox the badge rides
the existing 15s cadence with no extra code. On other admin pages it is accurate as of
navigation. This adds **no new authenticated surface**, which preserves the decision made
in PR #182 to poll via `router.refresh()` rather than add a `GET` endpoint.

**Zero renders nothing** — no badge element at all, not a "0" pill.

**What actually renders.** The badge shows the bare count; there is no room for words on a
sidebar item. The "awaiting reply" wording therefore lives in the accessible label and the
item's tooltip (e.g. `3 threads awaiting a reply`), which is what makes the number
interpretable to a screen reader and on hover. The number alone must never be labelled
"unread" anywhere, including the tooltip.

**Collapsed sidebar.** `AppSidebar` collapses to icons, and in that state the label span is
hidden while the `tooltip` prop becomes the only text. The badge must stay visible when
collapsed — a waiting customer is exactly the thing a collapsed sidebar still needs to
surface — so it renders as a small count indicator on the icon rather than being hidden
along with the label. The tooltip carries the full sentence in both states.

**Cost, stated rather than hidden.** This is one capped read per admin page render, not
just on the inbox. At current volume it is cheap: the module comment calls this "small
volume in v1", and `DEFAULT_ROW_CAP` is a ceiling rather than the row count. When it stops
being cheap, the trigger is the same one as the Someday task "Move the admin tables to
server-side pagination", and this cost is noted there.

### 2. Restyle source, and a licence note

The task cites `https://shadcn-nextjs-admincn-admin-template.vercel.app/apps/chat`. Two
findings, both verified on 2026-08-04:

- **Shadcn Studio's block registry has no chat or inbox block.** Every chat-shaped slug
  (`chat-01`, `chat-app-01`, `inbox-01`, `messages-01`, `conversation-01`,
  `chat-component-01`, …) returns HTTP 404 with `{"error":"Block not found"}`. The
  catalogue's only chat-adjacent entries are `marketing-ui/ai-chat-bubble-component` (a
  marketing widget) and `marketing-ui/video-call-component`.
- **The linked `/apps/chat` page is Pro-only** and is not in the free repository.

What *is* available is the same template's **mail app**, MIT-licensed:
`shadcnstudio/shadcn-nextjs-admincn-admin-template-free`, `src/views/apps/mail/*`. It is
the identical two-pane list + thread shape and maps onto our components directly:

| Reference file | Our component |
| --- | --- |
| `mail-item.tsx` | `ConversationList` row |
| `mail-list.tsx` | `ConversationList` |
| `mail-display/index.tsx` | `ChatThread` header |
| `mail-display/mail-thread-message.tsx` | `ChatThread` bubble |

That is the pull-and-adapt base. **MIT requires the copyright and permission notice be
retained**, so each adapted file carries a header comment naming the source repository and
its MIT licence.

`@ss-blocks/empty-state-0N` resolves, but on inspection during planning it is **not used**.
`empty-state-01` is a *statistics-card* empty state — a `Card` reading "Total API requests /
0" around a dashed inner box — not an inbox one. Worse, it is a `registry:block`, so
installing it writes a stray demo route at `app/empty-state-01/page.tsx` and a
`components/shadcn-studio/blocks/…` tree, and its component imports
`@/registry/icons/icon-placeholder`, which does not exist in this repo — an immediately
broken build. All of that to obtain roughly six lines of dashed-border markup we would have
to rewrite anyway. The two zero states are therefore hand-written to match the treatment.

**Registry facts to correct in the docs.** `.claude/rules/design-system.md` states that
Studio's registry requires `style: "new-york-v4"`. It does not — the repo's current
`base-nova` resolves with HTTP 200 for every real slug tested, as does `new-york-v4`. The
rule also gives `npx shadcn@latest add @ss-blocks/hero-01` as the example, but `hero-01`
404s: the real scheme is `<catalogue-slug>-NN`, e.g. `empty-state-01`,
`dashboard-header-01`, `hero-section-01`. Both errors are corrected as part of this work
(§7).

### 3. `ConversationList`

Adopt the reference row treatment, keeping every existing behaviour:

- `Avatar` from [components/ui/avatar.tsx](../../../components/ui/avatar.tsx) — already
  owned, so no new primitive — at `size-10 shrink-0`, with initials fallback.
- **Lead name as the primary label**, the E.164 number as a secondary line. Number alone
  when no lead matches.
- Time as `tabular-nums`, preview as `line-clamp-1`.
- A per-thread **awaiting-reply dot**, derived from the *same* `lastDirection === "inbound"`
  rule as the badge, so the two cannot disagree.
- The existing 24h **"closed"** badge is kept as-is — a closed window changes what the
  admin can actually do, so it must stay visible.
- Density and states from the reference: `p-3 gap-3`, selected `bg-accent border-border`,
  hover `hover:bg-muted/40`. The existing client-side search filter is unchanged.

### 4. `ChatThread` header (new)

The pane currently has none. Add: avatar with initials, the lead name (or the number when
unmatched), the number as a subline, the 24h-window state as a badge, and a **View lead**
link to `/admin/leads/[id]` when `leadId` is set. `leadId` already arrives as a prop.

Thread-body polish: date separators, and the delivery `status` rendered as a labelled
element rather than the current bare `· queued`.

The composer, its channel toggle, the send confirm, the 24h gate and the
`mergeThreadMessages` re-sync are **untouched**. The optimistic-row carry-forward in
particular must survive: in the send route's `persisted: false` branch Twilio delivered the
message but the INSERT failed, so losing that bubble would invite a duplicate send to a
real customer.

### 5. Lead names — the data path

`buildConversations` yields `leadId` but no name. In `getInbox()`, collect the non-null
`leadId`s and run **one** `leads` query selecting `id, name` — an explicit minimal
projection, per the same rule [lib/admin/tables.ts](../../../lib/admin/tables.ts) follows:
never `*`, nothing encrypted. Map id → label; fall back to the E.164 number.

**Not routed through `displayNameFor`.** That precedence chain
([lib/admin/display-name.ts](../../../lib/admin/display-name.ts)) resolves *staff* profiles
— `display_name` → email local-part → short id. A lead is a customer with a plain `name`
column and no profile row, so reusing it would imply a relationship that does not exist.

**Nor through the existing `leadLabel()`**, which was checked and does not fit. Its
precedence is `name → email → mobile → "Lead abc12345"`
([lib/admin/action-queue.ts](../../../lib/admin/action-queue.ts)), which is right for the
action queue — where a lead row may be all you have — and wrong for an inbox row in two
ways. It would print an **email address** as the label for a WhatsApp thread whose owner has
no name on file, and its `Lead abc12345` fallback can never be reached here because the
E.164 contact is always known. Forcing the inbox through it would mean either accepting the
wrong label or bolting an override onto a shared helper used by the overview.

The inbox rule is therefore its own pure helper — `conversationLabel({ leadName, contact })`
→ the trimmed lead name when non-empty, else `contact`. The contact number is the anchor
because it always exists and is displayed as the subline regardless. This is a genuinely
different precedence rather than a duplicate of `leadLabel`, and the distinction is
documented at the helper so a future reader does not "unify" them.

**Initials must not be derived from a phone number.** The reference's
`getInitialsFromName("+447911123456")` returns `"+"`. Initials come from a lead *name*
only; with no name the avatar falls back to a generic user icon. This helper is pure and
unit-tested, including that case.

### 6. Two traps this design must avoid

Both are rules the repo already learned, and the reference implementation violates the
first.

- **`react-hooks/purity`.** The reference's `formatMailDate` calls `Date.now()` inline. Our
  `getInbox()` reads `Date.now()` server-side and passes it in *specifically* so the render
  stays pure — the module comment says so. Every new relative-time label follows that same
  pattern: `now` is passed in, never read during render.
- **Hydration.** `ChatThread` pins `timeZone: "Europe/London"` so the server (UTC) and the
  client (local) format identically; the comment records that timestamps otherwise hydrate
  mismatched. All new date formatting keeps that pin, and any label that would still drift
  between server and client is computed server-side and passed down as a string.

### 7. Decisions and doc corrections to record in the repo

Three edits, so none of this has to be re-derived later:

1. **Admin-created leads are out of scope, permanently.** A Quibo lead originates only from
   the public calculator (`consent_method = web_form`), a Meta lead form
   (`meta_lead_form`), or a cohort import through `scripts/import-lead-cohort.ts`, which
   refuses to run without provenance arguments. No third `consent_method` will be added.
   The reason: `getLeadStore().save()` refuses `consent: false`, and `consentAt` is the
   moment consent was actually *given*, not the moment an admin typed a form, so an
   admin-created lead would have to invent one or the other. Under UK GDPR Art. 7(1) the
   ability to demonstrate consent is the entire purpose of that column. Where a subbie
   rings in, the correct path is to send them the calculator link or capture them into a
   cohort with real evidence. Recorded in
   [.claude/rules/admin-dashboard.md](../../../.claude/rules/admin-dashboard.md).
2. **The Studio registry facts** in
   [.claude/rules/design-system.md](../../../.claude/rules/design-system.md) — the
   `new-york-v4` requirement and the `hero-01` example are both wrong (§2).
3. **The badge's per-navigation read cost** is noted against the server-side-pagination
   task so the two are considered together.

### 8. Tests

- **Badge count agrees with the action queue by construction.** For the same message
  input, the badge count equals the length of the action queue's unanswered-inbound group.
  This is the assertion that stops the two surfaces from silently diverging, which is the
  whole reason the badge reuses `buildUnansweredInbound` rather than counting for itself.
- **Label and initials helpers** — pure unit tests: lead with a name, lead with a null
  name, no lead at all (E.164 only, which must not yield `"+"`), and a name with more parts
  than initials shown.
- **`ChatThread.test.tsx`** — extend for the new header: the name renders, and the
  **View lead** link is present only when `leadId` is set. Existing assertions, including
  the `mergeThreadMessages` behaviour, stay green.
- **`AutoRefresh.test.tsx`** unchanged and green.
- **`nav.test.ts`** unchanged — the proof that `nav.ts` stayed pure data.
- Full gate before any commit: `npm test`, `npm run typecheck`, `npm run lint`,
  `npm run build`. Per the repo's no-green-no-commit rule.

One environment note carried from the repo's own corrections list: Vitest excludes
`**/.claude/worktrees/**`, but if a stale worktree ever reappears in the glob, the symptom
is 72 tests failing with `Cannot read properties of null (reading 'useContext')` in
`AutoRefresh`/`ChatThread`/`CommandPalette` — pointing at component code that is fine.

## Blast radius

The admin dashboard is behind `ADMIN_DASHBOARD_ENABLED`, which defaults **false**, and
`middleware.ts` is scoped to `/login`, `/admin`, `/dashboard`, `/api/admin/*` only — so no
customer-facing route can be affected by any of this.

Within the dashboard: `app/admin/layout.tsx` gains one capped query per render, shared by
every admin page. `lib/admin/overview.ts` swaps a private read for the shared one with no
behavioural change. `getInbox()` gains one small `leads` query. No new API route, no new
table, no migration, no new audit action — and no change to any write path, so the audit
surface is unchanged.

## Out of scope

Read state in any form (`read_at`, `is_read`, per-admin seen) and a notifications table —
both over-engineered for this team. Supabase Realtime, which would first require granting
the anon key `SELECT` on customer message bodies and so break the invariant that every PII
read goes through the service-role client. Approved WhatsApp templates for out-of-window
replies (PHASE2). Message attachments and typing indicators. Server-side pagination for the
admin tables and bulk actions on them — both stay Someday, the latter now blocked only on
volume since `leads.status` and `leads.assigned_to` shipped. Creating a lead from the
dashboard — cancelled by decision (§7.1). Any change to the composer's send path, channel
toggle, or 24h gate.
