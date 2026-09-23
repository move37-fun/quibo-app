# Questions Flow UI Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse the per-merchant duplicate expense cards into one card per category, stop cards jumping when answered, standardise the stepped flow's body width, and make the £0.00 held total and the per-line edit refusal legible.

**Architecture:** Grouping happens in the view only. `lib/expense-form/build.ts` still emits one `ExpenseCard` per merchant group, so every `questionId`, answer scope, draft key and status computation is untouched. `ExpenseFormPage`'s `cards` branch buckets those cards by `presentationCategory` instead of by `status`, which removes the parent change that caused the jump. `sweep` and `interview` return early and are not touched.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4 (CSS-first, no config file), shadcn/ui `base-nova` on Base UI, Vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-09-21-questions-flow-ui-design.md`

## Global Constraints

- **Code identifiers are American English, unconditionally.** `normalize`, `categorize`, `summarize`. Enforced by `npm run check:american-identifiers`, a standalone CI step.
- **Prose, copy and comments are British English.** `organise`, `categorise`, `colour`, `analyse`. A comment naming a symbol follows the symbol.
- **No em dashes in customer copy.** Enforced by `npm run check:no-em-dash` over strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. Use a colon, comma, parentheses or full stop. En dashes are untouched and fine.
- **shadcn/ui here is `base-nova` on Base UI**, so polymorphism uses a **`render` prop, not Radix's `asChild`**.
- **Tailwind v4 is CSS-first.** Tokens live in `app/globals.css` (`@theme`) mirrored by `config/theme.ts`. There is no `tailwind.config.js`. Use semantic tokens and `cn()`, never raw hex.
- **Vitest has no `globals`.** Every test file needs explicit imports and an `afterEach(cleanup)`; follow `components/dashboard/ExpenseFormPage.test.tsx`.
- **Never commit to `develop` or `main`.** Work is on `feature/questions-flow-ui`. A PreToolUse hook blocks it mechanically.
- **Git in this worktree needs an absolute binary path:** `/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui ...`. The RTK hook rewrites bare `git`, and the worktree guard refuses it. The guard also refuses heredocs and `&&` chains, so write files with the Write tool and keep bash commands single and literal.
- **Do not touch** `lib/expense-form/build.ts`, `lib/expense-form/fields.ts`, `lib/expense-form/status.ts`, or any answer-scoping code. Mis-scoping an answer is a wrong-tax-return defect.

---

## File Structure

| File | Responsibility | Task |
| --- | --- | --- |
| `app/upload/[token]/questions/page.tsx` | Pass `taxYear`; render the banner | 1, 2, 3 |
| `lib/expense-form/copy.ts` | Add the held-zero wording to `FORM_COPY` | 2 |
| `components/journey/ClaimSummaryBanner.tsx` (new) | The sticky three-figure banner, extracted so it is testable | 2 |
| `app/upload/[token]/bank/page.tsx` | Body width | 3 |
| `app/upload/[token]/review/page.tsx` | Body width | 3 |
| `components/dashboard/CategoryCardGroup.tsx` (new) | One category's collapsible, with nested merchant collapsibles | 4 |
| `components/dashboard/ExpenseFormPage.tsx` | Bucket by category in the `cards` branch | 5 |
| `components/dashboard/TransactionLedger.tsx` | Wrap the refusal sentence; point at the merchant control | 6 |

---

### Task 1: Statement coverage on the Questions step

**Files:**
- Modify: `app/upload/[token]/questions/page.tsx:408-422`
- Test: `app/upload/[token]/questions/page.test.tsx`

**Interfaces:**
- Consumes: `ParseProgressList`'s existing `taxYear?: string | null` prop (`components/upload/ParseProgressList.tsx:379`).
- Produces: nothing new.

**Context:** `ParseProgressList` renders the coverage card whenever `taxYear` is non-null (`:868` computes `coverage`, `:953` renders it). The Documents step passes it (`app/upload/[token]/cis/page.tsx:142`). This step does not, though `taxYear` is already resolved at `:224-226`.

- [ ] **Step 1: Write the failing test**

Add to `app/upload/[token]/questions/page.test.tsx`, inside the existing describe block. Match the file's existing mocking of `ParseProgressList` (it already renders a stub capturing props; if the stub does not yet capture `taxYear`, extend it to render `data-tax-year={taxYear ?? ""}`).

```tsx
it("hands the lead's tax year to the document list, so the coverage card renders", async () => {
  const ui = await QuestionsPage({
    params: Promise.resolve({ token: "tok" }),
  });
  render(ui);

  // The coverage card is ParseProgressList's own, gated on this prop alone.
  // Asserting the PROP rather than the card's text keeps this test about the
  // wiring defect and lets ParseProgressList's own suite own the rendering.
  expect(
    screen.getByTestId("parse-progress-list").getAttribute("data-tax-year"),
  ).toBe("2025/26");
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npx vitest run "app/upload/[token]/questions/page.test.tsx" -t "coverage card"`

Expected: FAIL, received `""` (the prop is not passed), expected `"2025/26"`.

⚠️ If it passes, stop. Either the stub is not capturing the prop or the mount already passes it. Do not proceed on a green first run.

- [ ] **Step 3: Pass the prop**

In `app/upload/[token]/questions/page.tsx`, add one line to the `ParseProgressList` mount, directly after `showBlocked={false}`:

