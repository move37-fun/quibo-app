# Stage 3: The Stepped Tokenised Journey Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One route segment per step behind the upload token, with the subbie's position derived from artefacts on the server, a recorded CIS skip so declining is durable, and an AI review step whose Next waits for categorisation and whose failures explain themselves.

**Architecture:** `/upload/[token]` stops being the CIS page and becomes a redirector to whichever step the artefacts say the subbie is on. The CIS form moves to `/upload/[token]/cis`, and a new `/upload/[token]/review` promotes `ParseProgressList` from a panel into a step with its own Next and its own re-upload control. Every step page refuses a request that runs ahead of the position and allows one that falls behind it. All of it ships dark behind `TOKEN_JOURNEY_STEPPED`, so the current single-page journey keeps serving until the flag is set.

**Tech Stack:** Next.js 16 App Router (Server Components, `force-dynamic`), React 19, TypeScript strict, Vitest, Biome, Supabase, Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-14-token-journey-flow-redesign-design.md`: Stage 3 in "Delivery order", detailed in "The stepped tokenised journey" and "AI review".

## ⛔ Sequencing: this plan runs SECOND

`docs/superpowers/plans/2026-09-15-partial-categorisation-and-review-position.md` ships first, and this plan depends on two things it delivers:

- **`CustomerFileView.reason` and the closed `ParseFailureReason` set.** The failure-reason mapping was Task 7 of this plan and moved there, because a subbie needs to be told why a document failed whether or not the stepped journey is switched on.
- **`ai_review` keying on proposals rather than on any parsed row.** Without it the position jumps past the review step the instant one file fails, so the redirector built here would send a subbie straight past the step this plan exists to build.

Running these the other way round produces a review step that nobody's position ever lands on.

## ⚠️ #561 merged mid-plan and changes three tasks

`9ff055f` ("track how far each lead gets, step by step") landed on `develop` on 15 Sep 2026, after this plan was written, and was merged into this branch. It adds `recordStationVisit(leadId, station)` (`lib/events/station-visit.ts`), called from six server pages including all three `/upload/[token]` pages, writing `station_viewed` events that drive Rich's drop-off KPI. It also exported `hasArtifact` and gave `JourneyArtifacts` a third consumer in `lib/admin/lead-detail.ts`.

Three consequences, each binding:

- ⛔ **The redirector must record NO station visit.** `app/upload/[token]/page.tsx` today records `cis_documents` before rendering. Once Task 5 turns it into a redirector, that call would fire for **every** subbie arriving on their link whatever step they are actually going to, recording a CIS-page visit for someone being sent to `/bank` or `/questions`. That silently corrupts the one metric #561 exists to produce, and it corrupts it in the direction that looks like success. The redirect path records nothing; `/upload/[token]/cis` records `cis_documents`.
- **Every new step page records its own station.** `/cis` records `cis_documents` and `/review` records `ai_review`, guarded on a resolved lead and placed before the artefact load, exactly as the existing three pages do. A new step that records nothing is invisible to the KPI.
- **Task 3's `cisSkipped` must also be supplied by `lib/admin/lead-detail.ts`**, which constructs a `JourneyArtifacts` of its own.

## Where the tasks came from

Tasks 1 to 6, 8 and 9 implement the spec's Stage 3. Task 7 is new, and every part of it comes from Gabriel's staging test of 2026-09-15: hide the CIS statements on the bank step and show them again on review and questions, stop offering an upload form on the questions step, group each document family into a collapsible section, and show a spinner per file being read with a tick when it is done.

Two further points from that test are already answered by the spec's own design and are called out so they are not read as unaddressed: being unable to reach the AI review step is what Task 6 builds, and having to click the rail to continue is what Task 6's Next replaces.

## Global Constraints

- **British English** in prose, comments, commit messages and our own identifiers. Never respell an external name (the `authorization` header, Biome's `organizeImports`, `next/image`'s `unoptimized`).
- **No em dashes in user-facing copy.** `npm run check:no-em-dash` fails the build: strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Branch, PR, squash-merge; the PR title is the Conventional Commit.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint`. Judge the run by `numFailedTestSuites` as well as failed tests: a suite that crashes on import registers zero tests and still prints green.
- **Use the LOCAL biome binary** (`./node_modules/.bin/biome`). `npx biome` fails under this shell's wrapper.
- **In a worktree, git needs an absolute binary path** (`/usr/bin/git`); `gh` is unaffected.
- ⛔ **Do NOT apply the migration from this branch.** `supabase` MCP targets the shared quibo-test project, and a feature branch applying its own migration makes the `develop` deploy fail at "Apply database migrations". Write the file; let the deploy apply it.
- **The upload token is a credential.** Never log it, never put it in a response body it did not arrive in, never store it in client state or web storage.
- **Non-enumeration.** Every token-addressed route answers identically for unknown, expired and revoked tokens. `/api/upload/parse-status` is the model: `200 {ok:true,progress:null}`.

---

## The six traps this stage can produce

Each is a real failure mode in this code, not a style note.

1. **Making the CIS skip set `hasArtifact("cis_documents")`.** `hasArtifact` drives the rail's `done` vs `passed_without_sending` distinction, and that four-state design exists precisely so a skipped step is not claimed as sent. A skip that satisfies `hasArtifact` tells a subbie who skipped that we hold their CIS statements. The skip must move `positionFromArtifacts` **without** moving `hasArtifact`.
2. **Passing a function to `CisStatementUploadForm` from a Server Component.** The form already has an `onSkip?: () => void` that renders "I'll do this later", and the token page's own comment records what happened last time: any function prop, a no-op arrow included, 500s the page as the masked React error #441. Neither `tsc` nor the jsdom suite can see it, because the tests render the form directly rather than across an RSC boundary. The skip control must be its own Client Component.
3. **Letting a step page redirect into a 404.** `/upload/[token]/questions` 404s when `EXPENSE_TAXONOMY_SIGNED_OFF` is false and again when nothing has been derived to ask. `navFor` already withholds the rail's link for exactly this reason. A position-based redirect has the same hazard one level up, and a redirect that lands on a 404 is worse than no redirect at all.
4. **Building a second map of station to URL.** `STATION_PAGES` feeds the rail; the redirector needs the same answer. Two maps drift, and what they drift about is where a paying customer is sent. One function, called by both.
5. **Echoing `detail` or a raw recon code to the customer.** `lib/upload/parse-progress.ts` is a documented privacy boundary carrying names and states only. `detail` can contain transcribed statement content, and `parsed_statements.detail` demonstrably holds a balance. The mapping runs server-side and emits a closed-set code; the sentences live in the component.
6. **Reading `progress.categorised === "done"` as "the subbie has answered".** `done` means proposals exist, never confirmed. It is the right gate for the review step's Next and the wrong word for any copy that implies agreement.

---

## Rulings taken while writing this plan

Recorded so they are reviewable rather than buried in a task.

- **The questions step keeps `NextStepsPanel` and gains no Next.** The spec's sentence about a Next that enables once no questions are outstanding sits in the section describing `/upload/[token]/return`, which is Stage 4. Wiring a Next here in Stage 3 would point at a route that does not exist.
- **Position `form` has no page in Stage 3.** `stepPathFor` returns `null` for it, and the redirector falls back to `questions`, whose terminal panel is today's honest end of the journey. Stage 4 replaces the fallback with `/upload/[token]/return`.
- **`ParseProgressList` stays on `/cis` and `/bank`.** It renders nothing until it has something true to say, and removing it would take away the "we are reading them" feedback in the seconds after an upload, which is the moment it was built for. What moves to `/review` is the **Next gate**, not the panel.
- **`/upload/[token]` keeps serving the CIS page while the flag is off.** The redirect and the new `/cis` and `/review` routes are all gated, so an unset flag leaves the ROUTE SHAPE exactly as it is today.

  ⚠️ **CORRECTED 15 Sep 2026, by the whole-branch review.** This bullet used to end "leaves production byte-for-byte as it is today", and that was false: Task 7 answers Gabriel's staging report rather than the stepped route shape, so its changes ship **unflagged** (the collapsible per-family grouping with spinners and ticks, the bank step hiding the CIS section and swapping its onward anchor for a disabled-until-ready Next, the questions step's read-only documents panel, and one extra head count in `loadCaseArtefacts`). All of that is wanted. The claim was not, because a deployer reads a sentence like that as a guarantee about the blast radius. The honest version is: the flag gates the route shape, not the whole diff. See `wrangler.jsonc`'s `env.preview.vars` comment, which now lists the four.
