# Journey Rail Accuracy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the tokenised upload page into a CIS step and a bank step so the six-station journey rail is literally true, and make the rail navigable so a subbie who is further along can get back to where they were.

**Architecture:** The rail's model (`lib/journey/stations.ts`) stays artefact-driven and gains an optional, fully serialisable navigation descriptor per station. On a tokenised page a station is a plain path, because the token is already in the URL. On the calculator it is a POST to the existing `/upload/resume`, which resolves the token server-side and answers 303 with it in the `Location` header, so the credential never enters JavaScript. `/upload/[token]` sheds its bank form to a new `/upload/[token]/bank`, and the calculator's own upload steps redirect into the tokenised journey whenever a live token exists.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest + Testing Library (jsdom), Tailwind v4 (CSS-first), shadcn/ui `base-nova` on Base UI.

**Spec:** `docs/superpowers/specs/2026-09-14-journey-rail-accuracy-design.md`

## Global Constraints

- **British English** in all prose, copy, comments, commit messages and our own identifiers: `organise`, `categorise`, `normalise`, `-our`, `analyse`, `licence` (noun), `cancelled`. Never respell a name we do not own.
- **No em dashes (`—`) in copy.** `npm run check:no-em-dash` is its own CI step and fails the build. Scope is strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. Comments may keep theirs. En dashes (`–`) are untouched and legitimate in ranges.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Work on `docs/journey-rail-accuracy` (already checked out in this worktree) or a branch off `develop`.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **`git` in this worktree must be invoked as `/usr/bin/git`** with an explicit `-C <absolute worktree path>`. The RTK hook rewrites a bare `git` to `rtk git`, which the worktree guard refuses. `gh` is unaffected.
- **Run `npm ci` in this worktree before the first test run.** A worktree has no `node_modules`, and `typecheck`/`lint` report false errors until it does.
- **Never pass a function prop from a Server Component to a Client Component.** `test/no-function-props-from-server-components.test.ts` guards it, but the real failure is at render: "Event handlers cannot be passed to Client Component props" reaches the browser as masked React error #441 and a 500. A no-op arrow counts. This is why every new rail field must be plain data.
- **Never use `<Link>` or `router.push` to reach a `/upload` path.** Those paths are credentials (`CONSENT.CREDENTIAL_ROUTE_PREFIXES`), and only a document navigation discards a resident `fbevents.js`. Use a plain `<a>`, a form POST, or `window.location`.
- **Apostrophes:** `components/calculator/steps/DoneStep.tsx` uses literal `’`; most other files use `&apos;`. Match the file you are editing. `test/jsx-entity-whitespace.test.ts` guards the spacing around entities.

## File Structure

**Created**

| Path | Responsibility |
| --- | --- |
| `app/upload/[token]/bank/page.tsx` | The bank documents station: rail, parse progress, `StatementUploadForm`. No onward control. |
| `app/upload/[token]/bank/page.test.tsx` | Four token statuses, rail presence, CIS form absence. |
| `components/calculator/UploadStepGate.tsx` | Probes for a live token and redirects the calculator's own upload steps into the tokenised journey, or renders the session door when there is none. |
| `components/calculator/UploadStepGate.test.tsx` | Probe states: redirecting, session door, in-flight. |

**Modified**

| Path | Change |
| --- | --- |
| `lib/journey/stations.ts` | `JourneyStationNav`, `JourneyResumeTarget`, `JourneyNavSource`, `STATION_PAGES`, `navFor`; `journeyStationsFrom` gains an optional `nav` option and sets `nav` per station. |
| `components/journey/JourneyRail.tsx` | Renders a station label as an anchor or a form POST when it carries `nav`. |
| `components/journey/JourneyRailClient.tsx` | Reads `hasToken` from the progress response and passes a `resume` nav source. |
| `app/api/case/progress/route.ts` | Returns `hasToken: boolean` alongside `presence`. |
| `app/upload/resume/route.ts` | `to` allow-list gains `bank`. |
| `app/upload/[token]/page.tsx` | CIS only; page position; href nav; continue control; copy. |
| `app/upload/[token]/questions/page.tsx` | Page position; href nav. |
| `components/Calculator.tsx` | The `cis`/`upload` render blocks move inside `UploadStepGate`. |
| `components/cis-documents/CisStatementUploadForm.tsx` | The "just below" acknowledgement copy. |
| Existing tests | `lib/journey/stations.test.ts`, `components/journey/JourneyRail.test.tsx`, `components/journey/JourneyRailClient.test.tsx`, `app/upload/[token]/page.test.tsx`, `app/upload/resume/route.test.ts`, `app/api/case/progress/route.test.ts`, `components/Calculator.test.tsx`. |

**Deliberately NOT modified.** `journeyStationsFrom` has two other callers the spec did not name: `app/estimate/[token]/page.tsx` and `app/dashboard/questions/page.tsx`. The new `nav` option is optional and defaults to no links, so both keep their current behaviour with no edit. Leave them alone. Adding document links to the estimate page is a product decision, not a bug fix, and the dashboard has its own routes and its own flag.

---

### Task 1: `/upload/resume` learns the bank destination

The rail and the new page both need a third destination. Doing this first means every later task can point at it.

**Files:**
- Modify: `app/upload/resume/route.ts`
- Test: `app/upload/resume/route.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `POST /upload/resume` accepts `to` values `"page" | "bank" | "questions"`; anything else falls back to `"page"`. Destinations are `/upload/<token>`, `/upload/<token>/bank`, `/upload/<token>/questions`.

- [ ] **Step 1: Write the failing tests**

Add to `app/upload/resume/route.test.ts`, inside the existing top-level `describe`. Match the mocking already in that file; only the two cases below are new.

```ts
it("sends to=bank to the bank statements page", async () => {
  const body = new FormData();
  body.set("leadId", LEAD_ID);
  body.set("to", "bank");
  const response = await POST(
    new Request("https://quibo.co.uk/upload/resume", {
      method: "POST",
      body,
    }),
  );
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toContain("/upload/tok-1/bank");
});

// An ALLOW-LIST, not a pass-through. A client-supplied destination would be an
// open redirect, so anything unrecognised must land on the default page rather
// than anywhere it asked for.
it("falls back to the upload page for an unrecognised destination", async () => {
  const body = new FormData();
  body.set("leadId", LEAD_ID);
  body.set("to", "https://evil.example/steal");
  const response = await POST(
    new Request("https://quibo.co.uk/upload/resume", {
      method: "POST",
      body,
    }),
  );
  expect(response.status).toBe(303);
  const location = response.headers.get("location") ?? "";
  expect(location).toContain("/upload/tok-1");
  expect(location).not.toContain("evil.example");
  expect(location).not.toContain("/bank");
});
```

If `LEAD_ID` is not already a constant in that file, read the value the existing tests pass for `leadId` and use it verbatim.

- [ ] **Step 2: Run the tests to verify they fail**

```
npx vitest run app/upload/resume/route.test.ts
```

Expected: FAIL. The `to=bank` case redirects to `/upload/tok-1` without `/bank`, because the current code only recognises `questions`.

- [ ] **Step 3: Widen the allow-list**

In `app/upload/resume/route.ts`, replace:

```ts
  const to = form?.get("to") === "questions" ? "questions" : "page";
```

with:

```ts
  // AN ALLOW-LIST, NEVER THE RAW VALUE. The destination below is built from
  // these three literals alone, so no client-supplied string can become an open
  // redirect. `bank` joined them on 14 Sep 2026 when the tokenised upload page
  // split into a CIS step and a bank step; it must stay in step with
  // `JourneyResumeTarget` in lib/journey/stations.ts, which is what the rail
  // sends.
  const raw = form?.get("to");
  const to =
    raw === "questions" ? "questions" : raw === "bank" ? "bank" : "page";
