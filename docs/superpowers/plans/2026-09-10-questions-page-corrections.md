# Questions-page corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every exclusion on `/dashboard/questions` reversible, let the customer correct an AI-assigned category, stop "Some for work" collapsing, and reorder/highlight the page so outstanding work is visible.

**Architecture:** All card shapes keep going through `buildExpenseForm` — the documented "one door" whose cards `reachableQuestionIds` walks to decide the old runner's remainder. Excluded groups stop being fabricated as fieldless cards and instead carry an `exclusionReason` that `fieldsFor` dispatches on, so the four exclusion kinds get the right control each. A card's claim category becomes the **effective** category (`effective-category.ts`) rather than the categoriser's proposal, which is what makes a customer correction reshape the card. One new `Answer` kind, `deny_list_correction`, mirrors `personal_spend` exactly.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Tailwind v4 (CSS-first — no `tailwind.config.js`), shadcn/ui `base-nova` on Base UI (polymorphism via `render`, **never** Radix's `asChild`), Supabase, Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-10-questions-page-corrections-design.md` — read it alongside this plan; every task argues from a numbered section of it.

## Global Constraints

- **Branch:** work on `feature/questions-page-corrections`. **Never commit or push to `develop` or `main`** — a PreToolUse hook (`.claude/hooks/protect-branch.mjs`) blocks it mechanically.
- **In a worktree, git needs an absolute binary path:** use `/usr/bin/git -C <worktree-abs-path> …`. The RTK hook rewrites bare `git` to `rtk git`, which the worktree guard refuses. `gh` is unaffected.
- **The worktree guard also refuses compound bash** — no heredocs, no `&&`-chains, no runtime-variable paths. Use the Write tool and literal paths.
- **Run `npm ci` in the worktree before `npm run build`.** Without it the build fails, and `typecheck`/`lint` can report false errors.
- **⚠️ A PostToolUse quality hook typechecks every `.ts`/`.tsx` edit.** You therefore *cannot* sit in a red-test state: writing a test that calls a function which does not exist yet will exit-2 the hook. **That hook error IS your "verify it fails" evidence** — record it and move to the implementation step. The edit still applies.
- **Spelling: British English** in all prose, comments, commits and our own identifiers (`organise`, `categorise`, `normalise`, `behaviour`, `colour`, `analyse`, `licence` noun / `license` verb, `cancelled`). ⚠️ Never respell an external identifier (`authorization` header, Biome's `organizeImports`, npm names). ⚠️ Known legacy, do not "fix" piecemeal: `normalizeDisplayName`, `normalizeAvatarUrl`, `normalizeE164`.
- **All customer-facing copy goes in `lib/expense-form/copy.ts` as a plain string value.** `copy.test.ts` scans `Object.values(FORM_COPY)` and lowercases each — **a function value would silently exempt it from the check** that no copy here promises a filing.
- **`use_of_home` must never be selectable in any category control.** Drive the exclusion off `ExpenseCategory.needsCustomerHours`, never a hardcoded id.
- **Do not add to `ExpenseCategoryId`** (nine values, behind `EXPENSE_TAXONOMY_SIGNED_OFF`) or change `NEVER_ALLOWABLE`. Both are regulated content needing Aaron's sign-off.
- **Verification uses `--reporter=json`, not the printed pass count:** assert `numFailedTestSuites === 0`. A suite that crashes on import registers zero tests and still prints green.
- **`vitest.config.ts`'s `exclude` must keep spreading `configDefaults.exclude`.** This work happens under `.claude/worktrees/`, and Vite's glob descends into dot-directories.
- **Pre-PR gauntlet:** `npm test`, `npm run typecheck`, `npm run lint` (Biome — **not** `next lint`, removed in Next 16), `npm run build`. `npm run preview` is not required; nothing here is Cloudflare-runtime-specific.

## Deviations from the spec, for review

Two, both narrowings found while planning. Raise with Gabriel before Task 9 if either is unwelcome.

1. **§5's `answers: [...]` array is restricted to the confirm+amount pair** it exists for, rather than being a general batch endpoint. `POST /api/dashboard/answers` is ~1000 lines and threads roster minting, work-use drafts, vehicle-ownership checks and method locks; a general array would multiply every one of those paths through a regulated route. Both kinds in the pair are group-scoped and neither is vehicle-scoped, so the narrow version needs none of that machinery. The approved property — cannot half-land — is fully preserved.
2. **§3.2's exclusion reasons are FOUR, not three.** The spec's table omits `unplaceable`, which `build.ts`'s `p.outcome.kind !== "proposed"` catches today and renders as a fieldless row exactly like the other two. It is split by `isCashWithdrawal(group)`: `place_unknown` gets a card-level category picker like `personal`; **`cash_withdrawal` deliberately does not**, because it needs a second answer (`spentPence`) and `field.when` can only match `{field, equals: "<one string>"}` — "any business category" is not expressible, so the amount could not be revealed conditionally. Its card renders its lines plus a pointer that the question is asked below, and the runner keeps collecting it.

---

## File Structure

**Create**

| File | Responsibility |
| --- | --- |
| `lib/expense-form/transaction-categories.ts` | The category list a customer may route a transaction into, plus the `NOT_BUSINESS` sentinel and the `CategoryChoice` type. Pure data — one definition shared by the runner and the cards. |
| `lib/expense-form/transaction-categories.test.ts` | Pins the `use_of_home` exclusion to `needsCustomerHours`. |
| `components/dashboard/CategoryOptions.tsx` | The `<option>` list JSX shared by the runner's questions and the cards' pickers. |
| `lib/expense-form/exclusion-reason.ts` | `exclusionReasonFor` — why a group is not claimed. Pure. |
| `lib/expense-form/exclusion-reason.test.ts` | Its four reasons plus the null case. |

**Modify**

| File | Change |
| --- | --- |
| `lib/live-questions/types.ts` | add the `deny_list_correction` member to the **`Answer`** union only — **not** `Question` (§4.3) |
| `lib/live-questions/effective-category.ts` | `decidingAnswer` looks up the correction for a `never_allowable` outcome; `effectiveCategory` honours it |
| `lib/live-questions/apply.ts:269` | the unconditional `continue` becomes answer-aware, mirroring the `personal` branch below it |
| `lib/live-questions/store.ts` | add `saveAnswers` (one multi-row insert) to the interface and both implementations |
| `lib/expense-form/answer-scope.ts` | add `deny_list_correction:` to `GROUP_SCOPED_QUESTION_ID_PREFIXES` |
| `lib/expense-form/types.ts` | add `ExclusionReason` and `ExpenseCard.exclusionReason` |
| `lib/expense-form/build.ts` | real excluded cards; claim/presentation category from `effectiveCategory` |
| `lib/expense-form/fields.ts` | `fieldsFor` dispatch for the four exclusion reasons |
| `lib/expense-form/copy.ts` | new copy strings and the exclusion-reason titles |
| `app/api/dashboard/answers/route.ts` | accept `deny_list_correction`; accept the confirm+amount pair |
| `components/dashboard/ExpenseCardView.tsx` | shadcn `Field` primitives; radio controls; pair-post; excluded-card rendering |
| `components/dashboard/ExpenseFormPage.tsx` | section order, highlight, persistent message, button focus |
| `components/dashboard/QuestionRunner.tsx` | import the extracted categories instead of its own copies |

---

## Task 1: Extract the shared transaction-category list

The DRY prerequisite for every category picker in this plan. `TRANSACTION_CATEGORIES`, `NOT_BUSINESS` and `CategoryOptions` are module-private inside `QuestionRunner.tsx` today; the cards need the same list, and two copies would drift. The drift that matters is `use_of_home` reappearing in one of them.

**Files:**
- Create: `lib/expense-form/transaction-categories.ts`
- Create: `lib/expense-form/transaction-categories.test.ts`
- Create: `components/dashboard/CategoryOptions.tsx`
- Modify: `components/dashboard/QuestionRunner.tsx` (remove its private copies at ~`:99`, ~`:1586`, ~`:1597`; import instead)

**Interfaces:**
- Consumes: `EXPENSE_CATEGORIES`, `ExpenseCategoryId` from `@/config/expense-categories`
- Produces: `NOT_BUSINESS: "not_business"`, `type CategoryChoice = ExpenseCategoryId | typeof NOT_BUSINESS`, `TRANSACTION_CATEGORIES: readonly ExpenseCategory[]`, `<CategoryOptions notBusinessLabel={string} />`

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/transaction-categories.test.ts
import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import { NOT_BUSINESS, TRANSACTION_CATEGORIES } from "./transaction-categories";

describe("TRANSACTION_CATEGORIES", () => {
  it("omits use_of_home, whose claim is an hours-banded flat rate and not a share of a transaction", () => {
    expect(TRANSACTION_CATEGORIES.map((c) => c.id)).not.toContain("use_of_home");
  });

  // The exclusion must be DERIVED, so a tenth hours-based category inherits it.
  it("omits exactly the hours-based categories, by predicate rather than by id", () => {
    const omitted = EXPENSE_CATEGORIES.filter(
      (c) => !TRANSACTION_CATEGORIES.some((t) => t.id === c.id),
    );
    expect(omitted.length).toBeGreaterThan(0);
    expect(omitted.every((c) => c.needsCustomerHours)).toBe(true);
  });

  it("keeps the sentinel distinct from every real category id", () => {
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).not.toContain(NOT_BUSINESS);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/expense-form/transaction-categories.test.ts`
Expected: FAIL — `Failed to resolve import "./transaction-categories"`. (The quality hook may also exit 2 on the edit; that is the same evidence.)

- [ ] **Step 3: Create the shared module**

```ts
// lib/expense-form/transaction-categories.ts
/**
 * The categories a customer may route a TRANSACTION into, and the sentinel for
 * "not for the business at all".
 *
 * ⚠️ ONE DEFINITION, SHARED BY THE RUNNER AND THE CARDS. Both surfaces let a
 * customer name a category (`place_unknown`/`cash_withdrawal` in
 * components/dashboard/QuestionRunner.tsx, and the excluded-card pickers in
 * components/dashboard/ExpenseCardView.tsx). A second copy would drift, and the
 * drift that matters is `use_of_home` reappearing in one of them.
 *
 * `use_of_home` is excluded and must stay excluded. Its claim is HMRC's
 * hours-banded flat rate applied to the hours the customer declares
 * (`use_of_home_hours`), never a share of a transaction's value: picking it here
 * claimed a household bill in full, bypassing the bands entirely and stacking on
 * top of the flat-rate claim. Apportioning household bills is the one thing
 * Aaron explicitly refused to have us do — "We don't want to get involved in
 * calculating this" — so it is not merely a wrong figure but a method he
 * declined. Driven off `needsCustomerHours` rather than a hardcoded id so a
 * tenth hours-based category inherits this by construction.
 */
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseCategoryId,
} from "@/config/expense-categories";

/** "Not for the business." Deliberately not an `ExpenseCategoryId`. */
export const NOT_BUSINESS = "not_business" as const;

/** A category control's value: one of the nine, or the not-business sentinel. */
export type CategoryChoice = ExpenseCategoryId | typeof NOT_BUSINESS;

export const TRANSACTION_CATEGORIES: readonly ExpenseCategory[] =
  EXPENSE_CATEGORIES.filter((c) => !c.needsCustomerHours);
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-form/transaction-categories.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Extract the JSX**

```tsx
// components/dashboard/CategoryOptions.tsx
"use client";

/**
 * Category `<option>`s shared by every surface that lets a customer name a
 * category — the runner's `PlaceUnknownQuestion`/`CashWithdrawalQuestion` and
 * the excluded cards' pickers.
 *
 * `notBusinessLabel` is a prop, not a second hardcoded string, precisely so call
 * sites can word it differently ("Not for the business" vs "None of it was for
 * the business") without the option LIST duplicating and drifting.
 */
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";