```tsx
          <ParseProgressList
            token={token}
            nextHref={null}
            showBlocked={false}
            // The coverage bar answers "how many months did you actually
            // read?", which is the question the cards below are built on.
            // ParseProgressList gates it on this prop alone, so omitting it
            // silently dropped the card from this step while the Documents
            // step kept it.
            taxYear={taxYear}
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx vitest run "app/upload/[token]/questions/page.test.tsx"`

Expected: PASS, whole file green.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "fix(questions): show statement coverage on the questions step"
```

---

### Task 2: Make a zero held total legible

**Files:**
- Modify: `lib/expense-form/copy.ts` (add one `FORM_COPY` key)
- Create: `components/journey/ClaimSummaryBanner.tsx`
- Modify: `app/upload/[token]/questions/page.tsx:460-483` (replace the inline banner with the component)
- Test: `components/journey/ClaimSummaryBanner.test.tsx`

**Interfaces:**
- Consumes: `formatPence` from `@/lib/expense-form/copy`.
- Produces:
  ```ts
  export interface ClaimSummaryBannerProps {
    draftTotalPence: number;
    heldTotalPence: number;
    questionsLeft: number;
  }
  export function ClaimSummaryBanner(props: ClaimSummaryBannerProps): JSX.Element;
  ```

**Context:** The three figures are already correct. `heldTotalPence` sums `possiblePence` over held cards and an unquantifiable hold contributes `null` by design, so `£0.00` with questions outstanding means "nothing held is quantifiable yet". `ExpenseFormPage:639-648` already carries that reasoning, but it lives inside `heldCards`, which is dead in production (`:400-403`, no caller supplies `reviewReasons`). Extracting the banner is what makes it testable at all; it is inline JSX today.

⛔ **Do not add a combined total.** `ExpenseForm.heldTotalPence`'s own doc explains why: a combined figure is the number someone would put on a return, and it would be wrong while anything is held.

- [ ] **Step 1: Write the failing tests**

Create `components/journey/ClaimSummaryBanner.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FORM_COPY } from "@/lib/expense-form/copy";
import { ClaimSummaryBanner } from "./ClaimSummaryBanner";

afterEach(cleanup);

