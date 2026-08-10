# Expandable Merchant Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a subbie expand any merchant group to see its individual payments before answering a question about it, then land PR #218.

**Architecture:** One new presentational component, `components/dashboard/GroupLines.tsx`, renders a `MerchantGroup`'s `lines` behind a disclosure. Every question that disposes of a whole group by one answer renders it. No data-model, schema, API or prompt change — `MerchantGroup.lines` already carries every payment.

**Tech Stack:** Next 16 / React 19, TypeScript strict, Tailwind v4, shadcn/ui `base-nova` on Base UI, Vitest + @testing-library/react (jsdom per-file), Biome.

## Global Constraints

- **Aaron's condition, verbatim (7 Aug 2026, 22:54):** "A is defensible provided the subbie can expand a group to see the individual payments before answering, and a single private-use percentage across a merchant group (e.g. the year's phone bills) is exactly how you'd do it manually anyway."
- Option A (one answer per merchant group) **stands**. Do NOT move to per-transaction confirmation. Do NOT add a per-payment private-use percentage — a single percentage per group is explicitly endorsed.
- Bank narratives are untrusted text: render as text, never as markup, never interpolated into a template that could be read as markup.
- No new regulated figure. This change displays figures already parsed and already summed; it computes nothing.
- Money is integer `Pence` and is formatted only through `formatPence` from `@/lib/statement-parse/money`. Never `parseFloat`, never a float sum.
- Style with shadcn semantic tokens and `cn()`. No raw hex, no bespoke CSS.
- Base UI polymorphism uses the `render` prop, not Radix's `asChild`.
- This repo's Vitest config does **not** enable `globals`, so a component test file needs `// @vitest-environment jsdom` and an explicit `afterEach(cleanup)`. Match `QuestionRunner.test.tsx`.
- Assertions use plain Vitest matchers (`.toBeTruthy()`, `.toBe()`). **jest-dom is NOT installed** — `toBeVisible`/`toBeInTheDocument` do not exist.
- Conventional Commits. Never commit to `develop`/`main` (a PreToolUse hook blocks it). Work on `docs/live-questions-flow-design`.
- No green, no commit: `npm test`, `npm run typecheck`, `npm run lint` before every commit.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `components/dashboard/GroupLines.tsx` | **Create.** One presentational component: a disclosure listing a group's payments (date, narrative, amount). No state beyond open/closed, no answering logic. |
| `components/dashboard/GroupLines.test.tsx` | **Create.** Owns the "shows every payment, truncates nothing" contract. |
| `components/dashboard/QuestionRunner.tsx` | **Modify.** Render `<GroupLines>` in the five places that ask about a whole group. |
| `components/dashboard/QuestionRunner.test.tsx` | **Modify.** Existing group fixtures carry `lines: []`; give them real lines and assert the affordance reaches each question kind. |

`QuestionRunner.tsx` is ~1000 lines already, so the new component gets its own file rather than growing it further.

---

### Task 1: `GroupLines` — a disclosure over a group's payments

**Files:**
- Create: `components/dashboard/GroupLines.tsx`
- Create: `components/dashboard/GroupLines.test.tsx`

**Interfaces:**
- Consumes: `MerchantGroup` and `CandidateLine` from `@/lib/expense-categorise/types`; `formatPence` from `@/lib/statement-parse/money`; `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` from `@/components/ui/collapsible`.
- Produces: `export function GroupLines({ group }: { group: MerchantGroup }): React.ReactElement | null`. Task 2 renders it. Each payment row carries `data-slot="group-line"`; the container carries `data-slot="group-lines"`.

**Behaviour this locks in:**
1. Renders **every** line — no slice, no cap, no "and 3 more".
2. Renders nothing at all when `lines` is empty. Production groups always have at least one line (`groupMoneyOut` builds them from lines), so empty means a fixture or a bug, and an empty disclosure would be a control that reveals nothing.
3. The trigger states the count, so the subbie knows how much is behind it before opening.
4. Each row shows the date, the narrative **exactly as printed**, and the amount.

- [ ] **Step 1: Write the failing test**