```

and replace:

```ts
  const path =
    to === "questions"
      ? `/upload/${encodeURIComponent(token)}/questions`
      : `/upload/${encodeURIComponent(token)}`;
```

with:

```ts
  const base = `/upload/${encodeURIComponent(token)}`;
  const path =
    to === "questions"
      ? `${base}/questions`
      : to === "bank"
        ? `${base}/bank`
        : base;
```

- [ ] **Step 4: Run the tests to verify they pass**

```
npx vitest run app/upload/resume/route.test.ts
```

Expected: PASS, including every pre-existing case in the file.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C "$PWD" add app/upload/resume/route.ts app/upload/resume/route.test.ts
/usr/bin/git -C "$PWD" commit -m "feat(upload): let the resume redirect reach the bank statements page"
```

---

### Task 2: The rail model learns where its stations live

Pure module, no rendering. Everything downstream reads these types.

**Files:**
- Modify: `lib/journey/stations.ts`
- Test: `lib/journey/stations.test.ts`

**Interfaces:**
- Consumes: the `to` vocabulary from Task 1.
- Produces:
  - `type JourneyResumeTarget = "page" | "bank" | "questions"`
  - `type JourneyStationNav = { kind: "href"; href: string } | { kind: "resume"; to: JourneyResumeTarget; leadId: string }`
  - `type JourneyNavSource = { kind: "token"; token: string; here: JourneyStation } | { kind: "resume"; leadId: string }`
  - `JourneyRailModel` gains `nav?: JourneyStationNav`
  - `journeyStationsFrom(knowledge, position, { formReachable, nav? })`

- [ ] **Step 1: Write the failing tests**

Append a new `describe` block to `lib/journey/stations.test.ts`. It uses the file's existing `known()` helper and `OPEN` constant.

```ts
describe("journeyStationsFrom — navigation", () => {
  const navOf = (
    rail: ReturnType<typeof journeyStationsFrom>,
    station: string,
  ) => rail?.find((s) => s.station === station)?.nav;

  // The default is what every surface that passes no source gets, including
  // app/estimate/[token] and app/dashboard/questions. Silence, not links.
  it("gives no station a destination when no source is passed", () => {
    const rail = journeyStationsFrom(known(), "questions", OPEN);
    for (const entry of rail ?? []) expect(entry.nav).toBeUndefined();
  });

  it("links the three stations that have a page of their own", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok 1", here: "cis_documents" },
    });
    expect(navOf(rail, "bank_documents")).toEqual({
      kind: "href",
      href: "/upload/tok%201/bank",
    });
    expect(navOf(rail, "questions")).toEqual({
      kind: "href",
      href: "/upload/tok%201/questions",
    });
  });

  // A wait and a surface behind the dashboard: neither is a page the rail can
  // open, so neither may look like one.
  it("never links estimate, ai_review or form", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "estimate")).toBeUndefined();
    expect(navOf(rail, "ai_review")).toBeUndefined();
    expect(navOf(rail, "form")).toBeUndefined();
  });

  // Standing on a page, the station for that page is where you already are.
  it("does not link the station whose page is being drawn", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "bank_documents" },
    });
    expect(navOf(rail, "bank_documents")).toBeUndefined();
    expect(navOf(rail, "cis_documents")).toEqual({
      kind: "href",
      href: "/upload/tok-1",
    });
  });

  // ⚠️ THE ONE THAT PREVENTS A LINK INTO A 404. /upload/[token]/questions 404s
  // while EXPENSE_TAXONOMY_SIGNED_OFF is false and while nothing has been
  // derived to ask. A rail that opens a 404 is worse than a rail that opens
  // nothing.
  it("withholds the questions link until the position reaches it", () => {
    const rail = journeyStationsFrom(known(), "cis_documents", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "questions")).toBeUndefined();
  });

  // The calculator holds no token and must never be given one, so its stations
  // describe a POST rather than a path.
  it("describes a resume POST when the source holds only a lead id", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "resume", leadId: "lead-1" },
    });
    expect(navOf(rail, "cis_documents")).toEqual({
      kind: "resume",
      to: "page",
      leadId: "lead-1",
    });
    expect(navOf(rail, "bank_documents")).toEqual({
      kind: "resume",
      to: "bank",
      leadId: "lead-1",
    });
    expect(navOf(rail, "questions")).toEqual({
      kind: "resume",
      to: "questions",
      leadId: "lead-1",
    });
  });

  // No token may appear anywhere in a resume descriptor: that is the whole
  // reason the two shapes differ.
  it("puts no token in a resume descriptor", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "resume", leadId: "lead-1" },
    });
    expect(JSON.stringify(rail)).not.toContain("/upload/");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```
npx vitest run lib/journey/stations.test.ts
```

Expected: FAIL, with type errors on the `nav` option and `undefined` from `navOf`.

- [ ] **Step 3: Add the types and the resolver**

In `lib/journey/stations.ts`, add after the `JourneyStationState` type:

```ts
/**
 * The `to` vocabulary of app/upload/resume/route.ts.
 *
 * ⚠️ KEEP THE TWO IN STEP. That route builds its destination from an allow-list
 * of exactly these literals, so a value added here without being added there
 * silently redirects to the upload page instead of failing.
 */
export type JourneyResumeTarget = "page" | "bank" | "questions";

/**
 * How a station is opened, when it can be opened at all.
 *
 * TWO SHAPES, BECAUSE THE TOKEN IS A CREDENTIAL. On a tokenised page the token
 * is already in the URL, so a station is a plain path and an anchor costs
 * nothing. On the calculator the token is deliberately absent from
 * sessionStorage, from component state and from every URL, so a station can
 * only describe a POST to /upload/resume, which resolves it server-side and
 * answers 303 with it in the Location header.
 *
 * ⛔ BOTH SHAPES ARE PLAIN DATA, AND THAT IS LOAD-BEARING. JourneyRail is
 * rendered by Server Components; a handler here would throw at render as the
 * masked React error #441, which neither tsc nor the jsdom suite can see.
 */
export type JourneyStationNav =
  | { kind: "href"; href: string }
  | { kind: "resume"; to: JourneyResumeTarget; leadId: string };

/**
 * Where the rail is being drawn, and therefore what it may link to.
 *
 * `here` is the station whose own page is being drawn, so the rail does not
 * offer a link to the page the reader is already on.
 */
export type JourneyNavSource =
  | { kind: "token"; token: string; here: JourneyStation }
  | { kind: "resume"; leadId: string };
```

Add `nav` to `JourneyRailModel`, after `artifactPresent`:

```ts
  /**
   * How to open this station, when it has a page and the reader may go there.
   *
   * Absent on most stations and on every surface that passes no nav source, so
   * a rail stays a read-only indicator unless a caller opts in.
   */
  nav?: JourneyStationNav;
```

Add above `journeyStationsFrom`:

```ts
/**
 * The three stations with a page of their own, and how to reach each.
 *
 * `estimate`, `ai_review` and `form` are absent DELIBERATELY, and each for its
 * own reason: the estimate is where the subbie already is, `ai_review` is a
 * wait with nothing to open, and the form lives behind the dashboard and
 * payment. A station missing from this map is never linked.
 */
const STATION_PAGES: Partial<
  Record<
    JourneyStation,
    { to: JourneyResumeTarget; path: (token: string) => string }
  >
> = {
  cis_documents: {
    to: "page",
    path: (token) => `/upload/${encodeURIComponent(token)}`,
  },
  bank_documents: {
    to: "bank",
    path: (token) => `/upload/${encodeURIComponent(token)}/bank`,
  },
  questions: {
    to: "questions",
    path: (token) => `/upload/${encodeURIComponent(token)}/questions`,
  },
};

