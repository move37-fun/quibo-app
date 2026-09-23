# Token journey flow fixes (PR 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the nine defects Gabriel reported in the stepped token journey, and the live under-claim beneath them where only a subbie's last uploaded bank account is ever reviewed.

**Architecture:** Three phases, each independently shippable. Phase A is eight UI fixes with no shared dependency, each traced to a single cause. Phase B replaces `loadCaseProposals`'s "newest batch only" rule with a merge across a lead's batches, deduped at the LINE level. Phase C adds the per-family "add more files" popovers, which are only safe once Phase B has landed.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest + Testing Library, Tailwind v4 (CSS-first), shadcn/ui `base-nova` on Base UI (`render` prop, never Radix `asChild`).

**Spec:** `docs/superpowers/specs/2026-09-16-token-journey-flow-fixes-design.md`

---

## Two spec amendments, decided while planning

Both came out of reading the code and both change what the spec says. They are recorded here and must be back-ported into the spec before Phase B starts.

### Amendment 1: dedupe at the LINE level, not by account label (replaces spec §3.3)

The spec said two batches are the same account when their `accountLabel` matches. That does not survive contact with the code:

- `AccountBlock.tsx` renders the label field as **"Which account? (optional)"**, and `store.ts` writes `account_label: input.accountLabel?.trim() || null`. Most real batches therefore have **no label at all**.
- `getBatch` does not even read the column back: its select is `id, lead_id, uploaded_at, files`, and `BatchRow` has no `accountLabel` field.
- Worse, the rule inverts under NULLs. "Newest per label" with every label NULL keeps exactly ONE batch, which is the defect this work exists to fix.

**The replacement rule: merge every batch's candidate lines, then drop exact duplicate lines.** Two lines are the same payment when `date`, `description` and `moneyOutPence` all match. This targets the actual harm (double-counted spend) rather than a proxy for it, needs no schema change and no label, and fails in the conservative direction: two genuinely distinct identical payments on one day at one merchant across two accounts collapse into one, which under-claims rather than over-claims.

It also composes with what already exists. Each batch still reconciles on its own, so the `Reconciled<T>` brand is untouched: this merges lines that are already branded, it never combines unreconciled transactions into a new whole.

### Amendment 2: `sourceFileIndex` survives only for the newest batch

A `CandidateLine.sourceFileIndex` is an index into **one batch's** file list, and `CaseProposals.ready` carries a single `batchId` that `StatementOpenerProvider` resolves those indexes against. Merged naively, a payment from batch B would open batch A's file at that index: the wrong document, presented as the source of a figure.

**Rule:** lines from the newest contributing batch keep their `sourceFileIndex`; lines from every other batch get `sourceFileIndex: null`, so `GroupLines` simply renders no "Statement" link for them (it already handles `line.sourceFileIndex ?? null`). `CaseProposals.batchId` stays the newest contributing batch.

This is invisible on the token questions page, which passes `batchId={null}` anyway because it has no session to authorise a file read.

### Consequent restructure

The spec put the merge and all nine UI fixes in one PR. Having sized the merge, that PR would be two PRs wearing one hat, and the money-path half deserves its own review. The phases below preserve Gabriel's stated order (merge before buttons) while letting the fixes he is actually blocked on ship first:

| Phase | Contents | Ships on its own? |
| --- | --- | --- |
| **A** | Spec 4.1 to 4.7 plus the shared collapsible | Yes, no dependency on B |
| **B** | Spec §3, the merge | Yes |
| **C** | Spec 4.8, the add-more popovers | Only after B |

---

## Global Constraints