export function CategoryOptions({
  notBusinessLabel,
}: {
  notBusinessLabel: string;
}) {
  return (
    <>
      <option value="" disabled>
        Choose one
      </option>
      {TRANSACTION_CATEGORIES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
      <option value={NOT_BUSINESS}>{notBusinessLabel}</option>
    </>
  );
}
```

- [ ] **Step 6: Point QuestionRunner at the shared copies**

In `components/dashboard/QuestionRunner.tsx`: delete the local `NOT_BUSINESS` const (~`:99`), the local `TRANSACTION_CATEGORIES` (~`:1586`) **including its long doc comment, which moves to the new module**, and the local `CategoryOptions` function (~`:1597`). Add:

```tsx
import { CategoryOptions } from "./CategoryOptions";
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";
```

Keep every `useState<ExpenseCategoryId | typeof NOT_BUSINESS | "">` annotation exactly as written — `NOT_BUSINESS` is now imported but its type is unchanged. (`TRANSACTION_CATEGORIES` may become unused in this file once `CategoryOptions` moves; if Biome reports it unused, drop it from the import. Removing an import your own change orphaned is in scope.)

- [ ] **Step 7: Verify nothing regressed**

Run: `npx vitest run components/dashboard/QuestionRunner.test.tsx lib/expense-form`
Expected: PASS, with no snapshot or count changes — this step is a pure refactor.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/transaction-categories.ts lib/expense-form/transaction-categories.test.ts components/dashboard/CategoryOptions.tsx components/dashboard/QuestionRunner.tsx
/usr/bin/git -C <worktree> commit -m "refactor(expense-form): share one transaction-category list between runner and cards"
```

---

## Task 2: `exclusionReasonFor` — why a group is not claimed

**Files:**
- Create: `lib/expense-form/exclusion-reason.ts`
- Create: `lib/expense-form/exclusion-reason.test.ts`

**Interfaces:**
- Consumes: `Proposal` from `@/lib/expense-categorise/types`, `Answer` from `@/lib/live-questions/types`
- Produces: `type ExclusionReason = "declined" | "personal" | "place_unknown" | "cash_withdrawal" | "never_allowable"`, `exclusionReasonFor(outcome: Proposal["outcome"], answer: Answer | undefined, isCash: boolean): ExclusionReason | null`

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/exclusion-reason.test.ts
import { describe, expect, it } from "vitest";
import type { Proposal } from "@/lib/expense-categorise/types";
import type { Answer } from "@/lib/live-questions/types";
import { exclusionReasonFor } from "./exclusion-reason";

const proposed: Proposal["outcome"] = {
  kind: "proposed",
  category: "materials",
  confidence: "high",
  reason: "Builders' merchant.",
};

describe("exclusionReasonFor", () => {
  it("reads a deny-list hit as never_allowable", () => {
    expect(
      exclusionReasonFor(
        { kind: "never_allowable", matched: "parking fine" },
        undefined,
        false,
      ),
    ).toBe("never_allowable");
  });

  it("reads a classifier personal call as personal", () => {
    expect(
      exclusionReasonFor(
        { kind: "personal", reason: "Looks like household spending." },
        undefined,
        false,
      ),
    ).toBe("personal");
  });

  it("splits unplaceable on whether the group is a cash withdrawal", () => {
    const unplaceable: Proposal["outcome"] = { kind: "unplaceable" };
    expect(exclusionReasonFor(unplaceable, undefined, false)).toBe("place_unknown");
    expect(exclusionReasonFor(unplaceable, undefined, true)).toBe("cash_withdrawal");
  });

  it("reads a customer's own decline as declined", () => {
    const declined: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, declined, false)).toBe("declined");
  });

  // An ACCEPTED proposal is not excluded at all, and must not be given a reason
  // just because it has an answer.
  it("returns null for an accepted proposal", () => {
    const accepted: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, accepted, false)).toBeNull();
  });

  it("returns null for an unanswered proposal", () => {
    expect(exclusionReasonFor(proposed, undefined, false)).toBeNull();
  });
});
```

⚠️ If the `Proposal["outcome"]` literals above do not typecheck, read
`lib/expense-categorise/types.ts` and correct the fixtures to the real shape rather
than casting. A cast here would hide a genuine mismatch.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/expense-form/exclusion-reason.test.ts`
Expected: FAIL — `Failed to resolve import "./exclusion-reason"`.

- [ ] **Step 3: Implement**

```ts
// lib/expense-form/exclusion-reason.ts
/**
 * WHY a merchant group is not being claimed — the fact that decides which
 * control its card carries.
 *
 * ⚠️ FIVE REASONS, NOT ONE "excluded" STATE, because they are not
 * interchangeable. Two are the customer's own decision to reverse; two are a
 * classifier guess they should overrule; one is Aaron's regulated deny list,
 * where only the MATCH is correctable and never the rule. A single flag would
 * make the deny-list card look like the others and invite giving it the same
 * control.
 *
 * ⚠️ NOT A PRESENTATION CATEGORY. `PresentationCategory` drives titling, and
 * three of these keep the merchant's own description as their title, so
 * overloading it would lose that.
 *
 * Returns null when the group is claimable — an accepted or still-unanswered
 * proposal. Callers decide EXCLUSION from `applyAnswers`' own `excluded` list
 * (the single source of truth); this function only names the reason.
 */
import type { Proposal } from "@/lib/expense-categorise/types";
import type { Answer } from "@/lib/live-questions/types";

export type ExclusionReason =
  | "declined"
  | "personal"
  | "place_unknown"
  | "cash_withdrawal"
  | "never_allowable";

export function exclusionReasonFor(
  outcome: Proposal["outcome"],
  answer: Answer | undefined,
  isCash: boolean,
): ExclusionReason | null {
  if (outcome.kind === "never_allowable") return "never_allowable";
  if (outcome.kind === "personal") return "personal";
  // Which of the two was ASKED is decided by CASH_WITHDRAWAL_MARKERS, so the
  // caller passes the same `isCashWithdrawal` verdict `buildQuestions` used
  // rather than this module re-deriving it a second, driftable way.
  if (outcome.kind === "unplaceable") {
    return isCash ? "cash_withdrawal" : "place_unknown";
  }
  // A `proposed` group is excluded only by the customer's own decline. The
  // decline lives in `accepted: false`; `category` is still stamped on a
  // decline (for the evidence half of the append-only row) and must NOT be
  // read as an acceptance.
  if (
    (answer?.kind === "confirm_group" || answer?.kind === "confirm_batch") &&
    !answer.accepted
  ) {
    return "declined";
  }
  return null;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-form/exclusion-reason.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/exclusion-reason.ts lib/expense-form/exclusion-reason.test.ts
/usr/bin/git -C <worktree> commit -m "feat(expense-form): name why a merchant group is not claimed"
```

---

## Task 3: `deny_list_correction` through the regulated path

Spec §4. The customer corrects the deny list's **match**, never its rule.

**Files:**
- Modify: `lib/live-questions/types.ts` (the `Answer` union)
- Modify: `lib/live-questions/effective-category.ts` (`decidingAnswer`, `effectiveCategory`)
- Modify: `lib/live-questions/apply.ts:269`
- Test: `lib/live-questions/effective-category.test.ts`, `lib/live-questions/apply.test.ts`, `lib/live-questions/questions.test.ts`

**Interfaces:**
- Produces: `Answer` member `{ questionId: string; kind: "deny_list_correction"; category: ExpenseCategoryId | null }`, addressed as `questionId("deny_list_correction", merchantKey)`
- Consumes: `exclusionReasonFor` is not used here; this task is the answer plumbing only

- [ ] **Step 1: Write the failing tests**

```ts
// add to lib/live-questions/effective-category.test.ts
it("lets a deny-list correction rescue a never_allowable group", () => {
  const proposal = {
    group: group("travis perkins"),
    outcome: { kind: "never_allowable", matched: "payment on account" },
  } as Proposal;
  const answer: Answer = {
    questionId: questionId("deny_list_correction", "travis perkins"),
    kind: "deny_list_correction",
    category: "materials",
  };
  const byId = new Map([[answer.questionId, answer]]);
  expect(decidingAnswer(proposal, byId)).toBe(answer);
  expect(effectiveCategory(proposal.outcome, answer)).toBe("materials");
});

it("keeps a never_allowable group excluded when the correction agrees with us", () => {
  const answer: Answer = {
    questionId: questionId("deny_list_correction", "dvla fine"),
    kind: "deny_list_correction",
    category: null,
  };
  expect(
    effectiveCategory({ kind: "never_allowable", matched: "parking fine" }, answer),
  ).toBeNull();
});
```

```ts
// add to lib/live-questions/apply.test.ts
it("claims a corrected deny-list group", () => {
  const proposals = [
    {
      group: group("travis perkins", 120_00),
      outcome: { kind: "never_allowable", matched: "payment on account" },
    },
  ] as Proposal[];
  const answers: Answer[] = [
    {
      questionId: questionId("deny_list_correction", "travis perkins"),
      kind: "deny_list_correction",
      category: "materials",
    },
  ];
  const applied = applyAnswers(proposals, answers, [], []);
  expect(applied.excluded).toHaveLength(0);
  expect(applied.confirmed).toHaveLength(1);
});

it("excludes an uncorrected deny-list group, naming the phrase that matched", () => {
  const proposals = [
    {
      group: group("dvla", 60_00),
      outcome: { kind: "never_allowable", matched: "parking fine" },
    },
  ] as Proposal[];
  const applied = applyAnswers(proposals, [], [], []);
  expect(applied.excluded).toHaveLength(1);
  expect(applied.excluded[0].reason).toContain("parking fine");
});
```

```ts
// add to lib/live-questions/questions.test.ts
// ⚠️ THE GUARD FOR §4.3. If this ever fails, every subbie is being asked to
// confirm their own parking fines and the "things to check" count has grown.
it("never asks a question about a deny-list group, corrected or not", () => {
  const proposals = [
    {
      group: group("dvla", 60_00),
      outcome: { kind: "never_allowable", matched: "parking fine" },
    },
  ] as Proposal[];
  expect(buildQuestions(proposals, [], [], [])).toHaveLength(0);

  const corrected: Answer[] = [
    {
      questionId: questionId("deny_list_correction", "dvla"),
      kind: "deny_list_correction",
      category: "materials",
    },
  ];
  expect(
    buildQuestions(proposals, corrected, [], []).filter((q) =>
      q.id.startsWith("deny_list_correction:"),
    ),
  ).toHaveLength(0);
});
```

⚠️ Reuse each test file's existing `group(...)` / proposal helpers rather than
introducing new fixtures — read the top of the file first. A corrected group may
legitimately produce *other* questions (an apportionment, for instance), which is why
the second assertion filters by id prefix instead of asserting an empty array.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run lib/live-questions/effective-category.test.ts lib/live-questions/apply.test.ts lib/live-questions/questions.test.ts`
Expected: FAIL — `"deny_list_correction"` is not assignable to `Answer`.

- [ ] **Step 3: Add the `Answer` member**

In `lib/live-questions/types.ts`, immediately after the `personal_spend` member of the **`Answer`** union (~`:420`):

```ts
  /**
   * A correction to a DENY-LIST MATCH, never to the deny-list rule.
   *
   * `NEVER_ALLOWABLE` entries are lowercase substrings matched with
   * `text.includes()` against the merchant key and every line description
   * (config/expense-categories.ts), and that match is a guess: "payment on
   * account" is standard builders'-merchant wording as well as HMRC's, so a
   * subbie paying down a trade account can be denied as personal tax. The rule
   * ("a parking fine is never deductible", Aaron 5 Aug 2026) is not the
   * customer's to overrule; the classification is theirs to correct, and they
   * are the only person who knows what the payment was for. Aaron set the
   * precedent himself on client entertaining, where no narrative can
   * distinguish it from subsistence: "2. Agreed with it being a confirmation"
   * (7 Aug 2026).
   *
   * `null` = agreed, leave it out. A category = "that is not what this was".
   * Same semantics as `personal_spend`, deliberately — see `effectiveCategory`.
   *
   * ⚠️ THERE IS NO MATCHING `Question` MEMBER, AND MUST NOT BE. `buildQuestions`
   * keeps skipping `never_allowable`; if this entered the outstanding set every
   * subbie would be asked to confirm their own fines and Aaron's "stated, not
   * negotiable" ruling would be inverted into an interrogation. It is answerable
   * from a card field whose questionId is never outstanding — the same shape as
   * `works_from_home` and `additional_expenses`.
   */
  | {
      questionId: string;
      kind: "deny_list_correction";
      category: ExpenseCategoryId | null;
    }