/**
 * How to open one station, or undefined when it must not be offered.
 *
 * ⚠️ THE `questions` GUARD IS NOT COSMETIC. /upload/[token]/questions 404s
 * while EXPENSE_TAXONOMY_SIGNED_OFF is false, and again while nothing has been
 * derived to ask, so linking it from a rail whose position has not reached it
 * sends a subbie into a 404 from the one surface that is meant to reassure
 * them. Withhold the link instead: a station with no link still shows its
 * label and its state.
 */
function navFor(
  station: JourneyStation,
  position: JourneyStation,
  source: JourneyNavSource | undefined,
): JourneyStationNav | undefined {
  if (!source) return undefined;
  const page = STATION_PAGES[station];
  if (!page) return undefined;
  if (
    station === "questions" &&
    JOURNEY_STATIONS.indexOf(position) < JOURNEY_STATIONS.indexOf("questions")
  ) {
    return undefined;
  }
  if (source.kind === "resume") {
    return { kind: "resume", to: page.to, leadId: source.leadId };
  }
  // No self-link: this is the page being drawn.
  if (source.here === station) return undefined;
  return { kind: "href", href: page.path(source.token) };
}
```

Widen the signature and the map in `journeyStationsFrom`:

```ts
export function journeyStationsFrom(
  knowledge: JourneyKnowledge,
  position: JourneyStation | null,
  options: { formReachable: boolean; nav?: JourneyNavSource },
): JourneyRailModel[] | null {
```

and inside the returned object literal, after `artifactPresent`:

```ts
    // `position` is non-null past the guard above, so the questions gate has a
    // real position to compare against.
    nav: navFor(station, position, options.nav),
```

- [ ] **Step 4: Run the tests to verify they pass**

```
npx vitest run lib/journey/stations.test.ts
```

Expected: PASS, including every pre-existing case.

- [ ] **Step 5: Typecheck, then commit**

```
npx tsc --noEmit
```

Expected: clean. The new option is optional, so the four existing callers still compile.

```bash
/usr/bin/git -C "$PWD" add lib/journey/stations.ts lib/journey/stations.test.ts
/usr/bin/git -C "$PWD" commit -m "feat(journey): give rail stations an optional, serialisable destination"
```

---

### Task 3: The rail renders its destinations

**Files:**
- Modify: `components/journey/JourneyRail.tsx`
- Test: `components/journey/JourneyRail.test.tsx`

**Interfaces:**
- Consumes: `JourneyStationNav` from Task 2.
- Produces: a station with `nav.kind === "href"` renders an `<a href>`; a station with `nav.kind === "resume"` renders `<form action="/upload/resume" method="post">` carrying hidden `leadId` and `to` and a submit button. Stations without `nav` render a plain `<span>`, exactly as today.

- [ ] **Step 1: Write the failing tests**

Append to `components/journey/JourneyRail.test.tsx`:

```ts
describe("JourneyRail — navigable stations", () => {
  // A plain anchor, never a Link: /upload paths are credentials
  // (CONSENT.CREDENTIAL_ROUTE_PREFIXES) and only a document navigation drops a
  // resident fbevents.js.
  it("renders an href station as a plain anchor", () => {
    const rail = RAIL.map((entry) =>
      entry.station === "bank_documents"
        ? {
            ...entry,
            nav: { kind: "href" as const, href: "/upload/tok-1/bank" },
          }
        : entry,
    );
    const { container } = render(<JourneyRail stations={rail} />);
    const link = container.querySelector('a[href="/upload/tok-1/bank"]');
    expect(link).toBeTruthy();
    expect(link?.textContent).toContain("Bank documents");
  });

  // A real form POST, not a fetch: /upload/resume answers 303 with the token in
  // the Location header, so only a browser document navigation can follow it
  // without the credential entering JavaScript.
  it("renders a resume station as a form POST carrying no token", () => {
    const rail = RAIL.map((entry) =>
      entry.station === "questions"
        ? {
            ...entry,
            nav: {
              kind: "resume" as const,
              to: "questions" as const,
              leadId: "lead-1",
            },
          }
        : entry,
    );
    const { container } = render(<JourneyRail stations={rail} />);
    const form = container.querySelector('form[action="/upload/resume"]');
    expect(form).toBeTruthy();
    expect(form?.getAttribute("method")?.toLowerCase()).toBe("post");
    expect(
      form?.querySelector('input[name="leadId"]')?.getAttribute("value"),
    ).toBe("lead-1");
    expect(form?.querySelector('input[name="to"]')?.getAttribute("value")).toBe(
      "questions",
    );
    expect(form?.querySelector('button[type="submit"]')?.textContent).toContain(
      "Questions",
    );
    // The whole point of the resume shape.
    expect(container.innerHTML).not.toContain("/upload/tok");
  });

  it("leaves a station with no destination as plain text", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```
npx vitest run components/journey/JourneyRail.test.tsx
```

Expected: FAIL on the first two cases; no anchor and no form are rendered.

- [ ] **Step 3: Render the two shapes**

In `components/journey/JourneyRail.tsx`, import the type and add a local component above `JourneyRail`:

```tsx
import type {
  JourneyRailModel,
  JourneyStationNav,
} from "@/lib/journey/stations";
```

```tsx
/**
 * A station label that can be opened, in the one shape its surface allows.
 *
 * ⛔ NEITHER SHAPE IS A `<Link>` OR A `router.push`. Every destination here is
 * under /upload, whose paths ARE credentials
 * (CONSENT.CREDENTIAL_ROUTE_PREFIXES): a soft navigation would carry a resident
 * fbevents.js onto one, which is exactly what
 * test/no-soft-nav-into-internal-routes.test.ts exists to prevent. An anchor
 * and a form POST are both document navigations.
 *
 * The resume shape is a REAL FORM POST rather than a fetch because
 * /upload/resume answers 303 with the token in the Location header: only the
 * browser can follow that without the token ever entering JavaScript. Same
 * shape as components/calculator/steps/DoneStep.tsx.
 */
function StationLabel({
  nav,
  label,
  className,
}: {
  nav: JourneyStationNav | undefined;
  label: string;
  className: string;
}) {
  if (!nav) return <span className={className}>{label}</span>;

  const interactive = cn(className, "underline underline-offset-2");

  if (nav.kind === "href") {
    return (
      <a href={nav.href} className={interactive}>
        {label}
      </a>
    );
  }

  return (
    <form action="/upload/resume" method="post">
      <input type="hidden" name="leadId" value={nav.leadId} />
      <input type="hidden" name="to" value={nav.to} />
      <button type="submit" className={cn(interactive, "text-left")}>
        {label}
      </button>
    </form>
  );
}
```

Then replace the label `<span>` inside the `map` with:

```tsx
            <StationLabel
              nav={entry.nav}
              label={entry.label}
              className={cn(
                "text-[11px] leading-tight sm:text-xs",
                entry.state === "current" && "font-semibold",
                entry.state !== "current" && "font-medium",
                entry.state === "upcoming"
                  ? "text-muted-foreground"
                  : "text-foreground",
              )}
            />
```

- [ ] **Step 4: Run the tests to verify they pass**

```
npx vitest run components/journey/JourneyRail.test.tsx
```

Expected: PASS, including the pre-existing `span:last-child` className assertions. Those still hold because the unnavigable fixture renders a `<span>` exactly as before.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C "$PWD" add components/journey/JourneyRail.tsx components/journey/JourneyRail.test.tsx
/usr/bin/git -C "$PWD" commit -m "feat(journey): render a rail station as a link or a resume post"
```

---

### Task 4: The bank documents page

**Files:**
- Create: `app/upload/[token]/bank/page.tsx`
- Create: `app/upload/[token]/bank/page.test.tsx`

**Interfaces:**
- Consumes: `journeyStationsFrom` with a `nav` source (Task 2), `furthestPosition`, `positionFromArtifacts`.
- Produces: the route `/upload/<token>/bank`, which Task 5's continue control points at.

- [ ] **Step 1: Write the failing test**

Create `app/upload/[token]/bank/page.test.tsx`. This mirrors `app/upload/[token]/page.test.tsx`; read that file first and keep the mocks identical in shape.

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as {
    cisDocumentsReceived: boolean;
    statementBatchCount: number;
    parsedStatementCount: number;
    answerCount: number;
    declarationCount: number;
  } | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/navigation", () => ({ notFound }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: () => <div data-testid="cis-form" />,
}));

import BankUploadPage from "./page";

async function renderPage() {
  const ui = await BankUploadPage({
    params: Promise.resolve({ token: "tok-1" }),
  });
  return render(ui);
}

beforeEach(() => {
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  state.status = "valid";
  notFound.mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/bank", () => {
  it("offers the bank statement form on a valid token", async () => {
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
    expect(screen.getByTestId("bank-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  // The station split is the whole point: this page is the bank stop, and the
  // CIS form belongs to the one before it.
  it("offers no CIS form", async () => {
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
  });

  // ⚠️ THE ONE THAT MATTERS MOST. Single use belongs to the CIS submission, not
  // the link. Most people reaching this page have already spent the CIS half,
  // and gating on `valid` would shut the door on exactly them.
  it("still offers the form once the CIS half has been used", async () => {
    state.status = "used";
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  it("offers nothing once the link has expired", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("shows the rail, and marks this page's own station current", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail).toBeTruthy();
    expect(
      rail?.querySelector('[aria-current="step"]')?.textContent,
    ).toContain("Bank documents");
  });

  // The station for the page you are on is not a link; the one before it is.
  it("links back to the CIS station and not to itself", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('a[href="/upload/tok-1"]')).toBeTruthy();
    expect(rail?.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });

  it("renders NO rail when the counts cannot be read", async () => {
    state.artefacts = null;
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  // No account behind this surface, so no figure and no promised turnaround.
  it("states no figure and no turnaround", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.textContent).not.toContain("£");
    expect(rail?.textContent).not.toMatch(/\b\d+\s*(working )?days?\b/i);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```
npx vitest run "app/upload/[token]/bank/page.test.tsx"
```

Expected: FAIL, unable to resolve `./page`.

- [ ] **Step 3: Create the page**

Create `app/upload/[token]/bank/page.tsx`:

```tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";

// Per-token live state (validity / expiry) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send us your bank statements | Quibo",
  description:
    "Securely send Quibo the bank and credit card statements behind your CIS refund.",
  // No public or shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The bank documents station of the tokenised journey.
 *
 * SPLIT OUT OF /upload/[token] ON 14 SEP 2026. That page carried both document
 * families at once while the rail modelled them as two stations, so the rail
 * was wrong about where a subbie stood and the CIS half ended with no route
 * onward. One page per station is what makes the rail literally true.
 *
 * ⚠️ NO ONWARD CONTROL, DELIBERATELY, and this is the asymmetry with the CIS
 * page. The next station is `ai_review`, which is a wait rather than a task,
 * and ParseProgressList below already surfaces the questions CTA at the moment
 * that becomes true. A second route onward would repeat the mistake the
 * footnote sign-in line made before NextStepsPanel replaced it.
 *
 * ⚠️ RENDERS FOR `used` AS WELL AS `valid`. Single use is a property of the CIS
 * submission, which carries UTR, NI number and date of birth and is claimed
 * atomically. Bank statements are explicitly repeatable, one batch per account,
 * and most people reaching this page have already spent the CIS half. Expiry is
 * what bounds this, and it closes both halves.
 *
 * This route needs no addition to CONSENT.CREDENTIAL_ROUTE_PREFIXES: that list
 * matches on the `/upload` prefix, so analytics suppression is inherited.
 */
export default async function BankUploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed token should look like a page that does not exist.
  if (result.status === "not_found") notFound();

  // Resolved through `findLeadForUnexpiredToken`, which deliberately ignores
  // `submitted_at`: the subbie most in need of the rail is the one whose CIS
  // half resolveToken already reports as `used`.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);
  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the calculator's rail already does.
  // Artefacts alone would leave the rail on `cis_documents` while the subbie
  // stands on the bank step; `furthestPosition` takes the later of the two, so
  // being here is enough to light this station and the rail still never walks
  // backwards.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("bank_documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          nav: { kind: "token", token, here: "bank_documents" },
        },
      )
    : null;

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow, anchored to the very top, behind the navbar. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure upload
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your bank statements
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Still your own private link. Add your bank statements, and your
            credit card statements if you use one for work, and we&apos;ll find
            what counts towards your refund.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {/* Gated exactly like the form below, and NOT on `valid` alone: the
            route behind it resolves the lead through
            `findLeadForUnexpiredToken`, which answers for a `used` token, and a
            subbie who has already sent their CIS documents is the likeliest
            person watching this. It renders nothing until it has something true
            to say, so it needs no second state check. */}
        {result.status !== "expired" && (
          <div className="mb-10">
            <ParseProgressList token={token} />
          </div>
        )}

        {result.status === "expired" ? (
          <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
            <h2 className="text-xl font-bold">This link has expired</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
              For your security, upload links only last a few days. Ask Quibo
              for a fresh one and we&apos;ll sort it.
            </p>
          </div>
        ) : (
          // ⛔ NO `onDone` / `onSkip`. This is a Server Component, and passing
          // ANY function to a Client Component prop throws at render as the
          // masked React error #441. A no-op arrow is still a function. The
          // form shows its own acknowledgement instead.
          <StatementUploadForm ownership={{ kind: "token", token }} />
        )}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>

      <Footer />
    </main>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

```
npx vitest run "app/upload/[token]/bank/page.test.tsx"
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C "$PWD" add "app/upload/[token]/bank"
/usr/bin/git -C "$PWD" commit -m "feat(upload): give bank statements their own station page"
```

---

### Task 5: `/upload/[token]` becomes the CIS step alone

**Files:**
- Modify: `app/upload/[token]/page.tsx`
- Modify: `components/cis-documents/CisStatementUploadForm.tsx`
- Test: `app/upload/[token]/page.test.tsx`

**Interfaces:**
- Consumes: the `/upload/<token>/bank` route from Task 4, the `nav` option from Task 2.
- Produces: nothing new for later tasks.

**Copy note.** The page `<h1>` stays "Send us your CIS documents". Do not change it to "Send us your CIS statements": the rail's own `cis_documents` caption begins with that exact sentence, and two nodes matching it would break `screen.getByText` in the existing rail tests with "found multiple elements". Only the standfirst changes.

- [ ] **Step 1: Write the failing tests**

In `app/upload/[token]/page.test.tsx`, replace the case `"offers CIS documents and bank statements on a valid token"` with:

```ts
  it("offers CIS documents and no longer the bank form", async () => {
    await renderPage();
    expect(screen.getByTestId("cis-form")).toBeTruthy();
    // Split out to /upload/[token]/bank on 14 Sep 2026 so the rail's two
    // document stations each have a page. Two families on one page was what
    // made the rail wrong and left the CIS half with no route onward.
    expect(screen.queryByTestId("bank-form")).toBeNull();
  });
```

Replace `"passes the TOKEN ownership proof, never a session one"` with:

```ts
  it("passes the TOKEN ownership proof, never a session one", async () => {
    await renderPage();
    expect(screen.getByTestId("cis-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });
```

Replace `"STILL offers bank statements once the CIS half has been used"` with:

```ts
  it("still points onward once the CIS half has been used", async () => {
    state.status = "used";
    const { container } = await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.getByText(/already got your documents/i)).toBeTruthy();
    // The route onward survives a spent CIS half: bank statements are
    // repeatable and live on the next page.
    expect(
      container.querySelector('a[href="/upload/tok-1/bank"]'),
    ).toBeTruthy();
  });
```

In `"offers NEITHER once the link has expired"`, drop the `bank-form` assertion and add the continue control's absence:

```ts
  it("offers nothing once the link has expired", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    // An expired link closes both halves, so it must not invite a subbie on to
    // a page that will only refuse them too.
    expect(container.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });
```

Add these three:

```ts
  // ⚠️ REPORT 2, MADE UNHITTABLE RATHER THAN MERELY FIXED. A subbie with no CIS
  // statements to hand still has to reach the bank step, so the control is not
  // gated on a successful upload: there is no state in which this page ends
  // without a route onward.
  it("offers the way onward before anything has been uploaded", async () => {
    const { container } = await renderPage();
    const next = container.querySelector('a[href="/upload/tok-1/bank"]');
    expect(next).toBeTruthy();
    expect(next?.textContent).toMatch(/bank statements/i);
  });

  it("marks its own station current and does not link to itself", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "CIS documents",
    );
    expect(rail?.querySelector('a[href="/upload/tok-1"]')).toBeNull();
  });

  it("links the bank station from the rail", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('a[href="/upload/tok-1/bank"]')).toBeTruthy();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

```
npx vitest run "app/upload/[token]/page.test.tsx"
```

Expected: FAIL. The bank form is still rendered and no continue anchor exists.

- [ ] **Step 3: Make the page CIS-only**

In `app/upload/[token]/page.tsx`:

1. Delete the `StatementUploadForm` import and the whole trailing block that renders it (the one introduced by the comment beginning "Bank statements — the SAME link").

2. Add `Button` and the nav imports:

```tsx
import { Button } from "@/components/ui/button";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
```

3. Replace the `stations` computation with:

```tsx
  // THE PAGE PARTICIPATES, exactly as the calculator's rail already does, so
  // standing on the CIS step lights that station even before anything arrives.
  // `furthestPosition` takes the later of the two, so the rail still never
  // walks backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("cis_documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          nav: { kind: "token", token, here: "cis_documents" },
        },
      )
    : null;
