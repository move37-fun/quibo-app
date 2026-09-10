# Parse Visibility and Bounded Retry — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell a subbie who has just uploaded their documents what is happening to them, and make the pipeline that reads those documents recover from a dropped hop instead of stopping forever.

**Architecture:** Three independently shippable phases, each its own PR, in this order: **B1** mounts the existing `CaseProgress` panel on the calculator's done screen behind a new coarse status route; **A** adds one `resumeBatch()` function plus a scheduled sweep that calls it, retrying *dispatch gaps* and never a failed parse; **B2** adds a token-authenticated per-file parse list to `/upload/[token]` that polls, reports real counts, and calls `resumeBatch` as its second call site. Nothing here adds persisted state — every screen is derived from artefacts that already exist.

**Tech Stack:** Next.js 16 App Router (route handlers), React 19 client components, TypeScript strict, Vitest (+ jsdom for components), Supabase service-role client, Cloudflare Workers via OpenNext, GitHub Actions for the scheduled sweep.

**Spec:** [docs/superpowers/specs/2026-09-10-token-scoped-review-flow-design.md](../specs/2026-09-10-token-scoped-review-flow-design.md)

**Scope:** B1, A and B2 only. **Sub-project C (the question cards on the token surface) is deliberately excluded** — it is blocked on Rich's gate-position call and carries the PII allow-list and flag questions the spec left open. See [What this plan does not cover](#what-this-plan-does-not-cover).

---

## Global Constraints

Copied verbatim from the spec and the repo rules. **Every task's requirements implicitly include this section.**

- **British English in all prose we author** — copy, comments, commits, PR titles, docs: `organise`/`categorise`/`normalise`, `-our` (`behaviour`, `colour`), `analyse`, `cancelled`. This overrides the American-English default in `~/.claude/CLAUDE.md`. **Never respell an external identifier** (`authorization` header, `unauthorized` wire codes, npm names).
- **NO MONEY FIGURE on any token- or leadId-authenticated surface.** `CaseProgress`'s own rule: *"NO FIGURES. This is reachable from a link with no account behind it, so it says where the case is and never what it is worth."* Counts of files, spend lines and merchants are allowed; pence, pounds and refund estimates are not.
- **No fake progress.** A file is unparsed or parsed. **No test may assert a percentage, and no component may render one.**
- **No "keep this tab open" warning and no decorative spinner-as-progress.** `kickOffStatementPipeline` is awaited *inside* the upload route and every later hop is a server-to-server POST, so closing the tab changes nothing. Such a warning would state a dependency that does not exist.
- **No timeframe promise.** `CASE_RESPONSE_TIME` is `null` until Aaron sets one. Nothing added here may say how long anything takes.
- **Retry covers DISPATCH GAPS, never a failed parse.** A file with a terminal outcome is never re-run. `nextStep` already encodes this and must not be modified.
- **`AUTO_PIPELINE_ENABLED` gates every automatic dispatch.** Unset ⇒ false. The sweep route 404s when it is off, exactly as the step route does. **Set on staging AND production as of #512 (10 Sep 2026)** — no longer staging-only.
- **`PIPELINE_TOKEN` unset ⇒ LOCKED, NOT OPEN** on a route, and **⇒ a silent no-op** on a dispatch (`kickOffStatementPipeline`: `if (!base || !token) return;`). Its own secret — never `LEAD_FORM_TOKEN` or `CIS_OPS_TOKEN`. **Set on staging, NOT yet on production**, so "the flag is on" is not evidence the pipeline runs.
- **Fail-closed reads.** A failed count is never zero-filled; `null` means "could not establish", and the caller must render nothing rather than a default. `loadCaseArtefacts`'s rule: *"a zeroed set renders as 'we're waiting for your documents', which to someone who uploaded last week reads as 'you have lost my bank statements'."*
- **The pipeline modules never throw.** They run inside `ctx.waitUntil` with no request to fail cleanly. New functions in `lib/bank-statements/*` return values, never reject.
- **Ceilings are plain constants, not env vars** — reviewable in a diff and asserted by unit test. Only on/off gates are env-driven.
- **Existing ceilings, unchanged:** `MAX_PIPELINE_STEPS_PER_BATCH` = 27 (12 bank + 12 card + 3), `MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY` = 3, `MAX_PIPELINE_STEPS_PER_DAY` = 300, `PIPELINE_LEASE_TTL_MS` = 600 000.
- **Comment on every change** — new functions get a purpose doc; changed logic gets its comment updated. Repo rule `comment-on-changes`.
- **No green, no commit** — `npm test`, `npm run typecheck`, `biome check .` before every commit.
- **Branch off `develop`, one PR per phase, Conventional Commit as the PR title** (PRs are squash-merged). Never commit to `develop`/`main`.

⚠️ **Two environment facts to run checks against.** `npm run lint` through the RTK wrapper prints `ESLint output (JSON parse failed…)` and returns 1 while `biome check .` itself exits 0 — run `rtk proxy npx biome check .`. And Vitest's printed pass count hides a crashed suite: assert `numFailedTestSuites` via `--reporter=json` when a suite looks suspiciously empty.

---

## File Structure

### Phase B1 — case progress on the done screen

| File | Responsibility |
| --- | --- |
| `app/api/case/progress/route.ts` **(new)** | `POST` a lead id, get back one of three coarse stages, or `null`. Nothing else. |
| `app/api/case/progress/route.test.ts` **(new)** | Route tests: validation, the non-enumeration property, the null-on-unreadable path. |
| `components/calculator/DoneCaseProgress.tsx` **(new)** | Client component: fetch the stage for a lead id, render the existing `CaseProgress`, render nothing on any failure. |
| `components/calculator/DoneCaseProgress.test.tsx` **(new)** | Component tests over the four outcomes (stage, null, error, in-flight). |
| `components/calculator/steps/DoneStep.tsx` **(modify)** | Gains one optional `progress?: ReactNode` slot. Stays presentational — no fetch, no `track()`. |
| `components/calculator/steps/DoneStep.test.tsx` **(modify)** | Asserts the slot renders and that its absence changes nothing. |
| `components/Calculator.tsx` **(modify)** | Passes `<DoneCaseProgress leadId={leadId} />` into the slot when a lead id exists. |

### Phase A — bounded retry

| File | Responsibility |
| --- | --- |
| `config/auto-pipeline.ts` **(modify)** | Two new constants: `PIPELINE_STALL_AFTER_MS`, `MAX_PIPELINE_RESUMES_PER_SWEEP`. |
| `config/auto-pipeline.test.ts` **(modify)** | Pins both values and their relationship to the lease TTL. |
| `lib/bank-statements/pipeline-lease.ts` **(modify)** | Two new reads: `readBatchClaimActivity` (one batch) and `listStalledPipelineBatches` (the sweep's candidates). Both fail-closed. |
| `lib/bank-statements/pipeline-lease.test.ts` **(modify)** | Tests for both, including the unconfigured and read-failure branches. |
| `lib/bank-statements/store.ts` **(modify)** | `BatchRow` gains `uploadedAt`; `getBatch` selects it; the in-memory stub supplies it. |
| `lib/bank-statements/store.test.ts` **(modify)** | Asserts `getBatch` returns it. |
| `lib/bank-statements/pipeline-resume.ts` **(new)** | `resumeBatch(batchId)` — the one shared resume function. Decides; dispatches at most one hop; never throws. |
| `lib/bank-statements/pipeline-resume.test.ts` **(new)** | The spec's six-case table, plus the reasons that alert. |
| `app/api/internal/statement-pipeline/sweep/route.ts` **(new)** | Bearer `PIPELINE_TOKEN`, 404 behind the flag, resumes up to `MAX_PIPELINE_RESUMES_PER_SWEEP` stalled batches, reports counts. |
| `app/api/internal/statement-pipeline/sweep/route.test.ts` **(new)** | Auth, flag, cap and reporting tests. |
| `.github/workflows/pipeline-sweep.yml` **(new)** | The scheduled caller. Unset config ⇒ logs and exits 0; a 401 fails the run. |
| `docs/deployment.md` **(modify)** | The two new GitHub settings and what unset means. |

### Phase B2 — the watched per-file list

| File | Responsibility |
| --- | --- |
| `lib/upload/parse-progress.ts` **(new)** | PURE. Projects `FileParseStatus[]` into the customer-safe shape and derives the three header counts. The privacy boundary. |
| `lib/upload/parse-progress.test.ts` **(new)** | Every status maps to its customer state; no operator detail survives; counts are right. |
| `app/api/upload/parse-status/route.ts` **(new)** | `POST { token }` → the projection for the lead's newest batch. Calls `resumeBatch` — the second call site. No enumeration. |
| `app/api/upload/parse-status/route.test.ts` **(new)** | Token resolution, no-enumeration, the resume call, and that no operator detail is in the body. |
| `components/upload/ParseProgressList.tsx` **(new)** | Client component: polls the route, renders the per-file list and the header counts, offers re-upload on a terminal file. |
| `components/upload/ParseProgressList.test.tsx` **(new)** | The four states, the stalled line, and that no percentage is rendered. |
| `app/upload/[token]/page.tsx` **(modify)** | Mounts the list below `CaseProgress`. |

**Why `lib/upload/parse-progress.ts` is a new file and not an addition to `lib/admin/parse-view.ts`.** That module's own header calls itself a privacy boundary *for an operator surface*, and its `detail` field is documented as *"MAY name a transcribed figure — that is what makes a failure actionable, and the staff member reading it is already entitled to the source document."* A token surface is reachable by anyone holding a URL. Adding a customer projection into the admin module would put the two audiences one field away from each other; a separate module makes the narrower shape the only thing the customer route can import.

---

## Phase B1 — case progress on the done screen

**One PR.** Depends on nothing. Adds no state, decides nothing, and fixes the complaint that started this: a subbie who has just uploaded 24 files is told nothing at all.

**The reload problem, and why this works.** `components/Calculator.tsx:106` holds the 90-day upload token in memory and `lib/calculator/resume.ts` deliberately keeps it out of `sessionStorage` as a credential, so a reload loses it and the done screen's sign-in button disappears. **`leadId` is different: it IS persisted** (`resumeStateSchema`'s `leadId` field, restored at `components/Calculator.tsx:260`). So a leadId-keyed status read survives the reload that kills the token — which is exactly what the spec requires of B1.

**Why accepting a lead id from the client is not a new trust boundary here.** `app/api/bank-statements/submit/route.ts:59` already reads `leadId` from the request body and **binds a batch of bank statements to it** — a write. This route only reads one of three coarse stages, and `loadCaseArtefacts` is built to disclose as little as possible: *"COUNTS ONLY — `head: true` with an exact count… the most it will ever say is 'documents exist'."* It is also **non-enumerable by construction**: an unknown lead id counts zero artefacts and so returns `awaiting_documents`, which is byte-identical to what a real, brand-new lead returns.

⚠️ **This adds NO `account_prompt_shown` and no CTA.** The spec left open whether new done-screen copy should count as an account prompt; B1 settles it by carrying no call to action at all. `goToDone`'s gate is `signInCtaDrawn(offer)` (`components/Calculator.tsx:439`) and **must not be touched** — the panel is drawn beside the CTA, never instead of it, so the gate's denominator is unchanged.

### Task 1: The coarse case-progress route

**Files:**
- Create: `app/api/case/progress/route.ts`
- Test: `app/api/case/progress/route.test.ts`

**Interfaces:**
- Consumes: `loadCaseArtefacts` from `@/lib/case-status/store`, `caseStageFrom` and `CaseStage` from `@/lib/case-status/progress`, `isUuid` from `@/lib/admin/audit-fields`.
- Produces: `POST /api/case/progress`, request body `{ leadId: string }`, response `200 { ok: true, stage: CaseStage | null }` or `400 { ok: false, error: string }`. `DoneCaseProgress` (Task 2) is the only consumer.

- [ ] **Step 1: Write the failing test**

Create `app/api/case/progress/route.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/case-status/store", () => ({ loadCaseArtefacts: vi.fn() }));

import { loadCaseArtefacts } from "@/lib/case-status/store";
import { POST } from "./route";

const mockLoad = vi.mocked(loadCaseArtefacts);

const LEAD = "11111111-1111-1111-1111-111111111111";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/case/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  mockLoad.mockReset();
});

describe("POST /api/case/progress", () => {
  it("returns the stage the artefacts put the case in", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 4,
    });

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, stage: "checking" });
  });

  it("returns stage null when the counts cannot be established", async () => {
    // NOT "awaiting_documents". A zeroed set would tell a subbie who uploaded last
    // week that we are still waiting for their documents.
    mockLoad.mockResolvedValue(null);

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, stage: null });
  });

  it("refuses a body that is not a lead uuid", async () => {
    for (const body of [{}, { leadId: "" }, { leadId: "not-a-uuid" }, { leadId: 7 }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(mockLoad).not.toHaveBeenCalled();
    }
  });

  it("refuses a body that is not JSON", async () => {
    const res = await POST(
      new Request("https://quibo.co.uk/api/case/progress", {
        method: "POST",
        body: "{",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("answers an unknown lead exactly as it answers a brand-new one", async () => {
    // The non-enumeration property: zero artefacts is what an unknown id and a real
    // new lead both produce, so the response cannot be read as "this lead exists".
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: false,
      statementBatchCount: 0,
      parsedStatementCount: 0,
    });

    const res = await post({ leadId: LEAD });

    await expect(res.json()).resolves.toEqual({
      ok: true,
      stage: "awaiting_documents",
    });
  });

  it("never returns a count, a file or anything but the stage", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 3,
      parsedStatementCount: 12,
    });

    const body = (await (await post({ leadId: LEAD })).json()) as object;

    expect(Object.keys(body).sort()).toEqual(["ok", "stage"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/case/progress/route.test.ts`
Expected: FAIL — `Failed to resolve import "./route"`.

- [ ] **Step 3: Write minimal implementation**

Create `app/api/case/progress/route.ts`:

```ts
/**
 * POST /api/case/progress — which of the three coarse stages a case is in.
 *
 * WHY IT EXISTS. The calculator's done screen showed no case progress at all,
 * despite `CaseProgress` existing and already being mounted on `/upload/[token]`
 * and `/dashboard/questions`. A subbie who had just uploaded twenty-four
 * statements was told only that we would "come back with your number".
 *
 * ---------------------------------------------------------------------------
 * IT IS KEYED ON A LEAD ID FROM THE BODY, AND THAT IS DELIBERATE.
 * ---------------------------------------------------------------------------
 * The done screen is reached client-side, and the 90-day upload token that would
 * otherwise authenticate it is held in memory only — resume.ts keeps it out of
 * sessionStorage as a credential — so a reload loses it. `leadId` IS persisted, so
 * it is the one proof that survives the reload this panel most needs to survive.
 *
 * It is not a new trust boundary: /api/bank-statements/submit already reads
 * `leadId` from its body and BINDS A BATCH OF BANK STATEMENTS to it. This route
 * only reads a stage.
 *
 * NO ENUMERATION, BY CONSTRUCTION rather than by a guard. An unknown lead id
 * counts zero artefacts, and zero artefacts is `awaiting_documents` — byte for byte
 * what a real, brand-new lead returns. Nothing about a specific id's existence is
 * observable in the response.
 *
 * NO FIGURES, AND NO COUNTS. The stage alone crosses the wire: `CaseProgress`'s own
 * rule is that a surface reachable without an account says where the case is and
 * never what it is worth. The counts behind the stage stay server-side.
 *
 * NULL IS NOT A DEFAULT. `loadCaseArtefacts` returns null when the counts cannot be
 * read, and that comes back as `stage: null` so the client draws nothing. Collapsing
 * it to zeros would render "we're waiting for your documents" at someone who
 * uploaded last week.
 */

import { NextResponse } from "next/server";
import { isUuid } from "@/lib/admin/audit-fields";
import { caseStageFrom } from "@/lib/case-status/progress";
import { loadCaseArtefacts } from "@/lib/case-status/store";

// Per-lead live state — must never be cached.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;

  // A uuid, not merely a non-empty string: this value goes straight into a
  // Supabase `.eq()` filter, and rejecting the shape here keeps a malformed id
  // from becoming a query error that would read as "counts unavailable".
  if (!isUuid(body?.leadId)) {
    return NextResponse.json(
      { ok: false, error: "leadId must be a uuid" },
      { status: 400 },
    );
  }

  const artefacts = await loadCaseArtefacts(body.leadId);

  return NextResponse.json({
    ok: true,
    stage: artefacts ? caseStageFrom(artefacts) : null,
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/case/progress/route.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add app/api/case/progress
git commit -m "feat(case-status): answer the coarse case stage for a lead id"
```

### Task 2: The client panel that fetches it

**Files:**
- Create: `components/calculator/DoneCaseProgress.tsx`
- Test: `components/calculator/DoneCaseProgress.test.tsx`

**Interfaces:**
- Consumes: `POST /api/case/progress` from Task 1; `CaseProgress` from `@/components/upload/CaseProgress`; `CaseStage` from `@/lib/case-status/progress`.
- Produces: `DoneCaseProgress({ leadId }: { leadId: string })` — a default export is NOT used; import it as `{ DoneCaseProgress }`. Task 3 is its only consumer.

⚠️ **`CaseProgress` is safe to render from a client component.** It has no `"use client"` directive but also no hooks, no `server-only` import and no data access — it takes a resolved `stage` and renders markup. Its imports are `config/case-status.ts` (a bare `null` const), `lib/case-status/progress.ts` (pure) and `lib/utils`'s `cn`. Verify with `grep -n "server-only" lib/case-status/progress.ts config/case-status.ts` before starting: **no match is the precondition for this task.** `lib/case-status/store.ts` *does* import `server-only` and is reached only by the route.

- [ ] **Step 1: Write the failing test**