```

⚠️ **DO NOT PASTE THAT COMMENT AS WRITTEN — one clause of it is wrong, and it caused a
Critical defect.** "`buildQuestions` keeps skipping `never_allowable`" was true when this
plan was written and stopped being true in the same task: a rescued group needs the same
follow-ups every other rescue gets (attribution, then apportionment), and withholding them
puts the group's FULL total on box 20 with the private share never asked for. What survives
is the narrower rule — an UNANSWERED deny-list group produces ZERO questions, and there is
no `deny_list_correction` member of the `Question` union. See spec §4.3 (narrowed 10 Sep
2026) and the shipped comment on the `Answer` member in
[lib/live-questions/types.ts](../../../lib/live-questions/types.ts) for the wording that
actually landed.

Add `"deny_list_correction"` to the `QuestionKind` string list used by `questionId()` **only if that helper's parameter type requires it** — read `:207` and follow whatever the existing `additional_expenses` case does.

- [ ] **Step 4: Teach `effective-category.ts` the correction**

In `decidingAnswer`, before the final `return undefined`:

```ts
  if (outcome.kind === "never_allowable") {
    return byId.get(questionId("deny_list_correction", group.merchantKey));
  }
```

Replace the trailing comment (`// never_allowable is never asked as a category question…`) with:

```ts
  // Reached only by an outcome kind with no category answer of its own.
  // ⚠️ never_allowable is handled ABOVE and is no longer a dead end: the deny
  // list is regulated content whose RULE the customer does not overrule, but
  // whose MATCH — a substring test against a bank narrative — they can correct.
  // It is still never ASKED (questions.ts), only answerable from its card.
  return undefined;
```

In `effectiveCategory`, beside the `personal_spend` branch:

```ts
  if (answer?.kind === "deny_list_correction") {
    // Identical semantics to `personal_spend`: null excludes, a category
    // rescues. There is no proposed category behind a `never_allowable` outcome
    // to fall back to, so an uncorrected group returns null below and claims
    // nothing.
    return answer.category;
  }
```

- [ ] **Step 5: Make `apply.ts` answer-aware**

Replace the block at `lib/live-questions/apply.ts:269`:

```ts
    if (outcome.kind === "never_allowable") {
      const answer = decidingAnswer(proposal, byId);
      const category =
        answer?.kind === "deny_list_correction"
          ? effectiveCategory(outcome, answer)
          : null;
      if (category === null) {
        // The deny list's own words, kept verbatim: `matched` is the phrase that
        // triggered it, and the card shows the customer the same phrase so their
        // correction is informed rather than a guess at what we objected to.
        excluded.push({
          group,
          reason: `Never allowable (${outcome.matched}).`,
        });
        continue;
      }
      // Corrected into a real category. From here it is an ordinary claim and
      // takes the SAME guards as the `personal` branch below — including the
      // mileage disposition, so a correction to motor_and_fuel cannot buy a
      // second claim past the method lock.
      const disposition =
        category === "motor_and_fuel"
          ? dispositionFor(group.merchantKey)
          : "claim";
      // ⚠️ `"unattributed"` is the ONLY disposition that returns early here, and
      // it is safe ONLY because `buildQuestions` pushes the attribution question
      // for a rescued group — "neither bucket" then means "outstanding", not
      // "vanished". A `"drop"` must NOT return early: route it through the shared
      // tail, where `refusalBeforeAsking` turns it into an exclusion carrying
      // "Excluded: mileage was claimed instead." An early `continue` there leaves
      // the group in no bucket at all, off the customer's screen with no reason.
      if (disposition === "unattributed") continue;
      // …then fall into the shared tail the `personal` branch uses to mint the claim.
    }
```

⚠️ **This fence was itself the source of a Critical defect and has been corrected in
place.** As first written it carried `if (disposition === "drop") continue;` on the line
after the `"unattributed"` check, and it was pasted verbatim — which stranded a corrected
motor group in neither `confirmed` nor `excluded`. The line is gone rather than merely
annotated, because a fence in a plan is an instruction to paste, not a historical record:
prose beside it does not survive an implementer extracting the block. What the removed
line said, and why it was wrong, is kept in this note and in the shipped comments at
`lib/live-questions/apply.ts` and `lib/live-questions/types.ts`.

⚠️ **Do not hand-roll the claim minting.** Read the `personal` branch immediately
below (its `refusal`/`pushClaim` tail) and route the corrected group through the same
code, extracting a shared local helper if the two would otherwise be duplicated. Two
paths minting a claim is exactly the defect `effective-category.ts`'s module doc
records.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/live-questions`
Expected: PASS, including the pre-existing suites.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git -C <worktree> add lib/live-questions/types.ts lib/live-questions/effective-category.ts lib/live-questions/apply.ts lib/live-questions/effective-category.test.ts lib/live-questions/apply.test.ts lib/live-questions/questions.test.ts
/usr/bin/git -C <worktree> commit -m "feat(live-questions): let a customer correct a deny-list match, never its rule"
```

---

## Task 4: `ExpenseCard.exclusionReason` and real excluded cards

Spec §3.1–§3.3. The card stops being fabricated.

**Files:**
- Modify: `lib/expense-form/types.ts`
- Modify: `lib/expense-form/build.ts:325-345` (the non-`proposed` branch)
- Test: `lib/expense-form/build.test.ts`

**Interfaces:**
- Consumes: `exclusionReasonFor` (Task 2), `ExclusionReason` (Task 2), `isCashWithdrawal` from `@/lib/live-questions/cash`, `decidingAnswer`/`effectiveCategory` from `@/lib/live-questions/effective-category`
- Produces: `ExpenseCard.exclusionReason: ExclusionReason | null`; excluded cards now carry `groups: [p.group]` and `lines`

- [ ] **Step 1: Write the failing test**

```ts
// add to lib/expense-form/build.test.ts
it("gives an excluded group a real card, so its payments can be inspected", () => {
  const form = buildExpenseForm({
    proposals: [
      {
        group: group("dvla", 60_00),
        outcome: { kind: "never_allowable", matched: "parking fine" },
      },
    ] as Proposal[],
    answers: [],
    taxYear: "2025-26",
  });
  const card = form.cards.find((c) => c.id === "dvla");
  expect(card?.exclusionReason).toBe("never_allowable");
  expect(card?.status).toBe("excluded");
  // The 12-payments requirement: GroupLines needs `groups`, which the old
  // fabricated card left empty.
  expect(card?.groups).toHaveLength(1);
  expect(card?.statementTotalPence).toBe(60_00);
});

it("gives a classifier personal call a card with a personal_spend field", () => {
  const form = buildExpenseForm({
    proposals: [
      {
        group: group("tesco", 40_00),
        // ⚠️ `personal` carries `confidence` as well as `reason` — verified
        // against `ProposalOutcome` in lib/expense-categorise/types.ts. It is
        // there for AUDIT (how often the classifier reaches for this), never
        // for the claim, but it is required and a fixture without it will not
        // typecheck. `unplaceable` likewise requires `reason`.
        outcome: {
          kind: "personal",
          confidence: "high",
          reason: "Looks like household spending.",
        },
      },
    ] as Proposal[],
    answers: [],
    taxYear: "2025-26",
  });
  const card = form.cards.find((c) => c.id === "tesco");
  expect(card?.exclusionReason).toBe("personal");
  expect(card?.fields.map((f) => f.questionId)).toContain(
    questionId("personal_spend", "tesco"),
  );
});

it("marks a claimable card with no exclusion reason", () => {
  const form = buildExpenseForm({
    proposals: [proposal("screwfix", "materials", "high")],
    answers: [],
    taxYear: "2025-26",
  });
  expect(form.cards.find((c) => c.id === "screwfix")?.exclusionReason).toBeNull();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/expense-form/build.test.ts`
Expected: FAIL — `exclusionReason` does not exist on `ExpenseCard`.

- [ ] **Step 3: Add the field to the type**

In `lib/expense-form/types.ts`, inside `ExpenseCard`, after `status`:

```ts
  /**
   * WHY this card is not claimed, or null when it is claimable.
   *
   * ⚠️ Read `status === "excluded"` for WHETHER; read this for WHY. The two are
   * separate because the reason decides which control the card carries and the
   * status does not: a customer's own decline is theirs to reverse with the
   * card's ordinary choice control, while a deny-list match needs the matched
   * phrase, a warning, and a correction that never disputes the rule.
   */
  exclusionReason: ExclusionReason | null;

  /**
   * The deny-list phrase that matched, for a `never_allowable` card only; null
   * everywhere else.
   *
   * Carried on the card because the CARD shows it to the customer
   * (`FORM_COPY.denyListWarning`) and `fieldsFor` is not given the outcome.
   * Showing the trigger is what makes the correction informed — a customer who
   * can see we objected to the words "payment on account" can tell us it was
   * their builders' merchant; one shown only "not allowable" cannot.
   */
  matchedPhrase: string | null;
```

Add `export type { ExclusionReason } from "./exclusion-reason";` — or import and re-export — so consumers get it from the same module as `ExpenseCard`.

⚠️ **Every existing `cards.push({...})` site in `build.ts` must gain both new fields**
(`exclusionReason: null`, `matchedPhrase: null` on the ordinary, vehicle and
"Anything else?" cards). TypeScript will name each one; do not use a partial or a
default to avoid touching them, because a card silently defaulting to
`exclusionReason: null` when it *is* excluded would render as claimable.

- [ ] **Step 4: Rebuild the excluded branch**

Replace `build.ts`'s `if (p.outcome.kind !== "proposed") { … continue; }` block. The three-way rule, in this order:

```ts
  for (const p of proposals) {
    const deciding = decidingAnswer(p, byId);
    const effective = effectiveCategory(p.outcome, deciding);
    const excludedByApply = applied.excluded.some(
      (e) => e.group.merchantKey === p.group.merchantKey,
    );
    const reason =
      effective === null || excludedByApply
        ? exclusionReasonFor(p.outcome, deciding, isCashWithdrawal(p.group))
        : null;

    if (reason !== null) {
      cards.push(excludedCard(p, reason));
      continue;
    }
    if (effective === null) continue; // nothing claimable and no reason: leave it out entirely
    // …the ordinary path, now keyed on `effective` rather than p.outcome.category
  }
```

⚠️ **Order matters and both halves of the condition are load-bearing.** `effective === null` catches an unanswered `personal`, a `personal` confirmed as personal, and an uncorrected deny-list hit. `excludedByApply` catches the case `effective` cannot: a **declined** `proposed` group, where `effectiveCategory` returns `answer.category ?? proposed` — **non-null even on a decline**, because the decline lives in `accepted: false` and the category is still stamped for the evidence row. Reading only `effective` would render a declined card as claimable.

`excludedCard(p, reason)` is a local helper building the card with: `id: p.group.merchantKey`, `exclusionReason: reason`, `status: "excluded"`, `groups: [p.group]`, `lines: p.group.lines`, `statementTotalPence: p.group.totalPence`, `merchants: [p.group.exampleDescription]`, `amountMeaning: FORM_COPY.amountMeaning`, `possiblePence: null`, `claimablePence: null`, title from Task 5's copy, `fields: fieldsFor({ … })` from Task 5, and:

```ts
      // Only a deny-list hit has a phrase; `matched` lives on that outcome
      // alone, so this is a type-narrowed read, never an optional-chain over a
      // union that might not carry it.
      matchedPhrase:
        p.outcome.kind === "never_allowable" ? p.outcome.matched : null,
```

Until Task 5 lands, pass `fields: []` and the merchant description as the title so this task's tests pass on their own.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/expense-form`
Expected: the first and third new tests PASS. **The `personal_spend` field assertion still FAILS** — Task 5 adds the fields. Mark it `it.todo` (or `it.fails`) with a comment naming Task 5, and re-enable it there. Do not leave it silently deleted.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/types.ts lib/expense-form/build.ts lib/expense-form/build.test.ts
/usr/bin/git -C <worktree> commit -m "feat(expense-form): build real cards for excluded groups"
```

---

## Task 5: Fields and copy for the four exclusion reasons

Spec §3.2, §4.4, and the deviation note. Re-enables Task 4's deferred assertion.

**Files:**
- Modify: `lib/expense-form/copy.ts`
- Modify: `lib/expense-form/fields.ts`
- Modify: `lib/expense-form/build.ts` (call `fieldsFor` for excluded cards; real titles)
- Test: `lib/expense-form/fields.test.ts`, `lib/expense-form/build.test.ts`, `lib/expense-form/copy.test.ts`

**Interfaces:**
- Consumes: `ExclusionReason` (Task 2), `NOT_BUSINESS` (Task 1)
- Produces: `fieldsFor` accepts `exclusionReason: ExclusionReason | null` on `FieldContext`; a new `"category"` value on `FieldControl`

- [ ] **Step 1: Write the failing tests**

```ts
// add to lib/expense-form/fields.test.ts
it("offers a category picker for a classifier personal call", () => {
  const fields = fieldsFor(ctx({ exclusionReason: "personal", merchantKey: "tesco" }));
  const picker = fields.find((f) => f.control === "category");
  expect(picker?.questionId).toBe(questionId("personal_spend", "tesco"));
  expect(picker?.help.length).toBeGreaterThan(0);
});

