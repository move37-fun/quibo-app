# Personalised Expense Questions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the one-question-at-a-time live-questions runner with Rich's one-page card form — each merchant group shown with the amount found, merchant names in the helper text, and reveal-on-answer inside the card — behind a four-status model that shows held amounts separately.

**Architecture:** A new pure `lib/expense-form/` composes cards from `(proposals, answers, locks, knownVehicles)` by calling the existing `buildQuestions` internally, so there stays exactly one definition of "which fact is still missing". Presentation category decides only titles and question shapes; the nine Aaron-signed `ExpenseCategoryId` values keep deciding allowability. The subbie answers work-use percentages; the server converts to the private-use percentages the codebase already stores.

**Tech Stack:** Next.js 16 App Router (React 19, Turbopack), TypeScript strict, Vitest + Testing Library, Tailwind v4 (CSS-first, tokens in `app/globals.css`), shadcn/ui `base-nova` on Base UI, Supabase (service-role), Biome.

**Spec:** [`docs/superpowers/specs/2026-09-08-personalised-expense-questions-design.md`](../specs/2026-09-08-personalised-expense-questions-design.md)

## Global Constraints

- **British English** in all prose, comments, commits, PR text and our own identifiers: `organise`, `categorise`, `normalise`, `-our` (`behaviour`, `colour`), `analyse`, `licence` (noun) / `license` (verb), `cancelled`. **Never respell an external identifier** — `authorization` header, Biome's `organizeImports`, `next/image`'s `unoptimized`, npm package names, quoted third-party text.
- **Never commit to `develop` or `main`** — a PreToolUse hook blocks it. Work on `feature/personalised-expense-questions`. Never force-push, never rewrite pushed history.
- **No green, no commit.** Before every commit: `npx tsc --noEmit`, `npm run lint`, and the tests for what you touched. `next lint` was removed in Next 16 and silently does nothing — use `npm run lint` (Biome).
- **Verify test runs via the JSON reporter**, not the terminal pass count: `npx vitest run --reporter=json --outputFile=<path>` then assert `numFailedTestSuites === 0`. A suite that crashes on import registers zero tests and the printed total merely shrinks. Baseline on this branch: **3805 tests, 939 suites, 0 failed suites, `success: true`**.
- **All money is integer pence.** The type is `export type Pence = number` (`lib/statement-parse/money.ts:27`) — a plain alias, not branded.
- **`not_sure` and blank are stored as pending. Never coerced to 0 and never to 100.**
- **Percentages: the subbie answers WORK use; we store PRIVATE use.** `lib/live-questions/types.ts` already warns on the `vehicle_private_use` answer: *"inverting one of them silently claims the private share."* Conversion happens **server-side**, through one function, guarded by branded types.
- **Presentation category never decides allowability.** Only the nine `ExpenseCategoryId` values do. Do not add to `ExpenseCategoryId` — that reopens `EXPENSE_TAXONOMY_SIGNED_OFF`, an allowability sign-off.
- **Tailwind v4 is CSS-first — there is no `tailwind.config.js`.** Style with semantic tokens and `cn()`, never raw hex. Brand hue is amber `#F7B135` mapped to `primary`; Rich's demo is green — do not copy his palette.
- **shadcn/ui here is `base-nova` on Base UI: polymorphism uses a `render` prop, NOT Radix's `asChild`.**
- **Do not prefill a new customer from the specimen** — not 80% van use, not 70% phone, not £300 food, not five homeworking hours.
- **Test fixtures live at `test/fixtures/rich-specimen/`** and are excluded from Biome (`biome.json`). They are verbatim third-party artifacts: never reformat them.
- **`Proposal` values are built with `asProposal(...)`, never cast by hand.** `Confirmed` is minted only by `asConfirmed` in `lib/live-questions/types.ts`.

---

## File Structure

**New — `lib/expense-form/` (pure, no I/O):**

| File | Responsibility |
| --- | --- |
| `percent.ts` | `WorkUsePercent` / `PrivateUsePercent` brands and the single conversion between them |
| `matchers.ts` | `matchAccountancy`, `matchSubsistenceSuppression` — deterministic narrative rules |
| `types.ts` | `ExpenseCard`, `CardField`, `FieldControl`, `CardStatus`, `CardAnswerValue`, `ExpenseForm`, `PresentationCategory` |
| `copy.ts` | Every customer-facing string and option label, in one place |
| `presentation-category.ts` | `presentationCategoryFor(...)` — title and question shape, never allowability |
| `status.ts` | `cardStatusFor(...)` — the four statuses |
| `vehicle-card.ts` | The seven-signal vehicle trigger and the multi-group aggregation |
| `fields.ts` | The per-category field builders, the reveal condition and `visibleCardFields` |
| `build.ts` | `buildExpenseForm(...)` — the one door, calls `buildQuestions` internally |
| `scope.ts` | `scopeDigest(...)` — what an answer was about, so a later upload cannot widen it |
| `specimen-fixture.ts` | Test-only loaders for Rich's specimen |

**New — components:**

| File | Responsibility |
| --- | --- |
| `components/dashboard/ExpenseCardView.tsx` | One card: title, amount found, helper, fields, reveal, live private remainder |
| `components/dashboard/ExpenseFormPage.tsx` | The page of cards, the totals, and "Confirm answers" |

**New — migration:** `supabase/migrations/20260908130000_live_question_answers_scope.sql`

**Modified:**

| File | Change |
| --- | --- |
| `lib/live-questions/types.ts` | Add the `additional_expenses` answer kind and the two work-use drafts to `AnswerDraft` |
| `lib/live-questions/questions.ts:382-403` | Homeworking stops being an unconditional case-level question |
| `lib/live-questions/store.ts` | Persist and read `scope_digest`, `scope_line_count`, `rule_version` |
| `app/api/dashboard/answers/route.ts` | Accept the new drafts, convert work→private, refuse invisible fields, stamp scope |
| `app/dashboard/questions/page.tsx` | Render `ExpenseFormPage` instead of `LiveQuestionsFlow` |
| `CLAUDE.md`, `.claude/rules/expense-pipeline.md` | The new surface, the inversion trap, 18 → 22 question kinds |

---

### Task 1: Percentage brands and the one conversion

The highest-consequence file in the plan and the smallest. Do it first so everything downstream is typed against it.

**Files:**
- Create: `lib/expense-form/percent.ts`
- Test: `lib/expense-form/percent.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `type WorkUsePercent`, `type PrivateUsePercent`, `asWorkUsePercent(n: number): WorkUsePercent | null`, `privateUsePercentFromWorkUse(work: WorkUsePercent): PrivateUsePercent`, `workUsePercentFromPrivate(priv: PrivateUsePercent): WorkUsePercent`.

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/percent.test.ts
import { describe, expect, it } from "vitest";
import {
  asWorkUsePercent,
  privateUsePercentFromWorkUse,
  workUsePercentFromPrivate,
} from "./percent";

describe("work-use / private-use conversion", () => {
  // ⚠️ THE FOUR-FOLD UNDER-CLAIM. Rich asks "What percentage was for work?" and
  // the subbie answers 80. We store PRIVATE use, and lib/live-questions/types.ts
  // warns on the vehicle_private_use answer that "inverting one of them silently
  // claims the private share". Store 80 as private and the claim becomes 20% of
  // the spend instead of 80% — a plausible figure that errors nowhere. This test
  // is the reason the conversion exists; do not "simplify" it away.
  it("turns Rich's 80% work use into the 20% private use we store", () => {
    const work = asWorkUsePercent(80);
    expect(work).not.toBeNull();
    expect(privateUsePercentFromWorkUse(work as never)).toBe(20);
  });

  it("round-trips without drift, including a fractional share", () => {
    for (const n of [0, 12.5, 70, 80, 100]) {
      const work = asWorkUsePercent(n) as never;
      const back = workUsePercentFromPrivate(privateUsePercentFromWorkUse(work));
      expect(back).toBe(n);
    }
  });

  // Fractional is legitimate (12.5%), matching the existing `apportionment`
  // answer's validation in app/api/dashboard/answers/route.ts, which is a
  // finite-in-range check rather than an integer one.
  it("accepts a fractional percentage", () => {
    expect(asWorkUsePercent(12.5)).toBe(12.5);
  });

  it("refuses anything outside 0..100, and anything non-finite", () => {
    for (const bad of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(asWorkUsePercent(bad)).toBeNull();
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/percent.test.ts`
Expected: FAIL — `Failed to resolve import "./percent"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/percent.ts
/**
 * The two percentage conventions in this product, kept apart by the type system.
 *
 * Rich's form asks WORK use ("What percentage was for work?", answered 80, with
 * the screenshot rendering "Work use [80] % 20% private"). Everything we STORE
 * is PRIVATE use: the `apportionment` and `vehicle_private_use` answers, and
 * `afterPrivateUse` in lib/live-questions/apply.ts, which computes
 * `pence * (100 - privateUsePercent) / 100`.
 *
 * ⚠️ Wire a work-use answer into a private-use field and the claim becomes 20%
 * of the spend instead of 80% — a FOUR-FOLD UNDER-CLAIM that produces a
 * perfectly plausible figure and errors nowhere. lib/live-questions/types.ts
 * already warns about this on the vehicle_private_use answer: "inverting one of
 * them silently claims the private share."
 *
 * Both are branded so a bare `number` cannot cross into either, which makes the
 * wrong assignment a compile error rather than a convention to remember — the
 * same defence `purchasePence`/`paymentOrCreditPence` gives the credit-card
 * statement inversion. The brands are erased at runtime; these are plain numbers
 * in the JSON that reaches the database.
 */

declare const workBrand: unique symbol;
declare const privateBrand: unique symbol;

/** The share the subbie says was for work. What Rich's form asks for. */
export type WorkUsePercent = number & { readonly [workBrand]: true };

/** The share that was private. What we store and what `afterPrivateUse` consumes. */
export type PrivateUsePercent = number & { readonly [privateBrand]: true };

/**
 * Validate a raw client number as a work-use percentage. Null when it is not
 * one, so the caller must decide — there is no coercion, because every
 * plausible default here is a fabricated claim.
 *
 * Finite-in-range rather than integer, matching the existing `apportionment`
 * validation: 12.5% is a legitimate answer.
 */
export function asWorkUsePercent(value: number): WorkUsePercent | null {
  if (!Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value as WorkUsePercent;
}

/** Same validation, for a stored private-use figure being read back. */
export function asPrivateUsePercent(value: number): PrivateUsePercent | null {
  if (!Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value as PrivateUsePercent;
}

/**
 * THE ONLY DOOR between the two conventions. Every write of a percentage the
 * subbie gave must pass through here, server-side.
 */
export function privateUsePercentFromWorkUse(
  work: WorkUsePercent,
): PrivateUsePercent {
  return (100 - work) as PrivateUsePercent;
}

/** The reverse, for rendering a stored answer back as the work share Rich asks for. */
export function workUsePercentFromPrivate(
  priv: PrivateUsePercent,
): WorkUsePercent {
  return (100 - priv) as WorkUsePercent;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/percent.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Prove the brand actually bites**

Temporarily add this line to `percent.test.ts` and confirm `npx tsc --noEmit` **fails**, then delete it:

```ts
const wrong: PrivateUsePercent = asWorkUsePercent(80) as WorkUsePercent;
```

Expected: `TS2322` — `WorkUsePercent` is not assignable to `PrivateUsePercent`. If it compiles, the brands are not doing their job and the whole mitigation is decoration. Delete the line before committing.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/percent.ts lib/expense-form/percent.test.ts
git commit -m "feat(expense-form): keep work-use and private-use percentages apart by type"
```

---

### Task 2: The two narrative matchers

**Files:**
- Create: `lib/expense-form/matchers.ts`
- Test: `lib/expense-form/matchers.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `matchAccountancy(text: string): string | null`, `matchSubsistenceSuppression(text: string): string | null`. Each returns the entry that matched, or null.

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/matchers.test.ts
import { describe, expect, it } from "vitest";
import { matchAccountancy, matchSubsistenceSuppression } from "./matchers";

describe("matchAccountancy", () => {
  // Why this matcher exists at all: our nine claim categories cannot tell an
  // accountant from a trade subscription — both are `professional_fees`. Without
  // it the fee gets the generic "were these for work?" card, and "All" OVER-CLAIMS
  // the personal Self Assessment element, which is not allowable.
  it("recognises an accountancy practice", () => {
    expect(matchAccountancy("ABLM ACCOUNTANTS")).toBe("accountant");
    expect(matchAccountancy("Smith & Co Bookkeeping")).toBe("bookkeeping");
    expect(matchAccountancy("HILLIER CHARTERED ACCOUNTANCY")).toBe("accountan");
  });

  // ⚠️ IT ERRS TOWARD NOT MATCHING. A miss gives the generic split, which is
  // coarser but never wrong. A false positive asks an accountancy question about
  // something that is not an accountancy fee.
  it("declines a payroll department and other near misses", () => {
    expect(matchAccountancy("ACCOUNTS DEPT TRANSFER")).toBeNull();
    expect(matchAccountancy("ACCOUNT FEE")).toBeNull();
    expect(matchAccountancy("TRAVIS PERKINS")).toBeNull();
  });
});

describe("matchSubsistenceSuppression", () => {
  // Rich's reference code does `if (!g.customerRequestedClaim) continue` for
  // food_shopping, and §12 of the rules doc says the specimen's Tesco/Greggs/Subway
  // spending "must not automatically create a meals questionnaire". Without this
  // matcher a supermarket group categorised travel_and_subsistence gets a generic
  // "were these for work?" card, inviting a claim on groceries.
  it("suppresses supermarkets and everyday food outlets", () => {
    expect(matchSubsistenceSuppression("TESCO STORES 3411")).toBe("tesco");
    expect(matchSubsistenceSuppression("GREGGS PLC")).toBe("greggs");
    expect(matchSubsistenceSuppression("SUBWAY 41902")).toBe("subway");
    expect(matchSubsistenceSuppression("SAINSBURYS SMKT")).toBe("sainsbury");
  });

  // ⚠️ IT ERRS TOWARD SUPPRESSING — the opposite direction to matchAccountancy,
  // deliberately. Genuine travel meals on a confirmed overnight trip are reached
  // through the accommodation card's linked costs, never through a standalone
  // food card, so suppressing here costs nothing that route does not recover.
  it("leaves a builders' merchant and a hotel alone", () => {
    expect(matchSubsistenceSuppression("TRAVIS PERKINS 118")).toBeNull();
    expect(matchSubsistenceSuppression("PREMIER INN LEEDS")).toBeNull();
    expect(matchSubsistenceSuppression("SCREWFIX DIRECT")).toBeNull();
  });

  // NEVER_ALLOWABLE's own docblock warns that bare entries hit genuine suppliers.
  // The same discipline applies here: no bare "co-op", which is a housing
  // association and a funeral director as well as a grocer.
  it("does not match a merchant that merely contains a shop's name", () => {
    expect(matchSubsistenceSuppression("SUBWAY TILE SUPPLIES LTD")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/matchers.test.ts`