describe("ClaimSummaryBanner", () => {
  it("shows the held money when there is a quantifiable hold", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
      />,
    );
    expect(screen.getByText("£890.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  // THE DEFECT. £0.00 beside "13 left" reads as a broken sum; it is in fact
  // "nothing held can be put a figure on yet".
  it("explains a zero hold instead of showing £0.00 while questions are open", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        questionsLeft={6}
      />,
    );
    expect(screen.getByText(FORM_COPY.heldNotYetQuantified)).toBeTruthy();
    expect(screen.queryByText("£0.00")).toBeNull();
  });

  // A true nil. Nothing is outstanding, so £0.00 is the honest answer and
  // the explanation would be a lie about work still to come.
  it("shows £0.00 when nothing is outstanding", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        questionsLeft={0}
      />,
    );
    expect(screen.getByText("£0.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  // Pins ExpenseForm.heldTotalPence's invariant at the surface that would be
  // most tempting to break it: three figures side by side.
  it("never renders a combined total", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
      />,
    );
    // 630700 + 89000 = 719700
    expect(screen.queryByText("£7,197.00")).toBeNull();
  });

  it("counts the questions left", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={0}
        heldTotalPence={0}
        questionsLeft={13}
      />,
    );
    expect(screen.getByText("13")).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx vitest run components/journey/ClaimSummaryBanner.test.tsx`

Expected: FAIL at import, `Cannot find module './ClaimSummaryBanner'`.

- [ ] **Step 3: Add the copy key**

In `lib/expense-form/copy.ts`, add to the `FORM_COPY` object, next to `heldHelp`:

```ts
  /**
   * Shown INSTEAD of a £0.00 held total while questions are still open.
   *
   * ⚠️ £0.00 is arithmetically correct here, not a bug: `heldTotalPence` sums
   * `possiblePence` over held cards and an unquantifiable hold contributes
   * null, deliberately, because inventing a figure for it is the fabrication
   * Rich forbids. What the zero MEANS is "we cannot put a figure on it yet",
   * and a bare £0.00 says "we worked it out and it is nothing". One key, read
   * by the banner, so the two surfaces cannot describe this state differently.
   */
  heldNotYetQuantified: "Nothing we can total yet",
```

⚠️ No em dash in that string. `npm run check:no-em-dash` covers `lib/`.

- [ ] **Step 4: Write the component**

Create `components/journey/ClaimSummaryBanner.tsx`:

```tsx
/**
 * The sticky three-figure summary above the questions: what is ready, what is
 * held, and how much is left to answer.
 *
 * ⛔ THREE FIGURES, NEVER FOUR. There is deliberately no combined total: it is
 * the number a subbie would put on a return, and it would be wrong while
 * anything is still held. See `ExpenseForm.heldTotalPence`'s own doc.
 *
 * Extracted from the questions page so the zero-hold branch below can be
 * tested; it was inline JSX with no test of its own.
 */
import { FORM_COPY, formatPence } from "@/lib/expense-form/copy";

export interface ClaimSummaryBannerProps {
  /** Σ over `ready_for_draft` cards. The figure that would be claimed today. */
  draftTotalPence: number;
  /** Σ `possiblePence` over held cards. Zero can mean "not quantifiable yet". */
  heldTotalPence: number;
  /** Outstanding questions, from the review surface. Never a money figure. */
  questionsLeft: number;
}

export function ClaimSummaryBanner({
  draftTotalPence,
  heldTotalPence,
  questionsLeft,
}: ClaimSummaryBannerProps) {
  // A zero hold is ambiguous and the two readings need different words. With
  // questions open it means "not quantifiable yet"; with none open it is a
  // true nil and £0.00 is the honest answer.
  const holdIsUnquantified = heldTotalPence === 0 && questionsLeft > 0;

  return (
    <div className="border-border bg-card sticky top-2 z-10 grid grid-cols-3 gap-2 rounded-xl border p-3 text-center shadow-sm">
      <p className="text-xs text-muted-foreground">
        Ready to claim
        <strong className="mt-1 block text-sm text-foreground tabular-nums">
          {formatPence(draftTotalPence)}
        </strong>
      </p>
      <p className="text-xs text-muted-foreground">
        Waiting on you
        {holdIsUnquantified ? (
          // Not `tabular-nums`: this branch is words, not a figure, and the
          // numeric alignment would be a lie about what it is.
          <strong className="mt-1 block text-sm text-foreground">
            {FORM_COPY.heldNotYetQuantified}
          </strong>
        ) : (
          <strong className="mt-1 block text-sm text-foreground tabular-nums">
            {formatPence(heldTotalPence)}
          </strong>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        Left
        <strong className="mt-1 block text-sm text-foreground tabular-nums">
          {questionsLeft}
        </strong>
      </p>
    </div>
  );
}
```

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx vitest run components/journey/ClaimSummaryBanner.test.tsx`

Expected: PASS, 5 tests.

- [ ] **Step 6: Mount it on the questions page**

In `app/upload/[token]/questions/page.tsx`, replace the inline `<div className="border-border bg-card sticky top-2 ...">` block (the whole element, roughly `:460-483`) with:

```tsx
              <ClaimSummaryBanner
                draftTotalPence={surface.expenseForm.draftTotalPence}
                heldTotalPence={surface.expenseForm.heldTotalPence}
                questionsLeft={surface.questions.length}
              />
```

Add the import beside the other component imports:

```tsx
import { ClaimSummaryBanner } from "@/components/journey/ClaimSummaryBanner";
```

- [ ] **Step 7: Run the page suite**

Run: `npx vitest run "app/upload/[token]/questions/page.test.tsx"`

Expected: PASS. If a test asserted the literal `£0.00`, it was asserting the defect. Update it to expect `FORM_COPY.heldNotYetQuantified` and say so in the commit.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "fix(questions): explain a zero held total instead of showing nil"
```

---

### Task 3: Standardise the stepped flow's body width

**Files:**
- Modify: `app/upload/[token]/bank/page.tsx:174`
- Modify: `app/upload/[token]/review/page.tsx:182`
- Modify: `app/upload/[token]/questions/page.tsx:95`
- Test: `test/journey-shell-width.test.ts` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing importable. The constant stays local to each page, matching how `return/page.tsx:117` already does it.

**Context:** Current body shells: `bank` and `review` are `max-w-xl`, `questions` is `max-w-3xl`, `return` is `max-w-2xl`. Heroes are all `max-w-3xl` and are **left alone**. Target is `max-w-2xl`, which the money step already uses.

- [ ] **Step 1: Write the failing test**

A source-text assertion, because the drift is across four server components that are awkward to render in jsdom and the thing under test is a literal. Create `test/journey-shell-width.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The four stepped-journey pages must agree on body width. They drifted to
 * three different values (xl, 2xl, 3xl) across separate PRs, which is exactly
 * the failure a source-level check catches and a render test does not: each
 * page looks fine alone.
 *
 * Asserts the BODY shell only. Heroes are deliberately wider (max-w-3xl) and
 * are not covered here.
 */
const PAGES = [
  "app/upload/[token]/bank/page.tsx",
  "app/upload/[token]/review/page.tsx",
  "app/upload/[token]/questions/page.tsx",
  "app/upload/[token]/return/page.tsx",
];

describe("stepped journey body width", () => {
  it.each(PAGES)("%s uses max-w-2xl for its body shell", (page) => {
    const src = readFileSync(join(process.cwd(), page), "utf8");
    // The body shell is the mx-auto container that is NOT the hero. Heroes in
    // this flow are always `max-w-3xl` with `text-center`, so excluding that
    // combination leaves the body shells.
    const shells = [...src.matchAll(/mx-auto[^"`]*max-w-(\w+)/g)]
      .map((m) => m[1])
      .filter((w) => w !== "3xl" && w !== "sm" && w !== "xl2");
    expect(shells.length).toBeGreaterThan(0);
    for (const width of shells) {
      expect(width).toBe("2xl");
    }
  });
});
```

⚠️ The regex excludes `max-w-sm` because every page uses it for short centred helper paragraphs, and `max-w-3xl` because that is the hero. Before trusting this test, confirm by hand that the matches it collects on `return/page.tsx` are the body shell and nothing else. If the filter is wrong the test is vacuous, which is the "name carries the requirement, body does not" trap.

- [ ] **Step 2: Run the test and confirm it fails on three of four**

Run: `npx vitest run test/journey-shell-width.test.ts`

Expected: `return` PASSES; `bank`, `review` and `questions` FAIL with received `"xl"`, `"xl"`, `"3xl"`.

- [ ] **Step 3: Change `bank`**

`app/upload/[token]/bank/page.tsx:174`, change:

```tsx
      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
```

to:

```tsx
      {/* max-w-2xl: one measure across every step of this journey. The steps
          drifted to xl/2xl/3xl across separate PRs, each fine on its own. */}
      <section className="mx-auto w-full max-w-2xl px-5 py-10 sm:py-14">
```

- [ ] **Step 4: Change `review`**

`app/upload/[token]/review/page.tsx:182`, same substitution, same comment.

- [ ] **Step 5: Change `questions`**

`app/upload/[token]/questions/page.tsx:95`, change:

```tsx
  "mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 p-6";
```

to:

```tsx
  // max-w-2xl: one measure across every step of this journey. See the note on
  // the bank step. This page was the widest of the four at 3xl.
  "mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 p-6";
```

- [ ] **Step 6: Run the test and confirm all four pass**

Run: `npx vitest run test/journey-shell-width.test.ts`

Expected: PASS, 4 cases.

- [ ] **Step 7: Run the affected page suites**

Run: `npx vitest run "app/upload/[token]"`

Expected: PASS. A failure here means a test asserted a width literal.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "refactor(journey): standardise the stepped flow body width"
```

---

### Task 4: The `CategoryCardGroup` component

**Files:**
- Create: `components/dashboard/CategoryCardGroup.tsx`
- Test: `components/dashboard/CategoryCardGroup.test.tsx`

**Interfaces:**
- Consumes: `ExpenseCard` and `CardAnswerValue` from `@/lib/expense-form/types`; `ExpenseCardView` from `./ExpenseCardView`; `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` from `@/components/ui/collapsible`; `LedgerRow` from `@/lib/dispositions/ledger`; `AnswerOwnership` from `@/lib/live-questions/answer-ownership`; `AnswerDraft` from `@/lib/live-questions/types`; `formatPence` from `@/lib/expense-form/copy`.
- Produces:
  ```ts
  export interface CategoryCardGroupProps {
    title: string;
    cards: readonly ExpenseCard[];
    valuesFor: (card: ExpenseCard) => Record<string, CardAnswerValue | null>;
    onChange: (card: ExpenseCard, fieldId: string, value: CardAnswerValue | null) => void;
    onSave: (draft: AnswerDraft) => void;
    onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
    ledgerRows?: readonly LedgerRow[];
    ownership: AnswerOwnership;
  }
  export function CategoryCardGroup(props: CategoryCardGroupProps): JSX.Element;
  ```
  ⚠️ `valuesFor`'s exact return type must be copied from `ExpenseFormPage`'s existing local `valuesFor`. Read it before writing this signature rather than trusting the shape above; if it differs, the signature here follows the source.

**Context:** `build.ts` emits one card per merchant group titled at category level (`CARD_TITLES[presentation]`), so three builders' merchants produce three cards all saying "Tools & materials". This component renders them under one trigger.

- [ ] **Step 1: Write the failing tests**

Create `components/dashboard/CategoryCardGroup.test.tsx`. Build cards through the real `buildExpenseForm` where possible, following `ExpenseFormPage.test.tsx`'s fixture pattern, and filter its output by `presentationCategory` rather than hand-writing `ExpenseCard` literals.

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildExpenseForm } from "@/lib/expense-form/build";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { ExpenseCard } from "@/lib/expense-form/types";
import { CategoryCardGroup } from "./CategoryCardGroup";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockClear();
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 201 })),
  );
});