Create `components/dashboard/GroupLines.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { GroupLines } from "./GroupLines";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(cleanup);

// NOTE: `Pence` is a plain `number` alias (lib/statement-parse/money.ts:27), NOT a
// branded type — so amounts are plain numeric literals here. Do not add `as Pence`
// casts; they are no-ops and every existing fixture in this repo omits them.

/** Seven payments summing EXACTLY to totalPence — the figure the customer accepts. */
const screwfix: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT 1234",
  lines: [
    { date: "2025-04-12", description: "SCREWFIX DIRECT 1234", moneyOutPence: 4_250 },
    { date: "2025-05-03", description: "SCREWFIX DIRECT 1234", moneyOutPence: 11_900 },
    { date: "2025-06-21", description: "SCREWFIX DIRECT 5678", moneyOutPence: 7_015 },
    { date: "2025-08-09", description: "SCREWFIX DIRECT 1234", moneyOutPence: 2_399 },
    { date: "2025-10-30", description: "SCREWFIX DIRECT 9012", moneyOutPence: 6_640 },
    { date: "2026-01-14", description: "SCREWFIX DIRECT 1234", moneyOutPence: 5_500 },
    { date: "2026-03-02", description: "SCREWFIX DIRECT 3456", moneyOutPence: 3_496 },
  ],
  totalPence: 41_200,
};

describe("GroupLines", () => {
  it("shows every payment in the group once opened, truncating nothing", () => {
    const { container } = render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = container.querySelectorAll('[data-slot="group-line"]');
    expect(rows.length).toBe(screwfix.lines.length);
  });

  it("shows each payment's own date and amount", () => {
    render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getByText("2025-04-12")).toBeTruthy();
    expect(screen.getByText("£42.50")).toBeTruthy();
    expect(screen.getByText("2026-03-02")).toBeTruthy();
    expect(screen.getByText("£34.96")).toBeTruthy();
  });

  // THE ASSERTION THAT MAKES THIS A CHECK RATHER THAN A DECORATION: the payments
  // on screen must account for the whole figure the customer is being asked to
  // accept. A slice, a cap, or a dropped row fails here even if the list looks
  // plausible.
  it("shows payments that account for the group total exactly", () => {
    const { container } = render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = [...container.querySelectorAll('[data-slot="group-line-amount"]')];
    const shownPence = rows.reduce((sum, row) => {
      const digits = (row.textContent ?? "").replace(/[^0-9]/g, "");
      return sum + Number(digits);
    }, 0);
    expect(shownPence).toBe(screwfix.totalPence);
  });

  it("says 'payment' rather than 'payments' for a single-line group", () => {
    const one: MerchantGroup = {
      merchantKey: "toolstation",
      exampleDescription: "TOOLSTATION 77",
      lines: [
        { date: "2025-07-01", description: "TOOLSTATION 77", moneyOutPence: 1_999 },
      ],
      totalPence: 1_999,
    };
    render(<GroupLines group={one} />);
    expect(screen.getByText(/1 payment$/i)).toBeTruthy();
  });

  // An empty disclosure is a control that reveals nothing. Production groups
  // always have lines, so this is the fixture/bug case.
  it("renders nothing when the group has no lines", () => {
    const empty: MerchantGroup = {
      merchantKey: "empty",
      exampleDescription: "EMPTY",
      lines: [],
      totalPence: 0,
    };
    const { container } = render(<GroupLines group={empty} />);
    expect(container.querySelector('[data-slot="group-lines"]')).toBe(null);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/dashboard/GroupLines.test.tsx`

Expected: FAIL — cannot resolve `./GroupLines`.

- [ ] **Step 3: Write the component**

Create `components/dashboard/GroupLines.tsx`:

