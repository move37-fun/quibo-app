# Admin Dashboard Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an awaiting-reply count badge to the WhatsApp sidebar item, and rework the WhatsApp inbox so it identifies people by name with a proper thread header, restyled to match the MIT-licensed admincn mail app.

**Architecture:** Everything derives from data already in `whatsapp_messages` and `leads` — no migration, no new API route, no new audit action. The badge count reuses the existing pure `buildUnansweredInbound()` so it cannot disagree with the overview's action queue, and is resolved once in the admin layout from a capped read shared with the overview. Display labels live in one pure, non-`server-only` module so both client components can import them.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4, shadcn/ui `base-nova` on Base UI, Vitest (+ `@testing-library/react`, jsdom), Biome, Supabase (service-role reads only).

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-04-admin-dashboard-improvements-design.md`. Read it before starting.
- **Branch:** work on `feature/admin-dashboard-improvements`. **Never commit to `develop` or `main`** — a PreToolUse hook (`.claude/hooks/protect-branch.mjs`) blocks it.
- **No green, no commit.** Before every commit: `npm test`, `npm run typecheck`, `npm run lint`. Run `npm run build` before the final commit.
- **No migration, no new API route, no new audit action.** If a task seems to need one, stop and ask.
- **Never `select("*")` and never select an encrypted column.** Projections are explicit and minimal.
- **All PII reads go through the service-role client** (`getAdminSupabase()` from `lib/admin/data.ts`). Never the anon key.
- **Purity:** never read `Date.now()` or construct a bare `new Date()` during render. `now` is read in a server function and passed in. This is the `react-hooks/purity` rule the existing `getInbox()` comment already records.
- **Hydration:** every date/time format pins `timeZone: "Europe/London"`. Unpinned formatting hydrates mismatched (server UTC vs client local).
- **Commits:** Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`).
- **Comment on changes:** new exported functions and components get a doc comment stating purpose and any non-obvious constraint. This repo comments the *why*.
- **No jest-dom.** `@testing-library/jest-dom` is NOT a dependency. Assert with `expect(...).toBeTruthy()` / `expect(screen.queryByText(...)).toBeNull()`, never `toBeInTheDocument()`.
- **Component tests** need `// @vitest-environment jsdom` as the **first line** of the file, and `import "../../test/dom-stubs";` when the component scrolls (`scrollIntoView` is not in jsdom).

## File Structure

**Create:**
- `lib/whatsapp/labels.ts` — pure display labels for the inbox: conversation label, avatar initials, day-separator label. **No `server-only`** — both consumers are client components.
- `lib/whatsapp/labels.test.ts` — unit tests for the above.
- `components/admin/NavCountBadge.tsx` — the sidebar count pill. Its own component so it is testable without sidebar context, and so the collapsed-state behaviour lives in one place.
- `components/admin/NavCountBadge.test.tsx` — unit tests.

**Modify:**
- `lib/admin/action-queue.ts` — add `awaitingReplyCount()`.
- `lib/admin/action-queue.test.ts` — tests for it, including agreement with `buildActionQueue`.
- `lib/whatsapp/conversations.ts` — add the shared capped read `newestMessages()` and lead-name resolution; extend `getInbox()`.
- `lib/admin/overview.ts` — delete the private `queueMessages()`, call `newestMessages()` instead.
- `components/admin/AppSidebar.tsx` — accept `awaitingReplyCount`, render the badge on the WhatsApp item.
- `app/admin/layout.tsx` — resolve the count server-side, pass it down.
- `components/admin/ConversationList.tsx` — restyle; take a lead name per row.
- `components/admin/ChatThread.tsx` — add the header, day separators, labelled status.
- `components/admin/ChatThread.test.tsx` — extend for the header.
- `app/admin/whatsapp/page.tsx` — `PageHeader`, thread lead name, pass names through.
- `app/admin/admins/page.tsx` — `PageHeader`.
- `.claude/rules/admin-dashboard.md` — record the admin-created-lead decision.
- `.claude/rules/design-system.md` — correct the two Studio registry claims.

---

### Task 1: `awaitingReplyCount()` — one rule for "awaiting a reply"

**Files:**
- Modify: `lib/admin/action-queue.ts`
- Test: `lib/admin/action-queue.test.ts`

**Interfaces:**
- Consumes: existing `buildUnansweredInbound(messages: WaMessage[], now: number): QueueItem[]` and `buildActionQueue(input: ActionQueueInput): ActionQueue` from this same module.
- Produces: `awaitingReplyCount(messages: WaMessage[], now: number): number` — used by Task 5 (`app/admin/layout.tsx`).

**Why a named function rather than `.length` at the call site:** it gives the layout something to import, and it gives the agreement test something to pin. The whole point is that the badge and the overview cannot drift.

- [ ] **Step 1: Write the failing tests**

Append to `lib/admin/action-queue.test.ts`. The file already defines `NOW`, `daysAgo()` and `msg()` at the top — reuse them, do not redefine them. Add `awaitingReplyCount` to the existing import block from `./action-queue`.

```ts
describe("awaitingReplyCount", () => {
  /** An action-queue input with only the messages populated. */
  function queueInput(messages: WaMessage[]) {
    return {
      leads: [],
      docsLeadIds: new Set<string>(),
      declarationLeadIds: new Set<string>(),
      payments: [],
      messages,
      now: NOW,
    };
  }

  const oneWaiting = [
    // Waiting: the customer spoke last.
    msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(2) }),
    // Answered: outbound came after the inbound.
    msg({ id: "2", from_number: "+4477002", sent_at: daysAgo(3) }),
    msg({
      id: "3",
      direction: "outbound",
      to_number: "+4477002",
      sent_at: daysAgo(1),
    }),
  ];

  it("counts exactly what buildUnansweredInbound lists", () => {
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(1);
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(
      buildUnansweredInbound(oneWaiting, NOW).length,
    );
  });

  it("agrees with the action queue's unanswered group", () => {
    const queue = buildActionQueue(queueInput(oneWaiting));
    const group = queue.groups.find((g) => g.key === "unanswered");
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(group?.items.length ?? 0);
  });

  it("is 0 when every thread is answered — the group is dropped entirely", () => {
    const allAnswered = [
      msg({ id: "1", from_number: "+4477002", sent_at: daysAgo(3) }),
      msg({
        id: "2",
        direction: "outbound",
        to_number: "+4477002",
        sent_at: daysAgo(1),
      }),
    ];
    const queue = buildActionQueue(queueInput(allAnswered));
    // Empty groups are dropped, so there is no group to read a length off.
    expect(queue.groups.find((g) => g.key === "unanswered")).toBeUndefined();
    expect(awaitingReplyCount(allAnswered, NOW)).toBe(0);
  });

  it("is 0 for no messages at all", () => {
    expect(awaitingReplyCount([], NOW)).toBe(0);
  });
});
```

If `WaMessage` is not already imported as a type in the test file, add it:
`import type { WaMessage } from "@/lib/whatsapp/thread";`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/admin/action-queue.test.ts`
Expected: FAIL — `awaitingReplyCount is not a function` / TypeScript cannot resolve the import.

- [ ] **Step 3: Implement it**

In `lib/admin/action-queue.ts`, directly below `buildUnansweredInbound`:

```ts
/**
 * How many threads are awaiting a reply — the number the sidebar badge shows.
 *
 * Delegates to buildUnansweredInbound rather than counting for itself, so the badge and
 * the overview's action queue can never disagree about what "awaiting a reply" means. A
 * second hand-rolled count would drift silently, and the two surfaces sit side by side.
 *
 * Note what this count is NOT: it is "threads where the customer spoke last", not
 * "messages you have not looked at". There is no read state in the schema and none is
 * wanted, so the badge's label must say "awaiting reply", never "unread" — it does not
 * clear by opening the inbox.
 */
