# Live Questions Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the categoriser's `Proposal` values into customer-`Confirmed` claims by asking the subbie plain-language questions on their own dashboard, and persist every answer.

**Architecture:** A pure library (`lib/live-questions/`) derives the outstanding question set as a pure function of `(proposals, answers, lock)` — no state machine, so resumability and back-editing fall out free. Regulated content sits in `config/live-questions.ts` behind a sign-off gate. Two append-only tables persist answers and the mileage-vs-actuals method lock. The customer surface is `/dashboard`, behind existing Supabase magic-link auth.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Vitest, Supabase (service-role only), Tailwind v4 + shadcn `base-nova` on Base UI, Biome.

**Design spec:** [docs/superpowers/specs/2026-08-09-live-questions-flow-design.md](../specs/2026-08-09-live-questions-flow-design.md)

## Global Constraints

- **Money is integer pence, always.** Never floats. `Pence` from `@/lib/statement-parse/money`.
- **Never invent an authoritative tax figure or rule.** A new regulated figure ships behind its own `*_SIGNED_OFF` constant defaulting to `false`.
- **`lib/live-questions/` is pure** — no network, no secrets, no `server-only`, no model call. Transport and persistence live outside it.
- **Every table:** RLS on with **no policies**, `revoke all … from anon, authenticated`, service-role only, append-only via trigger.
- **Migration filenames must have a unique 14-digit version prefix.** A duplicate passes CI and kills the deploy.
- **Branch off `develop`; never commit to `develop` or `main`** (hook-enforced). PR title is a Conventional Commit.
- **Before any commit:** `npm test`, `npm run typecheck`, `npm run lint` must pass.
- **Comment on changes** — new exports get a doc comment stating purpose and any non-obvious constraint.

---

## File Structure

**Create:**
- `config/live-questions.ts` — mileage rates (gated), cash markers, customer-facing guidance copy
- `config/live-questions.test.ts`
- `lib/live-questions/types.ts` — `Question`, `Answer`, `ConfirmedClaim`, `asConfirmed`, `questionId`
- `lib/live-questions/cash.ts` + `.test.ts` — cash-withdrawal detection
- `lib/live-questions/method-lock.ts` + `.test.ts` — the lock and its exclusion rule
- `lib/live-questions/questions.ts` + `.test.ts` — `buildQuestions`
- `lib/live-questions/apply.ts` + `.test.ts` — `applyAnswers`
- `lib/live-questions/store.ts` — persistence seam (Supabase-backed / in-memory stub)
- `supabase/migrations/20260810120000_live_question_answers.sql`
- `supabase/migrations/20260810130000_expense_method_locks.sql`
- `config/customer-dashboard.ts` — the customer-facing flag
- `lib/live-questions/adopt.ts` + `.test.ts` — lead adoption by verified email
- `app/dashboard/questions/page.tsx`, `app/api/dashboard/answers/route.ts`
- `components/dashboard/*` — the question screens

**Modify:**
- `lib/consent/context.tsx` — remove `/dashboard` from the suppression list
- `app/dashboard/page.tsx` — placeholder → case overview
- `middleware.ts` — run for `/dashboard` when the customer flag is on
- `CLAUDE.md` + `.claude/rules/document-intake.md` — "no live-questions flow" is no longer true

---

## Task 1: The regulated config

**Files:**
- Create: `config/live-questions.ts`
- Test: `config/live-questions.test.ts`

**Interfaces:**
- Consumes: `Pence` from `@/lib/statement-parse/money`
- Produces: `MILEAGE_RATES_SIGNED_OFF: boolean`, `MILEAGE_RATE_TIERS: readonly MileageTier[]`, `tieredMileagePence(businessMiles: number): Pence | null`, `mileageClaimPence(businessMiles: number): Pence | null`, `CASH_WITHDRAWAL_MARKERS: readonly string[]`, `PHONE_PRIVATE_USE_GUIDANCE: string`

> **Why the arithmetic is split from the gate.** `tieredMileagePence` is the pure
> tier maths and never consults the flag; `mileageClaimPence` is the gated public
> entry point. This exists so the arithmetic can be tested **unconditionally**
> today. Wrapping assertions in `if (MILEAGE_RATES_SIGNED_OFF)` would make them
> assert nothing for the flag's whole useful life and start doing work only on the
> commit that needs them already trustworthy — the exact trap
> `config/expense-categories.test.ts` documents at its "the sign-off gate" block.
> Follow that file's unconditional-boolean form for gate assertions.

- [ ] **Step 1: Write the failing test**

```ts
// config/live-questions.test.ts
import { describe, expect, it } from "vitest";
import {
  MILEAGE_RATES_SIGNED_OFF,
  MILEAGE_RATE_TIERS,
  mileageClaimPence,
  tieredMileagePence,
} from "./live-questions";

describe("tieredMileagePence", () => {
  // Pure arithmetic, gate-independent — so these assertions do real work TODAY
  // and keep doing it after sign-off.

  it("tiers the rate rather than applying one band to the whole distance", () => {
    // HMRC pays 45p for the FIRST 10,000 miles and 25p after — not 25p on
    // everything once you cross. A band-lookup implementation under-claims by
    // £2,000 at 12,000 miles, which nothing on the page would show.
    expect(tieredMileagePence(12_000)).toBe(10_000 * 45 + 2_000 * 25);
  });

  it("stays in the first tier below the threshold", () => {
    expect(tieredMileagePence(4_000)).toBe(4_000 * 45);
  });

  it("is exact at the tier boundary", () => {
    // Off-by-one here silently misprices every high-mileage claim.
    expect(tieredMileagePence(10_000)).toBe(10_000 * 45);
    expect(tieredMileagePence(10_001)).toBe(10_000 * 45 + 25);
  });

  it("rejects a negative or non-finite distance rather than claiming it", () => {
    expect(tieredMileagePence(-1)).toBeNull();
    expect(tieredMileagePence(Number.NaN)).toBeNull();
  });
});

describe("the sign-off gate", () => {
  it("never lets an amount out while the rates are unsigned", () => {
    // ONE UNCONDITIONAL assertion, following the form and the reasoning in
    // config/expense-categories.test.ts: `if (FLAG) { expect(...) }` asserts
    // nothing while the flag is false, so it reports green for its whole useful
    // life and only starts working on the commit that needs it already
    // trustworthy. This form always evaluates.
    const leakedWhileUnsigned =
      !MILEAGE_RATES_SIGNED_OFF && mileageClaimPence(5_000) !== null;
    expect(leakedWhileUnsigned).toBe(false);
  });

  it("has tiers present so signing off is a one-line flip, not a data entry job", () => {
    expect(MILEAGE_RATE_TIERS.length).toBeGreaterThan(0);
  });

  it("covers mileage from the first mile with no gap at the bottom", () => {
    // A gap would silently drop the first N miles of every claim.
    expect(MILEAGE_RATE_TIERS[0]?.throughMiles).toBe(10_000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/live-questions.test.ts`
Expected: FAIL — `Cannot find module './live-questions'`

- [ ] **Step 3: Write the implementation**