function specimenCards(): readonly ExpenseCard[] {
  return buildExpenseForm({
    proposals: specimenProposals(),
    answers: specimenAnswers(),
    knownVehicles: [SPECIMEN_VAN],
    taxYear: "2025/26",
    isSpecimen: true,
  }).cards;
}

function renderGroup(cards: readonly ExpenseCard[], title = "Tools & materials") {
  return render(
    <CategoryCardGroup
      title={title}
      cards={cards}
      valuesFor={() => ({})}
      onChange={() => {}}
      onSave={() => {}}
      onSavePair={() => {}}
      ownership={{ kind: "token", token: "tok" }}
      ledgerRows={[]}
    />,
  );
}

describe("CategoryCardGroup", () => {
  // THE DEFECT: three merchants used to be three sibling cards all titled
  // "Tools & materials".
  it("renders several merchants under ONE category trigger", async () => {
    const cards = specimenCards().slice(0, 2);
    renderGroup(cards);

    const triggers = screen.getAllByRole("button", { name: /Tools & materials/ });
    expect(triggers).toHaveLength(1);

    // And each merchant is reachable beneath it, named.
    await userEvent.click(triggers[0]);
    for (const card of cards) {
      expect(
        screen.getByRole("button", { name: new RegExp(card.merchants[0]) }),
      ).toBeTruthy();
    }
  });

  // A two-click path to one card is worse than the card. Flattening is not a
  // cosmetic nicety: it is what stops this change making single-merchant
  // categories harder to use than they were before.
  it("flattens the merchant level when the category holds exactly one", () => {
    const cards = specimenCards().slice(0, 1);
    renderGroup(cards);

    expect(
      screen.queryByRole("button", { name: new RegExp(cards[0].merchants[0]) }),
    ).toBeNull();
  });

  it("opens by default when any card needs an answer", () => {
    const cards = specimenCards().filter((c) => c.status === "needs_answer");
    // Guard: an empty fixture would make this assertion vacuous.
    expect(cards.length).toBeGreaterThan(0);
    renderGroup(cards);

    expect(screen.getByRole("button", { name: /Tools & materials/ }))
      .toHaveProperty("dataset.panelOpen", "true");
  });

  it("stays collapsed when every card is answered", () => {
    const cards = specimenCards().filter((c) => c.status === "ready_for_draft");
    expect(cards.length).toBeGreaterThan(0);
    renderGroup(cards);

    expect(screen.getByRole("button", { name: /Tools & materials/ }))
      .not.toHaveProperty("dataset.panelOpen", "true");
  });

  it("sums the category's statement totals on the trigger", () => {
    const cards = specimenCards().slice(0, 2);
    const total = cards.reduce((n, c) => n + c.statementTotalPence, 0);
    renderGroup(cards);

    const trigger = screen.getByRole("button", { name: /Tools & materials/ });
    // Formatted, so this also pins that the trigger shows money rather than pence.
    expect(within(trigger).getByText(/£/)).toBeTruthy();
    expect(trigger.textContent).toContain((total / 100).toFixed(2));
  });
});
```

⚠️ `dataset.panelOpen` is a guess at Base UI's open-state attribute. **Before running, check what `components/ui/collapsible.tsx` actually renders** (Base UI typically emits `data-panel-open` on the trigger, Radix emits `data-state="open"`). Fix the assertion to match the real attribute. A wrong attribute name makes both open/closed tests pass vacuously, which is precisely the trap this repo has been bitten by seven times.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npx vitest run components/dashboard/CategoryCardGroup.test.tsx`

