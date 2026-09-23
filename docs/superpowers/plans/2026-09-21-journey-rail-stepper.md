# Journey Rail Stepper Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `JourneyRail` look like shadcn/studio's `stepper-02` (numbered indicators, titles beneath, connecting separators) without adopting its state machine, its client-only mechanics, or its tab semantics.

**Architecture:** A new stateless, server-safe primitive at `components/ui/stepper.tsx` carries the stepper-02 look. `JourneyRail` composes it and keeps its public API (`{ stations }`) unchanged, so all six mount sites and `JourneyRailClient` are untouched. State arrives as a prop; nothing is owned, fetched or hooked.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4 (CSS-first, no config file), shadcn/ui `base-nova` on Base UI, lucide icons, Vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-09-21-journey-rail-stepper-design.md`

## Global Constraints

- ⛔ **`JourneyRail` and everything it imports must stay hook-free and server-safe.** No `"use client"`, no `useState`/`useEffect`/`useRef`, no `server-only` anywhere in the graph. Six Server Component pages render it directly, and `components/journey/JourneyRailClient.tsx` renders it from a client component. Breaking this breaks both.
- ⛔ **Plain `<a>` anchors only.** Never `<Link>`, never `router.push`. Enforced by `test/no-soft-nav-into-internal-routes.test.ts`: every rail destination is under `/upload`, whose paths are credentials, and a soft navigation would carry a resident `fbevents.js` onto one.
- ⛔ **No function props.** Enforced by `test/no-function-props-from-server-components.test.ts`.
- ⛔ **No figures.** The rail is reachable from a link with no account behind it. It says where the case is, never what it is worth.
- ⛔ **Do NOT install `@stepperize/react`.** See the spec for why. `package.json` must not gain a dependency in this work.
- **Code identifiers are American English** (`normalize`, `categorize`). Enforced by `npm run check:american-identifiers`.
- **Prose, copy and comments are British English** (`organise`, `colour`, `standardise`).
- **No em dashes** in strings or JSX prose under `app/ components/ config/ emails/ lib/`. Enforced by `npm run check:no-em-dash`, outside comments, excluding test files. En dash `–` and middot `·` are fine.
- **Tailwind v4 is CSS-first.** There is no `tailwind.config.js`. Semantic tokens only (`primary`, `primary-foreground`, `muted`, `border`, `ring`, `background`), never raw hex. **No `globals.css` changes are needed:** every token already exists.
- **Base UI means a `render` prop, not Radix's `asChild`** where polymorphism is needed at all.
- **Vitest has no `globals`.** Every test file needs explicit imports and an explicit `afterEach(cleanup)`.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it.
- **Git in this worktree needs an absolute binary path:** `/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui ...`. The worktree guard also refuses heredocs and `&&` chains, so use single literal commands and the Write tool.
- ⚠️ **RTK can print a false summary line** ("PASS(0) FAIL(0)" for a genuinely failing run). Trust `--reporter=json` or the exit code.

---

## File Structure

| File | Responsibility | Task |
| --- | --- | --- |
| `components/ui/stepper.tsx` (new) | The stepper-02 look, stateless and server-safe | 1 |
| `components/ui/stepper.test.tsx` (new) | Primitive behaviour: states, orientation, semantics | 1 |
| `components/journey/JourneyRail.tsx` | Composes the primitive; public API unchanged | 2 |
| `components/journey/JourneyRail.test.tsx` | Rewritten from structural to behavioural assertions | 2 |

Nothing else changes. No page file, no `lib/journey/stations.ts`, no `journeyCaption`.

---

### Task 1: The `Stepper` primitive

**Files:**
- Create: `components/ui/stepper.tsx`
- Test: `components/ui/stepper.test.tsx`

**Interfaces:**
- Consumes: `cn` from `@/lib/utils`; `Check` from `lucide-react`.
- Produces:
  ```ts
  export type StepperState = "done" | "current" | "upcoming";
  export type StepperOrientation = "horizontal" | "vertical";

  export function Stepper(props: {
    orientation?: StepperOrientation;   // default "horizontal"
    responsive?: boolean;               // CSS-only: vertical below md
    className?: string;
    children: React.ReactNode;
  }): React.JSX.Element;

  export function StepperNav(props: { className?: string; children: React.ReactNode }): React.JSX.Element;
  export function StepperItem(props: { state: StepperState; current?: boolean; className?: string; children: React.ReactNode }): React.JSX.Element;
  export function StepperIndicator(props: { state: StepperState; className?: string; children?: React.ReactNode }): React.JSX.Element;
  export function StepperTitle(props: { state: StepperState; className?: string; children: React.ReactNode }): React.JSX.Element;
  export function StepperSeparator(props: { state: StepperState; className?: string }): React.JSX.Element;
  ```

⚠️ **Every component takes `state` explicitly.** The supplied shadcn/studio file passes it through React context. Context would work here, but it costs a provider and buys nothing when the caller already has the value in hand, and a `createContext` in this file is one accidental `useContext` away from breaking the hook-free rule. Explicit props keep the rule mechanically obvious.

⚠️ **`Stepper` renders an `<ol>` and `StepperItem` renders an `<li>`.** Not `role="tablist"`/`role="tab"`. See the spec: tabs would assert panels that do not exist in this document.

- [ ] **Step 1: Write the failing tests**

Create `components/ui/stepper.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from "./stepper";