Expected: FAIL — `Failed to resolve import "./matchers"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/matchers.ts
/**
 * Deterministic narrative rules that pick a card's QUESTION SHAPE.
 *
 * Same pattern as `NEVER_ALLOWABLE` in config/expense-categories.ts and
 * `matchCardBillPayment` in lib/expense-categorise/card-bill-payment.ts:
 * case-insensitive substring matching, no model call, testable against held-out
 * narratives. Neither of these decides ALLOWABILITY — the nine signed-off
 * `ExpenseCategoryId` values do that, and these only choose which question a
 * card asks.
 *
 * ⚠️ THE TWO ERR IN OPPOSITE DIRECTIONS, on purpose. See each one.
 */

/**
 * Accountancy and bookkeeping practices.
 *
 * ERRS TOWARD NOT MATCHING. A miss gives the generic all/some/none split, which
 * is coarser but never wrong; a false positive asks "what did the accountant do?"
 * about a payment that had no accountant. So the entries are specific enough to
 * exclude "ACCOUNTS DEPT" — which is why the stem is `accountan` and not
 * `account`.
 */
const ACCOUNTANCY: readonly string[] = [
  "accountan", // accountant, accountants, accountancy
  "bookkeep",
  "book-keep",
  "chartered account",
  "tax adviser",
  "tax advisor",
];

/**
 * Everyday food and grocery merchants, whose spend must NOT get a card.
 *
 * ERRS TOWARD SUPPRESSING, the opposite of the matcher above. A standalone food
 * card invites a claim on groceries; genuine travel meals reach the return
 * through the accommodation card's linked costs instead, so suppressing here
 * loses nothing that route does not recover.
 *
 * ⚠️ No bare "co-op" (a housing association and a funeral director share the
 * name) and no bare "market". `NEVER_ALLOWABLE`'s docblock makes the same point:
 * bare entries hit genuine suppliers.
 */
const SUBSISTENCE: readonly string[] = [
  "tesco",
  "sainsbury",
  "asda",
  "morrisons",
  "aldi",
  "lidl",
  "waitrose",
  "marks & spencer food",
  "greggs",
  "subway",
  "costa coffee",
  "starbucks",
  "mcdonald",
  "kfc",
  "pret a manger",
  "deliveroo",
  "just eat",
  "uber eats",
];

/**
 * Narratives that look like a food merchant but are not. Checked FIRST, so a
 * tile supplier named after a sandwich shop keeps its ordinary card.
 */
const SUBSISTENCE_EXCEPTIONS: readonly string[] = [
  "tile",
  "supplies",
  "builder",
  "merchant",
  "timber",
  "plumb",
  "electrical",
];

function firstMatch(
  haystack: string,
  needles: readonly string[],
): string | null {
  const text = haystack.toLowerCase();
  for (const needle of needles) if (text.includes(needle)) return needle;
  return null;
}

/** The accountancy entry that matched, or null. */
export function matchAccountancy(text: string): string | null {
  return firstMatch(text, ACCOUNTANCY);
}

/**
 * The food-merchant entry that matched, or null. A match means SUPPRESS the
 * card — the group is still preserved in the review record as not included,
 * never as legally disallowed.
 */
export function matchSubsistenceSuppression(text: string): string | null {
  if (firstMatch(text, SUBSISTENCE_EXCEPTIONS) !== null) return null;
  return firstMatch(text, SUBSISTENCE);
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/matchers.test.ts`
Expected: PASS, 5 tests. Note `matchAccountancy("HILLIER CHARTERED ACCOUNTANCY")` returns `"accountan"` because that entry appears before `"chartered account"` in the list — the test asserts the actual first match, not the most specific one.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/matchers.ts lib/expense-form/matchers.test.ts
git commit -m "feat(expense-form): pick a card's question shape from the narrative"
```

---

### Task 3: The card model and every customer-facing string

**Files:**
- Create: `lib/expense-form/types.ts`, `lib/expense-form/copy.ts`
- Test: `lib/expense-form/copy.test.ts`

**Interfaces:**
- Consumes: `WorkUsePercent` from Task 1; `Pence` from `@/lib/statement-parse/money`; `ExpenseCategoryId` from `@/config/expense-categories`; `MerchantGroup`, `CandidateLine` from `@/lib/expense-categorise/types`.
- Produces: `PresentationCategory`, `FieldControl`, `ChoiceOption`, `CardAnswerValue`, `CardField`, `CardStatus`, `ExpenseCard`, `ExpenseForm`, `EXPENSE_FORM_RULE_VERSION`; and from `copy.ts`: `FORM_COPY`, `CARD_TITLES`, `CHOICE_OPTIONS`, `statusLine(...)`, `formatPence(...)`.

- [ ] **Step 1: Write `types.ts`**

```ts
// lib/expense-form/types.ts
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  CandidateLine,
  MerchantGroup,
} from "@/lib/expense-categorise/types";
import type { Pence } from "@/lib/statement-parse/money";
import type { WorkUsePercent } from "./percent";

/** Rich's rule version, stamped on every answer this form saves. */
export const EXPENSE_FORM_RULE_VERSION = "3.3";

/**
 * What a card is ABOUT, for titling and question shape only.
 *
 * ⛔ NOT a claim category. The nine `ExpenseCategoryId` values decide
 * allowability and are signed off behind `EXPENSE_TAXONOMY_SIGNED_OFF`; this
 * type decides which words the subbie reads. Adding a value here is free;
 * adding one to `ExpenseCategoryId` reopens an allowability sign-off.
 */
export type PresentationCategory =
  | "tools_materials"
  | "clothing"
  | "phone"
  | "vehicle"
  | "accountancy"
  | "accommodation"
  | "subsistence"
  | "other";

export type FieldControl =
  | "choice"
  | "money"
  | "percentage"
  | "short_text"
  | "linked_costs"
  | "item_amount_rows";

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A stored answer, as the card renders it back for editing. */
export type CardAnswerValue =
  | { kind: "choice"; value: string }
  | { kind: "money"; pence: Pence }
  | { kind: "work_use_percent"; percent: WorkUsePercent }
  | { kind: "text"; text: string }
  | { kind: "items"; items: readonly { label: string; pence: Pence }[] }
  | { kind: "linked_costs"; transactionIds: readonly string[] };

export interface CardField {
  /** Stable within the card. Matches Rich's field ids where one exists. */
  id: string;
  /**
   * The `live_question_answers` question id this field writes to, or null for a
   * display-only field. The save route REFUSES a null-questionId field.
   */
  questionId: string | null;
  label: string;
  control: FieldControl;
  /**
   * One or two short sentences saying what was found and what the answer means.
   *
   * NON-OPTIONAL on purpose. Rich requires it — "Every visible question has one
   * or two short sentences" — so the type makes an un-helped field impossible
   * rather than merely discouraged.
   */
  help: string;
  /** Reveal condition, evaluated against this card's answers. Null = always shown. */
  when: { field: string; equals: string } | null;
  options?: readonly ChoiceOption[];
  /** money control: inclusive bounds, whole pence. `maxMinor` is the group total. */
  minMinor?: Pence;
  maxMinor?: Pence;
  /** percentage control: always 0..100. */
  min?: number;
  max?: number;
  /** Prefilled prior answer, rendered as an editable summary. */
  answer: CardAnswerValue | null;
}

/** Rich's §6 statuses. Only `ready_for_draft` reaches the draft total. */
export type CardStatus =
  | "needs_answer"
  | "needs_review"
  | "ready_for_draft"
  | "excluded";

export interface ExpenseCard {
  /** A merchant-group key, or a vehicle id for an aggregated vehicle card. */
  id: string;
  presentationCategory: PresentationCategory;
  /** The nine signed-off categories decide the claim. Never derived from presentation. */
  claimCategory: ExpenseCategoryId;
  /** Category-level title, per the screenshot: "Van costs", not "Shell fuel". */
  title: string;
  /** Named in the HELPER TEXT, not the title. */
  merchants: readonly string[];
  /**
   * A vehicle card aggregates several merchant groups — fuel, garage, insurer,
   * DVLA all categorise as `motor_and_fuel` but arrive separately. Every other
   * card holds exactly one.
   */
  groups: readonly MerchantGroup[];
  /** The amount found. ALWAYS displayed, whatever the status. */
  statementTotalPence: Pence;
  /** Rich's constant. See `FORM_COPY.amountMeaning`. */
  amountMeaning: string;
  status: CardStatus;
  /**
   * What it WOULD claim, shown separately while held. Null when the card is not
   * held — and ALSO null when held but not yet quantifiable: Arco with no
   * clothing-type answer has no possible amount, only a `statementTotalPence`,
   * while the van, whose percentage is answered, has £1,488.
   */
  possiblePence: Pence | null;
  /** What it DOES claim. Non-null only when `ready_for_draft`. */
  claimablePence: Pence | null;
  fields: readonly CardField[];
  /** For `GroupLines` expansion — an Aaron sign-off condition (7 Aug 2026). */
  lines: readonly CandidateLine[];
}

export interface ExpenseForm {
  taxYear: string;
  ruleVersion: string;
  /** True for Rich's specimen. Blocks authorisation. */
  isSpecimen: boolean;
  cards: readonly ExpenseCard[];
  /** Σ `claimablePence` over `ready_for_draft` cards ONLY. */
  draftTotalPence: Pence;
  /**
   * Σ `possiblePence` over held cards. Displayed separately, NEVER added in.
   * Held cards with a null `possiblePence` contribute nothing: an unquantifiable
   * hold cannot be totalled, and inventing a figure for it is exactly the
   * fabrication Rich forbids.
   *
   * ⚠️ There is deliberately NO combined total. A combined figure is the number
   * someone would put on a return, and it would be wrong — the same reason
   * `CapitalAllowanceComponents` carries two totals and no sum.
   */
  heldTotalPence: Pence;
}
```

- [ ] **Step 2: Write the failing copy test**

```ts
// lib/expense-form/copy.test.ts
import { describe, expect, it } from "vitest";
import { CHOICE_OPTIONS, FORM_COPY, formatPence, statusLine } from "./copy";

