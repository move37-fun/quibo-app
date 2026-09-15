# Journey Step Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make it possible to see, for any lead, which step of the journey they reached and which they actually completed, and to read the drop-off across all leads without hand-writing SQL.

**Architecture:** A second, explicitly named server-side door (`recordStationVisit`) writes `station_viewed` rows into the existing `events` table from the six pages that already resolve a lead id server-side. Reading combines those visit rows ("reached") with the artefact counts the customer rail already derives ("completed"), per lead on the admin lead detail page and in aggregate on `/admin`. No migration, no new table, no backfill.

**Tech Stack:** Next.js 16 App Router (Server Components), TypeScript strict, Vitest, Supabase (service-role), Tailwind v4, shadcn/ui `base-nova` on Base UI.

**Spec:** [docs/superpowers/specs/2026-09-15-journey-step-tracking-design.md](../specs/2026-09-15-journey-step-tracking-design.md)

## Global Constraints

- **Spelling: code is American English, prose is British.** `#555` (6a33cbe) settled this repo-wide. Our own identifiers use American spelling (`normalize`, `categorize`); comments, copy and docs use British (`organise`, `behaviour`, `licence` noun). ⚠️ Two current names look inconsistent and are both correct: `loadCaseArtefacts` (British, function) returns `JourneyArtifacts` (American, type). **Do not "fix" either.**
- **No em dashes in strings or JSX prose** under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. `npm run check:no-em-dash` fails the build as its own CI step. Comments and `describe()` titles keep theirs. The en dash `–` is untouched and is correct in a date range.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Work on `feature/journey-step-tracking`, open a PR into `develop`.
- **No green, no commit:** `npm test`, `npm run typecheck` before every commit.
- **Comment on changes:** new functions and non-obvious logic get a brief comment explaining intent or the "why", per `~/.claude/rules/comment-on-changes.md`.
- **Add a test alongside any behaviour change.** Pure modules are unit-tested directly; wiring is tested for wiring.

## Prerequisite (once, before Task 1)

⚠️ **This worktree has no `node_modules`.** `npm test`, `npm run typecheck` and `npm run build` all fail for unrelated reasons until you install, and the failure message will blame the wrong thing.

```bash
cd /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/journey-step-tracking
npm ci
```

⚠️ Node must match `.nvmrc` (24.15.0). On shell Node 25 `npm ci` fails blaming jsdom and leaves a stale `node_modules`, so checks then run green against old versions.

---

### Task 1: The server-side write door