afterEach(cleanup);

function threeSteps(orientation?: "horizontal" | "vertical") {
  const states = ["done", "current", "upcoming"] as const;
  return render(
    <Stepper orientation={orientation}>
      <StepperNav>
        {states.map((state, i) => (
          <StepperItem key={state} state={state} current={state === "current"}>
            <StepperIndicator state={state}>{i + 1}</StepperIndicator>
            <StepperTitle state={state}>Step {i + 1}</StepperTitle>
            {i < 2 ? <StepperSeparator state={state} /> : null}
          </StepperItem>
        ))}
      </StepperNav>
    </Stepper>,
  );
}

describe("Stepper", () => {
  // A list of steps is an ordered list. Tabs would claim panels exist here.
  it("renders an ordered list, never a tablist", () => {
    const { container } = threeSteps();
    expect(container.querySelector("ol")).toBeTruthy();
    expect(container.querySelectorAll("li")).toHaveLength(3);
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
  });

  // Each of the three states must be separately identifiable, so a future
  // style change cannot silently collapse two of them into one appearance.
  it("stamps each state on its own indicator", () => {
    const { container } = threeSteps();
    for (const state of ["done", "current", "upcoming"]) {
      expect(
        container.querySelector(
          `[data-slot="stepper-indicator"][data-state="${state}"]`,
        ),
      ).toBeTruthy();
    }
  });

  it("marks the current step for assistive tech", () => {
    const { container } = threeSteps();
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain("Step 2");
  });

  // The tick is what makes a completed step readable at a glance; a bare
  // number cannot distinguish done from upcoming without relying on colour.
  it("shows a tick for a done step and the number otherwise", () => {
    const { container } = threeSteps();
    const done = container.querySelector(
      '[data-slot="stepper-indicator"][data-state="done"]',
    );
    const upcoming = container.querySelector(
      '[data-slot="stepper-indicator"][data-state="upcoming"]',
    );
    expect(done?.querySelector("svg")).toBeTruthy();
    expect(upcoming?.querySelector("svg")).toBeNull();
    expect(upcoming?.textContent).toContain("3");
  });

  // Orientation is CSS only: no matchMedia, no state, no hydration guess.
  it("switches orientation by class, not by JavaScript", () => {
    const h = threeSteps("horizontal");
    expect(
      h.container.querySelector('[data-orientation="horizontal"]'),
    ).toBeTruthy();
    cleanup();
    const v = threeSteps("vertical");
    expect(
      v.container.querySelector('[data-orientation="vertical"]'),
    ).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx vitest run components/ui/stepper.test.tsx`

Expected: FAIL at import, `Cannot find module './stepper'`.

- [ ] **Step 3: Write the primitive**

Create `components/ui/stepper.tsx`:

```tsx
/**
 * A progress stepper: the shadcn/studio `stepper-02` look, with none of its
 * machinery.
 *
 * ⛔ STATELESS AND SERVER-SAFE, DELIBERATELY. No hooks, no context, no
 * `"use client"`. Its first consumer, `JourneyRail`, is rendered directly by
 * six Server Component pages AND by a client component
 * (`JourneyRailClient`), so anything that forces one rendering mode breaks the
 * other. `@stepperize/react` is deliberately NOT a dependency: it exists to own
 * step state, and every consumer here derives state server-side already.
 *
 * ⛔ AN ORDERED LIST, NOT A TABLIST. `role="tab"` with `aria-controls` promises
 * the panel is in this document and that activating the tab reveals it without
 * navigating. Our steps are separate routes reached by document navigation, so
 * that announcement would be false. See the design spec.
 */
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** The one linear state machine, matching `JourneyStationState`. */
export type StepperState = "done" | "current" | "upcoming";

export type StepperOrientation = "horizontal" | "vertical";

export function Stepper({
  orientation = "horizontal",
  responsive = false,
  className,
  children,
}: {
  orientation?: StepperOrientation;
  /**
   * Stack vertically below `md`, in CSS alone.
   *
   * ⚠️ NOT `matchMedia`. The upstream component switches orientation from a
   * media-query listener, which needs state, an effect and a guess at the
   * server-rendered width. A breakpoint class needs none of those and cannot
   * produce a hydration mismatch.
   */
  responsive?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="stepper"
      data-orientation={orientation}
      className={cn(
        "group/stepper w-full",
        responsive && "max-md:[&_[data-slot=stepper-nav]]:flex-col",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StepperNav({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <ol
      data-slot="stepper-nav"
      className={cn(
        "flex w-full",
        "group-data-[orientation=horizontal]/stepper:flex-row",
        "group-data-[orientation=vertical]/stepper:flex-col",
        className,
      )}
    >
      {children}
    </ol>
  );
}

export function StepperItem({
  state,
  current = false,
  className,
  children,
}: {
  state: StepperState;
  /** Drives `aria-current`. Separate from `state` so a caller can mark the
      current step without the styling implying it is the only interactive one. */
  current?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <li
      data-slot="stepper-item"
      data-state={state}
      aria-current={current ? "step" : undefined}
      className={cn(
        "group/step relative flex flex-1 flex-col items-start gap-2.5",
        className,
      )}
    >
      {children}
    </li>
  );
}

export function StepperIndicator({
  state,
  className,
  children,
}: {
  state: StepperState;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <span
      data-slot="stepper-indicator"
      data-state={state}
      className={cn(
        "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-medium transition-colors",
        state === "upcoming" && "bg-muted text-muted-foreground",
        state === "done" && "bg-primary text-primary-foreground",
        state === "current" &&
          "bg-primary text-primary-foreground ring-2 ring-primary/30 ring-offset-2 ring-offset-background",
        className,
      )}
    >
      {/* A tick rather than the number, so "finished" survives a greyscale
          screen and does not rest on colour alone. */}
      {state === "done" ? <Check aria-hidden className="size-4" /> : children}
    </span>
  );
}

export function StepperTitle({
  state,
  className,
  children,
}: {
  state: StepperState;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      data-slot="stepper-title"
      data-state={state}
      className={cn(
        "text-[11px] leading-tight sm:text-xs",
        state === "current" ? "font-semibold" : "font-medium",
        state === "upcoming" ? "text-muted-foreground" : "text-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StepperSeparator({
  state,
  className,
}: {
  state: StepperState;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-slot="stepper-separator"
      data-state={state}
      className={cn(
        "bg-border group-data-[state=done]/step:bg-primary transition-colors",
        "group-data-[orientation=horizontal]/stepper:absolute group-data-[orientation=horizontal]/stepper:top-4 group-data-[orientation=horizontal]/stepper:left-[calc(2rem+0.5rem)] group-data-[orientation=horizontal]/stepper:right-2 group-data-[orientation=horizontal]/stepper:h-0.5",
        "group-data-[orientation=vertical]/stepper:ml-4 group-data-[orientation=vertical]/stepper:h-6 group-data-[orientation=vertical]/stepper:w-0.5",
        className,
      )}
    />
  );
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run components/ui/stepper.test.tsx`

Expected: PASS, 5 tests.

- [ ] **Step 5: Prove the state test is not vacuous**

Temporarily make `StepperIndicator` ignore `state` (hardcode `data-state="upcoming"`). The "stamps each state on its own indicator" test MUST fail. Restore.

Then temporarily render the number for every state (drop the `Check` branch). The tick test MUST fail. Restore.

Report both results. A state-driven component whose state assertions pass regardless is the defect this repo has hit repeatedly.

- [ ] **Step 6: Confirm the hook-free rule mechanically**

Run: `npx tsc --noEmit`

Run: `rtk proxy grep -n "use client\|useState\|useEffect\|useRef\|useContext\|createContext" components/ui/stepper.tsx`

Expected: **no output** from the grep. If anything matches, the file has broken the constraint that makes it usable from a Server Component.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "feat(ui): add a stateless stepper primitive"
```

---

### Task 2: `JourneyRail` composes the primitive

**Files:**
- Modify: `components/journey/JourneyRail.tsx` (whole render body)
- Modify: `components/journey/JourneyRail.test.tsx` (two tests rewritten, the rest kept)

**Interfaces:**
- Consumes: `Stepper`, `StepperNav`, `StepperItem`, `StepperIndicator`, `StepperTitle`, `StepperSeparator`, `StepperState` from Task 1.
- Produces: no API change. `JourneyRail({ stations: JourneyRailModel[] })` keeps its exact signature, so every mount site and `JourneyRailClient` is untouched.

**Context:** `JourneyStationState` is `"done" | "current" | "upcoming"`, which maps 1:1 onto `StepperState`, so no translation layer is needed. `passed_without_sending` appears **only** in the test file and nowhere in `lib/` or `components/`: it is a negative guard, not a fourth state, and it stays a negative guard.

- [ ] **Step 1: Rewrite the two structural tests**

In `components/journey/JourneyRail.test.tsx`, REPLACE these two tests, which assert positional DOM structure that the restyle invalidates by construction:
- `"gives every step one identical marker and label structure"` (asserts `item.children[0]`/`[1]` data-slots)
- `"distinguishes the current station by shape and typography"` (asserts `span:first-child` / `span:last-child`)

with:

```tsx
  it("gives every step one indicator and one title", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const items = container.querySelectorAll(
      '[data-slot="journey-rail"] li[data-slot="stepper-item"]',
    );
    expect(items).toHaveLength(5);
    for (const item of items) {
      expect(
        item.querySelectorAll('[data-slot="stepper-indicator"]'),
      ).toHaveLength(1);
      expect(item.querySelectorAll('[data-slot="stepper-title"]')).toHaveLength(
        1,
      );
    }
    // Still a negative guard: the rail has three states and this is not one.
    expect(
      container.querySelector('[data-state="passed_without_sending"]'),
    ).toBeNull();
  });

  // Each state must be separately identifiable in the markup, so a future
  // restyle cannot collapse two of them into one appearance without failing.
  it("distinguishes the three states on the indicator", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const at = (state: string) =>
      container.querySelector(
        `[data-slot="stepper-indicator"][data-state="${state}"]`,
      );
    expect(at("done")).toBeTruthy();
    expect(at("current")).toBeTruthy();
    expect(at("upcoming")).toBeTruthy();
    // Current carries the ring; done does not. Not colour alone.
    expect(at("current")?.className).toContain("ring-2");
    expect(at("done")?.className).not.toContain("ring-2");
    // Done is ticked rather than numbered, so it survives greyscale.
    expect(at("done")?.querySelector("svg")).toBeTruthy();
    expect(at("upcoming")?.querySelector("svg")).toBeNull();
  });
```

⚠️ **Leave every other test in this file alone.** The five step labels, `aria-current`, both caption tests, the empty-stations test, and both navigable-station tests all assert behaviour that must survive the restyle unchanged. If any of them fails, that is a real regression, not a test to update.

- [ ] **Step 2: Run and confirm the right tests fail**

Run: `npx vitest run components/journey/JourneyRail.test.tsx`

Expected: the two rewritten tests FAIL (no `[data-slot="stepper-item"]` exists yet). Every other test in the file still PASSES, because the old implementation is still in place.

⚠️ If any other test fails at this point, stop: you have edited something you were told to leave alone.

- [ ] **Step 3: Rewrite `JourneyRail`'s render body**

Replace `StationMarker`, `StationLabel` and the `<ol>` in `components/journey/JourneyRail.tsx`. Keep the module doc comment at the top, keep the caption block verbatim, and keep the `stations.length === 0` early return.

```tsx
/**
 * One station: its indicator and title, wrapped in an anchor when it can be
 * opened.
 *
 * ⛔ A PLAIN ANCHOR, NEVER A `<Link>` OR A `router.push`. Every destination is
 * under /upload, whose paths ARE credentials
 * (CONSENT.CREDENTIAL_ROUTE_PREFIXES): a soft navigation would carry a resident
 * fbevents.js onto one, which is what
 * test/no-soft-nav-into-internal-routes.test.ts exists to prevent. An anchor is
 * a document navigation.
 *
 * ⚠️ THE ANCHOR WRAPS BOTH the indicator and the title, where the old markup
 * linked the label alone. A 32px target beside an already-underlined word is
 * the easier thing to hit on a phone, and the accessible name is unchanged
 * because the indicator's tick is `aria-hidden` and its number is part of the
 * step's own name either way.
 */
function StationBody({
  entry,
  position,
}: {
  entry: JourneyRailModel;
  position: number;
}) {
  const inner = (
    <>
      <StepperIndicator state={entry.state}>{position}</StepperIndicator>
      <StepperTitle state={entry.state}>{entry.label}</StepperTitle>
    </>
  );

  if (!entry.nav) return inner;

  return (
    <a
      href={entry.nav.href}
      className="flex flex-col items-start gap-2.5 underline-offset-2 hover:underline"
    >
      {inner}
    </a>
  );
}

export function JourneyRail({ stations }: { stations: JourneyRailModel[] }) {
  if (stations.length === 0) return null;

  const current = stations.find((s) => s.state === "current");
  return (
    <section
      data-slot="journey-rail"
      aria-label="Your progress"
      className="w-full"
    >
      {/* Horizontal at every width, deliberately. The primitive supports a
          CSS-only vertical mode, but five stations stacked adds roughly 240px
          above the fold, and this page has already had that complaint: see the
          note on ParseProgressList's `familiesDefaultOpen={false}` mount. */}
      <Stepper orientation="horizontal">
        <StepperNav className="gap-1.5">
          {stations.map((entry, index) => (
            <StepperItem
              key={entry.station}
              state={entry.state}
              current={entry.state === "current"}
              data-station={entry.station}
            >
              <StationBody entry={entry} position={index + 1} />
              {index < stations.length - 1 ? (
                <StepperSeparator state={entry.state} />
              ) : null}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>

      {current && (
        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
          {/* The WHOLE model, not `current.station`: the caption is chosen from
              whether this station's artefact has actually arrived, and the
              position alone cannot answer that. */}
          {journeyCaption(current, CASE_RESPONSE_TIME)}
        </p>
      )}
    </section>
  );
}
```

⚠️ `StepperItem` must accept and forward `data-station`, which the current markup carries. If Task 1's signature does not allow arbitrary `data-*` attributes, widen it to `React.ComponentProps<"li">` rather than dropping the attribute: something may key off it.

- [ ] **Step 4: Run the file and confirm everything passes**

Run: `npx vitest run components/journey/JourneyRail.test.tsx`

Expected: PASS, all tests including the two rewritten ones and both navigable-station tests.

⚠️ `"renders an href station as a plain anchor"` asserts `link?.textContent).toContain("Documents")`. With the anchor now wrapping the indicator too, the text content also contains the step number. `toContain` still passes. If you changed it to an exact match you have weakened it: revert.

- [ ] **Step 5: Prove the anchor rule still holds**

Run: `npx vitest run test/no-soft-nav-into-internal-routes.test.ts test/no-function-props-from-server-components.test.ts`

Expected: PASS. These are the two enforced guards this restyle is most likely to trip.

- [ ] **Step 6: Prove the rail still renders from a client component**

Run: `npx vitest run components/journey/JourneyRailClient.test.tsx`

Expected: PASS. This is the canary for an accidental `server-only` in the new graph.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "refactor(journey): restyle the rail to the stepper-02 look"
```

---

### Task 3: Verify across the six surfaces, then the gauntlet

**Files:** none changed unless a check fails.

- [ ] **Step 1: Full suite**

Run: `npx vitest run --reporter=json --outputFile=/Users/gabriel.guerin/.claude/jobs/da174f21/tmp/vitest-stepper.json`

Expected: exit 0. ⚠️ Read `numFailedTestSuites` and `numFailedTests` from the JSON, not the printed summary: a suite that crashes on import registers zero tests and still looks green.

- [ ] **Step 2: Typecheck, lint and both standalone guards**

Run: `npx tsc --noEmit`

Run: `npx biome check .`

Run: `npm run check:american-identifiers`

Run: `npm run check:no-em-dash`

⚠️ The last two are separate CI steps that CLAUDE.md's pre-PR list omits. Not `next lint`, which was removed in Next 16 and silently does nothing.

- [ ] **Step 3: Build**

Run: `npx next build`

⚠️ If it fails at `PrepareReturnForm.tsx:145` with `Response.json()` returning `unknown`, a regenerated `cloudflare-env.d.ts` is the cause. Delete that file to recover; do not change the call site.

- [ ] **Step 4: Look at it, at 375px and at desktop**

Start the dev server and open each surface that mounts the rail. There are six, and the list is in the spec. At minimum check:
- `/upload/<token>/questions` at **375px**: five `size-8` indicators is 160px of indicator, and the titles beneath ("AI review", "Questions") will wrap to two lines. Confirm they are legible and that the separators line up with the indicator centres rather than cutting through the titles.
- `/upload/<token>/return` at desktop: this is the paid close, so it gets looked at specifically.

Record what you saw. If the 375px result is poor, the escape hatch is already built: pass `responsive` to `Stepper` in `JourneyRail` and re-check. That is a one-prop change, and the spec explains why horizontal is the default rather than a constraint.

- [ ] **Step 5: Push and open the PR**

Run: `/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui push`

The PR title IS the squashed commit message and must be a Conventional Commit:

`refactor(journey): restyle the progress rail to the stepper-02 look`

The body must state: that `@stepperize/react` was deliberately NOT installed and why; that the tab semantics were deliberately not adopted and why; that vertical mode exists but is defaulted off, with the above-the-fold reason; and that two tests were rewritten because the restyle invalidated their structural assertions, naming which.

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
| --- | --- |
| `components/ui/stepper.tsx` stateless primitive | 1 |
| Three-state model mapping 1:1 to `JourneyStationState` | 1, 2 |
| `<ol>`/`<li>` not tablist | 1 (test), 2 |
| Tick for done | 1, 2 |
| CSS-only orientation, vertical available | 1 |
| Horizontal default with the above-the-fold reason | 2 |
| Anchors only, wrapping indicator + title | 2 |
| Public API unchanged | 2 (Interfaces) |
| No `@stepperize/react` | Global Constraints |
| Caption preserved verbatim | 2 Step 3 |
| Tests rewritten from structural to behavioural | 2 Step 1 |
| 375px risk | 3 Step 4 |
| Six mount sites unchanged | 3 Step 4 |

**Known soft spots, flagged rather than hidden:**

1. The separator's absolute positioning (`left-[calc(2rem+0.5rem)] right-2 top-4`) is arithmetic against a `size-8` indicator and a `gap-1.5` nav. If either changes, the line detaches from the indicator centres. jsdom cannot see this, so Task 3 Step 4 is the only check on it.
2. `StepperItem`'s prop type may need widening to `React.ComponentProps<"li">` to carry `data-station`. Task 2 Step 3 names this rather than assuming Task 1 got it right.
3. The `group-data-[orientation=...]` selectors in Task 1 depend on `group/stepper` being on the `Stepper` root. If a consumer renders `StepperNav` outside a `Stepper`, orientation silently does nothing. No test covers that misuse; it is out of scope for a single-consumer primitive.
4. Task 1's `responsive` prop has a test for neither branch, because it is CSS-only and jsdom computes no layout. It is built for the escape hatch in Task 3 Step 4 and is unused until then. If that bothers a reviewer, the honest answer is that its value is provable only in a browser.