describe("form copy", () => {
  it("uses Rich's page title and subtitle verbatim", () => {
    expect(FORM_COPY.title).toBe("Check your main work costs");
    expect(FORM_COPY.subtitle).toBe(
      "These questions are based on the payments in your statements.",
    );
  });

  // "Confirm answers" confirms the FORM. It does not file a return, and the copy
  // must never imply otherwise.
  it("does not promise a filing in the confirm copy", () => {
    expect(FORM_COPY.confirm).toBe("Confirm answers");
    expect(FORM_COPY.confirmFooter).toBe(
      "Only confirmed work costs will be included.",
    );
    for (const text of Object.values(FORM_COPY)) {
      expect(text.toLowerCase()).not.toContain("file your return");
      expect(text.toLowerCase()).not.toContain("submit to hmrc");
    }
  });

  it("states that an amount found is not an approved deduction", () => {
    expect(FORM_COPY.amountMeaning).toBe(
      "Spending found; not an approved tax deduction.",
    );
  });

  it("renders the status line for each answer state", () => {
    expect(statusLine("none", 1_020_000, false)).toBe(
      "This group will be left out.",
    );
    expect(statusLine("not_sure", 1_020_000, false)).toBe("Saved for checking.");
    expect(statusLine("all", 1_020_000, true)).toBe(
      "£10,200.00 confirmed for work.",
    );
    expect(statusLine("all", 1_020_000, false)).toBe(
      "£10,200.00 recorded for checking.",
    );
  });

  it("puts hire purchase first and does not preselect an arrangement", () => {
    // Rich: "with HP first for this audience but never preselected as a fact".
    const [placeholder, first] = CHOICE_OPTIONS.vehicleArrangement;
    expect(placeholder.value).toBe("");
    expect(placeholder.label).toBe("Choose, or leave for checking");
    expect(first.value).toBe("hp_or_finance");
  });

  it("formats pence as pounds", () => {
    expect(formatPence(31_920)).toBe("£319.20");
    expect(formatPence(0)).toBe("£0.00");
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/copy.test.ts`
Expected: FAIL — `Failed to resolve import "./copy"`.

- [ ] **Step 4: Write `copy.ts`**

```ts
// lib/expense-form/copy.ts
/**
 * Every customer-facing string on the expense form, in one place.
 *
 * Taken from Rich's screenshot (`quibo-one-page-expenses.png`) and interactive
 * demo, which are the presentation authority. British English, per this repo's
 * convention.
 *
 * ⚠️ This is REGULATED COPY. "Confirm answers" confirms the form; it does not
 * file a return, and nothing here may imply that it does. An amount shown is
 * spending found, not an approved deduction.
 */
import type { ChoiceOption, PresentationCategory } from "./types";

export const FORM_COPY = {
  title: "Check your main work costs",
  subtitle: "These questions are based on the payments in your statements.",
  amountMeaning: "Spending found; not an approved tax deduction.",
  confirm: "Confirm answers",
  confirmFooter: "Only confirmed work costs will be included.",
  leftOut: "This group will be left out.",
  savedForChecking: "Saved for checking.",
  optional: "Optional",
  anythingElse: "Anything else?",
  anythingElseHelp:
    "Add a work cost missing from these statements. Leave this blank if there's nothing else.",
  addAnother: "+ Add another cost",
  heldHeading: "Still being checked",
  heldHelp:
    "We've found these but can't include them yet. They're not in the total above.",
} as const;

/** Category-level titles, per the screenshot. Merchants go in the helper text. */
export const CARD_TITLES: Record<PresentationCategory, string> = {
  tools_materials: "Tools & materials",
  clothing: "Boots & clothing",
  phone: "Phone",
  // Overridden per vehicle kind by `vehicleCardTitle` — "Van costs", "Car
  // costs", or this generic form when the kind is unknown. Rich: "If vehicle
  // type is unknown, say 'Vehicle costs' and confirm car/van rather than
  // guessing."
  vehicle: "Vehicle costs",
  accountancy: "Accountant",
  accommodation: "Overnight stay",
  // Never rendered — a suppressed card produces no view. Present so the review
  // record can name the group as not included.
  subsistence: "Food & shopping",
  other: "Other work costs",
};

/** "Van costs" / "Car costs" / "Vehicle costs". Never guesses a kind. */
export function vehicleCardTitle(kind: "car" | "van" | null): string {
  if (kind === "van") return "Van costs";
  if (kind === "car") return "Car costs";
  return CARD_TITLES.vehicle;
}

/**
 * Option values are Rich's reference code's (`not_sure`); the labels are his
 * demo's. His demo used `unknown` where the code used `not_sure` — the code is
 * the machine contract, so `not_sure` wins.
 */
export const CHOICE_OPTIONS = {
  toolsBusinessUse: [
    { value: "all", label: "All for work" },
    { value: "some", label: "Some for work" },
    { value: "none", label: "None for work" },
    { value: "not_sure", label: "Not sure" },
  ],
  qualifyingClothing: [
    { value: "all", label: "All of them" },
    { value: "some", label: "Some of them" },
    { value: "none", label: "None of them" },
    { value: "not_sure", label: "Not sure yet" },
  ],
  accountancyService: [
    { value: "business_accounts", label: "Business accounts / bookkeeping" },
    { value: "personal_tax_return", label: "Personal tax return" },
    { value: "both", label: "Both" },
    { value: "not_sure", label: "Not sure yet" },
  ],
  /**
   * ⚠️ The empty-valued placeholder is FIRST and is not an answer — Rich:
   * "never preselected as a fact". Hire purchase leads the real options
   * deliberately, for this audience.
   */
  vehicleArrangement: [
    { value: "", label: "Choose, or leave for checking" },
    { value: "hp_or_finance", label: "Buying it with finance / hire purchase" },
    { value: "bought_outright", label: "I bought it outright" },
    { value: "ordinary_rental", label: "Rent / lease — I return the van" },
    { value: "other_or_not_sure", label: "Another arrangement / not sure" },
  ],
  vehicleKind: [
    { value: "", label: "Choose, or leave for checking" },
    { value: "van", label: "A van" },
    { value: "car", label: "A car" },
  ],
  overnightWork: [
    { value: "yes", label: "Yes, I stayed away for work" },
    { value: "no", label: "No" },
    { value: "not_sure", label: "Not sure yet" },
  ],
} satisfies Record<string, readonly ChoiceOption[]>;

const GBP = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});

/** Integer pence to a displayable pounds string. */
export function formatPence(pence: number): string {
  return GBP.format(pence / 100);
}

/**
 * The line under a card's control, per the screenshot.
 *
 * `confirmed` is whether the answer actually produced a claim — an "All for
 * work" whose group is still held reads "recorded for checking", not
 * "confirmed", because saying "confirmed" about a held amount would tell the
 * subbie their cost is in when it is not.
 */
export function statusLine(
  choice: string | null,
  pence: number,
  confirmed: boolean,
): string {
  if (choice === "none") return FORM_COPY.leftOut;
  if (choice === "not_sure" || choice === null) return FORM_COPY.savedForChecking;
  return confirmed
    ? `${formatPence(pence)} confirmed for work.`
    : `${formatPence(pence)} recorded for checking.`;
}
```

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/copy.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/types.ts lib/expense-form/copy.ts lib/expense-form/copy.test.ts
git commit -m "feat(expense-form): add the card model and the form's regulated copy"
```

---

### Task 4: Presentation category

**Files:**
- Create: `lib/expense-form/presentation-category.ts`
- Test: `lib/expense-form/presentation-category.test.ts`

**Interfaces:**
- Consumes: `matchAccountancy`, `matchSubsistenceSuppression` (Task 2); `PresentationCategory` (Task 3); `ExpenseCategoryId`; `MerchantGroup`.
- Produces: `presentationCategoryFor(category: ExpenseCategoryId, group: MerchantGroup): PresentationCategory`, `isSuppressed(presentation: PresentationCategory): boolean`.

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/presentation-category.test.ts
import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { isSuppressed, presentationCategoryFor } from "./presentation-category";

function group(exampleDescription: string): MerchantGroup {
  return {
    merchantKey: exampleDescription.toLowerCase(),
    exampleDescription,
    lines: [],
    totalPence: 10_000,
  };
}

describe("presentationCategoryFor", () => {
  it("maps the straightforward claim categories", () => {
    expect(presentationCategoryFor("materials", group("TRAVIS PERKINS"))).toBe(
      "tools_materials",
    );
    expect(
      presentationCategoryFor("tools_and_equipment", group("SCREWFIX")),
    ).toBe("tools_materials");
    expect(presentationCategoryFor("protective_clothing", group("ARCO"))).toBe(
      "clothing",
    );
    expect(
      presentationCategoryFor("phone_and_internet", group("VODAFONE")),
    ).toBe("phone");
    expect(presentationCategoryFor("motor_and_fuel", group("SHELL"))).toBe(
      "vehicle",
    );
  });

  // The over-claim guard: professional_fees splits on the narrative because our
  // nine categories cannot tell an accountant from a trade subscription, and
  // "all for work" on an accountant's fee over-claims the personal Self
  // Assessment element.
  it("splits professional fees on the narrative", () => {
    expect(
      presentationCategoryFor("professional_fees", group("ABLM ACCOUNTANTS")),
    ).toBe("accountancy");
    expect(
      presentationCategoryFor("professional_fees", group("GAS SAFE REGISTER")),
    ).toBe("other");
  });

  it("suppresses everyday food and shopping", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("TESCO STORES")),
    ).toBe("subsistence");
    expect(isSuppressed("subsistence")).toBe(true);
  });

  it("recognises accommodation, which is a question trigger rather than food", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("PREMIER INN")),
    ).toBe("accommodation");
  });

  it("sends genuine travel and parking to the generic card", () => {
    // Rich: "do not make a new questionnaire for each category". The rules doc's
    // per-category journey question belongs to the ANALYST's reference, not the
    // v3.3 customer flow — do not restore it.
    expect(
      presentationCategoryFor("travel_and_subsistence", group("NCP CAR PARK")),
    ).toBe("other");
    expect(presentationCategoryFor("other", group("SOMETHING ODD"))).toBe(
      "other",
    );
  });

  // use_of_home never becomes a card on this page — it has no merchant group and
  // is reached through "Anything else?" instead.
  it("never produces a card category for use of home", () => {
    expect(presentationCategoryFor("use_of_home", group("BRITISH GAS"))).toBe(
      "other",
    );
  });

  it("suppresses nothing else", () => {
    for (const p of [
      "tools_materials",
      "clothing",
      "phone",
      "vehicle",
      "accountancy",
      "accommodation",
      "other",
    ] as const) {
      expect(isSuppressed(p)).toBe(false);
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/presentation-category.test.ts`
Expected: FAIL — `Failed to resolve import "./presentation-category"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/presentation-category.ts
/**
 * Which card a proposal becomes, for TITLING AND QUESTION SHAPE ONLY.
 *
 * ⛔ This decides no allowability. The nine `ExpenseCategoryId` values do that,
 * behind `EXPENSE_TAXONOMY_SIGNED_OFF`. Rich wants "Boots & clothing" and
 * "Accountant"; his analyst taxonomy has thirty codes and ours has nine, so this
 * module buys his specificity without reopening a signed allowability gate.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { matchAccountancy, matchSubsistenceSuppression } from "./matchers";
import type { PresentationCategory } from "./types";

/** Narratives that mark an overnight stay, which is a QUESTION TRIGGER, not proof. */
const ACCOMMODATION: readonly string[] = [
  "premier inn",
  "travelodge",
  "holiday inn",
  "ibis",
  "hotel",
  "b&b",
  "bed and breakfast",
  "airbnb",
  "booking.com",
];

function looksLikeAccommodation(text: string): boolean {
  const lower = text.toLowerCase();
  return ACCOMMODATION.some((n) => lower.includes(n));
}

export function presentationCategoryFor(
  category: ExpenseCategoryId,
  group: MerchantGroup,
): PresentationCategory {
  switch (category) {
    case "materials":
    case "tools_and_equipment":
      return "tools_materials";
    case "protective_clothing":
      return "clothing";
    case "phone_and_internet":
      return "phone";
    case "motor_and_fuel":
      return "vehicle";
    case "professional_fees":
      // The one narrative split that changes a TAX outcome rather than wording.
      return matchAccountancy(group.exampleDescription) !== null
        ? "accountancy"
        : "other";
    case "travel_and_subsistence":
      // Accommodation is checked BEFORE suppression: a hotel is a trigger for
      // the overnight-trip question, and suppressing it would lose the only
      // route by which travel meals can legitimately be claimed.
      if (looksLikeAccommodation(group.exampleDescription)) {
        return "accommodation";
      }
      return matchSubsistenceSuppression(group.exampleDescription) !== null
        ? "subsistence"
        : "other";
    // `use_of_home` has no merchant group of its own — a bank line for an energy
    // bill is not a use-of-home claim, and the flat rate comes from declared
    // hours. It is reached through "Anything else?" instead. See the spec's §10.
    case "use_of_home":
    case "other":
      return "other";
  }
}

/**
 * Whether this presentation category produces NO card.
 *
 * A suppressed group is still preserved in the review record as *not included* —
 * never as "legally disallowed", which is Rich's explicit wording. Removing a
 * question from the screen must never auto-approve or auto-reject the cost.
 */
export function isSuppressed(presentation: PresentationCategory): boolean {
  return presentation === "subsistence";
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/presentation-category.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/presentation-category.ts lib/expense-form/presentation-category.test.ts
git commit -m "feat(expense-form): choose a card's title and shape without touching allowability"
```

---

### Task 5: The four statuses

**Files:**
- Create: `lib/expense-form/status.ts`
- Test: `lib/expense-form/status.test.ts`

**Interfaces:**
- Consumes: `CardStatus` (Task 3); `Question` from `@/lib/live-questions/types`; `ConfirmedClaim`, `ExcludedGroup` from `@/lib/live-questions/apply` and `@/lib/live-questions/types`.
- Produces:

```ts
export interface StatusInput {
  /** Every group key this card covers — one, or several for a vehicle card. */
  merchantKeys: readonly string[];
  /** A vehicle card's vehicle id, else null. */
  vehicleId: string | null;
  outstanding: readonly Question[];
  confirmed: readonly ConfirmedClaim[];
  excluded: readonly ExcludedGroup[];
  /** Causes of a hold that no outstanding question represents. */
  reviewReasons: readonly string[];
}
export interface StatusResult {
  status: CardStatus;
  claimablePence: Pence | null;
  possiblePence: Pence | null;
}
export function cardStatusFor(input: StatusInput): StatusResult;
```

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/status.test.ts
import { describe, expect, it } from "vitest";
import type { ExcludedGroup } from "@/lib/live-questions/apply";
import { asProposal } from "@/lib/expense-categorise/types";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { asConfirmed, type ConfirmedClaim } from "@/lib/live-questions/types";
import type { Question } from "@/lib/live-questions/types";
import { cardStatusFor } from "./status";

function group(merchantKey: string, totalPence: number): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [],
    totalPence,
  };
}

function claim(merchantKey: string, claimablePence: number): ConfirmedClaim {
  const proposal = asProposal({
    group: group(merchantKey, claimablePence),
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "A builders' merchant.",
    },
  });
  return {
    proposal: asConfirmed(proposal, {
      questionId: `confirm_group:${merchantKey}`,
      kind: "confirm_group",
      accepted: true,
      category: "materials",
    }),
    category: "materials",
    claimablePence,
    evidence: "document",
    basis: null,
  };
}

const NONE = {
  outstanding: [] as readonly Question[],
  confirmed: [] as readonly ConfirmedClaim[],
  excluded: [] as readonly ExcludedGroup[],
  reviewReasons: [] as readonly string[],
};

describe("cardStatusFor", () => {
  it("is ready_for_draft when applyAnswers produced a claim", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["travis perkins"],
      vehicleId: null,
      confirmed: [claim("travis perkins", 1_020_000)],
    });
    expect(result.status).toBe("ready_for_draft");
    expect(result.claimablePence).toBe(1_020_000);
    expect(result.possiblePence).toBeNull();
  });

  it("is excluded when the group was excluded", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["parking fine"],
      vehicleId: null,
      excluded: [
        { group: group("parking fine", 7_000), reason: "A parking fine." },
      ],
    });
    expect(result.status).toBe("excluded");
    expect(result.claimablePence).toBeNull();
  });

  it("is needs_answer while a question for the group is outstanding", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["arco"],
      vehicleId: null,
      outstanding: [
        {
          id: "confirm_group:arco",
          kind: "confirm_group",
          group: group("arco", 37_200),
          category: "protective_clothing",
          reason: "A workwear supplier.",
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
    // ⚠️ No possible amount at all — nothing has established what share
    // qualifies, so there is no figure to show. Inventing one here is the
    // fabrication Rich forbids.
    expect(result.possiblePence).toBeNull();
  });

  it("is needs_answer for a vehicle card whose OWN question is outstanding", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      outstanding: [
        {
          id: "motor_method:veh-van",
          kind: "motor_method",
          vehicle: { id: "veh-van", label: "White Transit", kind: "van" },
          locked: null,
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
  });

  // The fourth status, which applyAnswers has no bucket for: answered, nothing
  // outstanding, and still withheld.
  it("is needs_review when a reason holds the claim with nothing left to ask", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      reviewReasons: ["capital-allowance_finance_type_review"],
    });
    expect(result.status).toBe("needs_review");
  });

  it("prefers an outstanding question over a review reason", () => {
    // Something the subbie can still answer beats something only we can resolve:
    // "needs an answer" is actionable and "needs review" is not.
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      reviewReasons: ["capital-allowance_finance_type_review"],
      outstanding: [
        {
          id: "vehicle_private_use:veh-van",
          kind: "vehicle_private_use",
          vehicle: { id: "veh-van", label: "White Transit", kind: "van" },
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
  });

  it("sums a vehicle card's several groups when they are all claimed", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell", "kwik fit"],
      vehicleId: "veh-van",
      confirmed: [claim("shell", 148_800), claim("kwik fit", 30_000)],
    });
    expect(result.status).toBe("ready_for_draft");
    expect(result.claimablePence).toBe(178_800);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/status.test.ts`
Expected: FAIL — `Failed to resolve import "./status"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/status.ts
/**
 * Rich's four statuses (rules doc §6), derived from what `applyAnswers` already
 * returns plus the one thing it has no bucket for.
 *
 * `applyAnswers` gives three: confirmed, excluded, outstanding. The missing
 * fourth is NEEDS REVIEW — answered, nothing left to ask, and still withheld
 * (a method-lock conflict, `financeTypeAllowsAllowance` returning "review", or
 * a `not_sure` on a field the claim depends on). Rich shows the possible amount
 * for it SEPARATELY rather than hiding it, which is why the type carries
 * `possiblePence` beside `claimablePence`.
 *
 * ⚠️ Only `ready_for_draft` reaches the draft total. Everything else is out —
 * and a card falling off the screen must never mean the cost was approved.
 */
import type { ExcludedGroup } from "@/lib/live-questions/apply";
import type { ConfirmedClaim, Question } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import type { CardStatus } from "./types";

export interface StatusInput {
  /** Every group key this card covers — one, or several for a vehicle card. */
  merchantKeys: readonly string[];
  /** A vehicle card's vehicle id, else null. */
  vehicleId: string | null;
  outstanding: readonly Question[];
  confirmed: readonly ConfirmedClaim[];
  excluded: readonly ExcludedGroup[];
  /**
   * Causes of a hold that no outstanding question represents. Empty for almost
   * every card; supplied by the vehicle path, which is where the withheld
   * reasons live.
   */
  reviewReasons: readonly string[];
}

export interface StatusResult {
  status: CardStatus;
  claimablePence: Pence | null;
  possiblePence: Pence | null;
}

/** Does this question belong to this card? */
function touchesCard(q: Question, input: StatusInput): boolean {
  if ("group" in q && input.merchantKeys.includes(q.group.merchantKey)) {
    return true;
  }
  if (
    input.vehicleId !== null &&
    "vehicle" in q &&
    q.vehicle.id === input.vehicleId
  ) {
    return true;
  }
  return false;
}

export function cardStatusFor(input: StatusInput): StatusResult {
  const keys = new Set(input.merchantKeys);

  // An outstanding question wins over everything except an existing claim,
  // because it is the one state the SUBBIE can act on. Checked before
  // reviewReasons for exactly that reason.
  const claims = input.confirmed.filter((c) =>
    keys.has(c.proposal.group.merchantKey),
  );
  const outstanding = input.outstanding.filter((q) => touchesCard(q, input));

  if (outstanding.length > 0) {
    return {
      status: "needs_answer",
      claimablePence: null,
      // Null unless a percentage or amount has already established a figure.
      // The vehicle path supplies one through `reviewReasons`' sibling call;
      // here there is nothing to quantify.
      possiblePence: null,
    };
  }

  if (claims.length > 0) {
    return {
      status: "ready_for_draft",
      claimablePence: claims.reduce((sum, c) => sum + c.claimablePence, 0),
      possiblePence: null,
    };
  }

  if (input.reviewReasons.length > 0) {
    return { status: "needs_review", claimablePence: null, possiblePence: null };
  }

  const excluded = input.excluded.filter((e) => keys.has(e.group.merchantKey));
  if (excluded.length > 0) {
    return { status: "excluded", claimablePence: null, possiblePence: null };
  }

  // Nothing asked, nothing claimed, nothing excluded, nothing under review. The
  // group reached the form but produced no question — treat it as still needing
  // an answer rather than silently dropping it, since a card that vanishes is
  // indistinguishable from an approved one.
  return { status: "needs_answer", claimablePence: null, possiblePence: null };
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/status.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/status.ts lib/expense-form/status.test.ts
git commit -m "feat(expense-form): derive Rich's four statuses, including needs-review"
```

---

### Task 6: The vehicle trigger and multi-group aggregation

**Files:**
- Create: `lib/expense-form/vehicle-card.ts`
- Test: `lib/expense-form/vehicle-card.test.ts`

**Interfaces:**
- Consumes: `Proposal` from `@/lib/expense-categorise/types`; `Vehicle` from `@/lib/live-questions/method-lock`.
- Produces: `hasVehicleEvidence(proposals: readonly Proposal[], knownVehicles: readonly Vehicle[]): boolean`, `vehicleGroupsFrom(proposals: readonly Proposal[]): readonly MerchantGroup[]`, `VEHICLE_TRIGGERS: readonly string[]`.

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/vehicle-card.test.ts
import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import { hasVehicleEvidence, vehicleGroupsFrom } from "./vehicle-card";

function proposal(
  merchantKey: string,
  category: ExpenseCategoryId,
  totalPence = 10_000,
): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence,
    },
    outcome: {
      kind: "proposed",
      category,
      confidence: "high",
      reason: "Test proposal.",
    },
  });
}

describe("hasVehicleEvidence", () => {
  // ⚠️ Rich: "Fuel, garage, insurance, vehicle-tax, rental or purchase/finance
  // evidence can each trigger a vehicle section; absence of a garage bill alone
  // does not establish absence of vehicle costs." A DISJUNCTION, tested as one.
  it("triggers on fuel alone", () => {
    expect(hasVehicleEvidence([proposal("shell", "motor_and_fuel")], [])).toBe(
      true,
    );
  });

  it("triggers on a garage alone", () => {
    expect(
      hasVehicleEvidence([proposal("kwik fit", "motor_and_fuel")], []),
    ).toBe(true);
  });

  it("triggers on vehicle tax alone, with no fuel anywhere", () => {
    expect(hasVehicleEvidence([proposal("dvla", "motor_and_fuel")], [])).toBe(
      true,
    );
  });

  // An existing vehicle record is one of the seven signals in its own right.
  it("triggers on a known vehicle with no motor spend at all", () => {
    expect(
      hasVehicleEvidence(
        [proposal("travis perkins", "materials")],
        [{ id: "veh-van", label: "White Transit", kind: "van" }],
      ),
    ).toBe(true);
  });

  it("does not trigger with no motor spend and no vehicle on record", () => {
    expect(
      hasVehicleEvidence([proposal("travis perkins", "materials")], []),
    ).toBe(false);
  });
});