```ts
// config/live-questions.ts
/**
 * ============================================================================
 *  LIVE QUESTIONS — REGULATED CONTENT AND SIGN-OFF GATE
 * ============================================================================
 *
 *  Figures and customer-facing wording that state or imply a tax rule. Same
 *  posture as config/expense-categories.ts: regulated content is data behind a
 *  named gate, reviewable as a document, never prose buried in a component.
 */
import type { Pence } from "@/lib/statement-parse/money";

/** One HMRC mileage tier. `throughMiles` null means open-ended. */
export interface MileageTier {
  /** Cumulative mileage this tier extends to; null = no upper bound. */
  throughMiles: number | null;
  pencePerMile: number;
}

/**
 * HMRC approved mileage allowance payments for cars and vans.
 *
 * FIGURES SOURCED FROM gov.uk, NOT FROM AARON, and his confirmation is
 * OUTSTANDING — see the Things task "Get Aaron to confirm the mileage rates and
 * the method-lock switching rule". Same posture as USE_OF_HOME_FLAT_RATE_BANDS.
 *
 * TIERED, not banded. 45p applies to the first 10,000 miles and 25p only to the
 * excess. Treating this as a band lookup (one rate for the whole distance)
 * under-claims by £2,000 at 12,000 miles and nothing on the page would show it.
 */
export const MILEAGE_RATE_TIERS: readonly MileageTier[] = [
  { throughMiles: 10_000, pencePerMile: 45 },
  { throughMiles: null, pencePerMile: 25 },
];

/**
 * Global gate. While false, no mileage AMOUNT may be computed or shown.
 *
 * The method choice and the business miles are still asked and still recorded —
 * they are a customer decision, not a regulated figure, and recording them is
 * what makes the method lock work at all. What withholds is the money.
 */
export const MILEAGE_RATES_SIGNED_OFF = false;

/**
 * The tier arithmetic, INDEPENDENT of the sign-off gate.
 *
 * Split from `mileageClaimPence` so the maths can be asserted unconditionally
 * while the gate is closed — see config/expense-categories.test.ts on why a
 * `if (FLAG) { expect(...) }` guard asserts nothing for its whole useful life.
 * Not for direct use by callers; go through `mileageClaimPence`.
 */
export function tieredMileagePence(businessMiles: number): Pence | null {
  if (!Number.isFinite(businessMiles) || businessMiles < 0) return null;

  let remaining = businessMiles;
  let consumed = 0;
  let total = 0;
  for (const tier of MILEAGE_RATE_TIERS) {
    if (remaining <= 0) break;
    const span =
      tier.throughMiles === null
        ? remaining
        : Math.min(remaining, tier.throughMiles - consumed);
    total += span * tier.pencePerMile;
    consumed += span;
    remaining -= span;
  }
  return Math.round(total);
}

/**
 * The mileage claim for `businessMiles`, or `null` when no claim may be made.
 *
 * Returns null rather than 0 for the reason computeSa103sBoxes does: zero is a
 * positive assertion that the claim is nil, null says we are withholding. The
 * gate is checked HERE so there is exactly one door an amount can leave by.
 */
export function mileageClaimPence(businessMiles: number): Pence | null {
  if (!MILEAGE_RATES_SIGNED_OFF) return null;
  return tieredMileagePence(businessMiles);
}

/**
 * Narratives that mean "cash left the account" rather than "a merchant was paid".
 *
 * ANCHORED AND SPECIFIC, inheriting the NEVER_ALLOWABLE lesson exactly: a bare
 * "cash" matches Cash Converters and Cashflow Solutions Ltd. Matched against the
 * normalised merchant key with `includes`.
 *
 * Error directions are mild both ways here. A false positive asks a cash
 * question about a real merchant (friction). A false negative asks "what does
 * this merchant sell?" about an ATM, which the customer skips — so it
 * under-claims, the safe direction.
 */
export const CASH_WITHDRAWAL_MARKERS: readonly string[] = [
  "cash withdrawal",
  "counter withdrawal",
  "atm withdrawal",
  "cashpoint",
  "link atm",
  "cash machine",
];

/**
 * Aaron's phone private-use steer, shown as GUIDANCE and never prefilled.
 *
 * Prefilling a regulated typical value means the customer accepts a default and
 * the apportionment becomes ours — which is what "we are software not agents"
 * forbids. Display only.
 */
export const PHONE_PRIVATE_USE_GUIDANCE =
  "Most people using a phone for work put personal use at around 10%.";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run config/live-questions.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add config/live-questions.ts config/live-questions.test.ts
git commit -m "feat(live-questions): add the regulated config behind a sign-off gate"
```

---

## Task 2: Domain types and the `Confirmed` constructor

**Files:**
- Create: `lib/live-questions/types.ts`
- Test: `lib/live-questions/types.test.ts`

**Interfaces:**
- Consumes: `Proposal`, `Confirmed`, `MerchantGroup` from `@/lib/expense-categorise/types`; `ExpenseCategoryId` from `@/config/expense-categories`; `Pence`
- Produces: `Evidence`, `QuestionKind`, `Question`, `Answer`, `ConfirmedClaim`, `asConfirmed(proposal, answer)`, `questionId(kind, merchantKey?)`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/types.test.ts
import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import { questionId } from "./types";

describe("questionId", () => {
  it("is stable for the same merchant across separate categoriser runs", () => {
    // THE trap this exists to prevent: derive an id from array position and a
    // re-parse orphans every answer the customer already gave — or worse,
    // matches an old answer to a different merchant.
    expect(questionId("confirm_group", "shell")).toBe(
      questionId("confirm_group", "shell"),
    );
  });

  it("distinguishes kinds for one merchant", () => {
    expect(questionId("confirm_group", "shell")).not.toBe(
      questionId("apportionment", "shell"),
    );
  });

  it("needs no merchant for the case-level questions", () => {
    expect(questionId("use_of_home_hours")).toBe("use_of_home_hours");
  });
});