- **Branch:** `fix/token-journey-flow-fixes`, off `develop`. Never commit to `develop` or `main` (enforced by `.claude/hooks/protect-branch.mjs`).
- **Spelling:** British English for prose and copy, **American English for every identifier**, always. `npm run check:american-identifiers` is its own CI step.
- **No em dashes** in strings or JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding tests. `npm run check:no-em-dash` fails the build. En dashes are untouched and legitimate.
- **Server Components pass no functions.** Any function prop crossing an RSC boundary throws at render as the masked React error #441, invisible to both tsc and the jsdom suite. Navigation targets cross as **strings**. Guarded by `test/no-function-props-from-server-components.test.ts`.
- **Every `/upload` path is a credential.** Navigate with a plain `<a>` (or Base UI's `render={<a />}`), never `<Link>` or `router.push`: a soft navigation carries a resident `fbevents.js` onto the destination. Guarded by `test/no-soft-nav-into-internal-routes.test.ts`.
- **Apostrophes in JSX text are the literal `’`**, never `&apos;`, in `ParseProgressList.tsx` and its neighbours. See `test/jsx-entity-whitespace.test.ts`.
- **Do not hand-roll a control's classes** in the customer flow. Use `components/ui/*`. Guarded by `test/customer-flow-size-scale.test.ts`.
- **Pre-PR gauntlet:** `npm test`, `npm run typecheck`, `npm run build`, `npm run check:american-identifiers`, `npm run check:no-em-dash`. Add `npm run preview` if anything the Cloudflare runtime sees changed.
- **Run `npm ci` in the worktree first.** A worktree without its own `node_modules` reports false typecheck and lint errors.
- **Use `/usr/bin/git`** in the worktree: the RTK hook rewrites bare `git` and the worktree guard refuses it.

---

# PHASE A: the eight UI fixes

No dependency on Phase B. Ship this first.

---

### Task 1: One collapsible section, with a chevron that actually turns

**Files:**
- Create: `components/ui/collapsible-section.tsx`
- Create: `components/ui/collapsible-section.test.tsx`
- Modify: `components/upload/DocumentFamilyGroup.tsx` (whole body)

**Interfaces:**
- Consumes: `components/ui/collapsible.tsx` (`Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`).
- Produces: `CollapsibleSection({ title, count?, defaultOpen?, trailing?, children })`. Task 11 passes `trailing`; PR 2 reuses the whole component for the questions page.

**The bug:** `DocumentFamilyGroup` puts `data-[panel-open]:rotate-180` on the `ChevronDown`, but Base UI stamps `data-panel-open` on the **trigger**. The selector never matches, the arrow never turns, and the section reads as inert. That is Gabriel's "I click the arrow, it opens the section, but nothing else happens".

- [ ] **Step 1: Write the failing test**

```tsx
// components/ui/collapsible-section.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CollapsibleSection } from "./collapsible-section";

describe("CollapsibleSection", () => {
  it("rotates its chevron off the trigger's own open state", () => {
    render(
      <CollapsibleSection title="Bank statements" count={3}>
        <p>rows</p>
      </CollapsibleSection>,
    );

    const trigger = screen.getByRole("button", { name: /Bank statements/ });
    // The chevron is a sibling INSIDE the trigger, so it can only react to the
    // trigger's own data attribute through a `group-` variant. Asserting the
    // pair together is what stops the two halves drifting apart again: a
    // `group-data-` class with no `group` ancestor is silently inert, which is
    // exactly the defect this component was extracted to fix.
    expect(trigger.className).toContain("group");
    const chevron = trigger.querySelector("svg");
    expect(chevron?.getAttribute("class")).toContain(
      "group-data-[panel-open]:rotate-180",
    );
  });

  it("shows the count in the trigger, and omits it entirely when undefined", () => {
    const { rerender } = render(
      <CollapsibleSection title="Bank statements" count={3}>
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(
      screen.getByRole("button", { name: "Bank statements (3)" }),
    ).toBeInTheDocument();

    rerender(
      <CollapsibleSection title="CIS statements">
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(
      screen.getByRole("button", { name: "CIS statements" }),
    ).toBeInTheDocument();
  });

  it("renders a trailing slot under the content", () => {
    render(
      <CollapsibleSection title="Bank statements" trailing={<button type="button">Add more</button>}>
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "Add more" })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/ui/collapsible-section.test.tsx`
Expected: FAIL, cannot resolve `./collapsible-section`.

- [ ] **Step 3: Write the component**

```tsx
// components/ui/collapsible-section.tsx
"use client";

import { ChevronDown } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/**
 * A titled disclosure with a chevron that turns: the one definition of the
 * shape four call sites were each hand-writing differently.
 *
 * ⛔ THE `group` ON THE TRIGGER IS LOAD-BEARING, NOT TIDINESS. Base UI stamps
 * `data-panel-open` on the TRIGGER, never on the icon inside it, so an icon
 * carrying a bare `data-[panel-open]:rotate-180` matches nothing and stays
 * frozen while the panel opens underneath it. The section then reads as inert,
 * which is exactly how it was reported (Gabriel, staging, 16 Sep 2026:
 * "I click the arrow, it opens the section, but nothing else happens").
 * `group` here plus `group-data-` on the icon is what couples them.
 *
 * `count` is OPTIONAL and omitting it renders no `(N)` at all, rather than
 * `(0)`: a group whose count is legitimately zero while its content reassures
 * ("We’ve got your CIS statements") must not contradict itself in its own
 * heading.
 *
 * `trailing` renders BELOW the content, inside the panel, so an action that
 * belongs to this section (Task 11's "Add more") is hidden with it rather than
 * left floating under a collapsed heading.
 */
export function CollapsibleSection({
  title,
  count,
  defaultOpen = true,
  trailing,
  className,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  trailing?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Collapsible
      data-slot="collapsible-section"
      defaultOpen={defaultOpen}
      className={className}
    >
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-sm font-semibold transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{count === undefined ? title : `${title} (${count})`}</span>
        {/* Decorative: the trigger's own role and open state already carry the
            meaning for a screen reader. */}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        {children}
        {trailing ? <div className="mt-3">{trailing}</div> : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run components/ui/collapsible-section.test.tsx`
Expected: PASS, 3 tests.

- [ ] **Step 5: Re-point `DocumentFamilyGroup` at it**

Replace the whole body of `components/upload/DocumentFamilyGroup.tsx`, keeping its exported name and props so no call site changes:

```tsx
"use client";

import { CollapsibleSection } from "@/components/ui/collapsible-section";

/**
 * One document family — CIS statements, bank statements or credit card
 * statements — behind a disclosure, so a long list does not push the rest of
 * the page down.
 *
 * *"Please also make each document type collapsible, such as bank statements
 * and credit card statements, so users do not need to scroll too much."*
 * (Gabriel, staging, 15 Sep 2026.)
 *
 * NOW A THIN NAME OVER `CollapsibleSection` (16 Sep 2026). It used to own its
 * own trigger and chevron, and the chevron never turned: see that component's
 * own doc for the `group` rule this delegation exists to stop re-breaking.
 *
 * ⚠️ DEFAULT OPEN, NOT CLOSED. Collapsing is a relief valve for a long list,
 * never the resting state a subbie lands on.
 *
 * ⚠️ `count` IS OPTIONAL. Pass `count={n || undefined}` wherever `0` is
 * reachable and should read as "nothing to count" rather than "we hold
 * nothing" — the CIS group's reassurance state is exactly that.
 */
export function DocumentFamilyGroup({
  title,
  count,
  defaultOpen = true,
  trailing,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <CollapsibleSection
      title={title}
      count={count}
      defaultOpen={defaultOpen}
      trailing={trailing}
      className="border-border border-b pb-4 last:border-b-0 last:pb-0"
    >
      {children}
    </CollapsibleSection>
  );
}
```

- [ ] **Step 6: Run the existing suite for the touched components**

Run: `npx vitest run components/upload/DocumentFamilyGroup.test.tsx components/upload/ParseProgressList.test.tsx components/ui/collapsible-section.test.tsx`
Expected: PASS. If `DocumentFamilyGroup.test.tsx` asserted the old frozen chevron class, update that assertion to the `group-data-` one: the old class was the bug.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add components/ui/collapsible-section.tsx components/ui/collapsible-section.test.tsx components/upload/DocumentFamilyGroup.tsx components/upload/DocumentFamilyGroup.test.tsx
/usr/bin/git commit -m "fix(upload): make the collapsible chevron turn, from one shared section"
```

---

### Task 2: The rail marks the step you are ON, not the furthest you have reached

**Files:**
- Modify: `lib/journey/stations.ts` (`journeyStationsFrom`, around line 458)
- Modify: `app/upload/[token]/cis/page.tsx`, `app/upload/[token]/bank/page.tsx`, `app/upload/[token]/review/page.tsx`, `app/upload/[token]/questions/page.tsx`, `app/upload/[token]/page.tsx`
- Test: `lib/journey/stations.test.ts`

**Interfaces:**
- Produces: `journeyStationsFrom(knowledge, position, { formReachable, stepped, here?, nav? })`. `here` is the station whose page is being drawn. Omitting it keeps today's behaviour exactly, which is what the calculator's rail relies on.

**The bug:** every station page passes one value as `position`:

```ts
furthestPosition("cis_documents", positionFromArtifacts(artifacts))
```

and that single value decides BOTH which station is `current` AND which stations are behind versus ahead. Stand on CIS with bank statements already sent and the rail lights Bank.

- [ ] **Step 1: Write the failing test**

Append to `lib/journey/stations.test.ts`:

```ts
describe("journeyStationsFrom with `here`", () => {
  const knowledge = {
    kind: "known" as const,
    artifacts: {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 0,
      answerCount: 0,
      declarationCount: 0,
    },
  };

  it("marks the station you are on, not the furthest you have reached", () => {
    // Bank statements have arrived, so the artefacts put the position at
    // `ai_review` — but the subbie is standing on the CIS page.
    const stations = journeyStationsFrom(knowledge, "ai_review", {
      formReachable: false,
      stepped: true,
      here: "cis_documents",
      nav: { kind: "token", token: "tok", here: "cis_documents" },
    });

    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.cis_documents.state).toBe("current");
    expect(byId.bank_documents.state).toBe("done");
    // Still reached, so still not `upcoming`: the furthest station keeps its
    // resolved state rather than falling off the end of the comparison.
    expect(byId.ai_review.state).not.toBe("upcoming");
    expect(byId.questions.state).toBe("upcoming");
  });

  it("still links the stations you are not standing on", () => {
    const stations = journeyStationsFrom(knowledge, "ai_review", {
      formReachable: false,
      stepped: true,
      here: "cis_documents",
      nav: { kind: "token", token: "tok", here: "cis_documents" },
    });
    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.bank_documents.nav).toBeDefined();
    // No self-link for the page being drawn.
    expect(byId.cis_documents.nav).toBeUndefined();
  });

  it("is unchanged when no `here` is given", () => {
    const without = journeyStationsFrom(knowledge, "bank_documents", {
      formReachable: false,
      stepped: true,
    });
    expect(without?.find((s) => s.state === "current")?.station).toBe(
      "bank_documents",
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/journey/stations.test.ts`
Expected: FAIL. `cis_documents` is `done`, `ai_review` is `current`, and `here` is not an accepted option (a type error too).

- [ ] **Step 3: Implement**

In `lib/journey/stations.ts`, add `here` to the options and split the two indexes:

```ts
export function journeyStationsFrom(
  knowledge: JourneyKnowledge,
  position: JourneyStation | null,
  options: {
    formReachable: boolean;
    // Required, not optional with a default: a caller that forgets it is a
    // compile error, not a silently unstepped rail.
    stepped: boolean;
    /**
     * The station whose own page is being drawn, when one is.
     *
     * ⚠️ TWO QUESTIONS, NOT ONE, AND THEY HAVE DIFFERENT ANSWERS. `position`
     * answers "how far has this case got", which drives done / upcoming and
     * must stay monotone so the rail never walks backwards. `here` answers
     * "which page is the reader looking at", which drives the current marker.
     * Collapsing them is what lit "Bank documents" while a subbie stood on the
     * CIS page, having sent their bank statements earlier (Gabriel, staging,
     * 16 Sep 2026).
     *
     * Absent on the calculator's rail, which has no page of its own on the
     * line; there the position IS the answer to both, and the behaviour is
     * unchanged.
     */
    here?: JourneyStation;
    nav?: JourneyNavSource;
  },
): JourneyRailModel[] | null {
  if (knowledge.kind === "unreadable") return null;
  if (!position) return null;

  const stations = JOURNEY_STATIONS.filter(
    (s) => s !== "form" || options.formReachable,
  );

  // A `form` position with the form closed would index to -1 and mark every
  // station upcoming. Clamp to the last station we are actually drawing.
  const raw = stations.indexOf(position);
  const reached = raw === -1 ? stations.length - 1 : raw;

  // Same clamp, same reason: a `here` we are not drawing (the form, with the
  // form closed) falls back to the reached position rather than marking
  // nothing current.
  const rawHere = options.here ? stations.indexOf(options.here) : -1;
  const current = rawHere === -1 ? reached : rawHere;

  return stations.map((station, i) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    state:
      i === current
        ? "current"
        : // `<=` rather than `<`, and that is what keeps the FURTHEST station
          // resolved when the reader is standing behind it. With `here`
          // absent the two indexes are equal, the first branch already caught
          // `i === reached`, and this behaves exactly as `<` did.
          i <= reached
          ? hasArtifact(station, knowledge)
            ? "done"
            : "passed_without_sending"
          : "upcoming",
    artifactPresent: hasArtifact(station, knowledge),
    nav: navFor(station, position, options.nav, options.stepped),
  }));
}
```

⚠️ Check `navFor`'s real signature in the file before editing: it gained a `stepped` argument in #568. Keep the call exactly as it already is; only the surrounding function changes.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/journey/stations.test.ts`
Expected: PASS.

- [ ] **Step 5: Pass `here` from all five pages**

In each of `app/upload/[token]/cis/page.tsx`, `bank/page.tsx`, `review/page.tsx`, `questions/page.tsx` and `page.tsx`, add `here` to the options object already being passed, matching the `nav.here` immediately below it. For example, in `cis/page.tsx`:

```ts
const stations = artifacts
  ? journeyStationsFrom(
      knowledge,
      furthestPosition("cis_documents", positionFromArtifacts(artifacts)),
      {
        formReachable: PAPER_POST_FLOW_ENABLED,
        stepped: TOKEN_JOURNEY_STEPPED,
        // The page you are ON. The position above stays the furthest the case
        // has reached, so the rail is still monotone; this is what stops it
        // lighting a station you are not standing on.
        here: "cis_documents",
        nav: { kind: "token", token, here: "cis_documents" },
      },
    )
  : null;
```

Use each page's own station id: `bank_documents`, `ai_review`, `questions`, and `cis_documents` for the index page.

- [ ] **Step 6: Run the page suites**

Run: `npx vitest run app/upload lib/journey`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add lib/journey/stations.ts lib/journey/stations.test.ts "app/upload/[token]"
/usr/bin/git commit -m "fix(journey): light the station you are standing on, not the furthest you reached"
```

---

### Task 3: The skip control disappears once statements have arrived

**Files:**
- Modify: `components/upload/CisStepBody.tsx`
- Modify: `app/upload/[token]/cis/page.tsx`, `app/upload/[token]/page.tsx` (pass the new prop)
- Test: `components/upload/CisStepBody.test.tsx` (create if absent), `app/upload/[token]/cis/page.test.tsx`

**Interfaces:**
- Produces: `CisStepBody({ token, status, stations, stepped, cisDocumentsReceived })`.

**The bug:** `CisSkipButton` is a **sibling** of the form inside the `status === "valid"` branch, so the form swapping to its own `sent` panel leaves the button on screen, and nothing consults whether statements ever arrived. That is both halves of Gabriel's report: it shows straight after submitting, and it is still there on returning later.

- [ ] **Step 1: Write the failing test**

```tsx
// components/upload/CisStepBody.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CisStepBody } from "./CisStepBody";

const base = {
  token: "tok",
  status: "valid" as const,
  stations: null,
  stepped: true,
};

describe("CisStepBody", () => {
  it("offers the skip control while we hold no CIS statements", () => {
    render(<CisStepBody {...base} cisDocumentsReceived={false} />);
    expect(
      screen.getByRole("button", { name: /no CIS statements/i }),
    ).toBeInTheDocument();
  });

  it("withholds it once statements have arrived", () => {
    // The subbie has sent them. Offering to say they have none is a control
    // that contradicts what we are holding, and pressing it would record a
    // skip against a case whose statements are already in hand.
    render(<CisStepBody {...base} cisDocumentsReceived={true} />);
    expect(
      screen.queryByRole("button", { name: /no CIS statements/i }),
    ).not.toBeInTheDocument();
  });

  it("still offers the way onward once statements have arrived", () => {
    render(<CisStepBody {...base} cisDocumentsReceived={true} />);
    expect(
      screen.getByRole("link", { name: /send your bank statements/i }),
    ).toBeInTheDocument();
  });
});
```

⚠️ The third assertion uses `role="link"`. `Button` with `render={<a href=… />}` produces an anchor; PR #474 fixed Base UI stamping `role="button"` on it. Check `components/ui/button.test.tsx` for the role this repo's Button currently produces and match it rather than assuming.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/upload/CisStepBody.test.tsx`
Expected: FAIL, `cisDocumentsReceived` is not a prop (type error) and the button renders in both cases.

- [ ] **Step 3: Implement**

In `components/upload/CisStepBody.tsx`, add the prop and gate the control:

```tsx
export function CisStepBody({
  token,
  status,
  stations,
  stepped,
  cisDocumentsReceived,
}: {
  token: string;
  status: ResolveTokenResult["status"];
  stations: JourneyRailModel[] | null;
  stepped: boolean;
  /**
   * Whether either CIS arrival marker has fired for this case.
   *
   * ⚠️ FALSE WHEN UNKNOWN, AND THAT DIRECTION IS DELIBERATE. An unreadable
   * artefact read must still leave a subbie who genuinely has nothing to send
   * a way past this step; withholding the control on a failed read would
   * strand exactly the person it was built for. Showing it to someone who has
   * already sent statements is the milder failure, and the caller only ever
   * passes `false` here when it could not read, not when it read "no".
   */
  cisDocumentsReceived: boolean;
}) {
```

and wrap the existing skip block:

```tsx
{/* THE SKIP CONTROL — gated on `stepped`, and now also withheld once the
    statements are actually here. It used to be a plain sibling of the form,
    so it survived the form swapping to its own acknowledgement and was still
    there on a later visit: a button offering to say "I have none" directly
    below a list of the twelve we hold (Gabriel, staging, 16 Sep 2026).
    `CisSkipButton` records `cis_skipped_at`, which is what lets the rail draw
    `passed_without_sending`; recording one against a case whose statements
    have arrived would make that marker lie. */}
{stepped && !cisDocumentsReceived && (
  <div className="mt-4 text-center">
    <CisSkipButton
      token={token}
      nextHref={`/upload/${encodeURIComponent(token)}/bank`}
    />
  </div>
)}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/upload/CisStepBody.test.tsx`
Expected: PASS, 3 tests.

- [ ] **Step 5: Pass it from both pages**

In `app/upload/[token]/cis/page.tsx` and `app/upload/[token]/page.tsx`, at the `<CisStepBody ... />` mount:

```tsx
cisDocumentsReceived={artifacts?.cisDocumentsReceived ?? false}
```

`artifacts` is already in scope on both (it is what `knowledge` is built from).

- [ ] **Step 6: Run the page suites**

Run: `npx vitest run app/upload components/upload`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add components/upload/CisStepBody.tsx components/upload/CisStepBody.test.tsx "app/upload/[token]"
/usr/bin/git commit -m "fix(upload): stop offering to skip CIS statements we are already holding"
```

---

### Task 4: Submitting CIS statements goes to the bank step, with no interstitial

**Files:**
- Modify: `components/cis-documents/CisStatementUploadForm.tsx`
- Modify: `components/upload/CisStepBody.tsx` (pass `doneHref` when stepped)
- Test: `components/cis-documents/CisStatementUploadForm.test.tsx`

**Interfaces:**
- Produces: `CisStatementUploadForm({ ownership, onDone?, onSkip?, doneHref? })`. `doneHref` is a **string**, never a callback: the mounting page is a Server Component.

**The bug:** the form renders its "Statements received. They’re with us securely. Next we’ll ask for your bank statements." panel whenever it has no `onDone`. The form's own comment already states the rule it is breaking: *"ADVANCING IS THE CONFIRMATION... where there is a next step, moving to it already tells the subbie the statements arrived."* The stepped journey gave this step a next step and nobody revisited it.

- [ ] **Step 1: Write the failing test**

Append to `components/cis-documents/CisStatementUploadForm.test.tsx`:

```tsx
it("navigates onward instead of showing an acknowledgement when given a doneHref", async () => {
  const assign = vi.fn();
  // jsdom will not let the real `window.location.assign` be observed, so the
  // suite replaces it. This is the same seam the other navigation tests here
  // already use — follow whatever this file does today rather than adding a
  // second style.
  vi.stubGlobal("location", { ...window.location, assign });

  renderForm({ doneHref: "/upload/tok/bank" });
  await submitWithOneFile();

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/upload/tok/bank"));
  expect(screen.queryByText(/Statements received/i)).not.toBeInTheDocument();
});

it("still shows the acknowledgement where there is nowhere to go", async () => {
  renderForm({});
  await submitWithOneFile();
  expect(await screen.findByText(/Statements received/i)).toBeInTheDocument();
});
```

⚠️ `renderForm` and `submitWithOneFile` are placeholders for this file's existing helpers. Read the top of the test file and use what is there; do not introduce new helpers.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/cis-documents/CisStatementUploadForm.test.tsx`
Expected: FAIL, `doneHref` is not a prop and the acknowledgement renders.

- [ ] **Step 3: Implement**

Add the prop beside `onDone`:

```tsx
  /**
   * Where to go when the statements land, for a host that cannot pass a
   * function.
   *
   * ⛔ A STRING, NEVER A CALLBACK, and that is a hard constraint rather than a
   * style choice: the stepped CIS page is a Server Component, and any function
   * crossing that boundary throws at render as the masked React error #441 —
   * which type-checks, and which the jsdom tests cannot see because they
   * render this form directly rather than across an RSC boundary.
   *
   * A DOCUMENT navigation, never a soft one: `/upload` paths are credentials,
   * and a soft navigation carries a resident fbevents.js onto the destination.
   */
  doneHref?: string;
```

and in `onSubmit`, replace the tail:

```tsx
    // ADVANCING IS THE CONFIRMATION (James, 11 Sep 2026): where there is a next
    // step, moving to it already tells the subbie the statements arrived, so a
    // separate "Statements received" screen is a click that says nothing new.
    // The stepped journey gave this step a next step (16 Sep 2026), which is
    // what `doneHref` carries.
    if (onDone) {
      onDone();
      return;
    }
    if (doneHref) {
      window.location.assign(doneHref);
      return;
    }
    // Only where there is genuinely nowhere to go: the flag-off index page,
    // whose way onward is its own control. Then this panel is the only
    // acknowledgement the subbie ever gets, so it still renders.
    setSent(true);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/cis-documents/CisStatementUploadForm.test.tsx`
Expected: PASS.

- [ ] **Step 5: Pass it from the stepped step only**

In `components/upload/CisStepBody.tsx`:

```tsx
<CisStatementUploadForm
  ownership={{ kind: "token", token }}
  // Only the stepped journey has a next step to advance to. The flag-off
  // index page keeps the acknowledgement panel, because its own "Next"
  // button below is the only way onward and navigating away from it would
  // skip the page's own control.
  doneHref={
    stepped ? `/upload/${encodeURIComponent(token)}/bank` : undefined
  }
/>
```

- [ ] **Step 6: Run the suites and the RSC guard**

Run: `npx vitest run components/cis-documents components/upload test/no-function-props-from-server-components.test.ts test/no-soft-nav-into-internal-routes.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add components/cis-documents/CisStatementUploadForm.tsx components/cis-documents/CisStatementUploadForm.test.tsx components/upload/CisStepBody.tsx
/usr/bin/git commit -m "fix(upload): let a sent CIS statement carry the subbie straight to the bank step"
```

---

### Task 5: The bank step offers a way to the review step

**Files:**
- Modify: `components/bank-statements/StatementUploadForm.tsx` (the `sent` panel, around line 303)
- Modify: `app/upload/[token]/bank/page.tsx`
- Test: `components/bank-statements/StatementUploadForm.test.tsx`

**Interfaces:**
- Produces: `StatementUploadForm({ ownership, onDone?, onSkip?, nextHref? })`. A **string**, same RSC reason as Task 4.

**The bug:** the success panel renders its "Continue" only when it has an `onDone`, and the bank page (a Server Component) passes none. So the only control is "Add another account", and the review step is reachable only by reloading. Reloading legitimately re-serves the BANK page under the step guard's behind-is-served rule, which is why the heading then disagrees with the rail: **this is also the "wrong page title after reloading" report**, and no title logic changes.

- [ ] **Step 1: Write the failing test**

```tsx
it("offers the review step after a send when given a nextHref", async () => {
  renderForm({ nextHref: "/upload/tok/review" });
  await sendOneAccount();

  const next = await screen.findByRole("link", { name: /what we found/i });
  expect(next).toHaveAttribute("href", "/upload/tok/review");
  // The secondary action survives: several accounts is still the common case.
  expect(
    screen.getByRole("button", { name: /add another account/i }),
  ).toBeInTheDocument();
});

it("shows no onward control where there is nowhere to go", async () => {
  renderForm({});
  await sendOneAccount();
  expect(
    screen.queryByRole("link", { name: /what we found/i }),
  ).not.toBeInTheDocument();
});
```

⚠️ `renderForm` / `sendOneAccount` again stand in for this file's existing helpers; its header doc describes the partial-send fixture at line ~301. Reuse them.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/bank-statements/StatementUploadForm.test.tsx`
Expected: FAIL, no such prop and no such link.

- [ ] **Step 3: Implement**

Add the prop, and render it in the `sent` panel beside "Add another account":

```tsx
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={addAnother}
            className="w-auto"
          >
            Add another account
          </Button>
          {/* THE WAY ONWARD, and the fix for a dead end rather than a
              convenience. Without it the only control here was "Add another
              account", so a subbie who had finished could reach the review
              step only by reloading — which correctly re-serves THIS page, so
              its heading then disagreed with the rail (Gabriel, staging, 16
              Sep 2026, reported as a wrong page title).

              A plain anchor through Base UI's `render` prop, never a <Link>:
              /upload paths are credentials. */}
          {nextHref && (
            <Button
              type="button"
              className="w-auto"
              render={<a href={nextHref} />}
            >
              Next: see what we found
            </Button>
          )}
          {/* Only where the host HAS a next step as a callback. */}
          {onDone && (
            <Button type="button" onClick={onDone} className="w-auto">
              Continue →
            </Button>
          )}
        </div>
```

Also soften the panel's copy, which currently ends "...Add them now." with no onward hint:

```tsx
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Got statements from another bank
          account? Add them now
          {onDone || nextHref
            ? ", otherwise there's one last step to finish."
            : "."}
        </p>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/bank-statements/StatementUploadForm.test.tsx`
Expected: PASS.

- [ ] **Step 5: Pass it from the bank page**

In `app/upload/[token]/bank/page.tsx`, at the `<StatementUploadForm ... />` mount:

```tsx
<StatementUploadForm
  ownership={{ kind: "token", token }}
  // Only on the stepped journey: `/review` 404s while the flag is off.
  nextHref={
    TOKEN_JOURNEY_STEPPED
      ? `/upload/${encodeURIComponent(token)}/review`
      : undefined
  }
/>
```

Import `TOKEN_JOURNEY_STEPPED` from `@/config/token-journey` if the file does not already.

⚠️ Remove the module doc's now-false claim that this page has "NO ONWARD CONTROL, DELIBERATELY". Replace it with why it has one: the review step is a place now, and the panel's dead end was the defect.

- [ ] **Step 6: Run the suites**

Run: `npx vitest run components/bank-statements app/upload test/no-soft-nav-into-internal-routes.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add components/bank-statements/StatementUploadForm.tsx components/bank-statements/StatementUploadForm.test.tsx "app/upload/[token]/bank/page.tsx"
/usr/bin/git commit -m "fix(upload): give a sent bank statement a way to the review step"
```

---

### Task 6: "Check again" matches "Next"

**Files:**
- Modify: `components/upload/ParseProgressList.tsx` (the `outstanding(progress)` button, around line 723)
- Test: `components/upload/ParseProgressList.test.tsx`

**The bug:** Next is a `<Button>`; Check again is a hand-rolled `<button className="border-border text-foreground hover:bg-muted mt-4 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-60">`. Different padding, different height. `test/customer-flow-size-scale.test.ts` exists to stop exactly this and missed it only because the string used neither of the two patterns it bans.

- [ ] **Step 1: Write the failing test**

```tsx
it("renders Check again through the shared Button, so it matches Next", async () => {
  renderList({ categorised: "running", files: [{ name: "a.pdf", state: "waiting" }] });
  const button = await screen.findByRole("button", { name: /check again/i });
  // The shared Button stamps its own slot; a hand-rolled <button> does not.
  expect(button).toHaveAttribute("data-slot", "button");
});
```

⚠️ Confirm the attribute `components/ui/button.tsx` actually stamps (`data-slot="button"`) before relying on it, and match this file's existing `renderList` helper and fixture shape.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: FAIL, no `data-slot` on the raw element.

- [ ] **Step 3: Implement**

```tsx
          {outstanding(progress) && (
            <Button
              type="button"
              variant="outline"
              className="mt-4"
              onClick={() => restartRef.current?.()}
              disabled={checking}
            >
              {checking ? "Checking…" : "Check again"}
            </Button>
          )}
```

`Button` is already imported in this file (Task 6 of #568 added it for the Next control).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx test/customer-flow-size-scale.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add components/upload/ParseProgressList.tsx components/upload/ParseProgressList.test.tsx
/usr/bin/git commit -m "fix(upload): put Check again on the shared button scale"
```

---

### Task 7: A spinner while the payments are being sorted

**Files:**
- Modify: `components/upload/ParseProgressList.tsx` (the `categorised === "running"` line, around line 628)
- Test: `components/upload/ParseProgressList.test.tsx`

**The report:** with Next disabled and a static line of text, it looks like nothing is happening. Next staying disabled is correct and does not change.

- [ ] **Step 1: Write the failing test**

```tsx
it("shows a spinner beside the sorting line, and only while it is running", async () => {
  const { rerender } = renderList({ categorised: "running", files: [] });
  const status = await screen.findByText(/Sorting the payments/i);
  expect(status.querySelector('[data-slot="spinner"]')).not.toBeNull();

  rerender(listWith({ categorised: "done", files: [] }));
  expect(screen.queryByText(/Sorting the payments/i)).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: FAIL, no spinner element.

- [ ] **Step 3: Implement**

```tsx
          {progress.categorised === "running" && (
            <p
              className="text-muted-foreground mt-4 flex items-center gap-2 text-sm"
              role="status"
            >
              {/* ⚠️ NOT A PROGRESS INDICATOR, and the distinction is this
                  file's own standing rule (⛔ NO PERCENTAGE, NO PROGRESS BAR,
                  NO SPINNER-AS-PROGRESS). This says "something is running",
                  which is true; it claims no fraction of the work is done. The
                  per-file rows above still carry the real state. It is here
                  because the Next control below is correctly disabled while
                  this runs, and a disabled button under a static line reads as
                  a frozen page.

                  `role="presentation"` overrides the Spinner's own
                  `role="status"`: the paragraph is already the live region,
                  and nesting two would announce it twice. */}
              <Spinner aria-hidden="true" role="presentation" />
              Sorting the payments we found into categories…
            </p>
          )}
```

Add `import { Spinner } from "@/components/ui/spinner";` at the top.

⚠️ The ellipsis and the apostrophes in this file are literal characters, never HTML entities. See the file's own note and `test/jsx-entity-whitespace.test.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx test/jsx-entity-whitespace.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add components/upload/ParseProgressList.tsx components/upload/ParseProgressList.test.tsx
/usr/bin/git commit -m "fix(upload): show that sorting is actually running"
```

---

### Task 8: Phase A gauntlet and PR

- [ ] **Step 1: Install, if this worktree has no `node_modules`**

Run: `npm ci`
Expected: completes on Node 24.x (`.nvmrc`). A shell on Node 25 fails here, blames jsdom, and leaves a stale tree that then runs green against OLD versions.

- [ ] **Step 2: Run the full gauntlet, one command at a time**

```bash
npm test
npm run typecheck
npm run build
npm run check:american-identifiers
npm run check:no-em-dash
```

Expected: all pass. Do not run `typecheck` alongside a backgrounded `build`: tsc reads `.next/types` mid-write and invents errors.

⚠️ Assert `numFailedTestSuites` rather than trusting the printed pass count: a suite that crashes on import registers zero tests and still looks green. `npx vitest run --reporter=json` if in any doubt.

- [ ] **Step 3: Open the PR**

Title (this is the squashed commit message): `fix(journey): fix the stepped token journey's dead ends, wrong rail state and frozen chevron`

Body: link the spec, list the seven fixes against Gabriel's reports, and state plainly that the "wrong page title" report was a missing control rather than a title bug.

---

# PHASE B: the batch merge

Ships on its own. Nothing in Phase A depends on it; Phase C does.

---

### Task 9: Drop duplicate payment lines

**Files:**
- Create: `lib/expense-categorize/dedupe-lines.ts`
- Create: `lib/expense-categorize/dedupe-lines.test.ts`

**Interfaces:**
- Consumes: `CandidateLine` from `lib/expense-categorize/types.ts` (`{ date: string; description: string; moneyOutPence: Pence; sourceFileIndex?: number | null }`).
- Produces: `dedupeCandidateLines(lines: readonly CandidateLine[]): readonly CandidateLine[]`. Task 10 calls it on the concatenation of every contributing batch's lines, before `groupCandidates`.

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-categorize/dedupe-lines.test.ts
import { describe, expect, it } from "vitest";
import { dedupeCandidateLines } from "./dedupe-lines";
import type { CandidateLine } from "./types";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
  sourceFileIndex: number | null = null,
): CandidateLine => ({
  date,
  description,
  moneyOutPence: moneyOutPence as CandidateLine["moneyOutPence"],
  sourceFileIndex,
});

describe("dedupeCandidateLines", () => {
  it("keeps one copy of the same payment sent twice", () => {
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX 1234", 4200, 0),
      line("2025-06-01", "SCREWFIX 1234", 4200, null),
    ]);
    expect(out).toHaveLength(1);
    // The FIRST wins, and the caller orders the newest batch first, so the
    // surviving line is the one whose sourceFileIndex can still be resolved.
    expect(out[0].sourceFileIndex).toBe(0);
  });

  it("keeps two genuinely different payments", () => {
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX 1234", 4200),
      line("2025-06-02", "SCREWFIX 1234", 4200),
      line("2025-06-01", "SCREWFIX 1234", 4300),
      line("2025-06-01", "TOOLSTATION 99", 4200),
    ]);
    expect(out).toHaveLength(4);
  });

  it("treats descriptions differing only in case and spacing as the same payment", () => {
    // The same statement re-sent can be transcribed with different whitespace
    // by a second parse run; a dedupe that missed that would double-count the
    // whole re-upload, which is the failure this function exists to prevent.
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX  1234", 4200),
      line("2025-06-01", "screwfix 1234", 4200),
    ]);
    expect(out).toHaveLength(1);
  });

  it("is a no-op on an empty list", () => {
    expect(dedupeCandidateLines([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/expense-categorize/dedupe-lines.test.ts`
Expected: FAIL, cannot resolve `./dedupe-lines`.

- [ ] **Step 3: Implement**

```ts
// lib/expense-categorize/dedupe-lines.ts
import type { CandidateLine } from "./types";

/**
 * Drop lines that are the same payment seen twice.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS, AND WHY IT DEDUPES LINES RATHER THAN BATCHES
 * ---------------------------------------------------------------------------
 * `loadCaseProposals` merges every batch a lead has sent (16 Sep 2026), because
 * one submit posts ONE BATCH PER ACCOUNT and taking only the newest silently
 * dropped every account but the last. Merging reopens the opposite risk: a
 * subbie who re-sends a statement that already parsed would have its payments
 * counted twice, which OVERSTATES a refund — a worse failure than the
 * under-claim being fixed.
 *
 * The obvious guard, "one batch per account label", does not work here. The
 * label is optional (`AccountBlock`: "Which account? (optional)") and is NULL
 * on most real batches, so keying on it would collapse every unlabelled batch
 * into one and reintroduce the original defect for the common case.
 *
 * So the identity is the PAYMENT: same date, same normalised narrative, same
 * pence. That targets the actual harm rather than a proxy for it, and needs no
 * column, no schema change and no label.
 *
 * ⚠️ IT FAILS TOWARDS UNDER-CLAIMING, DELIBERATELY. Two genuinely distinct
 * payments of the same amount, on the same day, at the same merchant, across
 * two different accounts collapse into one. That is a real loss and the right
 * direction: the subbie sees every payment behind a group before answering
 * (`GroupLines`), so an absence is visible and correctable, whereas a phantom
 * duplicate is invisible and lands on a return.
 *
 * FIRST OCCURRENCE WINS. The caller passes batches newest-first, so the
 * surviving copy is the one whose `sourceFileIndex` still resolves against
 * `CaseProposals.batchId`.
 */
export function dedupeCandidateLines(
  lines: readonly CandidateLine[],
): readonly CandidateLine[] {
  const seen = new Set<string>();
  const out: CandidateLine[] = [];
  for (const line of lines) {
    // Whitespace and case only. NOT `normalizeNarrative`, which is the
    // MERCHANT key: it deliberately strips the trailing digits that
    // distinguish two different card terminals, so two unrelated payments of
    // the same amount on the same day would read as one.
    const narrative = line.description.trim().replace(/\s+/g, " ").toLowerCase();
    const key = `${line.date}|${narrative}|${line.moneyOutPence}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
```

⚠️ Before committing, open `lib/expense-categorize/merchant.ts` and confirm what `normalizeNarrative` actually strips. If it does NOT strip anything that distinguishes two real payments, prefer it over the local normalisation and delete the comment; if it does, keep this local one and keep the comment.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/expense-categorize/dedupe-lines.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/expense-categorize/dedupe-lines.ts lib/expense-categorize/dedupe-lines.test.ts
/usr/bin/git commit -m "feat(expenses): drop duplicate payment lines when statements are merged"
```

---

### Task 10: `loadCaseProposals` reads every batch, not just the newest

**Files:**
- Modify: `lib/live-questions/case-proposals.ts` (`loadCaseProposals`, from the "Rule 1" comment down)
- Test: `lib/live-questions/case-proposals.test.ts`

**Interfaces:**
- Consumes: `dedupeCandidateLines` (Task 9); `store.listBatchIdsForLead` (newest-first, `null` on read failure); `store.getBatch`; `getParsedStatementsForBatch`; `getProposalsForBatch`; `summarizeParsedFiles`; `assessBatchForGrouping`; `candidateLinesForVerdict`; `groupCandidates`; `summarizeProposals`.
- Produces: the unchanged `CaseProposals` shape. `batchId` is the newest **contributing** batch; `fileCount` is the sum across contributing batches; `uploadedAt` is the newest contributing batch's.

**What makes this safe:** `summarizeProposals` already resolves duplicate merchant keys by latest `proposedAt`, and it already sorts its input itself rather than trusting the caller's order. So concatenated proposal rows from several batches need no change there at all: read its comment at `lib/bank-statements/proposal-status.ts:157` before touching anything.

- [ ] **Step 1: Write the failing test**

Append to `lib/live-questions/case-proposals.test.ts`, following that file's existing store-stub pattern:

```ts
describe("loadCaseProposals across several batches", () => {
  it("includes every account, not just the newest batch", async () => {
    // One submit, two accounts: the exact shape StatementUploadForm produces,
    // since one account is one batch and one POST.
    stubBatches([
      { id: "b2", lines: [["2025-06-02", "TOOLSTATION 99", 3000]] },
      { id: "b1", lines: [["2025-06-01", "SCREWFIX 1234", 4200]] },
    ]);

    const out = await loadCaseProposals("lead-1");

    expect(out.kind).toBe("ready");
    const keys = out.kind === "ready" ? out.proposals.map((p) => p.group.merchantKey) : [];
    expect(keys).toHaveLength(2);
  });

  it("counts one merchant once when it appears in both accounts", async () => {
    stubBatches([
      { id: "b2", lines: [["2025-06-02", "SCREWFIX 1234", 3000]] },
      { id: "b1", lines: [["2025-06-01", "SCREWFIX 1234", 4200]] },
    ]);

    const out = await loadCaseProposals("lead-1");

    // ONE group spanning both accounts, not two cards for one merchant.
    expect(out.kind === "ready" && out.proposals).toHaveLength(1);
    expect(
      out.kind === "ready" && out.proposals[0].group.lines,
    ).toHaveLength(2);
  });

  it("does not double-count the same statement sent twice", async () => {
    stubBatches([
      { id: "b2", lines: [["2025-06-01", "SCREWFIX 1234", 4200]] },
      { id: "b1", lines: [["2025-06-01", "SCREWFIX 1234", 4200]] },
    ]);

    const out = await loadCaseProposals("lead-1");

    expect(out.kind === "ready" && out.proposals[0].group.lines).toHaveLength(1);
    expect(out.kind === "ready" && out.proposals[0].group.totalPence).toBe(4200);
  });

  it("reports unavailable when ANY batch read fails", async () => {
    // A partial merge that quietly dropped an unreadable batch would
    // under-claim in exactly the way this whole change exists to stop.
    stubBatches([
      { id: "b2", lines: [["2025-06-02", "TOOLSTATION 99", 3000]] },
      { id: "b1", unreadable: true },
    ]);

    expect((await loadCaseProposals("lead-1")).kind).toBe("unavailable");
  });

  it("keeps sourceFileIndex only for the newest contributing batch", async () => {
    // An index addresses ONE batch's file list, and `CaseProposals.batchId`
    // names the batch the opener resolves against. A kept index from another
    // batch would open the wrong document as the source of a figure.
    stubBatches([
      { id: "b2", lines: [["2025-06-02", "TOOLSTATION 99", 3000]] },
      { id: "b1", lines: [["2025-06-01", "SCREWFIX 1234", 4200]] },
    ]);

    const out = await loadCaseProposals("lead-1");
    expect(out.kind === "ready" && out.batchId).toBe("b2");

    const older =
      out.kind === "ready"
        ? out.proposals.find((p) => p.group.exampleDescription.includes("SCREWFIX"))
        : undefined;
    expect(older?.group.lines[0].sourceFileIndex ?? null).toBeNull();
  });

  it("still reports awaiting_processing when no batch is usable", async () => {
    stubBatches([{ id: "b1", unreconciled: true }]);
    expect((await loadCaseProposals("lead-1")).kind).toBe("awaiting_processing");
  });
});
```

⚠️ `stubBatches` is a helper you will need to write against this file's EXISTING stub style; read the top of `case-proposals.test.ts` first and extend what is there rather than inventing a parallel fixture system.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/case-proposals.test.ts`
Expected: FAIL. The first test returns one proposal, not two.

- [ ] **Step 3: Implement**

Replace the body of `loadCaseProposals` from the "Rule 1" comment onwards. The per-batch work is unchanged and moves into a loop; only the merge is new:

```ts
  const store = getBankStatementStore();

  // ⚠️ EVERY BATCH, NEWEST FIRST — NOT THE NEWEST BATCH (changed 16 Sep 2026).
  // `listBatchIdsForLead` is newest-first and returns `null` (never `[]`) on a
  // read failure.
  //
  // THE OLD RULE WAS "NEWEST ONLY", AND IT WAS RIGHT WHEN A BATCH MEANT "THIS
  // SUBBIE'S STATEMENTS". It stopped being right on 11 Sep 2026, when several
  // accounts began stacking on one form: one account is ONE BATCH AND ONE POST
  // (StatementUploadForm's own module doc, and it must stay that way — a batch
  // carries a single accountLabel and period, and MAX_STATEMENT_TOTAL_MB is
  // sized for one request). So a submit naming three accounts creates three
  // batches, and taking the newest asked the subbie about ONE of their
  // accounts while the others were stored, parsed, disclosed to the processor,
  // charged for, and never mentioned again. That is precisely the harm the
  // supersede rule's own rationale describes: "an invisible under-claim behind
  // two healthy-looking surfaces".
  //
  // The double-counting risk merging reopens is handled at the LINE level by
  // `dedupeCandidateLines` — see that function for why a per-account-label
  // rule cannot work here.
  const batchIds = await store.listBatchIdsForLead(leadId);
  if (batchIds === null) return { kind: "unavailable" };
  if (batchIds.length === 0) return { kind: "none" };

  const contributing: {
    batchId: string;
    lines: readonly CandidateLine[];
    fileCount: number;
    uploadedAt: string;
    blockedFamilies: readonly BlockedFamily[];
  }[] = [];
  const proposalRows: ProposalRecord[] = [];

  for (const batchId of batchIds) {
    const batch = await store.getBatch(batchId);
    // A null here is a failed READ, not "no such batch": an id straight out of
    // listBatchIdsForLead exists. Same treatment as any other read failure —
    // never a partial merge, which would under-claim silently.
    if (batch === null) return { kind: "unavailable" };

    const parsedRows = await getParsedStatementsForBatch(batchId);
    if (parsedRows === null) return { kind: "unavailable" };

    const filePaths = batch.files.map((file) => file.path ?? null);
    const statuses = summarizeParsedFiles(filePaths, parsedRows);
    const verdict = assessBatchForGrouping(statuses);
    // A batch that is not ready contributes nothing and blocks nothing. It is
    // still parsing, or no family in it chained. If NO batch turns out to be
    // ready we report `awaiting_processing` below, exactly as before.
    if (verdict.kind !== "ready") continue;

    // ⛔ ONLY THE NEWEST CONTRIBUTING BATCH KEEPS ITS FILE INDEXES. A
    // `sourceFileIndex` addresses ONE batch's file list, and the `batchId`
    // returned below names the single batch `StatementOpenerProvider` resolves
    // them against. An index carried over from another batch would open a
    // different document and present it as the source of a payment. Null means
    // `GroupLines` simply renders no "Statement" link, which it already
    // handles.
    const isNewestContributing = contributing.length === 0;

    const indexByStatement = new Map<
      Reconciled<ParsedBankStatement> | Reconciled<ParsedCardStatement>,
      number
    >();
    if (isNewestContributing) {
      statuses.forEach((status, index) => {
        if (status.kind === "reconciled" && filePaths[index]) {
          indexByStatement.set(status.statement, index);
        }
      });
    }

    const rows = await getProposalsForBatch(batchId);
    if (rows === null) return { kind: "unavailable" };
    proposalRows.push(...rows);

    contributing.push({
      batchId,
      lines: candidateLinesForVerdict(
        verdict,
        (statement) => indexByStatement.get(statement) ?? null,
      ),
      fileCount: batch.files.length,
      uploadedAt: batch.uploadedAt,
      blockedFamilies: verdict.blockedFamilies ?? [],
    });
  }

  if (contributing.length === 0) return { kind: "awaiting_processing" };

  // Grouped ONCE over every batch's lines, never per batch and concatenated:
  // grouping is by merchant key, so per-batch grouping would give one merchant
  // two cards and ask the subbie about Screwfix twice.
  const groups = groupCandidates(
    dedupeCandidateLines(contributing.flatMap((b) => [...b.lines])),
  );
  // These batches DID parse and reconcile and genuinely have no outgoings: a
  // processed empty result, not an unprocessed one.
  if (groups.length === 0) return { kind: "none" };

  // `summarizeProposals` resolves a duplicate merchant key by latest
  // `proposedAt`, and sorts its input itself rather than trusting ours, so
  // concatenated rows from several batches need nothing special here. See its
  // own comment for why that self-sufficiency exists.
  const summary = summarizeProposals(groups, proposalRows);
  if (!summary.attempted) return { kind: "awaiting_processing" };

  const [newest] = contributing;
  return {
    kind: "ready",
    proposals: summary.proposals,
    missingMerchantKeys: summary.missingMerchantKeys,
    // The batch every surviving `sourceFileIndex` is an index into.
    batchId: newest.batchId,
    fileCount: contributing.reduce((total, b) => total + b.fileCount, 0),
    // ⚠️ THE NEWEST CONTRIBUTING BATCH'S. In the common case every batch was
    // posted seconds apart by one submit, so this is simply when they arrived.
    // Where a subbie added statements days later it names the latest arrival,
    // which is the weaker true claim rather than a date no batch has.
    uploadedAt: newest.uploadedAt,
    blockedFamilies: contributing.flatMap((b) => [...b.blockedFamilies]),
  };
```

⚠️ Two things to check against the real file rather than trusting this snippet: the exact name and shape of `verdict.blockedFamilies` (the current code reads it off the verdict already in hand, and must keep doing so rather than re-deriving), and the imports you will need to add (`dedupeCandidateLines`, `CandidateLine`, `ProposalRecord`).

⚠️ Update the function's own doc comment: it currently says "Load the proposals for a lead's most recent bank-statement batch", which this change makes false.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/case-proposals.test.ts`
Expected: PASS.

- [ ] **Step 5: Run every suite that consumes proposals**

Run: `npx vitest run lib/live-questions lib/expense-form components/dashboard app/dashboard app/upload`
Expected: PASS. Anything asserting single-batch behaviour needs its expectation revisited against this change, not silenced.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add lib/live-questions/case-proposals.ts lib/live-questions/case-proposals.test.ts
/usr/bin/git commit -m "fix(expenses): ask about every bank account a subbie sent, not just the last"
```

---

### Task 11: The watched list reports every batch too

**Files:**
- Modify: `app/api/upload/parse-status/route.ts` (the `batchIds?.[0]` read, around line 144)
- Test: `app/api/upload/parse-status/route.test.ts`

**Why:** the review list is built from the newest batch alone, so after Task 10 a subbie whose questions cover two accounts would still watch one account being read. The two surfaces must agree about which documents exist.

- [ ] **Step 1: Write the failing test**

```ts
it("lists the files from every batch, newest first", async () => {
  stubBatches([
    { id: "b2", files: [{ name: "halifax-june.pdf" }] },
    { id: "b1", files: [{ name: "barclays-june.pdf" }] },
  ]);

  const body = await postParseStatus({ token: "tok" });

  expect(body.progress.files.map((f: { name: string }) => f.name)).toEqual([
    "halifax-june.pdf",
    "barclays-june.pdf",
  ]);
  expect(body.progress.total).toBe(2);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/upload/parse-status/route.test.ts`
Expected: FAIL, one file listed.

- [ ] **Step 3: Implement**

Replace the single-batch read with a loop over `batchIds`, concatenating each batch's projection in newest-first order, and summing `read` / `total` / `spendLines` / `merchants`. Keep every existing rule:

- `resumeBatch` still runs, now per batch. `restarted` is true if ANY batch dispatched a hop.
- A `cisOnly()` result is still what an absent or unreadable batch produces; a failed read of one batch must not blank the whole list.
- The `family` field on each file row is unchanged, so `DocumentFamilyGroup` still splits bank from credit card.

⚠️ Read the route's own module doc before editing: it explains the newest-batch rule at line 34 and that comment must be rewritten, not left contradicting the code.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/upload/parse-status/route.test.ts components/upload/ParseProgressList.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add app/api/upload/parse-status/route.ts app/api/upload/parse-status/route.test.ts
/usr/bin/git commit -m "fix(upload): watch every batch being read, not just the newest"
```

---

### Task 12: Phase B gauntlet and PR

- [ ] **Step 1: Run the full gauntlet**

```bash
npm test
npm run typecheck
npm run build
npm run check:american-identifiers
npm run check:no-em-dash
```

- [ ] **Step 2: Back-port both amendments into the spec**

Edit `docs/superpowers/specs/2026-09-16-token-journey-flow-fixes-design.md` §3.3 to the line-level rule and add the `sourceFileIndex` rule, so the spec stops describing a design that was not built.

- [ ] **Step 3: Add the trap to the corrections log**

Append to `.claude/rules/expense-pipeline.md`: one account is one batch and one POST, so "newest batch only" silently dropped every account but the last; merging is deduped at the line level because the account label is optional and usually NULL.

- [ ] **Step 4: Open the PR**

Title: `fix(expenses): ask about every bank account a subbie sent, not just the last`

Body must state plainly that this is a live under-claim affecting any subbie who sent more than one account since 11 September 2026, and that no figure is recomputed: it changes which proposals reach the surface, never what a proposal says.

---

# PHASE C: the per-family "add more" popovers

⛔ Do not start until Phase B has merged. Each send creates a new batch; without the merge, every use of this control would supersede everything already reviewed.

---

### Task 13: An "Add more" popover under each document family

**Files:**
- Create: `components/upload/AddMoreStatements.tsx`
- Create: `components/upload/AddMoreStatements.test.tsx`
- Modify: `components/upload/ParseProgressList.tsx` (the two `DocumentFamilyGroup` mounts, around lines 590 and 602)
- Modify: `app/upload/[token]/review/page.tsx` (remove the full `StatementUploadForm`)

**Interfaces:**
- Consumes: `CollapsibleSection`'s `trailing` slot (Task 1), `components/ui/popover.tsx`, `FileDropzone`, the restart handle already inside `ParseProgressList`.
- Produces: `AddMoreStatements({ token, family, onSent })` where `family` is `"bank" | "credit_card"`.

**Behaviour:** a small "Add more" button under each family's file list opens a popover holding one drop zone scoped to that family, the consent tick and Send. It posts to `/api/bank-statements/submit-by-token` — the same route, ownership proof and consent wording the bank step uses, so this is not a new door. On success it calls `onSent`, which restarts the poll (`restartRef.current?.()`), so the new files appear as `waiting` and animate exactly like the originals.

- [ ] **Step 1: Write the failing test**

```tsx
it("posts the files under the field name its family uses", async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true }),
  });
  vi.stubGlobal("fetch", fetchMock);
  const onSent = vi.fn();

  render(<AddMoreStatements token="tok" family="credit_card" onSent={onSent} />);
  await userEvent.click(screen.getByRole("button", { name: /add more/i }));
  await attachOneFile();
  await userEvent.click(screen.getByLabelText(/I agree/i));
  await userEvent.click(screen.getByRole("button", { name: /send/i }));

  await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
  const body = fetchMock.mock.calls[0][1].body as FormData;
  // The zone a file lands in IS its source type. A card statement posted as
  // `files` would be read as a bank statement, and a card's identity is
  // INVERTED against a bank's: its purchases would be recorded as income.
  expect(body.getAll("cardFiles")).toHaveLength(1);
  expect(body.getAll("files")).toHaveLength(0);
});

it("refuses to send without consent", async () => {
  render(<AddMoreStatements token="tok" family="bank" onSent={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /add more/i }));
  await attachOneFile();
  expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/upload/AddMoreStatements.test.tsx`
Expected: FAIL, cannot resolve the component.

- [ ] **Step 3: Implement**

Build it from `components/ui/popover.tsx` plus `FileDropzone` and `SelectedFiles`, mirroring `StatementUploadForm`'s consent wording verbatim (it is the disclosure this repo relies on) and posting exactly one account's worth of files. Do not import `StatementUploadForm` itself: it owns multi-account state, periods and the partial-send recovery model, none of which belong in a popover.

⚠️ Read `app/api/bank-statements/submit-by-token/route.ts` for the exact field names it reads (`files`, `cardFiles`, `accountLabel`, the consent field) and match them. Never a header for the token: it goes in the body, as `parse-status` already does.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/upload/AddMoreStatements.test.tsx`
Expected: PASS.

- [ ] **Step 5: Mount it in the two family groups**

In `ParseProgressList.tsx`, pass it through the `trailing` slot:

```tsx
<DocumentFamilyGroup
  title="Bank statements"
  count={bankRows.length || undefined}
  trailing={
    <AddMoreStatements
      token={token}
      family="bank"
      onSent={() => restartRef.current?.()}
    />
  }
>
```

and the same for the credit card group with `family="credit_card"`. The CIS group gets none: its files go to a different route with different semantics, and the CIS step is already reachable from the rail.

- [ ] **Step 6: Remove the whole form from the review page**

In `app/upload/[token]/review/page.tsx`, delete the `<StatementUploadForm ... />` mount and its import. Replace the module comment above it (the "⛔ THE RE-UPLOAD IS A NEW FILE, NEVER A RETRY" block) with one explaining that the re-upload now lives under each family group, and that it is still a new file and never a retry.

- [ ] **Step 7: Run the suites**

Run: `npx vitest run components/upload app/upload`
Expected: PASS.

- [ ] **Step 8: Commit and open the PR**

```bash
/usr/bin/git add components/upload/AddMoreStatements.tsx components/upload/AddMoreStatements.test.tsx components/upload/ParseProgressList.tsx "app/upload/[token]/review/page.tsx"
/usr/bin/git commit -m "feat(upload): add more statements without leaving the review step"
```

Title: `feat(upload): add more statements without leaving the review step`

---

## Self-review notes

**Spec coverage.** §3 is Tasks 9 to 11. §4.1 is Task 4. §4.2 is Task 3. §4.3 is Task 2. §4.4 is Task 1. §4.5 is Task 5. §4.6 is Task 6. §4.7 is Task 7. §4.8 is Task 13. §6's testing requirements are carried per task, and the gauntlet is Tasks 8 and 12. Nothing in §4 is unassigned.

**Known soft spots, called out rather than hidden.**

- The test helpers named in Tasks 4, 5, 10 and 11 (`renderForm`, `sendOneAccount`, `stubBatches`, `postParseStatus`) are deliberately not invented here: each of those files has an established fixture style, and a parallel one would rot. Every such step says to read the file first.
- Task 10's snippet guesses at `verdict.blockedFamilies`' exact shape and at which imports are missing. Both are flagged inline to check against the file.
- Task 13's popover may be cramped on a phone. The spec's fallback stands: the same form moves into a `Sheet` with no change to the form itself.