```tsx
"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { formatPence } from "@/lib/statement-parse/money";

/**
 * The individual payments behind a merchant group, behind a disclosure.
 *
 * WHY THIS EXISTS, and why it is not optional polish. The live-questions flow
 * asks ONE question per merchant group — "Screwfix, 7 payments, £412, is this
 * materials?" — so a single answer disposes of every payment in the group.
 * Aaron approved that model on 7 Aug 2026 on one condition: "A is defensible
 * provided the subbie can expand a group to see the individual payments before
 * answering." Without this component the customer is asked to accept a total
 * whose constituents they cannot inspect, and it is their return, not ours.
 *
 * Presentational only. It renders `group.lines`, which the parse step
 * transcribed and `groupMoneyOut` summed; it computes nothing and decides
 * nothing.
 */
export function GroupLines({ group }: { group: MerchantGroup }) {
  // Production groups always have at least one line (groupMoneyOut derives them
  // FROM lines), so an empty list is a fixture or a bug — and a disclosure that
  // opens onto nothing is worse than no disclosure.
  if (group.lines.length === 0) return null;

  const count = group.lines.length;

  return (
    <Collapsible data-slot="group-lines">
      <CollapsibleTrigger className="text-sm text-muted-foreground underline underline-offset-4">
        {/* The count is on the trigger so the subbie knows how much sits behind
            it before deciding whether to look. */}
        See the {count} payment{count === 1 ? "" : "s"}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {/* Caps the height rather than pushing the answer buttons off screen —
            a year of fuel stops is a long list. */}
        <ul className="mt-2 max-h-64 overflow-y-auto text-sm">
          {group.lines.map((line, i) => (
            <li
              // Bank lines carry no id and a merchant can legitimately bill the
              // same amount on the same day twice, so the index is the only
              // stable key available. The list is never reordered or filtered.
              key={`${line.date}-${line.moneyOutPence}-${i}`}
              data-slot="group-line"
              className="flex justify-between gap-4 border-b border-border py-1 last:border-b-0"
            >
              <span className="text-muted-foreground">{line.date}</span>
              {/* Raw bank narrative — rendered as text, never as markup. */}
              <span className="min-w-0 flex-1 truncate">{line.description}</span>
              <span data-slot="group-line-amount" className="tabular-nums">
                {formatPence(line.moneyOutPence)}
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run components/dashboard/GroupLines.test.tsx`

Expected: PASS, 5 tests, output pristine.

**If the Base UI `Collapsible` does not mount its panel content in jsdom** (this repo has no other consumer of it, so this is unproven), do NOT add waits or mocks to chase it. Replace the three Collapsible elements with a native disclosure, which is semantically the same thing and needs no JS:

```tsx
    <details data-slot="group-lines">
      <summary className="cursor-pointer text-sm text-muted-foreground">
        See the {count} payment{count === 1 ? "" : "s"}
      </summary>
      <ul className="mt-2 max-h-64 overflow-y-auto text-sm">{/* rows unchanged */}</ul>
    </details>
```

Note that `<details>` renders its children even when closed, so the `fireEvent.click` in each test becomes unnecessary but stays harmless. Record which one you used in the commit body.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck && npm run lint
git add components/dashboard/GroupLines.tsx components/dashboard/GroupLines.test.tsx
git commit -m "feat(live-questions): show the individual payments behind a merchant group"
```

---

### Task 2: Render `GroupLines` everywhere a group is disposed of by one answer

**Files:**
- Modify: `components/dashboard/QuestionRunner.tsx` — `ConfirmQuestion` (~501), `PlaceUnknownQuestion` (~628), `CashWithdrawalQuestion` (~685), `ApportionmentQuestion` (~767), `BatchSweep` (~961–986)
- Modify: `components/dashboard/QuestionRunner.test.tsx`

**Interfaces:**
- Consumes: `GroupLines` from `./GroupLines` (Task 1).
- Produces: nothing new. Behaviour change only.

**Scope note — five call sites, not one.** Aaron's condition names the confirmation step, and the same defect exists in every question that settles a whole group with one answer. `BatchSweep` is the **worst** of them and is easy to miss: it pre-checks every high-confidence group as accepted and takes one "Confirm and continue" click for all of them, showing only `exampleDescription — total, category` per row. If only one site is fixed, fix that one. `CapitalItemQuestion` is deliberately excluded — the cash-basis decision deletes it (see the Things task "Delete the capital_item outcome"), so touching it now is work that gets reverted.

- [ ] **Step 1: Write the failing tests**

In `components/dashboard/QuestionRunner.test.tsx`, first give the existing group fixtures real lines — they currently carry `lines: []`, which would make every new assertion vacuous. Add this shared fixture near the top, after the imports:

```tsx
import type { CandidateLine } from "@/lib/expense-categorise/types";