```

4. Change the standfirst. Replace the `<p>` beginning "This is your own private link" with:

```tsx
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is your own private link. Start with your CIS statements: we
            ask for your bank statements on the next step.
          </p>
```

Delete the `NB "one-time"` comment above it, which describes a page that no longer carries both halves, and put this in its place:

```tsx
          {/* ONE FAMILY PER PAGE since 14 Sep 2026. The bank statements moved to
              /upload/[token]/bank so the rail's two document stations each have
              a page of their own; the link itself is unchanged and still
              repeatable for the bank half. */}
```

5. After the CIS form block and before the closing `<p>` about encryption, add the continue control:

```tsx
        {/* ⚠️ ALWAYS PRESENT, NEVER GATED ON A SUCCESSFUL UPLOAD. A subbie with
            no CIS statements to hand still has to reach the bank step, and this
            is what makes "I submitted and there was no way onward" (James, 14
            Sep 2026) unreachable rather than merely fixed.

            Withheld only on an expired link, where the next page would refuse
            them too.

            A plain anchor through Base UI's `render` prop, never a <Link>:
            /upload paths are credentials and only a document navigation drops a
            resident fbevents.js. */}
        {result.status !== "expired" && (
          <div className="mt-10 text-center">
            <Button
              className="w-full sm:w-auto"
              render={<a href={`/upload/${encodeURIComponent(token)}/bank`} />}
            >
              Next: send your bank statements
            </Button>
          </div>
        )}