- **The spec's second position addition, a payment artefact, is Stage 4's.** "Position" lists two additions: the recorded skip and "a payment artefact for the final station, so a paid return is not offered for payment again". Payment behind the token does not exist until `/upload/[token]/return` is built, so there is nothing yet to record. Stage 3 builds the skip and leaves `form` with no page, which is the same statement one layer down.
- **Nothing that already links to `/upload/<token>` needs changing.** The estimate page's onward button, `lib/leads/return-link.ts`'s SMS and every WhatsApp message to an imported lead all point at the index, which becomes the redirector. That is why the redirector goes there rather than at a new path: the links are already in people's phones and cannot be reissued.
- **A primary Continue button, not an automatic jump.** Gabriel asked for "automatically move to the Questions step once AI has finished, or at least a primary button to continue". The spec chose the button, and the reason is in the current code: `autoAdvance` exists, defaults to true, and **both** production mounters disable it with a comment saying the default would navigate away on mount for the whole of the common returning state. An automatic jump also takes the screen away from someone still reading which of their documents failed. So the button is prominent and primary, sitting directly under the file list, and it enables the moment categorisation reports done. Having to click the rail, which is what Gabriel hit, stops happening either way.

---

## File Structure

**Created**
- `config/token-journey.ts`: `TOKEN_JOURNEY_STEPPED`, default closed
- `config/token-journey.test.ts`
- `supabase/migrations/20260915150000_cis_documents_skipped_at.sql`: the recorded skip
- `app/api/upload/cis-skip/route.ts`: records the skip, token-only, non-enumerating
- `app/api/upload/cis-skip/route.test.ts`
- `components/upload/CisSkipButton.tsx`: the Client Component that may hold a handler
- `components/upload/CisSkipButton.test.tsx`
- `components/upload/CisStepBody.tsx`: today's CIS page body, extracted so two routes can mount one definition
- `app/upload/[token]/cis/page.tsx` + `page.test.tsx`: the CIS step
- `app/upload/[token]/review/page.tsx` + `page.test.tsx`: the AI review step
- `components/upload/DocumentFamilyGroup.tsx` + test: a collapsible group per document family
- `lib/journey/step-guard.ts` + test: the ahead/behind rule, pure

**Modified**
- `lib/env.ts`: `TOKEN_JOURNEY_STEPPED?: string` on `AppEnv`
- `lib/journey/stations.ts`: `stepPathFor`, `JourneyArtifacts.cisSkipped`, `stationPassed`, `navFor` and `journeyStationsFrom` taking `stepped`
- `lib/case-status/store.ts`: `loadCaseArtefacts` reads `cis_skipped_at`
- `lib/cis-documents/store.ts`: `recordCisSkip`
- `lib/upload/parse-progress.ts`: `CustomerFileView.family`, for grouping only
- `components/upload/ParseProgressList.tsx`: `autoAdvance` and its effect deleted; `nextHref` gate; family grouping; per-file spinner and tick; `showCis`
- `app/upload/[token]/page.tsx`: redirect when stepped, today's page when not
- `app/upload/[token]/bank/page.tsx`: the step guard, a Next to `/review`, and no CIS list
- `app/upload/[token]/questions/page.tsx`: the step guard, and no upload form
- `CLAUDE.md`, `.claude/rules/document-intake.md`, `.claude/rules/calculator.md`

---

### Task 1: The flag, and one definition of where a station lives

**Files:**
- Create: `config/token-journey.ts`, `config/token-journey.test.ts`
- Modify: `lib/env.ts` (the `AppEnv` interface, beside the other flag entries)
- Modify: `lib/journey/stations.ts` (`STATION_PAGES`, `navFor`, `journeyStationsFrom`)
- Test: `lib/journey/stations.test.ts` (extend)

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `TOKEN_JOURNEY_STEPPED: boolean` from `@/config/token-journey`
  - `stepPathFor(station: JourneyStation, token: string, options: { stepped: boolean }): string | null` from `@/lib/journey/stations`
  - `journeyStationsFrom(knowledge, position, options: { formReachable: boolean; stepped: boolean; nav?: JourneyNavSource })`, whose options object gains a **required** `stepped`

**Why `stepped` is a parameter and not an import.** `lib/journey/stations.ts` imports nothing but a type today and is pure. Reading a flag inside it would make every test in that suite depend on process env, and would make the rail's behaviour untestable without the Cloudflare context. Pass it in.

- [ ] **Step 1: Write the failing test for the flag**

Create `config/token-journey.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

describe("TOKEN_JOURNEY_STEPPED", () => {
  afterEach(() => {
    vi.resetModules();
    delete process.env.TOKEN_JOURNEY_STEPPED;
  });

  it("is false when the variable is unset", async () => {
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(false);
  });

  it("is false for any value other than the exact string true", async () => {
    process.env.TOKEN_JOURNEY_STEPPED = "1";
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(false);
  });

  it("is true only for the exact string true", async () => {
    process.env.TOKEN_JOURNEY_STEPPED = "true";
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run config/token-journey.test.ts`
Expected: FAIL, cannot resolve `./token-journey`.

- [ ] **Step 3: Write the flag**

Create `config/token-journey.ts`. Copy the doc-comment idiom from `config/paper-post.ts`:

```ts
/**
 * The stepped tokenised journey: one route segment per step behind the upload
 * token, with `/upload/[token]` redirecting to whichever step the subbie's
 * artefacts say they are on.
 *
 * DEFAULT CLOSED, and it ships dark on purpose. The single-page journey at
 * `/upload/[token]` is live and carrying real customers, so the stepped routes
 * land unreachable and are switched on per environment once they have been
 * walked end to end.
 *
 * ⚠️ THIS FLAG CHANGES WHERE A STATION LIVES, not merely whether a page exists.
 * `cis_documents` is `/upload/<token>` while it is off and `/upload/<token>/cis`
 * while it is on, so the rail and the redirector both have to be told which
 * world they are in. `stepPathFor` (lib/journey/stations.ts) is the one place
 * that answers, and it takes the flag as an argument rather than importing it,
 * so the journey module stays pure.
 */
import { readEnv } from "@/lib/env";

export const TOKEN_JOURNEY_STEPPED = readEnv("TOKEN_JOURNEY_STEPPED") === "true";
```

- [ ] **Step 4: Declare it on `AppEnv`**

In `lib/env.ts`, add to the `AppEnv` interface, beside `PAPER_POST_FLOW_ENABLED` and matching its JSDoc style:

```ts
  /**
   * `"true"` serves the stepped tokenised journey: `/upload/[token]` redirects
   * to the subbie's current step, and `/upload/[token]/cis` and
   * `/upload/[token]/review` exist. Anything else keeps the single CIS page.
   */
  TOKEN_JOURNEY_STEPPED?: string;
```

- [ ] **Step 5: Run the flag test and watch it pass**

Run: `npx vitest run config/token-journey.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 6: Write the failing test for `stepPathFor`**

Append to `lib/journey/stations.test.ts`:

```ts
describe("stepPathFor", () => {
  it("puts CIS on the index page while the stepped journey is off", () => {
    expect(stepPathFor("cis_documents", "tok", { stepped: false })).toBe(
      "/upload/tok",
    );
  });

  it("puts CIS on its own segment once the stepped journey is on", () => {
    expect(stepPathFor("cis_documents", "tok", { stepped: true })).toBe(
      "/upload/tok/cis",
    );
  });

  it("offers the AI review step only while the stepped journey is on", () => {
    expect(stepPathFor("ai_review", "tok", { stepped: false })).toBeNull();
    expect(stepPathFor("ai_review", "tok", { stepped: true })).toBe(
      "/upload/tok/review",
    );
  });

  it("has no page for the estimate or the form in either world", () => {
    for (const stepped of [true, false]) {
      expect(stepPathFor("estimate", "tok", { stepped })).toBeNull();
      // `form` is Stage 4's /upload/<token>/return. Until it exists there is no
      // page, and the redirector falls back rather than inventing one.
      expect(stepPathFor("form", "tok", { stepped })).toBeNull();
    }
  });

  it("percent-encodes the token in every path it returns", () => {
    expect(stepPathFor("bank_documents", "a/b", { stepped: true })).toBe(
      "/upload/a%2Fb/bank",
    );
  });
});
```

- [ ] **Step 7: Run it and watch it fail**

Run: `npx vitest run lib/journey/stations.test.ts -t stepPathFor`
Expected: FAIL, `stepPathFor` is not exported.

- [ ] **Step 8: Replace `STATION_PAGES` with `stepPathFor`**

In `lib/journey/stations.ts`, replace the `STATION_PAGES` const and rewrite `navFor` to call the new function. Keep the existing `questions` guard exactly as it is.

```ts
/**
 * Where one station's page lives, or null when it has none.
 *
 * ⛔ THE ONE DEFINITION, called by BOTH the rail's `navFor` and the
 * `/upload/[token]` redirector. A second map would drift, and what it would
 * drift about is where a paying customer is sent.
 *
 * `estimate` has no page here because it is where the subbie came from, and
 * `form` has none because it is Stage 4's `/upload/<token>/return`. Both return
 * null rather than a best guess: a caller that cannot be answered should say so.
 *
 * ⚠️ `cis_documents` MOVES. It is the index page while the stepped journey is
 * off and its own segment while it is on, which is why this takes the flag as an
 * argument rather than importing it: the module stays pure and every caller has
 * to say which world it is in.
 */