/**
 * Three real payments, so a group's disclosure has something to disclose.
 * `Pence` is a plain `number` alias, so these are plain literals — no casts.
 * They sum to 10_000, which is the `totalPence` every fixture below now uses,
 * because GroupLines' contract is that the rows account for the whole total.
 */
const threeLines: readonly CandidateLine[] = [
  { date: "2025-05-02", description: "VODAFONE LTD", moneyOutPence: 3_000 },
  { date: "2025-06-02", description: "VODAFONE LTD", moneyOutPence: 3_500 },
  { date: "2025-07-02", description: "VODAFONE LTD", moneyOutPence: 3_500 },
];
```

Then set `lines: threeLines` and `totalPence: 10_000` on the `group` of each of these **five existing fixtures**, which are the ones whose questions ask about a whole group:

- `apportionQuestion` (line ~25)
- `confirmGroupQuestion` (line ~47)
- `placeUnknownQuestion` (line ~73)
- `cashWithdrawalQuestion` (line ~84)
- **both** entries of the `batchQuestions` array (line ~95) — screwfix and shell

Leave `capitalItemQuestion` alone: the cash-basis decision deletes that question kind, so changing its fixture is work that gets reverted.

Changing `totalPence` on these fixtures may break existing assertions that hard-code the old amounts (e.g. `£80.00` for `confirmGroupQuestion`). Update those assertions to the new total — do not revert the fixture to keep an old assertion passing, and do not give a fixture a `totalPence` that disagrees with the sum of its lines.

Add these tests inside the existing top-level `describe`:

```tsx
  it.each([
    ["confirm_group", "confirm_group"],
    ["place_unknown", "place_unknown"],
    ["cash_withdrawal", "cash_withdrawal"],
    ["apportionment", "apportionment"],
  ])(
    "lets the customer see the individual payments before answering a %s question",
    (_label, kind) => {
      const question = questionOfKind(kind);
      const { container } = render(
        <QuestionRunner questions={[question]} onAnswer={vi.fn(async () => true)} />,
      );
      fireEvent.click(screen.getByText(/3 payments/i));
      expect(
        container.querySelectorAll('[data-slot="group-line"]').length,
      ).toBe(3);
    },
  );

  // The batch sweep accepts EVERY row on one click, with every row pre-checked,
  // so it is the screen Aaron's condition bites hardest on. `batchQuestions`
  // already exists in this file and holds two confirm_batch questions.
  it("lets the customer see the payments behind each row of the batch sweep", () => {
    const { container } = render(
      <QuestionRunner
        questions={batchQuestions}
        onAnswer={vi.fn(async () => true)}
      />,
    );
    const triggers = screen.getAllByText(/3 payments/i);
    expect(triggers.length).toBe(batchQuestions.length);
    for (const trigger of triggers) fireEvent.click(trigger);
    expect(container.querySelectorAll('[data-slot="group-line"]').length).toBe(
      batchQuestions.length * threeLines.length,
    );
  });