Create `components/calculator/DoneCaseProgress.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DoneCaseProgress } from "./DoneCaseProgress";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

const LEAD = "11111111-1111-1111-1111-111111111111";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => body,
  } as Response);

describe("DoneCaseProgress", () => {
  it("renders the stage the route reports", async () => {
    answer({ ok: true, stage: "documents_received" });

    render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() =>
      expect(screen.getByText(/we've got your documents/i)).toBeTruthy(),
    );
  });

  it("posts the lead id in the body, never in the URL", async () => {
    answer({ ok: true, stage: "checking" });

    render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/case/progress");
    expect(url).not.toContain(LEAD);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ leadId: LEAD });
  });

  it("renders nothing at all before the answer arrives", () => {
    // No skeleton and no spinner. A placeholder that resolves to nothing on
    // failure is a flash of a promise we may not be able to keep.
    fetchMock.mockReturnValue(new Promise(() => {}));

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the route reports no stage", async () => {
    answer({ ok: true, stage: null });

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the fetch throws", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the route answers a stage it does not know", async () => {
    // A stage string this build has no copy for would index CASE_STAGE_COPY to
    // undefined and throw inside CaseProgress. Fail closed instead.
    answer({ ok: true, stage: "somewhere_new" });

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/calculator/DoneCaseProgress.test.tsx`
Expected: FAIL — `Failed to resolve import "./DoneCaseProgress"`.

- [ ] **Step 3: Write minimal implementation**

Create `components/calculator/DoneCaseProgress.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { CaseProgress } from "@/components/upload/CaseProgress";
import { CASE_STAGES, type CaseStage } from "@/lib/case-status/progress";

/**
 * "Where is my case?" on the calculator's done screen.
 *
 * The done screen is reached client-side after the upload steps, so the stage has
 * to be fetched rather than server-rendered: at page load the case is always
 * `awaiting_documents`, which is wrong by the time this screen appears.
 *
 * IT RENDERS NOTHING ON EVERY FAILURE, and there are four of them — a rejected
 * fetch, a non-OK response, `stage: null` (the counts could not be read) and a
 * stage string this build has no copy for. Absent is the correct fallback for all
 * four, because the only alternative CaseProgress can draw from a missing stage is
 * "we're waiting for your documents" — which, shown to someone who has just
 * uploaded, reads as though we lost them.
 *
 * NO LOADING STATE, deliberately. A skeleton that resolves to nothing is a flash of
 * a promise we may not be able to keep, and this panel sits below copy that already
 * confirms the capture.
 *
 * ONE FETCH, ON MOUNT, NEVER POLLED. The coarse stage cannot change while this
 * screen is open — every input to it only accumulates, and nothing on this screen
 * uploads anything. The per-file watched list that DOES poll is a different surface
 * (components/upload/ParseProgressList.tsx) on a different door.
 */
export function DoneCaseProgress({ leadId }: { leadId: string }) {
  const [stage, setStage] = useState<CaseStage | null>(null);

  useEffect(() => {
    // `cancelled` rather than an AbortController: the request is tiny and the only
    // thing that must not happen is a setState after unmount.
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch("/api/case/progress", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // In the BODY, not the URL. A lead id in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: JSON.stringify({ leadId }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as { stage?: unknown };
        // Validated against the stages this build actually has copy for, not cast:
        // CASE_STAGE_COPY is a Record over the union, so an unknown value would
        // index to undefined and throw inside CaseProgress.
        if (
          !cancelled &&
          CASE_STAGES.includes(body?.stage as CaseStage)
        ) {
          setStage(body.stage as CaseStage);
        }
      } catch {
        // Absent is the fallback. Nothing to log from a customer's browser.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [leadId]);

  if (!stage) return null;
  return <CaseProgress stage={stage} />;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/calculator/DoneCaseProgress.test.tsx`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add components/calculator/DoneCaseProgress.tsx components/calculator/DoneCaseProgress.test.tsx
git commit -m "feat(calculator): fetch and show the case stage on the done screen"
```

### Task 3: Mount it, through a slot on DoneStep

**Files:**
- Modify: `components/calculator/steps/DoneStep.tsx`
- Modify: `components/calculator/steps/DoneStep.test.tsx`
- Modify: `components/Calculator.tsx`

**Interfaces:**
- Consumes: `DoneCaseProgress` from Task 2.
- Produces: `DoneStep`'s new optional prop `progress?: ReactNode`, rendered between the reassurance paragraph and the sign-in CTA.

**Why a slot rather than letting `DoneStep` fetch.** `DoneStep`'s module doc is explicit: *"Presentational only: the container owns every `setStep`… Nothing here may call `track()`."* A `ReactNode` slot keeps that true — the component renders what it is handed and knows nothing about lead ids or routes.

- [ ] **Step 1: Write the failing tests**

Append to `components/calculator/steps/DoneStep.test.tsx` (inside the existing top-level `describe("DoneStep")`):

```tsx
  it("renders whatever progress panel it is handed", () => {
    render(
      <DoneStep
        trade={trade}
        onFileHelp={vi.fn()}
        progress={<p>where your case is</p>}
      />,
    );
    expect(screen.getByText("where your case is")).toBeTruthy();
  });

  it("renders no progress region when handed none", () => {
    render(<DoneStep trade={trade} onFileHelp={vi.fn()} />);
    expect(screen.queryByTestId("done-progress")).toBeNull();
  });

  it("keeps the progress panel and the sign-in CTA independent", () => {
    // The panel must never stand IN PLACE OF the CTA: `account_prompt_shown` counts
    // offers that were drawn, so a panel that suppressed the button would silently
    // change the gate's denominator.
    render(
      <DoneStep
        trade={trade}
        onFileHelp={vi.fn()}
        accountsEnabled
        accountReady
        onSendSignInLink={vi.fn()}
        progress={<p>where your case is</p>}
      />,
    );
    expect(screen.getByText("where your case is")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /sign-in link/i }),
    ).toBeTruthy();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run components/calculator/steps/DoneStep.test.tsx`
Expected: FAIL — TypeScript rejects the unknown `progress` prop, and `getByText("where your case is")` finds nothing.

- [ ] **Step 3: Add the slot to `DoneStep.tsx`**

Add the import at the top of the file:

```tsx
import type { ReactNode } from "react";
```

Add the prop to the destructured parameter list, after `accountReady = false`:

```tsx
  progress,
```

Add it to the prop type, after the `accountReady?: boolean;` entry:

```tsx
  /**
   * "Where is my case?" — rendered as given, or absent.
   *
   * A SLOT RATHER THAN A LEAD ID, so this file stays presentational (see the module
   * doc): the fetch, the lead id and the failure handling all live in
   * components/calculator/DoneCaseProgress.tsx, and this component renders a node.
   *
   * It sits BESIDE the sign-in CTA below, never instead of it. `account_prompt_shown`
   * counts offers that were actually drawn, so a panel that suppressed the button
   * would change the denominator of the gate's conversion rate without changing a
   * test.
   */
  progress?: ReactNode;