```

- [ ] **Step 4: Fix the acknowledgement copy**

In `components/cis-documents/CisStatementUploadForm.tsx`, the `sent` panel tells the subbie the bank upload is "just below", which stops being true. Replace that paragraph and the comment above it with:

```tsx
        {/* Copy is written for the ONE surface this panel still renders on: the
            tokenised CIS page. The bank upload used to sit directly below it
            there; since 14 Sep 2026 it is the next page, reached by the control
            beneath this panel. */}
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Next we&apos;ll ask for your bank
          statements.
        </p>
```

Also update the `onSkip` prop comment, which claims "the tokenised page shows both uploads at once". Replace that sentence with: "on the tokenised page the way onward is the page's own control, not a skip inside this form".

- [ ] **Step 5: Run the tests to verify they pass**

```
npx vitest run "app/upload/[token]/page.test.tsx" components/cis-documents
```

Expected: PASS. If `CisStatementUploadForm.test.tsx` asserts the old "just below" wording, update that assertion to the new sentence.

- [ ] **Step 6: Check the em dash guard and commit**

```
npm run check:no-em-dash
```

Expected: clean.

```bash
/usr/bin/git -C "$PWD" add "app/upload/[token]/page.tsx" "app/upload/[token]/page.test.tsx" components/cis-documents
/usr/bin/git -C "$PWD" commit -m "feat(upload): make the tokenised CIS page one station with a way onward"
```

---

### Task 6: The questions page joins the navigable rail

**Files:**
- Modify: `app/upload/[token]/questions/page.tsx`
- Test: the existing test file for that page, if one exists; otherwise no new test beyond the typecheck (the behaviour is covered by `stations.test.ts`).

**Interfaces:**
- Consumes: Task 2's `nav` option and `furthestPosition`.
- Produces: nothing for later tasks.

- [ ] **Step 1: Add the page position and the nav source**

In `app/upload/[token]/questions/page.tsx`, add `furthestPosition` to the existing import from `@/lib/journey/stations`, then replace the `stations` computation with:

```tsx
  // The page participates, so standing on the questions step lights that
  // station even before the first answer is saved. `furthestPosition` takes the
  // later of the two, so the rail never walks backwards.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("questions", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          nav: { kind: "token", token, here: "questions" },
        },
      )
    : null;
```

- [ ] **Step 2: Verify**

```
npx vitest run "app/upload/[token]"
npx tsc --noEmit
```

Expected: PASS and clean. If that page has a test asserting the rail's current station, it may now read `questions` where it previously read an earlier station; that is the intended change, so update the assertion and keep the reason in a comment.

- [ ] **Step 3: Commit**

```bash
/usr/bin/git -C "$PWD" add "app/upload/[token]/questions"
/usr/bin/git -C "$PWD" commit -m "feat(upload): let the questions page light its own station and link the rail"
```

---

### Task 7: The progress route answers whether a token exists

**Files:**
- Modify: `app/api/case/progress/route.ts`
- Test: `app/api/case/progress/route.test.ts`

**Interfaces:**
- Consumes: `resolveResumeTarget` from `@/lib/upload/resume-target`.
- Produces: `POST /api/case/progress` returns `{ ok: true, presence, hasToken: boolean }`. Task 8 reads `hasToken`.

- [ ] **Step 1: Write the failing tests**

Add to `app/api/case/progress/route.test.ts`. Read the file first: it will already mock `@/lib/case-status/store`, and you must add a mock for `@/lib/upload/resume-target` and for `next/headers` in the same style.

```ts
it("reports that a live token exists without disclosing it", async () => {
  resumeToken = "tok-secret";
  const response = await POST(
    new Request("https://quibo.co.uk/api/case/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leadId: LEAD_ID }),
    }),
  );
  const body = await response.json();
  expect(body.hasToken).toBe(true);
  // BOOLEAN ONLY. The token is a credential and the browser may only ever
  // receive it as the Location header of /upload/resume.
  expect(JSON.stringify(body)).not.toContain("tok-secret");
});