it("offers a correction for a deny-list match", () => {
  const fields = fieldsFor(ctx({ exclusionReason: "never_allowable", merchantKey: "dvla" }));
  const picker = fields.find((f) => f.control === "category");
  expect(picker?.questionId).toBe(questionId("deny_list_correction", "dvla"));
});

// The deviation note: a cash withdrawal needs an amount as well as a category,
// which `when: {field, equals}` cannot reveal conditionally, so the runner keeps it.
it("offers no card control for a cash withdrawal", () => {
  const fields = fieldsFor(ctx({ exclusionReason: "cash_withdrawal", merchantKey: "atm" }));
  expect(fields.filter((f) => f.questionId !== null)).toHaveLength(0);
});

it("re-offers the ordinary choice control for a customer's own decline", () => {
  const fields = fieldsFor(
    ctx({ exclusionReason: "declined", presentation: "tools_materials", merchantKey: "screwfix" }),
  );
  expect(fields.find((f) => f.id === "business_use")?.control).toBe("choice");
});
```

⚠️ `ctx(...)` is whatever helper `fields.test.ts` already uses to build a
`FieldContext` — read the file and extend that helper with the new field rather than
writing a fresh literal per test.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run lib/expense-form/fields.test.ts`
Expected: FAIL — `exclusionReason` is not a property of `FieldContext`; `"category"` is not a `FieldControl`.

- [ ] **Step 3: Add the copy**

In `lib/expense-form/copy.ts`, inside `FORM_COPY`:

```ts
  excludedHeading: "Not counted as expenses",
  excludedHelp:
    "These aren't in your total. If we've got one wrong, put it right here.",
  // ⚠️ REGULATED WORDING. It must say what the deny list ASSUMED, never that the
  // customer may claim a cost the rules disallow. The phrase that matched is
  // substituted at the call site, so this stays a plain string and the
  // copy.test.ts scan over Object.values(FORM_COPY) still covers it.
  denyListWarning:
    "We left this out because the payment mentions “{matched}”, which usually means a fine, a tax payment or money you drew out — none of which can go on a tax return.",
  denyListCorrect: "That's not what this was",
  personalWarning:
    "This looked like personal or household spending, so we left it out.",
  cashWithdrawalPointer:
    "We've asked about this below, where you can tell us what the cash was spent on.",
  // ⚠️ For the sixth reason, `claimed_elsewhere` (see the `fieldsFor` dispatch).
  // It must NOT read as a refusal: the cost is being claimed, just not here, and
  // a customer who reads "not counted" about a cost that IS counted will try to
  // add it again. Say where it went.
  claimedElsewhere:
    "This is already included a different way — through the mileage rate or the working-from-home rate — so we've left it out here to avoid claiming it twice.",
```

Add this to `copy.test.ts` — the placeholder is the contract with the call site, and a
copy edit that dropped it would render the warning with no phrase in it:

```ts
it("keeps the {matched} placeholder the deny-list card substitutes into", () => {
  expect(FORM_COPY.denyListWarning).toContain("{matched}");
});
```

- [ ] **Step 4: Add the control and the dispatch**

In `lib/expense-form/types.ts`, add `"category"` to `FieldControl`, and to `CardAnswerValue`:

```ts
  | {
      /**
       * A category the CUSTOMER named, or null for "not for the business".
       * Distinct from `choice` because its values are `ExpenseCategoryId`s, and
       * a plain string choice would let a presentation value reach a claim.
       */
      kind: "category";
      category: ExpenseCategoryId | null;
    }
```

In `lib/expense-form/fields.ts`, add `exclusionReason: ExclusionReason | null` to `FieldContext`, and at the very top of `fieldsFor`:

```ts
  // ⚠️ EXCLUSION REASON WINS OVER PRESENTATION, and only for the reasons that
  // need their own control. `declined` deliberately falls through to the
  // ordinary switch below: a customer's own "None for work" is reversed with the
  // very same all/some/none control they used, prefilled to NONE by
  // `priorAnswersForGroup` — there is nothing extra to build for it.
  switch (ctx.exclusionReason) {
    case "personal":
      return [
        field(ctx, {
          id: "personal_category",
          questionId: questionId("personal_spend", ctx.merchantKey),
          label: "Was any of this for work?",
          control: "category",
          help: FORM_COPY.personalWarning,
          when: null,
        }),
      ];
    case "never_allowable":
      return [
        field(ctx, {
          id: "deny_list_category",
          questionId: questionId("deny_list_correction", ctx.merchantKey),
          label: FORM_COPY.denyListCorrect,
          control: "category",
          // The matched phrase is substituted by the CARD, which has the
          // outcome; this module is not given it.
          help: FORM_COPY.denyListWarning,
          when: null,
        }),
      ];
    case "cash_withdrawal":
      return [];
    // ⚠️ ADDED DURING TASK 4's FIX ROUND — a sixth reason this plan was written
    // without. An accepted (or unanswered) `proposed` group that `applyAnswers`
    // excludes through a DOUBLE-CLAIM REFUSAL: the mileage lock already claiming
    // this spend as part of a flat rate, or the use-of-home flat rate already
    // covering it. Before it existed such a card was stamped
    // `exclusionReason: null`, which the field's own doc defines as *claimable* —
    // so the card read as claimable while its status said excluded, and any
    // renderer keyed on the reason showed it no explanation at all.
    //
    // NO CONTROL, and that is the point: unlike every other reason here, there
    // is nothing for the customer to correct. The cost is not disallowed and was
    // not misread — it is genuinely claimed, by a different mechanism. Offering
    // a category picker would invite them to claim it twice. The card needs a
    // truthful sentence and nothing else, and "this is already claimed a
    // different way" is a different sentence from "you declined this".
    case "claimed_elsewhere":
      return [];
    case "place_unknown":
      return [
        field(ctx, {
          id: "place_unknown_category",
          questionId: questionId("place_unknown", ctx.merchantKey),
          label: "What was this payment for?",
          control: "category",
          help: "We couldn't tell what this one was. Tell us and we'll put it in the right place.",
          when: null,
        }),
      ];
    case "declined":
    case null:
      break;
  }
```

In `build.ts`'s `excludedCard`, pass `exclusionReason: reason` into `fieldsFor` and set the title: `FORM_COPY`-driven for `personal`/`never_allowable`/`place_unknown`/`cash_withdrawal` where a category-level title would be a lie (keep `p.group.exampleDescription`), and for `declined` keep `CARD_TITLES[presentation]` since the presentation is known.

- [ ] **Step 5: Re-enable Task 4's deferred test and run**

Restore the `personal_spend` field assertion in `build.test.ts` from `it.todo` to `it`.

Run: `npx vitest run lib/expense-form`
Expected: PASS, all suites.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/copy.ts lib/expense-form/fields.ts lib/expense-form/types.ts lib/expense-form/build.ts lib/expense-form/fields.test.ts lib/expense-form/build.test.ts lib/expense-form/copy.test.ts
/usr/bin/git -C <worktree> commit -m "feat(expense-form): give each exclusion reason its own correction control"
```

---

## Task 6: A corrected category reshapes the card

Spec §3.4. Task 4 already routes the ordinary path through `effective`; this task pins the reshape and the answer that must survive it.

**Files:**
- Modify: `lib/expense-form/build.ts` (`presentationCategoryFor(effective, …)`, `claimCategory: effective`)
- Test: `lib/expense-form/build.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// add to lib/expense-form/build.test.ts
it("re-derives a card's title and claim category from the customer's correction", () => {
  // Proposed as clothing; the customer says it was tools.
  const proposals = [proposal("arco", "protective_clothing", "high")];
  const answers: Answer[] = [
    {
      questionId: questionId("confirm_batch", "arco"),
      kind: "confirm_batch",
      accepted: true,
      category: "tools_and_equipment",
    },
  ];
  const card = buildExpenseForm({ proposals, answers, taxYear: "2025-26" }).cards.find(
    (c) => c.id === "arco",
  );
  expect(card?.claimCategory).toBe("tools_and_equipment");
  expect(card?.title).toBe(CARD_TITLES.tools_materials);
  expect(card?.presentationCategory).toBe("tools_materials");
});