```

Insert the render between the `accountReady`/details paragraph and the sign-in CTA comment block:

```tsx
      {/* Above the CTAs and below the confirmation: someone reading this screen has
          just handed over documents and wants to know we have them, before they are
          asked to do anything else. Absent entirely when the stage could not be
          established — see DoneCaseProgress, which returns null on every failure. */}
      {progress && (
        <div data-testid="done-progress" className="mt-6 text-left">
          {progress}
        </div>
      )}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run components/calculator/steps/DoneStep.test.tsx`
Expected: PASS (existing tests plus 3 new)

- [ ] **Step 5: Wire it in `components/Calculator.tsx`**

Add the import beside the other calculator-step imports:

```tsx
import { DoneCaseProgress } from "@/components/calculator/DoneCaseProgress";
```

In the `{step === "done" && (<DoneStep …` block, add the prop immediately after `trade={trade}`:

```tsx
          // Only with a lead to ask about. A capture that returned no id skips
          // straight to this screen (see onCaptured), and there is nothing to read a
          // stage from — so no panel, rather than a panel that says we are waiting.
          //
          // `leadId` SURVIVES A RELOAD where `uploadToken` does not: resume.ts
          // persists the id and deliberately excludes the token as a credential. That
          // asymmetry is why this panel is keyed on the id and the sign-in button on
          // the token.
          progress={leadId ? <DoneCaseProgress leadId={leadId} /> : undefined}
```

- [ ] **Step 6: Run the full suite and the typechecker**

Run: `npx vitest run components/Calculator.test.tsx && npm run typecheck`
Expected: PASS, and no type errors.

- [ ] **Step 7: Commit**

```bash
git add components/calculator/steps/DoneStep.tsx components/calculator/steps/DoneStep.test.tsx components/Calculator.tsx
git commit -m "feat(calculator): show where the case stands on the done screen"
```

### Task 4: Ship phase B1

- [ ] **Step 1: Run the pre-PR checks**

Run: `npm test && npm run typecheck && npm run build`
Expected: all green. If `npm run lint` reports red, re-run it as `rtk proxy npx biome check .` — through the RTK wrapper it prints `ESLint output (JSON parse failed…)` and returns 1 while Biome itself exits 0.

- [ ] **Step 2: Open the PR**

```bash
git push -u origin feature/done-screen-case-progress
gh pr create --base develop \
  --title "feat(calculator): show where the case stands on the done screen" \
  --body-file .github/pr-body.md
```

The PR body must state: the reload asymmetry (`leadId` persisted, `uploadToken` not), the existing precedent that `/api/bank-statements/submit` already takes a body `leadId` for a write, the non-enumeration property, and that `account_prompt_shown` is untouched.

---

## Phase A — bounded retry

**One PR.** Depends on nothing. This is the phase that fixes the observed defect: batch `d9649dea` on staging, 9 Sep 2026 — **14 of 24 files parsed, every one reconciled, then silence.** Fourteen steps `succeeded`, zero claimed, nothing new. Not a cap (27 per batch, 3 batches per lead per day, 300 per day, against 14 steps in 1 batch) and not a parse failure. A dropped hop ends the run permanently, by design.

⚠️ **This got more urgent on 10 Sep 2026, mid-plan.** #512 set `AUTO_PIPELINE_ENABLED` in **production**, so the unattended pipeline is one secret away from running for real customers — and the case with nobody watching is exactly the case A exists for. `PIPELINE_TOKEN` is not set there yet (that PR says so in terms), so nothing is dispatching in production today; **the moment it is set, a dropped hop there costs a real customer with no operator click behind them.** Task 8's `not_configured` guard exists because of that gap: see [open item 2](#open-items-for-a-human-before-or-during-execution).

**What changes, and what does not.** `nextStep` is untouched: it already refuses to re-run a terminal file, and that refusal is the reason retry can be added at all. `advancePipeline` is untouched: it already checks the flag, the hop ceiling, the caps, expires stale leases, claims before transmitting and releases on every outcome. **A adds one function that decides whether to ask `advancePipeline` for another hop, and one scheduled caller for it.**

⚠️ **The cron mechanism the spec assumed is not available, and this is the plan's one deviation from it.** The spec says *"Cron backstop — ships WITH A, as its only caller."* A Cloudflare Cron Trigger needs a `scheduled()` handler on the Worker, and OpenNext generates `.open-next/worker.js` exporting **only** `fetch` (verified in `@opennextjs/cloudflare@1.20.4` at `dist/cli/templates/worker.js:15-16`; `wrangler.jsonc` declares no `triggers`/`crons`). That is the **same objection that rejected Cloudflare Queues** in `docs/superpowers/specs/2026-09-03-auto-parse-categorise-trigger-design.md` — *"a `queue()` handler, which means customising the worker entry OpenNext generates"*. A cron trigger declared without that handler fires into nothing and reports success, which is the exact class of silent failure this pipeline keeps warning about.

**So the backstop is a scheduled GitHub Actions workflow calling an internal sweep route**, and that is a *better* fit than the alternative the 3 Sep spec rejected. It rejected n8n as the driver because *"orchestration would leave the repo — unversioned, untested — and put a third party in the path that gates a customer's ability to pay."* A workflow in `.github/workflows/` is versioned in this repo, reviewed in this PR, and this repo **already runs a scheduled workflow for exactly this "periodic poke" role** (`.github/workflows/subprocessor-check.yml`). The dependency is also far weaker than orchestration: if the schedule never fires, the pipeline is exactly where it is today — stalled — so a missed poke costs nothing that is not already lost.

⚠️ **Two facts about GitHub schedules, both inherited from the existing workflow's own header:** scheduled workflows **only run on the default branch** (`develop` here), so the file does nothing until it is merged there; and **GitHub disables schedules after 60 days with no repository activity**, so a long quiet period would silently stop the sweep.

### Task 5: The two new ceilings

**Files:**
- Modify: `config/auto-pipeline.ts`
- Test: `config/auto-pipeline.test.ts`

**Interfaces:**
- Produces: `PIPELINE_STALL_AFTER_MS: number` and `MAX_PIPELINE_RESUMES_PER_SWEEP: number`. Consumed by Tasks 6, 8 and 9.

- [ ] **Step 1: Write the failing test**

Append to `config/auto-pipeline.test.ts`:

```ts
describe("resume ceilings", () => {
  it("waits a minute of quiet before calling a batch stalled", () => {
    expect(PIPELINE_STALL_AFTER_MS).toBe(60_000);
  });

  it("is far shorter than the lease TTL, and that is the point", () => {
    // The two answer DIFFERENT questions. PIPELINE_LEASE_TTL_MS is how long a
    // running step may hold its lease; a live lease is therefore the "in flight"
    // signal all by itself. PIPELINE_STALL_AFTER_MS only measures the gap between
    // one step RELEASING its lease and the next CLAIMING one — milliseconds in a
    // healthy chain. Setting this to the TTL would make a customer wait ten minutes
    // to recover from a gap detectable in one.
    expect(PIPELINE_STALL_AFTER_MS).toBeLessThan(PIPELINE_LEASE_TTL_MS);
  });

  it("resumes at most ten batches in one sweep", () => {
    expect(MAX_PIPELINE_RESUMES_PER_SWEEP).toBe(10);
  });

  it("never lets one sweep exceed the daily step ceiling", () => {
    // A sweep dispatches at most one hop per batch, so one run can add at most
    // MAX_PIPELINE_RESUMES_PER_SWEEP claims. It must stay small against the daily
    // ceiling, or a frequent sweep would spend the day's budget on retries.
    expect(MAX_PIPELINE_RESUMES_PER_SWEEP).toBeLessThan(
      MAX_PIPELINE_STEPS_PER_DAY / 10,
    );
  });
});
```

Add `PIPELINE_STALL_AFTER_MS`, `MAX_PIPELINE_RESUMES_PER_SWEEP` and `MAX_PIPELINE_STEPS_PER_DAY` to that file's existing import from `./auto-pipeline`, and `PIPELINE_LEASE_TTL_MS` if it is not already there.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/auto-pipeline.test.ts`
Expected: FAIL — `PIPELINE_STALL_AFTER_MS` is not exported.

- [ ] **Step 3: Add the constants**

Append to `config/auto-pipeline.ts`, after `PIPELINE_LEASE_TTL_MS`:

```ts
/**
 * How long a batch must go with NOTHING HAPPENING before a resume may act on it.
 *
 * ⚠️ THIS IS NOT A SECOND LEASE TTL, and the difference is the whole reason it is
 * one minute and not ten. `PIPELINE_LEASE_TTL_MS` is how long a RUNNING step may
 * hold its lease — so a live claim is, by itself, proof the chain is in flight, and
 * a resume that sees one does nothing. This constant measures the OTHER gap: the
 * time between one step releasing its lease and the next claiming one, which in a
 * healthy chain is a single server-to-server round trip. Milliseconds.
 *
 * A minute is therefore ~40× the observed healthy cadence (a parse step ran roughly
 * every 90 seconds on the staging batch that stalled) while still recovering a
 * dropped hop in a minute rather than ten. Reusing the lease TTL here would make a
 * customer who is watching the parse list wait ten minutes for a gap that is
 * detectable in one.
 */
export const PIPELINE_STALL_AFTER_MS = 60_000;

/**
 * How many stalled batches one sweep may resume.
 *
 * A sweep dispatches AT MOST ONE HOP PER BATCH, so this bounds a run at ten new
 * claim rows however many stalled batches it finds — a hard stop on the pathological
 * case where a systemic fault (a wrong PIPELINE_TOKEN, say) has left every batch of
 * the day stalled and each sweep would otherwise try to restart all of them.
 *
 * Ten is generous against real volume: 28 leads arrived in six weeks before launch,
 * and MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY is 3. It is also small against
 * MAX_PIPELINE_STEPS_PER_DAY (300), so a frequent sweep cannot spend the day's step
 * budget on retries and starve a genuine upload — the ceiling a resume must never
 * compete with, because a customer waiting on a fresh batch outranks one waiting on
 * a retry.
 */
export const MAX_PIPELINE_RESUMES_PER_SWEEP = 10;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run config/auto-pipeline.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add config/auto-pipeline.ts config/auto-pipeline.test.ts
git commit -m "feat(pipeline): add the stall threshold and the per-sweep resume ceiling"
```

### Task 6: Read a batch's claim activity

**Files:**
- Modify: `lib/bank-statements/pipeline-lease.ts`
- Test: `lib/bank-statements/pipeline-lease.test.ts`

**Interfaces:**
- Consumes: `PIPELINE_LEASE_TTL_MS` from `@/config/auto-pipeline`; `getServiceSupabase` from `@/lib/supabase/server`.
- Produces:

```ts
export interface BatchClaimActivity {
  /** Claim rows for this batch at ANY outcome — the hop position to resume from. */
  rowCount: number;
  /** A row still `claimed` and inside PIPELINE_LEASE_TTL_MS: a step is in flight. */
  liveClaim: boolean;
  /** ISO timestamp of the most recent thing that happened, or null when nothing has. */
  lastActivityAt: string | null;
}
export async function readBatchClaimActivity(
  batchId: string,
): Promise<BatchClaimActivity | null>;
```

`null` means the read failed and the caller must NOT act. Consumed by Task 8.

- [ ] **Step 1: Write the failing test**

Append to `lib/bank-statements/pipeline-lease.test.ts`. It needs an `eq`-chaining fake; the existing `fakeClient` returns the module-level `select` spy, so configure `select` to return a chainable object per test:

```ts
describe("readBatchClaimActivity", () => {
  const BATCH = "33333333-3333-3333-3333-333333333333";
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

  /** `select(...).eq(...)` resolving to these rows. */
  const rows = (data: unknown[] | null, error: { message: string } | null = null) =>
    select.mockReturnValue({
      eq: () => Promise.resolve({ data, error }),
    });

  it("counts every row, whatever its outcome — that is the hop position", async () => {
    rows([
      { created_at: iso(500_000), finished_at: iso(490_000), outcome: "succeeded" },
      { created_at: iso(400_000), finished_at: iso(390_000), outcome: "failed" },
      { created_at: iso(300_000), finished_at: iso(290_000), outcome: "expired" },
    ]);

    const activity = await readBatchClaimActivity(BATCH);

    expect(activity?.rowCount).toBe(3);
    expect(activity?.liveClaim).toBe(false);
  });

  it("reports a live claim while one is held inside the lease TTL", async () => {
    rows([
      { created_at: iso(PIPELINE_LEASE_TTL_MS / 2), finished_at: null, outcome: "claimed" },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      liveClaim: true,
    });
  });

  it("does not report a claim held PAST the TTL as live", async () => {
    // A crashed runner. `expireStalePipelineClaims` will free it on the next claim
    // attempt, so a resume must be allowed to make that attempt.
    rows([
      { created_at: iso(PIPELINE_LEASE_TTL_MS + 1_000), finished_at: null, outcome: "claimed" },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      liveClaim: false,
    });
  });

  it("takes the latest of finished_at and created_at as the last activity", async () => {
    const finished = iso(10_000);
    rows([
      { created_at: iso(90_000), finished_at: finished, outcome: "succeeded" },
      { created_at: iso(50_000), finished_at: null, outcome: "expired" },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      lastActivityAt: finished,
    });
  });

  it("reports no activity for a batch the pipeline never touched", async () => {
    rows([]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toEqual({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });
  });

  it("returns null on a read error rather than an empty activity", async () => {
    // FAIL-CLOSED. An empty activity reads as "never started, nothing in flight",
    // which is precisely the state that invites a dispatch.
    rows(null, { message: "boom" });

    await expect(readBatchClaimActivity(BATCH)).resolves.toBeNull();
  });

  it("returns null when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(readBatchClaimActivity(BATCH)).resolves.toBeNull();
  });
});
```

Add `readBatchClaimActivity` to the file's import from `./pipeline-lease`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts`
Expected: FAIL — `readBatchClaimActivity` is not exported.

- [ ] **Step 3: Implement it**

Append to `lib/bank-statements/pipeline-lease.ts`:

```ts
/**
 * The three facts a resume needs about one batch, from ONE read.
 *
 * `rowCount` is the hop position. It counts claim rows at any outcome, which is the
 * SAME count `countPipelineClaims` reports as `stepsForBatch` for the `batch_steps`
 * ceiling — so a resumed hop and the cap that bounds it are measured off one number
 * and cannot disagree about how far a batch has got.
 */
export interface BatchClaimActivity {
  /** Claim rows for this batch at ANY outcome — the hop position to resume from. */
  rowCount: number;
  /**
   * A row still `claimed` and created inside PIPELINE_LEASE_TTL_MS.
   *
   * THIS IS THE "IN FLIGHT" SIGNAL, and it is why the stall threshold can be a
   * minute: a step legitimately holding its lease is visible here, so the threshold
   * never has to allow for one.
   *
   * A claim held PAST the TTL is deliberately NOT live — that is a crashed runner,
   * and `expireStalePipelineClaims` frees it on the next claim attempt, so a resume
   * must be allowed to make that attempt.
   */
  liveClaim: boolean;
  /** ISO timestamp of the most recent thing that happened, or null when nothing has. */
  lastActivityAt: string | null;
}

/**
 * Read one batch's claim activity, or null when it cannot be established.
 *
 * FAIL-CLOSED, like every other read in this module: null must stop the caller. An
 * empty `BatchClaimActivity` would read as "never started, nothing in flight" —
 * exactly the state that invites a dispatch — so a failed read may never be
 * collapsed into one.
 *
 * Never throws: callers run inside `ctx.waitUntil` or a route that has already
 * decided its response.
 */
export async function readBatchClaimActivity(
  batchId: string,
): Promise<BatchClaimActivity | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;

    // Bounded by MAX_PIPELINE_STEPS_PER_BATCH (27) in practice: every row here is
    // written by `claimPipelineStep`, which `advancePipeline` calls only after the
    // `batch_steps` cap check. No limit is set because there is nothing to truncate.
    const { data, error } = await svc
      .from(TABLE)
      .select("created_at, finished_at, outcome")
      .eq("batch_id", batchId);

    if (error) {
      // Message only — never the row, matching this module's logging contract.
      console.error("[pipeline] claim activity read failed", {
        batchId,
        error: error.message,
      });
      return null;
    }

    const rows = (data ?? []) as Array<{
      created_at: string;
      finished_at: string | null;
      outcome: string;
    }>;

    const liveAfter = Date.now() - PIPELINE_LEASE_TTL_MS;
    let liveClaim = false;
    let lastActivityAt: string | null = null;

    for (const row of rows) {
      if (
        row.outcome === "claimed" &&
        new Date(row.created_at).getTime() > liveAfter
      ) {
        liveClaim = true;
      }
      // `finished_at` when the step has ended, `created_at` while it has not: the
      // question is "when did anything last happen", and a released step's release
      // is later than its claim. ISO-8601 UTC from timestamptz, so a lexicographic
      // comparison is chronological — the same property summariseProposals relies on.
      const at = row.finished_at ?? row.created_at;
      if (!lastActivityAt || at > lastActivityAt) lastActivityAt = at;
    }

    return { rowCount: rows.length, liveClaim, lastActivityAt };
  } catch (err) {
    console.error("[pipeline] claim activity read threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts`
Expected: PASS (existing tests plus 7 new)

- [ ] **Step 5: Commit**

```bash
git add lib/bank-statements/pipeline-lease.ts lib/bank-statements/pipeline-lease.test.ts
git commit -m "feat(pipeline): read a batch's claim activity in one query"
```

### Task 7: Give `BatchRow` its upload time

**Files:**
- Modify: `lib/bank-statements/store.ts` (`BatchRow`, `getBatch`, the in-memory stub)
- Test: `lib/bank-statements/store.test.ts`

**Interfaces:**
- Produces: `BatchRow.uploadedAt: string` — ISO-8601, server-stamped by the database.

**Why this is needed and not gold-plating.** `resumeBatch` needs a reference time for *"how long has nothing happened"*. When a batch has claim rows that is `lastActivityAt`. When it has **none** — the case where `kickOffStatementPipeline` failed outright, which is the single most valuable case for a watching customer — there is no activity to measure from, and `BatchRow` today carries only `id`, `leadId` and `files`. Without an upload time, a resume on a claim-less batch either fires immediately (racing a hop 0 that is still in flight) or never fires at all. `bank_statement_uploads.uploaded_at` already exists and is server-stamped.

- [ ] **Step 1: Write the failing test**

Append to the `getBatch` block of `lib/bank-statements/store.test.ts`:

```ts
  it("returns the batch's server-stamped upload time", () => {
    // A resume with no claim rows to measure from has nothing else to date the batch
    // by — see lib/bank-statements/pipeline-resume.ts.
    // (Wire this into whichever fake the surrounding `getBatch` tests already use,
    // adding `uploaded_at: "2026-09-09T10:00:00.000Z"` to the row it resolves.)
    expect.hasAssertions();
  });
```

Then replace that placeholder body with a real assertion in the shape the surrounding tests already use — read the existing `getBatch` describe block first and follow its fake exactly, adding `uploaded_at` to the resolved row and asserting `uploadedAt` on the result.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/bank-statements/store.test.ts`
Expected: FAIL — `uploadedAt` is not on the returned object.

- [ ] **Step 3: Make the three changes**

In `lib/bank-statements/store.ts`, add the field to `BatchRow` (after `leadId`):

```ts
  /**
   * When the batch arrived, ISO-8601 — server-stamped by the database, never read
   * from a client.
   *
   * Here for `resumeBatch`, which needs a reference time for "how long has nothing
   * happened" and has none when a batch has no claim rows at all — the case where
   * the kickoff dispatch failed outright and no hop ever ran.
   */
  uploadedAt: string;
```

Extend `getBatch`'s select and mapping:

```ts
        .select("id, lead_id, files, uploaded_at")
```

```ts
      return {
        id: String(data.id),
        leadId: data.lead_id ? String(data.lead_id) : null,
        // NOT NULL with a database default, so a row always has one; coerced rather
        // than trusted so a malformed value cannot flow into a Date comparison as
        // `undefined`.
        uploadedAt: String(data.uploaded_at),
        files: (data.files ?? []) as BatchRow["files"],
      };
```

And in the in-memory stub's `getBatch` (around line 468), return the same shape it returns today plus `uploadedAt`. It currently returns `null` unconditionally — if that is still true, no change is needed there; confirm by reading it, and if it does build a row, stamp `new Date().toISOString()`.

- [ ] **Step 4: Run tests and the typechecker**

Run: `npx vitest run lib/bank-statements && npm run typecheck`
Expected: PASS. The typechecker is what finds every other construction site of `BatchRow` (tests included) — fix each by adding an ISO string.

- [ ] **Step 5: Commit**

```bash
git add lib/bank-statements/store.ts lib/bank-statements/store.test.ts
git commit -m "feat(bank-statements): carry a batch's upload time on BatchRow"
```

### Task 8: `resumeBatch` — the one shared resume function

**Files:**
- Create: `lib/bank-statements/pipeline-resume.ts`
- Test: `lib/bank-statements/pipeline-resume.test.ts`

**Interfaces:**
- Consumes: `AUTO_PIPELINE_ENABLED`, `MAX_PIPELINE_STEPS_PER_BATCH`, `PIPELINE_STALL_AFTER_MS` from `@/config/auto-pipeline`; `readBatchClaimActivity` from `./pipeline-lease` (Task 6); `BatchRow.uploadedAt` from `./store` (Task 7); `dispatchNextHop` from `./pipeline-runner`; `summariseParsedFiles`, `getParsedStatementsForBatch`, `getProposalsForBatch`, `proposalsAttempted`, `nextStep`, `notifyOpsPipelineStalled`.
- Produces:

```ts
export type ResumeIdleReason =
  | "disabled"
  | "not_configured"
  | "in_flight"
  | "too_soon"
  | "nothing_to_do";
export type ResumeBlockedReason =
  | "activity_unreadable"
  | "batch_missing"
  | "state_unreadable"
  | "hop_ceiling";
export type ResumeOutcome =
  | { kind: "dispatched"; hop: number }
  | { kind: "idle"; reason: ResumeIdleReason }
  | { kind: "blocked"; reason: ResumeBlockedReason };
export async function resumeBatch(batchId: string): Promise<ResumeOutcome>;
```

Consumed by Task 9 (the sweep route) and Task 12 (the status endpoint — its second call site).

**Where it lives, and why not in `pipeline-runner.ts`.** `store.ts → pipeline-kickoff.ts` and `pipeline-runner.ts → store.ts` already exist, so the runner cannot be imported by the store. `resumeBatch` needs the runner (`dispatchNextHop`) *and* the store (`getBatch`), so it must sit downstream of both. A new leaf module that nothing in `lib/bank-statements/` imports back is the only arrangement with no cycle — the same reasoning `pipeline-kickoff.ts`'s header gives for not sharing a function with the runner.

- [ ] **Step 1: Write the failing test**

Create `lib/bank-statements/pipeline-resume.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STALL_AFTER_MS,
} from "@/config/auto-pipeline";

vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  AUTO_PIPELINE_ENABLED: true,
}));
vi.mock("./pipeline-lease", () => ({ readBatchClaimActivity: vi.fn() }));
vi.mock("./pipeline-runner", () => ({ dispatchNextHop: vi.fn() }));
vi.mock("./parsed-store", () => ({ getParsedStatementsForBatch: vi.fn() }));
vi.mock("./proposal-store", () => ({ getProposalsForBatch: vi.fn() }));
vi.mock("./store", () => ({ getBankStatementStore: vi.fn() }));
vi.mock("@/lib/ops/notify", () => ({ notifyOpsPipelineStalled: vi.fn() }));
vi.mock("@/lib/env", () => ({ readEnv: vi.fn() }));

import { readEnv } from "@/lib/env";
import { notifyOpsPipelineStalled } from "@/lib/ops/notify";
import { getParsedStatementsForBatch } from "./parsed-store";
import { readBatchClaimActivity } from "./pipeline-lease";
import { resumeBatch } from "./pipeline-resume";
import { dispatchNextHop } from "./pipeline-runner";
import { getProposalsForBatch } from "./proposal-store";
import { getBankStatementStore } from "./store";

const BATCH = "44444444-4444-4444-4444-444444444444";
const LEAD = "55555555-5555-5555-5555-555555555555";

const mockActivity = vi.mocked(readBatchClaimActivity);
const mockDispatch = vi.mocked(dispatchNextHop);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockProposals = vi.mocked(getProposalsForBatch);
const mockStore = vi.mocked(getBankStatementStore);
const mockAlert = vi.mocked(notifyOpsPipelineStalled);
const mockEnv = vi.mocked(readEnv);

const quiet = () => new Date(Date.now() - PIPELINE_STALL_AFTER_MS - 1_000).toISOString();

/** Two files, both with a path, so `summariseParsedFiles` can align them. */
const batchWith = (files = 2) => ({
  id: BATCH,
  leadId: LEAD,
  uploadedAt: quiet(),
  files: Array.from({ length: files }, (_, i) => ({
    name: `statement-${i}.pdf`,
    type: "application/pdf",
    size: 1,
    path: `${BATCH}/statement-${i}.pdf`,
  })),
});