it("reports no token when none resolves", async () => {
  resumeToken = null;
  const response = await POST(
    new Request("https://quibo.co.uk/api/case/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leadId: LEAD_ID }),
    }),
  );
  expect((await response.json()).hasToken).toBe(false);
});
```

Declare `let resumeToken: string | null = null;` alongside the file's other mutable mock state, reset it in `beforeEach`, and mock:

```ts
vi.mock("@/lib/upload/resume-target", () => ({
  resolveResumeTarget: async () => resumeToken,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
}));
```

Use the same `LEAD_ID` uuid the existing tests use.

- [ ] **Step 2: Run the tests to verify they fail**

```
npx vitest run app/api/case/progress/route.test.ts
```

Expected: FAIL, `body.hasToken` is `undefined`.

- [ ] **Step 3: Return the flag**

In `app/api/case/progress/route.ts`, add the imports:

```ts
import { cookies } from "next/headers";
import { resolveResumeTarget } from "@/lib/upload/resume-target";
```

After `const artifacts = await loadCaseArtefacts(body.leadId);` add:

```ts
  // WHETHER THERE IS A JOURNEY TO GO BACK TO, so the rail can offer a way there
  // rather than naming a station nobody can reach (the defect reported on 14
  // Sep 2026: "the progress bar says I am still in the Questions phase, with no
  // option to click it").
  //
  // ⛔ A BOOLEAN, NEVER THE TOKEN. Same contract as
  // /api/upload/resume-target: the browser receives the credential only as the
  // Location header of /upload/resume.
  //
  // This is STRICTLY NARROWER than what the route already answers. `presence`
  // above is returned for any well-formed lead uuid with no session check at
  // all, whereas `resolveResumeTarget` demands the `qb_sid` cookie stamped on
  // that lead at capture, so the new field discloses nothing the route did not
  // already.
  const jar = await cookies();
  const resumeToken = await resolveResumeTarget({
    leadId: body.leadId,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });
```

and add `hasToken: !!resumeToken,` to the returned object, after `presence`.

- [ ] **Step 4: Run the tests to verify they pass**

```
npx vitest run app/api/case/progress/route.test.ts
```

Expected: PASS, including every pre-existing case.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C "$PWD" add app/api/case/progress
/usr/bin/git -C "$PWD" commit -m "feat(case): report whether a returning browser has a journey to resume"
```

---

### Task 8: The calculator's rail becomes navigable

**Files:**
- Modify: `components/journey/JourneyRailClient.tsx`
- Test: `components/journey/JourneyRailClient.test.tsx`

**Interfaces:**
- Consumes: `hasToken` from Task 7, `JourneyNavSource` from Task 2.
- Produces: nothing for later tasks.

- [ ] **Step 1: Write the failing test**

Add to `components/journey/JourneyRailClient.test.tsx`, following the fetch-mocking style already in that file:

```tsx
it("offers a way back into the journey when a token still exists", async () => {
  // Statements parsed, so the position is ahead of the calculator's own step:
  // exactly the state that showed "Questions" with nothing to click.
  mockFetch({
    ok: true,
    presence: {
      cisDocumentsReceived: true,
      hasStatementBatch: true,
      hasParsedStatement: true,
      hasAnswer: false,
      hasDeclaration: false,
    },
    hasToken: true,
  });
  const { container } = render(
    <JourneyRailClient leadId="lead-1" step="input" formReachable />,
  );
  await waitFor(() => {
    expect(
      container.querySelector('form[action="/upload/resume"]'),
    ).toBeTruthy();
  });
  // The credential never reaches the page.
  expect(container.innerHTML).not.toContain("/upload/tok");
});

it("offers no way back when no token resolves", async () => {
  mockFetch({
    ok: true,
    presence: {
      cisDocumentsReceived: true,
      hasStatementBatch: true,
      hasParsedStatement: true,
      hasAnswer: false,
      hasDeclaration: false,
    },
    hasToken: false,
  });
  const { container } = render(
    <JourneyRailClient leadId="lead-1" step="input" formReachable />,
  );
  await waitFor(() => {
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeTruthy();
  });
  // A form here would POST to /upload/resume, resolve nothing and 303 the
  // subbie to the landing page with no explanation.
  expect(container.querySelector("form")).toBeNull();
});
```

Replace `mockFetch` with whatever helper the file already uses; if it stubs `global.fetch` inline, follow that shape and add `hasToken` to the stubbed body.

- [ ] **Step 2: Run the test to verify it fails**

```
npx vitest run components/journey/JourneyRailClient.test.tsx
```

Expected: FAIL, no form is rendered.

- [ ] **Step 3: Carry the flag into the nav source**

In `components/journey/JourneyRailClient.tsx`:

1. Import the type:

```ts
import {
  furthestPosition,
  type JourneyArtifacts,
  type JourneyKnowledge,
  type JourneyNavSource,
  journeyStationsFrom,
  positionFromArtifacts,
  positionFromStep,
} from "@/lib/journey/stations";
```

2. Add state beside `knowledge`:

```ts
  // Whether there is a tokenised journey to go back to. `undefined` means no,
  // which is also what a failed read degrades to: a rail that states where the
  // case is but offers no link is the behaviour this component had before, and
  // is strictly better than a link that 303s to the landing page.
  const [nav, setNav] = useState<JourneyNavSource | undefined>(undefined);
```

3. In the effect, on the `!leadId` early return add `setNav(undefined);` beside the existing `setKnowledge`. In the success branch, after `setKnowledge(...)`, add:

```ts
        setNav(
          (body as { hasToken?: boolean })?.hasToken === true
            ? { kind: "resume", leadId }
            : undefined,
        );
```

and in both failure paths (`!response.ok` and the `catch`) add `setNav(undefined);`.

Widen the response type to `{ presence?: Presence | null; hasToken?: boolean }`.

4. Pass it through:

```ts
  const stations = journeyStationsFrom(knowledge, position, {
    formReachable,
    nav,
  });
```

- [ ] **Step 4: Run the test to verify it passes**

```
npx vitest run components/journey/JourneyRailClient.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C "$PWD" add components/journey/JourneyRailClient.tsx components/journey/JourneyRailClient.test.tsx
/usr/bin/git -C "$PWD" commit -m "feat(journey): let the calculator rail lead back into the tokenised journey"
```

---

### Task 9: The calculator's upload steps defer to the token journey

**Files:**
- Create: `components/calculator/UploadStepGate.tsx`
- Create: `components/calculator/UploadStepGate.test.tsx`
- Modify: `components/Calculator.tsx`
- Test: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: `POST /api/upload/resume-target` (existing, unchanged) and `POST /upload/resume` with `to=page|bank` (Task 1).
- Produces: `<UploadStepGate leadId={string} to={"page" | "bank"}>{children}</UploadStepGate>`.

**Why the probe is `/api/upload/resume-target` and not Task 7's field.** That route exists for exactly this question, already answers it as a boolean, and `DoneStep` already uses it, so this adds no route surface. Task 7's field serves the rail, which is a different component with its own fetch.

**Scope note, and a deliberate widening of the spec.** The spec framed this as "on a restore". The gate does not distinguish a restore from an in-flow transition, because there is no case where the distinction helps: `onCaptured` only falls through to `setStep("cis")` when no token was minted, so an in-flow `cis` already implies no token, and the one in-flow route to `upload` (the `file_help` "Send statements" CTA) is a subbie who should also be in their tokenised journey rather than beside it. The simpler rule covers strictly more of the defect. Flag this to Gabriel in the PR body.