// The trap: the amount is keyed on the MERCHANT, but the field id differs by
// presentation. It must follow the reshape rather than orphaning.
it("keeps a stored work amount across a reshape", () => {
  const proposals = [proposal("arco", "protective_clothing", "high")];
  const answers: Answer[] = [
    {
      questionId: questionId("confirm_batch", "arco"),
      kind: "confirm_batch",
      accepted: true,
      category: "tools_and_equipment",
    },
    {
      questionId: questionId("group_work_amount", "arco"),
      kind: "group_work_amount",
      merchantKey: "arco",
      workPence: 50_00,
    },
  ];
  const card = buildExpenseForm({ proposals, answers, taxYear: "2025-26" }).cards.find(
    (c) => c.id === "arco",
  );
  expect(
    card?.fields.find((f) => f.id === "work_amount_minor")?.answer,
  ).toEqual({ kind: "money", pence: 50_00 });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run lib/expense-form/build.test.ts -t "re-derives"`
Expected: FAIL — title/category still read from the proposal.

- [ ] **Step 3: Implement**

In `build.ts`'s ordinary path, replace every read of `p.outcome.category` with `effective` (Task 4's local), and add above it:

```ts
    // ⚠️ THE EFFECTIVE CATEGORY, NEVER THE PROPOSED ONE. `effectiveCategory` is
    // the one place that decides this (see its module doc: two fields deciding
    // one question is how a confirm answer once sailed past a mileage lock).
    // Reading the proposal here would leave a card titled "Boots & clothing",
    // asking about protective clothing, above a claim filed as tools — the
    // screen contradicting what was filed, with nothing to say which is right.
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run lib/expense-form`
Expected: PASS. If the second test fails, the bug is in `CHOICE_FIELD_BY_PRESENTATION`'s `amountFieldId` lookup, not in the reshape — `priorAnswersForGroup` must resolve the amount field through `spec.amountFieldId`, so `work_amount_minor` and `business_fee_minor` follow the new presentation.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/build.ts lib/expense-form/build.test.ts
/usr/bin/git -C <worktree> commit -m "feat(expense-form): reshape a card from the customer's own category"
```

---

## Task 7: The route accepts a deny-list correction

**Files:**
- Modify: `app/api/dashboard/answers/route.ts` (`isValidAnswer` ~`:154`)
- Modify: `lib/expense-form/answer-scope.ts` (`GROUP_SCOPED_QUESTION_ID_PREFIXES`)
- Test: `app/api/dashboard/answers/route.test.ts`, `lib/expense-form/answer-scope.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// add to app/api/dashboard/answers/route.test.ts
it("accepts a deny-list correction and stamps it with the group's scope", async () => {
  const res = await POST(
    postRequest({
      leadId: LEAD_ID,
      answer: {
        questionId: "deny_list_correction:travis perkins",
        kind: "deny_list_correction",
        category: "materials",
      },
    }),
  );
  expect(res.status).toBe(201);
  expect(savedAnswers()).toHaveLength(1);
  expect(savedAnswers()[0].scopeDigest).toBeDefined();
});

it("refuses a deny-list correction naming a category that does not exist", async () => {
  const res = await POST(
    postRequest({
      leadId: LEAD_ID,
      answer: {
        questionId: "deny_list_correction:travis perkins",
        kind: "deny_list_correction",
        category: "not_a_category",
      },
    }),
  );
  expect(res.status).toBe(400);
});
```

```ts
// add to lib/expense-form/answer-scope.test.ts
it("ages out a deny-list correction when its group has since widened", () => {
  const correction: Answer = {
    questionId: questionId("deny_list_correction", "travis perkins"),
    kind: "deny_list_correction",
    category: "materials",
  };
  // A digest recorded against ONE line, then a group that now holds two: the
  // customer corrected a match covering spend they have never seen.
  const scopes = new Map([[correction.questionId, digestOf(["line-1"])]]);
  const proposals = [
    {
      group: { ...group("travis perkins"), lines: [line("line-1"), line("line-2")] },
      outcome: { kind: "never_allowable", matched: "payment on account" },
    },
  ] as Proposal[];

  const { inScope, stale } = splitByScope([correction], proposals, scopes);
  expect(inScope).toHaveLength(0);
  expect(stale.get(correction.questionId)).toBe(correction);
});
```

⚠️ `digestOf`, `group` and `line` are whatever this file already uses to build a
scope digest and a merchant group — **read the existing `confirm_group` staleness case
at the top of the file and reuse its helpers verbatim**. If it computes the digest
inline via `lib/expense-form/scope.ts`'s exported function rather than a helper, do the
same; do not hand-write a digest string, which would test the comparison against a
value the real code would never produce.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts lib/expense-form/answer-scope.test.ts`
Expected: FAIL — the kind is rejected as an invalid shape (400 where 201 expected).

- [ ] **Step 3: Extend `isValidAnswer`**

Add a `deny_list_correction` case that mirrors the existing `personal_spend` case exactly: `category` must be `null` or a **known** `ExpenseCategoryId`. ⚠️ Validate against `expenseCategoryById(...) !== undefined`, not a `typeof === "string"` check — an unknown id would otherwise reach a claim.

⚠️ Also confirm `deny_list_correction` is **not** added to `CASE_LEVEL_ANSWER_KINDS` (~`:478`). It is group-scoped; listing it there would skip the visibility check and the scope stamp.

- [ ] **Step 4: Add the scope prefix**

In `lib/expense-form/answer-scope.ts`, add `"deny_list_correction:"` to `GROUP_SCOPED_QUESTION_ID_PREFIXES`, and extend that constant's doc with:

```
 * ⚠️ `deny_list_correction:` is listed here while its sibling `personal_spend:`
 * is NOT — a deliberate, recorded asymmetry, not an oversight. Both are
 * merchant-keyed category answers, so both COULD age out when a later upload
 * widens the group; adding `personal_spend:` would change what already-stored
 * answers mean and needs its own decision. See the spec's §4.2.
```

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts lib/expense-form`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add app/api/dashboard/answers/route.ts app/api/dashboard/answers/route.test.ts lib/expense-form/answer-scope.ts lib/expense-form/answer-scope.test.ts
/usr/bin/git -C <worktree> commit -m "feat(api): accept a deny-list correction, scoped to its merchant group"
```

---

## Task 8: `saveAnswers` — one atomic multi-row insert

The store primitive Task 9 needs. Two sequential `saveAnswer` calls would reintroduce the half-landed pair that §5 exists to prevent.

**Files:**
- Modify: `lib/live-questions/store.ts` (interface `:122`, both implementations `:184` and `:410`)
- Test: `lib/live-questions/store.test.ts`

**Interfaces:**
- Produces: `saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean>` — all rows or none

- [ ] **Step 1: Write the failing test**

```ts
// add to lib/live-questions/store.test.ts
it("inserts every row of a batch, or none", async () => {
  const store = makeStubStore();
  const ok = await store.saveAnswers([confirmInput, amountInput]);
  expect(ok).toBe(true);
  expect(await store.listAnswers(OWNER, TAX_YEAR)).toHaveLength(2);
});

it("inserts nothing when a member of the batch is rejected", async () => {
  const store = makeStubStore({ failOn: (i) => i.answer.kind === "group_work_amount" });
  const ok = await store.saveAnswers([confirmInput, amountInput]);
  expect(ok).toBe(false);
  // ⚠️ THE WHOLE POINT. A surviving confirmation with no amount reads back as
  // "All for work" and claims the group's full total.
  expect(await store.listAnswers(OWNER, TAX_YEAR)).toHaveLength(0);
});
```

⚠️ Use whatever stub/factory `store.test.ts` already provides; `makeStubStore({failOn})` above is illustrative. If no injection point exists, assert the all-or-none property against the in-memory implementation only, and cover the Supabase path by asserting a **single** `.insert([…])` call with both rows.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run lib/live-questions/store.test.ts`
Expected: FAIL — `saveAnswers` is not a function.

- [ ] **Step 3: Implement**

Add to the interface at `:122`:

```ts
  /**
   * Append several answers as ONE insert.
   *
   * ⚠️ ATOMIC BY CONSTRUCTION, and that is the reason it exists rather than a
   * convenience over `saveAnswer`. The confirm+amount pair behind "Some for
   * work" must not half-land: a stored `confirm{accepted:true}` with no
   * `group_work_amount` is indistinguishable from "All for work"
   * (`priorAnswersForGroup`, lib/expense-form/build.ts), so a partial write
   * claims the group's FULL total from a customer who said only part of it was
   * for work — an over-claim in which every individual figure is real.
   */
  saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean>;
```

Supabase implementation: one `.insert(rows)` with the array — a single statement is all-or-nothing. Reuse whatever row-mapping `saveAnswer` already does; extract it to a local `toRow(input)` so the two cannot drift.

In-memory implementation: build every row first, then splice them in together — never push as you validate.

- [ ] **Step 4: Run to verify passing**

Run: `npx vitest run lib/live-questions/store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add lib/live-questions/store.ts lib/live-questions/store.test.ts
/usr/bin/git -C <worktree> commit -m "feat(live-questions): append a batch of answers in one insert"
```

---

## Task 9: The route accepts the confirm+amount pair

Spec §5, narrowed per the deviation note.

**Files:**
- Modify: `app/api/dashboard/answers/route.ts` (`POST`, ~`:620` body parse and ~`:950` the save tail)
- Test: `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `saveAnswers` (Task 8)
- Produces: request body `{ leadId, answers: [confirmAnswer, amountAnswer] }`; single-`answer` bodies unchanged

- [ ] **Step 1: Write the failing tests**

```ts
// add to app/api/dashboard/answers/route.test.ts
const pair = [
  {
    questionId: "confirm_batch:screwfix",
    kind: "confirm_batch",
    accepted: true,
    category: "materials",
  },
  {
    questionId: "group_work_amount:screwfix",
    kind: "group_work_amount",
    merchantKey: "screwfix",
    workPence: 50_00,
  },
];

it("saves a confirm-and-amount pair together", async () => {
  const res = await POST(postRequest({ leadId: LEAD_ID, answers: pair }));
  expect(res.status).toBe(201);
  expect(savedAnswers()).toHaveLength(2);
});

// The amount is only VISIBLE once the confirmation reads back as "some", so the
// pair must be judged as a whole. Judged member-by-member, this 400s.
it("judges the pair's visibility with both members folded in", async () => {
  const res = await POST(postRequest({ leadId: LEAD_ID, answers: pair }));
  expect(res.status).toBe(201);
});

it("saves nothing when one member of the pair is invalid", async () => {
  const res = await POST(
    postRequest({
      leadId: LEAD_ID,
      answers: [pair[0], { ...pair[1], workPence: -1 }],
    }),
  );
  expect(res.status).toBe(400);
  expect(savedAnswers()).toHaveLength(0);
});

it("still refuses a work amount posted on its own", async () => {
  const res = await POST(postRequest({ leadId: LEAD_ID, answer: pair[1] }));
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "not_answerable" });
});

it("refuses an array that is not a confirm-and-amount pair", async () => {
  const res = await POST(
    postRequest({ leadId: LEAD_ID, answers: [pair[0], pair[0]] }),
  );
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Expected: FAIL — `body.answers` is ignored, so the pair tests 400 on a missing `answer`.

- [ ] **Step 3: Parse and validate the pair**

Near the existing `body.answer` handling (~`:676`), add a narrow parser:

```ts
/**
 * The ONE batch this route accepts: a group's confirmation and its work amount,
 * for the SAME merchant, in that order.
 *
 * ⚠️ NARROW ON PURPOSE, not a general batch endpoint. This route also mints
 * vehicles, converts work-use drafts, checks vehicle ownership and enforces
 * method locks; a general array would multiply every one of those paths. Both
 * kinds here are group-scoped and neither is vehicle-scoped, so the pair needs
 * none of that machinery.
 *
 * ⚠️ ORDER MATTERS FOR VALIDATION, NOT FOR STORAGE. The two carry different
 * question ids and `listAnswers` is latest-wins PER ID, so insert order cannot
 * change which value wins. What order decides is the visibility check: the
 * amount is only answerable in a rebuild where the confirmation is present.
 */
function parseAnswerPair(
  value: unknown,
): readonly [Answer, Answer] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [confirm, amount] = value;
  if (!isValidAnswer(confirm) || !isValidAnswer(amount)) return null;
  if (confirm.kind !== "confirm_batch" && confirm.kind !== "confirm_group") {
    return null;
  }
  if (amount.kind !== "group_work_amount") return null;
  // Same merchant, or the pair is not a pair.
  if (!confirm.questionId.endsWith(`:${amount.merchantKey}`)) return null;
  return [confirm, amount];
}
```

- [ ] **Step 4: Validate and save as a unit**

At the save tail (~`:950`), where `answerScope(form, answer)` runs today: when a pair was parsed, rebuild the form with **both** answers folded in, run `answerScope` for **each** member against that same rebuilt form, and 400 with `not_answerable` if either fails. Then call `store.saveAnswers([...])` with both `SaveAnswerInput`s instead of `store.saveAnswer`.

⚠️ **Do not fork the ownership, tax-year, lock or vehicle logic above.** The pair carries no vehicle-scoped kind, so it must reach this tail through the *same* preamble — thread it as a `readonly Answer[]` of length 1 or 2 and let the existing code run once, rather than duplicating the preamble for a second path.

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Expected: PASS (5 new tests plus every pre-existing one)

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add app/api/dashboard/answers/route.ts app/api/dashboard/answers/route.test.ts
/usr/bin/git -C <worktree> commit -m "feat(api): accept a group's confirmation and work amount as one atomic pair"
```

---

## Task 10: `ExpenseCardView` — shadcn `Field` primitives

Spec §7.2. DRY: `FieldRow` hand-rolls what `components/ui/field.tsx` already provides.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx` (`FieldRow`)
- Test: `components/dashboard/ExpenseCardView.test.tsx`

- [ ] **Step 1: Read the primitive first**

Run: `sed -n '1,60p' components/ui/field.tsx`
Note the exact exported names and which of `Field`/`FieldLabel`/`FieldDescription`/`FieldError`/`FieldGroup` exist. Use those names; do not assume.

- [ ] **Step 2: Write the failing test**

```tsx
// add to components/dashboard/ExpenseCardView.test.tsx
it("labels every control and keeps its help text associated with it", () => {
  render(<ExpenseCardView card={toolsCard} values={new Map()} onChange={noop} onSave={noop} />);
  const control = screen.getByLabelText("Were these purchases for work?");
  expect(control).toBeInTheDocument();
  expect(screen.getByTestId("field-help")).toHaveTextContent(/We found/);
});
```

⚠️ Match this file's existing render helpers and card fixtures. If it already
asserts on the label, extend that test rather than adding a near-duplicate.

- [ ] **Step 3: Replace the hand-rolled markup**

Swap `FieldRow`'s `<div className="flex flex-col gap-1.5"> / <label htmlFor> / <p className="text-sm text-muted-foreground">` for `Field` / `FieldLabel htmlFor` / `FieldDescription`. Keep the `htmlFor={id}` wiring exactly — the tests select by label. Keep the `suggestion` banner as it is; it is not a field description.

- [ ] **Step 4: Run to verify passing**

Run: `npx vitest run components/dashboard/ExpenseCardView.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseCardView.test.tsx
/usr/bin/git -C <worktree> commit -m "refactor(dashboard): build expense-card fields from the shadcn Field primitive"
```

---

## Task 11: Radio controls in place of the dropdowns

Spec §7.3. ⚠️ **This is not the fix for the "Some for work" reset** — that is Task 12. See spec §1.1.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx` (`ChoiceControl`)
- Test: `components/dashboard/ExpenseCardView.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// add to components/dashboard/ExpenseCardView.test.tsx
it("offers the work-use choices as radios, with nothing preselected", () => {
  render(<ExpenseCardView card={toolsCard} values={new Map()} onChange={noop} onSave={noop} />);
  const options = screen.getAllByRole("radio");
  expect(options).toHaveLength(4);
  expect(options.some((o) => (o as HTMLInputElement).checked)).toBe(false);
});

it("reports the chosen option to its parent", async () => {
  const onChange = vi.fn();
  render(<ExpenseCardView card={toolsCard} values={new Map()} onChange={onChange} onSave={noop} />);
  await userEvent.click(screen.getByRole("radio", { name: "Some for work" }));
  expect(onChange).toHaveBeenCalledWith("business_use", { kind: "choice", value: "some" });
});
```

⚠️ **Do NOT also assert `onSave` was not called here.** At this task "some" still
saves — Task 12 is what stops it — so that assertion would be testing the next task's
behaviour and would fail. Task 12's first test covers it more directly, at the `fetch`
layer that owns it.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard/ExpenseCardView.test.tsx -t "radios"`
Expected: FAIL — no elements with role `radio` (the control is a `<select>`).

- [ ] **Step 3: Implement**

`ChoiceControl` renders by option count:

- **≤3 options** → `SegmentedRadio` / `SegmentedRadioItem` from `@/components/ui/segmented-radio`. Pass `value={current === "" ? null : current}` — the component's documented "nothing chosen yet" contract; there is deliberately no default, because a preselected option states something the customer never said.
- **≥4 options, or any option list with its own empty-valued placeholder** (`vehicleArrangement`) → vertical `RadioGroup`/`RadioGroupItem` from `@/components/ui/radio-group`, each item paired with a `Label`. Four segments of "All for work" / "Some for work" / "None for work" / "Not sure" do not fit a 400px segmented track, and the labels are Rich's regulated copy — not ours to shorten.

Add above the component:

```tsx
/**
 * ⚠️ RADIO, NOT SELECT — and the reason the rest of this file hand-rolls a
 * native `<select>` does not apply. `SegmentedRadio` is built on Base UI
 * **Radio**; only Base UI's **Select** positions through Floating UI, which
 * needs the layout measurements jsdom does not provide. A radio group also
 * cannot be dismissed, so there is no dismiss path that can lose a half-made
 * choice.
 *
 * ⚠️ This is NOT what fixed "Some for work" resetting to "All for work". That
 * was the server read-back (see `handleSomeForWork` and the spec's §1.1); a
 * control swap alone would have left it.
 */
```

Keep `choiceAnswerDraft` and the `works_from_home` special case **exactly** as they are — this task changes the control, never what a choice saves.

- [ ] **Step 4: Fix the tests the old role broke**

Run: `npx vitest run components/dashboard`
⚠️ Expect failures in tests that had absorbed the old role. **Grep the suite for `getByRole("combobox")`, `selectOptions` and `getByDisplayValue` before assuming a failure is a regression** — some tests assert the *absence* of a role, and those need inverting rather than deleting.

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run components/dashboard`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseCardView.test.tsx
/usr/bin/git -C <worktree> commit -m "feat(dashboard): ask the work-use choices as radios rather than a dropdown"
```

---

## Task 12: "Some for work" holds its box open

Spec §5, §1.1. **The fix for the reported reset.**

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx` (`ChoiceControl` save suppression, `MoneyControl` blur)
- Modify: `components/dashboard/ExpenseFormPage.tsx` (`handleSave` gains a pair path)
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:**
- Consumes: the route's `{ leadId, answers: [...] }` body (Task 9)
- Produces: `onSavePair(confirm: AnswerDraft, amount: AnswerDraft): void` on `ExpenseCardViewProps`

- [ ] **Step 1: Write the failing test**

```tsx
// add to components/dashboard/ExpenseFormPage.test.tsx
it("saves nothing when 'some' is chosen, and keeps the amount box open", async () => {
  const fetchMock = vi.spyOn(global, "fetch");
  render(<ExpenseFormPage leadId={LEAD_ID} form={formWithToolsCard} />);
  await userEvent.click(screen.getByRole("radio", { name: "Some for work" }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByLabelText("How much was for work?")).toBeVisible();
});

it("posts the confirmation and the amount together once an amount is entered", async () => {
  const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 201 }),
  );
  render(<ExpenseFormPage leadId={LEAD_ID} form={formWithToolsCard} />);
  await userEvent.click(screen.getByRole("radio", { name: "Some for work" }));
  const box = screen.getByLabelText("How much was for work?");
  await userEvent.type(box, "50");
  await userEvent.tab();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(body.answers).toHaveLength(2);
  expect(body.answers[0].kind).toMatch(/^confirm_/);
  expect(body.answers[1].kind).toBe("group_work_amount");
});