Expected: FAIL at import, `Cannot find module './CategoryCardGroup'`.

- [ ] **Step 3: Write the component**

Create `components/dashboard/CategoryCardGroup.tsx`:

```tsx
"use client";

/**
 * One presentation category, as a collapsible holding its merchants.
 *
 * WHY THIS EXISTS. `buildExpenseForm` emits one `ExpenseCard` per merchant
 * group but titles each at CATEGORY level (`CARD_TITLES[presentation]`), so a
 * subbie with three builders' merchants saw three sibling cards all headed
 * "Tools & materials" and no way to tell them apart above the fold.
 *
 * ⛔ GROUPING IS PRESENTATION ONLY. Each merchant keeps its own `ExpenseCard`,
 * its own `questionId`s and its own answer scope; nothing here merges two
 * groups' answers. Merging at the data layer was considered and rejected: a
 * mis-scoped answer writes a figure against a merchant the subbie never saw.
 *
 * ⚠️ OPEN STATE IS OWNED HERE, SEEDED ONCE. It is deliberately NOT derived from
 * card status on every render: answering a card changes its status, and a
 * derived open state would collapse the category under the subbie the instant
 * they finished it. That is the same jump this whole change removes, in a new
 * costume.
 */
import { useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { formatPence } from "@/lib/expense-form/copy";
import type { CardAnswerValue, ExpenseCard } from "@/lib/expense-form/types";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { ExpenseCardView } from "./ExpenseCardView";

export interface CategoryCardGroupProps {
  /** `CARD_TITLES[presentationCategory]`, resolved by the caller. */
  title: string;
  /** Every card sharing this category. Order is `build.ts`'s, preserved. */
  cards: readonly ExpenseCard[];
  valuesFor: (card: ExpenseCard) => Record<string, CardAnswerValue | null>;
  onChange: (
    card: ExpenseCard,
    fieldId: string,
    value: CardAnswerValue | null,
  ) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  ledgerRows?: readonly LedgerRow[];
  ownership: AnswerOwnership;
}

export function CategoryCardGroup({
  title,
  cards,
  valuesFor,
  onChange,
  onSave,
  onSavePair,
  ledgerRows,
  ownership,
}: CategoryCardGroupProps) {
  // Seeded ONCE from the cards as they first arrived. `useState`'s initialiser
  // does not re-run on the fresh `form` prop a save produces, which is the
  // whole point: see the class comment.
  const [open, setOpen] = useState(() =>
    cards.some((c) => c.status === "needs_answer"),
  );

  const total = cards.reduce((sum, c) => sum + c.statementTotalPence, 0);
  const outstanding = cards.filter((c) => c.status === "needs_answer").length;

  const view = (card: ExpenseCard) => (
    <ExpenseCardView
      key={card.id}
      card={card}
      values={valuesFor(card)}
      onChange={(fieldId, value) => onChange(card, fieldId, value)}
      onSave={onSave}
      onSavePair={onSavePair}
      ledgerRows={ledgerRows}
      ownership={ownership}
    />
  );

  // One merchant needs no merchant level: two clicks to reach one card is
  // worse than the flat card this change replaced.
  const body =
    cards.length === 1
      ? view(cards[0])
      : cards.map((card) => (
          <MerchantSection key={card.id} card={card}>
            {view(card)}
          </MerchantSection>
        ));

  return (
    <Collapsible open={open} onOpenChange={setOpen} data-slot="category-group">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{title}</span>
        <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
          {/* The count tells the subbie whether opening this costs them work;
              the total tells them whether it is worth their time. */}
          {outstanding > 0 ? `${outstanding} to answer · ` : ""}
          {formatPence(total)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4 pt-2">
        {body}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One merchant inside a category, named and collapsible. */
function MerchantSection({
  card,
  children,
}: {
  card: ExpenseCard;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(() => card.status === "needs_answer");

  // `merchants` is the card's own list; the first is what `build.ts` uses as
  // the group's example description, so it is the name the subbie recognises.
  const name = card.merchants[0] ?? card.title;

  return (
    <Collapsible open={open} onOpenChange={setOpen} data-slot="merchant-section">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{name}</span>
        <span className="text-muted-foreground shrink-0 tabular-nums">
          {formatPence(card.statementTotalPence)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
```