**Files:**
- Create: `lib/events/station-visit.ts`
- Create: `lib/events/station-visit.test.ts`
- Modify: `lib/analytics/track.ts` (add `station_viewed` to the `TrackEvent` union)
- Modify: `lib/privacy/erasure-map.ts:116-121` (the `events` entry's `why`)

**Interfaces:**
- Consumes: `getEventStore()`, `AppEvent` from `lib/events/store.ts`; `JourneyStation` from `lib/journey/stations.ts`
- Produces:
  - `recordStationVisit(leadId: string, station: JourneyStation): Promise<void>`
  - `STATION_VISIT_EVENT = "station_viewed"` (const)
  - `STATION_VISIT_SESSION = "server:station-visit"` (const)

**Why a sentinel session id.** `events.session_id` is `text not null` (`20260625130000_add_event_tracking.sql`) and a server render has no browser session. Reading `qb_sid` is forbidden (CLAUDE.md: never fall back to it for analytics). A constant sentinel is safe because **nothing reads `events.session_id`** anywhere in `lib`, `scripts` or `app` (verified 15 Sep 2026; every other `session_id` hit is `leads.session_id` or `bank_statement_uploads.session_id`). Exporting the constant lets any future reader exclude it in one place.

**Why it is awaited.** On Cloudflare Workers an un-awaited promise can be dropped when the response finishes, so a fire-and-forget insert would land only sometimes. These pages already make two or three awaited Supabase round trips; one more insert is proportionally small, and a row that reliably exists beats a page that is 50ms faster. It must still never throw into a render.

- [ ] **Step 1: Write the failing test**

Create `lib/events/station-visit.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEvent } from "@/lib/events/store";

const saved: AppEvent[] = [];
let saveImpl: (e: AppEvent) => Promise<{ ok: boolean }> = async (e) => {
  saved.push(e);
  return { ok: true };
};

vi.mock("@/lib/events/store", () => ({
  getEventStore: () => ({ save: (e: AppEvent) => saveImpl(e) }),
}));

import {
  STATION_VISIT_EVENT,
  STATION_VISIT_SESSION,
  recordStationVisit,
} from "@/lib/events/station-visit";

beforeEach(() => {
  saved.length = 0;
  saveImpl = async (e) => {
    saved.push(e);
    return { ok: true };
  };
});

describe("recordStationVisit", () => {
  it("writes one station_viewed row carrying the lead and the station", async () => {
    await recordStationVisit("lead-1", "cis_documents");

    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({
      type: STATION_VISIT_EVENT,
      sessionId: STATION_VISIT_SESSION,
      leadId: "lead-1",
      payload: { station: "cis_documents" },
    });
  });

  it("uses a sentinel session id that cannot be mistaken for a browser session", () => {
    // The column is NOT NULL and these rows have no session. The sentinel is what
    // a future reader excludes on; a qb_sid here would be a consent violation.
    expect(STATION_VISIT_SESSION).toBe("server:station-visit");
  });

  it("never throws when the store fails, so a render cannot break", async () => {
    saveImpl = async () => {
      throw new Error("supabase down");
    };

    await expect(
      recordStationVisit("lead-1", "questions"),
    ).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
npx vitest run lib/events/station-visit.test.ts
```

Expected: FAIL, "Failed to resolve import @/lib/events/station-visit".

- [ ] **Step 3: Write the implementation**

Create `lib/events/station-visit.ts`:

```ts
/**
 * The SECOND door into the `events` table, for journey progress.
 *
 * ⛔ NOT ANALYTICS, AND DELIBERATELY NOT `track()`. `track()` is browser-only by
 * construction (it returns early when `window` is undefined), so any
 * server-recorded event bypasses it necessarily. Rather than smuggle that, this
 * is a named door with different rules: no consent gate, no browser session, no
 * `sessionKnown`. It records that we served a journey page to a lead who is
 * holding our link, which is first-party record-keeping about a claim they asked
 * us to handle, not telemetry about a visitor.
 *
 * WHY THE LEAD ID NEVER LEAVES THE SERVER. Attributing this from the browser
 * would need the lead id in the browser, which Stage 1 deliberately removed (see
 * components/journey/JourneyRail.tsx). Every call site already resolves the lead
 * server-side from the token or the session.
 *
 * ⚠️ IT IS AWAITED. On Cloudflare Workers an un-awaited promise can be dropped
 * when the response finishes, so fire-and-forget would land only sometimes. It
 * must never throw into a render, hence the catch-all.
 */
import { getEventStore } from "@/lib/events/store";
import type { JourneyStation } from "@/lib/journey/stations";

/** The one event type this door writes. */
export const STATION_VISIT_EVENT = "station_viewed";

/**
 * Sentinel for the NOT NULL `events.session_id`, which these rows have no honest
 * value for.
 *
 * ⚠️ NEVER PUT `qb_sid` HERE. It is the functional cookie, held by anyone who
 * captured a lead, so using it would stitch journey rows to someone who declined
 * analytics. Nothing reads `events.session_id` today; this constant is what a
 * future reader excludes on if that changes.
 */
export const STATION_VISIT_SESSION = "server:station-visit";

/** Record that `leadId` was served the page for `station`. Never throws. */
export async function recordStationVisit(
  leadId: string,
  station: JourneyStation,
): Promise<void> {
  try {
    await getEventStore().save({
      type: STATION_VISIT_EVENT,
      sessionId: STATION_VISIT_SESSION,
      leadId,
      payload: { station },
    });
  } catch {
    // A progress record must never break a subbie's upload page.
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run lib/events/station-visit.test.ts
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Add the event to the vocabulary**

In `lib/analytics/track.ts`, add to the `TrackEvent` union, after `"page_view"`:

```ts
  // Fired SERVER-SIDE by lib/events/station-visit.ts, NOT by track(), when a
  // journey page is served to a known lead. Listed here so the event vocabulary
  // stays in one place; nothing in this file emits it.
  | "station_viewed"
```

- [ ] **Step 6: Correct the erasure map**

In `lib/privacy/erasure-map.ts`, replace the `why` of the `events` entry (currently "Analytics rows survive with lead_id nulled. Payloads carry trade/town and calculator figures, never identity. Nulling arguably anonymises them, but that is a judgement to record rather than assume.") with:

```ts
    why: "Rows survive with lead_id nulled. TWO KINDS NOW LIVE HERE, and only one is analytics. Browser telemetry (calc_done, page_view, lead_captured) carries trade/town and calculator figures, never identity. Since 2026-09-15 the table ALSO carries `station_viewed` rows written server-side by lib/events/station-visit.ts: per-lead journey progress, no consent gate and no browser session, identified only by lead_id. Nulling that FK removes the only identity on them, so nulling arguably anonymises both kinds, but that is a judgement to record rather than assume.",
```

- [ ] **Step 7: Verify the erasure map's own tests still pass**

```bash
npx vitest run lib/privacy/erasure-map.test.ts
```

Expected: PASS. If a test pins the old wording, update the expectation to the new string, not the other way round.

- [ ] **Step 8: Typecheck and commit**

```bash
npm run typecheck
git add lib/events/station-visit.ts lib/events/station-visit.test.ts lib/analytics/track.ts lib/privacy/erasure-map.ts
git commit -m "feat(journey): add a server-side door for recording station visits"
```

---

### Task 2: Wire the six call sites

**Files:**
- Modify: `app/estimate/[token]/page.tsx` (lead id already at `leadId`, ~line 94)
- Modify: `app/upload/[token]/page.tsx` (lead id already at `progressLeadId`, ~line 73)
- Modify: `app/upload/[token]/bank/page.tsx`
- Modify: `app/upload/[token]/questions/page.tsx`
- Modify: `app/dashboard/questions/page.tsx`
- Modify: `app/dashboard/return/page.tsx`
- Test: the existing `page.test.tsx` beside each page

**Interfaces:**
- Consumes: `recordStationVisit(leadId, station)` from Task 1
- Produces: nothing new. This task only creates data.

**Station per page:**

| Page | Station |
| --- | --- |
| `app/estimate/[token]/page.tsx` | `estimate` |
| `app/upload/[token]/page.tsx` | `cis_documents` |
| `app/upload/[token]/bank/page.tsx` | `bank_documents` |
| `app/upload/[token]/questions/page.tsx` | `questions` |
| `app/dashboard/questions/page.tsx` | `questions` |
| `app/dashboard/return/page.tsx` | `form` |

⚠️ `ai_review` has **no page yet**. `/upload/[token]/review` is designed in `#556` (`docs/superpowers/specs/2026-09-14-token-journey-flow-redesign-design.md`) but not built. Until it lands, `ai_review` is reachable as an artefact (`parsedStatementCount > 0`) and never as a visit. **Do not invent the page here.**

⚠️ **Guard on a non-null lead id.** Every one of these pages can render with no lead (an expired or unknown token, a session with no adoptable case). Calling with `null` would throw or write a junk row.

- [ ] **Step 1: Write the failing wiring test for the CIS page**

Add to `app/upload/[token]/page.test.tsx`:

```ts
it("records a cis_documents station visit for the resolved lead", async () => {
  // The page resolves the lead server-side from the token; the visit must carry
  // that id, never one supplied by the browser.
  await renderPage({ token: "tok-1" });

  expect(recordStationVisit).toHaveBeenCalledWith("lead-1", "cis_documents");
});

it("records nothing when the token resolves no lead", async () => {
  await renderPage({ token: "expired", lead: null });

  expect(recordStationVisit).not.toHaveBeenCalled();
});
```

Add the mock beside the file's existing mocks:

```ts
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));
```

⚠️ Read the file's existing `renderPage` helper and mock setup first and match them. The shape above is illustrative of the assertions, not of that file's harness.

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run "app/upload/[token]/page.test.tsx"
```

Expected: FAIL, `recordStationVisit` not called.

- [ ] **Step 3: Wire the CIS page**

In `app/upload/[token]/page.tsx`, after `progressLeadId` is resolved and before the artefact load:

```tsx
  // Record that this step was OPENED, which no artefact can show. A subbie who
  // opens this page and uploads nothing is otherwise indistinguishable from one
  // who never clicked their link, and that gap is the drop-off signal itself.
  if (progressLeadId) await recordStationVisit(progressLeadId, "cis_documents");
```

with the import:

```ts
import { recordStationVisit } from "@/lib/events/station-visit";
```

- [ ] **Step 4: Run it to verify it passes**

```bash
npx vitest run "app/upload/[token]/page.test.tsx"
```

Expected: PASS.

- [ ] **Step 5: Repeat steps 1 to 4 for each remaining page**

The variable names are **not** uniform and each line below is exact, verified against the files on 15 Sep 2026. One-line comment from here on; do not paste the full three-line comment six times.

`app/estimate/[token]/page.tsx` (after `leadId` at ~line 94):

```tsx
  // Records that the step was opened, which no artefact can show.
  if (leadId) await recordStationVisit(leadId, "estimate");
```

`app/upload/[token]/bank/page.tsx` (after `progressLeadId` at ~line 66):

```tsx
  // Records that the step was opened, which no artefact can show.
  if (progressLeadId) await recordStationVisit(progressLeadId, "bank_documents");
```

`app/upload/[token]/questions/page.tsx` (after `leadId` at ~line 123):

```tsx
  // Records that the step was opened, which no artefact can show.
  if (leadId) await recordStationVisit(leadId, "questions");
```

`app/dashboard/questions/page.tsx` (after the `if (!selectedCase) redirect("/dashboard");` at ~line 228):

```tsx
  // Records that the step was opened, which no artefact can show. No guard: the
  // redirect above already sent away a session with no matched case.
  await recordStationVisit(selectedCase.leadId, "questions");
```

`app/dashboard/return/page.tsx` (after the `if (!selectedCase) redirect("/dashboard");` at ~line 64):

```tsx
  // Records that the step was opened, which no artefact can show. No guard: the
  // redirect above already sent away a session with no matched case.
  await recordStationVisit(selectedCase.leadId, "form");
```

⚠️ Both dashboard pages resolve the lead through `cases.find((c) => c.leadId === selectedId)` and then `redirect()` when it is undefined, so `selectedCase` is non-null past that line. Place the call **after** the redirect, never before, or you will record a visit for a case the session never matched.

- [ ] **Step 6: Run the whole suite, typecheck, commit**

```bash
npm test
npm run typecheck
git add app/
git commit -m "feat(journey): record a station visit on every page that resolves a lead"
```

---

### Task 3: The per-lead journey model (pure)

**Files:**
- Create: `lib/journey/lead-journey.ts`
- Create: `lib/journey/lead-journey.test.ts`
- Modify: `lib/journey/stations.ts` (export `hasArtifact`)

**Interfaces:**
- Consumes: `JourneyStation`, `JOURNEY_STATIONS`, `JOURNEY_STATION_COPY`, `JourneyKnowledge`, and `hasArtifact` (newly exported) from `lib/journey/stations.ts`
- Produces:
  - `type StationProgress = "completed" | "reached" | "not_reached"`
  - `interface LeadJourneyStation { station: JourneyStation; label: string; progress: StationProgress }`
  - `leadJourneyFrom(knowledge: JourneyKnowledge, visited: ReadonlySet<JourneyStation>): LeadJourneyStation[]`

**Why `hasArtifact` is exported rather than reimplemented.** It is the single definition of "this station's artefact is present". A second copy in admin is how admin and the customer rail start disagreeing about what we hold, which is exactly the class of bug the rail's own header warns about. One word changes; no behaviour does.

- [ ] **Step 1: Export `hasArtifact`**

In `lib/journey/stations.ts`, change `function hasArtifact(` to `export function hasArtifact(` and extend its doc comment:

```ts
/**
 * Whether this station's own artefact is present.
 *
 * Named `hasArtifact` rather than `artifactPresent` only so it cannot shadow
 * `JourneyRailModel.artifactPresent`, the field it populates.
 *
 * ⚠️ EXPORTED SO ADMIN SHARES IT (lib/journey/lead-journey.ts). A second copy of
 * this mapping is how the admin view and the customer rail start disagreeing
 * about what we hold.
 */
```

- [ ] **Step 2: Write the failing test**

Create `lib/journey/lead-journey.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { JourneyArtifacts, JourneyStation } from "@/lib/journey/stations";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";

const artifacts = (over: Partial<JourneyArtifacts> = {}): JourneyArtifacts => ({
  cisDocumentsReceived: false,
  statementBatchCount: 0,
  parsedStatementCount: 0,
  answerCount: 0,
  declarationCount: 0,
  ...over,
});

const known = (over: Partial<JourneyArtifacts> = {}) =>
  ({ kind: "known", artifacts: artifacts(over) }) as const;

const visited = (...s: JourneyStation[]) => new Set<JourneyStation>(s);

const progressOf = (rows: ReturnType<typeof leadJourneyFrom>, s: JourneyStation) =>
  rows.find((r) => r.station === s)?.progress;

describe("leadJourneyFrom", () => {
  it("returns all six stations in order", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(rows.map((r) => r.station)).toEqual([
      "estimate",
      "cis_documents",
      "bank_documents",
      "ai_review",
      "questions",
      "form",
    ]);
  });

  it("marks a station completed when its artefact is present", () => {
    const rows = leadJourneyFrom(known({ cisDocumentsReceived: true }), visited());

    expect(progressOf(rows, "cis_documents")).toBe("completed");
  });

  // THE WHOLE POINT: opened the page, sent nothing.
  it("marks a visited station with no artefact as reached, not completed", () => {
    const rows = leadJourneyFrom(known(), visited("cis_documents"));

    expect(progressOf(rows, "cis_documents")).toBe("reached");
  });

  it("prefers completed over reached when both are true", () => {
    const rows = leadJourneyFrom(
      known({ cisDocumentsReceived: true }),
      visited("cis_documents"),
    );

    expect(progressOf(rows, "cis_documents")).toBe("completed");
  });

  it("marks an untouched station not_reached", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(progressOf(rows, "bank_documents")).toBe("not_reached");
  });

  // A lead row IS the estimate's artefact, so holding counts at all completes it.
  it("completes estimate whenever we hold counts", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(progressOf(rows, "estimate")).toBe("completed");
  });

  // `unreadable` means the counts exist and we could not see them. Claiming
  // nothing is completed would tell staff a subbie sent nothing last week.
  it("reports no completion when the counts are unreadable, but keeps visits", () => {
    const rows = leadJourneyFrom({ kind: "unreadable" }, visited("questions"));

    expect(progressOf(rows, "estimate")).toBe("not_reached");
    expect(progressOf(rows, "questions")).toBe("reached");
  });

  it("carries the same labels the customer rail uses", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(rows.map((r) => r.label)).toEqual([
      "Estimate",
      "CIS documents",
      "Bank documents",
      "AI review",
      "Questions",
      "Form",
    ]);
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

```bash
npx vitest run lib/journey/lead-journey.test.ts
```

Expected: FAIL, "Failed to resolve import @/lib/journey/lead-journey".

- [ ] **Step 4: Write the implementation**

Create `lib/journey/lead-journey.ts`:

```ts
/**
 * A lead's journey as STAFF need to see it: what they completed, and what they
 * merely opened.
 *
 * PURE. The page resolves the facts; this decides what they mean.
 *
 * WHY TWO SOURCES. Artefacts prove completion and are retroactive, but they are
 * blind to abandonment: a subbie who opens their CIS page and uploads nothing
 * looks exactly like one who never clicked the link. `station_viewed` rows
 * supply that half, and only that half.
 *
 * ⚠️ COMPLETED BEATS REACHED. Both are usually true of a finished step, and
 * reporting such a step as "reached" would read as a stall.
 */
import {
  JOURNEY_STATIONS,
  JOURNEY_STATION_COPY,
  type JourneyKnowledge,
  type JourneyStation,
  hasArtifact,
} from "@/lib/journey/stations";

/** How far a lead got with one station. */
export type StationProgress = "completed" | "reached" | "not_reached";

/** One station, resolved for the admin view. */
export interface LeadJourneyStation {
  station: JourneyStation;
  label: string;
  progress: StationProgress;
}

/**
 * Resolve all six stations for one lead.
 *
 * `knowledge` is `unreadable` when the lead exists but the counts failed. That
 * yields no completions, deliberately: claiming nothing was done is a smaller
 * lie than rendering zeros as fact, and the visits are still true.
 */
export function leadJourneyFrom(
  knowledge: JourneyKnowledge,
  visited: ReadonlySet<JourneyStation>,
): LeadJourneyStation[] {
  return JOURNEY_STATIONS.map((station) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    progress: hasArtifact(station, knowledge)
      ? "completed"
      : visited.has(station)
        ? "reached"
        : "not_reached",
  }));
}
```

- [ ] **Step 5: Run it to verify it passes**

```bash
npx vitest run lib/journey/lead-journey.test.ts
```

Expected: PASS, 8 tests.

- [ ] **Step 6: Run the rail's own suite, to prove the export changed nothing**

```bash
npx vitest run lib/journey/stations.test.ts
```

Expected: PASS, unchanged.

- [ ] **Step 7: Typecheck and commit**

```bash
npm run typecheck
git add lib/journey/
git commit -m "feat(journey): derive a lead's per-station progress from artefacts and visits"
```

---

### Task 4: The per-lead Journey card in admin

**Files:**
- Create: `components/admin/SectionTitle.tsx` (extracted, see Step 0)
- Create: `components/admin/LeadJourneyCard.tsx`
- Create: `components/admin/LeadJourneyCard.test.tsx`
- Create: `lib/admin/lead-journey-source.ts`
- Create: `lib/admin/lead-journey-source.test.ts`
- Modify: `lib/admin/lead-detail.ts` (load artefacts alongside the existing reads)
- Modify: `app/admin/leads/[id]/page.tsx:111-129` (remove the local `SectionTitle`, import it, render the card)

**Interfaces:**
- Consumes: `leadJourneyFrom`, `LeadJourneyStation` (Task 3); `loadCaseArtefacts` from `lib/case-status/store.ts`; `STATION_VISIT_EVENT` (Task 1)
- Produces:
  - `visitedStationsFrom(events: Record<string, unknown>[]): Set<JourneyStation>`
  - `<LeadJourneyCard stations={LeadJourneyStation[]} />`

**Why a separate `lead-journey-source` module.** Pulling stations out of loosely-typed event rows is the one bit of real logic here, and `lib/admin/lead-detail.ts` returns `events: Record<string, unknown>[]`, so the payload is untyped and a bad row must not throw. Keeping it pure makes it testable without a database.

- [ ] **Step 0: Extract `SectionTitle` so the new card can share it**

⚠️ `SectionTitle` is currently a **local function inside `app/admin/leads/[id]/page.tsx:111-129`**, not a shared component, so the new card cannot import it. Duplicating the heading markup is how two cards on one page end up with two different heading styles, so extract it. This is the only refactor in the plan; keep it mechanical.

Create `components/admin/SectionTitle.tsx` with the function moved verbatim, plus the exports it needs:

```tsx
/** Card title with a leading icon and an optional count suffix. */
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CardTitle } from "@/components/ui/card";

export function SectionTitle({
  icon: Icon,
  children,
  count,
}: {
  icon: LucideIcon;
  children: ReactNode;
  count?: number;
}) {
  return (
    <CardTitle className="flex items-center gap-2 text-base">
      <Icon className="size-4 text-muted-foreground" />
      {children}
      {count !== undefined ? (
        <span className="text-muted-foreground">({count})</span>
      ) : null}
    </CardTitle>
  );
}
```

Then delete the local copy from `app/admin/leads/[id]/page.tsx` and add:

```ts
import { SectionTitle } from "@/components/admin/SectionTitle";
```

⚠️ Removing the local function may orphan the `LucideIcon`, `ReactNode` or `CardTitle` imports in that page. Remove only the ones **your change** made unused; leave every other import alone.

- [ ] **Step 0b: Prove the extraction changed nothing**

```bash
npm test
npm run typecheck
git add components/admin/SectionTitle.tsx "app/admin/leads/[id]/page.tsx"
git commit -m "refactor(admin): extract SectionTitle so more than one card can use it"
```

Expected: the existing lead detail tests pass unchanged. If any fail, the extraction was not verbatim.

- [ ] **Step 1: Write the failing test for the extractor**

Create `lib/admin/lead-journey-source.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { visitedStationsFrom } from "@/lib/admin/lead-journey-source";

describe("visitedStationsFrom", () => {
  it("collects stations from station_viewed rows", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed", payload: { station: "cis_documents" } },
      { type: "station_viewed", payload: { station: "questions" } },
    ]);

    expect([...visited].sort()).toEqual(["cis_documents", "questions"]);
  });

  it("de-duplicates repeat visits", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed", payload: { station: "questions" } },
      { type: "station_viewed", payload: { station: "questions" } },
    ]);

    expect(visited.size).toBe(1);
  });

  it("ignores every other event type", () => {
    const visited = visitedStationsFrom([
      { type: "lead_captured", payload: { station: "form" } },
      { type: "calc_done", payload: {} },
    ]);

    expect(visited.size).toBe(0);
  });

  // The payload is untyped JSON from the database. A malformed row is a bad row,
  // never a crashed admin page.
  it("survives missing, malformed and unknown payloads", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed" },
      { type: "station_viewed", payload: null },
      { type: "station_viewed", payload: "nope" },
      { type: "station_viewed", payload: { station: 42 } },
      { type: "station_viewed", payload: { station: "not_a_station" } },
    ]);

    expect(visited.size).toBe(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run lib/admin/lead-journey-source.test.ts
```

Expected: FAIL, unresolved import.

- [ ] **Step 3: Write the extractor**

Create `lib/admin/lead-journey-source.ts`:

```ts
/**
 * Pull visited stations out of a lead's raw event rows.
 *
 * PURE, and deliberately defensive: `lib/admin/lead-detail.ts` returns events as
 * `Record<string, unknown>[]` straight from the database, so the payload is
 * untyped JSON. A malformed row must be ignored, never thrown on: this feeds an
 * admin page whose other cards are unrelated, and one bad row should not blank
 * the lead.
 */
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

const isStation = (v: unknown): v is JourneyStation =>
  typeof v === "string" &&
  (JOURNEY_STATIONS as readonly string[]).includes(v);

/**
 * Read a station out of one event payload, or null if it is not a valid one.
 *
 * Exported because the aggregate counts (lib/admin/journey-counts.ts) parse the
 * same rows for a different grouping. One parser, so the two views cannot
 * disagree about which rows count.
 */
export function stationFromPayload(payload: unknown): JourneyStation | null {
  if (!payload || typeof payload !== "object") return null;
  const station = (payload as Record<string, unknown>).station;
  return isStation(station) ? station : null;
}

/** The set of stations this lead has been served a page for. */
export function visitedStationsFrom(
  events: readonly Record<string, unknown>[],
): Set<JourneyStation> {
  const visited = new Set<JourneyStation>();

  for (const row of events) {
    if (row.type !== STATION_VISIT_EVENT) continue;
    const station = stationFromPayload(row.payload);
    if (station) visited.add(station);
  }

  return visited;
}
```

- [ ] **Step 4: Run it to verify it passes**

```bash
npx vitest run lib/admin/lead-journey-source.test.ts
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Write the failing card test**

Create `components/admin/LeadJourneyCard.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LeadJourneyCard } from "@/components/admin/LeadJourneyCard";
import type { LeadJourneyStation } from "@/lib/journey/lead-journey";

const stations: LeadJourneyStation[] = [
  { station: "estimate", label: "Estimate", progress: "completed" },
  { station: "cis_documents", label: "CIS documents", progress: "reached" },
  { station: "bank_documents", label: "Bank documents", progress: "not_reached" },
];

describe("LeadJourneyCard", () => {
  it("names every station", () => {
    render(<LeadJourneyCard stations={stations} />);

    expect(screen.getByText("Estimate")).toBeInTheDocument();
    expect(screen.getByText("CIS documents")).toBeInTheDocument();
    expect(screen.getByText("Bank documents")).toBeInTheDocument();
  });

  // The distinction the whole feature exists for, so it is asserted by its words
  // rather than by a class name.
  it("distinguishes opened-but-not-done from done and from untouched", () => {
    render(<LeadJourneyCard stations={stations} />);

    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Opened, nothing sent")).toBeInTheDocument();
    expect(screen.getByText("Not reached")).toBeInTheDocument();
  });
});
```

- [ ] **Step 6: Run it to verify it fails**

```bash
npx vitest run components/admin/LeadJourneyCard.test.tsx
```

Expected: FAIL, unresolved import.

- [ ] **Step 7: Write the card**

Create `components/admin/LeadJourneyCard.tsx`:

```tsx
/**
 * How far one lead got, for staff.
 *
 * ⚠️ "Opened, nothing sent" is the reason this card exists. Every other admin
 * surface shows artefacts, which prove completion and are blind to abandonment.
 */
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Waypoints } from "lucide-react";
import { SectionTitle } from "@/components/admin/SectionTitle";
import type { LeadJourneyStation, StationProgress } from "@/lib/journey/lead-journey";
import { cn } from "@/lib/utils";

/** Staff-facing wording for each state. Not the customer rail's copy. */
const PROGRESS_COPY: Record<StationProgress, string> = {
  completed: "Done",
  reached: "Opened, nothing sent",
  not_reached: "Not reached",
};

const PROGRESS_TONE: Record<StationProgress, string> = {
  completed: "text-foreground",
  reached: "text-amber-600 dark:text-amber-500",
  not_reached: "text-muted-foreground",
};

export function LeadJourneyCard({
  stations,
}: {
  stations: LeadJourneyStation[];
}) {
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <SectionTitle icon={Waypoints}>Journey</SectionTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {stations.map((s) => (
          <div
            key={s.station}
            className="flex items-center justify-between gap-2 border-b border-border pb-1 text-sm last:border-0"
          >
            <span className="font-medium">{s.label}</span>
            <span className={cn("text-xs", PROGRESS_TONE[s.progress])}>
              {PROGRESS_COPY[s.progress]}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
```

⚠️ `count` is omitted on purpose: six is a fixed length, not a quantity worth showing.

- [ ] **Step 8: Run it to verify it passes**

```bash
npx vitest run components/admin/LeadJourneyCard.test.tsx
```

Expected: PASS, 2 tests.

- [ ] **Step 9: Load the artefacts in the detail loader**

In `lib/admin/lead-detail.ts`, add `artifacts` to the `LeadDetail` interface:

```ts
  /**
   * Journey counts for the progress card. `null` when the read failed, which the
   * card must render as unknown rather than as "nothing done".
   */
  artifacts: JourneyArtifacts | null;
```

and load it alongside the existing parallel reads, using the lead id already in scope:

```ts
    loadCaseArtefacts(id),
```

with imports:

```ts
import { loadCaseArtefacts } from "@/lib/case-status/store";
import type { JourneyArtifacts } from "@/lib/journey/stations";
```

⚠️ Read the existing `Promise.all` (or sequential) block first and add to it in the same style. Do not restructure it.

- [ ] **Step 10: Render the card on the lead detail page**

In `app/admin/leads/[id]/page.tsx`, above the existing "Contact & capture" card:

```tsx
        <LeadJourneyCard
          stations={leadJourneyFrom(
            artifacts
              ? { kind: "known", artifacts }
              : { kind: "unreadable" },
            visitedStationsFrom(events),
          )}
        />
```

with imports:

```ts
import { LeadJourneyCard } from "@/components/admin/LeadJourneyCard";
import { visitedStationsFrom } from "@/lib/admin/lead-journey-source";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";
```

⚠️ `artifacts` must be destructured from the `LeadDetail` the page already unpacks, beside `events`.

- [ ] **Step 11: Run the suite, typecheck, commit**

```bash
npm test
npm run typecheck
git add lib/admin/ components/admin/ app/admin/
git commit -m "feat(admin): show how far each lead got on the lead detail page"
```

---

### Task 5: The aggregate funnel model (pure)

**Files:**
- Create: `lib/journey/funnel.ts`
- Create: `lib/journey/funnel.test.ts`

**Interfaces:**
- Consumes: `JOURNEY_STATIONS`, `JOURNEY_STATION_COPY`, `JourneyStation` from `lib/journey/stations.ts`
- Produces:
  - `interface PreCaptureCounts { pageViews: number | null; calculations: number | null; captures: number | null; vatGate: number | null; regionGate: number | null }`
  - `interface StationCounts { reached: Record<JourneyStation, number | null>; completed: Record<JourneyStation, number | null> }`
  - `interface PreCaptureRow { label: string; count: number | null; conversion: number | null }`
  - `interface StationRow { station: JourneyStation; label: string; reached: number | null; completed: number | null }`

⚠️ **Counts are `number | null`, and `null` means the table was unavailable, never zero.** `lib/admin/funnel.ts` carries the same rule for the same reason: rendering a failed read as 0 tells staff that nobody reached a step, which is the opposite of "we could not tell".
  - `buildPreCaptureBand(counts: PreCaptureCounts): PreCaptureRow[]`
  - `buildStationBand(counts: StationCounts): StationRow[]`

**Why two builders and no combined number.** The bands answer different questions at different scales. The pre-capture band has an N in the hundreds and earns a percentage; the station band has an N of one or two, where a percentage is noise and "50%" off a denominator of 2 is how a wrong figure gets quoted in a meeting six weeks later. A single builder would invite one shared rendering and, eventually, one shared rate.

- [ ] **Step 1: Write the failing test**

Create `lib/journey/funnel.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  buildPreCaptureBand,
  buildStationBand,
  type PreCaptureCounts,
  type StationCounts,
} from "@/lib/journey/funnel";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

const zeros = () =>
  Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, 0])) as Record<
    JourneyStation,
    number | null
  >;

const pre = (over: Partial<PreCaptureCounts> = {}): PreCaptureCounts => ({
  pageViews: 1000,
  calculations: 100,
  captures: 10,
  vatGate: 0,
  regionGate: 0,
  ...over,
});

describe("buildPreCaptureBand", () => {
  it("reports each stage against the previous one", () => {
    const rows = buildPreCaptureBand(pre());

    expect(rows.map((r) => r.count)).toEqual([1000, 100, 10]);
    expect(rows.map((r) => r.conversion)).toEqual([null, 10, 10]);
  });

  // An empty denominator is "no basis to compare", not 0%. Reporting it as a
  // failure condemns a step nobody took.
  it("reports no conversion when the previous stage is zero", () => {
    const rows = buildPreCaptureBand(pre({ pageViews: 0 }));

    expect(rows[1].conversion).toBeNull();
  });

  it("reports no conversion when either side is unknown", () => {
    const rows = buildPreCaptureBand(pre({ calculations: null }));

    expect(rows[1].conversion).toBeNull();
    expect(rows[2].conversion).toBeNull();
  });

  it("rounds to one decimal place", () => {
    const rows = buildPreCaptureBand(pre({ pageViews: 1449, calculations: 19 }));

    expect(rows[1].conversion).toBe(1.3);
  });

  // Gates are refusals, not drop-offs, so they are never funnel stages.
  it("excludes the gates from the stage list", () => {
    const rows = buildPreCaptureBand(pre({ vatGate: 5, regionGate: 3 }));

    expect(rows).toHaveLength(3);
  });
});

describe("buildStationBand", () => {
  const counts = (over: Partial<StationCounts> = {}): StationCounts => ({
    reached: zeros(),
    completed: zeros(),
    ...over,
  });

  it("returns all six stations in order", () => {
    const rows = buildStationBand(counts());

    expect(rows.map((r) => r.station)).toEqual([...JOURNEY_STATIONS]);
  });

  it("carries reached and completed side by side", () => {
    const rows = buildStationBand(
      counts({
        reached: { ...zeros(), cis_documents: 5 },
        completed: { ...zeros(), cis_documents: 2 },
      }),
    );
    const cis = rows.find((r) => r.station === "cis_documents");

    expect(cis).toMatchObject({ reached: 5, completed: 2 });
  });

  // Deliberate: at N=2 a rate is noise. If this ever grows a `conversion` field,
  // that is a product decision, not a refactor.
  it("exposes no percentage at all", () => {
    const rows = buildStationBand(counts());

    expect(rows[0]).not.toHaveProperty("conversion");
  });

  // An unreadable table must stay distinguishable from an empty one, or the card
  // tells staff nobody reached a step when the truth is we could not tell.
  it("carries null through rather than flattening it to zero", () => {
    const rows = buildStationBand(
      counts({ reached: { ...zeros(), ai_review: null } }),
    );
    const review = rows.find((r) => r.station === "ai_review");

    expect(review?.reached).toBeNull();
    expect(review?.completed).toBe(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run lib/journey/funnel.test.ts
```

Expected: FAIL, unresolved import.

- [ ] **Step 3: Write the implementation**

Create `lib/journey/funnel.ts`:

```ts
/**
 * The journey drop-off, shaped for rendering. PURE: gathering is elsewhere.
 *
 * TWO BANDS, SCALED DIFFERENTLY ON PURPOSE.
 *
 * Before capture, identity is impossible (the analytics session exists only
 * under consent, and almost nobody grants it) and also unnecessary, so the band
 * is aggregate event counts with an N in the hundreds. It earns a percentage.
 *
 * ⚠️ AND THAT PERCENTAGE IS DIRECTIONAL ONLY. The denominator is contaminated by
 * crawler traffic that cannot be separated from human after the fact: page_view
 * carries no user agent. The card says so; do not quietly drop the caveat.
 *
 * After capture, identity is certain and the counts are of LEADS, currently one
 * or two. That band carries counts and NO percentage, deliberately: a rate over
 * N=2 is noise, and it is the kind of number that survives into a meeting long
 * after its denominator is forgotten.
 */
import {
  JOURNEY_STATIONS,
  JOURNEY_STATION_COPY,
  type JourneyStation,
} from "@/lib/journey/stations";

/** Raw pre-capture counts. `null` = the read failed (never 0-as-unknown). */
export interface PreCaptureCounts {
  pageViews: number | null;
  calculations: number | null;
  captures: number | null;
  /** Side exits, reported beside the band rather than inside it. */
  vatGate: number | null;
  regionGate: number | null;
}

/**
 * Per-station lead counts, both halves of the metric.
 *
 * `null` = the underlying table was unavailable. NEVER 0-as-unknown: rendering a
 * failed read as zero says nobody reached the step, which is the opposite of
 * "we could not tell". Same rule as lib/admin/funnel.ts.
 */
export interface StationCounts {
  reached: Record<JourneyStation, number | null>;
  completed: Record<JourneyStation, number | null>;
}

export interface PreCaptureRow {
  label: string;
  count: number | null;
  /** Percentage of the previous row, 1dp. `null` for the first and wherever there is no basis. */
  conversion: number | null;
}

export interface StationRow {
  station: JourneyStation;
  label: string;
  /** `null` = unreadable, not zero. The card renders it as an en dash. */
  reached: number | null;
  completed: number | null;
}

const PRE_CAPTURE_STAGES: { key: keyof PreCaptureCounts; label: string }[] = [
  { key: "pageViews", label: "Landing page views" },
  { key: "calculations", label: "Estimates shown" },
  { key: "captures", label: "Leads captured" },
];

/** Round to 1 decimal place (80 stays 80; 1.311… becomes 1.3). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Shape the anonymous, pre-capture half. */
export function buildPreCaptureBand(counts: PreCaptureCounts): PreCaptureRow[] {
  return PRE_CAPTURE_STAGES.map((stage, i) => {
    const count = counts[stage.key];
    const prev = i === 0 ? null : counts[PRE_CAPTURE_STAGES[i - 1].key];
    return {
      label: stage.label,
      count,
      // Needs both sides known and a non-zero denominator to mean anything.
      conversion:
        count === null || prev === null || prev === 0
          ? null
          : round1((count / prev) * 100),
    };
  });
}

/** Shape the per-lead half. Counts only: see the header. */
export function buildStationBand(counts: StationCounts): StationRow[] {
  return JOURNEY_STATIONS.map((station) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    reached: counts.reached[station],
    completed: counts.completed[station],
  }));
}
```

- [ ] **Step 4: Run it to verify it passes**

```bash
npx vitest run lib/journey/funnel.test.ts
```

Expected: PASS, 9 tests.

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck
git add lib/journey/funnel.ts lib/journey/funnel.test.ts
git commit -m "feat(journey): shape the two-band drop-off view"
```

---

### Task 6: Gather the counts

**Files:**
- Create: `lib/admin/journey-counts.ts`

**Interfaces:**
- Consumes: `PreCaptureCounts`, `StationCounts` (Task 5); `STATION_VISIT_EVENT` (Task 1); `stationFromPayload` (Task 4); `cisSubmittedLeadIds` (already exported from `lib/admin/overview.ts`)
- Produces: `getJourneyCounts(windowDays: number): Promise<{ pre: PreCaptureCounts; stations: StationCounts; windowDays: number }>`

⚠️ **The window applies to the pre-capture band only.** Station counts are per lead over all time: a lead captured five weeks ago who uploads today is still progress, and windowing them would erase the campaign's own cohort as it ages.

⚠️ **No test for this module**, matching `lib/admin/overview.ts`, which is untested for the same reason: it is all I/O, and every decision lives in `lib/journey/funnel.ts`, which is pure and covered. Do not invent a mock-heavy test here.

- [ ] **Step 1: Write the module**

Create `lib/admin/journey-counts.ts`:

```ts
/**
 * The counts behind the journey drop-off card.
 *
 * ALL I/O AND NO DECISIONS, exactly like lib/admin/overview.ts. Every read has
 * its own try/catch returning null, so one dead table cannot blank the card, and
 * null reaches the UI as "unreadable" rather than as zero.
 *
 * ⚠️ THE WINDOW IS FOR THE PRE-CAPTURE BAND ONLY. Station counts are per lead
 * over all time: a lead captured five weeks ago who uploads today is still
 * progress, and windowing them would erase the campaign's own cohort as it ages.
 */
import { getAdminSupabase } from "@/lib/admin/data";
import { DEFAULT_ROW_CAP } from "@/lib/admin/data";
import { stationFromPayload } from "@/lib/admin/lead-journey-source";
import { cisSubmittedLeadIds } from "@/lib/admin/overview";
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import type { PreCaptureCounts, StationCounts } from "@/lib/journey/funnel";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

/** A fresh all-null record, the honest starting point for an unreadable table. */
function nulled(): Record<JourneyStation, number | null> {
  return Object.fromEntries(
    JOURNEY_STATIONS.map((s) => [s, null]),
  ) as Record<JourneyStation, number | null>;
}

/** Rows of one event type inside the window. Null on any failure. */
async function eventCount(
  type: string,
  since: string,
): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("type", type)
      .gte("created_at", since);
    return error ? null : (count ?? 0);
  } catch {
    return null;
  }
}

/** Distinct non-null lead ids in a table. Null on any failure. */
async function distinctLeadIds(table: string): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from(table)
      .select("lead_id")
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return null;
    return new Set(
      data
        .map((r) => (r as { lead_id: unknown }).lead_id)
        .filter((id): id is string => typeof id === "string"),
    );
  } catch {
    return null;
  }
}

/** Total leads. The estimate station's artefact IS the lead row. */
async function leadCount(): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("leads")
      .select("id", { count: "exact", head: true });
    return error ? null : (count ?? 0);
  } catch {
    return null;
  }
}

/**
 * Distinct leads served each station's page.
 *
 * Grouped in memory rather than in SQL: the counts are tiny, and PostgREST has
 * no group-by, so the alternative is an RPC for a handful of rows.
 */
async function reachedByStation(): Promise<
  Record<JourneyStation, number | null>
> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("events")
      .select("lead_id, payload")
      .eq("type", STATION_VISIT_EVENT)
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return nulled();

    // A successful read with no rows is a real zero, not an unknown.
    const byStation = new Map<JourneyStation, Set<string>>();
    for (const row of data) {
      const r = row as { lead_id: unknown; payload: unknown };
      const station = stationFromPayload(r.payload);
      if (!station || typeof r.lead_id !== "string") continue;
      const leads = byStation.get(station) ?? new Set<string>();
      leads.add(r.lead_id);
      byStation.set(station, leads);
    }

    const out = Object.fromEntries(
      JOURNEY_STATIONS.map((s) => [s, byStation.get(s)?.size ?? 0]),
    ) as Record<JourneyStation, number | null>;
    return out;
  } catch {
    return nulled();
  }
}

/** Distinct leads whose artefact for each station exists. */
async function completedByStation(): Promise<
  Record<JourneyStation, number | null>
> {
  const [leads, cis, bank, parsed, answers, declarations] = await Promise.all([
    leadCount(),
    // The two-marker OR (submitted_at / statements_received_at) already lives in
    // overview.ts; a second copy is how the two views start disagreeing.
    cisSubmittedLeadIds(),
    distinctLeadIds("bank_statement_uploads"),
    distinctLeadIds("parsed_statements"),
    distinctLeadIds("live_question_answers"),
    distinctLeadIds("return_declarations"),
  ]);

  const size = (s: Set<string> | null) => (s === null ? null : s.size);

  return {
    estimate: leads,
    cis_documents: size(cis),
    bank_documents: size(bank),
    ai_review: size(parsed),
    questions: size(answers),
    form: size(declarations),
  };
}

/** Everything the drop-off card needs, in one call. */
export async function getJourneyCounts(windowDays: number): Promise<{
  pre: PreCaptureCounts;
  stations: StationCounts;
  windowDays: number;
}> {
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();

  const [pageViews, calculations, captures, vatGate, regionGate, reached, completed] =
    await Promise.all([
      eventCount("page_view", since),
      eventCount("calc_done", since),
      eventCount("lead_captured", since),
      eventCount("calc_vat_gate", since),
      eventCount("calc_region_gate", since),
      reachedByStation(),
      completedByStation(),
    ]);

  return {
    pre: { pageViews, calculations, captures, vatGate, regionGate },
    stations: { reached, completed },
    windowDays,
  };
}
```

⚠️ **Check the import path for `getAdminSupabase` and `DEFAULT_ROW_CAP` before running.** `DEFAULT_ROW_CAP` is exported from `lib/admin/data.ts`; `getAdminSupabase` is used throughout `lib/admin/overview.ts`, so copy its import line from there rather than trusting the two lines above. Merge them into one import if they share a module.

- [ ] **Step 2: Typecheck and commit**

```bash
npm run typecheck
git add lib/admin/journey-counts.ts
git commit -m "feat(admin): gather the journey drop-off counts"
```

---

### Task 7: Render the funnel card

**Files:**
- Create: `components/admin/JourneyFunnelCard.tsx`
- Create: `components/admin/JourneyFunnelCard.test.tsx`
- Modify: `app/admin/page.tsx` (render the card)

**Interfaces:**
- Consumes: `getJourneyCounts` (Task 6); `buildPreCaptureBand`, `buildStationBand`, `PreCaptureCounts`, `StationCounts` (Task 5)
- Produces: `<JourneyFunnelCard pre={PreCaptureCounts} stations={StationCounts} windowDays={number} />`

⚠️ **Match `components/admin/FunnelCard.tsx`, its sibling on this page**: `CardTitle` + `CardDescription` directly, not the `SectionTitle` from Task 4 (that one is the lead detail page's heading style). Plain CSS bars, no chart library, server-safe with no client JS.

- [ ] **Step 1: Write the failing card test**

Create `components/admin/JourneyFunnelCard.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { JourneyFunnelCard } from "@/components/admin/JourneyFunnelCard";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

const zeros = () =>
  Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, 0])) as Record<
    JourneyStation,
    number | null
  >;

const props = {
  pre: {
    pageViews: 1449,
    calculations: 19,
    captures: 4,
    vatGate: 0,
    regionGate: 0,
  },
  stations: { reached: zeros(), completed: zeros() },
  windowDays: 30,
};

describe("JourneyFunnelCard", () => {
  it("shows the pre-capture stages with their conversion", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText("Landing page views")).toBeInTheDocument();
    expect(screen.getByText("1.3%")).toBeInTheDocument();
  });

  // Non-negotiable: the denominator is contaminated and the card must say so.
  it("carries the crawler caveat on the pre-capture band", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText(/directional only/i)).toBeInTheDocument();
  });

  it("shows every station with reached and completed", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText("CIS documents")).toBeInTheDocument();
    expect(screen.getByText(/reached/i)).toBeInTheDocument();
    expect(screen.getByText(/completed/i)).toBeInTheDocument();
  });

  it("states the window it read", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText(/last 30 days/i)).toBeInTheDocument();
  });

  // An unreadable table must not read as a real zero. Same convention as
  // FunnelCard's fmtCount.
  it("renders an unreadable count as an en dash, not as zero", () => {
    render(
      <JourneyFunnelCard
        {...props}
        stations={{
          reached: { ...zeros(), ai_review: null },
          completed: zeros(),
        }}
      />,
    );

    expect(screen.getAllByText("–").length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run components/admin/JourneyFunnelCard.test.tsx
```

Expected: FAIL, unresolved import.

- [ ] **Step 3: Write the card**

Create `components/admin/JourneyFunnelCard.tsx`:

```tsx
/**
 * Journey drop-off: WHICH STEP loses people.
 *
 * ⚠️ DELIBERATELY NOT the older FunnelCard, which stays. That one answers a
 * business question (how many leads become filed returns and revenue) and ends
 * in Filed and Paid; this one answers a product question and ends at the form.
 * Two stages overlap. That is accepted: they have different denominators, and
 * merging them would force one of the two questions to be asked badly.
 *
 * TWO BANDS, SCALED DIFFERENTLY. The arithmetic lives in lib/journey/funnel.ts;
 * this file formats and does none, so each caveat has exactly one home.
 */

import { Waypoints } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  buildPreCaptureBand,
  buildStationBand,
  type PreCaptureCounts,
  type StationCounts,
} from "@/lib/journey/funnel";

/** "–" for an unreadable table, so it never reads as a real zero. */
function fmtCount(count: number | null): string {
  return count === null ? "–" : count.toLocaleString();
}

/** Trim a trailing ".0" so 80.0 renders as "80%". */
function fmtPct(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function JourneyFunnelCard({
  pre,
  stations,
  windowDays,
}: {
  pre: PreCaptureCounts;
  stations: StationCounts;
  windowDays: number;
}) {
  const preRows = buildPreCaptureBand(pre);
  const stationRows = buildStationBand(stations);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Waypoints className="size-4 text-primary" />
          Journey drop-off
        </CardTitle>
        <CardDescription>
          Where people stop. The two halves are counted differently and are not
          comparable with each other.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">
              Before capture (last {windowDays} days)
            </h3>
            <p className="text-xs text-muted-foreground">
              Anonymous, so these cannot be tied to a person. Crawler traffic
              cannot be separated from human here, so treat this band as
              directional only.
            </p>
          </div>
          {preRows.map((row) => (
            <div
              key={row.label}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="text-sm font-medium">{row.label}</span>
              <span className="flex items-baseline gap-2">
                <span className="text-sm font-semibold tabular-nums">
                  {fmtCount(row.count)}
                </span>
                <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">
                  {row.conversion === null ? "" : fmtPct(row.conversion)}
                </span>
              </span>
            </div>
          ))}
          <div className="flex gap-4 text-xs text-muted-foreground">
            <span>Turned away, over the VAT limit: {fmtCount(pre.vatGate)}</span>
            <span>Turned away, region: {fmtCount(pre.regionGate)}</span>
          </div>
        </section>

        <section className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">After capture, by step</h3>
            <p className="text-xs text-muted-foreground">
              Counts of leads, not rates. At this volume a percentage would be
              noise.
            </p>
          </div>
          <div className="flex justify-end gap-6 text-xs text-muted-foreground">
            <span className="w-16 text-right">Reached</span>
            <span className="w-16 text-right">Completed</span>
          </div>
          {stationRows.map((row) => (
            <div
              key={row.station}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="text-sm font-medium">{row.label}</span>
              <span className="flex items-baseline gap-6">
                <span className="w-16 text-right text-sm tabular-nums">
                  {fmtCount(row.reached)}
                </span>
                <span className="w-16 text-right text-sm font-semibold tabular-nums">
                  {fmtCount(row.completed)}
                </span>
              </span>
            </div>
          ))}
        </section>
      </CardContent>
    </Card>
  );
}
```

⚠️ The two gate figures are read off `pre` directly rather than from `preRows`, because `buildPreCaptureBand` deliberately excludes them: a refusal is not a drop-off, and putting them in the stage list would make the conversions wrong.

- [ ] **Step 4: Run it to verify it passes**

```bash
npx vitest run components/admin/JourneyFunnelCard.test.tsx
```

Expected: PASS, 5 tests.

- [ ] **Step 5: Render it on the overview**

In `app/admin/page.tsx`, add the read beside the existing `getOverview()` call:

```ts
const journey = await getJourneyCounts(30);
```

and render the card immediately after the existing `<FunnelCard />`:

```tsx
<JourneyFunnelCard
  pre={journey.pre}
  stations={journey.stations}
  windowDays={journey.windowDays}
/>
```

with imports:

```ts
import { JourneyFunnelCard } from "@/components/admin/JourneyFunnelCard";
import { getJourneyCounts } from "@/lib/admin/journey-counts";
```

⚠️ Read the page first and match how it awaits `getOverview()`. If that call sits in a `Promise.all`, join this one to it rather than adding a second sequential round trip. **Do not modify `FunnelCard` or the data feeding it.**

- [ ] **Step 6: Run everything, typecheck, build, commit**

```bash
npm test
npm run typecheck
npm run build
git add components/admin/JourneyFunnelCard.tsx components/admin/JourneyFunnelCard.test.tsx app/admin/page.tsx
git commit -m "feat(admin): read journey drop-off without hand-writing SQL"
```

---

### Task 8: Ship it

- [ ] **Step 1: Run the full pre-PR gauntlet**

```bash
npm test
npm run typecheck
npm run build
npm run check:no-em-dash
```

⚠️ `npm run typecheck` invents errors when run alongside a backgrounded `next build`, because it reads `.next/types` mid-write. Run them one at a time and trust the exit code.

⚠️ Vitest's printed pass count hides a suite that crashed on import and registered zero tests. Confirm with:

```bash
npx vitest run --reporter=json 2>/dev/null | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('failed suites:',r.numFailedTestSuites)})"
```

Expected: `failed suites: 0`.

- [ ] **Step 2: Open the PR**

Use `/commit-push-pr`, which runs the pre-PR checks and refuses to open the PR if they fail. PR title is the squashed commit message, so it must be a Conventional Commit:

```
feat(journey): track how far each lead gets, step by step
```

- [ ] **Step 3: Verify on staging after merge**

The write door only produces rows when a real page is served. After deploying to staging, open a token page for a test lead and confirm a `station_viewed` row appears with the right `lead_id` and `payload.station`, then confirm the lead detail page shows that station as "Opened, nothing sent" until an artefact exists.

⚠️ Do not verify against production by generating traffic: the campaign's own counts are the deliverable and seeding them with our walk-throughs is exactly the contamination §2.5 of the spec complains about. If you must touch production, note the lead so it can be excluded.

---

## Notes for the executor

- **`ai_review` never gets a visit row** until `/upload/[token]/review` is built (`#556`). It is completed-only, via `parsedStatementCount > 0`. This is expected, not a bug.
- **Repeat visits write repeat rows.** That was the accepted trade of using `events` rather than an upserted table. The per-lead card only asks whether a station was visited at all, so duplicates are harmless there; the aggregate counts distinct `lead_id`, so they are harmless there too.
- **If you find yourself adding a migration**, stop. The whole design turns on not needing one, and a schema change here is a decision to take back to Gabriel.