// The regression this whole task exists for.
it("keeps 'some' selected and the box open across a refresh", async () => {
  const { rerender } = render(<ExpenseFormPage leadId={LEAD_ID} form={formWithToolsCard} />);
  await userEvent.click(screen.getByRole("radio", { name: "Some for work" }));
  // A fresh server prop — object identity changes, content does not.
  rerender(<ExpenseFormPage leadId={LEAD_ID} form={{ ...formWithToolsCard }} />);
  expect(screen.getByRole("radio", { name: "Some for work" })).toBeChecked();
  expect(screen.getByLabelText("How much was for work?")).toBeVisible();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx -t "some"`
Expected: FAIL — a POST fires on selection, and the third test shows the control back on "All for work" with the box gone.

- [ ] **Step 3: Stop saving a bare "some"**

In `choiceAnswerDraft`, return `null` for `rawValue === "some"` on the `split()`-backed fields, with:

```ts
  // ⚠️ "SOME" SAVES NOTHING BY ITSELF, and this is the fix for the reported
  // reset. A stored `confirm{accepted:true}` with no `group_work_amount` is
  // indistinguishable from ALL (`priorAnswersForGroup`, build.ts), so saving on
  // selection meant the very next `router.refresh()` read the group back as
  // "All for work" and re-hid the amount box the customer was about to type in.
  // The share and the figure are ONE answer to this form; they are posted
  // together by `onSavePair` when the amount arrives (see MoneyControl's blur).
```

- [ ] **Step 4: Post the pair on amount blur**

Add `onSavePair` to `ExpenseCardViewProps`; thread it to `MoneyControl`. On blur, when the card's primary choice draft is `"some"`, build the confirm draft (the same one `choiceAnswerDraft` would have built for `"some"` — extract that construction into a named local so the two cannot drift) and call `onSavePair(confirm, amount)`.

In `ExpenseFormPage`, add:

```tsx
  /**
   * ONE POST for any number of answers that must land together.
   *
   * `handleSave` and `handleSavePair` both go through here so a single place
   * owns the error copy and the refresh. Never two `handleSave` calls for a
   * pair: a confirmation that lands while the amount fails reads back as "All
   * for work" and claims the group's full total — see the route's
   * `parseAnswerPair` and the spec's §5.
   */
  async function post(body: object) {
    setError(null);
    try {
      const res = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(
          "We couldn't save that answer — please try again, or come back later and we'll ask again.",
        );
        return;
      }
    } catch {
      setError(
        "Network error — please try again, or come back later and we'll ask again.",
      );
      return;
    }
    router.refresh();
  }

  async function handleSave(answer: AnswerDraft) {
    await post({ leadId, answer });
  }

  async function handleSavePair(confirm: AnswerDraft, amount: AnswerDraft) {
    await post({ leadId, answers: [confirm, amount] });
  }
```

⚠️ Keep both error strings byte-identical to the ones `handleSave` carries today — they
are customer-facing copy, and this step is a refactor of where they live, not a rewrite
of what they say.

- [ ] **Step 4b: Make the draft reseed a MERGE, not a replace**

⚠️ **Without this the task's third test still fails, and the reported bug is only half
fixed.** `ExpenseFormPage`'s `seededFor !== form` branch calls
`setDrafts(seedDrafts(form))`, throwing away every local draft. That was safe while
every choice saved immediately — the incoming form genuinely did reflect them — and
Step 3 deliberately makes "some" save nothing, so the wholesale reset now discards the
one piece of state the server cannot hold.

```tsx
  if (seededFor !== form) {
    setSeededFor(form);
    // ⚠️ MERGE, NOT REPLACE. The server seed wins on every field it has an
    // answer for — a saved answer is the truth, and a local draft contradicting
    // it must lose. But a field the server has NOTHING for is either untouched
    // or mid-answer, and "Some for work" is now deliberately in that state
    // (Step 3): it reveals the amount box and saves nothing until the figure
    // arrives. Replacing the map wholesale discarded exactly that, re-hiding the
    // box the customer was about to type in — the reported bug, surviving its
    // own fix.
    setDrafts((prev) => {
      const seeded = seedDrafts(form);
      for (const [key, value] of Object.entries(prev)) {
        if (!(key in seeded)) seeded[key] = value;
      }
      return seeded;
    });
  }
```

Leave `setPressedWithOutstanding(false)` in this branch for now — Task 16 owns it.

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: PASS. The third test now passes for the right reason: nothing was saved, so the refresh has nothing to read back that could contradict the local draft.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "fix(dashboard): post a group's share and its amount as one answer"
```

---

## Task 13: Excluded cards on screen

Spec §3.1, §4.4, §6.1. The "Not counted as expenses" section becomes cards.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx` (a `category` control; the deny-list warning)
- Modify: `components/dashboard/ExpenseFormPage.tsx` (the excluded section)
- Test: `components/dashboard/ExpenseCardView.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`

**Interfaces:**
- Consumes: `CategoryOptions` (Task 1), `NOT_BUSINESS`/`CategoryChoice` (Task 1), `ExpenseCard.exclusionReason` (Task 4), the `category` control (Task 5)

- [ ] **Step 1: Write the failing tests**

```tsx
// add to components/dashboard/ExpenseCardView.test.tsx
it("shows a deny-list card the phrase that matched, and a way to correct it", () => {
  render(<ExpenseCardView card={denyListCard} values={new Map()} onChange={noop} onSave={noop} onSavePair={noop} />);
  expect(screen.getByText(/payment on account/)).toBeInTheDocument();
  expect(screen.getByLabelText("That's not what this was")).toBeInTheDocument();
});

it("offers no use_of_home option in any category picker", () => {
  render(<ExpenseCardView card={personalCard} values={new Map()} onChange={noop} onSave={noop} onSavePair={noop} />);
  expect(screen.queryByRole("option", { name: /home/i })).not.toBeInTheDocument();
});

it("saves a corrected category, and 'not for the business' as null", async () => {
  const onSave = vi.fn();
  render(<ExpenseCardView card={denyListCard} values={new Map()} onChange={noop} onSave={onSave} onSavePair={noop} />);
  await userEvent.selectOptions(screen.getByLabelText("That's not what this was"), "materials");
  expect(onSave).toHaveBeenCalledWith({
    questionId: "deny_list_correction:travis perkins",
    kind: "deny_list_correction",
    category: "materials",
  });
});
```

```tsx
// add to components/dashboard/ExpenseFormPage.test.tsx
it("renders excluded groups as cards with their payments, not as a bare list", () => {
  render(<ExpenseFormPage leadId={LEAD_ID} form={formWithExcluded} />);
  const section = screen.getByTestId("excluded-expenses");
  expect(section.querySelectorAll('[data-slot="expense-card"]').length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard`
Expected: FAIL — no `category` control is rendered; the excluded section is a `<ul>`.

- [ ] **Step 3: Add the `category` control**

A new branch in `FieldRow`'s switch. Native `<select>` styled with the existing `nativeSelectClass`, options from `<CategoryOptions notBusinessLabel="Not for the business" />`.

```tsx
/**
 * ⚠️ THE ONE CONTROL HERE THAT STAYS A NATIVE `<select>`, and deliberately.
 * Nine options plus an escape hatch is a list, not a segmented choice, and
 * shadcn's `Select` IS the Base UI Select that positions through Floating UI —
 * the flakiest thing to test on this page. The all/some/none controls moved to
 * radios (Task 11) precisely because `SegmentedRadio` is Radio-based and does
 * not have that problem; this one does.
 */
```

On change: `""` → `onChange(null)` and save nothing; `NOT_BUSINESS` → save `{ category: null }`; any other value → save `{ category: value }`. The `kind` comes from `field.questionId`'s prefix (`personal_spend` / `deny_list_correction` / `place_unknown`), read off the id exactly as `choiceAnswerDraft` reads the confirm kind — **never hardcoded**, so the saved row cannot lie about which question it answers.

For a `never_allowable` card, substitute the matched phrase into `FORM_COPY.denyListWarning` (`.replace("{matched}", …)`) and render it in an `Item`/`ItemContent`/`ItemDescription`. The phrase comes from the card; add a `matchedPhrase: string | null` field to `ExpenseCard` in Task 4's type change if it is not already carried.

- [ ] **Step 4: Render the excluded section as cards**

In `ExpenseFormPage`, replace the excluded `<ul>` with `ExpenseCardView`s inside the existing `Collapsible`, keeping `data-slot="excluded-expenses"` and the `({count})` trigger. Use `FORM_COPY.excludedHeading` / `excludedHelp`. Keep it collapsed by default — it is the one section with nothing outstanding.

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run components/dashboard`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseCardView.test.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "feat(dashboard): let a customer put an excluded payment right"
```

---

## Task 14: Section order

Spec §6.1.

**Files:**
- Modify: `components/dashboard/ExpenseFormPage.tsx`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// add to components/dashboard/ExpenseFormPage.test.tsx
it("puts 'Anything else?' last, immediately before the excluded section", () => {
  render(<ExpenseFormPage leadId={LEAD_ID} form={fullForm} />);
  const order = Array.from(
    document.querySelectorAll('[data-card-id], [data-slot="excluded-expenses"]'),
  ).map((el) => el.getAttribute("data-card-id") ?? "excluded");
  expect(order.indexOf("additional_expenses")).toBe(order.indexOf("excluded") - 1);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx -t "Anything else"`
Expected: FAIL — it renders first, inside `openCards`.

- [ ] **Step 3: Implement**

Split `additional_expenses` out of `openCards` into its own `anythingElseCard`, and render in order: open → your questions → held → anything else → excluded. Insert `Separator` between sections.

⚠️ **`isAlwaysOpen` must keep returning true for it.** Resolution 2's note in this file records why: if that card can fall into a collapsed bucket, an hours answer given through it becomes write-once, costing roughly £216 a year with nothing on screen to say so. This is a **reorder**, never a change to whether it is always open.

- [ ] **Step 4: Run to verify passing**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "fix(dashboard): move 'Anything else?' to the bottom of the form"
```

---

## Task 15: Highlight the cards that need an answer

Spec §6.2.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx`
- Modify: `lib/expense-form/copy.ts`
- Test: `components/dashboard/ExpenseCardView.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// add to components/dashboard/ExpenseCardView.test.tsx
it("marks a card that still needs an answer", () => {
  render(<ExpenseCardView card={needsAnswerCard} values={new Map()} onChange={noop} onSave={noop} onSavePair={noop} />);
  expect(screen.getByText(FORM_COPY.needsAnswerBadge)).toBeInTheDocument();
});

it("does not mark a card that is already counted", () => {
  render(<ExpenseCardView card={readyCard} values={new Map()} onChange={noop} onSave={noop} onSavePair={noop} />);
  expect(screen.queryByText(FORM_COPY.needsAnswerBadge)).not.toBeInTheDocument();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard/ExpenseCardView.test.tsx -t "needs an answer"`
Expected: FAIL — `FORM_COPY.needsAnswerBadge` does not exist.

- [ ] **Step 3: Implement**

Add `needsAnswerBadge: "Needs your answer"` to `FORM_COPY`. In `ExpenseCardView`, one derivation used by every caller:

```tsx
/**
 * The tone a card is drawn in — ONE derivation, consumed wherever a card
 * renders, rather than a class string repeated per section. Amber `primary` is
 * the single brand hue; nothing new is added to config/theme.ts or
 * app/globals.css.
 */
function needsAnswer(card: ExpenseCard): boolean {
  return card.status === "needs_answer" && card.id !== "additional_expenses";
}
```

Apply `cn(needsAnswer(card) && "border-primary/60 bg-primary/[0.03]")` to the `Card`, and render a `<Badge variant="secondary">` beside the title when true. ⚠️ "Anything else?" is `needs_answer` by construction and is never outstanding — badging it would tell every customer they have an unanswered question they do not have.

- [ ] **Step 4: Run to verify passing**

Run: `npx vitest run components/dashboard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx lib/expense-form/copy.ts components/dashboard/ExpenseCardView.test.tsx
/usr/bin/git -C <worktree> commit -m "feat(dashboard): mark the cards that still need an answer"
```

---

## Task 16: The outstanding message persists, and the button moves you to it

Spec §6.3, §6.4.

**Files:**
- Modify: `components/dashboard/ExpenseFormPage.tsx`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// add to components/dashboard/ExpenseFormPage.test.tsx
it("keeps the outstanding-questions message visible across a refresh", async () => {
  const { rerender } = render(<ExpenseFormPage leadId={LEAD_ID} form={formWithSixOutstanding} />);
  await userEvent.click(screen.getByRole("button", { name: FORM_COPY.confirm }));
  expect(screen.getByRole("status")).toHaveTextContent("6 questions still to answer");

  // A fresh server prop, exactly what router.refresh() produces.
  rerender(<ExpenseFormPage leadId={LEAD_ID} form={{ ...formWithSixOutstanding }} />);
  expect(screen.getByRole("status")).toHaveTextContent("6 questions still to answer");
});

it("clears the message once nothing is outstanding", async () => {
  const { rerender } = render(<ExpenseFormPage leadId={LEAD_ID} form={formWithSixOutstanding} />);
  await userEvent.click(screen.getByRole("button", { name: FORM_COPY.confirm }));
  rerender(<ExpenseFormPage leadId={LEAD_ID} form={formAllAnswered} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("moves focus to the first card that needs an answer", async () => {
  render(<ExpenseFormPage leadId={LEAD_ID} form={formWithSixOutstanding} />);
  await userEvent.click(screen.getByRole("button", { name: FORM_COPY.confirm }));
  const first = document.querySelector('[data-slot="your-questions"] [data-slot="expense-card"]');
  expect(first).toContainElement(document.activeElement as HTMLElement);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx -t "outstanding"`
Expected: FAIL — the message is gone after the rerender.

- [ ] **Step 3: Implement**

Remove `setPressedWithOutstanding(false)` from the `seededFor !== form` branch, replacing the comment with:

```tsx
    // ⚠️ `pressedWithOutstanding` is NOT reset here, and that is the fix. This
    // branch exists to reseed DRAFTS from a fresh server prop; clearing the
    // message with it made the count flash and vanish on the very refresh the
    // button itself triggers — indistinguishable from a dead button, which is
    // exactly the defect this line was added to fix in the first place. It
    // clears below, when the outstanding count actually reaches zero.
```

Then clear it on the real condition and move focus. Add a ref for the section, and
render the message from a derived value rather than the raw flag:

```tsx
  const yourQuestionsRef = useRef<HTMLElement | null>(null);

  // DERIVED, not stored. The flag records only that the button was pressed; the
  // message is shown when that is true AND work is genuinely outstanding, so an
  // answer landing clears it with no second piece of state to keep in step.
  const showOutstanding = pressedWithOutstanding && yourCards.length > 0;
```

```tsx
        <Button
          onClick={() => {
            // ⚠️ ENABLED, NOT DISABLED, deliberately. A disabled button tells
            // the customer they are stuck without telling them why, and the six
            // reasons are off-screen. `router.refresh()` stays — that is how a
            // completed form reaches the all-answered branch that owns
            // authorisation, and this button files nothing. Moving focus turns
            // the same information into an action.
            router.refresh();
            setPressedWithOutstanding(yourCards.length > 0);
            // The first card the customer can actually act on. `focus()` rather
            // than `scrollIntoView()`: it scrolls too, and it works for a
            // keyboard or screen-reader user, who get nothing from a scroll.
            yourQuestionsRef.current
              ?.querySelector<HTMLElement>(
                'input, select, button, [tabindex]:not([tabindex="-1"])',
              )
              ?.focus();
          }}
        >
          {FORM_COPY.confirm}
        </Button>
        {showOutstanding ? (
          <p role="status" className="text-sm font-medium">
            {yourCards.length === 1
              ? FORM_COPY.stillOutstandingOne
              : FORM_COPY.stillOutstandingOther.replace(
                  "{count}",
                  String(yourCards.length),
                )}
          </p>
        ) : null}
```

Attach `ref={yourQuestionsRef}` to the existing `data-slot="your-questions"` `<section>`.

- [ ] **Step 4: Run to verify passing**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "fix(dashboard): keep the outstanding-questions count on screen"
```

---

## Task 17: Retire the dead trip-costs field

Spec §8, resolved 10 Sep 2026: the linking build is a **second PR**, so this PR must not
ship a question with no way to answer it — that is the defect that prompted the report.

**Files:**
- Modify: `lib/expense-form/fields.ts` (the `accommodation` case)
- Modify: `lib/expense-form/copy.ts`
- Modify: `components/dashboard/ExpenseCardView.tsx` (remove the `linked_costs` branch)
- Modify: `lib/expense-form/types.ts` (remove `"linked_costs"` from `FieldControl`)
- Test: `lib/expense-form/fields.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// add to lib/expense-form/fields.test.ts
// §8: the field asked "Any travel or meals for this trip?" and rendered NO input,
// because `linked_costs` has no Answer kind. Until the linking lands, the
// accommodation card must not ask a question it cannot take an answer to.
it("asks no unanswerable trip-costs question on an overnight stay", () => {
  const fields = fieldsFor(ctx({ presentation: "accommodation", merchantKey: "premier inn" }));
  expect(fields.find((f) => f.id === "trip_costs")).toBeUndefined();
  expect(fields.every((f) => f.questionId !== null)).toBe(true);
});

it("tells an overnight stay where its travel and meals go instead", () => {
  const fields = fieldsFor(ctx({ presentation: "accommodation", merchantKey: "premier inn" }));
  expect(fields.find((f) => f.id === "overnight_work")?.help).toContain(
    FORM_COPY.anythingElse,
  );
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run lib/expense-form/fields.test.ts -t "trip"`
Expected: FAIL — `trip_costs` is still built.

- [ ] **Step 3: Remove the field and redirect the copy**

Delete the `trip_costs` field from `fieldsFor`'s `accommodation` case. Add to `FORM_COPY`:

```ts
  // ⚠️ POINTS SOMEWHERE REAL, which is the whole reason the field it replaced was
  // removed. `trip_costs` rendered this question with NO input (control
  // `linked_costs` had no Answer kind), so a subbie reading "Any travel or meals
  // for this trip?" had nowhere to put them. Linking the trip's own parsed food
  // and travel lines is built separately; until then "Anything else?" is the
  // honest route, and it is named here so the sentence cannot drift from the
  // card that actually collects them.
  accommodationTripCosts:
    "Travel or meals for the same trip go in “Anything else?” at the bottom of this page.",
```

Append it to the `overnight_work` field's `help`.

- [ ] **Step 4: Remove the now-orphaned control**

Delete the `case "linked_costs":` branch from `FieldRow`'s switch in
`ExpenseCardView.tsx`, and remove `"linked_costs"` from `FieldControl` in `types.ts`.

⚠️ **Leave `CardAnswerValue`'s `{ kind: "linked_costs"; transactionIds }` member in
place.** It is the shape the second PR builds against, it costs nothing unused, and
`presentation-category.ts` records why the route it serves matters ("suppressing it
would lose the only route by which travel meals can legitimately be claimed"). Removing
it would delete the design note along with the type. Add a one-line comment on that
member pointing at spec §8.

- [ ] **Step 5: Run to verify passing**

Run: `npx vitest run lib/expense-form components/dashboard`
Expected: PASS. If a `copy.test.ts` case pins the old `trip_costs` help string, update
it — that string is gone by design.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/fields.ts lib/expense-form/copy.ts lib/expense-form/types.ts components/dashboard/ExpenseCardView.tsx lib/expense-form/fields.test.ts
/usr/bin/git -C <worktree> commit -m "fix(expense-form): stop asking overnight-stay trip costs we cannot record"
```

---

## Task 19: The accountancy card claims the whole fee

⚠️ **ORDERING: Tasks 19 and 20 run BEFORE Task 18.** Task 18 is the final verification and PR step; it is
numbered 18 because every brief, ledger line and review package in flight already refers to it that way.
Renumbering would invalidate those references for no gain.

Found by Task 12's implementer outside its own scope, and independently confirmed by its reviewer as
reaching `claimablePence` as the **entire fee**. This is not the reported UI reset — it is a wrong figure on
SA103S box 20.

**The mechanism.** `CHOICE_FIELD_BY_PRESENTATION.accountancy` is
`{fieldId: "service", amountFieldId: "business_fee_minor", all: "business_accounts", some: "both", none: "personal_tax_return"}`.
Task 12 stopped a bare "some" from saving by testing the **raw literal** `"some"` — but accountancy's
some-equivalent raw value is `"both"`, and its none-equivalent is `"personal_tax_return"`. So:

- **`"both"`** falls through and saves `confirm{accepted: true}` on selection. The refresh finds a
  confirmation and no `group_work_amount`, so `priorAnswersForGroup` emits `spec.all` =
  `"business_accounts"`, the fee box closes, and `declaredWorkPence` returns null — which its own doc says
  "claims the whole group". `claimFrom` returns `basePence = group.totalPence`. **The personal-tax-return
  portion the customer just said was not business is claimed.**
- **`"personal_tax_return"`** is worse. It fails `rawValue !== "none" && rawValue !== "no"`, so it saves
  `accepted: true` and also reads back as `business_accounts`. **A customer who declared the fee entirely
  personal has 100% of it claimed.**

Neither is excluded downstream: accountancy is `professional_fees`, an allowable category, and
`group_work_amount` is never an outstanding question, so the group reaches `ready_for_draft` and the full
amount enters the draft total.

**Files:**
- Modify: `lib/expense-form/build.ts` (export `CHOICE_FIELD_BY_PRESENTATION`, or a lookup over it)
- Modify: `components/dashboard/ExpenseCardView.tsx` (`choiceAnswerDraft`, `pendingConfirmDraft`)
- Test: `components/dashboard/ExpenseCardView.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`

- [ ] **Step 1: Write the failing tests**

Two, one per raw value, and both must assert the **claimed figure**, not the control state — a test that
only checks which option is selected cannot fail on an over-claim:

```tsx
it("does not claim the personal-tax-return part of an accountancy fee", async () => {
  // Selecting "Both" must save nothing on its own, exactly as "Some for work" does.
});

it("claims nothing when the accountancy fee was entirely a personal tax return", async () => {
  // "Personal tax return" is this presentation's NONE. It must decline the group.
});
```

⚠️ Build the fixtures from the file's existing helpers; do not invent identifiers. Read the accountancy
branch of `fieldsFor` for the real field ids (`service`, `business_fee_minor`) and
`CHOICE_OPTIONS.accountancyService` for the real option values.

- [ ] **Step 2: Run them to verify they fail**

Expected: the "both" test shows a confirmation posted on selection; the "personal tax return" test shows
`accepted: true` where it must be `false`.

- [ ] **Step 3: Key off the presentation's own table, never a raw literal**

⚠️ **This is the fix, and the literal-matching is the defect — do not simply add `"both"` beside `"some"`.**
Hand-copying a second literal into the component reproduces the same fault the moment a tenth presentation
is added, and it leaves two sources of truth for one mapping. `CHOICE_FIELD_BY_PRESENTATION` already knows
each presentation's `some` and `none` values; export it (or a small accessor) and have `choiceAnswerDraft`
and `pendingConfirmDraft` ask **"is this raw value this card's SOME?"** and **"is it this card's NONE?"**
rather than comparing against `"some"`/`"none"`/`"no"`.

That also fixes `qualifyingClothing` and any future presentation by construction, and it is why the table
lives in one place.

- [ ] **Step 4: Run to verify they pass, plus the whole component suite**

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add lib/expense-form/build.ts components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseCardView.test.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "fix(dashboard): stop the accountancy card claiming the personal part of a fee"
```

---

## Task 20: A SOME→ALL correction is silently ignored

Also found in Task 12's review. Once a `group_work_amount` answer exists, `hasAmount` is true **forever**
(the log is append-only and read latest-wins), so `priorAnswersForGroup` returns `spec.some` regardless of
any later confirmation.

So a customer who declared £50 of £200, then realises the whole £200 was for work, selects "All for work" —
only the confirmation posts, the refresh reads the group back as "Some for work" with £50 still in the box,
and `claimFrom` keeps claiming £50. **The correction is silently ignored, the control visibly reverts, and
box 20 is understated.** It is the reported reset symptom in the opposite direction.

⚠️ Before Task 12 a stored amount could only be reached by winning a race, so this was largely theoretical.
Task 12 makes stored amounts the normal case, which is what promotes this to routine.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx`
- Test: `components/dashboard/ExpenseFormPage.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
it("claims the whole group when a customer corrects Some back to All", async () => {
  // Stored: confirm + group_work_amount of £50 on a £200 group.
  // Select "All for work" → the claim must become £200, and the card must read back as ALL.
});
```

Assert the **claimed figure**, not just the control state.

- [ ] **Step 2: Run it to verify it fails**

Expected: the group still reads back as "Some for work" and the claim stays at £50.

- [ ] **Step 3: Make "all" post an amount that means "all of it"**

Selecting this card's ALL value should post the pair with `group_work_amount = card.statementTotalPence`,
so `hasAmount` stays true but the figure says the whole group. Reuse Task 12's `onSavePair` — the pair
machinery already exists and posting a confirmation alone is what loses the correction.

⚠️ Consider and state in a comment why the alternative — a retraction that deletes the amount — is not
taken: `live_question_answers` is append-only by design, and inventing a delete for one field would be a
second way to change history.

- [ ] **Step 4: Run to verify it passes, plus the whole component suite**

- [ ] **Step 5: Commit**

```bash
/usr/bin/git -C <worktree> add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseFormPage.test.tsx
/usr/bin/git -C <worktree> commit -m "fix(dashboard): honour a correction from Some for work back to All"
```

---

## Task 18: Golden master, specimen, and full verification

**Files:**
- Modify: `lib/expense-form/golden-master.test.ts`, `lib/expense-form/specimen-fixture.ts`
- Modify: `app/dashboard/questions/page.test.tsx` (if the runner's remainder shrank)

- [ ] **Step 1: Run the whole suite as JSON**

Run: `npx vitest run --reporter=json --outputFile=/tmp/vitest.json`
Then read `numFailedTests` **and `numFailedTestSuites`** from that file.

⚠️ **Do not read the printed pass count.** A suite that crashes on import registers zero tests and still prints green — this repo has been bitten by exactly that.

- [ ] **Step 2: Update the golden master deliberately**

Every excluded group now carries `exclusionReason` and real `fields`/`groups`, so the golden master changes. **Read the diff and confirm each change is intended** — do not regenerate blind. Specifically confirm no card that was `ready_for_draft` became `excluded`, and that `draftTotalPence` is unchanged for any case with no correction.

- [ ] **Step 3: Confirm the runner's remainder shrank**

```ts
// add to app/dashboard/questions/page.test.tsx
// §3.3: giving a card the personal_spend field must take that question OUT of
// the runner, or the same merchant appears twice on one page.
it("stops handing personal_spend to the runner once a card asks it", () => {
  const form = buildExpenseForm({ proposals: [personalProposal], answers: [], taxYear: "2025-26" });
  const reachable = reachableQuestionIds(form);
  expect(reachable).toContain(questionId("personal_spend", "tesco"));
});
```

⚠️ `reachableQuestionIds` is module-private in `page.tsx`. **Export it** — it is a pure
helper over a form, exporting costs nothing, and asserting through rendered output tests
the property far less directly. Do **not** duplicate the function in the test, which
would assert nothing about the real one.

- [ ] **Step 3b: Fix the rule-file counts this branch made stale**

`.claude/rules/expense-pipeline.md` states that `QuestionKind`/`Answer` have 24 members with
`Question` covering 22. Task 3 added `deny_list_correction` to `QuestionKind` and `Answer`
but deliberately **not** to `Question`, so the true figures moved — and later tasks may move
them again.

⚠️ **Re-count from the source; do not trust any number written in this plan or the ledger.**
Read the three unions in `lib/live-questions/types.ts` and count them. The surrounding
warning in that rule file is still correct and gains a third kind — check whether it names
the kinds individually, and if so add this one.

**Two more stale counts this branch created, both found in review:**

- `lib/expense-form/exclusion-reason.ts`'s module doc opens "FIVE REASONS, NOT ONE
  `excluded` STATE". `ExclusionReason` gained a sixth member (`claimed_elsewhere`) during
  Task 4, documented further down the same file. Fix the count and check the sentence still
  argues what it set out to — the point it makes (that the reasons are not interchangeable,
  because each decides which control the card carries) is unaffected by the number.
- Re-read `.claude/rules/expense-pipeline.md` for any other figure this branch moved. It
  describes the pipeline's flags and gates, and this branch changed what a card can carry.

⚠️ **Do a whole-branch sweep for stale counts rather than fixing only these two.** Three
separate reachability comments in one function were all wrong together in this plan, because
the wording was propagated by copy rather than re-derived — a stated count has exactly the
same failure mode. Search for digit-and-noun phrasings near the types this branch touched
(`grep -rniE '\b(one|two|three|four|five|six|seven|eight|nine|ten|[0-9]+) (reasons?|kinds?|members?|values?|statuses)' lib config .claude/rules docs`), and report what you searched
so the next reader knows what was covered.

This is not cosmetic. This repo treats doc drift as a first-class defect: CLAUDE.md's entire
corrections log exists because stale docs sent people after questions that were already
answered, or asserted a component was unmounted when it was live in two flows.

- [ ] **Step 4: Run the pre-PR gauntlet**

```bash
npm ci
npm test
npm run typecheck
npm run lint
npm run build
```

All four must pass. **No green, no commit.**

- [ ] **Step 5: Commit and open the PR**

```bash
/usr/bin/git -C <worktree> add -A
/usr/bin/git -C <worktree> commit -m "test(expense-form): refresh the golden master for excluded cards"
```

Then use the repo's `/commit-push-pr` command, which runs the pre-PR checks and refuses to open the PR if they fail. PR title (it becomes the squashed commit):

`fix(dashboard): let a customer put right anything the categoriser got wrong`

---

## Not in this plan

**Spec §8 — overnight-stay trip-cost LINKING.** A second PR, decided 10 Sep 2026: it
needs a new `Answer` kind carrying transaction ids plus a date-window join against the
suppressed subsistence groups, and that deserves its own review rather than riding along
here. It gets its own plan. The interim state is handled — **Task 17 retires the dead
field in this PR**, so nothing ships asking a question it cannot record.

**Narrowing `NEVER_ALLOWABLE`.** Decided against, 10 Sep 2026 — see the spec's §11 for
the reasoning (it trades a safe under-claim for an unsafe over-claim). ⚠️ **Do not
"tidy" `"payment on account"` while implementing any task in this plan.** Aaron is to be
told what we found and what we built instead; that is a message, not a code change.

**⛔ NEWLY FOUND, NOT FIXED BY THIS PLAN — a phone or vehicle group is asked twice and
cannot be completed from the cards page.** Reported from staging 10 Sep 2026 (the
"1 quick one to confirm" sweep card showing `VODAFONE LTD MOBILE — £456.00, Phone &
internet`). Diagnosis, traced end to end:

- `buildQuestions` emits `confirm_batch:<key>` (high confidence) or `confirm_group:<key>`
  for **every** `proposed` group, with no category exemption — `lib/live-questions/questions.ts:327-329`.
- But `fieldsFor`'s `"phone"` case returns **only** `workUsePercent(...)`, and the vehicle
  case never calls `split()`. `CHOICE_FIELD_BY_PRESENTATION` says so outright: "`phone`,
  `vehicle` and `subsistence` have no choice field and are absent from this table on purpose."
- So `confirm_batch:<phone-key>` is **not** in `reachableQuestionIds`, falls through to
  `runnerQuestions`, and renders in `QuestionRunner`'s `confirm_batch` sweep below the cards.
- Meanwhile `cardStatusFor`'s `touchesCard` matches that outstanding question on the card's
  own merchant key, so the Phone card reads `needs_answer` **forever** — and carries no
  control that could answer it.

Net effect: the same merchant appears twice on one page, and the copy contradicts itself —
a card asking "What percentage was for work?" above a checklist saying "check they look
right". The customer can only clear it in the runner. Motor groups have the same shape
(aggregated into one vehicle card, their confirms left to the runner).

⚠️ **This is NOT the same gap as §3.3.** That one is about non-`proposed` outcomes
(`personal`, `place_unknown`) having no card field. This one is a **`proposed`** group whose
*presentation category* has no confirm field — a different cause with the same symptom.

**Why it is not bolted onto this plan:** every candidate fix touches the regulated answer
path and needs a design decision, not an implementation guess.
1. *Pair-post the confirm with the percentage* (reuses Task 8/9's `saveAnswers`) — but the
   percentage travels as a **work-use draft** converted server-side by
   `answerFromWorkUseDraft`, deliberately, so the client never computes the private share
   (`lib/expense-form/percent.ts`). Task 9's `parseAnswerPair` accepts only
   `[confirm_*, group_work_amount]` and would have to learn about drafts.
2. *Give phone/vehicle cards a confirm control* — changes a question shape the product owner
   designed, on a surface where the percentage IS meant to be the whole question.
3. *Treat an arriving apportionment as satisfying the confirm* — implicit state on the path
   that mints claims; `applyAnswers` requires a real confirm answer to mint one, and faking
   one server-side is the kind of second source of truth `effective-category.ts` warns about.

Recommendation: (1), scoped as its own task with `parseAnswerPair` widened deliberately.
Needs Gabriel's nod first. **Task 15's highlighting does make the stuck state visible**
(the card will read "Needs your answer" instead of looking merely unfinished), which is a
mitigation, not a fix.