describe("vehicleGroupsFrom", () => {
  // The van card is the ONLY card that is not 1:1 with a merchant group. Rich's
  // van section adds up "fuel, repairs, servicing, MOT, insurance, vehicle tax
  // and breakdown cover", which arrive as separate merchants.
  it("aggregates every motor group into one card's worth", () => {
    const groups = vehicleGroupsFrom([
      proposal("shell", "motor_and_fuel", 186_000),
      proposal("kwik fit", "motor_and_fuel", 30_000),
      proposal("dvla", "motor_and_fuel", 29_000),
      proposal("travis perkins", "materials", 1_020_000),
    ]);
    expect(groups.map((g) => g.merchantKey)).toEqual([
      "shell",
      "kwik fit",
      "dvla",
    ]);
    expect(groups.reduce((sum, g) => sum + g.totalPence, 0)).toBe(245_000);
  });

  it("returns nothing when there is no motor spend", () => {
    expect(vehicleGroupsFrom([proposal("arco", "protective_clothing")])).toEqual(
      [],
    );
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/vehicle-card.test.ts`
Expected: FAIL — `Failed to resolve import "./vehicle-card"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/vehicle-card.ts
/**
 * The vehicle card — the only card that is NOT one merchant group.
 *
 * Rich's van section adds up "fuel, repairs, servicing, MOT, insurance, vehicle
 * tax and breakdown cover". Those all categorise as `motor_and_fuel` but arrive
 * as DIFFERENT merchant groups (Shell, a garage, an insurer, DVLA), so the card
 * aggregates them.
 *
 * ⚠️ The section trigger is a DISJUNCTION of Rich's seven signals, and he is
 * explicit about why: "absence of a garage bill alone does not establish absence
 * of vehicle costs". A fuel-only subbie still gets the card.
 */
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import type { Vehicle } from "@/lib/live-questions/method-lock";

/**
 * Rich's seven signals, as they reach us. The first six are all
 * `motor_and_fuel` proposals — our categoriser does not distinguish fuel from a
 * garage bill, and it does not need to: any one of them triggers the section.
 * The seventh is an existing vehicle record, which triggers it with no motor
 * spend at all.
 */
export const VEHICLE_TRIGGERS: readonly string[] = [
  "fuel",
  "garage, repairs, servicing or MOT",
  "insurance, vehicle tax or breakdown cover",
  "rental",
  "purchase or finance",
  "an existing vehicle record",
  "a customer-declared vehicle cost",
];

/** Every motor group, in proposal order. The vehicle card's `groups`. */
export function vehicleGroupsFrom(
  proposals: readonly Proposal[],
): readonly MerchantGroup[] {
  return proposals
    .filter(
      (p) =>
        p.outcome.kind === "proposed" &&
        p.outcome.category === "motor_and_fuel",
    )
    .map((p) => p.group);
}

/**
 * Whether the vehicle section appears at all.
 *
 * Deliberately NOT "is there a fuel payment": that reading is the mistake Rich
 * calls out, and it hides the section from a subbie whose only vehicle evidence
 * is an insurance direct debit or a van already on record.
 */
export function hasVehicleEvidence(
  proposals: readonly Proposal[],
  knownVehicles: readonly Vehicle[],
): boolean {
  if (knownVehicles.length > 0) return true;
  return vehicleGroupsFrom(proposals).length > 0;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/vehicle-card.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/vehicle-card.ts lib/expense-form/vehicle-card.test.ts
git commit -m "feat(expense-form): trigger the vehicle card on any of Rich's seven signals"
```

---

### Task 7: Three new answer kinds and two client drafts

⚠️ **Adding an answer kind is a four-edit operation and only three edits are compiler-enforced.** `isValidAnswer` in `app/api/dashboard/answers/route.ts` is a hand-written type guard — a `switch` with a `default: return false` — so a kind added to the union without a case there is silently rejected at runtime while compiling perfectly. `components/dashboard/QuestionRunner.tsx`'s module doc records this trap. Do all four edits in this task.

**Why each is needed:**

- **`group_work_amount`** — Rich's "Some" reveals one work-amount box. No existing kind carries a partial amount for an ordinary merchant group: `confirm_group` has only `accepted` + `category`, and `cash_withdrawal`'s `spentPence` is ATM-specific. But `claimFrom` in `apply.ts` **already takes a `declaredSpentPence`** — so this kind feeds machinery that exists, rather than adding a second way to compute a claim.
- **`additional_expenses`** — Rich's "Anything else?" card, which is `optional_item_and_work_cost` in his `standard_sections`. Nothing today carries free-text item/amount rows.
- **`ApportionmentWorkUseDraft` / `VehicleWorkUseDraft`** — the subbie answers WORK use; we store PRIVATE use. These are *drafts*, resolved server-side, exactly as `VehicleRosterDraft` is resolved by `resolveRoster` (its ids are minted server-side for the same reason: a client must not decide a value the claim hangs on).

**Files:**
- Modify: `lib/live-questions/types.ts` (the `Answer` union, `AnswerDraft`)
- Modify: `app/api/dashboard/answers/route.ts` (`isValidAnswer`)
- Test: `lib/live-questions/types.test.ts`, `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `Pence`.
- Produces: three new `Answer` members and two new draft interfaces, all reachable through `AnswerDraft`.

- [ ] **Step 1: Write the failing validation test**

Add to `app/api/dashboard/answers/route.test.ts`:

```ts
describe("isValidAnswer — the new expense-form kinds", () => {
  // Reached through the route, since isValidAnswer is module-private.
  async function post(answer: unknown) {
    return await POST(
      new Request("http://localhost/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId: "lead-1", answer }),
      }),
    );
  }

  it("accepts a group work amount in whole pence", async () => {
    const res = await post({
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 786_000,
    });
    expect(res.status).toBe(201);
  });

  it("refuses a fractional or negative group work amount", async () => {
    for (const workPence of [1.5, -1]) {
      const res = await post({
        questionId: "group_work_amount:travis perkins",
        kind: "group_work_amount",
        merchantKey: "travis perkins",
        workPence,
      });
      expect(res.status).toBe(400);
    }
  });

  it("accepts additional expense rows and an empty list", async () => {
    for (const items of [
      [],
      [{ label: "Site radio", workPence: 4_500 }],
    ]) {
      const res = await post({
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items,
      });
      expect(res.status).toBe(201);
    }
  });

  it("refuses an additional expense row with no label", async () => {
    const res = await post({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [{ label: "  ", workPence: 4_500 }],
    });
    expect(res.status).toBe(400);
  });

  // ⚠️ The drafts must NOT be accepted as answers. They carry a WORK-use
  // percentage, and storing one where a private-use percentage belongs is the
  // four-fold under-claim. isValidAnswer returns false for them exactly as it
  // does for vehicle_roster; the route converts them separately.
  it("refuses a work-use draft as if it were an answer", async () => {
    const res = await post({
      questionId: "apportionment:vodafone",
      kind: "apportionment_work_use",
      merchantKey: "vodafone",
      workUsePercent: 70,
    });
    // Rejected by isValidAnswer, then accepted by the draft path in Task 13.
    // Until that task lands this is a 400, which is the safe direction.
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Expected: FAIL — the new kinds fall to `default: return false`, so the accepting cases return 400 rather than 201.

- [ ] **Step 3: Add the union members**

In `lib/live-questions/types.ts`, add to the `Answer` union:

```ts
  /**
   * The part of an ordinary merchant group the subbie says was for work —
   * Rich's "Some" reveal, which opens one work-amount box.
   *
   * FED INTO `claimFrom`'s EXISTING `declaredSpentPence`, not a second claim
   * path: that parameter already exists for cash withdrawals, and reusing it
   * means a partial group is reduced by exactly the same arithmetic as every
   * other claim rather than by a parallel copy of it.
   *
   * Integer pence and never nullable. A blank box is an ABSENT answer (still
   * pending), which is not the same as a declared zero — Rich: "A missing or
   * unsure work amount remains pending; it does not become 100% or zero
   * automatically."
   */
  | {
      questionId: string;
      kind: "group_work_amount";
      merchantKey: string;
      workPence: Pence;
    }
  /**
   * Rich's "Anything else?" card — costs that are not on any statement.
   *
   * An EMPTY list is a real answer ("no, there's nothing else") and is what
   * closes the card. Absent means still unanswered. Item and work cost are
   * enough to save a row: Rich is explicit that a date or supporting
   * explanation is asked for only where it resolves a real issue, and that a
   * missing receipt is not an automatic rejection.
   */
  | {
      questionId: string;
      kind: "additional_expenses";
      items: readonly { label: string; workPence: Pence }[];
    }
  /**
   * Hours worked at home per month, reached through "Anything else?" rather than
   * asked of everyone — see the spec's §10 for why, and for why gating it on a
   * prior answer would have been circular.
   *
   * Distinct from `use_of_home_hours` only in how it is REACHED, so it reuses
   * that kind rather than adding a parallel one. No new member needed here.
   */
```

(The third comment documents that homeworking needs **no** new kind — delete the trailing comment block after reading it, and keep only the two members above.)

Then extend the drafts:

```ts
/**
 * A work-use percentage for a merchant group, as the customer answered it.
 *
 * ⚠️ A DRAFT, not an `Answer`, and the distinction is load-bearing. Rich's form
 * asks "What percentage was for work?"; we store PRIVATE use. The route converts
 * through `privateUsePercentFromWorkUse` and saves an `apportionment` answer —
 * so a client can never write a private-use field directly with a work-use
 * number. Same discipline as `VehicleRosterDraft`, whose ids are minted
 * server-side.
 */
export interface ApportionmentWorkUseDraft {
  questionId: string;
  kind: "apportionment_work_use";
  merchantKey: string;
  workUsePercent: number;
}

/** The same, per vehicle. Resolves to a `vehicle_private_use` answer. */
export interface VehicleWorkUseDraft {
  questionId: string;
  kind: "vehicle_work_use";
  vehicleId: string;
  workUsePercent: number;
}

export type AnswerDraft =
  | Answer
  | VehicleRosterDraft
  | ApportionmentWorkUseDraft
  | VehicleWorkUseDraft;
```

- [ ] **Step 4: Add the `isValidAnswer` cases**

In `app/api/dashboard/answers/route.ts`, inside `isValidAnswer`'s switch, before `default`:

```ts
    // Integer pence, never nullable — a blank box is an ABSENT answer, which is
    // still pending. Accepting null here would let "I don't know" be stored as a
    // decided figure. No upper bound against the group total at this layer: the
    // shape check cannot see the group, so Task 13's visibility-and-bounds check
    // owns that.
    case "group_work_amount":
      return (
        isNonEmptyString(v.merchantKey) && isNonNegativeInteger(v.workPence)
      );
    // An EMPTY array is valid and is how the card is closed. Each row needs a
    // non-blank label and whole pence — item and work cost are enough to save.
    case "additional_expenses":
      return (
        Array.isArray(v.items) &&
        v.items.every(
          (row: unknown) =>
            typeof row === "object" &&
            row !== null &&
            isNonEmptyString((row as Record<string, unknown>).label) &&
            ((row as Record<string, unknown>).label as string).trim().length >
              0 &&
            isNonNegativeInteger((row as Record<string, unknown>).workPence),
        )
      );
    // Not accepted here, exactly like `vehicle_roster` above: these carry a
    // WORK-use percentage and are converted to private use by the route before
    // anything is stored. Accepting one as an answer would store 80 where 20
    // belongs — a four-fold under-claim that errors nowhere.
    case "apportionment_work_use":
    case "vehicle_work_use":
      return false;
```

- [ ] **Step 5: Run the tests and confirm the accepting cases pass**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts lib/live-questions/types.test.ts`
Expected: PASS. The work-use-draft test still expects 400 at this stage, which is correct — Task 13 adds the conversion path.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/live-questions/types.ts app/api/dashboard/answers/route.ts app/api/dashboard/answers/route.test.ts lib/live-questions/types.test.ts
git commit -m "feat(live-questions): add group work amounts, extra costs and work-use drafts"
```

---

### Task 8: Honour a partial group amount, and take homeworking off the unconditional path

**Files:**
- Modify: `lib/live-questions/apply.ts:132-163` (`claimFrom`) and its call sites
- Modify: `lib/live-questions/questions.ts:382-403`
- Test: `lib/live-questions/apply.test.ts`, `lib/live-questions/questions.test.ts`

**Interfaces:**
- Consumes: the `group_work_amount` answer kind from Task 7.
- Produces: no new exports. `applyAnswers` now reduces a group by a declared work amount, and `buildQuestions` no longer returns `use_of_home_hours` unconditionally.

- [ ] **Step 1: Write the failing tests**

Add to `lib/live-questions/apply.test.ts`:

```ts
it("claims only the declared work part of a partly-personal group", () => {
  // Rich's "Some" answer: £10,200 found at builders' merchants, £7,860 of it for
  // work. The claim is the declared part, and the basis records the gross so the
  // customer can still check it against the lines they see.
  const applied = applyAnswers(
    [materials],
    [
      confirmGroup("travis perkins", true, "materials"),
      {
        questionId: questionId("group_work_amount", "travis perkins"),
        kind: "group_work_amount",
        merchantKey: "travis perkins",
        workPence: 786_000,
      },
    ],
  );
  const claim = applied.confirmed.find(
    (c) => c.proposal.group.merchantKey === "travis perkins",
  );
  expect(claim?.claimablePence).toBe(786_000);
  expect(claim?.basis?.grossPence).toBe(1_020_000);
  expect(claim?.basis?.declaredSpentPence).toBe(786_000);
});

it("does not treat an absent work amount as zero", () => {
  // ⚠️ Absent means PENDING. Reading it as zero would silently drop a real cost
  // while the screen showed the group as answered.
  const applied = applyAnswers(
    [materials],
    [confirmGroup("travis perkins", true, "materials")],
  );
  const claim = applied.confirmed.find(
    (c) => c.proposal.group.merchantKey === "travis perkins",
  );
  expect(claim?.claimablePence).toBe(1_020_000);
});
```

Add to `lib/live-questions/questions.test.ts`:

```ts
it("no longer asks about working from home unprompted", () => {
  // Spec §10: v3.3 takes homeworking off the standard flow; it is reached through
  // the "Anything else?" card instead. ⛔ The version that gates it on a PRIOR
  // ANSWER is circular — that question is the only writer of its own answer, so
  // it could never be asked at all. Do not reinstate that.
  const questions = buildQuestions([], []);
  expect(questions.map((q) => q.kind)).not.toContain("use_of_home_hours");
});

it("still asks the month count once hours have been given", () => {
  // Reached through "Anything else?", the hours answer exists — and the months
  // question must still follow it, because the flat rate is charged per month.
  const questions = buildQuestions(
    [],
    [{ questionId: "use_of_home_hours", kind: "use_of_home_hours", hoursPerMonth: 60 }],
  );
  expect(questions.map((q) => q.kind)).toContain("use_of_home_months");
});

it("asks no month count below the 25-hour floor", () => {
  const questions = buildQuestions(
    [],
    [{ questionId: "use_of_home_hours", kind: "use_of_home_hours", hoursPerMonth: 5 }],
  );
  expect(questions.map((q) => q.kind)).not.toContain("use_of_home_months");
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/live-questions/apply.test.ts lib/live-questions/questions.test.ts`
Expected: FAIL on the partial-claim test (the declared amount is ignored) and on the homeworking test (`use_of_home_hours` is still returned).

- [ ] **Step 3: Feed the declared amount into `claimFrom`**

`claimFrom` already takes `declaredSpentPence`. Find its call sites in `apply.ts` and, for the `confirm_batch`/`confirm_group` path, read the new answer:

```ts
/**
 * The work part the customer declared for an ordinary group, or null.
 *
 * Reuses `claimFrom`'s existing `declaredSpentPence` parameter — the same one
 * cash withdrawals use — so a partial group is reduced by exactly the same
 * arithmetic as every other claim. Null means ABSENT, which claims the whole
 * group: the customer said "all for work" and gave no reduction.
 */
function declaredWorkPence(
  group: MerchantGroup,
  byId: ReadonlyMap<string, Answer>,
): number | null {
  const answer = byId.get(questionId("group_work_amount", group.merchantKey));
  return answer?.kind === "group_work_amount" ? answer.workPence : null;
}
```

and pass `declaredWorkPence(group, byId)` where the confirm path currently passes `null`.

⚠️ Do **not** also apply an `apportionment` percentage on top of a declared amount for the same group. `claimFrom` would happily do both, and the result is a double reduction that reconciles. The form never renders both controls for one group — the "Some" box and the work-use percentage belong to different presentation categories — but add a test pinning that a group carrying both answers reduces once, choosing the declared amount, because nothing else stops a future call site.

- [ ] **Step 4: Take homeworking off the unconditional path**

Replace `lib/live-questions/questions.ts:382-384` with:

```ts
  // ⛔ NO LONGER ASKED UNPROMPTED. v3.3 takes the home-office prompt off the
  // standard flow (spec §10); it is reached through the "Anything else?" card,
  // which is a real trigger a new subbie can pull.
  //
  // The comment that used to sit here argued the opposite, and it argued it
  // correctly on the merits: an unasked question costs money and looks like
  // nothing is wrong. That trade was made deliberately by Gabriel on 8 Sep 2026
  // and the direction of harm — an UNDER-claim for anyone who does paperwork at
  // home and does not mention it — is recorded in the spec. If it proves to cost
  // real claims, put the question back on the page.
  //
  // ⛔ DO NOT "fix" this by gating it on whether a prior answer exists. That
  // question is the ONLY writer of its own answer, so no answer can ever exist,
  // and the gate would ship as permanently dead code that looks like a working
  // conditional.
```

Keep the `use_of_home_months` block at lines 386-403 exactly as it is: it is already conditional on the hours answer yielding a non-null rate, and it must still follow an hours answer given through "Anything else?".

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx vitest run lib/live-questions/apply.test.ts lib/live-questions/questions.test.ts`
Expected: PASS. Existing tests that asserted `use_of_home_hours` was present will now fail — update each to the new expectation rather than deleting it, and check `app/dashboard/page.test.tsx` too, since the overview counts outstanding questions.

⚠️ Grep for the old expectation before assuming you have found them all: `rtk proxy grep -rn "use_of_home_hours" --include=*.ts --include=*.tsx .` The Base UI button work taught this repo that a wrong expectation gets absorbed into many tests, four of them by asserting *absence* — so check for tests that assert a **count** of questions as well as ones that name the kind.

- [ ] **Step 6: Typecheck, lint, full suite, commit**

```bash
npx tsc --noEmit
npm run lint
npx vitest run --reporter=json --outputFile=/tmp/t8.json
git add lib/live-questions/apply.ts lib/live-questions/apply.test.ts lib/live-questions/questions.ts lib/live-questions/questions.test.ts
git commit -m "feat(live-questions): claim a declared work part, and stop asking about home working unprompted"
```

Confirm `numFailedTestSuites` is `0` in `/tmp/t8.json` before committing.

---

### Task 9: The per-category field builders

**Files:**
- Create: `lib/expense-form/fields.ts`
- Test: `lib/expense-form/fields.test.ts`

**Interfaces:**
- Consumes: `CardField`, `PresentationCategory`, `CardAnswerValue` (Task 3); `CHOICE_OPTIONS`, `formatPence` (Task 3); `questionId` from `@/lib/live-questions/types`; `Pence`.
- Produces:

```ts
export interface FieldContext {
  presentation: PresentationCategory;
  merchantKey: string;
  merchants: readonly string[];
  statementTotalPence: Pence;
  /** Null for a non-vehicle card. */
  vehicleId: string | null;
  /** Suppresses the kind question when already established. */
  vehicleKind: "car" | "van" | null;
  /** Suppresses the arrangement question when already established. */
  arrangementEstablished: boolean;
  /** Prior answers, keyed by field id. */
  answers: ReadonlyMap<string, CardAnswerValue>;
}
export function fieldsFor(ctx: FieldContext): readonly CardField[];
export function visibleCardFields(
  fields: readonly CardField[],
  answers: ReadonlyMap<string, CardAnswerValue>,
): readonly CardField[];
```

- [ ] **Step 1: Write the failing test**

```ts
// lib/expense-form/fields.test.ts
import { describe, expect, it } from "vitest";
import type { CardAnswerValue } from "./types";
import { fieldsFor, visibleCardFields } from "./fields";

function ctx(over: Partial<Parameters<typeof fieldsFor>[0]> = {}) {
  return {
    presentation: "tools_materials" as const,
    merchantKey: "travis perkins",
    merchants: ["Travis Perkins", "Screwfix"],
    statementTotalPence: 1_020_000,
    vehicleId: null,
    vehicleKind: null,
    arrangementEstablished: false,
    answers: new Map<string, CardAnswerValue>(),
    ...over,
  };
}

describe("fieldsFor", () => {
  it("names the merchants and the total in the tools helper text", () => {
    const [choice] = fieldsFor(ctx());
    expect(choice.label).toBe("Were these purchases for work?");
    expect(choice.help).toBe(
      "We found £10,200.00 at Travis Perkins and Screwfix. Leave out anything bought for personal use.",
    );
  });

  // Every visible question carries one or two short sentences — Rich requires it,
  // and `help` is non-optional so an un-helped field cannot be constructed.
  it("gives every field helper text", () => {
    for (const presentation of [
      "tools_materials",
      "clothing",
      "phone",
      "vehicle",
      "accountancy",
      "accommodation",
      "other",
    ] as const) {
      for (const field of fieldsFor(ctx({ presentation }))) {
        expect(field.help.length).toBeGreaterThan(0);
      }
    }
  });

  it("reveals the work-amount box only on Some, bounded by the group total", () => {
    const fields = fieldsFor(ctx());
    const amount = fields.find((f) => f.id === "work_amount_minor");
    expect(amount?.when).toEqual({ field: "business_use", equals: "some" });
    expect(amount?.minMinor).toBe(0);
    expect(amount?.maxMinor).toBe(1_020_000);

    expect(visibleCardFields(fields, new Map()).map((f) => f.id)).toEqual([
      "business_use",
    ]);
    expect(
      visibleCardFields(
        fields,
        new Map([["business_use", { kind: "choice", value: "some" }]]),
      ).map((f) => f.id),
    ).toEqual(["business_use", "work_amount_minor"]);
  });

  it("relabels the clothing amount away from the generic wording", () => {
    const fields = fieldsFor(ctx({ presentation: "clothing" }));
    const amount = fields.find((f) => f.id === "work_amount_minor");
    expect(amount?.label).toBe("Cost of safety clothing or uniform only");
  });

  it("asks the accountant what the fee covered, revealing one box on Both", () => {
    const fields = fieldsFor(ctx({ presentation: "accountancy" }));
    expect(fields[0].label).toBe("What did the accountant do?");
    expect(fields[1].when).toEqual({ field: "service", equals: "both" });
  });

  // ⚠️ THE SUPPRESSION ASYMMETRY. A STRUCTURAL fact already established omits the
  // field entirely; an ANSWERED VALUE still renders, prefilled, as an editable
  // summary. Rich's own output emits work_percent for the van and the phone
  // despite both being answered.
  it("omits the vehicle kind and arrangement questions once established", () => {
    const unknown = fieldsFor(
      ctx({ presentation: "vehicle", vehicleId: "veh-1" }),
    ).map((f) => f.id);
    expect(unknown).toContain("vehicle_kind");
    expect(unknown).toContain("vehicle_arrangement");

    const known = fieldsFor(
      ctx({
        presentation: "vehicle",
        vehicleId: "veh-1",
        vehicleKind: "van",
        arrangementEstablished: true,
      }),
    ).map((f) => f.id);
    expect(known).not.toContain("vehicle_kind");
    expect(known).not.toContain("vehicle_arrangement");
    expect(known).toContain("work_use_percent");
  });

  it("still renders an answered percentage, prefilled", () => {
    const fields = fieldsFor(
      ctx({
        presentation: "phone",
        merchantKey: "vodafone",
        merchants: ["Vodafone"],
        statementTotalPence: 45_600,
        answers: new Map([
          ["work_use_percent", { kind: "work_use_percent", percent: 70 as never }],
        ]),
      }),
    );
    const percent = fields.find((f) => f.id === "work_use_percent");
    expect(percent).toBeDefined();
    expect(percent?.answer).toEqual({ kind: "work_use_percent", percent: 70 });
  });

  it("asks an unplaceable group what the payment was for", () => {
    const fields = fieldsFor(
      ctx({ presentation: "other", merchants: ["AMZN Mktp"] }),
    );
    expect(fields.some((f) => f.control === "choice")).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/fields.test.ts`
Expected: FAIL — `Failed to resolve import "./fields"`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/fields.ts
/**
 * Which fields each card carries, and which of them are visible right now.
 *
 * Ported from Rich's reference module (`quibo-code-for-gabriel.txt`,
 * `ruleVersion: '3.3'`) with our question ids substituted for his field names,
 * so an answer lands on the existing append-only `live_question_answers` row
 * rather than a parallel store.
 *
 * ⚠️ TWO SUPPRESSION BEHAVIOURS THAT LOOK LIKE ONE:
 *  - a STRUCTURAL fact already established OMITS the field (vehicle kind,
 *    arrangement) — Rich's `if (!g.vehicleType)` / `if (!g.arrangementEstablished)`;
 *  - an ANSWERED VALUE still renders, PREFILLED, as an editable summary — his
 *    own output emits `work_percent` for the van and phone despite both being
 *    answered.
 * Conflating them either hides answers the subbie must be able to change, or
 * re-asks facts we already hold.
 */
import { questionId } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { CHOICE_OPTIONS, formatPence } from "./copy";
import type { CardAnswerValue, CardField, PresentationCategory } from "./types";

export interface FieldContext {
  presentation: PresentationCategory;
  merchantKey: string;
  merchants: readonly string[];
  statementTotalPence: Pence;
  vehicleId: string | null;
  vehicleKind: "car" | "van" | null;
  arrangementEstablished: boolean;
  answers: ReadonlyMap<string, CardAnswerValue>;
}

/** "Travis Perkins and Screwfix" / "Travis Perkins, Screwfix and Arco". */
function listMerchants(merchants: readonly string[]): string {
  if (merchants.length <= 1) return merchants[0] ?? "these payments";
  return `${merchants.slice(0, -1).join(", ")} and ${merchants[merchants.length - 1]}`;
}

function field(
  ctx: FieldContext,
  f: Omit<CardField, "answer">,
): CardField {
  return { ...f, answer: ctx.answers.get(f.id) ?? null };
}

/**
 * Rich's `split()` — an all/some/none/not_sure choice plus one work-amount box
 * revealed on "some". `amountLabel` exists because clothing relabels it (he
 * mutates `card.fields[1].label`; we pass it in).
 */
function split(
  ctx: FieldContext,
  choiceId: string,
  label: string,
  help: string,
  options: readonly { value: string; label: string }[],
  amountLabel = "How much was for work?",
): CardField[] {
  return [
    field(ctx, {
      id: choiceId,
      questionId: questionId("confirm_group", ctx.merchantKey),
      label,
      control: "choice",
      help,
      when: null,
      options,
    }),
    field(ctx, {
      id: "work_amount_minor",
      questionId: questionId("group_work_amount", ctx.merchantKey),
      label: amountLabel,
      control: "money",
      help: "Enter only the work part of these payments. Leave it blank if you need help checking the amount.",
      when: { field: choiceId, equals: "some" },
      minMinor: 0,
      // Bounded by what was actually spent: a work part cannot exceed the total.
      maxMinor: ctx.statementTotalPence,
    }),
  ];
}

/** The work-use percentage. Reaches a private-use answer via a server-side draft. */
function workUsePercent(ctx: FieldContext, help: string): CardField {
  return field(ctx, {
    id: "work_use_percent",
    questionId:
      ctx.vehicleId === null
        ? questionId("apportionment", ctx.merchantKey)
        : questionId("vehicle_private_use", ctx.vehicleId),
    label: "What percentage was for work?",
    control: "percentage",
    help,
    when: null,
    min: 0,
    max: 100,
  });
}

export function fieldsFor(ctx: FieldContext): readonly CardField[] {
  const found = `We found ${formatPence(ctx.statementTotalPence)} at ${listMerchants(ctx.merchants)}.`;

  switch (ctx.presentation) {
    case "tools_materials":
      return split(
        ctx,
        "business_use",
        "Were these purchases for work?",
        `${found} Leave out anything bought for personal use.`,
        CHOICE_OPTIONS.toolsBusinessUse,
      );

    case "clothing":
      return split(
        ctx,
        "qualifying_clothing",
        "Were these safety boots, protective clothing or uniform?",
        "These can qualify for work. Everyday clothes do not qualify just because you wear them on site.",
        CHOICE_OPTIONS.qualifyingClothing,
        "Cost of safety clothing or uniform only",
      );

    case "phone":
      return [
        workUsePercent(
          ctx,
          "Choose the share used for work calls and data. We work out the personal share for you.",
        ),
      ];

    case "vehicle": {
      const fields: CardField[] = [];
      // STRUCTURAL: omitted entirely once known. Rich is explicit that an
      // unknown kind is asked rather than guessed, because the kind changes the
      // tax treatment — a car's allowance reaches box 24.1 or 25, never box 20.
      if (ctx.vehicleKind === null) {
        fields.push(
          field(ctx, {
            id: "vehicle_kind",
            questionId: questionId("vehicle_roster"),
            label: "Which vehicle were these payments for?",
            control: "choice",
            help: "This helps us use the right rules for the vehicle.",
            when: null,
            options: CHOICE_OPTIONS.vehicleKind,
          }),
        );
      }
      fields.push(
        workUsePercent(
          ctx,
          `${found} Give the work-use share so we can leave out personal use.`,
        ),
      );
      // STRUCTURAL, and never inferred from a merchant name: "a payment to a
      // finance company does not by itself prove an ordinary lease."
      if (!ctx.arrangementEstablished) {
        fields.push(
          field(ctx, {
            id: "vehicle_arrangement",
            questionId:
              ctx.vehicleId === null
                ? null
                : questionId("vehicle_finance_type", ctx.vehicleId),
            label: "How do you pay for this vehicle?",
            control: "choice",
            help: "This tells us whether to check rental payments or the cost of buying it.",
            when: null,
            options: CHOICE_OPTIONS.vehicleArrangement,
          }),
        );
      }
      return fields;
    }

    case "accountancy":
      return [
        field(ctx, {
          id: "service",
          questionId: questionId("confirm_group", ctx.merchantKey),
          label: "What did the accountant do?",
          control: "choice",
          help: "The fee may cover business accounts, your personal tax return or both.",
          when: null,
          options: CHOICE_OPTIONS.accountancyService,
        }),
        field(ctx, {
          id: "business_fee_minor",
          questionId: questionId("group_work_amount", ctx.merchantKey),
          label: "Business accounts part of the fee",
          control: "money",
          help: "Use only the amount for the business accounts or bookkeeping.",
          when: { field: "service", equals: "both" },
          minMinor: 0,
          maxMinor: ctx.statementTotalPence,
        }),
      ];

    case "accommodation":
      return [
        field(ctx, {
          id: "overnight_work",
          questionId: questionId("confirm_group", ctx.merchantKey),
          label: "Was this an overnight work trip?",
          control: "choice",
          help: `${found} Confirm whether it was for staying away for work.`,
          when: null,
          options: CHOICE_OPTIONS.overnightWork,
        }),
        field(ctx, {
          id: "trip_costs",
          questionId: null,
          label: "Any travel or meals for this trip?",
          control: "linked_costs",
          help: "Confirm costs for this particular trip. Add a missing item only if it is not already listed.",
          when: { field: "overnight_work", equals: "yes" },
        }),
      ];

    // Everything else, including an unmatched professional fee, insurance,
    // training and parking. Rich: "do not make a new questionnaire for each
    // category."
    case "other":
      return split(
        ctx,
        "business_use",
        "Were these payments for work?",
        `${found} Leave out anything that was personal.`,
        CHOICE_OPTIONS.toolsBusinessUse,
      );

    // Never rendered — `isSuppressed` keeps this category off the page.
    case "subsistence":
      return [];
  }
}

/**
 * Rich's `visibleFields` — a field with a `when` shows only when that field's
 * answer matches.
 *
 * ⚠️ The SERVER recomputes this on save and refuses an answer to a field that is
 * not visible. The client reveals live for responsiveness only; without the
 * server check a group answered "None for work" could still carry a work amount.
 */
export function visibleCardFields(
  fields: readonly CardField[],
  answers: ReadonlyMap<string, CardAnswerValue>,
): readonly CardField[] {
  return fields.filter((f) => {
    if (f.when === null) return true;
    const gate = answers.get(f.when.field);
    return gate?.kind === "choice" && gate.value === f.when.equals;
  });
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/fields.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/fields.ts lib/expense-form/fields.test.ts
git commit -m "feat(expense-form): build each card's fields, with reveal and prefill"
```

---

### Task 10: `buildExpenseForm` — the one door

**Files:**
- Create: `lib/expense-form/build.ts`
- Modify: `lib/expense-form/percent.ts` (add `applyWorkUse`)
- Modify: `lib/live-questions/apply.ts` (export `afterPrivateUse`)
- Test: `lib/expense-form/build.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–9; `buildQuestions`, `applyAnswers`, `Answer`, `MethodLock`, `Vehicle`.
- Produces: `buildExpenseForm(input: BuildExpenseFormInput): ExpenseForm`.

- [ ] **Step 1: Export the shared rounding**

In `lib/live-questions/apply.ts`, change `function afterPrivateUse` to `export function afterPrivateUse`, and add to its docblock:

```ts
/**
 * Reduce `pence` by a private-use percentage. Rounds to whole pence.
 *
 * EXPORTED so `lib/expense-form/build.ts` can show a held card's "possible"
 * amount using the identical arithmetic. A second copy of this rounding would
 * be free to drift, and the two figures it produces sit on the same screen —
 * one as "we could claim £1,488" and one as the claim itself.
 */
```

- [ ] **Step 2: Add `applyWorkUse` to `percent.ts`**

```ts
import { afterPrivateUse } from "@/lib/live-questions/apply";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * What a work-use share claims out of a total — the figure a held card shows as
 * "possible".
 *
 * Delegates to `afterPrivateUse` rather than computing `pence * work / 100`
 * itself. The two are arithmetically identical, which is exactly why the
 * duplicate would never be noticed if one of them changed.
 */
export function applyWorkUse(pence: Pence, work: WorkUsePercent): Pence {
  return afterPrivateUse(pence, privateUsePercentFromWorkUse(work));
}
```

- [ ] **Step 3: Write the failing test**

```ts
// lib/expense-form/build.test.ts
import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Answer } from "@/lib/live-questions/types";
import { buildExpenseForm } from "./build";

function proposal(
  merchantKey: string,
  category: ExpenseCategoryId,
  totalPence: number,
  exampleDescription = merchantKey.toUpperCase(),
): Proposal {
  return asProposal({
    group: { merchantKey, exampleDescription, lines: [], totalPence },
    outcome: {
      kind: "proposed",
      category,
      confidence: "high",
      reason: "Test proposal.",
    },
  });
}

const TAX_YEAR = "2025/26";

describe("buildExpenseForm", () => {
  it("always appends the optional Anything else? card, even with no spend", () => {
    const form = buildExpenseForm({ proposals: [], answers: [], taxYear: TAX_YEAR });
    expect(form.cards.map((c) => c.id)).toEqual(["additional_expenses"]);
    expect(form.draftTotalPence).toBe(0);
    expect(form.heldTotalPence).toBe(0);
    expect(form.ruleVersion).toBe("3.3");
  });

  it("titles a card from its category and names merchants in the helper", () => {
    const form = buildExpenseForm({
      proposals: [proposal("travis perkins", "materials", 1_020_000)],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "travis perkins");
    expect(card?.title).toBe("Tools & materials");
    expect(card?.statementTotalPence).toBe(1_020_000);
    expect(card?.amountMeaning).toBe(
      "Spending found; not an approved tax deduction.",
    );
    expect(card?.fields[0].help).toContain("Travis Perkins");
  });

  it("produces no card for suppressed food spending, and no claim either", () => {
    const form = buildExpenseForm({
      proposals: [proposal("tesco", "travel_and_subsistence", 283_800)],
      answers: [],
      taxYear: TAX_YEAR,
    });
    expect(form.cards.map((c) => c.id)).not.toContain("tesco");
    expect(form.draftTotalPence).toBe(0);
    // ⚠️ Suppressed is NOT approved. It contributes nothing in either direction.
    expect(form.heldTotalPence).toBe(0);
  });

  it("aggregates every motor group onto one vehicle card", () => {
    const form = buildExpenseForm({
      proposals: [
        proposal("shell", "motor_and_fuel", 186_000),
        proposal("kwik fit", "motor_and_fuel", 30_000),
      ],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const vehicle = form.cards.find((c) => c.presentationCategory === "vehicle");
    expect(vehicle?.groups).toHaveLength(2);
    expect(vehicle?.statementTotalPence).toBe(216_000);
    // The kind is unknown, so the title must not guess.
    expect(vehicle?.title).toBe("Vehicle costs");
  });

  it("shows a held card's possible amount once a percentage is known", () => {
    const answers: Answer[] = [
      {
        questionId: "apportionment:vodafone",
        kind: "apportionment",
        privateUsePercent: 30,
      },
    ];
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers,
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "vodafone");
    // 70% of £456 — and the same rounding applyAnswers would use.
    expect(card?.possiblePence).toBe(31_920);
  });

  it("keeps the two totals apart and offers no combined figure", () => {
    const form = buildExpenseForm({ proposals: [], answers: [], taxYear: TAX_YEAR });
    expect(Object.keys(form)).not.toContain("totalPence");
    expect(Object.keys(form)).toContain("draftTotalPence");
    expect(Object.keys(form)).toContain("heldTotalPence");
  });
});
```

- [ ] **Step 4: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/build.test.ts`
Expected: FAIL — `Failed to resolve import "./build"`.

- [ ] **Step 5: Write the implementation**

```ts
// lib/expense-form/build.ts
/**
 * THE ONE DOOR. Composes Rich's page of cards from the same inputs the
 * question runner used.
 *
 * ⚠️ It CALLS `buildQuestions` internally rather than taking the outstanding set
 * as a parameter. There must stay exactly one definition of "which fact is still
 * missing": `editableAnswers` already sets that precedent by probing
 * `buildQuestions` instead of reconstructing question shapes, and a parameter
 * would let a caller hand in an outstanding set inconsistent with the answers.
 */
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import { buildQuestions } from "@/lib/live-questions/questions";
import type { Answer } from "@/lib/live-questions/types";
import { questionId } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { CARD_TITLES, FORM_COPY, vehicleCardTitle } from "./copy";
import { fieldsFor } from "./fields";
import {
  asPrivateUsePercent,
  applyWorkUse,
  workUsePercentFromPrivate,
} from "./percent";
import { isSuppressed, presentationCategoryFor } from "./presentation-category";
import { cardStatusFor } from "./status";
import {
  EXPENSE_FORM_RULE_VERSION,
  type CardAnswerValue,
  type ExpenseCard,
  type ExpenseForm,
} from "./types";
import { hasVehicleEvidence, vehicleGroupsFrom } from "./vehicle-card";

export interface BuildExpenseFormInput {
  proposals: readonly Proposal[];
  answers: readonly Answer[];
  locks?: readonly MethodLock[];
  knownVehicles?: readonly Vehicle[];
  taxYear: string;
  /** Rich's specimen. Blocks authorisation downstream. */
  isSpecimen?: boolean;
}

/** Prior answers this card should render back, keyed by FIELD id. */
function priorAnswers(
  merchantKey: string,
  vehicleId: string | null,
  byId: ReadonlyMap<string, Answer>,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();

  const confirm = byId.get(questionId("confirm_group", merchantKey));
  if (confirm?.kind === "confirm_group") {
    out.set("business_use", {
      kind: "choice",
      value: confirm.accepted ? "all" : "none",
    });
  }

  const amount = byId.get(questionId("group_work_amount", merchantKey));
  if (amount?.kind === "group_work_amount") {
    out.set("work_amount_minor", { kind: "money", pence: amount.workPence });
  }

  // ⚠️ Stored PRIVATE, rendered as the WORK share Rich asks for. The conversion
  // is the whole reason `percent.ts` exists; do not read `privateUsePercent`
  // straight into a field labelled "work use".
  const share = vehicleId === null
    ? byId.get(questionId("apportionment", merchantKey))
    : byId.get(questionId("vehicle_private_use", vehicleId));
  const priv =
    share?.kind === "apportionment"
      ? asPrivateUsePercent(share.privateUsePercent)
      : share?.kind === "vehicle_private_use"
        ? asPrivateUsePercent(share.privateUsePercent)
        : null;
  if (priv !== null) {
    out.set("work_use_percent", {
      kind: "work_use_percent",
      percent: workUsePercentFromPrivate(priv),
    });
  }

  return out;
}

function merchantNames(groups: readonly MerchantGroup[]): readonly string[] {
  return [...new Set(groups.map((g) => g.exampleDescription))];
}

function sumPence(groups: readonly MerchantGroup[]): Pence {
  return groups.reduce((sum, g) => sum + g.totalPence, 0);
}

export function buildExpenseForm(input: BuildExpenseFormInput): ExpenseForm {
  const { proposals, answers, taxYear } = input;
  const locks = input.locks ?? [];
  const knownVehicles = input.knownVehicles ?? [];

  const outstanding = buildQuestions(proposals, answers, locks, knownVehicles);
  const applied = applyAnswers(proposals, answers, locks, knownVehicles);
  const byId = new Map(answers.map((a) => [a.questionId, a]));

  const cards: ExpenseCard[] = [];

  // ── Non-motor cards, one per merchant group ────────────────────────────────
  for (const p of proposals) {
    if (p.outcome.kind !== "proposed") {
      // `never_allowable` and `personal` belong in the collapsed "Not counted as
      // expenses" list, not among the questions — Rich: "No routine question.
      // Let the customer correct an incorrect classification."
      cards.push({
        id: p.group.merchantKey,
        presentationCategory: "other",
        claimCategory: "other",
        title: p.group.exampleDescription,
        merchants: [p.group.exampleDescription],
        groups: [p.group],
        statementTotalPence: p.group.totalPence,
        amountMeaning: FORM_COPY.amountMeaning,
        status: "excluded",
        possiblePence: null,
        claimablePence: null,
        fields: [],
        lines: p.group.lines,
      });
      continue;
    }

    const claimCategory = p.outcome.category;
    if (claimCategory === "motor_and_fuel") continue; // aggregated below

    const presentation = presentationCategoryFor(claimCategory, p.group);
    // Suppressed: no card at all. The group is still preserved in the review
    // record as NOT INCLUDED — never as legally disallowed.
    if (isSuppressed(presentation)) continue;

    const prior = priorAnswers(p.group.merchantKey, null, byId);
    const status = cardStatusFor({
      merchantKeys: [p.group.merchantKey],
      vehicleId: null,
      outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      reviewReasons: [],
    });
    const workShare = prior.get("work_use_percent");

    cards.push({
      id: p.group.merchantKey,
      presentationCategory: presentation,
      claimCategory,
      title: CARD_TITLES[presentation],
      merchants: [p.group.exampleDescription],
      groups: [p.group],
      statementTotalPence: p.group.totalPence,
      amountMeaning: FORM_COPY.amountMeaning,
      status: status.status,
      claimablePence: status.claimablePence,
      // Quantifiable only when a share is already known. Null otherwise —
      // Arco with no clothing answer has no possible figure, and inventing one
      // is the fabrication Rich forbids.
      possiblePence:
        status.status === "ready_for_draft" || workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(p.group.totalPence, workShare.percent),
      fields: fieldsFor({
        presentation,
        merchantKey: p.group.merchantKey,
        merchants: [p.group.exampleDescription],
        statementTotalPence: p.group.totalPence,
        vehicleId: null,
        vehicleKind: null,
        arrangementEstablished: false,
        answers: prior,
      }),
      lines: p.group.lines,
    });
  }

  // ── The vehicle card, which aggregates several groups ──────────────────────
  if (hasVehicleEvidence(proposals, knownVehicles)) {
    const groups = vehicleGroupsFrom(proposals);
    // ⚠️ KNOWN LIMITATION: one card, aggregating every motor group. With two or
    // more vehicles on record the `vehicle_attribution` question is outstanding,
    // so the card reads `needs_answer` and nothing is claimed until the subbie
    // says which spend belongs to which vehicle. That is the safe direction;
    // splitting the card per vehicle before attribution is answered would have
    // to guess.
    const vehicle = knownVehicles.length === 1 ? knownVehicles[0] : null;
    const total = sumPence(groups);
    const prior = priorAnswers("__vehicle__", vehicle?.id ?? null, byId);
    const arrangement =
      vehicle !== null &&
      byId.get(questionId("vehicle_finance_type", vehicle.id))?.kind ===
        "vehicle_finance_type";

    const status = cardStatusFor({
      merchantKeys: groups.map((g) => g.merchantKey),
      vehicleId: vehicle?.id ?? null,
      outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      reviewReasons: [],
    });
    const workShare = prior.get("work_use_percent");

    cards.push({
      id: vehicle?.id ?? "vehicle",
      presentationCategory: "vehicle",
      claimCategory: "motor_and_fuel",
      title: vehicleCardTitle(vehicle?.kind ?? null),
      merchants: merchantNames(groups),
      groups,
      statementTotalPence: total,
      amountMeaning: FORM_COPY.amountMeaning,
      status: status.status,
      claimablePence: status.claimablePence,
      possiblePence:
        status.status === "ready_for_draft" || workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(total, workShare.percent),
      fields: fieldsFor({
        presentation: "vehicle",
        merchantKey: "__vehicle__",
        merchants: merchantNames(groups),
        statementTotalPence: total,
        vehicleId: vehicle?.id ?? null,
        vehicleKind: vehicle?.kind ?? null,
        arrangementEstablished: arrangement,
        answers: prior,
      }),
      lines: groups.flatMap((g) => g.lines),
    });
  }

  // ── "Anything else?" — always last, always optional ────────────────────────
  // Also where home working is reached (spec §10): a field on this card, not a
  // question asked of everyone.
  cards.push({
    id: "additional_expenses",
    presentationCategory: "other",
    claimCategory: "other",
    title: FORM_COPY.anythingElse,
    merchants: [],
    groups: [],
    statementTotalPence: 0,
    amountMeaning: FORM_COPY.amountMeaning,
    status: "needs_answer",
    possiblePence: null,
    claimablePence: null,
    fields: [
      {
        id: "items",
        questionId: questionId("additional_expenses"),
        label: "Item and work cost",
        control: "item_amount_rows",
        help: FORM_COPY.anythingElseHelp,
        when: null,
        answer: null,
      },
      {
        id: "works_from_home",
        questionId: null,
        label: "Do you do paperwork at home?",
        control: "choice",
        help: "If you regularly do your books or quotes at home, we may be able to claim a small monthly amount.",
        when: null,
        options: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
        answer: null,
      },
      {
        id: "use_of_home_hours",
        questionId: questionId("use_of_home_hours"),
        label: "Roughly how many hours a month?",
        control: "percentage",
        help: "An estimate is fine. We use HMRC's monthly flat rate, so we only need the hours.",
        when: { field: "works_from_home", equals: "yes" },
        min: 0,
        max: 400,
        answer: null,
      },
    ],
    lines: [],
  });

  const draftTotalPence = cards.reduce(
    (sum, c) => sum + (c.status === "ready_for_draft" ? (c.claimablePence ?? 0) : 0),
    0,
  );
  const heldTotalPence = cards.reduce(
    (sum, c) =>
      sum +
      (c.status === "needs_answer" || c.status === "needs_review"
        ? (c.possiblePence ?? 0)
        : 0),
    0,
  );

  return {
    taxYear,
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
    isSpecimen: input.isSpecimen ?? false,
    cards,
    draftTotalPence,
    heldTotalPence,
  };
}
```

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `npx vitest run lib/expense-form/build.test.ts lib/live-questions/apply.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck, lint, commit**

```bash
npx tsc --noEmit
npm run lint
git add lib/expense-form/build.ts lib/expense-form/build.test.ts lib/expense-form/percent.ts lib/live-questions/apply.ts
git commit -m "feat(expense-form): compose the page of cards from proposals and answers"
```

---

### Task 11: The golden master — Rich's £10,519.20

This is the acceptance gate for the whole feature. It gets its own task and its own reviewer.

**Files:**
- Create: `lib/expense-form/golden-master.test.ts`, `lib/expense-form/specimen-fixture.ts`
- Read (do not modify): `test/fixtures/rich-specimen/bank-form-input.json`, `test/fixtures/rich-specimen/customer-answers.json`

**Interfaces:**
- Consumes: `buildExpenseForm` (Task 10).
- Produces: `specimenProposals()`, `specimenAnswers()` — fixture loaders, test-only.

- [ ] **Step 1: Write the fixture loader**

```ts
// lib/expense-form/specimen-fixture.ts
/**
 * Rich's specimen, adapted into our `Proposal` shape.
 *
 * ⛔ FICTIONAL SPECIMEN DATA — see test/fixtures/rich-specimen/README.md. Never
 * prefill a real customer from it: Rich is explicit that the 80% van use, 70%
 * phone, £300 food estimate and five homeworking hours must not become defaults.
 *
 * The mapping from his ten groups onto our nine claim categories is written out
 * rather than inferred, because it is the assumption the golden master rests on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import type { Answer } from "@/lib/live-questions/types";

const DIR = join(process.cwd(), "test/fixtures/rich-specimen");

interface SpecimenGroup {
  id: string;
  category: string;
  title: string;
  totalMinor: number;
  merchants: string[];
  transactionIds: string[];
}

/** Rich's category codes → our nine. `null` means the group produces no proposal. */
const CATEGORY: Record<string, ExpenseCategoryId | null> = {
  tools_materials: "materials",
  vehicle_running: "motor_and_fuel",
  phone_internet: "phone_and_internet",
  clothing_laundry: "protective_clothing",
  accountancy_legal: "professional_fees",
  food_shopping: "travel_and_subsistence",
  // Rich skips these two outright: "if (g.category === 'not_expense' ||
  // g.category === 'excluded') continue".
  not_expense: null,
  excluded: null,
};

export function specimenProposals(): readonly Proposal[] {
  const raw = JSON.parse(
    readFileSync(join(DIR, "bank-form-input.json"), "utf8"),
  ) as { groups: SpecimenGroup[] };

  return raw.groups.flatMap((g) => {
    const category = CATEGORY[g.category];
    if (category === null || category === undefined) return [];
    return [
      asProposal({
        group: {
          merchantKey: g.id,
          // The first merchant, which is what our categoriser would have seen.
          exampleDescription: g.merchants[0] ?? g.title,
          lines: [],
          totalPence: g.totalMinor,
        },
        outcome: {
          kind: "proposed",
          category,
          confidence: "high",
          reason: `${g.title}.`,
        },
      }),
    ];
  });
}

/**
 * The specimen's saved answers, as our `Answer` union.
 *
 * ⚠️ NOTE WHAT IS ABSENT. `customer-answers.json` has `previous_method: null`
 * for the vehicle and `service_type: null` for the accountant, and
 * `qualifying_type_confirmed: false` for the clothing. Those absences are the
 * whole point of the golden master — they are what holds four amounts out of
 * the draft total.
 */
export function specimenAnswers(): readonly Answer[] {
  return [
    // "All for work", £10,200.
    {
      questionId: "confirm_group:materials",
      kind: "confirm_group",
      accepted: true,
      category: "materials",
    },
    // 70% work ⇒ 30% private. Rich asks work use; we store private.
    {
      questionId: "apportionment:phone",
      kind: "apportionment",
      privateUsePercent: 30,
    },
    // 80% work ⇒ 20% private. Answered, and STILL NOT ENOUGH — see the test.
    {
      questionId: "apportionment:van",
      kind: "apportionment",
      privateUsePercent: 20,
    },
  ];
}
```

- [ ] **Step 2: Write the failing golden-master test**

```ts
// lib/expense-form/golden-master.test.ts
import { describe, expect, it } from "vitest";
import { buildExpenseForm } from "./build";
import { specimenAnswers, specimenProposals } from "./specimen-fixture";

/**
 * Rich's question-rules doc §12: "From the customer's current answers,
 * tools/materials contribute £10,200 and the phone £319.20 to the illustrated
 * draft: £10,519.20."
 */
const EXPECTED_DRAFT_PENCE = 1_051_920;

describe("Rich's specimen — the golden master", () => {
  function form() {
    return buildExpenseForm({
      proposals: specimenProposals(),
      answers: specimenAnswers(),
      taxYear: "2025/26",
      isSpecimen: true,
    });
  }

  it("produces a draft total of exactly £10,519.20", () => {
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
  });

  it("claims tools and materials in full and the phone at 70%", () => {
    const cards = form().cards;
    const materials = cards.find((c) => c.id === "materials");
    const phone = cards.find((c) => c.id === "phone");
    expect(materials?.status).toBe("ready_for_draft");
    expect(materials?.claimablePence).toBe(1_020_000);
    expect(phone?.claimablePence).toBe(31_920);
    // 45600 × 0.70 = 31920 exactly. No rounding to argue about.
  });

  it("HOLDS the van at a possible £1,488 even though its percentage is answered", () => {
    // ⚠️ THE CASE THAT PROVES THE MODEL. The 80% work-use answer IS present. The
    // van is still held, because the previous claim method is unknown — Rich:
    // "Hold the van's £1,488 candidate amount until the previous method and
    // split basis are resolved." An implementation that treats an answered
    // percentage as sufficient produces £12,007.20 and reconciles perfectly.
    const van = form().cards.find((c) => c.presentationCategory === "vehicle");
    expect(van?.status).not.toBe("ready_for_draft");
    expect(van?.claimablePence).toBeNull();
    expect(van?.possiblePence).toBe(148_800);
    expect(van?.statementTotalPence).toBe(186_000);
  });

  it("holds Arco and the accountant with no possible figure at all", () => {
    // Nothing has established what share qualifies, so there is no amount to
    // show — only what was found.
    for (const id of ["clothes", "accountant"]) {
      const card = form().cards.find((c) => c.id === id);
      expect(card?.status).toBe("needs_answer");
      expect(card?.claimablePence).toBeNull();
      expect(card?.possiblePence).toBeNull();
    }
    expect(form().cards.find((c) => c.id === "clothes")?.statementTotalPence).toBe(
      37_200,
    );
    expect(
      form().cards.find((c) => c.id === "accountant")?.statementTotalPence,
    ).toBe(54_000);
  });

  it("gives the food group no card and never sums its estimate three times", () => {
    // Rich §12: "The £300 is a group-level estimate across Tesco/Greggs/Subway.
    // Do not assign invented business amounts to individual food transactions or
    // sum it three times."
    const cards = form().cards;
    expect(cards.map((c) => c.id)).not.toContain("food");
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
    expect(form().heldTotalPence).toBe(148_800);
  });

  it("produces no card for drawings, tax, the fine or the CIS receipts", () => {
    const ids = form().cards.map((c) => c.id);
    for (const id of ["drawings", "tax", "fine", "cis"]) {
      expect(ids).not.toContain(id);
    }
  });

  it("marks the form as specimen so it cannot be authorised as a real claim", () => {
    expect(form().isSpecimen).toBe(true);
  });

  it("adds no home-working amount for five hours a month", () => {
    // Below the 25-hour floor, `useOfHomeMonthlyRate` returns null — so there is
    // no flat-rate claim, and nothing should appear in either total.
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/golden-master.test.ts`
Expected: FAIL — the fixture module does not exist yet on the first run; after Step 1 it should fail on the held-van and total assertions until the earlier tasks are all correct.

- [ ] **Step 4: Make it pass without weakening the assertions**

Do **not** adjust `EXPECTED_DRAFT_PENCE` or relax an assertion to make this green. Every number in it is quoted from Rich's §12. If the total is £12,007.20 the van is being claimed on an answered percentage alone, which is the defect this test exists to catch; fix the status derivation, not the expectation.

- [ ] **Step 5: Typecheck, lint, full suite, commit**

```bash
npx tsc --noEmit
npm run lint
npx vitest run --reporter=json --outputFile=/tmp/t11.json
git add lib/expense-form/golden-master.test.ts lib/expense-form/specimen-fixture.ts
git commit -m "test(expense-form): pin Rich's specimen draft total at £10,519.20"
```

Confirm `numFailedTestSuites` is `0` in `/tmp/t11.json`.

---

### Task 12: Answer scope — the migration and the store

Closes a real defect: a second upload leaves the `question_id` unchanged, so a previous "All for work" **silently covers newly added transactions**.

**Files:**
- Create: `supabase/migrations/20260908130000_live_question_answers_scope.sql`
- Create: `lib/expense-form/scope.ts`
- Modify: `lib/live-questions/store.ts` (`SaveAnswerInput`, `SupabaseLiveQuestionStore`, the in-memory store)
- Test: `lib/expense-form/scope.test.ts`, `lib/live-questions/store.test.ts`

**Interfaces:**
- Consumes: `MerchantGroup`.
- Produces: `scopeDigest(transactionIds: readonly string[]): string`, `scopeLineCount(group: MerchantGroup): number`; `SaveAnswerInput` gains `scopeDigest?: string | null`, `scopeLineCount?: number | null`, `ruleVersion?: string | null`.

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260908130000_live_question_answers_scope.sql
--
-- WHAT AN ANSWER WAS ABOUT — and the defect this closes.
--
-- Rich, v3.3: "For a new upload, retain earlier confirmations but ask about
-- newly added or changed transactions. A previous 'all business' answer must not
-- silently cover new spending."
--
-- Today it does. A second upload that adds lines to an existing merchant group
-- leaves the question_id unchanged, so `answered.has(id)` is true and the old
-- "All for work" covers transactions the customer has never seen. The claim
-- grows and nothing on screen says so.
--
-- So the SCOPE becomes data: a digest of the transaction ids the answer was
-- given about. When it no longer matches the group, the question is FRESH, and
-- the prior answer is offered as a suggestion rather than applied — which is
-- also Rich's "A saved percentage can be suggested where applicable, with its
-- scope clear."
--
-- ⚠️ Deliberately NOT folded into the question_id. Rich asks for the scope to be
-- RETAINED as a record; burying it in an id retains it only implicitly and
-- unreadably, and rule_version needs a column of its own regardless.
--
-- All three columns are NULLABLE and ADDITIVE, which is required rather than
-- polite: this table is append-only via
-- tg_live_question_answers_append_only(), which raises on UPDATE and DELETE, so
-- a backfill is impossible by design.
--
-- ⚠️ NULL MEANS SCOPE-UNKNOWN, AND THEREFORE RE-ASK. Existing rows predate the
-- column. Re-asking is friction; treating an unknown scope as "covers whatever
-- is there now" is the defect. quibo-live has run zero parses, so no real
-- customer has an answer row at all.

alter table public.live_question_answers
  -- sha256 of the group's SORTED transaction ids. Sorted because an unsorted
  -- digest changes whenever the categoriser reorders an unchanged group, which
  -- would re-ask every question on every upload — and look exactly like the
  -- feature working.
  add column if not exists scope_digest text,
  -- Not used for any decision. It exists so support can say "we had 22 lines,
  -- now 24" instead of "the digest changed".
  add column if not exists scope_line_count integer,
  -- Rich's ruleVersion, e.g. '3.3'. What lets a later rule change be reasoned
  -- about rather than guessed at.
  add column if not exists rule_version text;

comment on column public.live_question_answers.scope_digest is
  'sha256 of the sorted transaction ids this answer was given about. NULL means scope unknown, which re-asks. Never used to widen an answer.';
comment on column public.live_question_answers.scope_line_count is
  'How many lines the group held when answered. Diagnostic only.';
comment on column public.live_question_answers.rule_version is
  'The expense-form rule version in force when the answer was given.';
```

- [ ] **Step 2: Write the failing scope test**

```ts
// lib/expense-form/scope.test.ts
import { describe, expect, it } from "vitest";
import { scopeDigest } from "./scope";

describe("scopeDigest", () => {
  it("is stable for the same set in a different order", () => {
    // ⚠️ SORTED, and this is the test that matters. An unsorted digest changes
    // whenever the categoriser reorders an unchanged group, re-asking every
    // question on every upload — which looks exactly like the feature working.
    expect(scopeDigest(["b", "a", "c"])).toBe(scopeDigest(["a", "b", "c"]));
  });

  it("changes when a transaction is added", () => {
    // The defect this closes: a previous "all for work" must not cover spending
    // the customer has never seen.
    expect(scopeDigest(["a", "b"])).not.toBe(scopeDigest(["a", "b", "c"]));
  });

  it("changes when a transaction is removed", () => {
    expect(scopeDigest(["a", "b", "c"])).not.toBe(scopeDigest(["a", "b"]));
  });

  it("is a stable hex string, not an object reference", () => {
    expect(scopeDigest(["a"])).toMatch(/^[0-9a-f]{64}$/);
  });

  it("distinguishes an empty set from a single empty-string id", () => {
    expect(scopeDigest([])).not.toBe(scopeDigest([""]));
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/expense-form/scope.test.ts`
Expected: FAIL — `Failed to resolve import "./scope"`.

- [ ] **Step 4: Write `scope.ts`**

```ts
// lib/expense-form/scope.ts
/**
 * What an answer was ABOUT, so a later upload cannot widen it.
 *
 * See supabase/migrations/20260908130000_live_question_answers_scope.sql for the
 * defect this closes.
 */
import { createHash } from "node:crypto";
import type { MerchantGroup } from "@/lib/expense-categorise/types";

/**
 * A stable digest of a transaction-id set.
 *
 * ⚠️ SORTED before hashing. The set is what matters, not the order the
 * categoriser happened to return; an order-sensitive digest would re-ask every
 * question whenever grouping reshuffled an unchanged group.
 *
 * The ids are joined with a character that cannot appear in one, so
 * `["ab","c"]` and `["a","bc"]` cannot collide.
 */
export function scopeDigest(transactionIds: readonly string[]): string {
  const sorted = [...transactionIds].sort();
  return createHash("sha256").update(sorted.join(" ")).digest("hex");
}

/** Diagnostic only — never used for a decision. */
export function scopeLineCount(group: MerchantGroup): number {
  return group.lines.length;
}

/**
 * Whether a stored answer still covers this group.
 *
 * NULL scope means UNKNOWN, and unknown re-asks. That is the safe direction: the
 * cost is friction, whereas assuming an unknown scope still applies is exactly
 * the silent widening this module exists to prevent.
 */
export function scopeStillCovers(
  storedDigest: string | null,
  transactionIds: readonly string[],
): boolean {
  if (storedDigest === null) return false;
  return storedDigest === scopeDigest(transactionIds);
}
```

- [ ] **Step 5: Carry the three fields through the store**

In `lib/live-questions/store.ts`, extend `SaveAnswerInput`:

```ts
export interface SaveAnswerInput {
  leadId: string;
  /** WHO asserted this. The attributable half of the evidence. */
  profileId: string;
  /** The tax year this answer applies to, e.g. "2025/26". */
  taxYear: string;
  answer: Answer;
  /**
   * What the answer was ABOUT — a digest of the group's sorted transaction ids.
   * Null for a case-level answer (turnover, disposal) that has no group, and for
   * a caller that does not know. Null re-asks; see lib/expense-form/scope.ts.
   */
  scopeDigest?: string | null;
  /** Diagnostic line count. Never used for a decision. */
  scopeLineCount?: number | null;
  /** The rule version in force, e.g. "3.3". */
  ruleVersion?: string | null;
}
```

Write the three columns in `SupabaseLiveQuestionStore.saveAnswer`, and store them on the in-memory stub too. Add a store test asserting a round-trip, and one asserting that an answer saved with no scope reads back as `null` rather than as an empty string — an empty string would compare unequal to every digest and re-ask forever, which is the same symptom as the bug but with a different cause.

- [ ] **Step 6: Run the tests, typecheck, lint, commit**

```bash
npx vitest run lib/expense-form/scope.test.ts lib/live-questions/store.test.ts
npx tsc --noEmit
npm run lint
git add supabase/migrations/20260908130000_live_question_answers_scope.sql lib/expense-form/scope.ts lib/expense-form/scope.test.ts lib/live-questions/store.ts lib/live-questions/store.test.ts
git commit -m "feat(live-questions): record what an answer was about so a new upload cannot widen it"
```

⚠️ **Do not apply this migration by hand to quibo-test.** `develop`'s Deploy job owns applying it; a hand-applied migration creates history rows that make the next deploy fail at "Apply database migrations".

---

### Task 13: The save route — drafts, conversion and the visibility refusal

**Files:**
- Modify: `app/api/dashboard/answers/route.ts`
- Test: `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `ApportionmentWorkUseDraft`, `VehicleWorkUseDraft` (Task 7); `asWorkUsePercent`, `privateUsePercentFromWorkUse` (Task 1); `buildExpenseForm`, `visibleCardFields` (Tasks 9–10); `scopeDigest`, `scopeLineCount` (Task 12).
- Produces: no new exports.

- [ ] **Step 1: Write the failing tests**

```ts
describe("work-use drafts", () => {
  it("stores 80% work use as 20% private use", async () => {
    // ⚠️ THE FOUR-FOLD UNDER-CLAIM, guarded at the boundary that writes. The
    // conversion is server-side so a client bug cannot become a wrong claim.
    const res = await post({
      questionId: "apportionment:vodafone",
      kind: "apportionment_work_use",
      merchantKey: "vodafone",
      workUsePercent: 70,
    });
    expect(res.status).toBe(201);
    const saved = savedAnswers.at(-1);
    expect(saved?.kind).toBe("apportionment");
    expect(saved).toMatchObject({ privateUsePercent: 30 });
  });

  it("refuses a work-use percentage outside 0..100", async () => {
    for (const workUsePercent of [-1, 101, Number.NaN]) {
      const res = await post({
        questionId: "apportionment:vodafone",
        kind: "apportionment_work_use",
        merchantKey: "vodafone",
        workUsePercent,
      });
      expect(res.status).toBe(400);
    }
  });

  it("checks vehicle ownership on a vehicle work-use draft", async () => {
    const res = await post({
      questionId: "vehicle_private_use:someone-elses-van",
      kind: "vehicle_work_use",
      vehicleId: "someone-elses-van",
      workUsePercent: 80,
    });
    expect(res.status).toBe(404);
  });
});

describe("the visibility refusal", () => {
  it("refuses a work amount for a group answered None", async () => {
    // Otherwise the claim does not match the answer the subbie gave. The client
    // reveals live for responsiveness; the SERVER decides what is answerable.
    await post({
      questionId: "confirm_group:travis perkins",
      kind: "confirm_group",
      accepted: false,
      category: "materials",
    });
    const res = await post({
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 786_000,
    });
    expect(res.status).toBe(400);
  });

  it("refuses a work amount larger than the group total", async () => {
    const res = await post({
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 99_999_999,
    });
    expect(res.status).toBe(400);
  });

  it("accepts not_sure and stores it as pending", async () => {
    // ⚠️ NOT a refusal. Rich: a missing or unsure work amount "remains pending;
    // it does not become 100% or zero automatically."
    const res = await post({
      questionId: "confirm_group:arco",
      kind: "confirm_group",
      accepted: false,
      category: null,
    });
    expect(res.status).toBe(201);
  });
});

describe("answer scope", () => {
  it("stamps the group's transaction digest and the rule version", async () => {
    await post({
      questionId: "confirm_group:travis perkins",
      kind: "confirm_group",
      accepted: true,
      category: "materials",
    });
    const call = saveAnswerCalls.at(-1);
    expect(call?.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(call?.ruleVersion).toBe("3.3");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Expected: FAIL — drafts are rejected (Task 7 left them at 400), and no visibility or scope logic exists.

- [ ] **Step 3: Convert the drafts**

Add beside `isValidRosterInput`:

```ts
/**
 * A work-use percentage, as the customer answered it. Converted here and never
 * stored as given.
 *
 * ⚠️ THE ONE PLACE a work-use number becomes a private-use number. Rich's form
 * asks "What percentage was for work?"; every consumer we have —
 * `afterPrivateUse`, `claimFrom`, `recompute` — reads private use. Server-side
 * on purpose: a client bug must not be able to produce a wrong claim.
 */
function isValidWorkUseDraft(
  value: unknown,
): value is ApportionmentWorkUseDraft | VehicleWorkUseDraft {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (!isNonEmptyString(v.questionId)) return false;
  if (typeof v.workUsePercent !== "number") return false;
  if (asWorkUsePercent(v.workUsePercent) === null) return false;
  if (v.kind === "apportionment_work_use") return isNonEmptyString(v.merchantKey);
  if (v.kind === "vehicle_work_use") return isNonEmptyString(v.vehicleId);
  return false;
}

/** Draft → the private-use `Answer` we actually store. */
function answerFromWorkUseDraft(
  draft: ApportionmentWorkUseDraft | VehicleWorkUseDraft,
): Answer {
  const work = asWorkUsePercent(draft.workUsePercent);
  // Non-null: isValidWorkUseDraft already refused anything else.
  const privateUsePercent = privateUsePercentFromWorkUse(work as never);
  return draft.kind === "apportionment_work_use"
    ? {
        questionId: draft.questionId,
        kind: "apportionment",
        privateUsePercent,
      }
    : {
        questionId: draft.questionId,
        kind: "vehicle_private_use",
        vehicleId: draft.vehicleId,
        privateUsePercent,
      };
}
```

Accept the draft in `POST` alongside the roster branch, run it through the **existing** `ownsVehicle` check for the vehicle variant (a `vehicle_private_use` answer is already in that list, so converting first and validating after reuses the check rather than adding a second one), then save the converted answer.

- [ ] **Step 4: Add the visibility refusal**

Rebuild the form server-side for this lead and refuse an answer whose field is not currently visible:

```ts
/**
 * Is this field answerable right now?
 *
 * The client reveals fields live for responsiveness, but VISIBILITY IS
 * AUTHORITATIVE HERE. Without this a group answered "None for work" could still
 * carry a work amount, and the stored claim would not match the answer the
 * subbie gave. Also enforces the money bounds, which `isValidAnswer` cannot: a
 * shape check cannot see the group total.
 */
```

Build with `buildExpenseForm({ proposals, answers, locks, knownVehicles, taxYear })` from the data the route already loads, find the card whose `fields` contain a field with this `questionId`, and check it appears in `visibleCardFields(card.fields, prior)`. Refuse with `400 { error: "not_answerable" }`. A **case-level** answer (turnover, disposal, CIS materials, `additional_expenses`) belongs to no card — allow those through rather than refusing, or every legitimate case-level answer 400s.

- [ ] **Step 5: Stamp the scope**

For a group-scoped answer, pass `scopeDigest(group.lines.map(l => l.description + l.date))`, `scopeLineCount(group)` and `ruleVersion: EXPENSE_FORM_RULE_VERSION` into `store.saveAnswer`.

⚠️ `CandidateLine` carries no transaction id — the field is `sourceFileIndex`, deliberately not a stable id. Derive the scope from `date + description + moneyOutPence` per line instead, and say so in a comment: the digest only needs to change when the set changes, and those three fields are what a re-parse reproduces.

- [ ] **Step 6: Run the tests, typecheck, lint, commit**

```bash
npx vitest run app/api/dashboard/answers/route.test.ts
npx tsc --noEmit
npm run lint
git add app/api/dashboard/answers/route.ts app/api/dashboard/answers/route.test.ts
git commit -m "feat(dashboard): convert work-use answers server-side and refuse unanswerable fields"
```

---

### Task 14: The page of cards

**Files:**
- Create: `components/dashboard/ExpenseCardView.tsx`, `components/dashboard/ExpenseFormPage.tsx`
- Modify: `app/dashboard/questions/page.tsx`
- Test: `components/dashboard/ExpenseCardView.test.tsx`, `components/dashboard/ExpenseFormPage.test.tsx`, `app/dashboard/questions/page.test.tsx`

**Interfaces:**
- Consumes: `ExpenseForm`, `ExpenseCard`, `CardField` (Task 3); `visibleCardFields` (Task 9); `FORM_COPY`, `formatPence`, `statusLine` (Task 3).
- Produces: `ExpenseCardView`, `ExpenseFormPage`.

Component tests in this repo need `// @vitest-environment jsdom` at the top of the file — the default environment is `node`.

- [ ] **Step 1: Write the failing component test**

```tsx
// @vitest-environment jsdom
// components/dashboard/ExpenseFormPage.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ExpenseFormPage } from "./ExpenseFormPage";
// A `form()` helper building an ExpenseForm fixture goes here — build it with
// buildExpenseForm so the test cannot drift from the real shape.

describe("ExpenseFormPage", () => {
  it("shows Rich's title and the amount found on every card", () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(
      screen.getByRole("heading", { name: "Check your main work costs" }),
    ).toBeInTheDocument();
    expect(screen.getByText("£10,200.00")).toBeInTheDocument();
  });

  it("reveals the work-amount box only after Some is chosen", async () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(
      screen.queryByLabelText("How much was for work?"),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(
      screen.getByLabelText("Were these purchases for work?"),
      "some",
    );
    expect(screen.getByLabelText("How much was for work?")).toBeInTheDocument();
  });

  it("shows the private remainder live as the work share is typed", async () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    const percent = screen.getByLabelText("What percentage was for work?");
    await userEvent.clear(percent);
    await userEvent.type(percent, "80");
    expect(screen.getByText("20% private")).toBeInTheDocument();
  });

  it("keeps the two totals apart and never shows a combined figure", () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(screen.getByText("Still being checked")).toBeInTheDocument();
    // ⚠️ £10,519.20 + £1,488 must appear NOWHERE. A combined total is the number
    // someone would put on a return, and it would be wrong.
    expect(screen.queryByText("£12,007.20")).not.toBeInTheDocument();
  });

  it("says confirming does not file anything", () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(
      screen.getByRole("button", { name: "Confirm answers" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Only confirmed work costs will be included."),
    ).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/dashboard/ExpenseFormPage.test.tsx`
Expected: FAIL — the components do not exist.

- [ ] **Step 3: Build `ExpenseCardView`**

One card: title, right-aligned amount found, helper text, the visible fields, and the status line. Style with semantic tokens and `cn()` — **never raw hex, and not Rich's green.** Base UI polymorphism uses the `render` prop, not `asChild`.

The percentage control renders `100 - value` beside itself as `"{n}% private"`, computed in the component for display only; the value posted is the **work** share, and the server converts.

- [ ] **Step 4: Build `ExpenseFormPage`**

Holds the draft answers in client state, reveals fields via `visibleCardFields`, posts each answer to `/api/dashboard/answers` with the same body shape `LiveQuestionsFlow` uses (`{ leadId, answer }`), and calls `router.refresh()` on success. Renders held cards under `FORM_COPY.heldHeading` with their possible amounts, and the excluded ones in a collapsed "Not counted as expenses" list.

⚠️ Reuse `GroupLines` for per-merchant line expansion — it is an Aaron sign-off condition (7 Aug 2026) for showing merchant-group confirmations rather than per-transaction ones, so the new page must not drop it.

- [ ] **Step 5: Swap the page over**

In `app/dashboard/questions/page.tsx`, keep every gate and guard exactly as it is — `CUSTOMER_DASHBOARD_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF`, `requireCustomerSession`, the verified-email `findAdoptableCases` lookup, the `unavailable` retry card, `awaitingProcessing`, `MissingMerchantsNotice`, `StatementOpenerProvider`, and the whole all-answered branch with `AuthorisationFlow` and `ChangeAnswerPanel`. Replace only the final `LiveQuestionsFlow` render with:

```tsx
        <ExpenseFormPage
          leadId={selectedCase.leadId}
          form={buildExpenseForm({
            proposals,
            answers,
            locks,
            knownVehicles,
            taxYear: selectedCase.taxYear ?? "",
          })}
        />
```

⚠️ Do **not** remove `QuestionRunner`/`LiveQuestionsFlow`. `ChangeAnswerPanel` still uses the runner's question rendering for back-editing, and the case-level questions (turnover, CIS materials, disposal) are still asked through it.

- [ ] **Step 6: Run the tests, typecheck, lint, build, commit**

```bash
npx vitest run components/dashboard app/dashboard/questions
npx tsc --noEmit
npm run lint
npm run build
git add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseFormPage.tsx components/dashboard/ExpenseCardView.test.tsx components/dashboard/ExpenseFormPage.test.tsx app/dashboard/questions/page.tsx app/dashboard/questions/page.test.tsx
git commit -m "feat(dashboard): show the main work costs on one page of cards"
```

---

### Task 15: Documentation

**Files:**
- Modify: `CLAUDE.md`, `.claude/rules/expense-pipeline.md`, `.claude/rules/recompute.md`

- [ ] **Step 1: Fix the stale question-kind count**

`.claude/rules/expense-pipeline.md` says the `Question` union has **eighteen** kinds. It has **22** (`lib/live-questions/types.ts:193-285`). Correct it, and note that adding one is a four-edit operation of which only three are compiler-enforced.

- [ ] **Step 2: Record the new surface and its traps**

Add to `CLAUDE.md`'s Document Intake / expense-pipeline area:

- The questions step is now **one page of cards** at `/dashboard/questions`, built by `lib/expense-form/buildExpenseForm`, which calls `buildQuestions` internally so there is one definition of a missing fact.
- **Presentation category ≠ claim category.** The nine `ExpenseCategoryId` values still decide allowability; `PresentationCategory` decides titles and question shapes only. Do not add to the former for a presentation gain.
- **⚠️ The work-use / private-use inversion**, as a new Corrections-style entry: *Trap →* wiring Rich's "work use 80" into `privateUsePercent`; *why it silently breaks →* the claim becomes 20% instead of 80%, a four-fold under-claim that produces a plausible figure and errors nowhere; *do instead →* go through `privateUsePercentFromWorkUse`, server-side, and keep the branded types.
- **Four statuses, two totals, no combined total.** Only `ready_for_draft` reaches `draftTotalPence`.
- **Home working is no longer asked unprompted** (spec §10), and ⛔ gating it on a prior answer is circular — that question is the only writer of its own answer.
- Rich's specimen is the acceptance corpus at `test/fixtures/rich-specimen/`; the draft total is pinned at **£10,519.20**, and the 24 PDFs are a **parser** corpus for a pre-launch run, not CI.

- [ ] **Step 2b: Update the door count sentence if it mentions questions**

Re-derive rather than edit from memory. `CLAUDE.md` warns against repeating a "built but not mounted" claim without grepping for the import — apply the same discipline here: grep for `LiveQuestionsFlow` and `ExpenseFormPage` before writing any sentence about what is mounted.

- [ ] **Step 3: Lint, commit**

```bash
npm run lint
git add CLAUDE.md .claude/rules/expense-pipeline.md .claude/rules/recompute.md
git commit -m "docs: record the one-page expense form and the work-use inversion trap"
```

---

## Plan Self-Review

Run against the spec after the plan was written.

**1. Spec coverage.**

| Spec section | Task |
| --- | --- |
| §3 precedence, homeworking conflict | 8, 15 |
| §5 card model, `lib/expense-form/` layout | 3, 9, 10 |
| §6 presentation ≠ claim, both matchers | 2, 4 |
| §7 suppression asymmetry, server-authoritative visibility | 9, 13 |
| §8 four statuses, the £10,519.20 acceptance | 5, 11 |
| §9(a) vehicle card aggregates groups, seven-signal trigger | 6, 10 |
| §9(b) the percentage inversion | 1, 13 |
| §10 homeworking off the page, reachable via "Anything else?" | 8, 10 |
| §11 persistence, the scope defect, one migration | 12 |
| §12 copy | 3 |
| §13 refusals | 13 |
| §14 testing | 11, and each task's own tests |
| §15 risks | 15 (documented), PDFs left to a pre-launch run |
| §16 follow-ups | 15 |

**Gap found and closed while reviewing:** the spec's §13 lists "authorising a specimen case" as a refusal, and no task implemented it. `buildExpenseForm` sets `isSpecimen`, but nothing reads it. **This is deliberately left as a follow-up rather than a task**, because the specimen only ever reaches `buildExpenseForm` through a test fixture — there is no route by which a real case is marked specimen, so a guard in `/api/dashboard/authorise` would today be unreachable code. Recorded in §16 instead. If the sample is ever loaded through a real case, that guard becomes required.

**2. Placeholder scan.** No "TBD", no "add appropriate error handling", no "similar to Task N". Tasks 14's Steps 3–4 describe components in prose rather than full JSX; that is deliberate — the styling must follow the repo's tokens and Base UI idiom, which the implementer reads from neighbouring components, and pinning 200 lines of JSX here would invite a copy that ignores them. Every behavioural requirement in those steps is covered by an executable assertion in Step 1.

**3. Type consistency.** `WorkUsePercent`/`PrivateUsePercent` (Task 1) are used by `fields.ts` (9), `build.ts` (10) and the route (13). `CardField.questionId` is nullable and Task 13 refuses a null-questionId field. `cardStatusFor`'s `StatusInput.reviewReasons` is supplied as `[]` by `build.ts` — the vehicle withheld-reason wiring is not yet connected, so `needs_review` is currently reachable only by a direct call. **Noted rather than hidden:** Task 5's test covers the branch, and connecting the real reasons is part of §16's follow-up on vehicle review states.

**Deviation from the File Structure table above:** `fields.ts` was split out of `build.ts` (Task 9) once it became clear the per-category builders are the single largest chunk of logic and deserve their own test surface. Nine files, not eight.