⚠️ The `·` separator is a middot, not an em dash, so `check:no-em-dash` passes. Keep it.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run components/dashboard/CategoryCardGroup.test.tsx`

Expected: PASS, 5 tests.

- [ ] **Step 5: Verify the open-state tests are not vacuous**

Temporarily change the `useState` initialiser to `useState(() => false)` and re-run. The "opens by default" test MUST fail. Change it to `useState(() => true)`; the "stays collapsed" test MUST fail. Restore the real initialiser.

Report both mutation results. If either mutation leaves the suite green, the assertion is wrong and must be fixed before proceeding.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "feat(questions): add the category card group"
```

---

### Task 5: Bucket by category in `ExpenseFormPage`

**Files:**
- Modify: `components/dashboard/ExpenseFormPage.tsx:391-407` (the filters) and the `cards`-branch render (from roughly `:539`)
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:**
- Consumes: `CategoryCardGroup` from Task 4, `CARD_TITLES` from `@/lib/expense-form/copy`.
- Produces: no new exports. `statementSweepCards` stays re-exported unchanged.

**Context:** Today the `cards` branch splits by status into `openCards` / `yourCards` / `heldCards` / `excludedCards` plus `anythingElseCard`. Answering a card moves it between rendered sections, which is the jump. `heldCards` is dead in production (`:400-403`). `sweep` (`:425`) and `interview` (`:507`) return early and **must not change**.

⛔ Keep `anythingElseCard` and `excludedCards` in their own slots. Both are cross-category and would lose their meaning inside one.

- [ ] **Step 1: Write the failing regression test**

Add to `components/dashboard/ExpenseFormPage.test.tsx`:

```tsx
// THE REGRESSION TEST FOR THE JUMP. Under the old status bucketing this fails:
// answering moves the card from the "your questions" section into the open
// section, a different parent, higher up the page.
it("keeps an answered card under the same category, in the same place", async () => {
  const f = form();
  const { rerender } = render(
    <ExpenseFormPage ownership={{ kind: "token", token: "tok" }} form={f} />,
  );

  const target = f.cards.find((c) => c.status === "needs_answer");
  if (!target) throw new Error("fixture has no unanswered card");

  const groupBefore = screen
    .getByText(target.merchants[0])
    .closest("[data-slot='category-group']");
  expect(groupBefore).not.toBeNull();

  // Simulate what a save does: the server rebuilds the form and this component
  // is handed a fresh prop in which the card is now answered.
  const answered = {
    ...f,
    cards: f.cards.map((c) =>
      c.id === target.id ? { ...c, status: "ready_for_draft" as const } : c,
    ),
  };
  rerender(
    <ExpenseFormPage
      ownership={{ kind: "token", token: "tok" }}
      form={answered}
    />,
  );

  const groupAfter = screen
    .getByText(target.merchants[0])
    .closest("[data-slot='category-group']");

  // Same DOM node, not merely an equivalent one: the card did not change parent.
  expect(groupAfter).toBe(groupBefore);
});

it("renders one trigger per category, not one per merchant", () => {
  const f = form();
  render(<ExpenseFormPage ownership={{ kind: "token", token: "tok" }} form={f} />);

  const groups = document.querySelectorAll("[data-slot='category-group']");
  const categories = new Set(
    f.cards
      .filter((c) => c.status !== "excluded")
      .map((c) => c.presentationCategory),
  );
  // Anything-else is its own slot, so it is not a category group.
  expect(groups.length).toBeLessThanOrEqual(categories.size);
  expect(groups.length).toBeGreaterThan(0);
});

// GUARDS THE TWO BRANCHES THIS WORK MUST NOT TOUCH.
it("leaves the sweep presentation ungrouped", () => {
  render(
    <ExpenseFormPage
      ownership={{ kind: "token", token: "tok" }}
      form={form()}
      presentation="sweep"
    />,
  );
  expect(document.querySelector("[data-slot='category-group']")).toBeNull();
});

it("leaves the interview presentation ungrouped", () => {
  render(
    <ExpenseFormPage
      ownership={{ kind: "token", token: "tok" }}
      form={form()}
      presentation="interview"
    />,
  );
  expect(document.querySelector("[data-slot='category-group']")).toBeNull();
});
```