export function awaitingReplyCount(
  messages: WaMessage[],
  now: number,
): number {
  return buildUnansweredInbound(messages, now).length;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/admin/action-queue.test.ts`
Expected: PASS, including the pre-existing tests in that file.

- [ ] **Step 5: Full gate, then commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/admin/action-queue.ts lib/admin/action-queue.test.ts
git commit -m "feat(admin): add awaitingReplyCount, sharing the action queue's rule"
```

---

### Task 2: Share one capped message read between the overview and the badge

**Files:**
- Modify: `lib/whatsapp/conversations.ts`
- Modify: `lib/admin/overview.ts` (delete the private `queueMessages()`, around lines 291–309)

**Interfaces:**
- Consumes: `DEFAULT_ROW_CAP` and `getAdminSupabase` from `lib/admin/data.ts` (both already exported); `WaMessage` from `lib/whatsapp/thread.ts`.
- Produces: `newestMessages(): Promise<WaMessage[]>` from `lib/whatsapp/conversations.ts` — used by `lib/admin/overview.ts` (this task) and `app/admin/layout.tsx` (Task 5).

**This task also introduces the repo's first stubbed-Supabase test.** There was no DB harness before, so this task creates a small one at `test/stubs/supabase-chain.ts` (Step 1) and Task 6 reuses it. The behaviour worth covering is the **failure path**: `newestMessages()` runs in `app/admin/layout.tsx`, so if it threw, every admin page would 500 over a decorative count. It must degrade to `[]` instead — and that is a contract a test should hold, not a comment.

Also add: `test/stubs/supabase-chain.ts` (create), `lib/whatsapp/conversations.test.ts` (create) to this task's files.

**No import cycle** — verified: `lib/whatsapp/conversations.ts` already imports `getAdminSupabase` from `lib/admin/data.ts`, and `data.ts` imports only `server-only`, the Supabase types, and `lib/supabase/server`. Nothing in `lib/admin/data.ts` reaches into `lib/whatsapp/`.

- [ ] **Step 1: Create the Supabase chain stub**

Create `test/stubs/supabase-chain.ts`:

```ts
/**
 * A minimal stand-in for the Supabase query builder, so the admin read helpers can be
 * unit-tested without a database.
 *
 * Every builder method returns the same thenable, so any chain order works
 * (`.select().order().range()`, `.select().in()`, …) and awaiting anywhere in the chain
 * resolves the queued result. Each `from()` call consumes one queued result and records
 * the table plus every method invoked on it, so a test can assert the projection, the
 * ordering and the cap — not merely the return value.
 */

export interface ChainResult {
  data: unknown;
  error: unknown;
  /** Reject instead of resolving, to exercise a helper's catch branch. */
  throws?: boolean;
}

export interface ChainCall {
  table: string;
  methods: { name: string; args: unknown[] }[];
}

/** The builder methods the admin reads use. */
const METHODS = [
  "select",
  "order",
  "range",
  "in",
  "eq",
  "limit",
  "maybeSingle",
] as const;

export function chainClient(queue: ChainResult[], calls: ChainCall[]) {
  return {
    from(table: string) {
      const record: ChainCall = { table, methods: [] };
      calls.push(record);
      const result = queue.shift() ?? { data: [], error: null };
      const chain: Record<string, unknown> = {
        // `await thenable` calls `then(resolve, reject)` and only settles once one of
        // them is invoked — the return value of `then` itself is discarded. So the
        // throws branch must call `reject`, not merely return a rejected promise.
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable, mirrors Supabase's builder.
        then: (
          resolve: (value: ChainResult) => unknown,
          reject: (reason: unknown) => unknown,
        ) =>
          result.throws
            ? reject(new Error("supabase stub: forced failure"))
            : Promise.resolve(result).then(resolve),
      };
      for (const name of METHODS) {
        chain[name] = (...args: unknown[]) => {
          record.methods.push({ name, args });
          return chain;
        };
      }
      return chain;
    },
  };
}
```

- [ ] **Step 2: Write the failing tests**

Create `lib/whatsapp/conversations.test.ts`:

```ts
/**
 * Unit tests for the admin WhatsApp reads, against a stubbed Supabase builder
 * (test/stubs/supabase-chain.ts).
 *
 * The most important behaviour here is the FAILURE path. newestMessages() runs in
 * app/admin/layout.tsx, which every /admin route passes through, so a throw would take
 * down the whole dashboard over a decorative count. Both helpers must degrade to an empty
 * result instead. The projection/order/cap assertions exist because "capped newest-first"
 * is what makes the read exact for its callers — if that silently changed, the badge and
 * the action queue would start disagreeing.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

// Hoisted so the vi.mock factory below can close over the same arrays the tests use.
const h = vi.hoisted(() => ({
  queue: [] as unknown[],
  calls: [] as unknown[],
}));

vi.mock("@/lib/admin/data", async () => {
  const { chainClient } = await import("../../test/stubs/supabase-chain");
  return {
    DEFAULT_ROW_CAP: 2000,
    getAdminSupabase: () =>
      chainClient(h.queue as ChainResult[], h.calls as ChainCall[]),
  };
});

import { newestMessages } from "./conversations";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

function ok(data: unknown): ChainResult {
  return { data, error: null };
}

function failed(): ChainResult {
  return { data: null, error: { message: "boom" } };
}

function waRow(over: Record<string, unknown> = {}) {
  return {
    id: "m1",
    lead_id: null,
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+447700900001",
    to_number: "+447728327316",
    body: "hello",
    status: "received",
    sent_at: "2026-07-28T10:00:00.000Z",
    ...over,
  };
}

describe("newestMessages", () => {
  it("returns the rows the client yields", async () => {
    queue.push(ok([waRow({ id: "a" }), waRow({ id: "b" })]));
    const rows = await newestMessages();
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("reads whatsapp_messages newest-first, capped at DEFAULT_ROW_CAP", async () => {
    queue.push(ok([]));
    await newestMessages();
    expect(calls[0].table).toBe("whatsapp_messages");
    expect(calls[0].methods.find((m) => m.name === "order")?.args).toEqual([
      "sent_at",
      { ascending: false },
    ]);
    // range is inclusive, so the last index is cap - 1.
    expect(calls[0].methods.find((m) => m.name === "range")?.args).toEqual([
      0, 1999,
    ]);
  });

  it("never selects *", async () => {
    queue.push(ok([]));
    await newestMessages();
    const select = calls[0].methods.find((m) => m.name === "select");
    expect(String(select?.args[0])).not.toContain("*");
  });

  it("returns [] on a query error instead of throwing", async () => {
    queue.push(failed());
    await expect(newestMessages()).resolves.toEqual([]);
  });

  it("returns [] when the client itself throws", async () => {
    queue.push({ data: null, error: null, throws: true });
    await expect(newestMessages()).resolves.toEqual([]);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run lib/whatsapp/conversations.test.ts`
Expected: FAIL — `newestMessages` is not exported yet.

- [ ] **Step 4: Add the shared read**

In `lib/whatsapp/conversations.ts`, change the `lib/admin/data` import to bring in the cap, and add the function below `getAllMessages()`:

```ts
import { DEFAULT_ROW_CAP, getAdminSupabase } from "@/lib/admin/data";
```

```ts
/** Columns every conversation and queue derivation needs. Explicit — never `*`. */
const MESSAGE_SELECT =
  "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at";

/**
 * The newest messages, capped. Shared by the overview's action queue and the sidebar's
 * awaiting-reply badge.
 *
 * Newest-first + capped is EXACT for both callers rather than an approximation: each
 * derives its state from the LAST message per contact, so a newest-first window
 * necessarily contains that message for every contact the window mentions.
 *
 * Deliberately NOT getAllMessages(), which is uncapped — right for the inbox page, which
 * renders every message, and wrong for a count that runs on every admin navigation.
 *
 * Returns [] rather than throwing on failure. This runs in the admin LAYOUT, so a thrown
 * error would take down every admin page over a decorative count.
 */
export async function newestMessages(): Promise<WaMessage[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("whatsapp_messages")
      .select(MESSAGE_SELECT)
      .order("sent_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return [];
    return data as unknown as WaMessage[];
  } catch {
    return [];
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/whatsapp/conversations.test.ts`
Expected: PASS — all five cases, including both failure paths.

- [ ] **Step 6: Repoint the overview at it**

In `lib/admin/overview.ts`: delete the whole private `queueMessages()` function (including its doc comment — the rationale now lives on `newestMessages`), and import the shared one:

```ts
import { newestMessages } from "@/lib/whatsapp/conversations";
```

Then replace the `queueMessages()` call inside `getOverview()`'s parallel fetch with `newestMessages()`. Search the file for `queueMessages` afterwards and confirm zero remaining references. If `DEFAULT_ROW_CAP` is now unused in `overview.ts`, remove it from that import — Biome will flag it otherwise.

- [ ] **Step 7: Verify nothing regressed**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. `lib/admin/overview.ts` has no test of its own; the gate for the repoint is that the whole suite plus typecheck stay green and no unused import remains.

- [ ] **Step 8: Commit**

```bash
git add test/stubs/supabase-chain.ts lib/whatsapp/conversations.ts lib/whatsapp/conversations.test.ts lib/admin/overview.ts
git commit -m "refactor(admin): share one capped message read between overview and badge"
```

---

### Task 3: Pure inbox display labels

**Files:**
- Create: `lib/whatsapp/labels.ts`
- Test: `lib/whatsapp/labels.test.ts`

**Interfaces:**
- Consumes: nothing. Pure, zero imports.
- Produces, all used by Tasks 6–8:
  - `conversationLabel(input: { leadName?: string | null; contact: string }): string`
  - `initialsFor(leadName?: string | null): string | null`
  - `dayLabel(iso: string | null): string | null`

**This file must NOT contain `import "server-only"`.** `ConversationList` and `ChatThread` are both `"use client"` components and import from here. Adding the marker breaks the client build.

**Why `dayLabel` gives absolute dates, not "Today"/"Yesterday":** relative labels need `now`, and reading the clock in a client render violates `react-hooks/purity` *and* hydrates mismatched. An absolute, timezone-pinned label needs no clock at all, so it is the honest choice for a separator.

- [ ] **Step 1: Write the failing tests**

Create `lib/whatsapp/labels.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { conversationLabel, dayLabel, initialsFor } from "./labels";

describe("conversationLabel", () => {
  const contact = "+447911123456";

  it("prefers the lead's name", () => {
    expect(conversationLabel({ leadName: "Andrew Blake", contact })).toBe(
      "Andrew Blake",
    );
  });

  it("falls back to the contact number when there is no lead", () => {
    expect(conversationLabel({ contact })).toBe(contact);
    expect(conversationLabel({ leadName: null, contact })).toBe(contact);
  });

  it("treats a whitespace-only name as no name", () => {
    expect(conversationLabel({ leadName: "   ", contact })).toBe(contact);
  });

  it("trims a padded name", () => {
    expect(conversationLabel({ leadName: "  Andrew  ", contact })).toBe(
      "Andrew",
    );
  });
});

describe("initialsFor", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsFor("Andrew Blake")).toBe("AB");
  });

  it("caps at two initials", () => {
    expect(initialsFor("Andrew James Blake")).toBe("AJ");
  });

  it("upper-cases them", () => {
    expect(initialsFor("andrew blake")).toBe("AB");
  });

  it("handles a single name", () => {
    expect(initialsFor("Andrew")).toBe("A");
  });

  it("collapses extra whitespace", () => {
    expect(initialsFor("  Andrew   Blake  ")).toBe("AB");
  });

  it("returns null with no usable name", () => {
    expect(initialsFor(null)).toBeNull();
    expect(initialsFor(undefined)).toBeNull();
    expect(initialsFor("")).toBeNull();
    expect(initialsFor("   ")).toBeNull();
  });

  // The whole reason this returns null: initials of a phone number would be "+".
  it("returns null for a phone number, never a punctuation initial", () => {
    expect(initialsFor("+447911123456")).toBeNull();
  });
});

describe("dayLabel", () => {
  it("formats a day in Europe/London", () => {
    expect(dayLabel("2026-07-28T10:00:00.000Z")).toBe("Tue 28 Jul");
  });

  // 23:30 UTC on 27 Jul is 00:30 on 28 Jul in BST. An unpinned formatter would
  // put this on the 27th for a server in UTC and the 28th for a UK browser —
  // exactly the hydration mismatch the pin exists to prevent.
  it("uses London's calendar day, not UTC's", () => {
    expect(dayLabel("2026-07-27T23:30:00.000Z")).toBe("Tue 28 Jul");
  });

  it("handles a GMT (winter) date", () => {
    expect(dayLabel("2026-01-01T00:30:00.000Z")).toBe("Thu 01 Jan");
  });

  it("returns null for a missing or unparseable timestamp", () => {
    expect(dayLabel(null)).toBeNull();
    expect(dayLabel("")).toBeNull();
    expect(dayLabel("not a date")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/whatsapp/labels.test.ts`
Expected: FAIL — cannot resolve `./labels`.

- [ ] **Step 3: Implement**

Create `lib/whatsapp/labels.ts`:

```ts
/**
 * Display labels for the WhatsApp inbox — pure, no I/O, and deliberately WITHOUT
 * "server-only": ConversationList and ChatThread are both client components and import
 * from here.
 */

/**
 * The label for a conversation: the lead's name when there is one, else the E.164 contact.
 *
 * Deliberately NOT leadLabel() from lib/admin/action-queue.ts, whose precedence is
 * name → email → mobile → "Lead abc12345". That is right for the action queue, where a
 * lead row may be all you have, and wrong here in two ways: it would print an EMAIL
 * ADDRESS as the label for a WhatsApp thread whose owner has no name on file, and its id
 * fallback is unreachable because `contact` is always known. Do not "unify" the two —
 * they answer different questions.
 */
export function conversationLabel({
  leadName,
  contact,
}: {
  leadName?: string | null;
  contact: string;
}): string {
  const name = leadName?.trim();
  return name ? name : contact;
}

/**
 * Up to two initials for the avatar, or null when there is no usable name.
 *
 * Null rather than a derived fallback is the point: initials of "+447911123456" would be
 * "+", so the caller shows a generic person icon instead. Only letters count, so a name
 * made entirely of punctuation or digits also yields null.
 */
export function initialsFor(leadName?: string | null): string | null {
  const words = (leadName ?? "").trim().split(/\s+/).filter(Boolean);
  const letters = words
    // Spread to the first code point, so a non-BMP first character isn't split.
    .map((word) => [...word][0])
    .filter((char): char is string => !!char && /\p{L}/u.test(char));
  if (letters.length === 0) return null;
  return letters.slice(0, 2).join("").toUpperCase();
}

/**
 * A thread day-separator label, e.g. "Tue 28 Jul", or null when there's no timestamp.
 *
 * Timezone is pinned to Europe/London (UK product) so the server (UTC) and the browser
 * (local) agree — the same pin ChatThread's time formatter already carries, for the same
 * hydration reason.
 *
 * Absolute, NOT "Today"/"Yesterday": a relative label needs the current time, and reading
 * the clock during render breaks react-hooks/purity and hydrates mismatched. This needs
 * no clock at all.
 */
const dayFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "2-digit",
  month: "short",
});

export function dayLabel(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return dayFmt.format(new Date(ms));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/whatsapp/labels.test.ts`
Expected: PASS — all cases.

- [ ] **Step 5: Full gate, then commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/whatsapp/labels.ts lib/whatsapp/labels.test.ts
git commit -m "feat(admin): add pure inbox display labels for names, initials and day separators"
```

---

### Task 4: `NavCountBadge` — the sidebar count pill

**Files:**
- Create: `components/admin/NavCountBadge.tsx`
- Test: `components/admin/NavCountBadge.test.tsx`

**Interfaces:**
- Consumes: `cn` from `lib/utils`.
- Produces: `NavCountBadge({ count, label }: { count: number; label: string }): ReactNode` — used by `AppSidebar` in Task 5.

**Why its own component and not `SidebarMenuBadge`:** the primitive at `components/ui/sidebar.tsx:582` hard-codes `group-data-[collapsible=icon]:hidden`, so it vanishes exactly when the sidebar collapses to icons — which is precisely when a waiting customer still needs surfacing. Rather than fight that with a competing display utility (two utilities in the same variant, where the winner depends on stylesheet order, not class order), this renders its own element and owns both states.

- [ ] **Step 1: Write the failing tests**

Create `components/admin/NavCountBadge.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The badge is small but it carries a promise: the NUMBER is the count of threads
 * awaiting a reply, and the accessible label is what makes that number mean something.
 * A "0" pill would be noise, and the word "unread" would be a lie (the count doesn't
 * clear by opening the inbox), so both are pinned here.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NavCountBadge } from "@/components/admin/NavCountBadge";