describe("asConfirmed", () => {
  it("cannot be called without an answer", () => {
    const proposal = asProposal({
      group: {
        merchantKey: "shell",
        exampleDescription: "SHELL 1234",
        lines: [],
        totalPence: 0,
      },
      outcome: { kind: "unplaceable", reason: "unknown" },
    });
    // @ts-expect-error a confirmation cannot be minted without the customer
    // input that justifies it — the whole point of the brand.
    asConfirmed(proposal);
    expect(proposal).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/types.test.ts`
Expected: FAIL — `Cannot find module './types'`

- [ ] **Step 3: Write the implementation**

```ts
// lib/live-questions/types.ts
/**
 * Domain types for the live-questions step, and the ONE constructor that turns
 * a categoriser Proposal into a customer-Confirmed claim.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  Confirmed,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorise/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * Where a claim's support comes from.
 *
 * Cash spend has no document behind it — the statement says CASH. Recompute's
 * second pass and the backup pack both need to tell an assertion apart from a
 * transcribed line, so this rides on EVERY claim, not only cash ones.
 */
export type Evidence = "document" | "customer_assertion";

export type QuestionKind =
  | "motor_method"
  | "confirm_batch"
  | "confirm_group"
  | "place_unknown"
  | "cash_withdrawal"
  | "apportionment"
  | "use_of_home_hours"
  | "missing_vehicle_costs"
  | "capital_item";

/**
 * A question's stable identity.
 *
 * DERIVED FROM THE MERCHANT KEY, never from array position — a re-parse must
 * not orphan answers already given. Case-level questions carry no merchant.
 */
export function questionId(kind: QuestionKind, merchantKey?: string): string {
  return merchantKey === undefined ? kind : `${kind}:${merchantKey}`;
}

export type Question =
  | { id: string; kind: "motor_method" }
  | { id: string; kind: "use_of_home_hours" }
  | { id: string; kind: "missing_vehicle_costs" }
  | {
      id: string;
      kind: "confirm_batch" | "confirm_group" | "capital_item";
      group: MerchantGroup;
      category: ExpenseCategoryId;
      /** The categoriser's customer-safe sentence. Rendered, never regenerated. */
      reason: string;
    }
  | { id: string; kind: "place_unknown" | "cash_withdrawal"; group: MerchantGroup }
  | {
      id: string;
      kind: "apportionment";
      group: MerchantGroup;
      category: ExpenseCategoryId;
    };

export type Answer =
  | { questionId: string; kind: "motor_method"; method: "mileage" | "actuals"; businessMiles: number | null }
  | { questionId: string; kind: "use_of_home_hours"; hoursPerMonth: number }
  | { questionId: string; kind: "missing_vehicle_costs"; additionalPence: Pence | null }
  | { questionId: string; kind: "confirm_batch" | "confirm_group"; accepted: boolean; category: ExpenseCategoryId | null }
  | { questionId: string; kind: "place_unknown"; category: ExpenseCategoryId | null }
  | { questionId: string; kind: "cash_withdrawal"; category: ExpenseCategoryId | null; spentPence: Pence }
  | { questionId: string; kind: "apportionment"; privateUsePercent: number }
  | { questionId: string; kind: "capital_item"; acknowledged: boolean };

/**
 * A claim the customer actually made.
 *
 * The wrapper is not decoration. `category` MAY differ from the proposed one
 * (they picked something else) and `claimablePence` MAY differ from the group
 * total (apportionment, or only part of a cash withdrawal). The branded
 * `proposal` is the proof of confirmation; these fields are what they said.
 */
export interface ConfirmedClaim {
  proposal: Confirmed;
  category: ExpenseCategoryId;
  claimablePence: Pence;
  evidence: Evidence;
}

/**
 * Brand a proposal as customer-confirmed. The ONLY producer of `Confirmed`.
 *
 * Takes the answer, not just the proposal: a confirmation cannot be minted
 * without the customer input that justifies it. Same instinct as
 * `Reconciled<T>` — the unsafe path is unrepresentable, not merely discouraged.
 */
export function asConfirmed(proposal: Proposal, answer: Answer): Confirmed {
  void answer;
  return proposal as Confirmed;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/types.test.ts && npm run typecheck`
Expected: PASS, and typecheck clean (the `@ts-expect-error` must be *used*, i.e. the one-arg call really is an error)

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/types.ts lib/live-questions/types.test.ts
git commit -m "feat(live-questions): add domain types and the Confirmed constructor"
```

---

## Task 3: Cash-withdrawal detection

**Files:**
- Create: `lib/live-questions/cash.ts`
- Test: `lib/live-questions/cash.test.ts`

**Interfaces:**
- Consumes: `CASH_WITHDRAWAL_MARKERS` from `@/config/live-questions`; `MerchantGroup`
- Produces: `isCashWithdrawal(group: MerchantGroup): boolean`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/cash.test.ts
import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { isCashWithdrawal } from "./cash";

function group(merchantKey: string, exampleDescription = merchantKey): MerchantGroup {
  return { merchantKey, exampleDescription, lines: [], totalPence: 0 };
}

describe("isCashWithdrawal", () => {
  it("recognises the common withdrawal narratives", () => {
    expect(isCashWithdrawal(group("cash withdrawal barclays"))).toBe(true);
    expect(isCashWithdrawal(group("link atm withdrawal"))).toBe(true);
  });

  it("does not fire on merchants whose NAME contains cash", () => {
    // The NEVER_ALLOWABLE lesson, inherited: `includes("cash")` is blunt enough
    // to deny a real retailer, and a false positive here is pure friction.
    expect(isCashWithdrawal(group("cash converters"))).toBe(false);
    expect(isCashWithdrawal(group("cashflow solutions ltd"))).toBe(false);
  });

  it("is case-insensitive against the raw narrative", () => {
    expect(isCashWithdrawal(group("atm withdrawal", "ATM WITHDRAWAL HSBC"))).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/cash.test.ts`
Expected: FAIL — `Cannot find module './cash'`

- [ ] **Step 3: Write the implementation**

```ts
// lib/live-questions/cash.ts
/**
 * Cash-withdrawal detection.
 *
 * The categoriser is amount-blind and has NO concept of cash, so an ATM line
 * comes back `unknown` -> `unplaceable` and arrives looking like an unsure
 * merchant. "What does this merchant sell?" is a meaningless question about a
 * cash machine, which is why this gets its own question kind.
 */
import { CASH_WITHDRAWAL_MARKERS } from "@/config/live-questions";
import type { MerchantGroup } from "@/lib/expense-categorise/types";

/** True when this group is money leaving as cash rather than paid to a merchant. */
export function isCashWithdrawal(group: MerchantGroup): boolean {
  const haystacks = [
    group.merchantKey.toLowerCase(),
    group.exampleDescription.toLowerCase(),
  ];
  return CASH_WITHDRAWAL_MARKERS.some((marker) =>
    haystacks.some((text) => text.includes(marker)),
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/cash.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/cash.ts lib/live-questions/cash.test.ts
git commit -m "feat(live-questions): detect cash withdrawals the categoriser cannot express"
```

---

## Task 4: The method lock

**Files:**
- Create: `lib/live-questions/method-lock.ts`
- Test: `lib/live-questions/method-lock.test.ts`

**Interfaces:**
- Produces: `ExpenseMethod`, `MethodLock`, `excludesMotorSpend(lock: MethodLock | null): boolean`, `lockFromAnswer(answer: Answer, taxYear: string, chosenAt: string): MethodLock | null`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/method-lock.test.ts
import { describe, expect, it } from "vitest";
import { excludesMotorSpend, lockFromAnswer } from "./method-lock";

describe("excludesMotorSpend", () => {
  it("excludes every motor cost once mileage is chosen", () => {
    // Aaron: choosing mileage means excluding ALL motor expense INCLUDING
    // capital allowances for the vehicle. Claiming both is the double-claim.
    expect(excludesMotorSpend({ method: "mileage", chosenAt: "2026-08-10", firstTaxYear: "2025/26" })).toBe(true);
  });

  it("keeps motor costs on actuals", () => {
    expect(excludesMotorSpend({ method: "actuals", chosenAt: "2026-08-10", firstTaxYear: "2025/26" })).toBe(false);
  });

  it("keeps motor costs when no choice has been made yet", () => {
    // Absence of a lock is NOT a decision to exclude — it means unasked.
    expect(excludesMotorSpend(null)).toBe(false);
  });
});

describe("lockFromAnswer", () => {
  it("records the year the method was first chosen, for the carry-forward", () => {
    const lock = lockFromAnswer(
      { questionId: "motor_method", kind: "motor_method", method: "mileage", businessMiles: 8_000 },
      "2025/26",
      "2026-08-10T09:00:00.000Z",
    );
    expect(lock).toEqual({ method: "mileage", chosenAt: "2026-08-10T09:00:00.000Z", firstTaxYear: "2025/26" });
  });

  it("ignores any answer that is not the method question", () => {
    expect(lockFromAnswer({ questionId: "use_of_home_hours", kind: "use_of_home_hours", hoursPerMonth: 40 }, "2025/26", "2026-08-10T09:00:00.000Z")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/method-lock.test.ts`
Expected: FAIL — `Cannot find module './method-lock'`

- [ ] **Step 3: Write the implementation**

```ts
// lib/live-questions/method-lock.ts
/**
 * Mileage vs actual motor costs — the customer's choice, and the lock that
 * carries it forward.
 *
 * KEYED ON THE PERSON, NOT THE CASE (see the store): a new tax year means a new
 * lead row, so keying on the case is exactly how a subbie silently switches
 * methods across two returns we filed.
 *
 * THE VEHICLE-CHANGE EXCEPTION IS NOT IMPLEMENTED, on purpose. HMRC's published
 * rule turns on changing VEHICLE, not on changing year; what is recorded from
 * Aaron is only "do not switch between mileage and actuals from year to year".
 * The narrower recorded rule is what ships — inventing an authoritative rule is
 * the failure the sign-off gates exist to prevent. Open with him: see the Things
 * task "Get Aaron to confirm the mileage rates and the method-lock switching rule".
 */
import type { Answer } from "./types";

export type ExpenseMethod = "mileage" | "actuals";

export interface MethodLock {
  method: ExpenseMethod;
  /** ISO timestamp the choice was made. */
  chosenAt: string;
  /** The tax year it was first chosen in, e.g. "2025/26". */
  firstTaxYear: string;
}

/**
 * True when motor spend must be dropped entirely.
 *
 * `null` returns FALSE: no lock means the question has not been asked, which is
 * not the same as a decision to exclude. Collapsing the two would silently
 * discard a legitimate motor claim.
 */
export function excludesMotorSpend(lock: MethodLock | null): boolean {
  return lock?.method === "mileage";
}

/** The lock implied by an answer, or null when the answer is not the method question. */
export function lockFromAnswer(
  answer: Answer,
  taxYear: string,
  chosenAt: string,
): MethodLock | null {
  if (answer.kind !== "motor_method") return null;
  return { method: answer.method, chosenAt, firstTaxYear: taxYear };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/method-lock.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/method-lock.ts lib/live-questions/method-lock.test.ts
git commit -m "feat(live-questions): add the mileage-vs-actuals method lock"
```

---

## Task 5: `buildQuestions` — the derivation

**Files:**
- Create: `lib/live-questions/questions.ts`
- Test: `lib/live-questions/questions.test.ts`

**Interfaces:**
- Consumes: `Question`, `Answer`, `questionId` (Task 2); `isCashWithdrawal` (Task 3); `MethodLock`, `excludesMotorSpend` (Task 4); `EXPENSE_CATEGORIES`, `expenseCategoryById`
- Produces: `buildQuestions(proposals: readonly Proposal[], answers: readonly Answer[], lock: MethodLock | null): readonly Question[]`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/questions.test.ts
import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { buildQuestions } from "./questions";

function proposal(merchantKey: string, outcome: Proposal["outcome"]): Proposal {
  return asProposal({
    group: { merchantKey, exampleDescription: merchantKey.toUpperCase(), lines: [], totalPence: 1_000 },
    outcome,
  });
}

const motor = proposal("shell", { kind: "proposed", category: "motor_and_fuel", confidence: "high", reason: "A fuel retailer." });

describe("buildQuestions", () => {
  it("asks the method question FIRST when motor spend is present and unlocked", () => {
    // It gates whether the other motor questions exist at all, so nothing else
    // may be asked ahead of it.
    const questions = buildQuestions([motor], [], null);
    expect(questions[0]?.kind).toBe("motor_method");
  });

  it("does not re-ask the method question once a lock exists", () => {
    const questions = buildQuestions([motor], [], { method: "actuals", chosenAt: "2026-08-10", firstTaxYear: "2025/26" });
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
  });

  it("drops every motor question when mileage was chosen", () => {
    // The double-claim guard, at the question layer.
    const questions = buildQuestions([motor], [], { method: "mileage", chosenAt: "2026-08-10", firstTaxYear: "2025/26" });
    expect(questions.some((q) => "group" in q && q.group.merchantKey === "shell")).toBe(false);
  });

  it("asks a cash withdrawal as cash, not as an unsure merchant", () => {
    const cash = proposal("cash withdrawal barclays", { kind: "unplaceable", reason: "unknown" });
    const questions = buildQuestions([cash], [], null);
    expect(questions.map((q) => q.kind)).toContain("cash_withdrawal");
    expect(questions.map((q) => q.kind)).not.toContain("place_unknown");
  });

  it("never asks about a never-allowable group", () => {
    // Aaron's deny list is regulated; the customer does not overrule it.
    // Asserted per-merchant, NOT as a total count: `use_of_home_hours` is
    // case-level and always present (see below), so a length assertion here
    // would be testing the wrong thing.
    const fine = proposal("parking fine", { kind: "never_allowable", matched: "parking fine" });
    const questions = buildQuestions([fine], [], null);
    expect(questions.some((q) => "group" in q && q.group.merchantKey === "parking fine")).toBe(false);
    expect(questions.some((q) => q.kind === "use_of_home_hours")).toBe(true);
  });

  it("drops a question once it has been answered", () => {
    const unknown = proposal("acme ltd", { kind: "unplaceable", reason: "unknown" });
    const answered = buildQuestions(
      [unknown],
      [{ questionId: "place_unknown:acme ltd", kind: "place_unknown", category: "materials" }],
      { method: "actuals", chosenAt: "2026-08-10", firstTaxYear: "2025/26" },
    );
    expect(answered.some((q) => "group" in q && q.group.merchantKey === "acme ltd")).toBe(false);
  });

  it("always asks use-of-home, because no bank line can ever reveal it", () => {
    // config/expense-categories.ts on needsCustomerHours: "no bank line reveals
    // how many hours someone worked at their kitchen table". Gating this on a
    // proposal existing would mean NEVER asking it — a silent under-claim.
    expect(buildQuestions([], [], null).some((q) => q.kind === "use_of_home_hours")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/questions.test.ts`
Expected: FAIL — `Cannot find module './questions'`

- [ ] **Step 3: Write the implementation**

```ts
// lib/live-questions/questions.ts
/**
 * Derive the OUTSTANDING question set.
 *
 * A pure function of (proposals, answers, lock) — there is no step array and no
 * state machine. That is forced by the dependencies rather than chosen for
 * elegance: apportionment questions only exist for categories that survived
 * confirmation, and the method choice decides whether motor questions exist at
 * all. Three properties fall out free — resumability, back-editing, and full
 * unit-testability with no rendering.
 */
import { expenseCategoryById } from "@/config/expense-categories";
import type { Proposal } from "@/lib/expense-categorise/types";
import { isCashWithdrawal } from "./cash";
import { excludesMotorSpend, type MethodLock } from "./method-lock";
import { questionId, type Answer, type Question } from "./types";

/** True when any proposal is motor spend, i.e. the method question is relevant. */
function hasMotorSpend(proposals: readonly Proposal[]): boolean {
  return proposals.some(
    (p) => p.outcome.kind === "proposed" && p.outcome.category === "motor_and_fuel",
  );
}

export function buildQuestions(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  lock: MethodLock | null,
): readonly Question[] {
  const answered = new Set(answers.map((a) => a.questionId));
  const questions: Question[] = [];

  // FIRST, unconditionally: the method choice gates the motor questions below.
  if (hasMotorSpend(proposals) && lock === null) {
    const id = questionId("motor_method");
    if (!answered.has(id)) questions.push({ id, kind: "motor_method" });
    // Nothing motor-related can be asked until this is answered, and asking the
    // rest out of order would show questions we may be about to withdraw.
    return questions;
  }

  const dropMotor = excludesMotorSpend(lock);

  for (const { group, outcome } of proposals) {
    // Regulated deny-list hits are stated elsewhere, never asked.
    if (outcome.kind === "never_allowable") continue;

    if (outcome.kind === "unplaceable") {
      const kind = isCashWithdrawal(group) ? "cash_withdrawal" : "place_unknown";
      const id = questionId(kind, group.merchantKey);
      if (!answered.has(id)) questions.push({ id, kind, group });
      continue;
    }

    if (outcome.kind === "capital_item") {
      const id = questionId("capital_item", group.merchantKey);
      if (!answered.has(id)) {
        // Surfaced and set aside — its claim route is the unbuilt AIA/WDA work.
        // Silently dropping it would discard a legitimate relief.
        questions.push({ id, kind: "capital_item", group, category: "other", reason: outcome.reason });
      }
      continue;
    }

    if (dropMotor && outcome.category === "motor_and_fuel") continue;

    const kind = outcome.confidence === "high" ? "confirm_batch" : "confirm_group";
    const id = questionId(kind, group.merchantKey);
    if (!answered.has(id)) {
      questions.push({ id, kind, group, category: outcome.category, reason: outcome.reason });
    }

    // Apportionment only exists for a category the customer has ACCEPTED.
    const accepted = answers.find(
      (a) => a.questionId === id && (a.kind === "confirm_batch" || a.kind === "confirm_group") && a.accepted,
    );
    const category = expenseCategoryById(outcome.category);
    if (accepted && category?.needsCustomerApportionment) {
      const apportionId = questionId("apportionment", group.merchantKey);
      if (!answered.has(apportionId)) {
        questions.push({ id: apportionId, kind: "apportionment", group, category: outcome.category });
      }
    }
  }

  // Case-level questions, after the per-merchant work.
  const homeId = questionId("use_of_home_hours");
  if (!answered.has(homeId)) questions.push({ id: homeId, kind: "use_of_home_hours" });

  // Aaron: for a full-year vehicle, tax/MOT/insurance should appear — their
  // ABSENCE is a question, not a conclusion. Only on actuals, and only when
  // there is evidence of a vehicle at all.
  if (lock?.method === "actuals" && hasMotorSpend(proposals)) {
    const vehicleId = questionId("missing_vehicle_costs");
    if (!answered.has(vehicleId)) questions.push({ id: vehicleId, kind: "missing_vehicle_costs" });
  }

  return questions;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/questions.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/questions.ts lib/live-questions/questions.test.ts
git commit -m "feat(live-questions): derive the outstanding question set"
```

---

## Task 6: `applyAnswers` — three buckets

**Files:**
- Create: `lib/live-questions/apply.ts`
- Test: `lib/live-questions/apply.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–5
- Produces: `AppliedAnswers { confirmed, excluded, outstanding }`, `applyAnswers(proposals, answers, lock): AppliedAnswers`

> **`applyAnswers` handles proposal-derived answers only.** The case-level answers
> (`use_of_home_hours`, `motor_method`, `missing_vehicle_costs`) are persisted for
> the recompute step and are deliberately not turned into claims here. Use of home
> in particular *cannot* be: `ConfirmedClaim` requires a `Confirmed`, which is a
> branded `Proposal`, and a use-of-home claim has no proposal behind it — no bank
> line reveals hours worked at a kitchen table. Forcing it in would mean fabricating
> a synthetic proposal, i.e. inventing a transaction. The type system refusing that
> is the design working.
>
> **Known gap, deliberate:** no task in this plan converts declared hours into money.
> `useOfHomeMonthlyRate` and `USE_OF_HOME_MIN_HOURS_PER_MONTH` already exist in
> `config/expense-categories.ts` and are the recompute step's to call. Recompute is
> out of scope here (see the design spec's Out of Scope section).

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/apply.test.ts
import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { applyAnswers } from "./apply";

function proposal(merchantKey: string, outcome: Proposal["outcome"], totalPence = 10_000): Proposal {
  return asProposal({
    group: { merchantKey, exampleDescription: merchantKey.toUpperCase(), lines: [], totalPence },
    outcome,
  });
}

const motor = proposal("shell", { kind: "proposed", category: "motor_and_fuel", confidence: "high", reason: "Fuel." });
const actuals = { method: "actuals" as const, chosenAt: "2026-08-10", firstTaxYear: "2025/26" };
const mileage = { method: "mileage" as const, chosenAt: "2026-08-10", firstTaxYear: "2025/26" };

describe("applyAnswers", () => {
  it("keeps 'said no' distinct from 'not asked yet'", () => {
    // Collapsing these makes an unasked question read as a declined claim — a
    // silent UNDER-claim, as invisible as the over-claim direction.
    // Asserted PER-MERCHANT, never by total count. `use_of_home_hours` is always
    // outstanding and `missing_vehicle_costs` fires on actuals+motor, so a count
    // assertion would be unsatisfiable in one direction and unfailable in the other.
    const declined = applyAnswers(
      [motor],
      [{ questionId: "confirm_batch:shell", kind: "confirm_batch", accepted: false, category: null }],
      actuals,
    );
    expect(declined.excluded).toHaveLength(1);
    expect(declined.outstanding.some((q) => "group" in q && q.group.merchantKey === "shell")).toBe(false);

    const unasked = applyAnswers([motor], [], actuals);
    expect(unasked.excluded).toHaveLength(0);
    expect(unasked.outstanding.some((q) => "group" in q && q.group.merchantKey === "shell")).toBe(true);
  });

  it("lets no motor proposal reach confirmed when mileage was chosen", () => {
    // THE double-claim guard. Vehicle capital allowances included.
    const applied = applyAnswers(
      [motor],
      [{ questionId: "confirm_batch:shell", kind: "confirm_batch", accepted: true, category: null }],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
  });

  it("reduces a claim by the private-use percentage the customer gave", () => {
    const phone = proposal("vodafone", { kind: "proposed", category: "phone_and_internet", confidence: "high", reason: "Mobile." }, 10_000);
    const applied = applyAnswers(
      [phone],
      [
        { questionId: "confirm_batch:vodafone", kind: "confirm_batch", accepted: true, category: null },
        { questionId: "apportionment:vodafone", kind: "apportionment", privateUsePercent: 10 },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(9_000);
  });

  it("marks cash as an assertion, never as a document", () => {
    const cash = proposal("cash withdrawal barclays", { kind: "unplaceable", reason: "unknown" }, 40_000);
    const applied = applyAnswers(
      [cash],
      [{ questionId: "cash_withdrawal:cash withdrawal barclays", kind: "cash_withdrawal", category: "materials", spentPence: 30_000 }],
      actuals,
    );
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
    expect(applied.confirmed[0]?.claimablePence).toBe(30_000);
  });

  it("never claims a capital item", () => {
    const digger = proposal("plant hire ltd", { kind: "capital_item", reason: "Plant." });
    const applied = applyAnswers(
      [digger],
      [{ questionId: "capital_item:plant hire ltd", kind: "capital_item", acknowledged: true }],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/apply.test.ts`
Expected: FAIL — `Cannot find module './apply'`

- [ ] **Step 3: Write the implementation**

```ts
// lib/live-questions/apply.ts
/**
 * Turn answers into outcomes.
 *
 * THREE buckets, not two. Recompute must distinguish "the customer said no"
 * from "nobody has asked yet" — collapsing them makes an unasked question read
 * as a declined claim, a silent under-claim.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { buildQuestions } from "./questions";
import { excludesMotorSpend, type MethodLock } from "./method-lock";
import { asConfirmed, questionId, type Answer, type ConfirmedClaim, type Question } from "./types";

export interface ExcludedGroup {
  group: MerchantGroup;
  /** Why it is not claimed — shown to the customer and stored in the backup pack. */
  reason: string;
}

export interface AppliedAnswers {
  confirmed: readonly ConfirmedClaim[];
  excluded: readonly ExcludedGroup[];
  outstanding: readonly Question[];
}

/** Reduce `pence` by a private-use percentage. Rounds to whole pence. */
function afterPrivateUse(pence: number, privateUsePercent: number): number {
  return Math.round((pence * (100 - privateUsePercent)) / 100);
}

export function applyAnswers(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  lock: MethodLock | null,
): AppliedAnswers {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const confirmed: ConfirmedClaim[] = [];
  const excluded: ExcludedGroup[] = [];
  const dropMotor = excludesMotorSpend(lock);

  for (const proposal of proposals) {
    const { group, outcome } = proposal;

    if (outcome.kind === "never_allowable") {
      excluded.push({ group, reason: `Never allowable (${outcome.matched}).` });
      continue;
    }

    if (outcome.kind === "capital_item") {
      // Set aside, never claimed here — the AIA/WDA work owns its claim route.
      excluded.push({ group, reason: "Set aside for capital allowances." });
      continue;
    }

    if (outcome.kind === "unplaceable") {
      const answer = byId.get(questionId("cash_withdrawal", group.merchantKey))
        ?? byId.get(questionId("place_unknown", group.merchantKey));
      if (!answer) continue; // outstanding, not excluded
      if (answer.kind === "cash_withdrawal") {
        if (answer.category === null) {
          excluded.push({ group, reason: "Not a business cost." });
          continue;
        }
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category: answer.category,
          claimablePence: answer.spentPence,
          // Cash has NO document behind it. The statement says CASH.
          evidence: "customer_assertion",
        });
        continue;
      }
      if (answer.kind === "place_unknown") {
        if (answer.category === null) {
          excluded.push({ group, reason: "Not a business cost." });
          continue;
        }
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category: answer.category,
          claimablePence: group.totalPence,
          evidence: "customer_assertion",
        });
      }
      continue;
    }

    if (dropMotor && outcome.category === "motor_and_fuel") {
      excluded.push({ group, reason: "Excluded: mileage was claimed instead." });
      continue;
    }

    const confirmId = questionId(
      outcome.confidence === "high" ? "confirm_batch" : "confirm_group",
      group.merchantKey,
    );
    const answer = byId.get(confirmId);
    if (!answer) continue; // outstanding
    if (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group") continue;
    if (!answer.accepted) {
      excluded.push({ group, reason: "The customer said this is not a business cost." });
      continue;
    }

    const category: ExpenseCategoryId = answer.category ?? outcome.category;
    const apportion = byId.get(questionId("apportionment", group.merchantKey));
    const claimablePence =
      apportion?.kind === "apportionment"
        ? afterPrivateUse(group.totalPence, apportion.privateUsePercent)
        : group.totalPence;

    confirmed.push({
      proposal: asConfirmed(proposal, answer),
      category,
      claimablePence,
      evidence: "document",
    });
  }

  return { confirmed, excluded, outstanding: buildQuestions(proposals, answers, lock) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/live-questions/ && npm run typecheck && npm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/apply.ts lib/live-questions/apply.test.ts
git commit -m "feat(live-questions): apply answers into confirmed, excluded and outstanding"
```

---

## Task 7: The two migrations

**Files:**
- Create: `supabase/migrations/20260810120000_live_question_answers.sql`
- Create: `supabase/migrations/20260810130000_expense_method_locks.sql`

**Interfaces:**
- Produces: tables `public.live_question_answers`, `public.expense_method_locks`

> **Before writing:** run `ls supabase/migrations/ | tail -5` and confirm neither 14-digit prefix is taken. A duplicate prefix passes every CI check and kills the deploy at the bookkeeping insert — `test/migrations.test.ts` catches it, so run that test.

- [ ] **Step 1: Write `live_question_answers`**

```sql
-- Live-questions answers — what the CUSTOMER said, which is the authority on
-- what is claimed.
--
-- APPEND-ONLY, and that is not ceremony: these answers ARE the evidence. The
-- backup pack promises to store "every transaction, category, answer, and
-- receipt ... for any HMRC enquiry". An UPDATE destroys the record that promise
-- rests on. Re-answering writes a NEW row; the current answer is the latest per
-- (lead_id, question_id).
--
-- No FKs on lead_id/profile_id, following admin_audit_log: history must not be
-- nullable from under us by a delete elsewhere.

create table if not exists public.live_question_answers (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  -- WHO asserted this. The attributable half of the evidence.
  profile_id uuid not null,
  -- Derived from the merchant key, never from array position — see
  -- lib/live-questions/types.ts questionId(). A positional id would orphan
  -- every answer on a re-parse.
  question_id text not null,
  kind text not null,
  -- The Answer union from lib/live-questions/types.ts. Money is integer pence.
  answer jsonb not null,
  tax_year text not null,
  answered_at timestamptz not null default now()
);

create index if not exists live_question_answers_lead_id_idx
  on public.live_question_answers (lead_id, question_id, answered_at desc);

alter table public.live_question_answers enable row level security;
revoke all on public.live_question_answers from anon, authenticated;

create or replace function public.tg_live_question_answers_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'live_question_answers is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists live_question_answers_append_only on public.live_question_answers;
create trigger live_question_answers_append_only
  before update or delete on public.live_question_answers
  for each statement execute function public.tg_live_question_answers_append_only();

revoke all on function public.tg_live_question_answers_append_only() from public, anon, authenticated;

comment on table public.live_question_answers is
  'Append-only record of customer answers to the live questions. Latest per (lead_id, question_id) wins.';
```

- [ ] **Step 2: Write `expense_method_locks`**

```sql
-- The mileage-vs-actuals method lock.
--
-- KEYED ON profile_id, NOT lead_id. A new tax year means a new lead row, so
-- keying on the case is exactly how a subbie silently switches methods across
-- two returns we filed. Append-only for the same reason as the answers: a
-- changed method is a material event, not a correction to overwrite.

create table if not exists public.expense_method_locks (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null,
  method text not null check (method in ('mileage', 'actuals')),
  first_tax_year text not null,
  chosen_at timestamptz not null default now()
);

create index if not exists expense_method_locks_profile_id_idx
  on public.expense_method_locks (profile_id, chosen_at);

alter table public.expense_method_locks enable row level security;
revoke all on public.expense_method_locks from anon, authenticated;

create or replace function public.tg_expense_method_locks_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'expense_method_locks is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists expense_method_locks_append_only on public.expense_method_locks;
create trigger expense_method_locks_append_only
  before update or delete on public.expense_method_locks
  for each statement execute function public.tg_expense_method_locks_append_only();

revoke all on function public.tg_expense_method_locks_append_only() from public, anon, authenticated;

comment on table public.expense_method_locks is
  'Append-only mileage-vs-actuals choice, keyed on the PERSON so it carries across tax years.';
```

- [ ] **Step 3: Run the migration guard tests**

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS — no duplicate version prefix, no SECURITY DEFINER grant regression

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260810120000_live_question_answers.sql supabase/migrations/20260810130000_expense_method_locks.sql
git commit -m "feat(live-questions): add append-only answer and method-lock tables"
```

---

## Task 8: The store seam

**Files:**
- Create: `lib/live-questions/store.ts`
- Test: `lib/live-questions/store.test.ts`

**Interfaces:**
- Consumes: `getServiceSupabase()` from `@/lib/supabase/server`; `Answer`, `MethodLock`
- Produces: `LiveQuestionStore { listAnswers(leadId): Promise<readonly Answer[]>; saveAnswer(input): Promise<boolean>; getMethodLock(profileId): Promise<MethodLock | null>; saveMethodLock(profileId, lock): Promise<boolean> }`, `getLiveQuestionStore(): LiveQuestionStore`

> Follow `lib/leads/store.ts` exactly: an interface, a Supabase-backed implementation when configured, an in-memory stub otherwise, and call sites that never branch on which is live.

- [ ] **Step 1: Write the failing test** — assert the stub returns only the LATEST answer per `question_id`, since that is the rule the rest of the system depends on

```ts
// lib/live-questions/store.test.ts
import { describe, expect, it } from "vitest";
import { createInMemoryLiveQuestionStore } from "./store";

describe("the in-memory store", () => {
  it("returns only the latest answer per question", async () => {
    // Append-only storage means re-answering adds a row. Anything that reads
    // ALL rows would apply a superseded answer alongside the current one.
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1", profileId: "p-1", taxYear: "2025/26",
      answer: { questionId: "place_unknown:acme", kind: "place_unknown", category: "materials" },
    });
    await store.saveAnswer({
      leadId: "lead-1", profileId: "p-1", taxYear: "2025/26",
      answer: { questionId: "place_unknown:acme", kind: "place_unknown", category: "tools_and_equipment" },
    });
    const answers = await store.listAnswers("lead-1");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ category: "tools_and_equipment" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/store.test.ts`
Expected: FAIL — `Cannot find module './store'`

- [ ] **Step 3: Implement the store**

Mirror `lib/leads/store.ts`. The Supabase read is:

```ts
// Latest-per-question: order by answered_at desc and keep the first sighting of
// each question_id. Doing this in SQL would need a window function through
// PostgREST; the row count per lead is small, so JS is the simpler correct path.
const { data } = await supabase
  .from("live_question_answers")
  .select("question_id, answer, answered_at")
  .eq("lead_id", leadId)
  .order("answered_at", { ascending: false });

const seen = new Set<string>();
const answers: Answer[] = [];
for (const row of data ?? []) {
  if (seen.has(row.question_id)) continue;
  seen.add(row.question_id);
  answers.push(row.answer as Answer);
}
return answers;
```

`getMethodLock` reads `expense_method_locks` for the profile ordered `chosen_at asc` and returns the **first** row — the lock is the *original* choice, and later rows are history, not overrides.

- [ ] **Step 4: Run tests**

Run: `npx vitest run lib/live-questions/ && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/store.ts lib/live-questions/store.test.ts
git commit -m "feat(live-questions): add the answer and method-lock store"
```

---

## Task 9: Customer flag, and take `/dashboard` out of the consent blind spot

**Files:**
- Create: `config/customer-dashboard.ts`
- Modify: `lib/consent/context.tsx` (suppression list), `middleware.ts`
- Test: `lib/consent/context.test.tsx` (extend), `config/customer-dashboard.test.ts`

**Interfaces:**
- Produces: `CUSTOMER_DASHBOARD_ENABLED: boolean`

> **Why this task exists:** CLAUDE.md records the `/dashboard` consent suppression as correct "only because it is *currently* a staff-only placeholder … once it ships, suppressing consent there stops being correct". This task is that event. A customer surface must also not ride `ADMIN_DASHBOARD_ENABLED`.

- [ ] **Step 1: Write the failing test**

```ts
// in lib/consent/context.test.tsx
it("does not suppress the consent banner on the customer dashboard", () => {
  // /dashboard is a CUSTOMER surface from this release. Suppressing consent
  // there is a live UK GDPR gap, and nothing renders wrong when it is.
  expect(isConsentSuppressedPath("/dashboard")).toBe(false);
  expect(isConsentSuppressedPath("/dashboard/questions")).toBe(false);
});

it("still suppresses on the staff surfaces", () => {
  expect(isConsentSuppressedPath("/admin")).toBe(true);
  expect(isConsentSuppressedPath("/login")).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/consent/context.test.tsx`
Expected: FAIL — `/dashboard` is still suppressed

- [ ] **Step 3: Remove `/dashboard` from the suppression list and add the flag**

```ts
// config/customer-dashboard.ts
/**
 * The customer-facing dashboard gate.
 *
 * SEPARATE FROM ADMIN_DASHBOARD_ENABLED on purpose: that flag's promise is
 * "internal staff surface, dark by default", and a customer page must not ride
 * it. Flipping the admin flag must never expose a customer surface, nor the
 * reverse.
 */
export const CUSTOMER_DASHBOARD_ENABLED =
  process.env.CUSTOMER_DASHBOARD_ENABLED === "true";
```

In `middleware.ts`, the early return becomes `if (!ADMIN_DASHBOARD_ENABLED && !CUSTOMER_DASHBOARD_ENABLED) return response;` — the session cookie must refresh for a signed-in customer even when the admin dashboard is dark.

- [ ] **Step 4: Run tests**

Run: `npx vitest run lib/consent/ config/customer-dashboard.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add config/customer-dashboard.ts config/customer-dashboard.test.ts lib/consent/context.tsx lib/consent/context.test.tsx middleware.ts
git commit -m "feat(dashboard): add the customer flag and end the /dashboard consent blind spot"
```

---

## Task 10: Lead adoption by verified email

**Files:**
- Create: `lib/live-questions/adopt.ts`, `lib/live-questions/adopt.test.ts`

**Interfaces:**
- Produces: `AdoptableCase { leadId: string; taxYear: string | null; maskedName: string; capturedAt: string }`, `maskName(name: string): string`, `findAdoptableCases(email: string): Promise<readonly AdoptableCase[]>`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/adopt.test.ts
import { describe, expect, it } from "vitest";
import { maskName } from "./adopt";

describe("maskName", () => {
  it("shows enough to recognise yourself and not enough to learn a stranger's name", () => {
    // The interstitial exists because leads.email is TYPED AT CAPTURE and never
    // verified: one typo'd address and a stranger sees someone else's case. The
    // mask does not prevent that — it makes clicking through a deliberate false
    // claim rather than a silent disclosure.
    // Rule: first character, then ONE star per remaining character. Nothing
    // cleverer — "Sutherland" is ten letters, so S + nine stars.
    expect(maskName("James Sutherland")).toBe("J**** S*********");
  });

  it("handles a single name", () => {
    expect(maskName("James")).toBe("J****");
  });

  it("returns a neutral placeholder rather than throwing on an empty name", () => {
    expect(maskName("")).toBe("(no name on file)");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/adopt.test.ts`
Expected: FAIL — `Cannot find module './adopt'`

- [ ] **Step 3: Implement `maskName` and `findAdoptableCases`**

`findAdoptableCases` selects `id, tax_year, name, created_at` from `leads` where `email` equals the **magic-link-verified** address (case-folded and trimmed), through the service-role client. It never takes an email from a request body — only from the verified session, exactly as `leads.consent_method` is server-determined.

- [ ] **Step 4: Run tests**

Run: `npx vitest run lib/live-questions/ && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/adopt.ts lib/live-questions/adopt.test.ts
git commit -m "feat(dashboard): find a customer's cases by verified email"
```

---

## Task 11: The case overview

**Files:**
- Modify: `app/dashboard/page.tsx`
- Create: `components/dashboard/CaseOverview.tsx`, `components/dashboard/CaseOverview.test.tsx`, `components/dashboard/AdoptionInterstitial.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// components/dashboard/CaseOverview.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CaseOverview } from "./CaseOverview";

describe("CaseOverview", () => {
  it("says we are still reading the statements when nothing is categorised yet", () => {
    // THE distinction that must not collapse: zero questions because we have
    // not started is NOT zero questions because they are done. Getting this
    // wrong tells a subbie their return is complete before we have begun.
    // Assertions use toBeTruthy()/toBeNull(), NOT jest-dom's toBeInTheDocument().
    // This repo has no jest-dom dependency and asserts this way everywhere —
    // see components/admin/NavCountBadge.test.tsx and components/consent/
    // MetaPixel.test.tsx. Reaching for the familiar idiom here costs a
    // dependency and ~98 lockfile lines for one file.
    render(<CaseOverview proposalCount={0} outstanding={[]} />);
    expect(screen.getByText(/still reading your statements/i)).toBeTruthy();
    expect(screen.queryByText(/all done/i)).toBeNull();
  });

  it("says done only when there were proposals and none are outstanding", () => {
    render(<CaseOverview proposalCount={12} outstanding={[]} />);
    expect(screen.getByText(/all done/i)).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/dashboard/CaseOverview.test.tsx`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `CaseOverview` and rewrite `app/dashboard/page.tsx`**

The page: `notFound()` when `CUSTOMER_DASHBOARD_ENABLED` is false; `redirect("/login")` with no session; `findAdoptableCases(verifiedEmail)`; render the interstitial on first adoption, the case picker when several match, and an explanatory panel (not a 404) when none do.

- [ ] **Step 4: Run tests**

Run: `npx vitest run components/dashboard/ && npm run typecheck && npm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/dashboard/page.tsx components/dashboard/
git commit -m "feat(dashboard): replace the placeholder with a customer case overview"
```

---

## Task 12: The question runner and answer route

**Files:**
- Create: `app/dashboard/questions/page.tsx`, `app/api/dashboard/answers/route.ts`, `components/dashboard/QuestionRunner.tsx` + test

- [ ] **Step 1: Write the failing test**

```tsx
// components/dashboard/QuestionRunner.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QuestionRunner } from "./QuestionRunner";

const homeQuestion = { id: "use_of_home_hours", kind: "use_of_home_hours" as const };

describe("QuestionRunner", () => {
  it("accepts 'fewer than 25 hours' as an answer, not a validation error", () => {
    // USE_OF_HOME_MIN_HOURS_PER_MONTH exists because the bands are NOT a
    // continuous function — treating them as one over-claims for exactly the
    // mostly-on-site subbie the method was checked against.
    render(<QuestionRunner questions={[homeQuestion]} onAnswer={() => {}} />);
    expect(screen.getByText(/fewer than 25 hours/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the phone guidance without prefilling it", () => {
    const apportion = {
      id: "apportionment:vodafone",
      kind: "apportionment" as const,
      group: { merchantKey: "vodafone", exampleDescription: "VODAFONE", lines: [], totalPence: 10_000 },
      category: "phone_and_internet" as const,
    };
    render(<QuestionRunner questions={[apportion]} onAnswer={() => {}} />);
    expect(screen.getByText(/around 10%/i)).toBeInTheDocument();
    // Prefilling would make the apportionment OURS, which is what "software not
    // agents" forbids.
    expect(screen.getByRole("spinbutton")).toHaveValue(null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/dashboard/QuestionRunner.test.tsx`
Expected: FAIL — module not found

- [ ] **Step 3: Implement the runner, the page and the route**

`POST /api/dashboard/answers` validates that the `lead_id` in the body is one the **session's verified email** actually owns (re-derive via `findAdoptableCases`; never trust a body-supplied lead id), then inserts one row per answer. The batch sweep posts **one row per merchant group**, never one row for the screen.

- [ ] **Step 4: Run the full suite**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: PASS

- [ ] **Step 5: Update the docs and commit**

Update `CLAUDE.md` (Document Intake: "no live-questions flow" is no longer true) and `.claude/rules/document-intake.md`.

```bash
git add app/dashboard/ app/api/dashboard/ components/dashboard/ CLAUDE.md .claude/rules/document-intake.md
git commit -m "feat(dashboard): ask the live questions and persist every answer"
```

---

## Self-Review

**Spec coverage.** §1 → Tasks 2–6. §2 → Task 1. §3 → Task 5. §4 (nine kinds) → Tasks 2, 5. §5 (cash + evidence) → Tasks 1, 3, 6. §6 (two judgement calls) → Tasks 1, 12. §7 (persistence) → Tasks 7, 8. §8 (method lock) → Tasks 4, 7. §9 (adoption + interstitial) → Tasks 10, 11. §10 (screens) → Tasks 11, 12. §11 (consent) → Task 9. §12 (error handling) → Tasks 6, 11. §13 (tests) — all five load-bearing tests are placed: mileage exclusion (Task 6), the 25h floor (Tasks 1, 12), `question_id` stability (Task 2), the `@ts-expect-error` on `asConfirmed` (Task 2), the consent-suppression assertion (Task 9).

**Placeholder scan.** No TBD/TODO. Tasks 8, 10, 11 and 12 describe implementation prose rather than full code for the Supabase and React layers — deliberate, because each mirrors a named existing file (`lib/leads/store.ts`, `app/upload/[token]/page.tsx`) and the test code that gates them is written in full.

**Type consistency.** `questionId(kind, merchantKey?)` is used identically in Tasks 2, 5 and 6. `MethodLock` fields (`method`, `chosenAt`, `firstTaxYear`) match across Tasks 4, 5, 6 and 7. `ConfirmedClaim` fields (`proposal`, `category`, `claimablePence`, `evidence`) match between Tasks 2 and 6. `excludesMotorSpend` is consumed in Tasks 5 and 6 with the signature defined in Task 4.

**One issue found and fixed inline:** the Task 4 test asserted `excludesMotorSpend(actuals)` as `.toBe(true === false)` — a valid but unreadable way to write `false`, which a reviewer would reasonably flag as an accident. Corrected to `.toBe(false)`.

**One judgement recorded for the implementer.** Task 5's `buildQuestions` returns **early** after emitting `motor_method`, so nothing else is asked until the method is chosen. That is deliberate — the answer decides whether the motor questions exist at all, and showing questions we may be about to withdraw reads as broken software. The cost is one extra round-trip for a subbie with motor spend. If that proves annoying in testing, the fix is to keep the early return and pre-render the *non-motor* questions as a preview, not to drop the ordering guarantee.