```

Add only the `questionOfKind` helper alongside the existing fixtures. **Do not add new batch fixtures** — `batchQuestions` (line ~95) already holds exactly the two `confirm_batch` questions this test needs; duplicating them would be the kind of near-identical fixture pair a reviewer should reject.

```tsx
function questionOfKind(kind: string): Question {
  const byKind: Record<string, Question> = {
    confirm_group: confirmGroupQuestion,
    place_unknown: placeUnknownQuestion,
    cash_withdrawal: cashWithdrawalQuestion,
    apportionment: apportionQuestion,
  };
  const q = byKind[kind];
  if (q === undefined) throw new Error(`no fixture for kind ${kind}`);
  return q;
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/dashboard/QuestionRunner.test.tsx`

Expected: FAIL — `getByText(/3 payments/i)` finds nothing, because no question renders `GroupLines` yet. Two questions may already need `confirm_batch` to route through `BatchSweep`; if the batch test fails for a different reason (e.g. the sweep needs two or more questions to appear), read `buildSteps` (~95) before changing the test.

- [ ] **Step 3: Render `GroupLines` at each call site**

Add the import at the top of `QuestionRunner.tsx`:

```tsx
import { GroupLines } from "./GroupLines";
```

In `ConfirmQuestion`, `PlaceUnknownQuestion`, `CashWithdrawalQuestion` and `ApportionmentQuestion`, add `<GroupLines group={question.group} />` as the first child of `<CardContent>` — above the answer controls, so it is available *before* answering, which is the wording of the condition.

In `BatchSweep`, put it inside each row's `<span>`, after the amount and category text, so the disclosure sits with the row it belongs to:

```tsx
              <span>
                <span className="font-medium">
                  {q.group.exampleDescription}
                </span>{" "}
                — {formatPence(q.group.totalPence)}, {category?.label}
                {/* Per row: one click on "Confirm and continue" accepts every
                    row, so each one needs its own way to be inspected. */}
                <GroupLines group={q.group} />
              </span>
```

- [ ] **Step 4: Run the full suite**

Run: `npm test`

Expected: PASS, all files. The existing `QuestionRunner.test.tsx` assertions must still pass unchanged — if adding lines to a fixture broke an unrelated assertion, that assertion was depending on an empty group and the break is real information; read it before adjusting anything.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck && npm run lint
git add components/dashboard/QuestionRunner.tsx components/dashboard/QuestionRunner.test.tsx
git commit -m "feat(live-questions): let the subbie inspect a group's payments before confirming it"
```

---

### Task 3: Record the condition where it will be read again

**Files:**
- Modify: `lib/live-questions/questions.ts` — the `confirm_batch`/`confirm_group` branch (~136)
- Modify: `.claude/rules/document-intake.md`
- Modify: `docs/superpowers/specs/2026-08-09-live-questions-flow-design.md`

**Why this is a task and not a comment tacked onto Task 2:** the group-level question is a *deliberate* design choice with an accountant's condition attached. The next person to touch this flow needs to find the condition next to the code that depends on it, not in a Gmail thread. The reviewer should reject Task 2 if this is missing.

- [ ] **Step 1: Record it at the point the choice is made**

Above the `const kind = outcome.confidence === "high" ? ...` line in `questions.ts`, add:

```ts
    // ONE QUESTION PER MERCHANT GROUP, not per transaction — and Aaron approved
    // that on a condition the UI must keep honouring. 7 Aug 2026: "A is
    // defensible provided the subbie can expand a group to see the individual
    // payments before answering, and a single private-use percentage across a
    // merchant group (e.g. the year's phone bills) is exactly how you'd do it
    // manually anyway." So `GroupLines` in components/dashboard/ is not polish:
    // remove it and the model this branch implements is no longer signed off.
```

- [ ] **Step 2: Update the two docs**

In `.claude/rules/document-intake.md`, in the live-questions section, state that confirmation is per merchant group, that Aaron approved that on 7 Aug 2026, and that the condition is the expandable payment list — naming `components/dashboard/GroupLines.tsx`.

In the design spec, add a line to the confirmation-granularity discussion recording that option A was put to Aaron and approved with this condition, so the spec stops reading as an open question.

- [ ] **Step 3: Verify and commit**

```bash
npm test && npm run typecheck && npm run lint
git add lib/live-questions/questions.ts .claude/rules/document-intake.md docs/superpowers/specs/2026-08-09-live-questions-flow-design.md
git commit -m "docs(live-questions): record Aaron's condition on group-level confirmation"
```

---

### Task 4: Bring the branch up to date, verify the tree that will actually land, and merge PR #218

**Files:** none created or modified by hand. This task is verification and integration.

**Why this is not just "click merge".** Three specific hazards, each of which has bitten this repo before:

1. **The branch is one commit behind `develop`** — `d89bea5`, PR #215, which wired the AI statement-parse transport. GitHub reports `MERGEABLE`/`CLEAN`, but that is a *textual* judgement. CI's green was computed on a tree that does not contain #215.
2. **#215 and #218 both edited `CLAUDE.md` and `.claude/rules/document-intake.md`.** Two doc edits can merge without conflict and still leave a **self-contradictory document** — #215 updated the Document Intake section's account of what is wired, and so did #218. A clean merge is not a coherent merge.
3. **#215 changed `lib/statement-parse/bank-statement.ts`**, and the categorise step consumes `Reconciled<ParsedBankStatement>`. A type change there reaches this branch.

- [ ] **Step 1: Merge `develop` into the branch**

```bash
git fetch origin
git merge origin/develop
```

Expected: a clean merge. If `CLAUDE.md` or `document-intake.md` conflict, resolve by keeping **both** facts — #215's statement that the parse transport is wired, and #218's that the live-questions flow is built — never by taking one side wholesale.

- [ ] **Step 2: Read the merged docs for contradiction**

Read the merged **Document Intake** section of `CLAUDE.md` and all of `.claude/rules/document-intake.md` end to end. Confirm that, together, they say: parse is wired behind `AI_PARSE_ENABLED`; categorise is signed off but still unwired; live-questions is built behind `CUSTOMER_DASHBOARD_ENABLED`; recompute does not exist. Fix any sentence that contradicts another. This is a read-and-judge step — no command will surface it.

- [ ] **Step 3: Run the full pre-PR checks on the merged tree**

```bash
npm test && npm run typecheck && npm run lint && npm run build
```

Expected: all green. This is the first time these run against the tree that will actually land.

- [ ] **Step 4: Commit the merge and push**

```bash
git push origin docs/live-questions-flow-design
```

The merge commit needs no `-m` beyond git's default. **Never force-push.**

- [ ] **Step 5: Wait for CI, then confirm it is green on the new head**

```bash
gh pr checks 218 --watch
```

Expected: "Typecheck, test, build" and "E2E smoke (Playwright)" both pass. Do not proceed on a stale green from the previous head.

- [ ] **Step 6: Merge the PR**

The repo is **squash-merge only** and the **PR title becomes the commit message**, so confirm the title is still an accurate Conventional Commit for what the branch now contains before merging.

```bash
gh pr merge 218 --squash
```

- [ ] **Step 7: Update the Things task**

Mark "Build the live questions flow" (`AKRdvmY52z2tdkqmkza8Rx`) complete, and append to its log: the merge commit sha, that Aaron's option-A condition was met by `GroupLines` before merge, and that `capital_item` is scheduled for deletion under the cash-basis decision rather than being built out.

---

## Self-Review

**Spec coverage.** Aaron's condition has one requirement — expand a group to see its payments before answering — covered by Tasks 1 and 2, with Task 2 extending it to all five group-disposing screens and naming `BatchSweep` as the priority. His second statement (a single private-use percentage per group is correct) requires **no change**; it endorses existing behaviour, and the Global Constraints record it so nobody "improves" it into a per-payment split. Landing #218 is Task 4.

**Placeholders.** None. Every code step carries the code, and every fixture is named at its line number after checking the file.

**Type consistency.** `GroupLines({ group }: { group: MerchantGroup })` is the signature in Task 1 and the call in Task 2. `data-slot="group-line"` and `data-slot="group-line-amount"` are used identically in both tasks' tests. `CandidateLine` fields (`date`, `description`, `moneyOutPence`) match `lib/expense-categorise/types.ts`.

**Three errors caught in pre-flight and fixed here**, recorded so the same mistakes are not reintroduced:
1. An earlier draft cast amounts `as Pence`. `Pence` is a plain `number` alias (`lib/statement-parse/money.ts:27`), not a branded type, so those casts were no-ops and inconsistent with every existing fixture. Removed.
2. An earlier draft added `batchQuestionA`/`batchQuestionB`. The test file **already has** a `batchQuestions` array with exactly two `confirm_batch` fixtures (line ~95). Task 2 now reuses it.
3. An earlier draft hedged on the existing fixture names. They are confirmed: `apportionQuestion`, `confirmGroupQuestion`, `placeUnknownQuestion`, `cashWithdrawalQuestion`, `batchQuestions`, `capitalItemQuestion`.

**Known risk, stated not hidden.** `components/ui/collapsible.tsx` has **no other consumer in this repo**, so its behaviour under jsdom is unproven. Task 1 Step 4 names the fallback and its code rather than leaving it to be discovered.