- [ ] **Step 1: Write the failing test**

Create `components/calculator/UploadStepGate.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadStepGate } from "./UploadStepGate";

afterEach(cleanup);

// jsdom does not implement form submission, and the gate calls it directly to
// perform a document navigation. Stub it so the call is observable.
const submit = vi.fn();

beforeEach(() => {
  submit.mockClear();
  HTMLFormElement.prototype.submit = submit;
});

function stubProbe(hasToken: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ hasToken }),
    })),
  );
}

describe("UploadStepGate", () => {
  // The defect: a hand-typed ?step=upload opened a second upload journey beside
  // the tokenised one, writing against the same lead while the token page
  // showed nothing had arrived.
  it("posts back into the tokenised journey when a token exists", async () => {
    stubProbe(true);
    const { container } = render(
      <UploadStepGate leadId="lead-1" to="bank">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() => expect(submit).toHaveBeenCalled());
    const form = container.querySelector('form[action="/upload/resume"]');
    expect(form?.querySelector('input[name="to"]')?.getAttribute("value")).toBe(
      "bank",
    );
    expect(
      form?.querySelector('input[name="leadId"]')?.getAttribute("value"),
    ).toBe("lead-1");
    expect(screen.queryByTestId("session-door")).toBeNull();
  });

  // ⚠️ THE FALLBACK MUST SURVIVE. `provisionCapturedLead` is best effort and
  // never throws, so a capture can return a lead id and no token. Those subbies
  // keep the session door, which is the only upload route they have.
  it("renders the session door when no token resolves", async () => {
    stubProbe(false);
    render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() => expect(screen.getByTestId("session-door")).toBeTruthy());
    expect(submit).not.toHaveBeenCalled();
  });

  // Never flash an upload form at someone about to be navigated away from it.
  it("renders neither while the probe is in flight", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { container } = render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    expect(screen.queryByTestId("session-door")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });

  // A failed probe must land somewhere useful rather than nowhere, and the
  // session door is the only surface that can still accept a file.
  it("falls back to the session door when the probe fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() => expect(screen.getByTestId("session-door")).toBeTruthy());
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```
npx vitest run components/calculator/UploadStepGate.test.tsx
```

Expected: FAIL, cannot resolve `./UploadStepGate`.

- [ ] **Step 3: Write the gate**

Create `components/calculator/UploadStepGate.tsx`:

```tsx
"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Which of the calculator's own upload steps is being guarded, in the `to`
 * vocabulary of app/upload/resume/route.ts: `page` is the CIS step, `bank` the
 * bank statement step.
 */
export type UploadStepTarget = "page" | "bank";

/**
 * Keeps the calculator's own upload steps from becoming a second journey.
 *
 * ⛔ THE DEFECT THIS CLOSES. Since 10 Sep 2026 capture redirects every web
 * subbie to /upload/<token>, which retired the calculator's session door for
 * the web path, but the door was left reachable: `clampStep` still honours
 * ?step=cis and ?step=upload whenever the tab's sessionStorage holds
 * `captured` and a `leadId`. A hand-typed or bookmarked URL therefore opened a
 * parallel upload journey against the same lead, writing through the session
 * door while the subbie's token page showed nothing had arrived.
 *
 * ⚠️ THE DOOR IS NOT CLOSED, ONLY DEFERRED, and that is deliberate.
 * `provisionCapturedLead` is best effort and never throws, so a capture can
 * return a lead id and no token (a GoTrue outage, a mint failure). Those
 * subbies have no tokenised journey to be sent to, and the session door is the
 * only upload route they have. Closing it outright would strand them.
 *
 * A REAL FORM POST, not a fetch and not a router navigation. /upload/resume
 * answers 303 with the token in the `Location` header, so only a browser
 * document navigation can follow it without the credential entering
 * JavaScript, and a document navigation also discards any resident
 * fbevents.js before it reaches a URL that IS the credential. Same shape as
 * components/calculator/steps/DoneStep.tsx.
 *
 * The probe is /api/upload/resume-target, which exists for exactly this
 * question, answers a boolean and nothing else, and is already the probe
 * DoneStep uses.
 */
export function UploadStepGate({
  leadId,
  to,
  children,
}: {
  leadId: string;
  to: UploadStepTarget;
  children: ReactNode;
}) {
  // `null` while the probe is in flight: render NEITHER branch rather than
  // flashing an upload form at someone about to be navigated away from it.
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/upload/resume-target", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // In the BODY, never a query string: a URL is read by the Meta Pixel
          // on load.
          body: JSON.stringify({ leadId }),
        });
        const body = (await response.json()) as { hasToken?: boolean };
        if (!cancelled) setHasToken(body?.hasToken === true);
      } catch {
        // Degrade to the session door, never to nothing at all: it is the only
        // surface that can still accept a file.
        if (!cancelled) setHasToken(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  // Submitted imperatively rather than by asking the subbie to press anything:
  // they did not choose this screen, and the journey they already have is
  // where they belong. `.submit()` also bypasses React's synthetic submit
  // handling, which is what makes it a plain document navigation.
  useEffect(() => {
    if (hasToken === true) formRef.current?.submit();
  }, [hasToken]);

  if (hasToken === null) return null;

  if (hasToken) {
    return (
      <form ref={formRef} action="/upload/resume" method="post" hidden>
        <input type="hidden" name="leadId" value={leadId} />
        <input type="hidden" name="to" value={to} />
      </form>
    );
  }

  return <>{children}</>;
}
```

- [ ] **Step 4: Run the test to verify it passes**

```
npx vitest run components/calculator/UploadStepGate.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Mount it in the calculator**

In `components/Calculator.tsx`, replace the three sibling blocks that currently render on `cis` and `upload` (the `ParseProgressList` wrapper guarded by `(step === "cis" || step === "upload") && leadId`, the `step === "cis" && leadId` block, and the `step === "upload" && leadId` block) with one gated block. Keep every existing comment on the inner forms verbatim; only the wrapper is new.

```tsx
      {/* ⛔ THE TOKENISED JOURNEY WINS. A subbie holding a live upload token
          belongs on /upload/<token>, not on the calculator's own copy of the
          same two steps: uploading through the session door while their token
          page reports nothing arrived is the defect reported on 14 Sep 2026.
          The gate renders these forms only when no token resolves, which is the
          capture-succeeded-but-mint-failed path they exist for. */}
      {(step === "cis" || step === "upload") && leadId && (
        <UploadStepGate leadId={leadId} to={step === "cis" ? "page" : "bank"}>
          {/* WHAT WE ALREADY HOLD, ABOVE BOTH UPLOAD FORMS. The forms keep their
              "received" acknowledgement in component state, so the browser's
              Back gesture remounts them blank: James, 11 Sep 2026, uploaded his
              documents and came back to a screen with no sign they had arrived.
              The answer has to come from the server.

              ⛔ `leadId`, NEVER A TOKEN. The token is a credential that
              resume.ts deliberately keeps out of sessionStorage, so it does not
              survive a reload; the lead id does, which is the whole reason the
              route accepts it.

              It renders nothing until it has something true to say. */}
          <div className="mb-8">
            <ParseProgressList leadId={leadId} />
          </div>

          {step === "cis" && (
            <CisStatementUploadForm
              ownership={{
                kind: "session",
                leadId,
                // Read from the cookie, not from state: this step is reachable
                // by a RESTORE after a reload, and resume persists `leadId` but
                // not the session id, so state would be empty on that path.
                // Capture already minted it.
                sessionId: getOrCreateFunctionalSessionId(),
              }}
              // Rich's order: CIS statements, then bank statements.
              onDone={() => setStep("upload")}
              onSkip={() => setStep("upload")}
            />
          )}

          {step === "upload" && (
            <StatementUploadForm
              // In-calculator upload: the browser holds both halves of the
              // session proof. The tokenised upload page passes the other
              // member of this union instead.
              ownership={{
                kind: "session",
                leadId,
                sessionId: getOrCreateFunctionalSessionId(),
              }}
              // Wrapped rather than passed by reference so the offer is
              // explicit, and so a future argument from StatementUploadForm can
              // never be read as one.
              onDone={() => goToDone({ accountReady, leadId })}
              onSkip={() => goToDone({ accountReady, leadId })}
            />
          )}
        </UploadStepGate>
      )}
```

Add the import:

```ts
import { UploadStepGate } from "@/components/calculator/UploadStepGate";
```

- [ ] **Step 6: Add the calculator-level test**

Add this `describe` to `components/Calculator.test.tsx`. It uses that file's existing `seed`, `stored` and `mountAt` helpers verbatim, so place it after them.

```tsx
/**
 * The session door, deferred.
 *
 * Since 10 Sep 2026 capture redirects every web subbie to /upload/<token>, but
 * ?step=upload stayed reachable from sessionStorage, so a typed or bookmarked
 * URL opened a second upload journey against the same lead (reported 14 Sep
 * 2026).
 */
describe("Calculator — a restored upload step defers to the token journey", () => {
  /** Answer the gate's probe, and anything else with a harmless ok. */
  function stubProbe(hasToken: boolean) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url === "/api/upload/resume-target"
                ? { hasToken }
                : { ok: true },
            ),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
      ),
    );
  }

  it("posts back into the tokenised journey when a token still exists", async () => {
    const submit = vi.fn();
    HTMLFormElement.prototype.submit = submit;
    stubProbe(true);

    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`);

    // A document navigation, so the token travels only in the 303's Location
    // header and never enters this page.
    await waitFor(() => expect(submit).toHaveBeenCalled());
    // And the session door was never offered alongside it.
    expect(
      screen.queryByRole("button", { name: /i'll do this later/i }),
    ).toBeNull();
  });

  // ⚠️ THE FALLBACK MUST SURVIVE. A capture can return a lead id and no token,
  // because provisionCapturedLead is best effort and never throws. The session
  // door is the only upload route those subbies have.
  it("still opens the session door when no token resolves", async () => {
    const submit = vi.fn();
    HTMLFormElement.prototype.submit = submit;
    stubProbe(false);

    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`);

    expect(
      await screen.findByRole("button", { name: /i'll do this later/i }),
    ).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });
});
```

Import `waitFor` from `@testing-library/react` in that file if it is not already imported.

- [ ] **Step 7: Repair the one existing test the gate changes**

`skipUploadToDone`, inside the `describe("Calculator — account prompt events")` block, mounts at `?step=upload` with a captured lead and immediately clicks "I'll do this later". That button now appears only after the probe resolves, and that block does not stub `fetch` for `/api/upload/resume-target`.

The gate degrades to the session door on a failed probe, so the button does still appear, but not synchronously. Change the click to wait for it first:

```tsx
  async function skipUploadToDone(accountsEnabled: boolean) {
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`, false, accountsEnabled);
    // The upload steps now wait on UploadStepGate's token probe before drawing
    // the session door, so this control is no longer present on first paint.
    const skip = await screen.findByRole("button", {
      name: /i'll do this later/i,
    });
    await act(async () => {
      fireEvent.click(skip);
    });
  }