afterEach(cleanup);

describe("NavCountBadge", () => {
  it("renders the count", () => {
    render(<NavCountBadge count={3} label="3 threads awaiting a reply" />);
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("renders nothing at zero", () => {
    const { container } = render(
      <NavCountBadge count={0} label="Nothing awaiting a reply" />,
    );
    expect(container.textContent).toBe("");
    expect(screen.queryByText("0")).toBeNull();
  });

  it("renders nothing for a negative count", () => {
    const { container } = render(<NavCountBadge count={-1} label="x" />);
    expect(container.textContent).toBe("");
  });

  it("exposes the label to assistive tech", () => {
    render(<NavCountBadge count={2} label="2 threads awaiting a reply" />);
    expect(screen.getByLabelText("2 threads awaiting a reply")).toBeTruthy();
  });

  it("caps the displayed number at 99+ so it cannot widen the nav", () => {
    render(<NavCountBadge count={120} label="120 threads awaiting a reply" />);
    expect(screen.getByText("99+")).toBeTruthy();
    // The true figure stays available to assistive tech.
    expect(screen.getByLabelText("120 threads awaiting a reply")).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/admin/NavCountBadge.test.tsx`
Expected: FAIL — cannot resolve `@/components/admin/NavCountBadge`.

- [ ] **Step 3: Implement**

Create `components/admin/NavCountBadge.tsx`:

```tsx
/**
 * A small count pill for a sidebar nav item. Server-safe (no hooks), so the admin layout
 * can render it directly.
 *
 * NOT components/ui/sidebar.tsx's SidebarMenuBadge: that primitive carries
 * `group-data-[collapsible=icon]:hidden`, so it disappears when the sidebar collapses to
 * icons — the one state where an unanswered customer most needs to stay visible. Owning
 * the element here means owning both states, instead of racing two display utilities
 * whose winner depends on stylesheet order rather than class order.
 *
 * `count` <= 0 renders nothing at all. A "0" pill is not information.
 */

import { cn } from "@/lib/utils";

/** Above this, the pill would start widening the nav item. */
const MAX_SHOWN = 99;

export function NavCountBadge({
  count,
  /** Full sentence for assistive tech and the hover title, e.g. "3 threads awaiting a reply". */
  label,
  className,
}: {
  count: number;
  label: string;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={label}
      title={label}
      className={cn(
        // Absolute so it can sit on the icon once the label text is hidden.
        "pointer-events-none absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center",
        "rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums select-none",
        className,
      )}
    >
      {count > MAX_SHOWN ? `${MAX_SHOWN}+` : count}
    </span>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run components/admin/NavCountBadge.test.tsx`
Expected: PASS — all five cases.

- [ ] **Step 5: Full gate, then commit**

```bash
npm test && npm run typecheck && npm run lint
git add components/admin/NavCountBadge.tsx components/admin/NavCountBadge.test.tsx
git commit -m "feat(admin): add NavCountBadge, visible in the collapsed sidebar"
```

---

### Task 5: Wire the badge into the sidebar and the layout

**Files:**
- Modify: `components/admin/AppSidebar.tsx`
- Modify: `app/admin/layout.tsx`

**Interfaces:**
- Consumes: `NavCountBadge` (Task 4), `awaitingReplyCount` (Task 1), `newestMessages` (Task 2).
- Produces: `AppSidebar` gains an optional `awaitingReplyCount?: number` prop.

**`lib/admin/nav.ts` must not be touched.** It is pure data, `lib/admin/palette-items.ts` derives the command palette's destinations from it, and `lib/admin/nav.test.ts` tests it as pure. Putting a live count in there would couple the palette to a database read. `AppSidebar` matches on the href instead. **`nav.test.ts` should need no change, and that is the proof the purity held** — if you find yourself editing it, stop and reconsider.

- [ ] **Step 1: Accept the prop and render the badge**

In `components/admin/AppSidebar.tsx`:

Add the import: `import { NavCountBadge } from "@/components/admin/NavCountBadge";`

Add to the props type, alongside `userRole`:

```tsx
  /**
   * Threads where the customer spoke last. Rendered on the WhatsApp item only. Resolved
   * in app/admin/layout.tsx because this is a client component.
   */
  awaitingReplyCount?: number;
```

…and to the destructured parameter list: `awaitingReplyCount = 0,`.

Then in the `ADMIN_NAV_MAIN.map(...)` block, add the badge for the WhatsApp item only — as a **sibling of `SidebarMenuButton`, immediately after its closing tag** and still inside `<SidebarMenuItem>`.

Placement matters and is not arbitrary. `SidebarMenuItem` is `relative` (the primitive's `group/menu-item relative` at `components/ui/sidebar.tsx:470`), so an absolutely-positioned child anchors to the item — that is what the pill needs. `SidebarMenuButton` is **not** positioned but **is** `overflow-hidden` (see `sidebarMenuButtonVariants`), and it gets `size-8! p-2!` when collapsed. Putting the badge inside the button would therefore have it anchor to the item while being clipped by the button's box — it works today but only by luck. As a sibling it is unclipped, and it mirrors how the stock `SidebarMenuBadge` is meant to be used (a sibling relying on `peer-*` selectors that reference the button).

Find this block:

```tsx
            {ADMIN_NAV_MAIN.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  className={ACTIVE_ACCENT}
                  tooltip={item.label}
                  isActive={navIsActive(pathname, item.href)}
                  render={<Link href={item.href} />}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
```

…and replace it with:

```tsx
            {ADMIN_NAV_MAIN.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  className={ACTIVE_ACCENT}
                  tooltip={item.label}
                  isActive={navIsActive(pathname, item.href)}
                  render={<Link href={item.href} />}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
                {/* Sibling, not a child: the button is overflow-hidden and unpositioned,
                    so the pill anchors to this relative <li> and stays unclipped when the
                    sidebar collapses to icons. */}
                {item.href === "/admin/whatsapp" ? (
                  <NavCountBadge
                    count={awaitingReplyCount}
                    label={
                      awaitingReplyCount === 1
                        ? "1 thread awaiting a reply"
                        : `${awaitingReplyCount} threads awaiting a reply`
                    }
                  />
                ) : null}
              </SidebarMenuItem>
            ))}
```

- [ ] **Step 2: Resolve the count in the layout**

In `app/admin/layout.tsx`, add the imports:

```ts
import { awaitingReplyCount } from "@/lib/admin/action-queue";
import { newestMessages } from "@/lib/whatsapp/conversations";
```

Inside `AdminLayout`, after `const session = await requireAdmin();`:

```ts
  // Resolved here, not in AppSidebar (a client component). `now` is read in this server
  // function and passed in, so nothing downstream reads the clock during render.
  const waiting = awaitingReplyCount(await newestMessages(), Date.now());
```

Pass it: `awaitingReplyCount={waiting}` on `<AppSidebar />`.

- [ ] **Step 3: Verify**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. Confirm `git diff --stat lib/admin/nav.ts lib/admin/nav.test.ts` shows **no changes to either file**.

- [ ] **Step 4: Check it in the running app**

Run `npm run dev`, sign in to `/admin` (the dashboard must be enabled in your local env), and confirm: the badge appears on **WhatsApp** when a thread's last message is inbound, the number matches the overview's "Unanswered messages" group count, and the badge is still visible after collapsing the sidebar with the toggle.

- [ ] **Step 5: Commit**

```bash
git add components/admin/AppSidebar.tsx app/admin/layout.tsx
git commit -m "feat(admin): show an awaiting-reply badge on the WhatsApp nav item"
```

---

### Task 6: Resolve lead names for the inbox

**Files:**
- Modify: `lib/whatsapp/conversations.ts`

**Interfaces:**
- Consumes: `getAdminSupabase` from `lib/admin/data.ts`; `Conversation` from `lib/whatsapp/thread.ts`.
- Produces: `getInbox()` return type gains `leadNames: Record<string, string | null>` — keyed by lead id. Used by `app/admin/whatsapp/page.tsx` in Task 7.

**One query, not one per row.** Collect the distinct non-null `leadId`s off the derived conversations and fetch them with a single `.in()`. Projection is `id, name` only — the leads table holds plenty this has no business reading.

**Tested via `getInbox()`**, reusing the stub Task 2 created at `test/stubs/supabase-chain.ts`. `leadNamesFor` stays **private** — it is an implementation detail of `getInbox()`, and testing through the public function also covers the id collection and de-duplication, which is where the real logic lives. Add `lib/whatsapp/conversations.test.ts` (modify) to this task's files.

Two contracts the tests pin: the leads query is **skipped entirely** when nothing is matched (no wasted round-trip on an all-unmatched inbox), and a failing leads query still returns the conversations — a nameless inbox is degraded but usable, whereas a throw is not.

- [ ] **Step 1: Write the failing tests**

Append to `lib/whatsapp/conversations.test.ts` (created in Task 2 — reuse its `queue`, `calls`, `ok`, `failed` and `waRow` helpers, and add `getInbox` to the existing `import { newestMessages } from "./conversations";`).

Queue order matters: `getInbox()` calls `getAllMessages()` first, then the leads lookup, so the first queued result is the messages and the second is the leads.

```ts
describe("getInbox lead names", () => {
  it("maps lead ids to names", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: "Andrew Blake" }]));
    const { conversations, leadNames } = await getInbox();
    expect(conversations).toHaveLength(1);
    expect(leadNames).toEqual({ L1: "Andrew Blake" });
  });

  it("keeps a null name rather than inventing one", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: null }]));
    const { leadNames } = await getInbox();
    expect(leadNames).toEqual({ L1: null });
  });

  it("skips the leads query entirely when no thread is matched", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: null })]));
    const { leadNames } = await getInbox();
    expect(leadNames).toEqual({});
    expect(calls.map((c) => c.table)).toEqual(["whatsapp_messages"]);
  });

  it("asks for each lead id once, however many messages carry it", async () => {
    queue.push(
      ok([
        waRow({ id: "a", lead_id: "L1", from_number: "+4477001" }),
        waRow({ id: "b", lead_id: "L1", from_number: "+4477001" }),
      ]),
    );
    queue.push(ok([{ id: "L1", name: "Andrew" }]));
    await getInbox();
    const leadsCall = calls.find((c) => c.table === "leads");
    expect(leadsCall?.methods.find((m) => m.name === "in")?.args).toEqual([
      "id",
      ["L1"],
    ]);
  });

  it("selects only id and name from leads", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: "A" }]));
    await getInbox();
    const leadsCall = calls.find((c) => c.table === "leads");
    expect(leadsCall?.methods.find((m) => m.name === "select")?.args).toEqual([
      "id, name",
    ]);
  });

  it("still returns the conversations when the leads query fails", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(failed());
    const { conversations, leadNames } = await getInbox();
    expect(conversations).toHaveLength(1);
    expect(leadNames).toEqual({});
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/whatsapp/conversations.test.ts`
Expected: FAIL — `getInbox()` does not return `leadNames` yet (and typecheck rejects destructuring it).

- [ ] **Step 3: Add the name lookup and extend `getInbox()`**

In `lib/whatsapp/conversations.ts`, add below `newestMessages()`:

```ts
/**
 * Lead id → name, for the ids appearing in a conversation list.
 *
 * One query for the whole inbox rather than one per thread. Projection is deliberately
 * minimal (`id, name`): this exists to label a row, so it has no business reading the
 * rest of the leads table.
 *
 * A name may legitimately be null — the label falls back to the phone number, which is
 * why conversationLabel() takes the contact as its anchor.
 */
async function leadNamesFor(
  leadIds: string[],
): Promise<Record<string, string | null>> {
  if (leadIds.length === 0) return {};
  try {
    const { data, error } = await getAdminSupabase()
      .from("leads")
      .select("id, name")
      .in("id", leadIds);
    if (error || !data) return {};
    const names: Record<string, string | null> = {};
    for (const row of data as { id: string; name: string | null }[]) {
      names[row.id] = row.name;
    }
    return names;
  } catch {
    // A nameless inbox is degraded but usable; a thrown error is not.
    return {};
  }
}
```

Then replace `getInbox()` with:

```ts
/**
 * Inbox = all messages + the derived conversation list + a lead-id → name map so rows can
 * be labelled by person rather than by phone number.
 *
 * `now` is read here (a plain server function) rather than in the page component, so the
 * render stays pure (react-hooks/purity).
 */
export async function getInbox(): Promise<{
  messages: WaMessage[];
  conversations: Conversation[];
  leadNames: Record<string, string | null>;
}> {
  const messages = await getAllMessages();
  const conversations = buildConversations(messages, Date.now());
  const leadIds = [
    ...new Set(
      conversations
        .map((c) => c.leadId)
        .filter((id): id is string => id !== null),
    ),
  ];
  return { messages, conversations, leadNames: await leadNamesFor(leadIds) };
}
```

`Conversation` must be in the type import from `lib/whatsapp/thread` — it already is.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/whatsapp/conversations.test.ts`
Expected: PASS — the six new cases plus Task 2's five.

- [ ] **Step 5: Full gate**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. `app/admin/whatsapp/page.tsx` destructures `getInbox()`, and adding a field is backwards-compatible, so it should still compile untouched.

- [ ] **Step 6: Commit**

```bash
git add lib/whatsapp/conversations.ts lib/whatsapp/conversations.test.ts
git commit -m "feat(admin): resolve lead names for the WhatsApp inbox in one query"
```

---

### Task 7: Restyle `ConversationList` and pass names through

**Files:**
- Modify: `components/admin/ConversationList.tsx` (full rewrite of the component body)
- Modify: `app/admin/whatsapp/page.tsx`

**Interfaces:**
- Consumes: `conversationLabel`, `initialsFor` (Task 3); `leadNames` from `getInbox()` (Task 6); `Avatar` / `AvatarFallback` from `components/ui/avatar.tsx`.
- Produces: `ConversationListItem` gains `leadName: string | null`.

**Adapted from** `shadcnstudio/shadcn-nextjs-admincn-admin-template-free`, `src/views/apps/mail/mail-item.tsx` (MIT). The MIT notice must be retained — the file header comment names the source.

**Use `Avatar`'s `size="lg"` prop** (which is `size-10`, matching the reference) rather than a `className` override. There is no `AvatarImage`: leads have no avatar URL, so the fallback is always what renders.

- [ ] **Step 1: Rewrite `ConversationList`**

Replace the whole of `components/admin/ConversationList.tsx` with:

```tsx
"use client";

/**
 * WhatsApp inbox conversation list with a client-side search filter. Each row links to
 * ?c=<contact>; the active one is highlighted.
 *
 * Rows are labelled by PERSON, not by phone number: the lead's name when the thread is
 * matched to one, the E.164 number otherwise (and always the number on the second line,
 * since that is what identifies the thread).
 *
 * Row treatment adapted from the AdminCN free template's mail item
 * (https://github.com/shadcnstudio/shadcn-nextjs-admincn-admin-template-free,
 * src/views/apps/mail/mail-item.tsx) — MIT licensed, Copyright (c) shadcn/studio.
 * Permission notice retained per the licence.
 */

import { UserRound } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { conversationLabel, initialsFor } from "@/lib/whatsapp/labels";
import { cn } from "@/lib/utils";

export interface ConversationListItem {
  contact: string;
  /** The matched lead's name, when there is one. Null keeps the number as the label. */
  leadName: string | null;
  lastBody: string | null;
  lastAt: string | null;
  count: number;
  windowOpen: boolean;
  leadId: string | null;
  /** True when the customer spoke last — the same rule as the sidebar badge. */
  awaitingReply: boolean;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  // Pinned for the same reason as ChatThread's formatter: an unpinned zone renders
  // differently on the server (UTC) and in a UK browser, which hydrates mismatched.
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
});

export function ConversationList({
  conversations,
  selected,
}: {
  conversations: ConversationListItem[];
  selected: string | null;
}) {
  const [q, setQ] = React.useState("");
  const query = q.trim().toLowerCase();
  // Search matches the name too, now that rows are labelled by person — searching
  // "andrew" should find his thread, not just his number.
  const filtered = query
    ? conversations.filter(
        (c) =>
          c.contact.toLowerCase().includes(query) ||
          (c.leadName ?? "").toLowerCase().includes(query) ||
          (c.lastBody ?? "").toLowerCase().includes(query),
      )
    : conversations;

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Input
        placeholder="Search conversations…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">
            {conversations.length === 0
              ? "No conversations yet."
              : "No conversations match that search."}
          </p>
        ) : (
          filtered.map((c) => {
            const label = conversationLabel({
              leadName: c.leadName,
              contact: c.contact,
            });
            const initials = initialsFor(c.leadName);
            const isSelected = c.contact === selected;
            return (
              <Link
                key={c.contact}
                href={`/admin/whatsapp?c=${encodeURIComponent(c.contact)}`}
                aria-current={isSelected ? "true" : undefined}
                className={cn(
                  "flex w-full items-start gap-3 rounded-md border border-transparent p-3 text-left text-sm transition-colors",
                  isSelected
                    ? "border-border bg-accent"
                    : "hover:bg-muted/40",
                )}
              >
                <Avatar size="lg">
                  <AvatarFallback>
                    {initials ?? (
                      <UserRound className="size-4" aria-hidden="true" />
                    )}
                  </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {label}
                    </span>
                    {c.awaitingReply ? (
                      <span
                        aria-label="Awaiting a reply"
                        title="Awaiting a reply"
                        className="size-2 shrink-0 rounded-full bg-primary"
                      />
                    ) : null}
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {c.lastAt ? timeFmt.format(new Date(c.lastAt)) : ""}
                    </span>
                  </div>
                  {/* The number always shows: it identifies the thread even when a name
                      doesn't, and it's what the ?c= link is keyed on. Suppressed only when
                      it IS the label, to avoid printing it twice. */}
                  {label === c.contact ? null : (
                    <span className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {c.contact}
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="line-clamp-1 min-w-0 flex-1 text-xs text-muted-foreground">
                      {c.lastBody ?? "—"}
                    </span>
                    {!c.windowOpen ? (
                      <Badge
                        variant="secondary"
                        className="shrink-0 px-1.5 py-0 text-[10px]"
                      >
                        closed
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Pass names and the awaiting flag from the page**

In `app/admin/whatsapp/page.tsx`, destructure `leadNames` and extend the mapped items. Replace the `getInbox()` destructure and the `<ConversationList … />` props:

```tsx
  const { messages: all, conversations, leadNames } = await getInbox();
```

```tsx
        <ConversationList
          conversations={conversations.map((c) => ({
            contact: c.contact,
            leadName: c.leadId ? (leadNames[c.leadId] ?? null) : null,
            lastBody: c.lastBody,
            lastAt: c.lastAt,
            count: c.count,
            windowOpen: c.windowOpen,
            leadId: c.leadId,
            // Same rule the sidebar badge counts, so the dot and the badge agree.
            awaitingReply: c.lastDirection === "inbound",
          }))}
          selected={selected}
        />
```

- [ ] **Step 3: Verify**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. Typecheck is what catches a missed field on `ConversationListItem`.

- [ ] **Step 4: Check it in the running app**

`npm run dev` → `/admin/whatsapp`. Confirm: a lead-matched thread shows the person's **name** with the number beneath it; an unmatched thread shows the number once and not twice; the avatar shows initials for named leads and a person icon otherwise; a thread whose last message is inbound shows the amber dot; searching a name filters correctly.

- [ ] **Step 5: Commit**

```bash
git add components/admin/ConversationList.tsx app/admin/whatsapp/page.tsx
git commit -m "feat(admin): label inbox rows by person and restyle the conversation list"
```

---

### Task 8: `ChatThread` header, day separators and a labelled status

**Files:**
- Modify: `components/admin/ChatThread.tsx`
- Test: `components/admin/ChatThread.test.tsx`

**Interfaces:**
- Consumes: `conversationLabel`, `initialsFor`, `dayLabel` (Task 3); `Avatar` / `AvatarFallback`; `Badge`.
- Produces: `ChatThread` gains an optional `leadName?: string | null` prop.

**Do not touch** the composer, `ChannelToggle`, the send confirm, the 24h gate, or the `mergeThreadMessages` effect. That effect carries an optimistic row forward for the send route's `persisted: false` branch — Twilio delivered the message but the INSERT failed, so losing the bubble would invite a second send to a real customer. The existing test pins this; it must stay green.

- [ ] **Step 1: Write the failing tests**

Append to `components/admin/ChatThread.test.tsx`. Add `leadName` usage via a new render helper — do **not** modify the existing `renderThread`, whose calls the current tests depend on.

```tsx
describe("thread header", () => {
  it("names the person when the thread is matched to a lead", () => {
    render(
      <ChatThread
        contact={CONTACT}
        leadName="Andrew Blake"
        leadId="11111111-1111-4111-8111-111111111111"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText("Andrew Blake")).toBeTruthy();
    // The number stays visible — it identifies the thread.
    expect(screen.getByText(CONTACT)).toBeTruthy();
  });

  it("falls back to the number when there is no lead name", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText(CONTACT)).toBeTruthy();
  });

  it("links to the lead only when there is a leadId", () => {
    const { unmount } = render(
      <ChatThread
        contact={CONTACT}
        leadName="Andrew Blake"
        leadId="11111111-1111-4111-8111-111111111111"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    const link = screen.getByRole("link", { name: /view lead/i });
    expect(link.getAttribute("href")).toBe(
      "/admin/leads/11111111-1111-4111-8111-111111111111",
    );
    unmount();

    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.queryByRole("link", { name: /view lead/i })).toBeNull();
  });

  it("shows a day separator once per calendar day", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[
          msg({ id: "a", sent_at: "2026-07-28T09:00:00.000Z" }),
          msg({ id: "b", sent_at: "2026-07-28T10:00:00.000Z" }),
          msg({ id: "c", sent_at: "2026-07-29T09:00:00.000Z" }),
        ]}
        windowOpen={true}
      />,
    );
    // Two messages on the 28th share one separator.
    expect(screen.getAllByText("Tue 28 Jul")).toHaveLength(1);
    expect(screen.getAllByText("Wed 29 Jul")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/admin/ChatThread.test.tsx`
Expected: FAIL — `leadName` is not a known prop (typecheck), and the header/separator text is not found.

- [ ] **Step 3: Add the prop, the header and the separators**

In `components/admin/ChatThread.tsx`:

Add imports:

```tsx
import Link from "next/link";
import { UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { conversationLabel, dayLabel, initialsFor } from "@/lib/whatsapp/labels";
```

Add to the props type and destructuring, next to `leadId`:

```tsx
  /** The matched lead's name, when there is one. Null keeps the number as the label. */
  leadName?: string | null;
```

Derive the header label once, next to the existing `channelLabel` / `canSendOnChannel` consts just above the `return (`:

```tsx
  // The person, or the number when the thread isn't matched to a lead.
  const headerLabel = conversationLabel({ leadName, contact: contact ?? "" });
```

Immediately inside the returned `<div className="flex h-full min-h-0 flex-col">`, **above** the message-list div, insert the header:

```tsx
      {/* Who you're talking to. Before this the pane opened straight into the bubbles, so
          a thread identified nobody and offered no route to the lead. */}
      <div className="mb-3 flex items-start gap-3 border-b border-border pb-3">
        <Avatar size="lg">
          <AvatarFallback>
            {initialsFor(leadName) ?? (
              <UserRound className="size-4" aria-hidden="true" />
            )}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold">
              {headerLabel}
            </span>
            <Badge
              variant={windowOpen ? "secondary" : "outline"}
              className="shrink-0 px-1.5 py-0 text-[10px]"
            >
              {windowOpen ? "24h window open" : "24h window closed"}
            </Badge>
          </div>
          {/* Suppressed when the number IS the label, so an unmatched thread doesn't
              print it twice — same rule as the conversation list. */}
          {contact && headerLabel !== contact ? (
            <div className="truncate text-xs text-muted-foreground tabular-nums">
              {contact}
            </div>
          ) : null}
        </div>
        {leadId ? (
          <Link
            href={`/admin/leads/${leadId}`}
            className="shrink-0 text-xs text-primary underline-offset-4 hover:underline"
          >
            View lead
          </Link>
        ) : null}
      </div>
```

Then replace the **entire message-list block** in one go — the day separators need the map index, which means wrapping each bubble in a fragment, and the status line changes inside the same block. Doing it as one replacement avoids a half-rewritten JSX tree.

Find this block (it directly follows the header you just inserted):

```tsx
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages.</p>
        ) : (
          messages.map((m) => {
            const outbound = m.direction === "outbound";
            const at = m.sent_at ? new Date(m.sent_at) : null;
            return (
              <div
                key={m.id}
                className={cn(
                  "flex flex-col gap-1",
                  outbound ? "items-end" : "items-start",
                )}
              >
                <div
                  className={cn(
                    "max-w-[80%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap",
                    outbound
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground",
                  )}
                >
                  {m.body}
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className="px-1.5 py-0 text-[10px]"
                  >
                    {m.channel ?? "whatsapp"}
                  </Badge>
                  <span>{at ? timeFmt.format(at) : "—"}</span>
                  {m.status ? <span>· {m.status}</span> : null}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>
```

…and replace it with:

```tsx
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No messages in this thread yet.
          </p>
        ) : (
          messages.map((m, i) => {
            const outbound = m.direction === "outbound";
            const at = m.sent_at ? new Date(m.sent_at) : null;
            // A separator whenever the calendar day changes, and before the first
            // message. dayLabel pins Europe/London, so server and browser agree on
            // which day a late-evening message belongs to.
            const day = dayLabel(m.sent_at);
            const prevDay = i === 0 ? null : dayLabel(messages[i - 1].sent_at);
            const showDay = day !== null && day !== prevDay;
            return (
              <React.Fragment key={m.id}>
                {showDay ? (
                  <div className="flex items-center gap-2 py-1">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-[10px] font-medium text-muted-foreground uppercase">
                      {day}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                ) : null}
                <div
                  className={cn(
                    "flex flex-col gap-1",
                    outbound ? "items-end" : "items-start",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[80%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap",
                      outbound
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground",
                    )}
                  >
                    {m.body}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge
                      variant="secondary"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {m.channel ?? "whatsapp"}
                    </Badge>
                    <span className="tabular-nums">
                      {at ? timeFmt.format(at) : "—"}
                    </span>
                    {/* Labelled rather than a bare "· queued": a delivery failure is how
                        a UK SMS geo-permission block becomes visible, so it has to read
                        as a state and not as debug output. */}
                    {m.status ? (
                      <span
                        className={cn(
                          "capitalize",
                          m.status === "failed" && "text-destructive",
                        )}
                      >
                        · {m.status}
                      </span>
                    ) : null}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={endRef} />
      </div>
```

The only structural changes are the `(m, i)` signature, the `React.Fragment` wrapper carrying `key={m.id}` (which the inner `<div>` therefore loses), and the added indentation on everything inside it. `Badge`, `cn`, `timeFmt`, `endRef` and `React` are all already imported in this file — do not re-add them.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run components/admin/ChatThread.test.tsx`
Expected: PASS — the four new cases **and** the pre-existing live-re-sync tests.

- [ ] **Step 5: Pass the name from the page**

In `app/admin/whatsapp/page.tsx`, add to the `<ChatThread … />` props:

```tsx
              leadName={active.leadId ? (leadNames[active.leadId] ?? null) : null}
```

- [ ] **Step 6: Full gate, then commit**

```bash
npm test && npm run typecheck && npm run lint
git add components/admin/ChatThread.tsx components/admin/ChatThread.test.tsx app/admin/whatsapp/page.tsx
git commit -m "feat(admin): give the chat thread a header, day separators and a labelled status"
```

---

### Task 9: `PageHeader` on the two pages missing it

**Files:**
- Modify: `app/admin/whatsapp/page.tsx`
- Modify: `app/admin/admins/page.tsx`

**Interfaces:**
- Consumes: `PageHeader({ title, description?, icon?, actions?, className? })` from `components/admin/PageHeader.tsx`.
- Produces: nothing new.

Every other admin route goes through `PageHeader`. `/admin/whatsapp` uses a bare `<h1>` and `/admin/admins` has no header at all. Icons come from the same lucide components `lib/admin/nav.ts` already uses for those routes, so the header icon matches the sidebar icon by construction.

- [ ] **Step 1: WhatsApp page**

In `app/admin/whatsapp/page.tsx`, add the imports:

```tsx
import { MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
```

Replace the bare title row:

```tsx
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">WhatsApp</h1>
        <AutoRefresh />
      </div>
```

with:

```tsx
      {/* AutoRefresh belongs in the actions slot — it's a status affordance for this
          page, not part of the title. */}
      <PageHeader
        title="WhatsApp"
        description="Inbound and outbound customer messages. Replies are limited to Twilio's 24-hour window."
        icon={MessageCircle}
        actions={<AutoRefresh />}
      />
```

- [ ] **Step 2: Admins page**

In `app/admin/admins/page.tsx`, add:

```tsx
import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
```

Replace the bare heading — it is line 60, the first child of the `<div className="space-y-6">` returned at line 58:

```tsx
      <h1 className="text-xl font-semibold">Admins</h1>
```

with:

```tsx
      <PageHeader
        title="Admins"
        description="Who can reach the dashboard. Invites collect an email only — names are self-serve."
        icon={ShieldCheck}
      />
```

Keep the Invite card and the table exactly where they are.

- [ ] **Step 3: Verify**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. Then `npm run dev` and confirm both pages now show the amber icon chip, title and description in the same rhythm as `/admin` and `/admin/leads`, and that `AutoRefresh` still ticks on the inbox.

- [ ] **Step 4: Commit**

```bash
git add app/admin/whatsapp/page.tsx app/admin/admins/page.tsx
git commit -m "feat(admin): bring the WhatsApp and Admins pages into the shared PageHeader rhythm"
```

---

### Task 10: Record the decision and correct the Studio registry docs

**Files:**
- Modify: `.claude/rules/admin-dashboard.md`
- Modify: `.claude/rules/design-system.md`

**Interfaces:** none — documentation only.

These are the two things that must not have to be re-derived. Both were settled during brainstorming; the spec's §7 is the source.

- [ ] **Step 1: Record that admin-created leads are out of scope**

In `.claude/rules/admin-dashboard.md`, add a bullet in the same voice as the surrounding ones (the file uses `**Bold lead-in** — prose` bullets). Place it after the "Upload links (CIS intake, from the lead page)" bullet, since that is the flow it completes:

```markdown
- **Creating a lead from the dashboard is deliberately NOT built, and will not be** — a lead originates only from the public calculator (`consent_method = web_form`), a Meta lead form (`meta_lead_form`), or a cohort import through [scripts/import-lead-cohort.ts](../../scripts/import-lead-cohort.ts), which refuses to run without provenance arguments. No third `consent_method` value will be added for an admin-typed lead. The reason is that `getLeadStore().save()` refuses `consent: false` and `consentAt` is the moment consent was actually **given**, not the moment an admin typed a form — so an admin-created lead would have to invent one or the other, and a verbal phone consent is neither permitted value. Under UK GDPR Art. 7(1) the ability to *demonstrate* consent is the entire purpose of that column, so synthesising a value to unlock a convenience form trades a defensible consent record for a form nobody asked for. Where a subbie rings in, send them the calculator link or capture them into a cohort with real evidence. Note the shape of the trap: minting an upload link for an existing lead is already one click, which makes "just add a create form" look like a small increment when it is actually the one step that fabricates the record.
```

- [ ] **Step 2: Correct the Studio registry claims**

In `.claude/rules/design-system.md`, the "Premium content (Shadcn Studio Pro)" paragraph states the project `style` must be `new-york-v4` and gives `@ss-blocks/hero-01` as the example. Both are wrong. Replace the requirements sentence and the example with:

```markdown
**Requirements:** auth comes from `EMAIL` + `LICENSE_KEY` in the **git-ignored `.env`** (build-time only, not app runtime — see `.env.example`), and Studio components may embed `images.unsplash.com` URLs (allow-listed in [next.config.ts](../../next.config.ts)). The registry serves the project's current **`base-nova`** style — verified 2026-08-04, `https://shadcnstudio.com/r/blocks/base-nova/empty-state-01.json` returns 200, as does the `new-york-v4` path. An earlier version of this rule claimed `new-york-v4` was *required*; it is not, and that claim reads as a blocker on using Studio at all.

**Slug scheme:** the registry name is the catalogue slug plus a two-digit variant — `empty-state-01`, `dashboard-header-01`, `hero-section-01`, `statistics-component-01` (variants run to at least `-06`). A bare slug 404s, and so does `hero-01`, which this rule previously gave as the example. Browse the real names at <https://shadcnstudio.com/blocks>.

**There is no chat or inbox block.** Verified 2026-08-04: every chat-shaped slug 404s, and the only chat-adjacent catalogue entries are `marketing-ui/ai-chat-bubble-component` and `marketing-ui/video-call-component`. The AdminCN template's chat page is Pro-only. For a two-pane list+thread surface, the free template's **mail app** is the reference — `shadcnstudio/shadcn-nextjs-admincn-admin-template-free`, `src/views/apps/mail/*`, MIT, so it can be adapted with its permission notice retained. That is what `components/admin/ConversationList.tsx` and `components/admin/ChatThread.tsx` are adapted from.

**Blocks are `registry:block`, so check what they write before adding one.** `empty-state-01`, for instance, installs a demo route at `app/empty-state-01/page.tsx` plus a `components/shadcn-studio/blocks/…` tree, and its component imports `@/registry/icons/icon-placeholder`, which does not exist here — an immediately broken build for six lines of dashed-border markup.
```

Keep the existing "Re-theme anything you pull to the brand" sentence — it still applies.

- [ ] **Step 3: Verify**

Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS. This task changes only Markdown, so nothing should move — but the Global Constraint is "every commit runs all three", and a docs commit is not an exception worth carving out. Then re-read both edited bullets to check the relative link depths resolve from `.claude/rules/` (i.e. `../../` reaches the repo root).

- [ ] **Step 4: Commit**

```bash
git add .claude/rules/admin-dashboard.md .claude/rules/design-system.md
git commit -m "docs(admin): record the admin-created-lead decision and fix the Studio registry facts"
```

---

### Task 11: Final verification and PR

**Files:** none — verification only.

- [ ] **Step 1: Full gate including the build**

```bash
npm test && npm run typecheck && npm run lint && npm run build
```
Expected: all four PASS. `npm run build` is required here and was deferred until now because it is the slow one.

- [ ] **Step 2: Confirm the invariants the spec named**

```bash
# nav.ts stayed pure data — no diff at all in either file.
git diff origin/develop --stat lib/admin/nav.ts lib/admin/nav.test.ts
# No migration, no new API route.
git diff origin/develop --name-only | grep -E 'supabase/migrations|app/api' || echo "none - correct"
```
Expected: the first prints nothing; the second prints `none - correct`.

- [ ] **Step 3: Walk the app once**

`npm run dev`, then: `/admin` (queue count), `/admin/whatsapp` (names, avatars, header, View lead, separators, badge agreement with the queue), collapse the sidebar (badge still visible), `/admin/admins` (header). Confirm sending a reply still works end to end if a test number is available.

- [ ] **Step 4: Push and open the PR**

The PR title **is** the squashed commit message, so it must be a Conventional Commit.

```bash
git push
gh pr create --base develop \
  --title "feat(admin): add an awaiting-reply badge and rework the WhatsApp inbox" \
  --body "$(cat <<'EOF'
Implements docs/superpowers/specs/2026-08-04-admin-dashboard-improvements-design.md.

- Sidebar badge counting threads awaiting a reply, reusing buildUnansweredInbound so it
  cannot disagree with the overview's action queue. No read state, no new API surface.
- One capped message read shared by the overview and the badge, replacing overview.ts's
  private copy.
- The inbox is labelled by person: lead names in the conversation list, a thread header
  with the name, number, 24h-window state and a link to the lead.
- Day separators and a labelled delivery status in the thread.
- PageHeader on /admin/whatsapp and /admin/admins, the two pages that lacked it.
- Records the decision that admin-created leads are permanently out of scope, and fixes
  two wrong claims about the Shadcn Studio registry in the design-system rule.

No migration, no new API route, no new audit action.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## Notes for whoever executes this

**If the component tests fail with `Cannot read properties of null (reading 'useContext')` in `AutoRefresh`/`ChatThread`/`CommandPalette`,** the problem is almost certainly a stray git worktree under `.claude/worktrees/`, not the component code. `vitest.config.ts` excludes `**/.claude/worktrees/**` for exactly this reason; those checkouts have no `node_modules`, so React resolves to null and the whole suite doubles up. Check for leftover worktrees before debugging the component.

**Task order matters in three places only:** Task 1 before Task 5 (the layout imports `awaitingReplyCount`), Task 2 before Task 5 (imports `newestMessages`), and Task 3 before Tasks 7 and 8 (both import the label helpers). Task 6 before Task 7 (the page needs `leadNames`). Tasks 9, 10 and 11 are independent of the rest, except that 11 comes last.