- [ ] **Step 2: Run the tests and confirm the right ones fail**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx -t "same category"`

Expected: FAIL. `groupBefore` is `null` because no `data-slot='category-group'` exists yet.

The two `presentation` guards should PASS already (nothing is grouped yet). That is correct: they are regression guards, not drivers.

- [ ] **Step 3: Replace the status filters with a category bucketing**

In `components/dashboard/ExpenseFormPage.tsx`, replace the `openCards` / `yourCards` / `heldCards` declarations (`:391-403`) with:

```tsx
  // ⚠️ BUCKETED BY CATEGORY, NOT BY STATUS, AND THAT IS THE FIX. The page used
  // to split these three ways on `card.status`, so answering a card moved it to
  // a different rendered section: the "cards jump when I answer one" defect.
  // `presentationCategory` is fixed at build time and no answer changes it, so
  // a card's parent is now stable across the refresh a save triggers.
  //
  // Status survives as the per-card badge `ExpenseCardView` already renders and
  // as the category's own default-open decision. Rich's §6.1 section ordering
  // is superseded here deliberately (Gabriel, 21 Sep 2026); see the spec.
  const grouped = new Map<PresentationCategory, ExpenseCard[]>();
  for (const card of form.cards) {
    // Excluded and "Anything else?" keep their own slots below: both are
    // cross-category and would lose their meaning inside one.
    if (card.status === "excluded" || isAlwaysOpen(card)) continue;
    const bucket = grouped.get(card.presentationCategory);
    if (bucket) bucket.push(card);
    else grouped.set(card.presentationCategory, [card]);
  }
  // Insertion order is `build.ts`'s emission order, so ordering stays stable
  // and server-derived rather than being re-sorted client-side.
  const categories = [...grouped.entries()];

  const excludedCards = form.cards.filter((c) => c.status === "excluded");
  const anythingElseCard = form.cards.find(isAlwaysOpen) ?? null;
```

Add the imports:

```tsx
import { CARD_TITLES, FORM_COPY, formatPence } from "@/lib/expense-form/copy";
import type {
  CardAnswerValue,
  CardStatus,
  ExpenseCard,
  ExpenseForm,
  PresentationCategory,
} from "@/lib/expense-form/types";
import { CategoryCardGroup } from "./CategoryCardGroup";
```

⚠️ `CARD_TITLES` and `PresentationCategory` are new to this file's imports; `FORM_COPY`, `formatPence` and the other types are already imported. Merge rather than duplicating the import statements.

- [ ] **Step 4: Replace the three card-list renders with the category groups**

In the `cards` branch, replace the `{openCards.map(...)}` block and the "your questions" and held sections with:

```tsx
      {categories.map(([category, cards]) => (
        <CategoryCardGroup
          key={category}
          title={CARD_TITLES[category]}
          cards={cards}
          valuesFor={valuesFor}
          onChange={handleChange}
          onSave={(draft) => {
            void handleSave(draft);
          }}
          onSavePair={(confirm, amount) => {
            void handleSavePair(confirm, amount);
          }}
          ledgerRows={ledgerRows}
          ownership={ownership}
        />
      ))}
```

Leave the "Your total so far" paragraph, the `anythingElseCard` slot, the excluded `Collapsible` and the confirm footer exactly as they are.

⚠️ Removing `openCards` / `yourCards` / `heldCards` orphans anything that referenced them: the derived "still outstanding" message near `:668` reads `yourCards.length`. Re-point it at a count derived from `form.cards` (`form.cards.filter((c) => c.status === "needs_answer" && !isAlwaysOpen(c)).length`) rather than deleting the message. Also remove the now-unused `AWAITING_US` / `AWAITING_CUSTOMER` sets and the `FORM_COPY.heldHeading` / `heldHelp` render **only if** nothing else uses them; `heldHelp` is referenced by Task 2's banner copy comment but not imported by it, so check with a grep before deleting.

- [ ] **Step 5: Run the full file suite**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`

Expected: PASS including the new regression test. Existing tests that asserted the old section headings will fail; those assertions were describing the structure this task replaces. Update them to assert the category grouping and note it in the commit. Do **not** delete a test without saying why in the commit message.

- [ ] **Step 6: Prove the regression test is real**

Temporarily revert the bucketing to the old status filters (keep the new render calling `CategoryCardGroup` per status bucket instead of per category). The "keeps an answered card under the same category" test MUST fail. Restore.

Report the mutation result.

- [ ] **Step 7: Run the consumers' suites**

Run: `npx vitest run components/dashboard app/dashboard/questions "app/upload/[token]/questions"`

Expected: PASS. `/dashboard/questions` renders this component with the default `cards` presentation and is the other consumer of this change.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "fix(questions): group expense cards by category so answers stop moving them"
```

---

### Task 6: Make the per-line refusal legible

**Files:**
- Modify: `components/dashboard/TransactionLedger.tsx:700-712`
- Test: `components/dashboard/TransactionLedger.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing new.

**Context:** `EditCell` renders `NOT_EDITABLE_COPY[row.notEditableReason]` inside `<span data-testid="ledger-row-not-editable" className="shrink-0">`. `shrink-0` with no wrapping class is the overflow. The refusal itself is **correct and server-enforced** (`POST /api/dashboard/dispositions` refuses the same lines) and **stays**: re-enabling per-line overrides under an apportioned group is a claim-logic change needing Aaron, and `reconcileGroupLines` exempts `"line"` rows from the group-share cap, which has already produced a real over-claim.

- [ ] **Step 1: Write the failing test**

Add to `components/dashboard/TransactionLedger.test.tsx`:

```tsx
// The sentence is two lines of prose in a flex row. `shrink-0` with no
// wrapping class made it overflow its cell rather than wrap.
it("wraps the not-editable sentence instead of overflowing", () => {
  // Reuse whichever fixture the existing "declines" tests in this file build a
  // `decided_as_a_whole` row from, rather than hand-rolling a second one.
  renderLedgerWithUneditableRow();

  const el = screen.getByTestId("ledger-row-not-editable");
  expect(el.className).not.toContain("shrink-0");
  expect(el.className).toContain("break-words");
});
```

⚠️ `renderLedgerWithUneditableRow` is a stand-in. Read the file's existing `decided_as_a_whole` tests (around `:523-569`) and reuse their setup verbatim; do not invent a second fixture shape.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx -t "wraps the not-editable"`

Expected: FAIL, className contains `shrink-0` and not `break-words`.

- [ ] **Step 3: Fix the wrapping**

In `components/dashboard/TransactionLedger.tsx`, change:

```tsx
      <span data-testid="ledger-row-not-editable" className="shrink-0">
        {NOT_EDITABLE_COPY[row.notEditableReason]}
      </span>
```

to:

```tsx
      // Two sentences of prose in a flex row: it must WRAP, not hold its width.
      // `shrink-0` was pushing it out of its cell. The refusal itself is
      // correct and server-enforced, so the fix is legibility only.
      <span
        data-testid="ledger-row-not-editable"
        className="text-muted-foreground whitespace-normal break-words text-sm"
      >
        {NOT_EDITABLE_COPY[row.notEditableReason]}
      </span>
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx`

Expected: PASS, whole file green. The existing tests asserting the refusal's presence and wording must stay green: the rule has not changed.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui commit -am "fix(questions): wrap the per-line refusal instead of overflowing its cell"
```

---

### Task 7: Full gauntlet and PR

**Files:** none changed unless a check fails.

- [ ] **Step 1: Install if the worktree has no `node_modules`**

Run: `npm ci`

⚠️ `.nvmrc` pins Node 24.15.0. On shell Node 25 this fails, blames jsdom, and leaves a stale `node_modules` so later checks run green against OLD versions. Confirm `node -v` matches `.nvmrc` first.

- [ ] **Step 2: Tests**

Run: `npx vitest run --reporter=json --outputFile=/Users/gabriel.guerin/.claude/jobs/da174f21/tmp/vitest.json`

Expected: exit 0. ⚠️ Check `numFailedTestSuites` in the JSON, not the printed pass count: a suite that crashes on import registers zero tests and the terminal summary still looks green.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`

⚠️ Run it alone. Alongside a backgrounded `next build` it reads `.next/types` mid-write and invents errors.

- [ ] **Step 4: Lint**

Run: `npx biome check .`

⚠️ Not `next lint`, which was removed in Next 16 and silently does nothing.

- [ ] **Step 5: The two standalone guards**

Run: `npm run check:american-identifiers`

Run: `npm run check:no-em-dash`

Both are separate CI steps that CLAUDE.md's pre-PR list omits. `check:no-em-dash` covers the new `FORM_COPY.heldNotYetQuantified` string and every new JSX string in Tasks 2 and 4.

- [ ] **Step 6: Build**

Run: `npx next build`

⚠️ If it fails at `PrepareReturnForm.tsx:145` with `Response.json()` returning `unknown`, a regenerated `cloudflare-env.d.ts` is the cause. Delete that file to recover; do not "fix" the call site.

- [ ] **Step 7: Push and open the PR**

Run: `/usr/bin/git -C /Users/gabriel.guerin/Developer/move37/quibo-app/.claude/worktrees/questions-flow-ui push -u origin feature/questions-flow-ui`

Then open a PR into `develop`. The PR title IS the squashed commit message and must be a Conventional Commit:

`fix(questions): group expense cards by category and make held totals legible`

Body must state: the three brief items that turned out to be non-defects (coverage prop, banner bindings, "See the N payments" already collapsible), the one deliberately unchanged rule (per-line refusal, with the reason), and that Rich's §6.1 ordering is superseded on that screen by Gabriel's call.

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
| --- | --- |
| §1 Statement coverage on Questions | 1 |
| §2 Banner legibility | 2 |
| §3 Width standardisation | 3 |
| §4 Category grouping | 4, 5 |
| §5 No layout shift on answer | 4 (open state owned), 5 (stable parent) |
| §6 Text overflow fix | 6 |
| §6 "See the N payments" | none needed: already a `Collapsible` |
| §6 "Change this" stays a button | none needed: no change |
| Testing 1-9 | 1, 2, 4, 5, 6 |
| Out of scope: per-line overrides, box 10, `build.ts` | Global Constraints |

**Known soft spots, flagged rather than hidden:**

1. `dataset.panelOpen` in Task 4 Step 1 is a guess at Base UI's attribute. The step says so and requires checking `components/ui/collapsible.tsx` first. A wrong attribute makes two tests vacuous.
2. `renderLedgerWithUneditableRow` in Task 6 is a named stand-in for the existing fixture, not a function that exists. The step says so.
3. `valuesFor`'s return type in Task 4 is copied from the shape `ExpenseFormPage` uses; the step requires reading the real local definition first.
4. Task 3's regex test could be vacuous if the width filter is wrong. The step requires hand-confirming its matches on `return/page.tsx`, which is the page that should already pass.
5. Task 5 Step 4 will orphan `yourCards` and possibly `AWAITING_US` / `AWAITING_CUSTOMER` / `heldHeading`. The step names each and requires a grep before deleting, per the repo's "read the comment above an unused export" rule.