export function stepPathFor(
  station: JourneyStation,
  token: string,
  options: { stepped: boolean },
): string | null {
  const t = encodeURIComponent(token);
  switch (station) {
    case "estimate":
      return null;
    case "cis_documents":
      return options.stepped ? `/upload/${t}/cis` : `/upload/${t}`;
    case "bank_documents":
      return `/upload/${t}/bank`;
    case "ai_review":
      // A wait with nothing to open until the stepped journey gives it a page.
      return options.stepped ? `/upload/${t}/review` : null;
    case "questions":
      return `/upload/${t}/questions`;
    case "form":
      return null;
  }
}
```

Rewrite `navFor` to use it:

```ts
function navFor(
  station: JourneyStation,
  position: JourneyStation,
  source: JourneyNavSource | undefined,
  stepped: boolean,
): JourneyStationNav | undefined {
  if (!source) return undefined;
  const href = stepPathFor(station, source.token, { stepped });
  if (!href) return undefined;
  if (
    station === "questions" &&
    JOURNEY_STATIONS.indexOf(position) < JOURNEY_STATIONS.indexOf("questions")
  ) {
    return undefined;
  }
  // No self-link: this is the page being drawn.
  if (source.here === station) return undefined;
  return { kind: "href", href };
}
```

- [ ] **Step 9: Thread `stepped` through `journeyStationsFrom`**

Change its signature to `options: { formReachable: boolean; stepped: boolean; nav?: JourneyNavSource }` and pass `options.stepped` into the `navFor` call. Make it **required**, not optional with a default: a page that forgets it is then a compile error rather than a silently unstepped rail.

There are **six** production call sites, not three, and they do not all get the same value. `stepped` only ever matters where a `nav` source is passed, because `navFor` returns early without one:

| Call site | Pass | Why |
| --- | --- | --- |
| `app/upload/[token]/page.tsx:89` | `TOKEN_JOURNEY_STEPPED` | token nav, `here: "cis_documents"` |
| `app/upload/[token]/bank/page.tsx:84` | `TOKEN_JOURNEY_STEPPED` | token nav, `here: "bank_documents"` |
| `app/upload/[token]/questions/page.tsx:141` | `TOKEN_JOURNEY_STEPPED` | token nav, `here: "questions"` |
| `app/estimate/[token]/page.tsx:124` | `TOKEN_JOURNEY_STEPPED` | ⚠️ **token nav, `here: "estimate"`.** Easy to miss because it is not under `app/upload`, and it is the one rail a subbie sees BEFORE any document exists, so its CIS link is the most-followed link in the product |
| `app/dashboard/questions/page.tsx:239` | `false` | no `nav`, so no link is produced either way. The dashboard is session-gated and has no token to build a path from |
| `components/journey/JourneyRailClient.tsx:30` | `false` | no `nav`, and it is a **Client Component**: it cannot import the flag at all, because `readEnv` reaches `getCloudflareContext()`. If it ever needs the value it takes it as a prop, the way it already takes `formReachable` |

Import `TOKEN_JOURNEY_STEPPED` from `@/config/token-journey` in the four server pages only.

Update every `journeyStationsFrom` call in the existing tests to pass `stepped: false`, which preserves their current expectations.

- [ ] **Step 10: Run the journey suite and the three page suites**

Run: `npx vitest run lib/journey config/token-journey.test.ts "app/upload"`
Expected: PASS. The new `stepPathFor` cases pass and no existing rail expectation changed.

- [ ] **Step 11: Typecheck, lint, commit**

```bash
npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add config/token-journey.ts config/token-journey.test.ts lib/env.ts lib/journey/stations.ts lib/journey/stations.test.ts "app/upload"
/usr/bin/git -C "$PWD" commit -m "feat(journey): add TOKEN_JOURNEY_STEPPED and one definition of a station's page"
```

---

### Task 2: A recorded CIS skip

**Files:**
- Create: `supabase/migrations/20260915150000_cis_documents_skipped_at.sql`
- Modify: `lib/cis-documents/store.ts` (the `CisDocumentStore` interface, the in-memory double, the Supabase implementation)
- Test: `lib/cis-documents/store.test.ts` (extend)

**Interfaces:**
- Consumes: nothing.
- Produces: `CisDocumentStore.recordCisSkip(token: string): Promise<boolean>`: true when a row was stamped, false for every token that could not be resolved and for a write error. Also `CisDocumentStore.cisSkippedAt(leadId: string): Promise<string | null>`.

**Why a column and not an inferred skip.** Declining leaves no artefact today, so a subbie who skips and then closes the tab is asked again on their next visit. The whole point of the stepped journey is that the server owns the position, and "they decided not to" is a fact the server has to hold.

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260915150000_cis_documents_skipped_at.sql`:

```sql
-- A subbie who has no CIS statements to send, and said so.
--
-- Declining leaves no artefact, so before this column a skip was indistinguishable
-- from "has not got there yet": the stepped journey would put them back on the CIS
-- step every time they returned on their link. The rail already has a state for
-- this (`passed_without_sending`), so what was missing was only the fact.
--
-- NULLABLE WITH NO DEFAULT AND NO BACKFILL. NULL means "has not decided", which is
-- the correct reading for every row written before today. Backfilling would assert a
-- decision nobody made.
--
-- ⛔ THIS IS NOT AN ARRIVAL MARKER. `submitted_at` and `statements_received_at` both
-- mean documents are here; this means they never will be. Any "have we got their CIS
-- documents?" reader must keep consulting those two and must NOT consult this one.
alter table public.cis_documents
  add column if not exists cis_skipped_at timestamptz;

comment on column public.cis_documents.cis_skipped_at is
  'When the subbie said they have no CIS statements to send. NULL means undecided, never "no". Not an arrival marker: see submitted_at and statements_received_at.';
```

- [ ] **Step 2: Write the failing store test**

Append to `lib/cis-documents/store.test.ts`, following the in-memory double's existing test idiom:

```ts
describe("recordCisSkip", () => {
  it("stamps the row a live token resolves to, and reads back", async () => {
    const store = createMemoryCisDocumentStore();
    const { token, leadId } = await store.createUploadLink("lead-1");
    expect(await store.cisSkippedAt(leadId)).toBeNull();

    expect(await store.recordCisSkip(token)).toBe(true);

    expect(await store.cisSkippedAt(leadId)).not.toBeNull();
  });

  it("reports false for an unknown token and stamps nothing", async () => {
    const store = createMemoryCisDocumentStore();
    expect(await store.recordCisSkip("nope")).toBe(false);
  });

  it("reports false for a revoked token", async () => {
    const store = createMemoryCisDocumentStore();
    const { token, leadId } = await store.createUploadLink("lead-1");
    await store.revokeUploadLink(leadId);
    expect(await store.recordCisSkip(token)).toBe(false);
  });

  it("is idempotent: a second skip keeps the first timestamp", async () => {
    const store = createMemoryCisDocumentStore();
    const { token, leadId } = await store.createUploadLink("lead-1");
    await store.recordCisSkip(token);
    const first = await store.cisSkippedAt(leadId);
    await store.recordCisSkip(token);
    expect(await store.cisSkippedAt(leadId)).toBe(first);
  });
});
```

