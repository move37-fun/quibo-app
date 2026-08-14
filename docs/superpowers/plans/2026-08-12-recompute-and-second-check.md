# Recompute and Auto Second-Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a customer's confirmed claims into the corrected SA103S box figures they can authorise, with a deterministic, gated second-check that routes anything aggressive back into the questions rather than adjusting a figure itself.

**Architecture:** A new pure library `lib/recompute/` accepts `ConfirmedClaim[]` (from `applyAnswers`) plus the case-level answers and the reconciled CIS turnover, and returns the SA103S boxes via the existing `computeSa103sBoxes` — never a second copy of the box arithmetic. It **refuses** rather than approximates: an unsupported tax year or a missing turnover returns a refusal, not a figure. The second-check is rule-based config behind its own closed sign-off gate, with the arithmetic split from the gate so it can be asserted while the gate is shut. The authorisation view renders the box 20 total, drills to every payment behind it, and shows each payment's classification.

**Tech Stack:** TypeScript (strict), Vitest, React 19 / Next 16 App Router, Tailwind v4, shadcn `base-nova` on Base UI.

## Global Constraints

- **Spelling: British English** in all prose, comments, copy and our own identifiers (`categorise`, `normalise`, `behaviour`, `licence` noun). Never respell an external name.
- **`lib/recompute/` is pure** — no network, no secrets, no `server-only`, no `Date.now()`, no `Math.random()`. Deterministic, framework-agnostic, importable from server and client.
- **Never invent an authoritative tax figure.** Every number comes from `config/`. A new regulated figure goes behind its own gate, defaulting closed.
- **The trade-average expense % must never feed a return** (Aaron's overriding rule). Recompute works from confirmed claims only — there is no default-to-average path.
- **Reuse `computeSa103sBoxes`** from `config/hmrc-boxes.ts` for all box arithmetic. A second copy of `box 21 = box 9 − box 20` would drift from the one the PDF filler uses.
- **Withhold rather than guess.** A component we hold no signed-off figure for returns `null` (a withholding), never `0` (an assertion the claim is nil).
- **Never tell a producing model the verifying rule** — no model is added in this plan; if one is added later it must not be told the check thresholds.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **Branch off `develop`**, never commit to `develop`/`main`.

## Prerequisites and Deliberate Scope Limits

**This plan does not depend on the categorise transport being built.** `lib/recompute/` consumes `ConfirmedClaim[]`, which `applyAnswers` already produces and which is fully testable from fixtures. But note the ordering argument in the design (§1): until `docs/superpowers/plans/2026-08-11-categorise-wiring.md` is implemented, `app/dashboard/questions/page.tsx:76` still calls `buildQuestions([], …)`, so in a live environment the only confirmed claims a real customer can produce are none, and the authorisation view can only be exercised against fixtures. Build order remains: categorise wiring → this plan.

**Out of scope, deliberately:**

- **No model-written explanations.** Design §6.3 proposes the model writes the explanation for a check that already fired. That would be a **third** Anthropic transport after parse and categorise — a new irreversible disclosure needing its own gate, audit trail and sub-processor entry. v1 ships deterministic explanation strings; the model-written variant is its own task.
- **No new `QuestionKind`.** Second-check flags are surfaced and block authorisation, but re-asking via a new question kind changes the signed-off question set and needs its own sign-off.
- **No submission, no bank feed, no backup pack.**
- **Thresholds are provisional.** Aaron has not set them (design §7.2), which is exactly why `SECOND_CHECK_SIGNED_OFF` is `false`.

## Open Questions Resolved In This Plan (flag to Aaron/Gabriel)

1. **Box 9 has no source in design §6.1.** `ConfirmedClaim[]` is money *out* only. Turnover and CIS deducted come from the reconciled CIS statements. Recompute takes them as **explicit required inputs** and refuses when turnover is absent — a defaulted zero turnover produces a perfectly-reconciling nil return.
2. **Outstanding questions.** Design §6 never says what recompute does when questions remain unanswered. A box 20 computed mid-flow is a silent under-claim that reconciles against everything. Resolution: the result carries `status: "provisional" | "final"` and `outstandingCount`; the authorisation view refuses to offer authorisation while `provisional`.
3. **Use of home needs a month count.** HMRC's flat rate is *per month* worked from home; the only question asked today is hours-per-month. `monthsWorkedFromHome` is a **required** input with no default — defaulting to 12 would over-claim for a subbie who started trading in January. Mirrors `mileageClaimPence`'s "the year is required, not defaulted".
4. **`GroupLines`' `category` prop is required but nullable.** Design §6.2 says required. Literally non-null is unsatisfiable: `place_unknown` and `cash_withdrawal` questions have no category — that is what they are asking. So the prop is `category: ExpenseCategoryId | null`, required to pass (a caller cannot forget it) and rendering "Not yet classified" for null.

## File Structure

| File | Responsibility |
| --- | --- |
| `lib/recompute/types.ts` (create) | Input, output, refusal and withholding types. No logic. |
| `lib/recompute/expenses.ts` (create) | Sum the expense components — confirmed claims, mileage, missing vehicle costs, use of home — with withholding. |
| `lib/recompute/expenses.test.ts` (create) | Unit tests for the above. |
| `lib/recompute/recompute.ts` (create) | The refusals, the pence→pounds boundary, the boxes, the tax. |
| `lib/recompute/recompute.test.ts` (create) | Unit tests for the above. |
| `config/second-check.ts` (create) | Thresholds + `SECOND_CHECK_SIGNED_OFF` gate. Config only. |
| `config/second-check.test.ts` (create) | Asserts the gate is closed and the thresholds are sane. |
| `lib/recompute/second-check.ts` (create) | `evaluateSecondCheck` (pure, ungated) + `runSecondCheck` (the gated door). |
| `lib/recompute/second-check.test.ts` (create) | Tests the arithmetic unconditionally, plus the gate. |
| `components/dashboard/GroupLines.tsx` (modify) | Gains the required `category` prop. |
| `components/dashboard/GroupLines.test.tsx` (modify) | Cover the new prop, including null. |
| `components/dashboard/QuestionRunner.tsx` (modify:523,637,714,773,970) | Pass `category` at all five call sites. |
| `components/dashboard/AuthorisationSummary.tsx` (create) | The box 20 total, the drill-down, the excluded list, the flags. |
| `components/dashboard/AuthorisationSummary.test.tsx` (create) | Tests for the above. |
| `CLAUDE.md`, `.claude/rules/document-intake.md` (modify) | Update the pipeline status table. |

---

### Task 1: Recompute types and the expense components

**Files:**
- Create: `lib/recompute/types.ts`
- Create: `lib/recompute/expenses.ts`
- Test: `lib/recompute/expenses.test.ts`

**Interfaces:**
- Consumes: `AppliedAnswers` and `ExcludedGroup` from `@/lib/live-questions/apply`; `Answer`, `ConfirmedClaim` from `@/lib/live-questions/types`; `Pence`, `sumPence` from `@/lib/statement-parse/money`; `mileageClaimPence` from `@/config/live-questions`; `useOfHomeMonthlyRate` from `@/config/expense-categories`; `TaxRegion` from `@/config/tax-rates`; `Sa103sBoxFigures` from `@/config/hmrc-boxes`.
- Produces: `RecomputeInput`, `ExpenseComponents`, `RecomputeResult`, `RecomputeOutcome`, `WithheldReason`, `RecomputeRefusal` (types); `computeExpenseComponents(applied, answers, taxYear, monthsWorkedFromHome): ExpenseComponents`.

- [ ] **Step 1: Write the types**

Create `lib/recompute/types.ts`:

```ts
/**
 * Domain types for the recompute step — the corrected figures a customer
 * authorises, derived from what they actually confirmed.
 *
 * Recompute REFUSES rather than approximates. A tax year we hold no signed-off
 * figures for, or a missing turnover, produces a refusal — never a figure. Both
 * would otherwise render perfectly and reconcile against everything on the page,
 * which is the failure mode every gate in this repo exists to prevent.
 */
import type { Sa103sBoxFigures } from "@/config/hmrc-boxes";
import type { TaxRegion } from "@/config/tax-rates";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * A component we deliberately did not include, and why.
 *
 * Distinct from "the claim is nil": a withheld component means we hold no
 * signed-off figure, so the total is knowingly incomplete and must say so.
 */
export type WithheldReason =
  | "mileage_rates_not_signed_off"
  | "use_of_home_below_minimum";

/** Why recompute produced no figure at all. */
export type RecomputeRefusal = "unsupported_tax_year" | "missing_turnover";

export interface RecomputeInput {
  /** e.g. "2025/26". Canonicalised internally; no default — see recompute(). */
  taxYear: string;
  region: TaxRegion;
  /**
   * Box 9. From the RECONCILED CIS statements, never from the calculator's
   * estimate — `ConfirmedClaim[]` is money OUT only and can never supply this.
   */
  turnoverPence: Pence;
  /** Box 38. Same source as `turnoverPence`. */
  cisDeductedPence: Pence;
  applied: AppliedAnswers;
  /** Case-level answers: motor_method, use_of_home_hours, missing_vehicle_costs. */
  answers: readonly Answer[];
  /**
   * Months the customer worked from home. REQUIRED, never defaulted to 12:
   * HMRC's flat rate is per month, so a subbie who started trading in January
   * would otherwise claim a full year. Same instinct as mileageClaimPence
   * requiring the tax year.
   */
  monthsWorkedFromHome: number;
}

export interface ExpenseComponents {
  /** Σ claimablePence over every ConfirmedClaim. */
  confirmedClaimsPence: Pence;
  /** Vehicle costs the statement never saw. Only claimable on ACTUALS. */
  missingVehiclePence: Pence;
  /** null = withheld (rates not signed off for this year), never a nil claim. */
  mileagePence: Pence | null;
  /** null = withheld (below the 25-hour floor), never a nil claim. */
  useOfHomePence: Pence | null;
  /** The figure that becomes box 20. Withheld components contribute nothing. */
  totalPence: Pence;
  withheld: readonly WithheldReason[];
}

export interface RecomputeResult {
  /**
   * "provisional" while ANY question is outstanding. A box 20 computed mid-flow
   * is a silent under-claim that reconciles against everything on the page, so
   * the authorisation view must refuse to offer authorisation on a provisional
   * result rather than merely labelling it.
   */
  status: "provisional" | "final";
  outstandingCount: number;
  expenses: ExpenseComponents;
  boxes: Sa103sBoxFigures;
  taxDuePence: Pence;
  /** cisDeducted − taxDue. Negative means more tax is owed, not a refund. */
  overpaidPence: Pence;
}

export type RecomputeOutcome =
  | { ok: true; result: RecomputeResult }
  | { ok: false; refusal: RecomputeRefusal };
```

- [ ] **Step 2: Write the failing test**

Create `lib/recompute/expenses.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer, ConfirmedClaim } from "@/lib/live-questions/types";
import { computeExpenseComponents } from "./expenses";

/** A ConfirmedClaim shaped only as far as computeExpenseComponents reads it. */
function claim(claimablePence: number): ConfirmedClaim {
  return {
    // The branded proposal is irrelevant to summing; cast keeps the fixture small.
    proposal: {} as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function applied(confirmed: ConfirmedClaim[]): AppliedAnswers {
  return { confirmed, excluded: [], outstanding: [] };
}

describe("computeExpenseComponents", () => {
  it("sums the confirmed claims", () => {
    const out = computeExpenseComponents(
      applied([claim(1000), claim(2500)]),
      [],
      "2025/26",
      12,
    );
    expect(out.confirmedClaimsPence).toBe(3500);
    expect(out.totalPence).toBe(3500);
    expect(out.withheld).toEqual([]);
  });

  it("adds a mileage claim for a signed-off year", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 100,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    // 100 miles × 45p = £45.00
    expect(out.mileagePence).toBe(4500);
    expect(out.totalPence).toBe(4500);
  });

  it("WITHHOLDS mileage for a year whose rates are not signed off", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 100,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2023/24", 12);
    // null, NOT 0 — we are withholding, not asserting a nil claim.
    expect(out.mileagePence).toBeNull();
    expect(out.withheld).toContain("mileage_rates_not_signed_off");
    expect(out.totalPence).toBe(0);
  });

  it("claims missing vehicle costs on actuals", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "missing_vehicle_costs",
        kind: "missing_vehicle_costs",
        additionalPence: 7500,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(7500);
    expect(out.totalPence).toBe(7500);
  });

  it("REFUSES missing vehicle costs under a mileage lock", () => {
    // The flat mileage rate already covers running costs, so adding them is the
    // double-claim the method lock exists to prevent — and invisible either way.
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 0,
      },
      {
        questionId: "missing_vehicle_costs",
        kind: "missing_vehicle_costs",
        additionalPence: 7500,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(0);
  });

  it("claims use of home per month at the banded rate", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 60,
      },
    ];
    // 51–100 hours ⇒ £18/month. 12 months ⇒ £216.
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.useOfHomePence).toBe(21_600);
  });

  it("scales use of home by the month count rather than assuming a full year", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 60,
      },
    ];
    // 3 months ⇒ £54. Defaulting to 12 here would OVER-claim by £162.
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 3);
    expect(out.useOfHomePence).toBe(5_400);
  });

  it("WITHHOLDS use of home below the 25-hour floor", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.useOfHomePence).toBeNull();
    expect(out.withheld).toContain("use_of_home_below_minimum");
    expect(out.totalPence).toBe(0);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run lib/recompute/expenses.test.ts`
Expected: FAIL — `Failed to resolve import "./expenses"`.

- [ ] **Step 4: Write the implementation**

Create `lib/recompute/expenses.ts`:

```ts
/**
 * The expense side of recompute — every component that can reach box 20.
 *
 * Split from `recompute.ts` so the component arithmetic can be asserted on its
 * own, without a turnover or a tax-year refusal in the way.
 *
 * WITHHOLDING IS NOT A NIL CLAIM. A component we hold no signed-off figure for
 * returns `null` and names itself in `withheld`; it contributes nothing to the
 * total, and the total is knowingly incomplete. Returning `0` would assert the
 * claim is nil, which is a different — and wrong — statement.
 */
import { useOfHomeMonthlyRate } from "@/config/expense-categories";
import { mileageClaimPence } from "@/config/live-questions";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import { type Pence, sumPence } from "@/lib/statement-parse/money";
import type { ExpenseComponents, WithheldReason } from "./types";

/**
 * The case-level answer of a given kind.
 *
 * Case-level answers carry no merchant, so their `questionId` IS the kind and
 * there can only be one of each. Matched on `kind` rather than on the id string
 * so a future id change cannot silently drop a component from the total.
 */
function caseAnswer(
  answers: readonly Answer[],
  kind: Answer["kind"],
): Answer | undefined {
  return answers.find((a) => a.kind === kind);
}

export function computeExpenseComponents(
  applied: AppliedAnswers,
  answers: readonly Answer[],
  taxYear: string,
  monthsWorkedFromHome: number,
): ExpenseComponents {
  const withheld: WithheldReason[] = [];

  const confirmedClaimsPence = sumPence(
    applied.confirmed.map((c) => c.claimablePence),
  );

  const motor = caseAnswer(answers, "motor_method");
  const onMileage = motor?.kind === "motor_method" && motor.method === "mileage";

  // Mileage. `mileageClaimPence` is the ONE door an amount leaves by — it checks
  // the per-year sign-off itself, so this must never reach `tieredMileagePence`.
  let mileagePence: Pence | null = null;
  if (motor?.kind === "motor_method" && onMileage) {
    mileagePence = mileageClaimPence(motor.businessMiles ?? 0, taxYear);
    if (mileagePence === null) withheld.push("mileage_rates_not_signed_off");
  }

  // Vehicle costs the bank statement never saw (cash fuel, a cash repair).
  // ACTUALS ONLY: under mileage the flat rate already covers running costs, so
  // adding these on top is exactly the double-claim the method lock prevents.
  let missingVehiclePence: Pence = 0;
  const missing = caseAnswer(answers, "missing_vehicle_costs");
  if (
    !onMileage &&
    missing?.kind === "missing_vehicle_costs" &&
    missing.additionalPence !== null
  ) {
    missingVehiclePence = missing.additionalPence;
  }

  // Use of home, from HMRC's hours-banded flat rate. The rate is PER MONTH, so
  // the month count is a required argument — see RecomputeInput's comment.
  let useOfHomePence: Pence | null = null;
  const hours = caseAnswer(answers, "use_of_home_hours");
  if (hours?.kind === "use_of_home_hours") {
    const monthlyRate = useOfHomeMonthlyRate(hours.hoursPerMonth);
    if (monthlyRate === null) {
      withheld.push("use_of_home_below_minimum");
    } else {
      // Rate is in whole £/month; × 100 to pence.
      useOfHomePence = Math.round(monthlyRate * 100 * monthsWorkedFromHome);
    }
  }

  const totalPence =
    confirmedClaimsPence +
    missingVehiclePence +
    (mileagePence ?? 0) +
    (useOfHomePence ?? 0);

  return {
    confirmedClaimsPence,
    missingVehiclePence,
    mileagePence,
    useOfHomePence,
    totalPence,
    withheld,
  };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/recompute/expenses.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: both clean.

- [ ] **Step 7: Commit**

```bash
git add lib/recompute/types.ts lib/recompute/expenses.ts lib/recompute/expenses.test.ts
git commit -m "feat(recompute): sum the expense components with per-year withholding"
```

---

### Task 2: The refusals, the boxes and the tax

**Files:**
- Create: `lib/recompute/recompute.ts`
- Test: `lib/recompute/recompute.test.ts`

**Interfaces:**
- Consumes: `computeExpenseComponents` and every type from Task 1; `computeSa103sBoxes` from `@/config/hmrc-boxes`; `incomeTaxOn`, `class4NicOn` from `@/lib/engine/calculator`; `PERSONAL_ALLOWANCE`, `TAX_YEAR` from `@/config/tax-rates`; `canonicalTaxYear` from `@/config/live-questions`.
- Produces: `recompute(input: RecomputeInput): RecomputeOutcome`; `recomputeSupportsTaxYear(taxYear: string): boolean`.

- [ ] **Step 1: Write the failing test**

Create `lib/recompute/recompute.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type {
  Answer,
  ConfirmedClaim,
  Question,
} from "@/lib/live-questions/types";
import { recompute, recomputeSupportsTaxYear } from "./recompute";
import type { RecomputeInput } from "./types";

function claim(claimablePence: number): ConfirmedClaim {
  return {
    proposal: {} as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function input(over: Partial<RecomputeInput> = {}): RecomputeInput {
  const applied: AppliedAnswers = {
    confirmed: [claim(500_000)], // £5,000 of expenses
    excluded: [],
    outstanding: [],
  };
  return {
    taxYear: "2025/26",
    region: "rest_of_uk",
    turnoverPence: 3_000_000, // £30,000
    cisDeductedPence: 600_000, // £6,000
    applied,
    answers: [] as Answer[],
    monthsWorkedFromHome: 12,
    ...over,
  };
}

describe("recomputeSupportsTaxYear", () => {
  it("accepts the signed-off year in both notations", () => {
    expect(recomputeSupportsTaxYear("2025/26")).toBe(true);
    expect(recomputeSupportsTaxYear("2025-26")).toBe(true);
  });

  it("rejects a year the calculator OFFERS but we hold no rates for", () => {
    // TAX_YEAR_OPTIONS offers four years because a subbie can claim four years
    // back; config/tax-rates.ts holds 2025/26 ONLY. This is the gap.
    expect(recomputeSupportsTaxYear("2024/25")).toBe(false);
    expect(recomputeSupportsTaxYear("2022/23")).toBe(false);
  });
});

describe("recompute", () => {
  it("REFUSES a tax year we hold no signed-off figures for", () => {
    const out = recompute(input({ taxYear: "2023/24" }));
    expect(out).toEqual({ ok: false, refusal: "unsupported_tax_year" });
  });

  it("REFUSES a missing turnover rather than filing a nil return", () => {
    const out = recompute(input({ turnoverPence: 0 }));
    expect(out).toEqual({ ok: false, refusal: "missing_turnover" });
  });

  it("computes the boxes through computeSa103sBoxes", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.boxes.box9).toBe(30_000);
    expect(out.result.boxes.box20).toBe(5_000);
    expect(out.result.boxes.box21).toBe(25_000); // box 9 − box 20
    expect(out.result.boxes.box28).toBe(25_000);
    expect(out.result.boxes.box38).toBe(6_000);
  });

  it("computes tax from the whole-pound box figures so the page reconciles", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    // profit £25,000. Income tax: (25,000 − 12,570) × 20% = £2,486.
    // Class 4 NIC 2025/26: 6% on 12,570→50,270 ⇒ (25,000 − 12,570) × 6% = £745.80.
    // Total £3,231.80 ⇒ 323,180p.
    expect(out.result.taxDuePence).toBe(323_180);
    // Overpaid = £6,000 CIS − £3,231.80 = £2,768.20.
    expect(out.result.overpaidPence).toBe(276_820);
  });

  it("is PROVISIONAL while any question is outstanding", () => {
    const outstanding = [
      { id: "confirm_group:screwfix", kind: "confirm_group" },
    ] as unknown as Question[];
    const out = recompute(
      input({
        applied: { confirmed: [claim(500_000)], excluded: [], outstanding },
      }),
    );
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.status).toBe("provisional");
    expect(out.result.outstandingCount).toBe(1);
  });

  it("is FINAL once nothing is outstanding", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.status).toBe("final");
    expect(out.result.outstandingCount).toBe(0);
  });

  it("never uses a trade-average expense rate", () => {
    // No confirmed claims ⇒ box 20 is ZERO, not 25% of turnover. Falling back to
    // an average here is the one thing Aaron ruled out outright.
    const out = recompute(
      input({ applied: { confirmed: [], excluded: [], outstanding: [] } }),
    );
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.boxes.box20).toBe(0);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/recompute/recompute.test.ts`
Expected: FAIL — `Failed to resolve import "./recompute"`.

- [ ] **Step 3: Write the implementation**

Create `lib/recompute/recompute.ts`:

```ts
/**
 * Recompute — the corrected figures a customer authorises.
 *
 * PURE. No network, no secrets, no clock. Runs identically on the server and in
 * a component test.
 *
 * It REFUSES rather than approximates, in two places, for the same reason: both
 * failure modes produce a return that renders perfectly and reconciles against
 * every other figure on the page, so nothing downstream would ever reveal them.
 */
import { computeSa103sBoxes } from "@/config/hmrc-boxes";
import { canonicalTaxYear } from "@/config/live-questions";
import { PERSONAL_ALLOWANCE, TAX_YEAR } from "@/config/tax-rates";
import { class4NicOn, incomeTaxOn } from "@/lib/engine/calculator";
import type { Pence } from "@/lib/statement-parse/money";
import { computeExpenseComponents } from "./expenses";
import type { RecomputeInput, RecomputeOutcome } from "./types";

/**
 * Whether we hold signed-off figures for `taxYear`.
 *
 * NOT the same question as "may the customer claim for it". `TAX_YEAR_OPTIONS`
 * offers four years because a subbie can claim four years back, while
 * config/tax-rates.ts holds 2025/26 ONLY. Producing a 2022/23 figure from
 * 2025/26 bands is a wrong number that renders perfectly — the same shape as
 * the wrong-year return the paper-post route now 400s on.
 */
export function recomputeSupportsTaxYear(taxYear: string): boolean {
  return canonicalTaxYear(taxYear) === canonicalTaxYear(TAX_YEAR);
}

/**
 * The pence→pounds boundary, in ONE place.
 *
 * `computeSa103sBoxes` takes pounds and does its own whole-pound rounding, so
 * this is the single point where sub-pound precision is surrendered — and
 * therefore where the still-open SA100/SA103S rounding rule will land when
 * Aaron settles it. Keeping it to one function is what makes that a one-line
 * change rather than a hunt.
 */
function penceToPounds(pence: Pence): number {
  return pence / 100;
}

export function recompute(input: RecomputeInput): RecomputeOutcome {
  if (!recomputeSupportsTaxYear(input.taxYear)) {
    return { ok: false, refusal: "unsupported_tax_year" };
  }

  // A zero or non-finite turnover is a MISSING one, not a nil-turnover year:
  // `ConfirmedClaim[]` is money out only, so turnover can only have come from
  // the reconciled CIS statements, and their absence must not become a return
  // declaring no income.
  if (!Number.isFinite(input.turnoverPence) || input.turnoverPence <= 0) {
    return { ok: false, refusal: "missing_turnover" };
  }

  const expenses = computeExpenseComponents(
    input.applied,
    input.answers,
    input.taxYear,
    input.monthsWorkedFromHome,
  );

  // THE single definition of the box arithmetic. Never re-derive box 21 here —
  // a second copy would drift from the one the PDF filler uses.
  const boxes = computeSa103sBoxes({
    turnover: penceToPounds(input.turnoverPence),
    totalAllowableExpenses: penceToPounds(expenses.totalPence),
    cisDeducted: penceToPounds(input.cisDeductedPence),
  });

  // Tax is computed from the WHOLE-POUND box figures, not from unrounded pence,
  // so the tax shown reconciles with the figures the form actually prints. A
  // sub-pound difference here would show up as a penny the customer cannot
  // account for against boxes 9/20/21.
  const profit = boxes.box21;
  const taxDue =
    incomeTaxOn(profit - PERSONAL_ALLOWANCE, input.region) +
    class4NicOn(profit);
  const taxDuePence = Math.round(taxDue * 100);

  // Negative means more tax is owed than CIS covered — a real outcome, not an
  // error, so it is returned rather than clamped.
  const overpaidPence = Math.round(boxes.box38 * 100) - taxDuePence;

  const outstandingCount = input.applied.outstanding.length;

  return {
    ok: true,
    result: {
      status: outstandingCount > 0 ? "provisional" : "final",
      outstandingCount,
      expenses,
      boxes,
      taxDuePence,
      overpaidPence,
    },
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/recompute/`
Expected: PASS (all of Task 1 and Task 2).

- [ ] **Step 5: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: both clean.

- [ ] **Step 6: Commit**

```bash
git add lib/recompute/recompute.ts lib/recompute/recompute.test.ts
git commit -m "feat(recompute): derive the SA103S boxes and tax, refusing unsupported years"
```

---

### Task 3: The second-check thresholds and their closed gate

**Files:**
- Create: `config/second-check.ts`
- Test: `config/second-check.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `SECOND_CHECK_SIGNED_OFF: boolean`; `SecondCheckThresholds` (interface); `SECOND_CHECK_THRESHOLDS: SecondCheckThresholds`.

- [ ] **Step 1: Write the failing test**

Create `config/second-check.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
} from "./second-check";

describe("second-check sign-off", () => {
  it("is CLOSED until Aaron sets the thresholds", () => {
    // Design §7.2: the thresholds are his to set. Until he answers, no flag may
    // reach a customer. Flipping this to true without his reply is the change
    // this assertion exists to force a conversation about.
    expect(SECOND_CHECK_SIGNED_OFF).toBe(false);
  });

  it("holds ratios as fractions, not percentages", () => {
    // A 60 here instead of 0.6 would make every check unreachable, silently.
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeGreaterThan(0);
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBeLessThanOrEqual(1);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleCategoryRatio).toBeGreaterThan(0);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleCategoryRatio).toBeLessThanOrEqual(
      1,
    );
  });

  it("holds the single-claim ceiling in PENCE", () => {
    // Pounds here would fire on every £5,000 claim — a threshold off by 100x
    // still looks like a plausible number, which is why this is asserted.
    expect(SECOND_CHECK_THRESHOLDS.maxSingleClaimPence).toBeGreaterThanOrEqual(
      100_000,
    );
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run config/second-check.test.ts`
Expected: FAIL — `Failed to resolve import "./second-check"`.

- [ ] **Step 3: Write the implementation**

Create `config/second-check.ts`:

```ts
/**
 * The auto second-check — the brand guard with no accountant in the loop.
 *
 * WHY THESE ARE RULES AND NOT A MODEL'S OPINION. Whether a claim is
 * over-claimed is a regulated judgement. A model deciding it would be exactly
 * the "invent an authoritative figure" failure every sign-off gate in this repo
 * exists to prevent, and it would be invisible: an over-claim that a model
 * waved through renders identically to one it never saw.
 *
 * If a model is ever added to WRITE the explanation for a check that already
 * fired, it must NOT be told what the thresholds are — the RECONCILIATION_LEAK
 * rule from lib/statement-parse/, and sharper here, because a model that knows
 * the tolerance writes an explanation shaped to pass it.
 */

/**
 * Global gate. While `false`, no second-check flag may reach a customer.
 *
 * Same shape as RATES_SIGNED_OFF and BANK_FEED_ENABLED: the dangerous path
 * stays closed by default and opens as a deliberate, reviewable one-line change.
 *
 * CLOSED. The thresholds below are PROVISIONAL — Aaron has not set them
 * (design §7.2 lists this as his open question). A flag is a message telling a
 * subbie their claim looks aggressive; sending one on a number we invented is
 * worse than sending none.
 */
export const SECOND_CHECK_SIGNED_OFF = false;

export interface SecondCheckThresholds {
  /** Total expenses ÷ turnover above which the whole claim is re-asked. */
  maxExpenseRatio: number;
  /** One category ÷ turnover above which that category is re-asked. */
  maxSingleCategoryRatio: number;
  /** A single claim at or above this is re-asked on its own. In PENCE. */
  maxSingleClaimPence: number;
}

/**
 * PROVISIONAL PLACEHOLDERS — not signed off, and inert while the gate is shut.
 *
 * They exist as concrete numbers rather than TODOs so the arithmetic can be
 * tested unconditionally (see lib/recompute/second-check.ts on why a test that
 * only runs `if (FLAG)` asserts nothing for the whole life of a closed flag).
 * Do not treat them as Aaron's; replace them with his figures when he replies.
 */
export const SECOND_CHECK_THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.6,
  maxSingleCategoryRatio: 0.4,
  maxSingleClaimPence: 500_000, // £5,000
};
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run config/second-check.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add config/second-check.ts config/second-check.test.ts
git commit -m "feat(second-check): add provisional thresholds behind a closed sign-off gate"
```

---

### Task 4: The second-check rules

**Files:**
- Create: `lib/recompute/second-check.ts`
- Test: `lib/recompute/second-check.test.ts`

**Interfaces:**
- Consumes: `RecomputeResult` from `./types`; `ConfirmedClaim` from `@/lib/live-questions/types`; `SECOND_CHECK_SIGNED_OFF`, `SECOND_CHECK_THRESHOLDS`, `SecondCheckThresholds` from `@/config/second-check`; `ExpenseCategoryId`, `expenseCategoryById` from `@/config/expense-categories`; `formatPence` from `@/lib/statement-parse/money`.
- Produces: `SecondCheckCode`, `SecondCheckFlag` (types); `evaluateSecondCheck(result, claims, thresholds): readonly SecondCheckFlag[]`; `runSecondCheck(result, claims): readonly SecondCheckFlag[]`.

- [ ] **Step 1: Write the failing test**

Create `lib/recompute/second-check.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { evaluateSecondCheck, runSecondCheck } from "./second-check";
import type { RecomputeResult } from "./types";

const THRESHOLDS: SecondCheckThresholds = {
  maxExpenseRatio: 0.6,
  maxSingleCategoryRatio: 0.4,
  maxSingleClaimPence: 500_000,
};

function claim(
  category: ExpenseCategoryId,
  claimablePence: number,
  merchantKey: string,
): ConfirmedClaim {
  return {
    proposal: {
      group: { merchantKey },
    } as unknown as ConfirmedClaim["proposal"],
    category,
    claimablePence,
    evidence: "document",
  };
}

/** A result shaped only as far as evaluateSecondCheck reads it. */
function result(box9: number, box20: number): RecomputeResult {
  return {
    status: "final",
    outstandingCount: 0,
    expenses: {
      confirmedClaimsPence: box20 * 100,
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: box20 * 100,
      withheld: [],
    },
    boxes: {
      box9,
      box20,
      box21: box9 - box20,
      box28: box9 - box20,
      box31: box9 - box20,
      box38: 0,
    },
    taxDuePence: 0,
    overpaidPence: 0,
  };
}

// The ARITHMETIC is asserted unconditionally, with thresholds passed in. This
// is the tieredMileagePence split: a test wrapped in `if (SECOND_CHECK_SIGNED_OFF)`
// would assert nothing for the entire life of a closed flag.
describe("evaluateSecondCheck", () => {
  it("passes a modest claim", () => {
    const flags = evaluateSecondCheck(
      result(30_000, 5_000),
      [claim("materials", 500_000, "screwfix")],
      THRESHOLDS,
    );
    expect(flags).toEqual([]);
  });

  it("flags an expense ratio above the threshold", () => {
    // £20,000 expenses on £30,000 turnover = 0.67 > 0.6
    const flags = evaluateSecondCheck(
      result(30_000, 20_000),
      [claim("materials", 2_000_000, "screwfix")],
      THRESHOLDS,
    );
    expect(flags.map((f) => f.code)).toContain("expense_ratio_high");
  });

  it("flags one category taking an implausible share of turnover", () => {
    // £15,000 of motor on £30,000 turnover = 0.5 > 0.4
    const flags = evaluateSecondCheck(
      result(30_000, 15_000),
      [claim("motor_and_fuel", 1_500_000, "bp")],
      THRESHOLDS,
    );
    const flag = flags.find((f) => f.code === "category_share_high");
    expect(flag).toBeDefined();
    // The message names the customer-facing label, never the raw id.
    expect(flag?.message).toContain("Motor & fuel");
  });

  it("flags a single claim over the ceiling and names its merchant", () => {
    const flags = evaluateSecondCheck(
      result(30_000, 6_000),
      [claim("tools_and_equipment", 600_000, "toolstation")],
      THRESHOLDS,
    );
    const flag = flags.find((f) => f.code === "single_claim_large");
    expect(flag?.merchantKey).toBe("toolstation");
  });

  it("does not divide by zero on a nil turnover", () => {
    expect(() =>
      evaluateSecondCheck(result(0, 0), [], THRESHOLDS),
    ).not.toThrow();
  });
});

describe("runSecondCheck", () => {
  it("returns NOTHING while the gate is closed", () => {
    // Guards the live behaviour: whatever the rules say, a closed gate means no
    // flag reaches a customer.
    const flags = runSecondCheck(result(30_000, 20_000), [
      claim("materials", 2_000_000, "screwfix"),
    ]);
    expect(SECOND_CHECK_SIGNED_OFF).toBe(false);
    expect(flags).toEqual([]);
  });
});
```

Note: `tools_and_equipment` and `motor_and_fuel` must match the real ids in `config/expense-categories.ts` — confirm before writing, and substitute the actual ids if they differ.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/recompute/second-check.test.ts`
Expected: FAIL — `Failed to resolve import "./second-check"`.

- [ ] **Step 3: Write the implementation**

Create `lib/recompute/second-check.ts`:

```ts
/**
 * The auto second-check — deterministic rules over a finished recompute.
 *
 * Flags NEVER adjust a figure. Anything flagged routes back into the
 * live-questions flow, because only that step can produce `Confirmed`, and that
 * is what stops an automated adjustment landing on a return unconfirmed.
 */
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import {
  SECOND_CHECK_SIGNED_OFF,
  SECOND_CHECK_THRESHOLDS,
  type SecondCheckThresholds,
} from "@/config/second-check";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import { formatPence } from "@/lib/statement-parse/money";
import type { RecomputeResult } from "./types";

export type SecondCheckCode =
  | "expense_ratio_high"
  | "category_share_high"
  | "single_claim_large";

export interface SecondCheckFlag {
  code: SecondCheckCode;
  /**
   * Customer-readable and DETERMINISTIC. Not model-written in v1: that would be
   * a third Anthropic transport after parse and categorise, needing its own
   * gate, audit trail and sub-processor entry.
   */
  message: string;
  /** The merchant to re-ask about, or null for a case-level flag. */
  merchantKey: string | null;
}

/**
 * The rules, with thresholds passed IN.
 *
 * Split from `runSecondCheck` for the same reason `tieredMileagePence` is split
 * from `mileageClaimPence`: a test wrapped in `if (FLAG)` asserts nothing for
 * the whole life of a closed flag, so the arithmetic gets its own ungated door.
 * Not for direct use by callers — go through `runSecondCheck`.
 */
export function evaluateSecondCheck(
  result: RecomputeResult,
  claims: readonly ConfirmedClaim[],
  thresholds: SecondCheckThresholds,
): readonly SecondCheckFlag[] {
  const flags: SecondCheckFlag[] = [];
  const turnover = result.boxes.box9;

  // A nil turnover makes every ratio meaningless rather than infinite. Recompute
  // refuses that case before we get here; this is a floor, not a live path.
  if (turnover <= 0) return flags;

  if (result.boxes.box20 / turnover > thresholds.maxExpenseRatio) {
    flags.push({
      code: "expense_ratio_high",
      message:
        "Your expenses are high compared with what you were paid. Please check the payments behind this total before you authorise it.",
      merchantKey: null,
    });
  }

  // Per category, summed across merchants — one big claim and ten small ones in
  // the same category are the same risk, and only the total reveals it.
  const byCategory = new Map<ExpenseCategoryId, number>();
  for (const c of claims) {
    byCategory.set(
      c.category,
      (byCategory.get(c.category) ?? 0) + c.claimablePence,
    );
  }
  for (const [category, pence] of byCategory) {
    if (pence / 100 / turnover > thresholds.maxSingleCategoryRatio) {
      // The customer-facing label, never the raw id — this string is shown.
      const label = expenseCategoryById(category)?.label ?? "This category";
      flags.push({
        code: "category_share_high",
        message: `${label} makes up a large share of your total. Please check these payments before you authorise them.`,
        merchantKey: null,
      });
    }
  }

  for (const c of claims) {
    if (c.claimablePence >= thresholds.maxSingleClaimPence) {
      flags.push({
        code: "single_claim_large",
        message: `One payment of ${formatPence(c.claimablePence)} is larger than most. Please check it before you authorise it.`,
        merchantKey: c.proposal.group.merchantKey,
      });
    }
  }

  return flags;
}

/**
 * The gated door — the ONE way a flag reaches a customer.
 *
 * While `SECOND_CHECK_SIGNED_OFF` is false this returns nothing, whatever the
 * rules would say, because the thresholds are still ours rather than Aaron's.
 */
export function runSecondCheck(
  result: RecomputeResult,
  claims: readonly ConfirmedClaim[],
): readonly SecondCheckFlag[] {
  if (!SECOND_CHECK_SIGNED_OFF) return [];
  return evaluateSecondCheck(result, claims, SECOND_CHECK_THRESHOLDS);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/recompute/ config/second-check.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck, lint, full suite**

Run: `npm run typecheck && npm run lint && npm test`
Expected: all clean.

- [ ] **Step 6: Commit**

```bash
git add lib/recompute/second-check.ts lib/recompute/second-check.test.ts
git commit -m "feat(second-check): add the deterministic rules behind the closed gate"
```

---

### Task 5: `GroupLines` shows the classification

**Files:**
- Modify: `components/dashboard/GroupLines.tsx`
- Modify: `components/dashboard/QuestionRunner.tsx` (lines 523, 637, 714, 773, 970)
- Test: `components/dashboard/GroupLines.test.tsx`

**Interfaces:**
- Consumes: `ExpenseCategoryId`, `expenseCategoryById` from `@/config/expense-categories`.
- Produces: `GroupLines({ group, category }: { group: MerchantGroup; category: ExpenseCategoryId | null })`.

**Why the prop is required but nullable.** Design §6.2 requires it so a caller cannot render a category-less line on the very view whose purpose is showing the classification. But `place_unknown` and `cash_withdrawal` questions have **no** category — that is what they are asking — so a non-null type is unsatisfiable at two of the five call sites. Required-and-nullable keeps the compile-time forcing function while staying representable.

- [ ] **Step 1: Write the failing test**

Add to `components/dashboard/GroupLines.test.tsx`, inside the existing `describe("GroupLines")` block:

```tsx
  it("shows the classification on each line", () => {
    render(<GroupLines group={screwfix} category="materials" />);
    // One label per payment row — this is the drill-down Aaron requires: the
    // customer must see how EACH payment was classified, not just the total.
    expect(screen.getAllByText("Materials")).toHaveLength(
      screwfix.lines.length,
    );
  });

  it("says so when the category is not yet decided", () => {
    // place_unknown / cash_withdrawal have no category yet — that is the
    // question. Rendering nothing would read as "classified as blank".
    render(<GroupLines group={screwfix} category={null} />);
    expect(screen.getAllByText("Not yet classified")).toHaveLength(
      screwfix.lines.length,
    );
  });
```

Then update every existing `render(<GroupLines group={…} />)` in the file to pass `category="materials"` — call sites at roughly lines 62, 71, 92, 128, 141, 150 and 175. Add `screen` to the `@testing-library/react` import if it is not already there.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/dashboard/GroupLines.test.tsx`
Expected: FAIL — the two new tests cannot find the label text, and `npm run typecheck` errors on the missing prop.

- [ ] **Step 3: Modify `GroupLines`**

In `components/dashboard/GroupLines.tsx`, add the import:

```ts
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
```

Extend the existing doc comment with this paragraph, then change the signature:

```ts
/**
 * …existing doc comment…
 *
 * `category` is REQUIRED, and required for a compliance reason rather than a
 * typing preference. Aaron's 10 Aug 2026 ruling is that the customer must be
 * able to see "how each payment has been dealt with" before authorising the
 * total; an optional prop would let a caller render a category-less line on
 * exactly the view whose purpose is showing the classification, and nothing
 * would fail.
 *
 * It is NULLABLE because `place_unknown` and `cash_withdrawal` have no category
 * yet — that is what those questions ask. Null renders "Not yet classified"
 * rather than nothing, since an empty cell reads as "classified as blank".
 *
 * On the authorisation view the value comes from `ConfirmedClaim.category`,
 * NEVER from `proposal.outcome.category`: the customer may have overridden it,
 * and one field, not two, decides what a claim is filed under.
 */
export function GroupLines({
  group,
  category,
}: {
  group: MerchantGroup;
  category: ExpenseCategoryId | null;
}) {
```

Inside the `<li>`, after the amount `<span>`, add:

```tsx
              <span
                data-slot="group-line-category"
                className="shrink-0 text-muted-foreground"
              >
                {category === null
                  ? "Not yet classified"
                  : (expenseCategoryById(category)?.label ??
                    "Not yet classified")}
              </span>
```

- [ ] **Step 4: Update the five `QuestionRunner` call sites**

In `components/dashboard/QuestionRunner.tsx`. Confirm each branch against the `Question` union in `lib/live-questions/types.ts` first — `confirm_batch`, `confirm_group` and `apportionment` carry `category`; `place_unknown` and `cash_withdrawal` do not.

- Lines ~523, ~637, ~773 (the `confirm_batch` / `confirm_group` / `apportionment` branches):
  ```tsx
  <GroupLines group={question.group} category={question.category} />
  ```
- Line ~714 (the `place_unknown` / `cash_withdrawal` branch — no category exists yet):
  ```tsx
  <GroupLines group={question.group} category={null} />
  ```
- Line ~970 (the review list, iterating `q`):
  ```tsx
  <GroupLines
    group={q.group}
    category={"category" in q ? q.category : null}
  />
  ```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run components/dashboard/ && npm run typecheck`
Expected: PASS, and typecheck clean — typecheck is what proves all five call sites were updated.

- [ ] **Step 6: Commit**

```bash
git add components/dashboard/GroupLines.tsx components/dashboard/GroupLines.test.tsx components/dashboard/QuestionRunner.tsx
git commit -m "feat(dashboard): show how each payment was classified in GroupLines"
```

---

### Task 6: The authorisation view

**Files:**
- Create: `components/dashboard/AuthorisationSummary.tsx`
- Test: `components/dashboard/AuthorisationSummary.test.tsx`

**Interfaces:**
- Consumes: `RecomputeResult`, `WithheldReason` from `@/lib/recompute/types`; `SecondCheckFlag` from `@/lib/recompute/second-check`; `AppliedAnswers` from `@/lib/live-questions/apply`; `GroupLines` from `./GroupLines`; `formatPence` from `@/lib/statement-parse/money`; `Button` from `@/components/ui/button`.
- Produces: `AuthorisationSummary({ result, applied, flags, onAuthorise })`.

- [ ] **Step 1: Write the failing test**

Create `components/dashboard/AuthorisationSummary.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { ConfirmedClaim, Question } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { AuthorisationSummary } from "./AuthorisationSummary";

function claim(claimablePence: number): ConfirmedClaim {
  return {
    proposal: {
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT",
        totalPence: claimablePence,
        lines: [
          {
            date: "2025-06-01",
            description: "SCREWFIX DIRECT",
            moneyOutPence: claimablePence,
          },
        ],
      },
    } as unknown as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function result(over: Partial<RecomputeResult> = {}): RecomputeResult {
  return {
    status: "final",
    outstandingCount: 0,
    expenses: {
      confirmedClaimsPence: 500_000,
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: 500_000,
      withheld: [],
    },
    boxes: {
      box9: 30_000,
      box20: 5_000,
      box21: 25_000,
      box28: 25_000,
      box31: 25_000,
      box38: 6_000,
    },
    taxDuePence: 323_180,
    overpaidPence: 276_820,
    ...over,
  };
}

const applied: AppliedAnswers = {
  confirmed: [claim(500_000)],
  excluded: [],
  outstanding: [],
};

describe("AuthorisationSummary", () => {
  it("shows the box 20 total", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(screen.getByText("£5,000.00")).toBeInTheDocument();
  });

  it("drills from the total to each payment WITH its classification", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    // Aaron's condition: the classification is on the line, not merely implied.
    expect(screen.getByText("Materials")).toBeInTheDocument();
  });

  it("shows what was excluded and why", () => {
    const withExcluded: AppliedAnswers = {
      ...applied,
      excluded: [
        {
          group: {
            merchantKey: "greggs",
            exampleDescription: "GREGGS",
            totalPence: 400,
            lines: [],
          },
          reason: "The customer said this is not a business cost.",
        } as unknown as AppliedAnswers["excluded"][number],
      ],
    };
    render(
      <AuthorisationSummary
        result={result()}
        applied={withExcluded}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(
      screen.getByText("The customer said this is not a business cost."),
    ).toBeInTheDocument();
  });

  it("REFUSES authorisation while the result is provisional", () => {
    render(
      <AuthorisationSummary
        result={result({ status: "provisional", outstandingCount: 2 })}
        applied={{
          ...applied,
          outstanding: [{} as Question, {} as Question],
        }}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    // Not merely labelled — the control is ABSENT. A provisional total is a
    // silent under-claim, and it reconciles against everything on the page.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/2 questions/i)).toBeInTheDocument();
  });

  it("offers authorisation once the result is final", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /authorise/i }),
    ).toBeInTheDocument();
  });

  it("names a withheld component instead of silently omitting it", () => {
    render(
      <AuthorisationSummary
        result={result({
          expenses: {
            confirmedClaimsPence: 500_000,
            missingVehiclePence: 0,
            mileagePence: null,
            useOfHomePence: null,
            totalPence: 500_000,
            withheld: ["mileage_rates_not_signed_off"],
          },
        })}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(screen.getByText(/mileage/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/dashboard/AuthorisationSummary.test.tsx`
Expected: FAIL — `Failed to resolve import "./AuthorisationSummary"`.

- [ ] **Step 3: Write the component**

Create `components/dashboard/AuthorisationSummary.tsx`:

```tsx
"use client";

import { Button } from "@/components/ui/button";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult, WithheldReason } from "@/lib/recompute/types";
import { formatPence } from "@/lib/statement-parse/money";
import { GroupLines } from "./GroupLines";

/** Customer-readable text for a component we deliberately did not include. */
const WITHHELD_TEXT: Record<WithheldReason, string> = {
  mileage_rates_not_signed_off:
    "We can't work out your mileage for this tax year yet, so it isn't included in this total.",
  use_of_home_below_minimum:
    "You told us you work fewer than 25 hours a month at home, so the use-of-home allowance doesn't apply.",
};

/**
 * The screen that makes the authorisation real rather than decorative.
 *
 * Aaron, 10 Aug 2026: "we should then show the client the total expense figure
 * with either all transactions that make up that figure or at the very least it
 * needs to be drillable so they can see how each payment has been classified …
 * for them to reliably authorise them." That is a CORRECTNESS requirement, not
 * UX polish: box 20 is a declared figure on a signed return, and a wrong one
 * reconciles perfectly against everything else on the page.
 *
 * THE AUTHORISE CONTROL IS ABSENT, NOT DISABLED, while the result is
 * provisional. A total computed with questions still outstanding is a silent
 * under-claim; a disabled button invites a workaround, a missing one does not.
 */
export function AuthorisationSummary({
  result,
  applied,
  flags,
  onAuthorise,
}: {
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  onAuthorise: () => void;
}) {
  return (
    <section data-slot="authorisation-summary" className="space-y-6">
      <header>
        <h2 className="font-display text-2xl">Your total expenses</h2>
        {/* Box 20 is a whole-pound figure; formatPence takes pence. */}
        <p data-slot="box20-total" className="text-4xl tabular-nums">
          {formatPence(result.boxes.box20 * 100)}
        </p>
        <p className="text-sm text-muted-foreground">
          Estimate — confirm before you file.
        </p>
      </header>

      {/* Named, never silently dropped: a total missing a component the customer
          expects invites "why is my figure lower than my receipts". */}
      {result.expenses.withheld.length > 0 && (
        <ul data-slot="withheld" className="space-y-1 text-sm">
          {result.expenses.withheld.map((reason) => (
            <li key={reason}>{WITHHELD_TEXT[reason]}</li>
          ))}
        </ul>
      )}

      {flags.length > 0 && (
        <ul data-slot="second-check-flags" className="space-y-1 text-sm">
          {flags.map((flag) => (
            <li key={`${flag.code}:${flag.merchantKey ?? "case"}`}>
              {flag.message}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-4">
        <h3 className="text-lg">What makes up this figure</h3>
        {applied.confirmed.map((c) => (
          <div key={c.proposal.group.merchantKey} data-slot="claim">
            <div className="flex justify-between gap-4">
              <span>{c.proposal.group.exampleDescription}</span>
              <span className="tabular-nums">
                {formatPence(c.claimablePence)}
              </span>
            </div>
            {/* The category comes from the CLAIM, never from the proposal: the
                customer may have overridden it, and one field decides what a
                claim is filed under. */}
            <GroupLines group={c.proposal.group} category={c.category} />
          </div>
        ))}
      </div>

      {applied.excluded.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-lg">What we left out</h3>
          <ul data-slot="excluded" className="space-y-2 text-sm">
            {applied.excluded.map((e) => (
              <li key={e.group.merchantKey}>
                <span>{e.group.exampleDescription}</span>{" "}
                <span className="text-muted-foreground">{e.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.status === "provisional" ? (
        <p data-slot="provisional-notice">
          You still have {result.outstandingCount} question
          {result.outstandingCount === 1 ? "" : "s"} to answer before you can
          authorise this figure.
        </p>
      ) : (
        <Button onClick={onAuthorise}>Authorise this figure</Button>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run components/dashboard/AuthorisationSummary.test.tsx`
Expected: PASS (6 tests).

- [ ] **Step 5: Full gauntlet**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: all clean. If `npm run build` fails to resolve modules, run `npm ci` in the worktree first — Turbopack will not resolve from the parent checkout.

- [ ] **Step 6: Commit**

```bash
git add components/dashboard/AuthorisationSummary.tsx components/dashboard/AuthorisationSummary.test.tsx
git commit -m "feat(dashboard): add the authorisation view with drill-down and exclusions"
```

---

### Task 7: Update the docs to match

**Files:**
- Modify: `CLAUDE.md` (the Document Intake pipeline table)
- Modify: `.claude/rules/document-intake.md`

- [ ] **Step 1: Update the pipeline table in `CLAUDE.md`**

Replace the `Recompute / second check, export to Aaron` row with three rows:

```markdown
| Recompute ([lib/recompute/](lib/recompute/)) | **BUILT, pure.** Derives box 20 and the SA103S boxes from `ConfirmedClaim[]` via `computeSa103sBoxes`. **Refuses** an unsupported tax year or a missing turnover rather than approximating. Reachable only with real proposals, so it is dark until the categorise transport is wired. |
| Auto second-check ([lib/recompute/second-check.ts](lib/recompute/second-check.ts)) | **BUILT, gate CLOSED.** Deterministic rules, no model. `SECOND_CHECK_SIGNED_OFF` in [config/second-check.ts](config/second-check.ts) is `false` — the thresholds are provisional placeholders, not Aaron's. Flags route back into questions; they never adjust a figure. |
| Export to Aaron | **Not built.** |
```

- [ ] **Step 2: Add the matching detail to `.claude/rules/document-intake.md`**

Record, in that file's existing Trap → why it silently breaks → do instead style:

- recompute is pure and consumes `ConfirmedClaim[]` only — there is no default-to-trade-average path;
- its two refusals (`unsupported_tax_year`, `missing_turnover`) and why each renders perfectly when wrong;
- `GroupLines.category` is required-but-nullable, and why a non-null type is unsatisfiable;
- the second-check gate is closed and its thresholds are provisional placeholders, not Aaron's;
- no third Anthropic transport was added — explanations are deterministic strings.

- [ ] **Step 3: Verify no stale "not built" claim survives**

Run: `grep -rn "Recompute\|recompute" CLAUDE.md .claude/rules/`
Expected: no remaining "Not built" against recompute or the second check.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md .claude/rules/document-intake.md
git commit -m "docs: record the recompute and second-check state"
```

---

## Self-Review

**Spec coverage (design §6):**

| Spec requirement | Task |
| --- | --- |
| §6.1 pure `lib/recompute/`, accepts `ConfirmedClaim[]` | 1, 2 |
| §6.1 reuse `computeSa103sBoxes` | 2 |
| §6.1 refuse an unsupported tax year | 2 |
| §6.1 withhold mileage rather than guess | 1 |
| §6.1 use-of-home flat rate from declared hours | 1 |
| §6.1 the trade average must never feed a return | 2 (asserted) |
| §6.2 box 20 total shown before authorisation | 6 |
| §6.2 drill to every payment | 5, 6 |
| §6.2 classification on each line, `category` required | 5 |
| §6.2 category from `ConfirmedClaim`, not the proposal | 5, 6 |
| §6.2 excluded shown with reasons | 6 |
| §6.3 rule-based, not a model's opinion | 3, 4 |
| §6.3 behind its own sign-off flag | 3 |
| §6.3 flags route back to questions, never adjust | 4 |
| §9.6 pure, deterministic, refuses — proven by test | 1, 2 |
| §9.9 every guard mutation-checked | 1–4 (each guard has a test that fails if the guard is removed) |

**Deviations from the spec, each flagged in the body above:** the model-written explanation (§6.3) is deferred as a third transport; `GroupLines.category` is required-but-nullable rather than non-null; three inputs the spec omits (turnover, months worked from home, outstanding handling) are added as required parameters.

**Not covered here, and deliberately:** §6.4's seams (backup pack, end-to-end journey), §7.1's disposal-proceeds income path — that one needs Aaron's box decision before it can be built, and recompute has no income-adjustment input until then.

**Placeholder scan:** none. `SECOND_CHECK_THRESHOLDS` holds concrete provisional numbers rather than TODOs, deliberately, so the arithmetic is testable while the gate is shut.

**Type consistency:** `ExpenseComponents` gained `missingVehiclePence` in Task 1 and is constructed with that field in every fixture in Tasks 2, 4 and 6. `RecomputeResult.expenses` / `.boxes` / `.status` are used identically across Tasks 2, 4 and 6. `GroupLines`' prop is `ExpenseCategoryId | null` in Tasks 5 and 6 alike. `Question` is imported from `@/lib/live-questions/types` (not from `apply`) in Tasks 2 and 6.