/** A stored parse row for file `index` that reconciled. Shape per ParsedStatementRecord. */
const reconciledRow = (index: number) => ({
  filePath: `${BATCH}/statement-${index}.pdf`,
  sourceType: "bank" as const,
  reconCode: null,
  detail: null,
  parsedAt: quiet(),
  parsed: {
    openingBalancePence: 0,
    closingBalancePence: 0,
    transactions: [],
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  // Configured by default; the "not configured" test below overrides this.
  mockEnv.mockImplementation((key) =>
    key === "BASE_URL"
      ? "https://staging.quibo.co.uk"
      : key === "PIPELINE_TOKEN"
        ? "tok"
        : undefined,
  );
  mockStore.mockReturnValue({
    getBatch: vi.fn().mockResolvedValue(batchWith()),
  } as unknown as ReturnType<typeof getBankStatementStore>);
  mockActivity.mockResolvedValue({
    rowCount: 1,
    liveClaim: false,
    lastActivityAt: quiet(),
  });
  mockParsed.mockResolvedValue([]);
  mockProposals.mockResolvedValue([]);
});

describe("resumeBatch", () => {
  it("dispatches the next hop when work is outstanding and nothing is live", async () => {
    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 1,
    });
    expect(mockDispatch).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 1,
      leadId: LEAD,
    });
  });

  it("takes the hop from the claim row count, so the ceiling still bounds it", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 14,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 14,
    });
  });

  it("does nothing while a claim is live", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 3,
      liveClaim: true,
      lastActivityAt: new Date().toISOString(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "in_flight",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("dispatches when the lease has expired", async () => {
    // A crashed runner leaves outcome='claimed' past the TTL, which
    // readBatchClaimActivity reports as NOT live. advancePipeline expires it before
    // its own claim, so the retried insert is still protected by the unique index.
    mockActivity.mockResolvedValue({
      rowCount: 5,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({
      kind: "dispatched",
    });
  });

  it("does nothing while the last activity is still recent", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 2,
      liveClaim: false,
      lastActivityAt: new Date().toISOString(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "too_soon",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("dates a batch with no claim rows by its upload time", async () => {
    // The kickoff-never-ran case. Nothing has happened, so there is no activity to
    // measure from — and this is the case a watching customer needs most.
    mockActivity.mockResolvedValue({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 0,
    });
  });

  it("will not resume a batch uploaded moments ago with no claim rows yet", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });
    mockStore.mockReturnValue({
      getBatch: vi.fn().mockResolvedValue({
        ...batchWith(),
        uploadedAt: new Date().toISOString(),
      }),
    } as unknown as ReturnType<typeof getBankStatementStore>);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "too_soon",
    });
  });

  it("stops and alerts at the hop ceiling, without dispatching", async () => {
    mockActivity.mockResolvedValue({
      rowCount: MAX_PIPELINE_STEPS_PER_BATCH,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "hop_ceiling",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockAlert).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: LEAD,
      reason: "resume_hop_ceiling",
      cap: "batch_steps",
    });
  });

  it("is a no-op, not an error, when every file is already parsed", async () => {
    mockParsed.mockResolvedValue([reconciledRow(0), reconciledRow(1)] as never);
    mockProposals.mockResolvedValue([{ merchantKey: "x" }] as never);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "nothing_to_do",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockAlert).not.toHaveBeenCalled();
  });

  it("is a no-op when nextStep stops, and does NOT re-alert", async () => {
    // advancePipeline already alerted when it stopped. A resume that re-alerted
    // every sweep would turn one stall into an SMS every fifteen minutes.
    mockParsed.mockResolvedValue([
      { ...reconciledRow(0), parsed: null, reconCode: "opening_mismatch", detail: "x" },
      reconciledRow(1),
    ] as never);

    const outcome = await resumeBatch(BATCH);

    expect(outcome).toEqual({ kind: "idle", reason: "nothing_to_do" });
    expect(mockAlert).not.toHaveBeenCalled();
  });

  it("dispatches for an unparsed file even when an earlier one failed", async () => {
    // nextStep's existing rule: outstanding parses come first, IN ORDER, even when a
    // later file has already failed. The failed file is never re-run.
    mockParsed.mockResolvedValue([
      { ...reconciledRow(0), parsed: null, reconCode: "opening_mismatch", detail: "x" },
    ] as never);

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({
      kind: "dispatched",
    });
    // File 1 — the unparsed one. The step and index are derived server-side by
    // advancePipeline, so all this asserts is that a hop was asked for.
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("claims no dispatch when PIPELINE_TOKEN is unset", async () => {
    // THE STATE PRODUCTION IS IN TODAY (#512, 10 Sep 2026): the flag is on, the
    // secret is not set. `dispatchNextHop` returns void either way, so without this
    // branch the sweep would count resumes that never left and the watched list
    // would tell a subbie we had picked their batch back up when we had not.
    mockEnv.mockImplementation((key) =>
      key === "BASE_URL" ? "https://quibo.co.uk" : undefined,
    );

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "not_configured",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("claims no dispatch when BASE_URL is unset", async () => {
    mockEnv.mockImplementation((key) => (key === "PIPELINE_TOKEN" ? "tok" : undefined));

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "not_configured",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("does nothing when the activity read fails", async () => {
    mockActivity.mockResolvedValue(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "activity_unreadable",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("does nothing when the batch cannot be read", async () => {
    mockStore.mockReturnValue({
      getBatch: vi.fn().mockResolvedValue(null),
    } as unknown as ReturnType<typeof getBankStatementStore>);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "batch_missing",
    });
  });

  it("does nothing when the parse state cannot be read", async () => {
    mockParsed.mockResolvedValue(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "state_unreadable",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("never throws, whatever the store does", async () => {
    mockStore.mockReturnValue({
      getBatch: vi.fn().mockRejectedValue(new Error("boom")),
    } as unknown as ReturnType<typeof getBankStatementStore>);

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({ kind: "blocked" });
  });
});

describe("resumeBatch with automation off", () => {
  it("does nothing at all", async () => {
    vi.resetModules();
    vi.doMock("@/config/auto-pipeline", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
      AUTO_PIPELINE_ENABLED: false,
    }));
    const { resumeBatch: gated } = await import("./pipeline-resume");

    await expect(gated(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "disabled",
    });
  });
});
```

⚠️ **`reconciledRow`'s `parsed` payload must satisfy the real reconciler.** Read `lib/statement-parse/types.ts` and `reconcileBankStatement` before writing these fixtures, and copy the minimal reconciling shape from an existing fixture in `lib/bank-statements/parsed-status.test.ts` rather than inventing one — a payload that fails to reconcile would make the "already parsed" test pass for the wrong reason.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/bank-statements/pipeline-resume.test.ts`
Expected: FAIL — `Failed to resolve import "./pipeline-resume"`.

- [ ] **Step 3: Implement it**

Create `lib/bank-statements/pipeline-resume.ts`:

```ts
/**
 * Ask the pipeline for one more hop when a batch has stalled.
 *
 * ---------------------------------------------------------------------------
 * IT RETRIES DISPATCH GAPS, NEVER A FAILED PARSE.
 * ---------------------------------------------------------------------------
 * The pipeline was built with no retry at all, and that rule was RIGHT ABOUT
 * PARSES and over-broad about TRANSPORT. A password-protected PDF fails identically
 * every time, so re-running it spends an opus call at effort `high` to learn
 * nothing — and re-sending is a fresh, irreversible disclosure of a customer's
 * document to a third-party processor. A DROPPED HOP is a different animal: nothing
 * about the batch has changed, no new disclosure is implied by asking for the step
 * that was already selected, and the observed failure (staging, 9 Sep 2026: 14 of 24
 * files parsed, every one reconciled, then silence) leaves a customer waiting
 * forever.
 *
 * This function never decides WHICH step to run. `nextStep` does, server-side,
 * inside `advancePipeline` — and it already refuses to re-run a terminal file. So
 * the no-retry rule is preserved by delegation rather than restated here.
 *
 * ---------------------------------------------------------------------------
 * THE ORDER IS THE CONTRACT.
 * ---------------------------------------------------------------------------
 *   flag → activity → live claim → batch → quiet period → hop ceiling
 *        → derived state → nextStep → dispatch
 *
 * Every refusal above `dispatch` costs nothing and transmits nothing. The cheap
 * checks come first: the flag reads a constant, the activity read is one query, and
 * a live claim ends it before the batch is even fetched.
 *
 * ---------------------------------------------------------------------------
 * SAFETY IS ENTIRELY MACHINERY THAT ALREADY EXISTS.
 * ---------------------------------------------------------------------------
 *   • the PARTIAL UNIQUE INDEX on live claims makes a double dispatch harmless —
 *     two racing resumes produce one claim and one silent `already_claimed`
 *   • PIPELINE_LEASE_TTL_MS makes a crashed step reclaimable, and
 *     `expireStalePipelineClaims` runs inside `advancePipeline` before its claim
 *   • MAX_PIPELINE_STEPS_PER_BATCH bounds the total, and because the hop is taken
 *     from the CLAIM ROW COUNT it is the same number the `batch_steps` cap counts —
 *     so a resumed chain cannot walk past the ceiling by restarting at hop 0
 *   • every cap and the flag are re-checked by `advancePipeline` regardless of what
 *     this function concluded
 *
 * A RESUME THAT FINDS NOTHING TO DO IS A NO-OP, NOT AN ERROR — and it does not
 * alert. `advancePipeline` already alerted when it stopped; re-alerting on every
 * sweep would turn one stall into an SMS every fifteen minutes and train ops to
 * ignore the channel. The ONE thing this function alerts on is the hop ceiling,
 * which is new information: the batch cannot be finished automatically and needs the
 * admin fallback.
 *
 * NEVER THROWS. Its callers are a route that has already decided its response and,
 * later, a customer-facing status poll.
 */

import {
  AUTO_PIPELINE_ENABLED,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STALL_AFTER_MS,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { notifyOpsPipelineStalled } from "@/lib/ops/notify";
import { summariseParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { readBatchClaimActivity } from "./pipeline-lease";
import { dispatchNextHop } from "./pipeline-runner";
import { nextStep } from "./pipeline-steps";
import { proposalsAttempted } from "./proposal-status";
import { getProposalsForBatch } from "./proposal-store";
import { getBankStatementStore } from "./store";

/** Nothing needed doing. Not a failure — see this module's header. */
export type ResumeIdleReason =
  /** AUTO_PIPELINE_ENABLED is off. */
  | "disabled"
  /**
   * BASE_URL or PIPELINE_TOKEN is unset, so a dispatch would be a silent no-op.
   *
   * ⚠️ NOT THE SAME AS `disabled`, and this distinction is live right now: as of
   * 10 Sep 2026 production has AUTO_PIPELINE_ENABLED set and PIPELINE_TOKEN NOT
   * yet set, which `kickOffStatementPipeline` degrades to the manual journey
   * (`if (!base || !token) return;`). Without this branch a resume would return
   * `dispatched` for a hop that never left, so the sweep would report `resumed`
   * for nothing and the watched list would tell a subbie we had picked their batch
   * back up when we had not.
   */
  | "not_configured"
  /** A step is claimed and inside its lease: the chain is alive. */
  | "in_flight"
  /** Something happened recently enough that a gap cannot be distinguished yet. */
  | "too_soon"
  /** `nextStep` reports done or stop — including every terminal file. */
  | "nothing_to_do";

/** Something could not be established, or the batch is beyond automatic help. */
export type ResumeBlockedReason =
  | "activity_unreadable"
  | "batch_missing"
  | "state_unreadable"
  | "hop_ceiling";

export type ResumeOutcome =
  | { kind: "dispatched"; hop: number }
  | { kind: "idle"; reason: ResumeIdleReason }
  | { kind: "blocked"; reason: ResumeBlockedReason };

export async function resumeBatch(batchId: string): Promise<ResumeOutcome> {
  try {
    // Read here as well as in the route and in `advancePipeline`, for the reason
    // `runParseFile` reads AI_PARSE_ENABLED itself: any caller inherits the gate
    // rather than having to remember it. All three read one const.
    if (!AUTO_PIPELINE_ENABLED) return { kind: "idle", reason: "disabled" };

    const activity = await readBatchClaimActivity(batchId);
    // FAIL-CLOSED: an unreadable activity set would otherwise read as "never
    // started, nothing in flight", which is exactly the state that invites a
    // dispatch. Logged by the lease; not alerted, because a database read failure is
    // not a stall and `advancePipeline` has its own alerts for its own reads.
    if (!activity) return { kind: "blocked", reason: "activity_unreadable" };

    // Before the batch is even read: the cheapest possible "no".
    if (activity.liveClaim) return { kind: "idle", reason: "in_flight" };

    const batch = await getBankStatementStore().getBatch(batchId);
    // null means "no such batch" OR "the read failed", and neither is a state to ask
    // for a hop from.
    if (!batch) return { kind: "blocked", reason: "batch_missing" };

    // `lastActivityAt` when the pipeline has ever touched this batch, its upload
    // time when it has not — the kickoff-never-ran case, which has no activity to
    // measure from and is the case a watching customer needs most.
    const since = activity.lastActivityAt ?? batch.uploadedAt;
    if (Date.now() - new Date(since).getTime() < PIPELINE_STALL_AFTER_MS) {
      return { kind: "idle", reason: "too_soon" };
    }

    // Checked HERE rather than left to `advancePipeline`, which would also refuse —
    // but only after a dispatch, and a sweep finding a shelf of exhausted batches
    // would burn one invocation each per run. It is also the one refusal worth an
    // alert: the batch cannot be finished automatically any more.
    if (activity.rowCount >= MAX_PIPELINE_STEPS_PER_BATCH) {
      console.error("[pipeline] resume refused at the hop ceiling", {
        batchId,
        rowCount: activity.rowCount,
      });
      await notifyOpsPipelineStalled({
        batchId,
        leadId: batch.leadId,
        reason: "resume_hop_ceiling",
        cap: "batch_steps",
      });
      return { kind: "blocked", reason: "hop_ceiling" };
    }

    const parsedRows = await getParsedStatementsForBatch(batchId);
    const proposalRows = await getProposalsForBatch(batchId);
    // null is never the empty array: collapsing a transient read failure into "this
    // batch has nothing yet" would drive a re-parse of files already stored, and a
    // re-transmission with it.
    if (parsedRows === null || proposalRows === null) {
      console.error("[pipeline] resume could not read batch state", { batchId });
      return { kind: "blocked", reason: "state_unreadable" };
    }

    const statuses = summariseParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it —
      // dropping one shifts every later index, which in the parse step means
      // transmitting the WRONG document. Same call as `advancePipeline`'s.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );
    const decision = nextStep(statuses, {
      attempted: proposalsAttempted(proposalRows),
    });
    // `done` and every `stop` reason alike: there is nothing a hop would do. The stop
    // reasons were already alerted by the run that hit them.
    if (decision.kind !== "run") return { kind: "idle", reason: "nothing_to_do" };

    // THE HOP IS THE CLAIM ROW COUNT, which is the same number the `batch_steps` cap
    // counts — so resuming can never extend a batch past MAX_PIPELINE_STEPS_PER_BATCH,
    // and a resumed chain that keeps stalling converges on the ceiling instead of
    // looping forever. Restarting at 0 would disarm the counter entirely.
    const hop = activity.rowCount;

    // ⚠️ CHECKED HERE BECAUSE `dispatchNextHop` RETURNS VOID. With BASE_URL or
    // PIPELINE_TOKEN unset it logs "not configured" and returns, which is the right
    // behaviour (never an unauthenticated POST, never a guessed relative URL) but is
    // indistinguishable from a successful dispatch to this caller. Reporting
    // `dispatched` there would make the sweep count resumes that never left and make
    // the watched list tell a subbie we had picked their batch back up when we had
    // not. Reading the same two vars is duplication; claiming a dispatch that did not
    // happen is a lie on a customer's screen.
    //
    // LIVE AS OF 10 SEP 2026: production has AUTO_PIPELINE_ENABLED set and
    // PIPELINE_TOKEN still unset (#512), so this is the branch production takes today.
    if (!readEnv("BASE_URL") || !readEnv("PIPELINE_TOKEN")) {
      return { kind: "idle", reason: "not_configured" };
    }

    // Awaited, and it alerts ops itself on a refused, unscheduled or thrown dispatch —
    // the three reasons that already exist. Nothing is added to that vocabulary here.
    await dispatchNextHop({ batchId, hop, leadId: batch.leadId });
    return { kind: "dispatched", hop };
  } catch (err) {
    // Nothing above is documented to throw, so reaching here is a bug — but a
    // rejection would surface as an unhandled rejection in a route that has already
    // answered, or in a customer's status poll.
    console.error("[pipeline] resume threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return { kind: "blocked", reason: "batch_missing" };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/bank-statements/pipeline-resume.test.ts`
Expected: PASS (18 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/bank-statements/pipeline-resume.ts lib/bank-statements/pipeline-resume.test.ts
git commit -m "feat(pipeline): resume a stalled batch from its current hop"
```

### Task 9: Find the stalled batches

**Files:**
- Modify: `lib/bank-statements/pipeline-lease.ts`
- Test: `lib/bank-statements/pipeline-lease.test.ts`

**Interfaces:**
- Produces: `listStalledPipelineBatches(): Promise<string[] | null>` — batch ids, most-recently-stalled first, or `null` when the read failed.

⛔ **THE CANDIDATE SET IS BATCHES WITH AT LEAST ONE CLAIM ROW, AND THAT IS A SAFETY BOUNDARY, NOT AN OPTIMISATION.** Sweeping over `bank_statement_uploads` instead would pick up **every batch ever uploaded**, including every one from before automation existed, and drive each of them to a third-party model. A batch the pipeline never started is not stalled — it is untouched, and nobody decided to transmit it. Requiring a claim row confines the sweep to batches automation has already legitimately begun, which also confines it to post-enablement uploads for free.

⚠️ **The consequence, stated rather than discovered:** a batch whose hop 0 was never accepted has no claim row and so is **invisible to the sweep**. That case already alerts ops (`kickoff_failed` / `kickoff_threw` / `hop_not_scheduled` from `kickOffStatementPipeline`) and is covered by the admin fallback — and by `resumeBatch`'s second caller in Phase B2, where the customer's own poll vouches for the batch they just uploaded. `resumeBatch` itself handles `rowCount: 0` correctly (Task 8); it is only the *sweep's* choice of candidates that requires a claim row, because the sweep has to pick batches with nobody to vouch for them.

- [ ] **Step 1: Write the failing test**

Append to `lib/bank-statements/pipeline-lease.test.ts`:

```ts
describe("listStalledPipelineBatches", () => {
  const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

  /** `select(...).gte(...).limit(...)` resolving to these rows. */
  const rows = (data: unknown[] | null, error: { message: string } | null = null) =>
    select.mockReturnValue({
      gte: () => ({ limit: () => Promise.resolve({ data, error }) }),
    });

  it("returns a batch whose last activity is older than the stall threshold", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("skips a batch that is still moving", async () => {
    rows([
      { batch_id: A, created_at: iso(5_000), finished_at: iso(1_000), outcome: "succeeded" },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("skips a batch holding a live claim, however old its other rows", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 600_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 500_000),
        outcome: "succeeded",
      },
      { batch_id: A, created_at: iso(30_000), finished_at: null, outcome: "claimed" },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("treats a claim held past the lease TTL as stalled, not live", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_LEASE_TTL_MS + 60_000),
        finished_at: null,
        outcome: "claimed",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("orders the most recently stalled batch first", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(3_600_000),
        finished_at: iso(3_500_000),
        outcome: "succeeded",
      },
      {
        batch_id: B,
        created_at: iso(200_000),
        finished_at: iso(150_000),
        outcome: "succeeded",
      },
    ]);

    // B stalled more recently, so its customer is likeliest to still be waiting.
    await expect(listStalledPipelineBatches()).resolves.toEqual([B, A]);
  });

  it("returns null on a read error rather than an empty candidate list", async () => {
    rows(null, { message: "boom" });

    await expect(listStalledPipelineBatches()).resolves.toBeNull();
  });

  it("returns null when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(listStalledPipelineBatches()).resolves.toBeNull();
  });
});
```

Add `listStalledPipelineBatches` to the import from `./pipeline-lease`, and `PIPELINE_STALL_AFTER_MS` to the import from `@/config/auto-pipeline`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts`
Expected: FAIL — `listStalledPipelineBatches` is not exported.

- [ ] **Step 3: Implement it**

Append to `lib/bank-statements/pipeline-lease.ts`:

```ts
/**
 * Batches that look stalled: outstanding-looking, nothing in flight, and quiet for
 * longer than PIPELINE_STALL_AFTER_MS. Most recently stalled first.
 *
 * ⛔ THE CANDIDATE SET IS BATCHES WITH AT LEAST ONE CLAIM ROW, AND THAT IS A SAFETY
 * BOUNDARY. Sweeping `bank_statement_uploads` instead would pick up every batch ever
 * uploaded — including every one from before automation existed — and drive each to a
 * third-party model. A batch the pipeline never started is not stalled; it is
 * untouched, and nobody decided to transmit it. Reading the claim table confines this
 * to batches automation has already legitimately begun, and so to post-enablement
 * uploads, for free.
 *
 * The consequence, stated rather than left to be discovered: a batch whose hop 0 was
 * never accepted has no claim row and is INVISIBLE HERE. That case alerts ops through
 * `kickOffStatementPipeline` (`kickoff_failed` / `kickoff_threw` /
 * `hop_not_scheduled`) and is picked up by the admin fallback — or by `resumeBatch`'s
 * other caller, where a customer's own poll vouches for the batch they just uploaded.
 *
 * WHETHER THERE IS ACTUALLY WORK OUTSTANDING IS NOT DECIDED HERE. This is a cheap
 * pre-filter over one table; `resumeBatch` re-derives the real answer from
 * `nextStep`, and a candidate with nothing to do is a no-op there. Deciding it here
 * would mean reading every candidate's parse rows inside a lease query.
 *
 * ORDERED MOST-RECENTLY-STALLED FIRST because the caller caps how many it resumes
 * (MAX_PIPELINE_RESUMES_PER_SWEEP): under a cap, the customer likeliest to still be
 * waiting should be served first.
 *
 * FAIL-CLOSED and never throws, like everything else in this module.
 */
export async function listStalledPipelineBatches(): Promise<string[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // A 24-HOUR WINDOW, matching `countPipelineClaims`'s own. Older than that, the
    // admin fallback owns the batch: a sweep that reached back indefinitely would
    // keep poking week-old batches until each burned its way to the hop ceiling.
    //
    // `.limit(400)` is a TRIPWIRE, not a real constraint —
    // MAX_PIPELINE_STEPS_PER_DAY is 300, so 400 is headroom over every row the caps
    // permit in the window. The console.error below turns a silent truncation into a
    // visible one, and truncation here would only ever HIDE a stalled batch (fail
    // safe, not fail open), because a hidden candidate is one that does not get
    // resumed.
    const { data, error } = await svc
      .from(TABLE)
      .select("batch_id, created_at, finished_at, outcome")
      .gte("created_at", since)
      .limit(400);

    if (error) {
      console.error("[pipeline] stalled batch scan failed", {
        error: error.message,
      });
      return null;
    }

    const rows = (data ?? []) as Array<{
      batch_id: string;
      created_at: string;
      finished_at: string | null;
      outcome: string;
    }>;
    if (rows.length >= 400) {
      console.error(
        "[pipeline] stalled batch scan hit the read limit; some batches may be hidden",
        { rows: rows.length },
      );
    }

    const liveAfter = Date.now() - PIPELINE_LEASE_TTL_MS;
    const quietBefore = Date.now() - PIPELINE_STALL_AFTER_MS;

    const perBatch = new Map<string, { live: boolean; lastAt: string }>();
    for (const row of rows) {
      const at = row.finished_at ?? row.created_at;
      const live =
        row.outcome === "claimed" &&
        new Date(row.created_at).getTime() > liveAfter;
      const seen = perBatch.get(row.batch_id);
      if (!seen) {
        perBatch.set(row.batch_id, { live, lastAt: at });
        continue;
      }
      // A live claim anywhere in the batch wins: the chain is alive.
      if (live) seen.live = true;
      if (at > seen.lastAt) seen.lastAt = at;
    }

    return [...perBatch.entries()]
      .filter(
        ([, s]) => !s.live && new Date(s.lastAt).getTime() <= quietBefore,
      )
      .sort((a, b) => b[1].lastAt.localeCompare(a[1].lastAt))
      .map(([batchId]) => batchId);
  } catch (err) {
    console.error("[pipeline] stalled batch scan threw", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
```

Add `PIPELINE_STALL_AFTER_MS` to this module's existing import from `@/config/auto-pipeline`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts`
Expected: PASS (7 more tests)

- [ ] **Step 5: Commit**

```bash
git add lib/bank-statements/pipeline-lease.ts lib/bank-statements/pipeline-lease.test.ts
git commit -m "feat(pipeline): scan the claim table for stalled batches"
```

### Task 10: The sweep route

**Files:**
- Create: `app/api/internal/statement-pipeline/sweep/route.ts`
- Test: `app/api/internal/statement-pipeline/sweep/route.test.ts`

**Interfaces:**
- Consumes: `listStalledPipelineBatches` (Task 9), `resumeBatch` (Task 8), `MAX_PIPELINE_RESUMES_PER_SWEEP` (Task 5), `AUTO_PIPELINE_ENABLED`, `timingSafeEqual`, `readEnv`.
- Produces: `POST /api/internal/statement-pipeline/sweep`. `200 { ok: true, candidates, resumed, idle, blocked }`, `401 { ok: false, error }`, bare-text `404` behind the flag. Consumed by Task 11.

⚠️ **THIS ROUTE DOES ITS WORK BEFORE RESPONDING, AND THAT IS CORRECT HERE — unlike the step route beside it.** The step route's header warns that performing work before responding would nest every hop inside its predecessor and collapse a twelve-file batch back into one ~100-second budget. **That argument does not apply, because a sweep performs no model call.** Its whole job is to await `202`s — each `dispatchNextHop` returns as soon as the step route's headers arrive — so nothing is nested inside this response but a handful of round trips. And the caller genuinely needs the counts: a scheduled job that could not see whether anything was resumed would be the same theatre `subprocessor-check.yml`'s own comments warn about.

- [ ] **Step 1: Write the failing test**

Create `app/api/internal/statement-pipeline/sweep/route.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  AUTO_PIPELINE_ENABLED: true,
}));
vi.mock("@/lib/env", () => ({ readEnv: vi.fn() }));
vi.mock("@/lib/bank-statements/pipeline-lease", () => ({
  listStalledPipelineBatches: vi.fn(),
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({ resumeBatch: vi.fn() }));

import { MAX_PIPELINE_RESUMES_PER_SWEEP } from "@/config/auto-pipeline";
import { listStalledPipelineBatches } from "@/lib/bank-statements/pipeline-lease";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { readEnv } from "@/lib/env";
import { POST } from "./route";

const mockEnv = vi.mocked(readEnv);
const mockList = vi.mocked(listStalledPipelineBatches);
const mockResume = vi.mocked(resumeBatch);

const TOKEN = "s3cret-pipeline-token";

const post = (auth = `Bearer ${TOKEN}`) =>
  POST(
    new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
      method: "POST",
      headers: { authorization: auth },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockEnv.mockImplementation((key) => (key === "PIPELINE_TOKEN" ? TOKEN : undefined));
  mockList.mockResolvedValue([]);
  mockResume.mockResolvedValue({ kind: "dispatched", hop: 1 });
});

describe("POST /api/internal/statement-pipeline/sweep", () => {
  it("refuses a request with no bearer token", async () => {
    const res = await post("");
    expect(res.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("refuses a wrong bearer token", async () => {
    const res = await post("Bearer nope");
    expect(res.status).toBe(401);
  });

  it("is LOCKED, not open, when PIPELINE_TOKEN is unset", async () => {
    mockEnv.mockReturnValue(undefined);
    const res = await post("Bearer anything");
    expect(res.status).toBe(401);
  });

  it("checks the bearer BEFORE the flag, so the 404 is no flag oracle", async () => {
    // The step route's ordering, for the same reason: a 401/404 pair readable by
    // someone with no credential would report whether automation is on.
    vi.resetModules();
    vi.doMock("@/config/auto-pipeline", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
      AUTO_PIPELINE_ENABLED: false,
    }));
    const { POST: gated } = await import("./route");
    const res = await gated(
      new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
        method: "POST",
        headers: { authorization: "Bearer nope" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("reports a sweep that found nothing", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      candidates: 0,
      resumed: 0,
      idle: 0,
      blocked: 0,
    });
  });

  it("resumes each candidate and counts the outcomes", async () => {
    mockList.mockResolvedValue(["a", "b", "c"]);
    mockResume
      .mockResolvedValueOnce({ kind: "dispatched", hop: 4 })
      .mockResolvedValueOnce({ kind: "idle", reason: "nothing_to_do" })
      .mockResolvedValueOnce({ kind: "blocked", reason: "hop_ceiling" });

    const res = await post();

    await expect(res.json()).resolves.toEqual({
      ok: true,
      candidates: 3,
      resumed: 1,
      idle: 1,
      blocked: 1,
    });
  });

  it("never resumes more than the per-sweep ceiling", async () => {
    const many = Array.from(
      { length: MAX_PIPELINE_RESUMES_PER_SWEEP + 5 },
      (_, i) => `batch-${i}`,
    );
    mockList.mockResolvedValue(many);

    const res = await post();

    expect(mockResume).toHaveBeenCalledTimes(MAX_PIPELINE_RESUMES_PER_SWEEP);
    // `candidates` reports what was FOUND, not what was attempted — otherwise a
    // backlog would be invisible in the run's own output.
    await expect(res.json()).resolves.toMatchObject({
      candidates: many.length,
      resumed: MAX_PIPELINE_RESUMES_PER_SWEEP,
    });
  });

  it("answers 503 when the candidate scan could not run", async () => {
    // Distinct from "found nothing". A green run reporting zero candidates on an
    // unreadable table would be the silence this whole phase exists to remove.
    mockList.mockResolvedValue(null);

    const res = await post();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ ok: false, error: "scan_failed" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/internal/statement-pipeline/sweep/route.test.ts`
Expected: FAIL — `Failed to resolve import "./route"`.

- [ ] **Step 3: Implement it**

Create `app/api/internal/statement-pipeline/sweep/route.ts`:

```ts
/**
 * POST /api/internal/statement-pipeline/sweep — restart whatever has stalled.
 *
 * THE BACKSTOP FOR THE CASE WITH NOBODY WATCHING. A dropped hop ends a run
 * permanently (observed on staging, 9 Sep 2026: 14 of 24 files parsed, then
 * silence), and a customer cannot tell that apart from "uploaded a minute ago". The
 * customer-facing poll added in phase B2 calls the same `resumeBatch`; this route is
 * what covers the batches nobody is looking at.
 *
 * ---------------------------------------------------------------------------
 * IT DOES ITS WORK BEFORE RESPONDING — DELIBERATELY, AND UNLIKE ITS SIBLING.
 * ---------------------------------------------------------------------------
 * `../step/route.ts` answers 202 first and warns loudly that reversing that would
 * nest every hop inside its predecessor. THAT ARGUMENT DOES NOT APPLY HERE, because
 * a sweep performs no model call: it awaits `dispatchNextHop`, which returns as soon
 * as the step route's 202 headers arrive. So nothing is nested inside this response
 * but a handful of round trips, and the scheduled caller gets counts it can act on —
 * a green run that could not say whether anything was resumed would be exactly the
 * theatre .github/workflows/subprocessor-check.yml's own comments warn about.
 *
 * ---------------------------------------------------------------------------
 * ORDER: bearer (401) → AUTO_PIPELINE_ENABLED (404) → scan → resume → 200.
 * ---------------------------------------------------------------------------
 * Bearer FIRST so the 401/404 pair can never be read as a flag oracle by someone
 * with no credential — the step route's rule, for the step route's reason. Its OWN
 * secret (PIPELINE_TOKEN), never LEAD_FORM_TOKEN or CIS_OPS_TOKEN, so revoking one
 * door never closes another. UNSET ⇒ LOCKED, NOT OPEN.
 *
 * THE BODY IS NOT READ AT ALL. A sweep that could be told WHICH batch to resume
 * would let a forged request choose which customer's document to re-transmit; the
 * candidates come from the claim table and the step from `nextStep`, both
 * server-side.
 *
 * NO CUSTOMER DATA IN THE RESPONSE — four integers. Not even a batch id: this body
 * is read by a CI log, and a batch id there is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import {
  AUTO_PIPELINE_ENABLED,
  MAX_PIPELINE_RESUMES_PER_SWEEP,
} from "@/config/auto-pipeline";
import { listStalledPipelineBatches } from "@/lib/bank-statements/pipeline-lease";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";

// Never prerender / cache — this dispatches work.
export const dynamic = "force-dynamic";

function isAuthorised(request: Request): boolean {
  const expected = readEnv("PIPELINE_TOKEN");
  if (!expected) return false; // unset => locked, not open
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return presented.length > 0 && timingSafeEqual(presented, expected);
}

export async function POST(request: Request) {
  if (!isAuthorised(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  }

  // While automation is off the endpoint effectively does not exist — the same bare
  // 404 the step route answers, so a sweep pointed at an environment with automation
  // off is a clearly-reported no-op rather than a failure.
  if (!AUTO_PIPELINE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const candidates = await listStalledPipelineBatches();
  if (candidates === null) {
    // NOT an empty sweep. A green run reporting zero candidates over an unreadable
    // table is the silence this route exists to remove.
    return NextResponse.json(
      { ok: false, error: "scan_failed" },
      { status: 503 },
    );
  }

  let resumed = 0;
  let idle = 0;
  let blocked = 0;

  // SEQUENTIAL, not Promise.all. Each iteration dispatches a hop that immediately
  // starts a model call on another invocation, and firing ten at once would put ten
  // concurrent opus calls in flight from one scheduled poke. The list is already
  // ordered most-recently-stalled first, so the cap serves the customer likeliest to
  // still be waiting.
  for (const batchId of candidates.slice(0, MAX_PIPELINE_RESUMES_PER_SWEEP)) {
    const outcome = await resumeBatch(batchId);
    if (outcome.kind === "dispatched") resumed += 1;
    else if (outcome.kind === "idle") idle += 1;
    else blocked += 1;
  }

  // `candidates` is what was FOUND, not what was attempted — otherwise a backlog
  // larger than the per-sweep ceiling would be invisible in the run's own output.
  return NextResponse.json({
    ok: true,
    candidates: candidates.length,
    resumed,
    idle,
    blocked,
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/internal/statement-pipeline/sweep/route.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add app/api/internal/statement-pipeline/sweep
git commit -m "feat(pipeline): add the internal sweep route that resumes stalled batches"
```

### Task 11: The scheduled caller

**Files:**
- Create: `.github/workflows/pipeline-sweep.yml`
- Modify: `docs/deployment.md`

**Interfaces:**
- Consumes: `POST /api/internal/statement-pipeline/sweep` (Task 10).
- Produces: a GitHub Actions schedule. Configuration: repository **variable** `PIPELINE_SWEEP_BASE_URL` and repository **secret** `PIPELINE_SWEEP_TOKEN`. **Either unset ⇒ the job logs why and exits 0**, matching every other gate in this codebase.

**One host per run, deliberately — and the right host is now a real question.** As of **#512, 10 Sep 2026**, `AUTO_PIPELINE_ENABLED` is set on **both** staging and production, but production's `PIPELINE_TOKEN` secret is **not yet set**, which that PR states plainly: the pipeline there is *"effectively manual until it is set"*, because `kickOffStatementPipeline` is `if (!base || !token) return;`. So the sweep route in production would answer `200` (the flag is on) while every resume it attempted returned `not_configured` — reported honestly by Task 8's guard rather than counted as a resume.

**Point the sweep at staging until production's `PIPELINE_TOKEN` is set, then move it or add a second pair.** The two environments hold different token values, so one variable/secret pair can only cover one; the route's `404` behind the flag makes a mis-pointed sweep a reported no-op, and Task 8's `not_configured` makes a token-less environment a reported no-op too. Both directions fail safe, which is why a matrix is not worth building before there is a second configured environment to sweep.

- [ ] **Step 1: Write the workflow**

Create `.github/workflows/pipeline-sweep.yml`:

```yaml
name: Statement pipeline sweep

# Restarts statement batches whose pipeline stalled.
#
# WHY THIS IS A GITHUB SCHEDULE AND NOT A CLOUDFLARE CRON TRIGGER. A cron trigger
# needs a `scheduled()` handler on the Worker, and OpenNext generates
# `.open-next/worker.js` exporting ONLY `fetch` — the same objection that rejected
# Cloudflare Queues in docs/superpowers/specs/2026-09-03-auto-parse-categorise-
# trigger-design.md ("a queue() handler, which means customising the worker entry
# OpenNext generates"). A cron declared without that handler fires into nothing and
# reports success, which is the class of silent failure this pipeline keeps warning
# about. A workflow here is versioned in this repo and reviewed like any other file,
# which is precisely what the same spec said an external n8n driver would not be.
#
# THE DEPENDENCY IS DELIBERATELY WEAK. If this never fires, the pipeline is exactly
# where it was before it existed: stalled. A missed poke costs nothing that is not
# already lost, which is why a scheduled job outside Cloudflare is acceptable here
# and would not be for orchestration.
#
# ⚠️ SCHEDULED WORKFLOWS ONLY RUN ON THE DEFAULT BRANCH, which is `develop` here, so
# this file does nothing until it is merged there. GitHub also disables schedules
# after 60 days with no repository activity — this repo is active, but a long quiet
# period would silently stop the sweep, which is worth knowing before trusting its
# silence. Both warnings are inherited verbatim from subprocessor-check.yml.
on:
  schedule:
    # Every 15 minutes. The sweep only acts on batches quiet for longer than
    # PIPELINE_STALL_AFTER_MS (60s), so this bounds recovery at ~15 minutes for a
    # customer nobody is watching. Anyone who IS watching is served by the
    # resume-on-poll call site instead, which recovers within a poll.
    - cron: '*/15 * * * *'
  workflow_dispatch:

# Nothing here reads or writes the repository.
permissions:
  contents: read

# One sweep at a time. Two overlapping runs would both scan and both try to resume
# the same batches — harmless (the partial unique index makes a double dispatch a
# silent no-op) but pointless, and it would double the run's reported counts.
concurrency:
  group: pipeline-sweep
  cancel-in-progress: false

jobs:
  sweep:
    name: Resume stalled statement batches
    runs-on: ubuntu-latest
    timeout-minutes: 5

    steps:
      # UNSET ⇒ OFF, NOT BROKEN — the rule every gate in this codebase follows. An
      # environment nobody has configured must not produce a red run every quarter
      # of an hour, because a schedule that is always red is a schedule nobody reads.
      - name: Check the sweep is configured
        id: config
        env:
          BASE_URL: ${{ vars.PIPELINE_SWEEP_BASE_URL }}
          SWEEP_TOKEN: ${{ secrets.PIPELINE_SWEEP_TOKEN }}
        run: |
          set -euo pipefail
          if [ -z "${BASE_URL}" ] || [ -z "${SWEEP_TOKEN}" ]; then
            echo "PIPELINE_SWEEP_BASE_URL or PIPELINE_SWEEP_TOKEN is unset — sweep is off."
            echo "configured=false" >> "$GITHUB_OUTPUT"
          else
            echo "configured=true" >> "$GITHUB_OUTPUT"
          fi

      # The whole call. No checkout, no npm install — this posts to a route.
      #
      # THE STATUS CODE IS THE RESULT, and the three that matter mean different
      # things: 200 swept, 404 means AUTO_PIPELINE_ENABLED is off in the target
      # environment (a no-op, reported and green), and 401 means the token is wrong
      # or unset there — a real misconfiguration, so it fails the run. Anything else
      # (503 scan_failed, a 5xx from the edge) fails too.
      - name: Sweep
        if: ${{ steps.config.outputs.configured == 'true' }}
        env:
          BASE_URL: ${{ vars.PIPELINE_SWEEP_BASE_URL }}
          SWEEP_TOKEN: ${{ secrets.PIPELINE_SWEEP_TOKEN }}
        run: |
          set -euo pipefail
          # --fail is deliberately NOT used: the body is wanted on every status, and
          # the branch below decides what each one means.
          STATUS=$(curl -sS -o response.json -w '%{http_code}' \
            -X POST "${BASE_URL%/}/api/internal/statement-pipeline/sweep" \
            -H "authorization: Bearer ${SWEEP_TOKEN}")

          echo "status=${STATUS}"
          cat response.json || true
          echo

          case "${STATUS}" in
            200)
              echo "Swept." ;;
            404)
              echo "Automation is off in this environment (AUTO_PIPELINE_ENABLED unset). Nothing to do." ;;
            401)
              echo "::error::PIPELINE_SWEEP_TOKEN does not match the target environment's PIPELINE_TOKEN."
              exit 1 ;;
            *)
              echo "::error::Sweep failed with status ${STATUS}."
              exit 1 ;;
          esac
```

- [ ] **Step 2: Verify the workflow parses**

Run: `npx --yes js-yaml .github/workflows/pipeline-sweep.yml > /dev/null && echo "yaml ok"`
Expected: `yaml ok`. `js-yaml` is only a transitive dependency here, so `--yes` lets npx fetch it for this one check rather than adding a direct dependency for a single parse. A malformed workflow otherwise fails silently — GitHub simply never schedules it, and nothing in the repo would say so.

- [ ] **Step 3: Document the two settings**

Add a subsection to `docs/deployment.md` naming: the repository variable `PIPELINE_SWEEP_BASE_URL` (e.g. `https://staging.quibo.co.uk`), the repository secret `PIPELINE_SWEEP_TOKEN` (**must equal that environment's `PIPELINE_TOKEN` Worker secret**), that either unset means the sweep is off, that a 404 means `AUTO_PIPELINE_ENABLED` is unset in the target environment, and that the schedule only runs once the file is on `develop`.

⚠️ **Setting the secret:** do it in the GitHub UI or with `gh secret set PIPELINE_SWEEP_TOKEN` **in a real terminal**. The sibling trap for Worker secrets applies to the same class of mistake — `wrangler secret put` with no TTY reads stdin and uploads an empty string while printing `✨ Success!`.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/pipeline-sweep.yml docs/deployment.md
git commit -m "feat(pipeline): sweep for stalled batches on a schedule"
```

### Task 12: Ship phase A

- [ ] **Step 1: Run the pre-PR checks**

Run: `npm test && npm run typecheck && npm run build`
Expected: all green.

- [ ] **Step 2: Prove it against staging, before the PR**

The sweep is safe to exercise by hand — with automation off it 404s, and with it on it dispatches at most one hop per stalled batch:

```bash
curl -sS -o - -w '\n%{http_code}\n' -X POST "https://staging.quibo.co.uk/api/internal/statement-pipeline/sweep" -H "authorization: Bearer $PIPELINE_TOKEN"
```

⚠️ **One line, not a backslash continuation** — a multi-line curl splits on paste. Expected on staging once deployed: `{"ok":true,"candidates":0,...}` and `200` on a healthy pipeline. **`401` means the token is wrong; a 404 means `AUTO_PIPELINE_ENABLED` is unset; NO OUTPUT AT ALL means the request never reached a route** — check the host spelling before anything else.

The case worth reproducing deliberately: upload a batch, let a few files parse, then verify a stalled batch appears as a candidate. The end-to-end walk is [docs/document-intake-test-plan.md](../../document-intake-test-plan.md); add a case there proving a stalled batch resumes, as the spec's Testing section asks.

- [ ] **Step 3: Open the PR**

```bash
git push -u origin feature/pipeline-bounded-retry
gh pr create --base develop \
  --title "feat(pipeline): resume a stalled statement batch, on a poke and on a schedule" \
  --body-file .github/pr-body.md
```

The PR body **must** carry: the observed staging stall as the motivation; the dispatch-gap-versus-failed-parse distinction; that `nextStep` and `advancePipeline` are unchanged; **the cron deviation from the spec, with the OpenNext `fetch`-only evidence**; that the sweep's candidate set requires a claim row and why that is a safety boundary; and the two GitHub settings a reviewer has to create for the schedule to do anything.

---

## Phase B2 — the watched per-file list

**One PR. Depends on phase A**, because a watched row that can stall forever is a promise we break: the list may only say "we've picked it back up" when something actually picked it back up.

**This is where the selling point lands, not a progress widget.** The spec is explicit about the consequence of choosing the question cards over a line-level review table: *"the subbie never sees the underlying transactions, so the 'AI did this for you' transparency has to be carried by sub-project B (files read, transactions found, merchants grouped) and the upload copy — not by a review surface. B is therefore not a progress widget; it is where the selling point lands. Design it that way deliberately."* The header counts are the deliverable, not decoration.

⛔ **No percentage anywhere.** A file is unparsed or parsed; there is no fraction to report, and inventing one would promise precision the pipeline cannot produce. ⛔ **No "keep this tab open" line and no spinner-as-progress** — the pipeline is entirely server-side. ⛔ **No timeframe.**

### Task 13: The customer-safe projection

**Files:**
- Create: `lib/upload/parse-progress.ts`
- Test: `lib/upload/parse-progress.test.ts`

**Interfaces:**
- Consumes: `FileParseStatus`, `assessBatchForGrouping` from `@/lib/bank-statements/parsed-status`; `candidateLinesForVerdict` from `@/lib/expense-categorise/candidate-lines`; `groupCandidates` from `@/lib/expense-categorise/merchant`; `BatchRow` from `@/lib/bank-statements/store` (for the `files` shape only).
- Produces:

```ts
export type CustomerFileState = "waiting" | "read" | "unreadable" | "missing";
export interface CustomerFileView {
  name: string;
  state: CustomerFileState;
}
export interface ParseProgress {
  files: readonly CustomerFileView[];
  read: number;
  total: number;
  spendLines: number;
  merchants: number;
}
export function buildParseProgress(
  files: readonly { name?: string }[],
  statuses: readonly FileParseStatus[],
): ParseProgress;
```

Consumed by Task 14. `restarted` is **not** part of this shape — the route adds it, because only the route knows what `resumeBatch` did.

**The four states map one-to-one onto the four `FileParseStatus` kinds**, deliberately: a projection that collapsed two of them would lose the distinction between *we could not read this document* and *this document never arrived*, which send the subbie to do different things.

| `FileParseStatus.kind` | `CustomerFileState` | Why it is its own state |
| --- | --- | --- |
| `unparsed` | `waiting` | Nothing has happened to it yet. |
| `reconciled` | `read` | Read and checked; the figures added up. |
| `failed` | `unreadable` | We had the document and could not transcribe or reconcile it. **Re-upload, never retry** — it would fail the same way. |
| `no_file` | `missing` | The stored entry carries no path. There is nothing to read. |

- [ ] **Step 1: Write the failing test**

Create `lib/upload/parse-progress.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";
import { buildParseProgress } from "./parse-progress";

const named = (...names: string[]) => names.map((name) => ({ name }));

describe("buildParseProgress", () => {
  it("maps each parse status to its own customer state", () => {
    const statuses = [
      { kind: "unparsed" },
      { kind: "failed", reconCode: "opening_mismatch", detail: "opening 1234 vs 5678" },
      { kind: "no_file" },
    ] as FileParseStatus[];

    const progress = buildParseProgress(
      named("march.pdf", "april.pdf", "may.pdf"),
      statuses,
    );

    expect(progress.files).toEqual([
      { name: "march.pdf", state: "waiting" },
      { name: "april.pdf", state: "unreadable" },
      { name: "may.pdf", state: "missing" },
    ]);
  });

  it("never carries the operator detail, the recon code or a storage path", () => {
    // THE PRIVACY BOUNDARY. lib/admin/parse-view.ts documents `detail` as
    // operator-facing and says it "MAY name a transcribed figure"; this surface is
    // reachable by anyone holding a URL.
    const statuses = [
      { kind: "failed", reconCode: "closing_mismatch", detail: "closing 918342 vs 918000" },
    ] as FileParseStatus[];

    const serialised = JSON.stringify(
      buildParseProgress(named("march.pdf"), statuses),
    );

    expect(serialised).not.toContain("918342");
    expect(serialised).not.toContain("closing_mismatch");
    expect(serialised).not.toContain("closing 918342");
  });

  it("counts the files that were read against the batch total", () => {
    const statuses = [{ kind: "unparsed" }, { kind: "unparsed" }] as FileParseStatus[];

    const progress = buildParseProgress(named("a.pdf", "b.pdf"), statuses);

    expect(progress.read).toBe(0);
    expect(progress.total).toBe(2);
  });

  it("reports no spend lines or merchants while the batch is incomplete", () => {
    // Grouping needs every file reconciled AND the chain to join up. Reporting a
    // partial count would move as later files parsed, which reads as a figure being
    // revised rather than a total being reached.
    const statuses = [{ kind: "unparsed" }] as FileParseStatus[];

    const progress = buildParseProgress(named("a.pdf"), statuses);

    expect(progress.spendLines).toBe(0);
    expect(progress.merchants).toBe(0);
  });

  it("names a file with no stored name by its position", () => {
    const statuses = [{ kind: "unparsed" }] as FileParseStatus[];

    const progress = buildParseProgress([{}], statuses);

    expect(progress.files[0]?.name).toBe("File 1");
  });

  it("never reports more files than the batch holds", () => {
    // `statuses` is index-aligned with the batch's file list, so its length IS the
    // file count — but a caller that passed a mismatched pair must not produce a
    // list longer than the batch.
    const statuses = [{ kind: "unparsed" }, { kind: "unparsed" }] as FileParseStatus[];

    const progress = buildParseProgress(named("a.pdf"), statuses);

    expect(progress.files).toHaveLength(1);
    expect(progress.total).toBe(1);
  });

  it("reports spend lines and merchants once the batch reconciles and chains", () => {
    // Build this fixture from an existing reconciling pair in
    // lib/bank-statements/parsed-status.test.ts — two bank statements whose periods
    // are adjacent and whose balances join — rather than inventing one. Assert only
    // that both counts are POSITIVE and that neither is a money figure; pinning the
    // exact line count to a fixture would make this test about the fixture.
    expect.hasAssertions();
  });
});
```

⚠️ **The last test's fixture must be copied, not invented.** `assessBatchForGrouping` returns `ready` only when every file reconciled *and* the chain joins up; a hand-written statement that fails to chain would make the test pass for the wrong reason (0 = 0). Read `lib/bank-statements/parsed-status.test.ts` for a chaining pair and reuse it.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/upload/parse-progress.test.ts`
Expected: FAIL — `Failed to resolve import "./parse-progress"`.

- [ ] **Step 3: Implement it**

Create `lib/upload/parse-progress.ts`:

```ts
/**
 * What a subbie may be told about their own statements being read.
 *
 * ---------------------------------------------------------------------------
 * THIS IS A PRIVACY BOUNDARY, AND A NARROWER ONE THAN THE ADMIN VIEW'S.
 * ---------------------------------------------------------------------------
 * `lib/admin/parse-view.ts` is the operator projection, and its `detail` field is
 * documented as one that "MAY name a transcribed figure — that is what makes a
 * failure actionable, and the staff member reading it is already entitled to the
 * source document." THAT ARGUMENT DOES NOT TRANSFER. This shape feeds a page reached
 * from a tokenised link with no account behind it, so it carries a name and a state
 * and nothing else: no storage path, no recon code, no operator detail, and no money.
 *
 * It is a SEPARATE MODULE from the admin view rather than an extra function in it,
 * so the customer route cannot import the wider shape by reaching one field further.
 *
 * ---------------------------------------------------------------------------
 * NO PERCENTAGE, EVER.
 * ---------------------------------------------------------------------------
 * A file is unparsed or parsed. There is no fraction inside a file to report, and
 * inventing one would promise precision the pipeline cannot produce. Counts of files,
 * spend lines and merchants are the honest units, and they are also the ones that
 * carry the product's actual claim: we read these, we found this much, we grouped it.
 *
 * PURE, so the boundary is testable with no database and no render.
 */

import {
  assessBatchForGrouping,
  type FileParseStatus,
} from "@/lib/bank-statements/parsed-status";
import { candidateLinesForVerdict } from "@/lib/expense-categorise/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorise/merchant";

/**
 * One file, as its owner sees it.
 *
 * FOUR STATES, one per `FileParseStatus` kind, and none of them collapsed. `missing`
 * and `unreadable` in particular are different facts that send the subbie to do
 * different things: one document never arrived, the other arrived and could not be
 * read. Both are answered by sending that file again — never by retrying the parse,
 * which would fail identically.
 */
export type CustomerFileState = "waiting" | "read" | "unreadable" | "missing";

export interface CustomerFileView {
  /** The name the subbie's own file had. NEVER a storage path. */
  name: string;
  state: CustomerFileState;
}

export interface ParseProgress {
  files: readonly CustomerFileView[];
  /** Files read and reconciled. */
  read: number;
  /** Files in the batch. */
  total: number;
  /**
   * Spend lines found across the batch, once it reconciles and chains — the "we
   * found this much for you" half of the claim. A COUNT, never an amount.
   */
  spendLines: number;
  /** Merchants those lines grouped into. A COUNT. */
  merchants: number;
}

const STATE_FOR: Record<FileParseStatus["kind"], CustomerFileState> = {
  unparsed: "waiting",
  reconciled: "read",
  failed: "unreadable",
  no_file: "missing",
};

/**
 * Project a batch's files and parse statuses into the customer shape.
 *
 * `statuses` is index-aligned with `files` — that is what `summariseParsedFiles`
 * returns — and the alignment is preserved rather than compacted, for the same
 * reason the admin projection preserves it: dropping an entry shifts every later
 * index and pairs a name with a different file's state.
 */
export function buildParseProgress(
  files: readonly { name?: string }[],
  statuses: readonly FileParseStatus[],
): ParseProgress {
  const views = files.map((file, i) => ({
    name: file.name ?? `File ${i + 1}`,
    // A missing status is `no_file`: an index the summariser had nothing for is an
    // entry with nothing to read, which is exactly what that state means.
    state: STATE_FOR[statuses[i]?.kind ?? "no_file"],
  }));

  // ONLY over the statuses the batch's own file list accounts for. A mismatched pair
  // would otherwise let the grouping see files that are not in the list rendered
  // beside it.
  const aligned = statuses.slice(0, files.length);

  // Costs no model call and no read — arithmetic over statements already in memory
  // (see assessBatchForGrouping's own note). `ready` requires every file reconciled
  // AND the chain to join up, so both counts stay 0 until the batch is complete: a
  // partial figure would move as later files parsed, which reads as a number being
  // revised rather than a total being reached.
  const verdict = assessBatchForGrouping(aligned);
  let spendLines = 0;
  let merchants = 0;
  if (verdict.kind === "ready") {
    const lines = candidateLinesForVerdict(verdict);
    spendLines = lines.length;
    merchants = groupCandidates(lines).length;
  }

  return {
    files: views,
    read: views.filter((v) => v.state === "read").length,
    total: views.length,
    spendLines,
    merchants,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/upload/parse-progress.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/upload/parse-progress.ts lib/upload/parse-progress.test.ts
git commit -m "feat(upload): project a batch's parse state into a customer-safe shape"
```

### Task 14: The token-authenticated status route

**Files:**
- Create: `app/api/upload/parse-status/route.ts`
- Test: `app/api/upload/parse-status/route.test.ts`

**Interfaces:**
- Consumes: `findLeadForUnexpiredToken` from `getCisDocumentStore()`; `listBatchIdsForLead` and `getBatch` from `getBankStatementStore()`; `getParsedStatementsForBatch`; `summariseParsedFiles`; `buildParseProgress` (Task 13); `resumeBatch` (Task 8).
- Produces: `POST /api/upload/parse-status`, body `{ token: string }`, response `200 { ok: true, progress: (ParseProgress & { restarted: boolean }) | null }` or `400 { ok: false, error }`. Consumed by Task 15.

**`resumeBatch`'s second call site, and nothing else changes about it.** The spec: *"B's status endpoint calls the same `resumeBatch`; the viewer becomes the trigger and it costs nothing while someone is watching."* Everything that makes that safe was built in phase A — the live-claim check, the quiet period, the hop ceiling and the unique index — so a subbie hammering refresh cannot dispatch more than one hop per stalled batch per quiet period.

**No enumeration**, mirroring `/api/upload/sign-in-link` exactly: an unknown, expired or revoked token, a lead with no batch, and a batch whose state cannot be read all return the **same** `{ ok: true, progress: null }`.

- [ ] **Step 1: Write the failing test**

Create `app/api/upload/parse-status/route.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cis-documents/store", () => ({ getCisDocumentStore: vi.fn() }));
vi.mock("@/lib/bank-statements/store", () => ({ getBankStatementStore: vi.fn() }));
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({ resumeBatch: vi.fn() }));

import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { POST } from "./route";

const mockCis = vi.mocked(getCisDocumentStore);
const mockBank = vi.mocked(getBankStatementStore);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockResume = vi.mocked(resumeBatch);

const TOKEN = "tok_abcdefghijklmnop";
const LEAD = "66666666-6666-6666-6666-666666666666";
const NEWEST = "77777777-7777-7777-7777-777777777777";
const OLDER = "88888888-8888-8888-8888-888888888888";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/upload/parse-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const cisStore = (leadId: string | null) =>
  mockCis.mockReturnValue({
    findLeadForUnexpiredToken: vi.fn().mockResolvedValue(leadId),
  } as unknown as ReturnType<typeof getCisDocumentStore>);

const bankStore = (opts: {
  ids?: string[] | null;
  batch?: { files: { name: string; path: string }[] } | null;
}) =>
  mockBank.mockReturnValue({
    listBatchIdsForLead: vi.fn().mockResolvedValue(opts.ids ?? [NEWEST, OLDER]),
    getBatch: vi
      .fn()
      .mockResolvedValue(
        opts.batch === undefined
          ? { id: NEWEST, leadId: LEAD, uploadedAt: "2026-09-09T10:00:00.000Z", files: [{ name: "march.pdf", path: `${NEWEST}/march.pdf` }] }
          : opts.batch,
      ),
  } as unknown as ReturnType<typeof getBankStatementStore>);

beforeEach(() => {
  vi.clearAllMocks();
  cisStore(LEAD);
  bankStore({});
  mockParsed.mockResolvedValue([]);
  mockResume.mockResolvedValue({ kind: "idle", reason: "too_soon" });
});

describe("POST /api/upload/parse-status", () => {
  it("reports the newest batch's per-file state", async () => {
    const res = await post({ token: TOKEN });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      progress: {
        files: [{ name: "march.pdf", state: "waiting" }],
        read: 0,
        total: 1,
        spendLines: 0,
        merchants: 0,
        restarted: false,
      },
    });
  });

  it("reads the NEWEST batch, never an earlier one", async () => {
    const getBatch = vi.fn().mockResolvedValue({
      id: NEWEST,
      leadId: LEAD,
      uploadedAt: "2026-09-09T10:00:00.000Z",
      files: [],
    });
    mockBank.mockReturnValue({
      listBatchIdsForLead: vi.fn().mockResolvedValue([NEWEST, OLDER]),
      getBatch,
    } as unknown as ReturnType<typeof getBankStatementStore>);

    await post({ token: TOKEN });

    // listBatchIdsForLead is documented as newest-first.
    expect(getBatch).toHaveBeenCalledWith(NEWEST);
  });

  it("asks the pipeline to resume the batch being watched", async () => {
    await post({ token: TOKEN });
    expect(mockResume).toHaveBeenCalledWith(NEWEST);
  });

  it("says it restarted the batch only when a hop was actually dispatched", async () => {
    mockResume.mockResolvedValue({ kind: "dispatched", hop: 5 });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(true);
  });

  it("claims no restart when the resume was blocked at the ceiling", async () => {
    // Nothing automatic is coming, so "we've picked it back up" would be false. Ops
    // has been alerted by resumeBatch; the screen simply shows the files as they are.
    mockResume.mockResolvedValue({ kind: "blocked", reason: "hop_ceiling" });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(false);
  });

  it("answers an unknown token exactly as a lead with no batches", async () => {
    cisStore(null);
    const unknown = await (await post({ token: TOKEN })).json();

    cisStore(LEAD);
    bankStore({ ids: [] });
    const noBatches = await (await post({ token: TOKEN })).json();

    expect(unknown).toEqual({ ok: true, progress: null });
    expect(noBatches).toEqual(unknown);
  });

  it("answers progress null when the parse state cannot be read", async () => {
    // NEVER zeros. A zeroed list would tell someone whose statements were read that
    // nothing has happened.
    mockParsed.mockResolvedValue(null);

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("answers progress null when the batch itself cannot be read", async () => {
    bankStore({ batch: null });

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("refuses a body with no token", async () => {
    for (const body of [{}, { token: "" }, { token: 7 }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
  });

  it("never returns a storage path, a recon code or an operator detail", async () => {
    mockParsed.mockResolvedValue([
      {
        filePath: `${NEWEST}/march.pdf`,
        sourceType: "bank",
        reconCode: "closing_mismatch",
        detail: "closing 918342 vs 918000",
        parsedAt: "2026-09-09T11:00:00.000Z",
        parsed: null,
      },
    ] as never);

    const text = await (await post({ token: TOKEN })).text();

    expect(text).not.toContain(NEWEST);
    expect(text).not.toContain("closing_mismatch");
    expect(text).not.toContain("918342");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/upload/parse-status/route.test.ts`
Expected: FAIL — `Failed to resolve import "./route"`.

- [ ] **Step 3: Implement it**

Create `app/api/upload/parse-status/route.ts`:

```ts
/**
 * POST /api/upload/parse-status — how far the reading of a subbie's statements has
 * got, for the holder of an upload token.
 *
 * WHAT IT IS FOR. The tokenised upload page could say only that documents had
 * arrived. This is the surface that carries the product's actual claim — we read
 * these files, found this many payments, grouped them into this many merchants —
 * back to the person who uploaded them.
 *
 * ---------------------------------------------------------------------------
 * IT IS ALSO `resumeBatch`'S SECOND CALL SITE, AND THAT IS THE POINT.
 * ---------------------------------------------------------------------------
 * The viewer becomes the trigger: while somebody is watching, a stalled batch is
 * picked back up within a poll instead of within the sweep's quarter of an hour. It
 * costs nothing, because everything that makes a resume safe was built with the
 * resume itself — the live-claim check ends it before a batch is even read, the
 * quiet period stops a refresh-hammering subbie dispatching twice, the hop ceiling
 * bounds the total, and the partial unique index makes a racing double dispatch a
 * silent no-op. Nothing here re-implements any of that.
 *
 * ---------------------------------------------------------------------------
 * NO ENUMERATION — the /api/upload/sign-in-link contract, verbatim.
 * ---------------------------------------------------------------------------
 * An unknown, expired or revoked token, a lead with no batches, an unreadable batch
 * and an unreadable parse state all return the SAME `{ ok: true, progress: null }`.
 * Nothing about a specific token's validity is observable in the response shape or
 * status.
 *
 * NULL IS NEVER ZEROS. An unreadable state comes back as no progress at all, because
 * a zeroed file list renders as "nothing has happened yet" to someone whose
 * statements were read last week — the same rule `loadCaseArtefacts` states for the
 * coarse stage.
 *
 * THE NEWEST BATCH ONLY. `listBatchIdsForLead` is newest-first, and a re-upload
 * supersedes an earlier attempt: the categorise route already refuses an older batch
 * with `batch_superseded`, so reporting one here would show a subbie the progress of
 * work that will never be used.
 *
 * NO PII AND NO MONEY leave this route — see lib/upload/parse-progress.ts, which is
 * the boundary. Not even a batch id: it is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { buildParseProgress } from "@/lib/upload/parse-progress";

// Per-token live state — must never be cached.
export const dynamic = "force-dynamic";

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** The one non-distinguishing answer. See the no-enumeration note above. */
const noProgress = () => NextResponse.json({ ok: true, progress: null });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;

  if (!isNonEmptyString(body?.token)) {
    return NextResponse.json(
      { ok: false, error: "token is required" },
      { status: 400 },
    );
  }

  // SERVER-SIDE RESOLUTION, and the lead id is never read from the body — the rule
  // that keeps this route from becoming a case-enumeration door.
  // `findLeadForUnexpiredToken` deliberately ignores `submitted_at`, so a subbie who
  // has already submitted their CIS identity still gets an answer.
  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
    body.token,
  );
  if (!leadId) return noProgress();

  const store = getBankStatementStore();
  const batchIds = await store.listBatchIdsForLead(leadId);
  // null is a failed read and [] is a lead with nothing uploaded. Both answer the
  // same way, which is what makes the response non-distinguishing.
  const batchId = batchIds?.[0];
  if (!batchId) return noProgress();

  // BEFORE the state is read, so `restarted` describes this request rather than the
  // one before it. It re-reads some of the same rows the projection below needs;
  // that duplication is accepted deliberately over threading state out of
  // `resumeBatch`, which would couple the resume decision to whatever this screen
  // happens to render.
  const resume = await resumeBatch(batchId);

  const batch = await store.getBatch(batchId);
  if (!batch) return noProgress();

  const parsedRows = await getParsedStatementsForBatch(batchId);
  // null is never the empty array — see the null-is-never-zeros note above.
  if (parsedRows === null) return noProgress();

  const statuses = summariseParsedFiles(
    // Index-aligned, keeping a pathless file as null rather than dropping it: the
    // list rendered from this pairs a name with a state by index.
    batch.files.map((f) => f.path ?? null),
    parsedRows,
  );

  return NextResponse.json({
    ok: true,
    progress: {
      ...buildParseProgress(batch.files, statuses),
      // TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED. The screen says "we've picked
      // it back up", so anything weaker would be a claim we cannot back: a resume
      // blocked at the hop ceiling means nothing automatic is coming (ops has been
      // alerted instead), and an idle resume means nothing needed doing.
      restarted: resume.kind === "dispatched",
    },
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/upload/parse-status/route.test.ts`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
git add app/api/upload/parse-status
git commit -m "feat(upload): report per-file parse progress to an upload token"
```

### Task 15: The watched list

**Files:**
- Create: `components/upload/ParseProgressList.tsx`
- Test: `components/upload/ParseProgressList.test.tsx`

**Interfaces:**
- Consumes: `POST /api/upload/parse-status` (Task 14).
- Produces: `ParseProgressList({ token }: { token: string })`. Consumed by Task 16.

**Copy, fixed here so it is reviewed rather than improvised:**

| Element | Copy |
| --- | --- |
| Heading | `Reading your statements` |
| Sub-line, always | `Our AI reads every statement you send, finds the payments that count and suggests a category for each one. You check them — nothing goes on your return until you say so.` |
| Counts, when read > 0 | `{read} of {total} statements read` |
| Counts, when merchants > 0 | `{spendLines} payments found, grouped into {merchants} places you buy from` |
| `waiting` | `Waiting to be read` |
| `read` | `Read and checked` |
| `unreadable` | `We couldn’t read this one — send it again below and we’ll try the new copy` |
| `missing` | `This one didn’t reach us — send it again below` |
| `restarted` | `This was taking longer than usual, so we’ve just picked it back up.` |

⚠️ **The sub-line is the AI disclosure the spec identified**, where the commercial and the compliance answer coincide: it says what happens *when the subbie uploads*, and it says the check is theirs. It is also the one place the `Proposal`/`Confirmed` invariant becomes a customer-facing promise — so it must not be softened into a general claim about AI.

⚠️ **Apostrophes are the literal `’`** in this repo's copy, never `&apos;` — see `DoneStep.tsx`'s note and `test/jsx-entity-whitespace.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `components/upload/ParseProgressList.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParseProgressList } from "./ParseProgressList";

afterEach(cleanup);

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const progress = (over: Record<string, unknown> = {}) => ({
  ok: true,
  progress: {
    files: [{ name: "march.pdf", state: "waiting" }],
    read: 0,
    total: 1,
    spendLines: 0,
    merchants: 0,
    restarted: false,
    ...over,
  },
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body } as Response);

describe("ParseProgressList", () => {
  it("says what the AI does and whose check it is", async () => {
    answer(progress());

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/our ai reads every statement/i)).toBeTruthy(),
    );
    expect(
      screen.getByText(/nothing goes on your return until you say so/i),
    ).toBeTruthy();
  });

  it("renders one row per file, with its own state", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
          { name: "may.pdf", state: "unreadable" },
          { name: "june.pdf", state: "missing" },
        ],
        read: 1,
        total: 4,
      }),
    );

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(screen.getByText(/read and checked/i)).toBeTruthy();
    expect(screen.getByText(/waiting to be read/i)).toBeTruthy();
    expect(screen.getByText(/couldn’t read this one/i)).toBeTruthy();
    expect(screen.getByText(/didn’t reach us/i)).toBeTruthy();
  });

  it("offers a re-upload for a terminal file, never a retry", async () => {
    answer(progress({ files: [{ name: "may.pdf", state: "unreadable" }] }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/send it again below/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("reports the counts once there are some", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        spendLines: 214,
        merchants: 19,
      }),
    );

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/1 of 1 statements read/i)).toBeTruthy(),
    );
    expect(screen.getByText(/214 payments found/i)).toBeTruthy();
    expect(screen.getByText(/19 places you buy from/i)).toBeTruthy();
  });

  it("hides the merchant line while there is nothing to group", async () => {
    answer(progress());

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/payments found/i)).toBeNull();
  });

  it("says it picked the batch back up only when it did", async () => {
    answer(progress({ restarted: true }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/picked it back up/i)).toBeTruthy(),
    );
  });

  it("makes no claim about a restart when none happened", async () => {
    answer(progress({ restarted: false }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/picked it back up/i)).toBeNull();
  });

  it("renders NO percentage anywhere", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
        ],
        read: 1,
        total: 2,
      }),
    );

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(container.textContent ?? "").not.toContain("%");
    expect(container.querySelector("progress")).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("never tells the subbie to keep the tab open", async () => {
    // The pipeline is entirely server-side: kickOffStatementPipeline is awaited
    // inside the upload route and every hop is a server-to-server POST. Such a
    // warning would state a dependency that does not exist.
    answer(progress());

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(/tab open|stay on this page|don’t close/i);
  });

  it("promises no timeframe", async () => {
    // CASE_RESPONSE_TIME is null until Aaron sets one.
    answer(progress());

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(
      /minute|hour|working day|shortly|soon/i,
    );
  });

  it("renders nothing when there is no progress to report", async () => {
    answer({ ok: true, progress: null });

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the fetch fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("stops polling once no file is waiting", async () => {
    vi.useFakeTimers();
    answer(progress({ files: [{ name: "march.pdf", state: "read" }], read: 1, total: 1 }));

    render(<ParseProgressList token="tok" />);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("keeps polling while a file is still waiting", async () => {
    vi.useFakeTimers();
    answer(progress());

    render(<ParseProgressList token="tok" />);
    await vi.advanceTimersByTimeAsync(9_000);

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: FAIL — `Failed to resolve import "./ParseProgressList"`.

- [ ] **Step 3: Implement it**

Create `components/upload/ParseProgressList.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import type {
  CustomerFileState,
  ParseProgress,
} from "@/lib/upload/parse-progress";
import { cn } from "@/lib/utils";

/** What the route returns: the projection plus what this request's resume did. */
type WatchedProgress = ParseProgress & { restarted: boolean };

/** How often to ask again while anything is still waiting to be read. */
const POLL_MS = 4_000;

/**
 * A hard stop on a tab left open.
 *
 * NOT a timeframe promise and never shown: nothing on screen changes when it is
 * reached, the component simply stops asking. A tab left open overnight would
 * otherwise poll ~21 000 times.
 */
const MAX_POLLS = 150;

/**
 * What each state says. A Record over the union, so adding a `CustomerFileState`
 * without writing its copy is a compile error rather than a blank row on a
 * customer's screen — the same guard CASE_STAGE_COPY uses.
 *
 * ⚠️ `unreadable` and `missing` BOTH OFFER A RE-UPLOAD AND NEITHER OFFERS A RETRY.
 * A parse that failed fails identically on a second run — a password-protected PDF
 * is the clearest case — so a retry button would spend a model call to show the same
 * message. The form below this list is the answer, and it already exists.
 */
const STATE_COPY: Record<CustomerFileState, string> = {
  waiting: "Waiting to be read",
  read: "Read and checked",
  unreadable:
    "We couldn’t read this one — send it again below and we’ll try the new copy",
  missing: "This one didn’t reach us — send it again below",
};

/**
 * "How far have you got with my statements?" — the watched per-file list.
 *
 * ---------------------------------------------------------------------------
 * THIS IS WHERE THE PRODUCT'S CLAIM LANDS, NOT A PROGRESS WIDGET.
 * ---------------------------------------------------------------------------
 * The subbie reviews their spending as question cards, not as a line-level table, so
 * they never see the underlying transactions — which means the "AI did this for you"
 * transparency has to be carried here, in real figures: files read, payments found,
 * merchants grouped. The sub-line is also the AI disclosure itself. The consent tick
 * box at upload says only "so we can store and check your statements"; this is where
 * a subbie is told that an AI reads them, and that the check is theirs.
 *
 * ⛔ NO PERCENTAGE, NO PROGRESS BAR, NO SPINNER-AS-PROGRESS. A file is unparsed or
 * parsed; there is no fraction inside one to report, and inventing one would promise
 * precision the pipeline cannot produce.
 *
 * ⛔ NO "KEEP THIS TAB OPEN". The pipeline is entirely server-side —
 * `kickOffStatementPipeline` is awaited inside the upload route and every later hop
 * is a server-to-server POST — so closing the tab changes nothing, and a warning
 * would state a dependency that does not exist. Polling is how this SCREEN learns
 * what happened, not how the work gets done.
 *
 * ⛔ NO TIMEFRAME. `CASE_RESPONSE_TIME` is null until somebody sets one.
 *
 * IT RENDERS NOTHING ON EVERY FAILURE, for the reason `loadCaseArtefacts` gives: an
 * empty list reads as "nothing has happened", which to someone whose statements were
 * read last week says we lost them. Absent is strictly better.
 */
export function ParseProgressList({ token }: { token: string }) {
  const [progress, setProgress] = useState<WatchedProgress | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;

    const tick = async () => {
      polls += 1;
      try {
        const response = await fetch("/api/upload/parse-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // The token is a credential: in the body, never the URL.
          body: JSON.stringify({ token }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as { progress?: WatchedProgress | null };
        if (cancelled) return;

        const next = body?.progress ?? null;
        setProgress(next);

        // Only while something is still outstanding. A finished batch stops the
        // poll on its own, so a subbie who leaves the page open costs nothing.
        const waiting = next?.files.some((f) => f.state === "waiting") ?? false;
        if (waiting && polls < MAX_POLLS) timer = setTimeout(tick, POLL_MS);
      } catch {
        // Absent is the fallback, and the poll stops: a browser that cannot reach us
        // will not be helped by asking every four seconds.
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [token]);

  if (!progress) return null;

  return (
    <section
      data-slot="parse-progress"
      aria-label="Reading your statements"
      className="border-border bg-card rounded-xl border p-5"
    >
      <h2 className="text-lg font-semibold">Reading your statements</h2>

      {/* THE AI DISCLOSURE, and the sentence that makes it defensible. Categorisation
          emits a proposal and never a claim — only the questions step produces a
          confirmed one — so "you check them" is a property of the type system, not a
          reassurance. Do not soften it into a general statement about AI. */}
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        Our AI reads every statement you send, finds the payments that count and
        suggests a category for each one. You check them — nothing goes on your
        return until you say so.
      </p>

      {progress.read > 0 && (
        <p className="mt-3 text-sm font-medium">
          {progress.read} of {progress.total} statements read
        </p>
      )}
      {/* Only once there is something to report. Grouping needs the whole batch, so
          a zero here would read as "we found nothing" rather than "not yet". */}
      {progress.merchants > 0 && (
        <p className="text-muted-foreground mt-1 text-sm">
          {progress.spendLines} payments found, grouped into {progress.merchants}{" "}
          places you buy from
        </p>
      )}

      <ul className="mt-4 space-y-2">
        {progress.files.map((file, i) => (
          // The name is the subbie's own filename and is not unique — two accounts
          // can both hold "march.pdf" — so the index is part of the key. The list is
          // index-aligned with the batch and never reordered.
          <li
            key={`${i}-${file.name}`}
            className="border-border flex flex-col gap-0.5 border-b pb-2 last:border-b-0 last:pb-0"
          >
            <span className="text-sm font-medium">{file.name}</span>
            <span
              className={cn(
                "text-xs",
                file.state === "read"
                  ? "text-muted-foreground"
                  : file.state === "waiting"
                    ? "text-muted-foreground"
                    : "text-destructive",
              )}
            >
              {STATE_COPY[file.state]}
            </span>
          </li>
        ))}
      </ul>

      {/* TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED — the route sets `restarted`
          from the resume's own outcome. A batch past the hop ceiling gets no line
          here, because nothing automatic is coming and ops has been alerted instead. */}
      {progress.restarted && (
        <p className="text-muted-foreground mt-4 text-sm" role="status">
          This was taking longer than usual, so we’ve just picked it back up.
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: PASS (14 tests)

- [ ] **Step 5: Commit**

```bash
git add components/upload/ParseProgressList.tsx components/upload/ParseProgressList.test.tsx
git commit -m "feat(upload): watch the statements being read, file by file"
```

### Task 16: Mount it on the token page

**Files:**
- Modify: `app/upload/[token]/page.tsx`

**Interfaces:**
- Consumes: `ParseProgressList` (Task 15).

**No new flag.** `/upload/[token]` is already live and ungated, and this adds a section to it. The spec's open question — *"which flag gates the token surface… it must NOT ride `CUSTOMER_DASHBOARD_ENABLED`"* — belongs to **sub-project C**, which puts the *question cards* on a token surface; B2 mounts on a page that already exists. The list is self-gating in the only way it needs to be: with automation off nothing parses, so every row reads `waiting`, which is true.

- [ ] **Step 1: Add the import**

```tsx
import { ParseProgressList } from "@/components/upload/ParseProgressList";
```

- [ ] **Step 2: Render it below `CaseProgress`**

Replace the existing `{stage && (…)}` block with:

```tsx
        {/* Above the forms on purpose: someone returning to this link is here to
            find out where their case stands, not to upload again. Absent entirely
            when the stage could not be established — see the null handling above. */}
        {stage && (
          <div className="mb-10">
            <CaseProgress stage={stage} />
          </div>
        )}

        {/* Under the coarse stage, and only for a live token: the list is a client
            component that authenticates every poll with this token, so an expired or
            already-used link has nothing to authenticate with. It renders nothing at
            all until it has something true to say — including when no batch has been
            uploaded yet, which is why it can sit here unconditionally for a valid
            token rather than behind a second state check. */}
        {result.status === "valid" && (
          <div className="mb-10">
            <ParseProgressList token={token} />
          </div>
        )}
```

⚠️ **`result.status === "valid"` is narrower than the token being usable.** `resolveToken` reports `used` once `submitted_at` is set, and a subbie who has submitted their CIS identity is exactly the person most likely to be watching their statements being read. **Before writing this, check whether the page's bank-statement section renders on `used` as well** — the page's own copy says the bank-statement half is repeatable — and if it does, gate the list the same way that section is gated rather than on `valid` alone. The route itself uses `findLeadForUnexpiredToken`, which ignores `submitted_at`, so it will answer for a `used` token; the only question is what the page draws.

- [ ] **Step 3: Verify the page still renders and typechecks**

Run: `npm run typecheck && npx vitest run app/upload`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add "app/upload/[token]/page.tsx"
git commit -m "feat(upload): show the statements being read on the tokenised page"
```

### Task 17: Ship phase B2

- [ ] **Step 1: Run the pre-PR checks**

Run: `npm test && npm run typecheck && npm run build`
Expected: all green.

- [ ] **Step 2: Walk it on staging**

Follow [docs/document-intake-test-plan.md](../../document-intake-test-plan.md)'s Walk A to a real batch, then open the token link and watch the list. What to verify, in order:

1. Every file appears by **its own name**, with a state.
2. `read` climbs as files parse; **no percentage appears anywhere**.
3. Once the batch reconciles, the payments/merchants line appears. On the 24-file fixture batch the merchant count should be **19** — the figure the categorise run produced on 9 Sep 2026 — and `"PAYMENT RECEIVED — THANK YOU"` must appear **nowhere**, which is the card-identity inversion defence holding.
4. Reload the page: the list rebuilds from the server, because nothing about it is client state.
5. **The stall case:** with a batch mid-parse, confirm the batch recovers. A resume only fires after `PIPELINE_STALL_AFTER_MS` of quiet, so the honest check is to watch a genuinely stalled batch pick back up rather than to force one.

- [ ] **Step 3: Open the PR**

```bash
git push -u origin feature/watched-parse-list
gh pr create --base develop \
  --title "feat(upload): let a subbie watch their statements being read" \
  --body-file .github/pr-body.md
```

The PR body **must** carry: that this is where the selling point lands rather than a progress widget; the privacy boundary (why `lib/admin/parse-view.ts` was not reused, quoting its `detail` note); the AI-disclosure sub-line and that the consent tick box's silence is what it closes; that `restarted` is true only on a real dispatch; and that no flag was added, with the reason the spec's flag question belongs to C.

---

## Self-review

Run against the spec with fresh eyes, per the writing-plans checklist.

**1. Spec coverage.**

| Spec requirement | Task |
| --- | --- |
| B1 — mount the existing `CaseProgress` on the done screen | 1–3 |
| B1 — must still render when the in-memory upload token is gone | Task 1's design note; `leadId` is the key precisely because it survives |
| B1 — keep the three-stage coarseness | Inherited: `CaseProgress` and `caseStageFrom` are unmodified |
| A — one `resumeBatch(batchId)` | Task 8 |
| A — reads derived state through the same `nextStep` logic | Task 8 calls `nextStep` with `summariseParsedFiles`, exactly as `advancePipeline` does |
| A — re-dispatches from the current hop | Task 8: hop = claim row count |
| A — safety from the unique index, the lease TTL and the hop ceiling | Task 8's header, and the ceiling check is Task 8 step 3 |
| A — cron backstop ships with A as its only caller | Tasks 9–11, **as a GitHub schedule** — deviation recorded at the head of phase A with evidence |
| A — resume-on-poll wired when B lands, not before | Task 14, and nowhere earlier |
| A — retries dispatch gaps, never a failed parse | Task 8's header; enforced by delegating to the unmodified `nextStep` |
| A — the three existing alert reasons keep alerting | Untouched; `dispatchNextHop` is called, not replaced |
| A — a resume that finds nothing is a no-op, not an error | Task 8's `idle` outcomes, and the test that asserts no alert |
| A — the six-case test table | Task 8 step 1, one test each, plus twelve more |
| A — check `OPS_ALERT_NUMBER` per environment | Task 11 step 3's doc note ⚠️ **see open item 1** |
| B2 — polling read over `ParseFileView` | Task 13, projected rather than reused — see the deviation note below |
| B2 — header carrying files read, transactions found, merchants grouped | Task 13's counts, Task 15's copy |
| B2 — token-authenticated status endpoint | Task 14 |
| B2 — a stalled row says something true, and a resume is working on it | Task 14's `restarted`, true only on a real dispatch |
| B2 — a terminally failed file offers a re-upload, not a retry | Task 13's four states; Task 15's copy and its no-retry-button test |
| B2 — no fake progress | Task 15's "renders NO percentage anywhere" test |
| B2 — no "keep this tab open", no decorative spinner | Task 15's test asserting that copy's absence |
| B2 — no timeframe introduced | Task 15's test asserting no duration words |
| B2 — component tests over the four `ParseFileView` states | Task 15's "renders one row per file" test |
| Disclosure: say AI reads these at the upload moment | Task 15's sub-line |
| C — questions on the token surface | **Not in this plan.** See below |

**One addition the spec could not have anticipated.** `ResumeOutcome` carries a `not_configured` idle reason, added after **#512 landed mid-plan** and set `AUTO_PIPELINE_ENABLED` in production without `PIPELINE_TOKEN`. `dispatchNextHop` returns `void` and degrades to a logged no-op when either var is missing, so without the guard `resumeBatch` would report `dispatched` for a hop that never left — the sweep counting resumes that did not happen, and the watched list telling a subbie we had picked their batch back up when we had not. **The guard exists so `restarted` and `resumed` can never overstate.**

**Two deviations from the spec, both deliberate and both recorded where they bite:**

1. **The backstop is a GitHub schedule, not a Cloudflare cron trigger.** Evidence at the head of phase A: OpenNext generates a `fetch`-only worker, so a cron trigger would fire into nothing while reporting success. Same objection that rejected Queues in the 3 Sep spec.
2. **B2 projects `ParseFileView` rather than reusing it.** The spec calls it *"already client-safe"*, which is true of the *admin* client — but its `detail` field is documented as possibly naming a transcribed figure, and a token surface has a wider audience than an operator's browser. Task 13 keeps the four states and drops the three operator fields.

**2. Placeholder scan.** Three steps deliberately do not carry final code, and each says exactly what to read first rather than what to invent: Task 7 step 1 (follow the surrounding `getBatch` fake), Task 8's `reconciledRow` fixture (copy a reconciling payload from `parsed-status.test.ts`), and Task 13's last test (copy a chaining pair from the same file). These are **fixture-shape lookups in files the executor will already have open**, not unspecified behaviour — inventing a payload that silently fails to reconcile would make two tests pass for the wrong reason, which is worse than a named lookup. No "TBD", no "add error handling", no "similar to Task N".

**3. Type consistency.** Checked across tasks: `BatchClaimActivity` (`rowCount`/`liveClaim`/`lastActivityAt`) is produced in Task 6 and consumed with those names in Task 8. `ResumeOutcome`'s three kinds are produced in Task 8 and discriminated in Tasks 10 and 14 on `kind === "dispatched"` / `"idle"` / `"blocked"`. `ParseProgress` is produced in Task 13 and spread in Task 14, which adds `restarted`; Task 15 types it as `ParseProgress & { restarted: boolean }`. `CustomerFileState`'s four members are the keys of both `STATE_FOR` (Task 13) and `STATE_COPY` (Task 15). `BatchRow.uploadedAt` is added in Task 7 and read in Task 8. `resumeBatch` takes a batch id in both call sites.

---

## What this plan does not cover

- **Sub-project C — the question cards on the token surface.** Excluded because the spec leaves three things open on it, and two are not ours: **whether C ships before or after the campaign is Rich's call** under `docs/signup-gate-position.md`'s freeze, and **which flag gates a token review surface** is a design decision C's own plan should take (it must not ride `CUSTOMER_DASHBOARD_ENABLED`). Building C's route before either is settled would mean writing the ownership discriminant on `POST /api/dashboard/answers` twice.
- **The `account_prompt_shown` question is settled, not deferred.** B1 adds no CTA, so nothing new counts as a prompt and `signInCtaDrawn` is untouched. That was the spec's cheapest honest answer and B1 takes it.
- **Cloudflare Queues.** Still the right long-term answer to dropped hops and still out of scope: it replaces the pipeline's transport, so every lease and hop invariant would need re-proving. Reconsider if dropped hops recur *after* phase A — phase A is what makes that measurable, because `resumed` in the sweep's response is a count of gaps that actually happened.
- **A line-level review table.** Declined (Gabriel, 10 Sep 2026) in favour of the cards.
- **Whether the 90-day token TTL should shorten.** Untouched here: B2 adds a coarse read of file names and counts, not the merchant-level spending detail whose disclosure raised the question. It becomes live again with C.
- **CIS statement parsing.** A separate task, sequenced after the bank pipeline.
- **A customer-facing notification when the pipeline finishes.** `/dashboard` already says "We'll let you know as soon as we have questions for you", which no code path makes true; this plan does not make it true either, and B2 is deliberately a pull rather than a push.

## Open items for a human, before or during execution

1. ⚠️ **Is `OPS_ALERT_NUMBER` set on staging?** The spec flags it: unset, every `notifyOpsPipelineStalled` call is a silent no-op with a `console.error` as the only trace — including the new `resume_hop_ceiling`. Worth confirming before phase A ships, because the alert is how a batch beyond automatic help gets noticed at all. Check it the way the deployment doc describes, not by reading a status code.
2. ⚠️ **Which environment should the sweep point at first?** **Staging** — set `PIPELINE_SWEEP_BASE_URL` to `https://staging.quibo.co.uk`. Production has had `AUTO_PIPELINE_ENABLED` since **#512 (10 Sep 2026)** but **not** `PIPELINE_TOKEN`, so its pipeline is still effectively manual and a sweep there would resume nothing. **Move the sweep to production in the same change that sets that secret** — from that moment the unattended pipeline is live for real customers with nobody watching, which is precisely the case phase A exists for. ⚠️ Set the secret in a **real terminal**: with no TTY `wrangler secret put` reads stdin, uploads an empty string and still prints success. **503 means empty, 403 means wrong.**
3. ⚠️ **Does `/upload/[token]` draw its bank-statement section for a `used` token?** Task 16 needs the answer to gate the list consistently. A subbie who has already submitted their CIS identity reads as `used` to `resolveToken` and is exactly the person most likely to be watching.

---

## As built — 10 Sep 2026

**All three phases shipped the same day this plan was written: B1 (#515), A (#517), B2 (#519).** C remains unbuilt and blocked on Rich. This section records where execution *departed from* or *answered* the plan above, so the document describes what exists rather than only what was intended. **Where the two disagree, this section wins.**

### The three open items are answered

1. **`OPS_ALERT_NUMBER` was set on NEITHER environment.** Worse than suspected: every ops alert in the pipeline — `kickoff_failed`, `hop_not_scheduled`, `dispatch_failed`, `cap_exceeded`, `parse_failed`, not just the new `resume_hop_ceiling` — had been a silent no-op all along. **That is why the 9 Sep staging stall paged nobody.** Now set on **staging** only; production is still unset. ⚠️ Twilio geo-permissions are a separate, unverified gate on delivery: the name being present is not proof a text arrives.
2. **The sweep points at staging** (`PIPELINE_SWEEP_BASE_URL` set), and the reasoning in item 2 above is spent — **#516 set and proved production's `PIPELINE_TOKEN` hours after this plan was written**, so "until production's secret is set" has already happened. The remaining reason to prefer staging is that `OPS_ALERT_NUMBER` is only set there. `PIPELINE_SWEEP_TOKEN` is still unset.
3. **Yes — it draws it for `used`.** `app/upload/[token]/page.tsx` gates the bank-statement section on `result.status !== "expired"`, so ⚠️ **Task 16's `result.status === "valid"` code block above is WRONG as written**; the list ships gated on `!== "expired"`, matching the section it sits with. Gating on `valid` would have hidden it from the one subbie most likely to be watching. Task 16's own warning is what caught this — the plan asked the right question and the answer inverted its draft.

### Three additions execution forced

- **`ResumeOutcome` gained a `not_configured` idle reason** (Task 8). `dispatchNextHop` returns `void` and degrades to a logged no-op when `BASE_URL` or `PIPELINE_TOKEN` is missing — indistinguishable from success to its caller — so without it a resume would report `dispatched` for a hop that never left, the sweep would count resumes that did not happen, and B2's list would tell a subbie we had picked their batch back up when we had not.
- **⛔ `PIPELINE_SWEEP_TOKEN` must be a REPOSITORY secret, and this repo's convention points the other way** (#520). Every other Actions secret lives on the `staging`/`production` Environments; the sweep job declares no `environment:`, so an Environment-scoped secret is invisible to it — the run would print "sweep is off" and exit 0, green forever.
- **Tasks 6 and 9 shipped as one commit.** Same module, same fake client, same error contract; splitting them would have split one test file across two commits.

### What the plan got right and is worth reusing

The **cron deviation** (a GitHub schedule, because OpenNext generates a `fetch`-only Worker) and the **sweep's claim-row candidate boundary** both survived contact with the code unchanged. So did every refusal to reuse `ParseFileView` and every prohibition on percentages, tab-open warnings and timeframes — each of which is now pinned by a test asserting an absence.

**Final counts:** 1021 suites, 4138 tests, `numFailedTestSuites: 0`.