Adjust the helper names to whatever the existing suite actually uses for constructing the double and minting a link. Read the file first: do not assume `createMemoryCisDocumentStore` or the shape `createUploadLink` returns.

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/cis-documents/store.test.ts -t recordCisSkip`
Expected: FAIL, `recordCisSkip` is not a function.

- [ ] **Step 4: Implement both accessors on both stores**

Add to the `CisDocumentStore` interface, with this doc comment:

```ts
  /**
   * Record that this token's subbie has no CIS statements to send.
   *
   * ⛔ RESOLVES THE LEAD FROM THE TOKEN, exactly as `findLeadForUnexpiredToken`
   * does, and takes no lead id from any caller: this is written from an
   * unauthenticated POST, and a body-supplied lead id would let anyone mark a
   * stranger's case as skipped.
   *
   * Idempotent: a row already carrying a timestamp keeps it, so a double-tap or a
   * retried request does not move the recorded moment.
   *
   * Returns false for an unknown, expired or revoked token AND for a write error.
   * The caller must answer identically either way.
   */
  recordCisSkip(token: string): Promise<boolean>;

  /** When this lead said they have no CIS statements, or null if they have not said. */
  cisSkippedAt(leadId: string): Promise<string | null>;
```

Supabase implementation: reuse the same predicate `findLeadForUnexpiredToken` applies (row exists, `lead_id` set, `revoked_at` null, `token_expires_at` in the future), then `.update({ cis_skipped_at: new Date().toISOString() })` with `.is("cis_skipped_at", null)` so the first stamp wins. Log the error message only, never the token.

In-memory double: mirror the same rules against its map.

- [ ] **Step 5: Run the store suite**

Run: `npx vitest run lib/cis-documents/store.test.ts`
Expected: PASS, including the four new cases.

- [ ] **Step 6: Prove the token never reaches a log**

Add one test asserting that a store error path logs nothing containing the token. Use `vi.spyOn(console, "error")` and assert with `inspect()` from `node:util` over the captured arguments, never `JSON.stringify`, which drops an `Error`'s `message` and is exactly how a credential slipped a similar test in Stage 2. Assert positively that something **was** logged, so the test cannot pass by logging nothing at all.

- [ ] **Step 7: Typecheck, lint, commit**

```bash
npm test -- lib/cis-documents && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add supabase/migrations lib/cis-documents
/usr/bin/git -C "$PWD" commit -m "feat(cis): record when a subbie has no CIS statements to send"
```

---

### Task 3: Position honours the skip, the rail does not

**Files:**
- Modify: `lib/journey/stations.ts` (`JourneyArtifacts`, a new `stationPassed`, `positionFromArtifacts`)
- Modify: `lib/case-status/store.ts` (`loadCaseArtefacts`)
- Test: `lib/journey/stations.test.ts`, `lib/case-status/store.test.ts`

**Interfaces:**
- Consumes: `CisDocumentStore.cisSkippedAt` from Task 2.
- Produces: `JourneyArtifacts` gains `cisSkipped: boolean`. `positionFromArtifacts` unchanged in signature.

**⛔ The trap this task exists to avoid.** `hasArtifact` must **not** change. It populates `JourneyRailModel.artifactPresent`, which is what separates `done` from `passed_without_sending` and what `journeyCaption` reads to decide whether the sentence it is about to print is true. A skip that satisfied `hasArtifact` would render "done" under the CIS station and caption it as though we held their statements. The position needs a **second, wider** predicate.

- [ ] **Step 1: Write the failing tests**

Append to `lib/journey/stations.test.ts`:

```ts
describe("a recorded CIS skip", () => {
  const base = {
    cisDocumentsReceived: false,
    cisSkipped: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };

  it("moves the position past the CIS station", () => {
    expect(positionFromArtifacts(base)).toBe("cis_documents");
    expect(positionFromArtifacts({ ...base, cisSkipped: true })).toBe(
      "bank_documents",
    );
  });

  it("does NOT mark the CIS station as done", () => {
    const stations = journeyStationsFrom(
      { kind: "known", artifacts: { ...base, cisSkipped: true } },
      "bank_documents",
      { formReachable: false, stepped: true },
    );
    const cis = stations?.find((s) => s.station === "cis_documents");
    expect(cis?.state).toBe("passed_without_sending");
    expect(cis?.artifactPresent).toBe(false);
  });

  it("is outranked by real documents arriving later", () => {
    const stations = journeyStationsFrom(
      {
        kind: "known",
        artifacts: { ...base, cisSkipped: true, cisDocumentsReceived: true },
      },
      "bank_documents",
      { formReachable: false, stepped: true },
    );
    expect(
      stations?.find((s) => s.station === "cis_documents")?.state,
    ).toBe("done");
  });

  it("never moves the position backwards when a later artefact exists", () => {
    expect(
      positionFromArtifacts({ ...base, cisSkipped: true, answerCount: 3 }),
    ).toBe("form");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/journey/stations.test.ts -t "recorded CIS skip"`
Expected: FAIL. `cisSkipped` is not a property of `JourneyArtifacts`, and the position does not move.

- [ ] **Step 3: Add the field and the second predicate**

In `lib/journey/stations.ts`, add to `JourneyArtifacts`:

```ts
  /**
   * The subbie said they have no CIS statements to send.
   *
   * ⛔ NOT AN ARTEFACT, AND DELIBERATELY NOT READ BY `hasArtifact`. It advances
   * the POSITION so a skip is durable across visits, while the rail still draws
   * `passed_without_sending` rather than `done`, because claiming we hold
   * statements the subbie told us do not exist is the one thing the four-state
   * rail was built to prevent.
   */
  cisSkipped: boolean;
```

Add the predicate directly beneath `hasArtifact`:

```ts
/**
 * Whether the subbie is PAST this station, which is wider than holding its artefact.
 *
 * The only station where the two differ is `cis_documents`, and the difference is
 * the recorded skip. Everything else delegates, so a new station cannot forget to.
 */
function stationPassed(
  station: JourneyStation,
  knowledge: JourneyKnowledge,
): boolean {
  if (hasArtifact(station, knowledge)) return true;
  if (station !== "cis_documents") return false;
  return knowledge.kind === "known" && knowledge.artifacts.cisSkipped;
}
```

Change `positionFromArtifacts` to call `stationPassed` instead of `hasArtifact`. Leave `journeyStationsFrom` calling `hasArtifact`, unchanged.

- [ ] **Step 4: Run the journey suite**

Run: `npx vitest run lib/journey`
Expected: PASS. Fix the `JourneyArtifacts` literals in existing tests by adding `cisSkipped: false`.

- [ ] **Step 5: Read the column in `loadCaseArtefacts`**

⚠️ **CORRECTED 15 Sep 2026 (controller Ruling 3), after this step's original wording was followed and found to fight the file.** It used to say "add `cis_skipped_at` to the `cis_documents` select and set `cisSkipped: Boolean(row?.cis_skipped_at)`", which contradicts `loadCaseArtefacts`'s own COUNTS ONLY design: that function is a single `Promise.all` of `counted()` head-count queries sharing one error-aggregation block, and it selects no rows at all.

Add the skip as a **sixth `counted()` query in the same `Promise.all`**: `counted("cis_documents").eq("lead_id", leadId)` filtered on `cis_skipped_at` not null, with its error joined to the same aggregation as the other five. Do NOT call `CisDocumentStore.cisSkippedAt` here either: that would open a second client outside the aggregation for a value this batch already fetches in one round trip. `cisSkippedAt` exists as the store's tested read-back accessor and is labelled `⛔ ORPHANED, NOT DEAD` for exactly that reason.

Add a test that a lead with a stamped row produces `cisSkipped: true` and one without produces `false`.

Note in a comment that a read failure must leave `cisSkipped` false, matching the file's existing posture: an unreadable count set already produces `unreadable` knowledge, and a defaulted-true skip would assert a decision we could not see.

- [ ] **Step 6: Run both suites, typecheck, lint, commit**

```bash
npm test -- lib/journey lib/case-status && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/journey lib/case-status
/usr/bin/git -C "$PWD" commit -m "feat(journey): a recorded CIS skip advances the position without claiming an artefact"
```

---

### Task 4: The skip control and its route

**Files:**
- Create: `app/api/upload/cis-skip/route.ts`, `app/api/upload/cis-skip/route.test.ts`
- Create: `components/upload/CisSkipButton.tsx`, `components/upload/CisSkipButton.test.tsx`

**Interfaces:**
- Consumes: `CisDocumentStore.recordCisSkip` (Task 2), `stepPathFor` (Task 1).
- Produces: `<CisSkipButton token={string} nextHref={string} />`, a Client Component.

**⛔ Why this is a Client Component and not `onSkip`.** `CisStatementUploadForm` already renders an "I'll do this later" button when it is given `onSkip`, and the token page's comment records that passing any function across the RSC boundary 500s the page as the masked React error #441, invisible to both `tsc` and the jsdom suite. The skip control is therefore its own `"use client"` component mounted beside the form, and `onSkip` stays unused from Server Components.

- [ ] **Step 1: Write the failing route test**

Create `app/api/upload/cis-skip/route.test.ts`. Model it on `app/api/upload/sign-in-link/route.test.ts`'s non-enumeration cases:

```ts
describe("POST /api/upload/cis-skip", () => {
  it("records the skip for a live token", async () => {
    // store double resolves the token
    const res = await POST(postJson({ token: "live" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(store.recordCisSkip).toHaveBeenCalledWith("live");
  });

  it("answers identically for an unknown token", async () => {
    const res = await POST(postJson({ token: "nope" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("answers identically when the store write fails", async () => {
    store.recordCisSkip.mockResolvedValue(false);
    const res = await POST(postJson({ token: "live" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("400s on a body that is not JSON", async () => {
    const res = await POST(new Request("http://x", { method: "POST", body: "{" }));
    expect(res.status).toBe(400);
  });

  it("never puts the token in the response body", async () => {
    const res = await POST(postJson({ token: "live" }));
    expect(JSON.stringify(await res.json())).not.toContain("live");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/upload/cis-skip`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the route**

```ts
/**
 * "I have no CIS statements to send."
 *
 * ⛔ NON-ENUMERATING, the same contract as /api/upload/parse-status and
 * /api/upload/sign-in-link: `{ ok: true }` for a live token, an unknown one, an
 * expired one, a revoked one and a failed write alike. A response that varied
 * would turn this into an oracle for which tokens exist.
 *
 * ⛔ TAKES A TOKEN AND NOTHING ELSE. The lead is resolved from it inside the
 * store; a body-supplied lead id would let anyone mark a stranger's case skipped.
 *
 * The 400 on unparseable JSON is not an exception to the above: it distinguishes a
 * malformed request from a well-formed one, never one token from another.
 */
export const runtime = "nodejs";

export async function POST(request: Request) { /* ... */ }
```

- [ ] **Step 4: Run the route test and watch it pass**

Run: `npx vitest run app/api/upload/cis-skip`
Expected: PASS, 5 tests.

- [ ] **Step 5: Write the failing component test**

Create `components/upload/CisSkipButton.test.tsx`:

```tsx
it("posts the skip and then navigates to the next step", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  const assign = vi.fn();
  vi.stubGlobal("location", { assign } as unknown as Location);

  render(<CisSkipButton token="tok" nextHref="/upload/tok/bank" />);
  await userEvent.click(screen.getByRole("button", { name: /no CIS statements/i }));

  expect(fetchMock).toHaveBeenCalledWith(
    "/api/upload/cis-skip",
    expect.objectContaining({ method: "POST" }),
  );
  expect(assign).toHaveBeenCalledWith("/upload/tok/bank");
});

it("still navigates when the post fails, so a network blip is not a dead end", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const assign = vi.fn();
  vi.stubGlobal("location", { assign } as unknown as Location);

  render(<CisSkipButton token="tok" nextHref="/upload/tok/bank" />);
  await userEvent.click(screen.getByRole("button", { name: /no CIS statements/i }));

  expect(assign).toHaveBeenCalledWith("/upload/tok/bank");
});
```

- [ ] **Step 6: Run it and watch it fail**

Run: `npx vitest run components/upload/CisSkipButton.test.tsx`
Expected: FAIL, module not found.

- [ ] **Step 7: Write the component**

`"use client"`. A `Button variant="ghost"` reading "I have no CIS statements". On click: `await fetch(...)` inside a `try`/`catch` that swallows, then `window.location.assign(nextHref)`.

```tsx
/**
 * ⚠️ NAVIGATES EVEN WHEN THE POST FAILS. The skip is a convenience, not a
 * consent record: a subbie whose phone dropped the request must not be trapped on
 * a step they have told us does not apply to them. The cost of the failure is
 * that they are asked once more on their next visit, which is exactly the
 * behaviour before this column existed.
 *
 * A document navigation rather than a router push: /upload paths are credentials
 * and only a document navigation drops a resident fbevents.js.
 */
```

Copy check: "I have no CIS statements" contains no em dash.

- [ ] **Step 8: Run the component test, typecheck, lint, commit**

```bash
npm test -- app/api/upload/cis-skip components/upload/CisSkipButton && npm run typecheck && ./node_modules/.bin/biome check . && npm run check:no-em-dash
/usr/bin/git -C "$PWD" add app/api/upload/cis-skip components/upload/CisSkipButton.tsx components/upload/CisSkipButton.test.tsx
/usr/bin/git -C "$PWD" commit -m "feat(upload): let a subbie record that they have no CIS statements"
```

---

### Task 5: `/upload/[token]/cis`, and the index becomes a redirector

**Files:**
- Create: `components/upload/CisStepBody.tsx`
- Create: `app/upload/[token]/cis/page.tsx`, `app/upload/[token]/cis/page.test.tsx`
- Modify: `app/upload/[token]/page.tsx`, `app/upload/[token]/page.test.tsx`

**Interfaces:**
- Consumes: `TOKEN_JOURNEY_STEPPED`, `stepPathFor` (Task 1); `CisSkipButton` (Task 4).
- Produces: `<CisStepBody token={string} status={ResolveTokenResult["status"]} stations={JourneyRailModel[] | null} stepped={boolean} />`: everything today's index page renders below the navbar.

**The extraction is a move, not a rewrite.** Copy the existing JSX and every comment across verbatim. Those comments record why the identity form left, why `autoAdvance={false}` is load-bearing and why the onward button is never gated on a successful upload. Losing them is the failure mode this step most invites.

- [ ] **Step 1: Extract the body, with no behaviour change**

Move the hero section, the rail block, the `ParseProgressList` block, the three-way form/message branch, the onward `Button` and the small print out of `app/upload/[token]/page.tsx` into `components/upload/CisStepBody.tsx`. Move `MessagePanel` with it. The page keeps token resolution, the artefact read and the rail construction, and passes the results down.

- [ ] **Step 2: Run the existing page suite unchanged**

Run: `npx vitest run "app/upload/[token]/page.test.tsx"`
Expected: PASS with no edits to the test file. If a test needed changing, the extraction changed behaviour: undo and redo it.

- [ ] **Step 3: Commit the pure move on its own**

```bash
/usr/bin/git -C "$PWD" commit -am "refactor(upload): extract the CIS step body so two routes can mount one definition"
```

A separate commit so the reviewer can see that the move changed nothing, and read the next commit as the actual feature.

- [ ] **Step 4: Write the failing test for the new route**

Create `app/upload/[token]/cis/page.test.tsx`:

```tsx
it("404s while the stepped journey is off", async () => {
  setFlag(false);
  await expect(renderPage("tok")).rejects.toThrow("NEXT_NOT_FOUND");
});

it("renders the CIS form for a valid token while the stepped journey is on", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/Send us your CIS documents/i)).toBeVisible();
});

it("offers the skip control, which the index page never did", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByRole("button", { name: /no CIS statements/i })).toBeVisible();
});

it("points the skip and the onward button at the bank step", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByRole("link", { name: /bank statements/i })).toHaveAttribute(
    "href",
    "/upload/tok/bank",
  );
});
```

Follow the existing `app/upload/[token]/page.test.tsx` idiom for rendering an async Server Component and for stubbing the store; read it first rather than inventing helpers.

- [ ] **Step 5: Run it and watch it fail**

Run: `npx vitest run "app/upload/[token]/cis"`
Expected: FAIL, module not found.

- [ ] **Step 6: Write the CIS step page**

`app/upload/[token]/cis/page.tsx`: `export const dynamic = "force-dynamic"`, `robots: { index: false, follow: false }`. `if (!TOKEN_JOURNEY_STEPPED) notFound();` first. Then the same resolution the index page does, `journeyStationsFrom(..., { formReachable: PAPER_POST_FLOW_ENABLED, stepped: true, nav: { kind: "token", token, here: "cis_documents" } })`, and `<CisStepBody stepped />` with the skip control mounted.

- [ ] **Step 7: Write the failing test for the redirect**

Append to `app/upload/[token]/page.test.tsx`:

```tsx
it("still renders the CIS page while the stepped journey is off", async () => {
  setFlag(false);
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/Send us your CIS documents/i)).toBeVisible();
});

it("redirects to the CIS step when the artefacts say that is where they are", async () => {
  setFlag(true);
  artefacts({ cisDocumentsReceived: false, cisSkipped: false });
  await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");
  expect(redirectSpy).toHaveBeenCalledWith("/upload/tok/cis");
});

it("redirects a returning subbie straight to the step their artefacts imply", async () => {
  setFlag(true);
  artefacts({ statementBatchCount: 2, proposalCount: 2 });
  await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");
  expect(redirectSpy).toHaveBeenCalledWith("/upload/tok/questions");
});

it("falls back to the questions step when the position is `form`", async () => {
  setFlag(true);
  artefacts({ answerCount: 4, declarationCount: 1 });
  await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");
  expect(redirectSpy).toHaveBeenCalledWith("/upload/tok/questions");
});

it("does NOT redirect an expired token, which has no step to go to", async () => {
  setFlag(true);
  resolveToken("expired");
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/This link has expired/i)).toBeVisible();
});
```

- [ ] **Step 8: Run it and watch it fail**

Run: `npx vitest run "app/upload/[token]/page.test.tsx"`
Expected: FAIL on the four stepped cases.

- [ ] **Step 9: Make the index redirect**

In `app/upload/[token]/page.tsx`, after the artefact read and before the render:

```tsx
  // ⛔ THE REDIRECTOR IS THE WHOLE POINT OF THE STEPPED JOURNEY. Every link we
  // have ever sent points at /upload/<token>: the estimate page's onward button,
  // `lib/leads/return-link.ts`'s SMS, and every WhatsApp message to an imported
  // lead. So this page stops being a screen and becomes the one door that knows
  // where a subbie actually is.
  //
  // ⚠️ ONLY WITH ARTEFACTS IN HAND. An expired token has no step to send anyone
  // to, and an unreadable count set must not be guessed at: both fall through to
  // the panel below, which is what they already do today.
  if (TOKEN_JOURNEY_STEPPED && artifacts) {
    const position = positionFromArtifacts(artifacts);
    // `form` is Stage 4's /upload/<token>/return and has no page yet, so the
    // fallback is the questions step, whose terminal panel is the honest end of
    // the journey until that route exists.
    const href =
      stepPathFor(position, token, { stepped: true }) ??
      stepPathFor("questions", token, { stepped: true });
    if (href) redirect(href);
  }
```

⚠️ `redirect()` throws. It must sit outside any `try`/`catch` that would swallow `NEXT_REDIRECT`.

- [ ] **Step 10: Run both page suites, typecheck, lint, commit**

```bash
npm test -- "app/upload" && npm run typecheck && ./node_modules/.bin/biome check . && npm run check:no-em-dash
/usr/bin/git -C "$PWD" add "app/upload" components/upload/CisStepBody.tsx
/usr/bin/git -C "$PWD" commit -m "feat(upload): give CIS its own step and make /upload/[token] a redirector"
```

---

### Task 6: `/upload/[token]/review`, the AI review step

**Files:**
- Create: `app/upload/[token]/review/page.tsx`, `app/upload/[token]/review/page.test.tsx`
- Modify: `components/upload/ParseProgressList.tsx`, `components/upload/ParseProgressList.test.tsx`
- Modify: `app/upload/[token]/bank/page.tsx` (its onward button now points at `/review` when stepped)

**Interfaces:**
- Consumes: `TOKEN_JOURNEY_STEPPED`, `stepPathFor` (Task 1).
- Produces: `ParseProgressList` props become `{ token: string; nextHref?: string }`. The `autoAdvance` prop is **deleted**.

**What changes and what does not.** The auto-advance effect is already dead in production, because both mounters pass `autoAdvance={false}`. Deleting it is therefore a simplification with no behaviour change, and the spec's "the subbie should press Next" is delivered by the new `nextHref` gate rather than by removing something live.

- [ ] **Step 1: Write the failing test for the Next gate**

Append to `components/upload/ParseProgressList.test.tsx`:

```tsx
it("renders no Next at all without a nextHref", async () => {
  progress({ categorised: "done" });
  render(<ParseProgressList token="tok" />);
  expect(await screen.findByText(/payments/i)).toBeVisible();
  expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
});

it("disables Next until categorisation reports done", async () => {
  progress({ categorised: "running" });
  render(<ParseProgressList token="tok" nextHref="/upload/tok/questions" />);
  const next = await screen.findByRole("button", { name: /next/i });
  expect(next).toBeDisabled();
});

it("enables Next once categorisation reports done", async () => {
  progress({ categorised: "done" });
  render(<ParseProgressList token="tok" nextHref="/upload/tok/questions" />);
  const next = await screen.findByRole("link", { name: /next/i });
  expect(next).toHaveAttribute("href", "/upload/tok/questions");
});

it("keeps Next disabled on `unknown`, which is a failed read and not a finished one", async () => {
  progress({ categorised: "unknown" });
  render(<ParseProgressList token="tok" nextHref="/upload/tok/questions" />);
  expect(await screen.findByRole("button", { name: /next/i })).toBeDisabled();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx -t Next`
Expected: FAIL, no Next is rendered.

- [ ] **Step 3: Delete `autoAdvance`, add `nextHref`**

Remove the `ParseProgressAutoAdvance` prop type, the `autoAdvance` parameter and the whole `useEffect` that calls `window.location.assign`. Remove `autoAdvance={false}` from both existing mounters.

Add:

```tsx
/**
 * Where Next goes, when this list is being drawn as a step rather than a panel.
 *
 * ⛔ GATED ON `categorised === "done"` AND NOTHING ELSE. `done` means proposal
 * rows exist; `pending`, `running` and `unknown` all mean we cannot yet say the
 * reading is finished, and `unknown` in particular is a FAILED READ, not a
 * finished one, so it must gate exactly as hard as `pending`.
 *
 * ⚠️ `done` MEANS PROPOSED, NEVER CONFIRMED. Categorisation emits `Proposal`
 * values; only the questions step produces `Confirmed`. The button says "Next",
 * never anything implying we have agreed a figure with anyone.
 *
 * Absent on the panel mounts (/cis and /bank), where the onward button is the
 * page's own and is deliberately never gated on an upload succeeding.
 */
nextHref?: string;
```

Render a disabled `Button` while the gate is closed and a `Button render={<a href={nextHref} />}` once it opens, so the enabled state is a document navigation for the same reason the other onward links are.

- [ ] **Step 4: Run the component suite**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: PASS. Delete any existing test that asserted the auto-advance, naming the deletion in the commit message.

- [ ] **Step 5: Write the failing test for the review page**

Create `app/upload/[token]/review/page.test.tsx`:

```tsx
it("404s while the stepped journey is off", async () => {
  setFlag(false);
  await expect(renderPage("tok")).rejects.toThrow("NEXT_NOT_FOUND");
});

it("renders the progress list with a Next pointing at the questions step", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/reading your statements/i)).toBeVisible();
});

it("offers a re-upload, because a failed parse is answered with a new file", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/send it again/i)).toBeVisible();
});

it("tells the subbie they can close the tab and come back on their link", async () => {
  setFlag(true);
  const ui = await renderPage("tok");
  expect(within(ui).getByText(/close this page/i)).toBeVisible();
});
```

- [ ] **Step 6: Run it and watch it fail**

Run: `npx vitest run "app/upload/[token]/review"`
Expected: FAIL, module not found.

- [ ] **Step 7: Write the review page**

`export const dynamic = "force-dynamic"`, `robots: { index: false, follow: false }`, `if (!TOKEN_JOURNEY_STEPPED) notFound();`, the same token resolution and rail construction as the other step pages with `here: "ai_review"`, then:

1. `<JourneyRail />`
2. `<ParseProgressList token={token} nextHref={stepPathFor("questions", token, { stepped: true })!} />`
3. `<StatementUploadForm ownership={{ kind: "token", token }} />` as the re-upload control
4. The "you can close this page and come back on your link" reassurance, as body copy rather than a footnote

```tsx
/*
  ⛔ THE RE-UPLOAD IS A NEW FILE, NEVER A RETRY. This repository holds a
  deliberate rule that a failed parse is never re-run: re-sending is a fresh,
  irreversible disclosure of a customer's document to a third-party processor,
  and a password-protected PDF fails identically every time. What this control
  does is open a NEW batch with a NEW file, exactly as the bank step does, which
  is why it is the same form and not a button beside the failed row.

  ⛔ THE "CLOSE THIS PAGE" LINE IS LOAD-BEARING COPY, NOT REASSURANCE FILLER.
  The decision not to email a subbie when their parse finishes (spec, "Decisions
  taken") is only defensible because this page tells them plainly that leaving is
  safe and that their link brings them back to the same place.
*/
```

- [ ] **Step 8: Point the bank step at the review step**

In `app/upload/[token]/bank/page.tsx`, the onward button becomes `stepPathFor("ai_review", token, { stepped: TOKEN_JOURNEY_STEPPED })`, falling back to its current destination when that returns null. Add a test for both worlds.

- [ ] **Step 9: Run everything touched, typecheck, lint, commit**

```bash
npm test -- "app/upload" components/upload && npm run typecheck && ./node_modules/.bin/biome check . && npm run check:no-em-dash
/usr/bin/git -C "$PWD" add "app/upload" components/upload
/usr/bin/git -C "$PWD" commit -m "feat(upload): promote the AI review from a panel into a step with its own Next"
```

---

### Task 7: The right documents on the right step, grouped and legible

**Files:**
- Create: `components/upload/DocumentFamilyGroup.tsx` + test: a collapsible group with a count and a per-file state
- Modify: `components/upload/ParseProgressList.tsx` + test: group by family, per-file spinner and tick
- Modify: `lib/upload/parse-progress.ts` + test: carry each file's family so the client can group without guessing
- Modify: `app/upload/[token]/bank/page.tsx` + test: no CIS section here
- Modify: `app/upload/[token]/questions/page.tsx` + test: no upload form here

**Interfaces:**
- Consumes: `CustomerFileView.reason` and `ParseFailureReason` from the partial-categorisation plan, which ships first.
- Produces: `CustomerFileView` gains `family: "cis" | "bank" | "credit_card"`; `<DocumentFamilyGroup title count defaultOpen>`.

**All five parts of this task come from Gabriel's staging test on 15 Sep 2026.** Each is quoted with its symptom so the reason survives the implementation.

**⛔ `family` is a presentation grouping and carries no new information across the privacy boundary.** The batch already knows each file's `sourceType`, and the CIS arrivals already cross as their own `cis` field. This only makes the grouping explicit rather than leaving the client to infer it. No path, no recon code, no figure.

- [ ] **Step 1: Take the CIS statements off the bank step**

*"On the Bank documents page, please hide the CIS statements that were sent in the previous step."*

`ParseProgressList` renders `progress.cis` on every page that mounts it. On `/upload/[token]/bank` that repeats a list the subbie completed on the step before, above the form they are trying to use. Add a `showCis` prop, default `true`, and pass `showCis={false}` from the bank page only.

Not removed from the component and not removed from the payload: the same list is wanted on the review and questions steps, where the subbie is looking at everything we hold.

Test: the bank page renders no CIS filename; the review page renders it.

- [ ] **Step 2: Carry each file's family**

Add to `CustomerFileView`:

```ts
  /**
   * Which document family this file belongs to, for grouping only.
   *
   * The batch already records `sourceType` per file at upload, so this asserts
   * nothing new. It exists so the screen can group without inferring a family
   * from a filename, which would be wrong the first time someone calls a bank
   * statement "card-jan.pdf".
   */
  family: "bank" | "credit_card";
```

`buildParseProgress` reads it from the same per-file metadata the batch already holds. If `files` does not currently carry `sourceType`, widen its parameter type to `readonly { name?: string; sourceType?: StatementSourceType }[]` and default a missing value to `"bank"`, which is what every pre-card row is.

- [ ] **Step 3: Write the failing test for the collapsible group**

```tsx
it("starts open and can be collapsed", async () => {
  render(<DocumentFamilyGroup title="Bank statements" count={6}>{children}</DocumentFamilyGroup>);
  expect(screen.getByText("jan.pdf")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /bank statements/i }));
  expect(screen.queryByText("jan.pdf")).toBeNull();
});

it("shows how many files it holds, so a collapsed group still says something", () => {
  render(<DocumentFamilyGroup title="Bank statements" count={6}>{children}</DocumentFamilyGroup>);
  expect(screen.getByRole("button", { name: /bank statements/i })).toHaveTextContent("6");
});
```

- [ ] **Step 4: Build the group and use it**

*"Please also make each document type collapsible, such as bank statements and credit card statements, so users do not need to scroll too much."*

A `<details>`/`<summary>` pair or a Base UI disclosure, whichever matches the existing components. Header carries the family's title and its file count. Group `ParseProgressList` into up to three: CIS statements, Bank statements, Credit card statements. A family with no files renders no group at all rather than an empty one.

⚠️ **Default open, not closed.** The point of the step is to show the subbie their documents being read. Collapsing is a relief valve for a long list, not the resting state.

- [ ] **Step 5: Write the failing test for the per-file state**

```tsx
it("shows a spinner beside a file still being read", async () => {
  progress({ files: [{ name: "jan.pdf", state: "waiting", reason: null, family: "bank" }] });
  render(<ParseProgressList token="tok" />);
  expect(await screen.findByLabelText(/reading jan.pdf/i)).toBeVisible();
});

it("shows a tick beside a file that has been read", async () => {
  progress({ files: [{ name: "jan.pdf", state: "read", reason: null, family: "bank" }] });
  render(<ParseProgressList token="tok" />);
  expect(await screen.findByLabelText(/jan.pdf has been read/i)).toBeVisible();
});

it("shows neither on a file that could not be used", async () => {
  progress({ files: [{ name: "jan.pdf", state: "unreadable", reason: "figures_missing", family: "credit_card" }] });
  render(<ParseProgressList token="tok" />);
  expect(screen.queryByLabelText(/reading jan.pdf/i)).toBeNull();
});
```

- [ ] **Step 6: Add the spinner and the tick**

*"There should be a small loading animation next to each file being analyzed by AI. Once it has been analyzed, a checkmark or something similar can be shown."*

Per-file state marks, one per `CustomerFileState`:

| State | Mark |
| --- | --- |
| `waiting` | an animated spinner, `aria-label="Reading <name>"` |
| `read` | a tick, `aria-label="<name> has been read"` |
| `unreadable` | a warning mark plus the mapped sentence |
| `missing` | a warning mark plus the existing copy |

Use a CSS-animated SVG or a bordered `animate-spin` div in the Tailwind idiom this repo already uses. Do not add a dependency for it.

⚠️ **`prefers-reduced-motion` must stop the animation.** Tailwind's `motion-reduce:animate-none` is the existing convention; grep for it before inventing another.

⛔ **The spinner is per FILE and the reading is per file, so this claims nothing the pipeline cannot support.** Do not add a percentage or a progress fraction inside a file: `parse-progress.ts`'s header forbids it, and there is no fraction to report.

- [ ] **Step 7: Take the upload form off the questions step**

*"I should not be able to add documents at this stage. Right now, it has the same upload form as the Bank documents step."*

Remove the statement upload form from `app/upload/[token]/questions/page.tsx`. The document list stays, so the subbie can still see what we hold, and the re-upload door stays on the review step where a failure is actually reported.

Test: the questions page renders no file input, and still renders the document names.

- [ ] **Step 8: Run everything touched, typecheck, lint, commit**

```bash
npm test -- lib/upload components/upload "app/upload" && npm run typecheck && ./node_modules/.bin/biome check . && npm run check:no-em-dash
/usr/bin/git -C "$PWD" add lib/upload components/upload "app/upload"
/usr/bin/git -C "$PWD" commit -m "feat(upload): group documents by family, show per-file progress, and put each list on the right step"
```

---

### Task 8: The navigation rules

**Files:**
- Create: `lib/journey/step-guard.ts`, `lib/journey/step-guard.test.ts`
- Modify: `app/upload/[token]/cis/page.tsx`, `app/upload/[token]/bank/page.tsx`, `app/upload/[token]/review/page.tsx`, `app/upload/[token]/questions/page.tsx` and their tests

**Interfaces:**
- Consumes: `positionFromArtifacts`, `stepPathFor` (Tasks 1 and 3).
- Produces: `redirectTargetForStep(here: JourneyStation, position: JourneyStation, token: string): string | null`: the path to send this request to, or null to serve the page.

**The rule, from the spec.** A request for a step **ahead** of the position redirects to the actual step. A request for a step **behind** it is served: adding another statement later is legitimate, and the rail already treats a skipped step as recoverable.

**⛔ The trap.** `/upload/[token]/questions` 404s while `EXPENSE_TAXONOMY_SIGNED_OFF` is false and again when nothing has been derived to ask. `navFor` already withholds the rail's link for exactly this reason. A redirect that lands on a 404 is worse than no redirect: the subbie was on a page that worked. So the guard **never redirects forward into `questions`** unless the position is `questions` or later, which is the same predicate `navFor` uses, and a station with no path is served rather than redirected.

- [ ] **Step 1: Write the failing test**

Create `lib/journey/step-guard.test.ts`:

```ts
describe("redirectTargetForStep", () => {
  it("serves a step the subbie is standing on", () => {
    expect(redirectTargetForStep("bank_documents", "bank_documents", "tok")).toBeNull();
  });

  it("serves a step BEHIND the position, because going back is legitimate", () => {
    expect(redirectTargetForStep("cis_documents", "questions", "tok")).toBeNull();
    expect(redirectTargetForStep("bank_documents", "ai_review", "tok")).toBeNull();
  });

  it("redirects a step AHEAD of the position to the actual step", () => {
    expect(redirectTargetForStep("questions", "bank_documents", "tok")).toBe(
      "/upload/tok/bank",
    );
    expect(redirectTargetForStep("ai_review", "cis_documents", "tok")).toBe(
      "/upload/tok/cis",
    );
  });

  it("serves rather than redirects when the position has no page of its own", () => {
    // `form` is Stage 4's route. Redirecting to nowhere would be a 404 for a
    // subbie whose case is further along than any page we have built.
    expect(redirectTargetForStep("questions", "form", "tok")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/journey/step-guard.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the guard**

```ts
/**
 * Where a request for one step should actually go.
 *
 * AHEAD REDIRECTS, BEHIND IS SERVED. Running ahead means asking for a screen
 * whose inputs do not exist yet, which is at best an empty page and at worst a
 * 404. Falling behind is ordinary and wanted: sending another statement a week
 * later is the single most common thing a returning subbie does.
 *
 * ⛔ RETURNS NULL RATHER THAN A BEST GUESS whenever the position has no page.
 * A redirect into a route that does not exist is strictly worse than serving a
 * page that works, because the subbie was already somewhere valid.
 *
 * PURE, and separate from the pages, so the rule is tested once rather than
 * four times.
 */
export function redirectTargetForStep(
  here: JourneyStation,
  position: JourneyStation,
  token: string,
): string | null {
  const hereIndex = JOURNEY_STATIONS.indexOf(here);
  const positionIndex = JOURNEY_STATIONS.indexOf(position);
  if (hereIndex <= positionIndex) return null;
  return stepPathFor(position, token, { stepped: true });
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/journey/step-guard.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Apply it to the four step pages**

In each page, after the artefact read and before the render, when `TOKEN_JOURNEY_STEPPED` is on and `artifacts` is non-null:

```tsx
  const target = redirectTargetForStep(
    "bank_documents", // the station this page IS
    positionFromArtifacts(artifacts),
    token,
  );
  if (target) redirect(target);
```

⚠️ Each page passes its **own** station. Getting this wrong produces a redirect loop, so add a test per page that a request from behind is served and a request from ahead is redirected.

⚠️ `redirect()` throws `NEXT_REDIRECT`. Keep it outside any `try`/`catch`.

- [ ] **Step 6: Add the loop test**

Add one test asserting that a page never redirects to itself, for every station with a path:

```ts
it("never redirects a step to itself, at any position", () => {
  for (const here of JOURNEY_STATIONS) {
    for (const position of JOURNEY_STATIONS) {
      const target = redirectTargetForStep(here, position, "tok");
      expect(target).not.toBe(stepPathFor(here, "tok", { stepped: true }));
    }
  }
});
```

- [ ] **Step 7: Run everything, typecheck, lint, commit**

```bash
npm test -- lib/journey "app/upload" && npm run typecheck && ./node_modules/.bin/biome check .
/usr/bin/git -C "$PWD" add lib/journey "app/upload"
/usr/bin/git -C "$PWD" commit -m "feat(journey): redirect a step ahead of the subbie's position, serve one behind it"
```

---

### Task 9: Documentation

**Files:**
- Modify: `CLAUDE.md`, `.claude/rules/document-intake.md`, `.claude/rules/calculator.md`

Every claim below is one this branch makes false. Each is written as the repository's **Trap → why it silently breaks → do instead** shape where it is a trap, and as a plain correction where it is a status claim.

- [ ] **Step 1: Correct the route-shape claims**

These sentences are now wrong and each is load-bearing somewhere:

- `.claude/rules/calculator.md`: "two document pages, not one: CIS on `/upload/[token]` and bank statements on `/upload/[token]/bank`". With the flag on there are four pages and `/upload/[token]` is a redirector. State both worlds and name the flag.
- `.claude/rules/document-intake.md`, "Statement parsing — stage detail": the same two-pages sentence, repeated.
- `.claude/rules/document-intake.md`: "Token door (identity-bearing) — the standalone tokenised page at `app/upload/[token]/page.tsx`". That page renders no form at all when the flag is on.
- `CLAUDE.md`, Document Intake: "the tokenised journey's in-flow `"cis"` form on `/upload/[token]`".

- [ ] **Step 2: Add the traps this stage creates**

To `.claude/rules/document-intake.md`:

> - **Reading `hasArtifact("cis_documents")` as "has this subbie dealt with the CIS step?"**: since 15 Sep 2026 there are two ways past that station and `hasArtifact` only knows one. `cis_skipped_at` records a subbie who told us they have no CIS statements, and it deliberately does NOT satisfy `hasArtifact`, because that predicate drives the rail's `done` versus `passed_without_sending` and a skip rendered as `done` claims we hold documents that do not exist. `stationPassed` is the wider predicate and the one `positionFromArtifacts` uses. **Do instead:** ask `stationPassed` when you mean "are they past it" and `hasArtifact` when you mean "do we hold it", and never add `cis_skipped_at` to the two arrival markers.
>
> - **Passing a handler to `CisStatementUploadForm` from a Server Component to get its skip button**: the `onSkip` prop is real and renders "I'll do this later", which makes it look like the intended door. It is not reachable from any `/upload/[token]` page: those are Server Components, and any function prop throws at render as the masked React error #441, which neither `tsc` nor the jsdom suite can see because the tests render the form directly rather than across an RSC boundary. **Do instead:** mount `components/upload/CisSkipButton.tsx`, which is a Client Component and owns its own handler.

To `CLAUDE.md`'s corrections list, since it bites while reading docs rather than while editing one file:

> - **Quoting the tokenised journey's route shape without checking `TOKEN_JOURNEY_STEPPED`**: there are two shapes in the tree at once, deliberately, and which one is live is per environment. Off: `/upload/[token]` is the CIS page and `/cis` and `/review` 404. On: `/upload/[token]` is a redirector to the step the artefacts imply, and there are four step pages. Every doc sentence naming a `/upload` path is true in only one of the two worlds. **Do instead:** read `config/token-journey.ts` and the `wrangler.jsonc` blocks before quoting a path, and say which world you mean.

- [ ] **Step 3: Record the flag in the pipeline flag table**

Add a row to `CLAUDE.md`'s flag-state table: `TOKEN_JOURNEY_STEPPED`, off in code, and its actual state in staging and production at the time of writing. Do not guess: read `wrangler.jsonc`.

- [ ] **Step 4: Commit**

```bash
npm run check:no-em-dash
/usr/bin/git -C "$PWD" add CLAUDE.md .claude/rules
/usr/bin/git -C "$PWD" commit -m "docs(journey): record the stepped route shape and the CIS skip"
```

---

## Verification that the stage achieved its goal

Run all of these before opening the PR.

1. **The flag is genuinely dark.** With `TOKEN_JOURNEY_STEPPED` unset, `git diff origin/develop -- "app/upload/[token]/page.tsx"` must show no behavioural change a user could observe: the CIS page still renders, `/cis` and `/review` 404, the rail links exactly where it did. The page suites prove this, but read the diff too.
2. **Position survives a skip and a return.** With the flag on: skip CIS, close the tab, open `/upload/<token>` again, and land on `/bank` rather than back on `/cis`.
3. **The rail does not lie about the skip.** On that same case the CIS station reads `passed_without_sending` and its caption does not claim we hold anything.
4. **Ahead redirects, behind serves.** With no statements uploaded, `/upload/<token>/questions` redirects to `/upload/<token>/cis`. With questions answered, `/upload/<token>/cis` serves.
5. **Each list is on the right step.** `/bank` shows no CIS statements, `/review` and `/questions` show all three families, and `/questions` offers no file input.
6. **Next waits.** On `/review` with categorisation `running`, Next is disabled; once proposals exist it becomes a link to `/questions`.
7. **The wait is legible.** With one file read and one still going, `/review` shows a tick beside the first and a spinner beside the second, both families are collapsible, and the animation stops under `prefers-reduced-motion`.
8. **Full gauntlet.** `npm test`, `npm run typecheck`, `./node_modules/.bin/biome check .`, `npm run check:no-em-dash`, `npm run build`. Judge the test run by `numFailedTestSuites` via `--reporter=json`, not by the printed pass count.
9. **The migration is NOT applied from this branch.** Confirm with `mcp__supabase__list_migrations` that `20260915150000` is absent from quibo-test before merging, and present after the `develop` deploy.