```

- [ ] **Step 8: Run the tests**

```
npx vitest run components/Calculator.test.tsx components/calculator/UploadStepGate.test.tsx
```

Expected: PASS. Any other case that mounts at `?step=cis` or `?step=upload` and reaches for a control inside those forms needs the same `findBy` treatment; search the file for `step=upload` and `step=cis` and check each hit.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git -C "$PWD" add components/calculator/UploadStepGate.tsx components/calculator/UploadStepGate.test.tsx components/Calculator.tsx components/Calculator.test.tsx
/usr/bin/git -C "$PWD" commit -m "fix(calculator): stop a typed step url opening a second upload journey"
```

---

### Task 10: Full gauntlet and pull request

**Files:** none changed unless a check fails.

- [ ] **Step 1: Run the whole suite**

```
npm test
```

Expected: PASS. ⚠️ The printed pass count can hide a suite that never executed, so also confirm no suite crashed:

```
npx vitest run --reporter=json --outputFile=/tmp/quibo-vitest.json
```

Then read `numFailedTestSuites` from that file and require `0`.

- [ ] **Step 2: Typecheck, lint and the copy guard**

```
npx tsc --noEmit
npm run lint
npm run check:no-em-dash
```

Run `tsc` on its own, never alongside a backgrounded `next build`: it reads `.next/types` mid-write and invents errors.

- [ ] **Step 3: Build**

```
npm run build
```

- [ ] **Step 4: Run the Cloudflare runtime preview**

A new route was added, so the worker bundle changed and CI never builds it.

```
npm run preview
```

Expected: the worker boots. Visit `/upload/<some token>/bank` if a token is to hand; a 404 from an unknown token is the correct response and still proves the route is bundled.

- [ ] **Step 5: Open the pull request**

```bash
/usr/bin/git -C "$PWD" push -u origin docs/journey-rail-accuracy
```

Open a PR into `develop`. The title IS the squashed commit message, so it must be a Conventional Commit:

```
fix(journey): split the document steps and make the progress rail navigable
```

In the body, cover: the four reports and which task closes each; that `/upload/<token>` keeps its URL so every minted link still works; that the bank page renders for `used` as well as `valid`; that `/estimate/[token]` and `/dashboard/questions` were deliberately left unnavigable; and the Task 9 scope note, that the gate does not distinguish a restore from an in-flow transition and therefore also redirects a token holder who reaches the upload step from the file-help CTA. End the body with:

```
🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

---

## Self-Review

**Spec coverage.** Section 1 (two pages) is Tasks 4 and 5. Section 2 (page position) is Tasks 4, 5 and 6. Section 3 (navigable rail) is Tasks 1, 2, 3, 7 and 8. Section 4 (session door) is Task 9. Section 5 (copy) is Task 5. Section 6 (testing) is distributed across every task, with the guard tests and the gauntlet in Task 10. The spec's "out of scope" list is honoured by the optional `nav` option, which leaves `app/estimate/[token]` and `app/dashboard/questions` untouched.

**Two deliberate departures from the spec**, both to be flagged in the PR body:

1. The spec named `/api/case/progress` as the source of `hasToken` for both the rail and the calculator redirect. The plan uses it for the rail only (Task 7) and gives the redirect the existing `/api/upload/resume-target` (Task 9), because that route already answers precisely this question and is already used by `DoneStep`, so no route contract is widened for it.
2. The spec scoped the redirect to "a restore". The gate does not distinguish a restore from an in-flow transition, for the reason given in Task 9. It covers strictly more of the defect and no case where the narrower rule would have been better.

**Naming consistency.** `JourneyStationNav`, `JourneyNavSource`, `JourneyResumeTarget`, `STATION_PAGES`, `navFor`, `UploadStepGate`, `UploadStepTarget` are each defined once and used with the same spelling throughout. The `to` values `page` / `bank` / `questions` are identical in `app/upload/resume/route.ts` (Task 1), `JourneyResumeTarget` (Task 2) and `UploadStepTarget` (Task 9, the two-value subset).

**Known trap, called out where it bites:** changing the `/upload/[token]` `<h1>` to "Send us your CIS statements" would collide with the rail's own `cis_documents` caption under `screen.getByText`. Task 5 keeps the heading as it is and says why.
