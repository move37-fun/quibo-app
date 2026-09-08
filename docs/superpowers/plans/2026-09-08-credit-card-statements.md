# Credit-card statements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Accept credit-card statements as a third document family — parsed, reconciled on their own printed identity, categorised and recomputed — so a subbie can send a card statement as well as, or instead of, a bank statement for 6 Apr 2025 – 5 Apr 2026.

**Architecture:** A card statement gets its own type, its own reconcile function and its own refusal codes, mirroring how CIS was added alongside bank. The two families converge only *after* each has cleared its own gate, at `CandidateLine`. The batch gate stops chaining every statement into one run and instead assesses one chain per source type.

**Tech Stack:** TypeScript strict, Next.js 16 App Router, Vitest, zod for model-output validation, Supabase (service-role), Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-08-credit-card-statements-design.md`

## Global Constraints

- **British English** in all prose, comments, commit messages and our own identifiers (`normalise`, `categorise`, `behaviour`). Never respell an external identifier.
- **Every money field is `Pence`** (exact integer) from `lib/statement-parse/money.ts`. No floats, no pounds.
- **Money fields are UNSIGNED and SEPARATE**, mirroring the two columns printed on the document. The sign is derived downstream, by us, in exactly one place.
- **A card statement's money fields are named `purchasePence` / `paymentOrCreditPence`** — never `moneyInPence` / `moneyOutPence`. This is the structural mitigation for the inversion trap; renaming them re-opens it silently.
- **Only the `reconcile*` functions may produce a `Reconciled<T>`.** Never cast to it.
- **`assessBatchForGrouping` stays ONE copy.** Every change lands there, never in a caller.
- **`parsed_statements` is append-only** (`tg_parsed_statements_append_only` raises on update/delete). New columns need a `not null default`, never a backfill UPDATE.
- **Never invent an authoritative tax figure.** Only 2025/26 is signed off. Aaron's rulings are quoted, not re-derived.
- `npm run lint` (Biome). **Never `next lint`** — removed in Next 16, silently does nothing.
- Run `npm test`, `npm run typecheck`, `npm run build` before any PR.
- ⚠️ **`npm ci` fails on shell Node 25.** `.nvmrc` pins 24.15.0; the error blames jsdom and leaves a stale `node_modules`, so checks then run green against OLD versions. Check `node -v` first.

---

## File Structure

**Create:**
- `lib/statement-parse/card-statement.ts` — the card family: prompt, response schema, parser, `reconcileCardStatement`, `reconcileCardBatch`.
- `lib/statement-parse/card-statement.test.ts`
- `lib/expense-categorise/candidate-lines.ts` — the convergence seam: `candidateLinesFromBank`, `candidateLinesFromCard`.
- `lib/expense-categorise/candidate-lines.test.ts`
- `lib/expense-categorise/card-bill-payment.ts` — Aaron's first limb: the bank-side exclusion matcher.
- `lib/expense-categorise/card-bill-payment.test.ts`
- `components/bank-statements/CardStatementZone.tsx` — the second drop zone.
- `supabase/migrations/20260908120000_parsed_statements_source_type.sql`

**Modify:**
- `lib/statement-parse/types.ts` — `ParsedCardTransaction`, `ParsedCardStatement`, `CardReconCode`, `CardBatchReconCode`.
- `lib/statement-parse/response-schema.ts` — `CARD_RESPONSE_JSON_SCHEMA`.
- `lib/expense-categorise/merchant.ts` — `groupMoneyOut` → `groupCandidates`, skip logic moved out.
- `lib/expense-categorise/categorise.ts` — route a card bill payment to `never_allowable`.
- `lib/bank-statements/parsed-status.ts` — the chain-aware verdict.
- `lib/bank-statements/pipeline.ts`, `lib/bank-statements/pipeline-steps.ts`, `lib/categorise-review/load.ts`, `lib/live-questions/case-proposals.ts`, `lib/admin/lead-detail.ts` — the five verdict consumers.
- `components/bank-statements/StatementUploadForm.tsx` — period copy, Rich's framing, the card zone.
- `CLAUDE.md`, `.claude/rules/document-intake.md`, `.claude/rules/expense-pipeline.md`.

**Responsibility boundaries.** `card-statement.ts` owns the identity and knows nothing about storage or grouping. `candidate-lines.ts` owns normalisation and is the only place that reads a family-specific money field. `parsed-status.ts` owns "is this batch groupable" and stays the single copy.

---

## ⚠️ TWO CORRECTIONS TO THE SPEC, ruled before execution

Both were found while reading the code to write this plan. The spec is the binding authority, so each deviation is recorded here rather than applied silently.

**1. `CandidateLine` does NOT gain a `source` field.** Spec §4.2 adds one. It is speculative and should not be built:

- `CandidateLine.sourceFileIndex` already identifies the document a line came from, and the file's row carries its `source_type` (Task 7), so `source` is *derivable* rather than new information.
- Its docblock states the field is deliberately **not stored** and deliberately **not part of what reaches the model**, with "keep it that way" written out. A second, redundant provenance field invites drift between two answers to one question.
- Nothing downstream branches on the family after normalisation: grouping, categorisation, the live questions and the recompute all treat a spend line as a spend line. Adding a field no consumer reads is the YAGNI case.

The two constructors already encode the family, which is where that knowledge belongs. **If a surface later genuinely needs to say "on your card", derive it from the file row and add it then.**

**2. The verdict has FIVE call sites, not three.** Spec §8.1 quotes the code's own docblock ("three surfaces must reach the same verdict"). That comment predates the automatic pipeline (#478) and is now stale. The real list, verified 2026-09-08:

| # | Call site | Role |
|---|---|---|
| 1 | `lib/bank-statements/pipeline.ts:685` | the admin categorise route — transmits |
| 2 | `lib/categorise-review/load.ts:71` | `loadBatchReview` — the operator's review table |
| 3 | `lib/live-questions/case-proposals.ts:156` | `loadCaseProposals` — shows a **customer** their totals |
| 4 | `lib/admin/lead-detail.ts:176` | the chain indicator on the admin lead card |
| 5 | `lib/bank-statements/pipeline-steps.ts:64` | the automatic pipeline step |

A plan that changed three of five would leave two call sites broken. Task 5 changes all five and fixes the stale comment.

---

## Task 1: The card statement type and its identity gate

The whole change rests on this task: a card statement reconciles on an identity that is *inverted* relative to the bank one, and nothing may treat the two as interchangeable.

**Files:**
- Modify: `lib/statement-parse/types.ts`
- Create: `lib/statement-parse/card-statement.ts`
- Test: `lib/statement-parse/card-statement.test.ts`

**Interfaces:**
- Consumes: `Pence`, `sumPence`, `formatPence` (`lib/statement-parse/money.ts`); `UnreadableNote`, `Reconciled<T>`, `ReconOutcome`, `ReconIssue` (`lib/statement-parse/types.ts`).
- Produces: `ParsedCardTransaction`, `ParsedCardStatement`, `CardReconCode`, `reconcileCardStatement(statement) → ReconOutcome<ParsedCardStatement, CardReconCode>`.

- [ ] **Step 1: Add the types**

In `lib/statement-parse/types.ts`, after the bank types. Update the file's opening docblock too — it says "Two document families, two gates"; it is now three.

```ts
/**
 * One transcribed credit-card statement line.
 *
 * ⚠️ THE MONEY FIELDS ARE DELIBERATELY NOT NAMED `moneyIn` / `moneyOut`, AND
 * RENAMING THEM RE-OPENS A DEFECT THAT RECONCILES PERFECTLY.
 *
 * A bank statement's identity is `opening + moneyIn − moneyOut = closing`. A
 * card's is `previous + purchases − payments = new`. The two are INVERTED: on a
 * card, a purchase increases what is owed. Map a card's two printed columns onto
 * the bank field names and the arithmetic still closes — while recording every
 * material purchase as INCOME and the card bill payment as the EXPENSE. It would
 * earn the `Reconciled` brand, which exists to stop exactly that.
 *
 * Distinct names make the wrong reading a type error instead of a convention
 * somebody has to remember.
 */
export interface ParsedCardTransaction {
  /**
   * The PURCHASE date as printed — Aaron's ruling of 2026-09-04, thread "Two
   * quick ones — monthly pay, and credit cards". NEVER the posting date, and
   * never inferred: a line showing only a posting date goes in `unreadable`.
   */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /** A purchase or charge. Increases what is owed. Unsigned, or null. */
  purchasePence: Pence | null;
  /**
   * A payment or refund. Reduces what is owed. Unsigned, or null.
   *
   * NEVER AN EXPENSE. Aaron: "The repayment of the credit card is just settling
   * the credit card liability." `candidateLinesFromCard` emits nothing for these.
   */
  paymentOrCreditPence: Pence | null;
}

/** One credit-card statement, transcribed. Nothing here is computed. */
export interface ParsedCardStatement {
  /** Card label as printed, e.g. "Barclaycard Platinum". */
  cardLabel: string | null;
  /** Statement period, ISO dates. Needed to order a chain — see reconcileCardBatch. */
  periodStart: string | null;
  periodEnd: string | null;
  /** Balance brought forward, as printed. */
  previousBalancePence: Pence | null;
  /** Balance carried forward, as printed. */
  newBalancePence: Pence | null;
  transactions: readonly ParsedCardTransaction[];
  unreadable: readonly UnreadableNote[];
}

/** Why a credit-card statement failed its own balance gate. */
export type CardReconCode =
  /** previous + purchases − payments ≠ new. Carries the signed discrepancy. */
  | "balance_mismatch"
  /** The model declared a gap. Fails even if the arithmetic happens to close. */
  | "declared_unreadable"
  /** No previous and/or new balance printed — "cannot reconcile", not "failed". */
  | "missing_balances";
```

- [ ] **Step 2: Write the failing tests**

Create `lib/statement-parse/card-statement.test.ts`. **The first test is the most important in the change** — it is the guard against the inversion.

```ts
import { describe, expect, it } from "vitest";
import { reconcileCardStatement } from "./card-statement";
import type { ParsedCardStatement } from "./types";

/** A card statement that reconciles on its own identity. Hand-built: generated
 *  specimens land `unreconciled` with no visible error. */
function statement(
  over: Partial<ParsedCardStatement> = {},
): ParsedCardStatement {
  return {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2026-03-06",
    periodEnd: "2026-04-05",
    previousBalancePence: 20_000,
    newBalancePence: 45_000,
    // 20000 + (30000 purchases) − (5000 payment) = 45000
    transactions: [
      {
        date: "2026-03-20",
        description: "TRAVIS PERKINS",
        purchasePence: 30_000,
        paymentOrCreditPence: null,
      },
      {
        date: "2026-03-25",
        description: "PAYMENT RECEIVED THANK YOU",
        purchasePence: null,
        paymentOrCreditPence: 5_000,
      },
    ],
    unreadable: [],
    ...over,
  };
}

describe("reconcileCardStatement", () => {
  it("reconciles a statement that closes on the card identity", () => {
    const outcome = reconcileCardStatement(statement());
    expect(outcome.status).toBe("reconciled");
  });

  // ⚠️ THE LOAD-BEARING TEST. These figures close only under the BANK identity
  // (previous + payments − purchases = new). If a refactor ever routes a card
  // statement through the bank gate, or renames these fields to the bank ones,
  // this is the test that fails instead of a customer getting a return where
  // every material purchase was counted as income.
  it("REFUSES a statement that closes only under the inverted bank identity", () => {
    const inverted = statement({
      previousBalancePence: 20_000,
      // 20000 + 5000 − 30000 = −5000 under the bank identity
      newBalancePence: -5_000,
    });

    const outcome = reconcileCardStatement(inverted);

    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("balance_mismatch");
  });

  it("reports missing_balances when a balance is not printed", () => {
    const outcome = reconcileCardStatement(
      statement({ previousBalancePence: null }),
    );
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("missing_balances");
  });

  it("fails a declared unreadable note EVEN WHEN the sums close", () => {
    const outcome = reconcileCardStatement(
      statement({
        unreadable: [{ where: "row 4, amount", reason: "digit obscured by a fold" }],
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("declared_unreadable");
  });

  it("carries the signed discrepancy, which is often the missing line's value", () => {
    const outcome = reconcileCardStatement(
      statement({ newBalancePence: 46_000 }),
    );
    if (outcome.status !== "unreconciled") throw new Error("expected a failure");
    const mismatch = outcome.issues.find((i) => i.code === "balance_mismatch");
    expect(mismatch?.discrepancyPence).toBe(1_000);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run lib/statement-parse/card-statement.test.ts`
Expected: FAIL — cannot resolve `./card-statement`.

⚠️ The PostToolUse quality hook typechecks every `.ts` edit, so you cannot sit in a red state between steps. Treat the hook's error as this step's "verify it fails".

- [ ] **Step 4: Implement the gate**

Create `lib/statement-parse/card-statement.ts`. Mirror `bank-statement.ts`'s structure and docblock density.

```ts
/**
 * The credit-card document family: prompt, validation, and the identity gate.
 *
 * The THIRD family, after bank and CIS. It exists as its own module rather than
 * an option on the bank parser because the arithmetic identity is INVERTED — see
 * the warning on `ParsedCardTransaction`.
 *
 * Aaron's ruling of 2026-09-04 is what makes this family necessary at all:
 * "we need to take them from the transactions on the credit card statement."
 */
import { formatPence, sumPence, type Pence } from "./money";
import type {
  CardReconCode,
  ParsedCardStatement,
  ReconIssue,
  ReconOutcome,
  Reconciled,
} from "./types";

/**
 * Prove a card statement against the identity printed on its face:
 *
 *   previous balance + purchases and charges − payments and credits = new balance
 *
 * NO SLACK. The 1p allowance on the CIS deduction identity is specific to a rate
 * computation and has no analogue here — this is pure addition over printed
 * figures, exactly like the bank gate.
 *
 * A declared `unreadable` entry fails the gate EVEN IF the sums close. If the
 * model told us it could not read a line and the arithmetic still balances, it
 * absorbed that line somewhere — a silent, self-consistent error, which is worse
 * than an open mismatch.
 */
export function reconcileCardStatement(
  statement: ParsedCardStatement,
): ReconOutcome<ParsedCardStatement, CardReconCode> {
  const issues: ReconIssue<CardReconCode>[] = [];

  if (statement.unreadable.length > 0) {
    issues.push({
      code: "declared_unreadable",
      detail: `the model reported ${statement.unreadable.length} place(s) it could not read, so lines may be missing`,
      discrepancyPence: null,
    });
  }

  const previous = statement.previousBalancePence;
  const next = statement.newBalancePence;

  if (previous === null || next === null) {
    // Distinct from a mismatch on purpose: a photo of a middle page is a
    // user-side problem with a different remedy (ask for the full statement),
    // not a sign the model got anything wrong.
    issues.push({
      code: "missing_balances",
      detail:
        "the statement did not show both a previous and a new balance, so it cannot be reconciled",
      discrepancyPence: null,
    });
  } else {
    const purchases = sumPence(
      statement.transactions.map((line) => line.purchasePence ?? 0),
    );
    const payments = sumPence(
      statement.transactions.map((line) => line.paymentOrCreditPence ?? 0),
    );
    // Purchases ADD to what is owed and payments SUBTRACT — the opposite of the
    // bank identity. Getting this the wrong way round still closes for some
    // inputs, which is why there is a test dedicated to the inverted case.
    const expected = previous + purchases - payments;
    const discrepancy = next - expected;

    if (discrepancy !== 0) {
      issues.push({
        code: "balance_mismatch",
        detail: `the transcribed lines do not account for the balance movement: the printed new balance is ${formatPence(
          next,
        )} but the lines give ${formatPence(expected)}`,
        discrepancyPence: discrepancy,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statement, issues };
  return {
    status: "reconciled",
    statement: statement as Reconciled<ParsedCardStatement>,
    issues: [],
  };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/statement-parse/card-statement.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/statement-parse/types.ts lib/statement-parse/card-statement.ts lib/statement-parse/card-statement.test.ts
git commit -m "feat(statement-parse): reconcile a credit-card statement on its own identity"
```

---

## Task 2: The card chain — `reconcileCardBatch`

A chain of card statements needs the same continuity proof a chain of bank statements gets: a missing month understates expenses and therefore the refund.

**Files:**
- Modify: `lib/statement-parse/types.ts` (add `CardBatchReconCode`)
- Modify: `lib/statement-parse/card-statement.ts`
- Test: `lib/statement-parse/card-statement.test.ts`

**Interfaces:**
- Consumes: Task 1's `reconcileCardStatement`, `ParsedCardStatement`; `isoDateToUtcDays` (`lib/statement-parse/protocol.ts`).
- Produces: `reconcileCardBatch(statements) → CardBatchReconOutcome`, shaped exactly like `BatchReconOutcome` but over `ParsedCardStatement`.

- [ ] **Step 1: Add the batch code union**

```ts
/** Why a chain of credit-card statements failed to join into one continuous run. */
export type CardBatchReconCode =
  /** Nothing was supplied. Fails closed — an empty chain is not a reconciled year. */
  | "empty_chain"
  /** A member statement did not pass its own gate. */
  | "statement_unreconciled"
  /** A statement lacks the period dates needed to order and chain it. */
  | "missing_period"
  /** One statement's new balance ≠ the next one's previous balance. */
  | "chain_break"
  /** Calendar days are missing between two statements — the missing-month case. */
  | "period_gap"
  /** Two statements cover overlapping days, so purchases may be double-counted. */
  | "period_overlap";
```

⚠️ `empty_chain`, not `empty_batch`. A batch may legitimately hold zero *card* statements now that a bank-only submission is still valid — the emptiness that fails closed is a chain's, not the batch's. Task 5 relies on that distinction.

- [ ] **Step 2: Write the failing tests**

Append to `lib/statement-parse/card-statement.test.ts`, reusing the `statement()` helper.

```ts
describe("reconcileCardBatch", () => {
  /** Two consecutive months whose balances join: 20000→45000→60000. */
  function consecutive(): ParsedCardStatement[] {
    return [
      statement(),
      statement({
        periodStart: "2026-04-06",
        periodEnd: "2026-05-05",
        previousBalancePence: 45_000,
        newBalancePence: 60_000,
        transactions: [
          {
            date: "2026-04-10",
            description: "SCREWFIX",
            purchasePence: 15_000,
            paymentOrCreditPence: null,
          },
        ],
      }),
    ];
  }

  it("reconciles a consecutive, joining chain", () => {
    expect(reconcileCardBatch(consecutive()).status).toBe("reconciled");
  });

  it("fails closed on an empty chain", () => {
    const outcome = reconcileCardBatch([]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("empty_chain");
  });

  it("catches a broken balance join", () => {
    const [first, second] = consecutive();
    const outcome = reconcileCardBatch([
      first,
      { ...second, previousBalancePence: 44_000, newBalancePence: 59_000 },
    ]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("chain_break");
  });

  it("catches a missing month even when the balances happen to join", () => {
    const [first] = consecutive();
    // Skips April entirely: period starts in May, balances still line up.
    const outcome = reconcileCardBatch([
      first,
      statement({
        periodStart: "2026-05-06",
        periodEnd: "2026-06-05",
        previousBalancePence: 45_000,
        newBalancePence: 45_000,
        transactions: [],
      }),
    ]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("period_gap");
  });

  it("catches overlapping periods, which would double-count purchases", () => {
    const [first] = consecutive();
    const outcome = reconcileCardBatch([first, statement()]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("period_overlap");
  });
});
```

- [ ] **Step 3: Run to verify they fail**

Run: `npx vitest run lib/statement-parse/card-statement.test.ts`
Expected: FAIL — `reconcileCardBatch` is not exported.

- [ ] **Step 4: Implement**

Read `reconcileBankBatch` (`lib/statement-parse/bank-statement.ts:338`) and mirror it exactly: member gate first, then order by period, then walk adjacent pairs checking the balance join and the calendar join. Substitute `previousBalancePence` / `newBalancePence` for `openingBalancePence` / `closingBalancePence`, and `empty_chain` for `empty_batch`.

```ts
/**
 * Prove a CHAIN of card statements joins into one continuous run.
 *
 * The two checks are complementary, not redundant — the same argument as the
 * bank batch gate:
 *   - the BALANCE join catches a missing month that had transactions;
 *   - the CALENDAR join catches a missing month whose transactions happened to
 *     net to zero, where the balances would still line up.
 *
 * ⚠️ ONE CARD, ONE CHAIN. This function must never be handed statements from two
 * different cards, and never a mix of families: joining one card's new balance to
 * another card's previous balance is meaningless arithmetic that can coincidentally
 * pass. Callers group before calling — see `assessBatchForGrouping`.
 */
export function reconcileCardBatch(
  statements: readonly ParsedCardStatement[],
): CardBatchReconOutcome {
  // … mirror of reconcileBankBatch, with the card fields and `empty_chain`.
}
```

Add the `CardBatchReconOutcome` type alongside `BatchReconOutcome` in `types.ts`, over `ParsedCardStatement` and `CardBatchReconCode`.

- [ ] **Step 5: Run to verify they pass**

Run: `npx vitest run lib/statement-parse/card-statement.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/statement-parse/
git commit -m "feat(statement-parse): chain credit-card statements with balance and calendar joins"
```

---

## Task 3: The card parse contract — prompt, schema, and `source_mismatch`

**Files:**
- Modify: `lib/statement-parse/card-statement.ts`
- Modify: `lib/statement-parse/response-schema.ts`
- Test: `lib/statement-parse/card-statement.test.ts`

**Interfaces:**
- Consumes: `buildPrompt`, `unreadableSchema`, `toUnreadableNotes`, `extractJsonObject`, `isIsoDate`, `describeSchemaError` (`lib/statement-parse/protocol.ts`); `parseAmountToPence` (`money.ts`).
- Produces: `buildCardStatementPrompt()`, `cardResponseSchema`, `parseCardStatementResponse(raw) → ParseResult<ParsedCardStatement>`, `CARD_RESPONSE_JSON_SCHEMA`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("parseCardStatementResponse", () => {
  it("accepts a well-formed response and keeps the printed purchase date", () => {
    const raw = JSON.stringify({
      cardLabel: "Barclaycard Platinum",
      periodStart: "2026-03-06",
      periodEnd: "2026-04-05",
      previousBalance: "200.00",
      newBalance: "450.00",
      documentKind: "credit_card_statement",
      transactions: [
        { date: "2026-03-20", description: "TRAVIS PERKINS", purchase: "300.00" },
        { date: "2026-03-25", description: "PAYMENT RECEIVED", paymentOrCredit: "50.00" },
      ],
      unreadable: [],
    });

    const result = parseCardStatementResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.transactions[0]?.date).toBe("2026-03-20");
    expect(result.value.transactions[0]?.purchasePence).toBe(30_000);
    expect(result.value.transactions[1]?.paymentOrCreditPence).toBe(5_000);
  });

  it("rejects a line carrying BOTH a purchase and a payment", () => {
    const raw = JSON.stringify({
      cardLabel: null, periodStart: null, periodEnd: null,
      previousBalance: "0.00", newBalance: "0.00",
      documentKind: "credit_card_statement",
      transactions: [
        { date: "2026-03-20", description: "X", purchase: "1.00", paymentOrCredit: "1.00" },
      ],
      unreadable: [],
    });
    expect(parseCardStatementResponse(raw).ok).toBe(false);
  });

  it("rejects a line carrying NEITHER", () => {
    const raw = JSON.stringify({
      cardLabel: null, periodStart: null, periodEnd: null,
      previousBalance: "0.00", newBalance: "0.00",
      documentKind: "credit_card_statement",
      transactions: [{ date: "2026-03-20", description: "X" }],
      unreadable: [],
    });
    expect(parseCardStatementResponse(raw).ok).toBe(false);
  });

  // ⚠️ NEVER A SILENT RE-ROUTE. A bank statement parsed as a card statement is
  // exactly how the wrong identity gets applied.
  it("refuses a document the model says is not a card statement", () => {
    const raw = JSON.stringify({
      cardLabel: null, periodStart: null, periodEnd: null,
      previousBalance: "0.00", newBalance: "0.00",
      documentKind: "bank_statement",
      transactions: [], unreadable: [],
    });
    const result = parseCardStatementResponse(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/source_mismatch/);
  });
});

describe("buildCardStatementPrompt", () => {
  it("asks for the purchase date and names the posting date as wrong", () => {
    const prompt = buildCardStatementPrompt();
    expect(prompt).toMatch(/purchase date/i);
    expect(prompt).toMatch(/posting date/i);
  });

  it("leaks no reconciliation hint", () => {
    const prompt = buildCardStatementPrompt().toLowerCase();
    for (const marker of RECONCILIATION_LEAK_MARKERS) {
      expect(prompt).not.toContain(marker.toLowerCase());
    }
  });
});
```

⚠️ The leak test mirrors the existing bank and CIS prompt tests: the model must **transcribe**, never be told the identity we will check it against, or it will make the sums close.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/statement-parse/card-statement.test.ts`
Expected: FAIL — the three symbols are not exported.

- [ ] **Step 3: Implement the prompt**

```ts
/** The prompt for one credit-card statement image or PDF page. */
export function buildCardStatementPrompt(): string {
  return buildPrompt({
    role: "You are transcribing a UK CREDIT CARD statement. Record only what is printed on the document.",
    shape: `{
  "documentKind": "credit_card_statement" | "bank_statement" | "other",
  "cardLabel": string | null,
  "periodStart": "YYYY-MM-DD" | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "previousBalance": string | null,
  "newBalance": string | null,
  "transactions": [
    { "date": "YYYY-MM-DD", "description": string, "purchase": string | null, "paymentOrCredit": string | null }
  ],
  "unreadable": [{ "where": string, "reason": string }]
}`,
    specificRules: `Credit card specific rules:
- "documentKind": say what this document actually is. If it is not a credit card statement, set it accordingly and return an empty "transactions" array. Do not try to transcribe it as one.
- "date" is the PURCHASE or TRANSACTION date printed for that line, NOT the posting date. Many statements print both; use the purchase date. If only a posting date is printed for a line, record that line in "unreadable" instead.
- "purchase" is a purchase, charge, fee or interest — anything that INCREASES the amount owed.
- "paymentOrCredit" is a payment, refund or credit — anything that REDUCES the amount owed. Statements often mark these "CR".
- Exactly one of "purchase" and "paymentOrCredit" per line. Never both, never neither.
- Some statements print a single amount column with credits marked "CR" rather than two columns. Use the "CR" marker to decide which field a line belongs in. If a line's direction is not marked and not otherwise clear, record it in "unreadable" rather than choosing.
- "previousBalance" is the balance brought forward; "newBalance" is the balance carried forward.`,
  });
}
```

⚠️ **The single-column "CR" case is real and is why the direction rule is explicit.** UK card statements vary more in layout than current accounts. A model asked to infer direction from the sign of a number will guess, and a guessed direction is the inversion arriving one line at a time.

- [ ] **Step 4: Implement the schema and parser**

Mirror `parseBankStatementResponse` (`bank-statement.ts:160`). Two card-specific additions:

```ts
export const cardResponseSchema = z.object({
  documentKind: z.enum(["credit_card_statement", "bank_statement", "other"]),
  cardLabel: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  previousBalance: z.string().nullable(),
  newBalance: z.string().nullable(),
  transactions: z.array(
    z.object({
      date: z.string(),
      description: z.string(),
      purchase: z.string().nullish(),
      paymentOrCredit: z.string().nullish(),
    }),
  ),
  unreadable: unreadableSchema,
});
```

In `parseCardStatementResponse`, before any field mapping:

```ts
  // A card statement parsed as a bank statement (or the reverse) is how the wrong
  // arithmetic identity gets applied to a document, so a disagreement between the
  // drop zone the customer used and what the model actually read is a REFUSAL.
  // Never a silent re-route.
  if (parsed.documentKind !== "credit_card_statement") {
    return {
      ok: false,
      error: `source_mismatch: the model read this as "${parsed.documentKind}", not a credit card statement`,
    };
  }
```

Then reject a line with both or neither money field, exactly as the bank parser does.

Add to `lib/statement-parse/response-schema.ts`, beside the other two:

```ts
export const CARD_RESPONSE_JSON_SCHEMA: Record<string, unknown> =
  /* the JSON-schema mirror of cardResponseSchema, following BANK_RESPONSE_JSON_SCHEMA */;
```

- [ ] **Step 5: Run to verify they pass**

Run: `npx vitest run lib/statement-parse/`
Expected: PASS. The whole directory, because `response-schema.test.ts` asserts the schemas stay in step with their zod counterparts — check whether it enumerates the families and add the card one if so.

- [ ] **Step 6: Commit**

```bash
git add lib/statement-parse/
git commit -m "feat(statement-parse): a card parse contract that refuses the wrong document kind"
```

---

## Task 4: The convergence seam — normalise after the gate

**Files:**
- Create: `lib/expense-categorise/candidate-lines.ts`
- Create: `lib/expense-categorise/candidate-lines.test.ts`
- Modify: `lib/expense-categorise/merchant.ts`
- Modify: `lib/bank-statements/pipeline.ts` (line ~716), `lib/categorise-review/load.ts` (line ~112)

**Interfaces:**
- Consumes: `Reconciled<ParsedBankStatement>`, `Reconciled<ParsedCardStatement>`, `CandidateLine`.
- Produces: `candidateLinesFromBank(statement, sourceFileIndex?) → readonly CandidateLine[]`, `candidateLinesFromCard(...)`, and `groupCandidates(lines) → readonly MerchantGroup[]` replacing `groupMoneyOut`.

⚠️ **`CandidateLine` is UNCHANGED** — see "Two corrections to the spec" above. Do not add a `source` field.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import {
  candidateLinesFromBank,
  candidateLinesFromCard,
} from "./candidate-lines";
// Fixtures: reuse the shapes from lib/statement-parse/*.test.ts, cast through
// the reconcile functions so the brand is earned rather than asserted.

describe("candidateLinesFromCard", () => {
  it("emits a line for a purchase, dated at the PURCHASE date", () => {
    // Aaron, 2026-09-04: card spend is dated at the card purchase.
    // ⚠️ Under the cash basis an expense normally falls in the year it is PAID.
    // This ruling overrides that: a purchase on 2026-03-20 settled in April 2026
    // belongs to 2025/26. Do not "correct" this to the bill-payment date — doing
    // so silently moves expenses out of the claim year and shrinks the refund.
    const lines = candidateLinesFromCard(reconciledCard());
    expect(lines).toHaveLength(1);
    expect(lines[0]?.date).toBe("2026-03-20");
    expect(lines[0]?.moneyOutPence).toBe(30_000);
  });

  it("emits NOTHING for a payment or credit", () => {
    // Aaron: "Paying a credit card off shouldn't be an allowable expense."
    // Enforced by construction: settling a card never produces a candidate line.
    const lines = candidateLinesFromCard(reconciledCardPaymentOnly());
    expect(lines).toEqual([]);
  });

  it("carries the source file index when a resolver supplies one", () => {
    expect(candidateLinesFromCard(reconciledCard(), 2)[0]?.sourceFileIndex).toBe(2);
  });
});

describe("candidateLinesFromBank", () => {
  it("emits money-out lines only, skipping money in", () => {
    const lines = candidateLinesFromBank(reconciledBankWithIncome());
    expect(lines.map((l) => l.description)).toEqual(["TRAVIS PERKINS"]);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/expense-categorise/candidate-lines.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the constructors**

```ts
/**
 * Normalise a reconciled statement into the spend lines that may be categorised.
 *
 * THIS IS WHERE THE TWO DOCUMENT FAMILIES CONVERGE, AND IT IS DELIBERATELY AFTER
 * BOTH GATES. Before reconciliation the families cannot be mixed: their arithmetic
 * identities are inverted (see `ParsedCardTransaction`). After it, a card purchase
 * and a bank money-out line are the same fact — money the trade spent, on a date,
 * with a narrative — so one grouping and one classification path serves both.
 *
 * Each constructor takes a `Reconciled<T>`, which is what keeps an unreconciled
 * figure out of the expense set: the brand can only come from a `reconcile*`
 * function, so there is no path from a failed gate to a candidate line.
 */
export function candidateLinesFromBank(
  statement: Reconciled<ParsedBankStatement>,
  sourceFileIndex: number | null = null,
): readonly CandidateLine[] {
  const lines: CandidateLine[] = [];
  for (const transaction of statement.transactions) {
    // Money IN is income, not spend. Skipped here rather than in the grouping
    // loop so each family states its own rule about which column is a cost.
    if (transaction.moneyOutPence === null) continue;
    lines.push({
      date: transaction.date,
      description: transaction.description,
      moneyOutPence: transaction.moneyOutPence,
      sourceFileIndex,
    });
  }
  return lines;
}

export function candidateLinesFromCard(
  statement: Reconciled<ParsedCardStatement>,
  sourceFileIndex: number | null = null,
): readonly CandidateLine[] {
  const lines: CandidateLine[] = [];
  for (const transaction of statement.transactions) {
    // ⚠️ AARON'S RULING, ENFORCED BY CONSTRUCTION: a payment or credit produces
    // NO candidate line, so a card bill payment cannot become an expense. There
    // is no rule to remember and no flag to forget.
    if (transaction.purchasePence === null) continue;
    lines.push({
      // The PURCHASE date. See the test — this deliberately departs from the
      // cash basis's usual "when paid".
      date: transaction.date,
      description: transaction.description,
      moneyOutPence: transaction.purchasePence,
      sourceFileIndex,
    });
  }
  return lines;
}
```

- [ ] **Step 4: Turn `groupMoneyOut` into `groupCandidates`**

In `lib/expense-categorise/merchant.ts`, change the signature to take already-normalised lines and delete the money-out skip and the resolver (both now live in Task 4's constructors):

```ts
/**
 * Group normalised spend lines by merchant key.
 *
 * Renamed from `groupMoneyOut` when credit-card statements arrived: it no longer
 * knows what a "money out" column is, because two document families disagree
 * about which of their columns is a cost. It receives lines that are already
 * spend — see lib/expense-categorise/candidate-lines.ts.
 */
export function groupCandidates(
  lines: readonly CandidateLine[],
): readonly MerchantGroup[] {
  const byKey = new Map<string, { example: string; lines: CandidateLine[] }>();

  for (const line of lines) {
    const key = normaliseNarrative(line.description);
    const existing = byKey.get(key);
    if (existing) existing.lines.push(line);
    else byKey.set(key, { example: line.description, lines: [line] });
  }

  const groups: MerchantGroup[] = [];
  for (const [merchantKey, { example, lines: grouped }] of byKey) {
    groups.push({
      merchantKey,
      exampleDescription: example,
      lines: grouped,
      totalPence: sumPence(grouped.map((line) => line.moneyOutPence)),
    });
  }

  // Largest spend first. Tie-break on the key so the order is fully determined
  // rather than depending on Map insertion order for equal totals.
  return groups.sort(
    (a, b) =>
      b.totalPence - a.totalPence || a.merchantKey.localeCompare(b.merchantKey),
  );
}
```

- [ ] **Step 5: Update the two call sites**

`lib/bank-statements/pipeline.ts:716` — was `groupMoneyOut(verdict.statements)`:

```ts
  const groups = groupCandidates(candidateLinesForVerdict(verdict));
```

`lib/categorise-review/load.ts:112` — was `groupMoneyOut(verdict.statements, resolveSourceIndex)`:

```ts
  const groups = groupCandidates(candidateLinesForVerdict(verdict, resolveSourceIndex));
```

Add `candidateLinesForVerdict` in `candidate-lines.ts`, which walks the verdict's chains and dispatches to the right constructor per family. It depends on Task 5's verdict shape, so **do Task 5 before this step** if the two are split across implementers — or write it against the chain shape Task 5 specifies.

⚠️ `resolveSourceIndex` stays a **resolver parameter, not a field on the statement types**. Its docblock explains why: `ParsedBankStatement` carries transcribed content and no file identity, and it is what gets stored. That argument holds unchanged for cards.

- [ ] **Step 6: Fix the stale references**

`lib/admin/lead-detail.ts` reasons about `groupMoneyOut`'s result in comments at lines ~132 and ~229 without calling it, and `lib/bank-statements/parsed-status.ts`'s docblock names it too. Update all three to `groupCandidates` and re-read what they claim — the behaviour they describe has moved.

- [ ] **Step 7: Run the tests**

Run: `npm test`
Expected: PASS. Existing `merchant.test.ts` cases that fed statements now feed lines — update them rather than reintroducing the old signature.

- [ ] **Step 8: Commit**

```bash
git add lib/expense-categorise/ lib/bank-statements/ lib/categorise-review/ lib/admin/lead-detail.ts
git commit -m "refactor(expense-categorise): normalise both statement families into candidate lines"
```

---

## Task 5: The chain-aware batch gate, and all five consumers

The gate currently chains **every** reconciled statement into one run and returns `empty_batch` when there are none. That is what breaks Rich's "instead".

**Files:**
- Modify: `lib/bank-statements/parsed-status.ts`
- Modify: `lib/bank-statements/pipeline.ts`, `lib/bank-statements/pipeline-steps.ts`, `lib/categorise-review/load.ts`, `lib/live-questions/case-proposals.ts`, `lib/admin/lead-detail.ts`
- Test: `lib/bank-statements/parsed-status.test.ts`

**Interfaces:**
- Consumes: `reconcileBankBatch`, `reconcileCardBatch` (Task 2), `FileParseStatus<T>` (already generic).
- Produces: `BatchGroupingVerdict` with `kind: "ready"` carrying `chains: readonly ReconciledChain[]`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("assessBatchForGrouping — chains", () => {
  it("is ready for a CARD-ONLY batch", () => {
    // Rich, 2026-09-04: "bank statements, and c card if they use also/instead".
    // Before chains this returned empty_batch and nothing reached categorisation.
    const verdict = assessBatchForGrouping([cardStatus()]);
    expect(verdict.kind).toBe("ready");
  });

  it("NEVER chains a bank statement to a card statement", () => {
    // Balances chosen so they WOULD join if the two were treated as one run.
    // Joining a card's new balance to a current account's opening balance is
    // meaningless arithmetic that can coincidentally pass.
    const verdict = assessBatchForGrouping([
      bankStatus({ closingBalancePence: 45_000 }),
      cardStatus({ previousBalancePence: 45_000 }),
    ]);
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    expect(verdict.chains).toHaveLength(2);
  });

  it("still catches a missing month WITHIN a chain", () => {
    const verdict = assessBatchForGrouping([bankStatus(), bankStatusSkippingAMonth()]);
    expect(verdict).toEqual({ kind: "unchained", reason: "broken" });
  });

  it("reports period_unreadable per CHAIN, not per batch", () => {
    // One bank statement + one card statement is a batch of TWO and two chains
    // of ONE, neither with a neighbour to gap against. Assessed at batch level
    // this reported `broken`, sending an operator to find a month that does not
    // exist.
    const verdict = assessBatchForGrouping([
      bankStatus({ periodStart: null }),
      cardStatus({ periodStart: null }),
    ]);
    expect(verdict).toEqual({ kind: "unchained", reason: "period_unreadable" });
  });

  it("is incomplete when a file is unparsed, whatever its family", () => {
    expect(assessBatchForGrouping([cardStatus(), { kind: "unparsed" }]).kind).toBe(
      "incomplete",
    );
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts`
Expected: FAIL — no `chains` on the verdict; the card-only case returns `incomplete` or `unchained`.

- [ ] **Step 3: Change the verdict shape**

```ts
/**
 * One continuous run of statements from ONE source, ready to be normalised.
 *
 * A chain rather than a flat list because two document families cannot be chained
 * together: a card's new balance has nothing to do with a current account's
 * opening balance, and treating them as one run is arithmetic that can
 * coincidentally pass. One chain per source type.
 */
export type ReconciledChain =
  | { source: "bank"; statements: readonly Reconciled<ParsedBankStatement>[] }
  | { source: "credit_card"; statements: readonly Reconciled<ParsedCardStatement>[] };

export type BatchGroupingVerdict =
  /** Every file reconciled AND every chain joins up. Each chain is period-ordered. */
  | { kind: "ready"; chains: readonly ReconciledChain[] }
  | { kind: "incomplete"; reconciled: number; files: number }
  | { kind: "unchained"; reason: BatchUnchainedReason };
```

Update `BatchUnchainedReason`'s docblock: `period_unreadable` is now limited to a **chain** of one, not a batch of one, and say why — the pair-went-unchecked argument is about neighbours within a chain.

- [ ] **Step 4: Implement**

Partition the reconciled statuses by family, run each through its own batch gate, and combine:

```ts
export function assessBatchForGrouping(
  statuses: readonly FileParseStatus<ParsedBankStatement | ParsedCardStatement>[],
): BatchGroupingVerdict {
  // Unchanged: a file we could not transcribe means the figures are not complete,
  // whatever family it belonged to.
  const reconciled = statuses.flatMap((s) => (s.kind === "reconciled" ? [s] : []));
  if (statuses.length === 0 || reconciled.length !== statuses.length) {
    return { kind: "incomplete", reconciled: reconciled.length, files: statuses.length };
  }

  // One chain per source. `empty_chain` is therefore unreachable from here — a
  // family with no statements contributes no chain rather than an empty one,
  // which is exactly what makes a card-only or bank-only batch valid.
  const chains: ReconciledChain[] = [];
  const reasons: BatchUnchainedReason[] = [];

  for (const family of ["bank", "credit_card"] as const) {
    const members = statementsOfFamily(reconciled, family);
    if (members.length === 0) continue;

    const outcome =
      family === "bank" ? reconcileBankBatch(members) : reconcileCardBatch(members);

    if (outcome.status !== "reconciled") {
      // The "no join to fail" argument is about a chain of one, not a batch of
      // one: with two or more members an unreadable period also means an
      // ADJACENT PAIR went unchecked, which is the missing-month case again.
      const periodUnreadable =
        members.length === 1 &&
        outcome.issues.every((issue) => issue.code === "missing_period");
      reasons.push(periodUnreadable ? "period_unreadable" : "broken");
      continue;
    }
    chains.push({ source: family, statements: outcome.statements });
  }

  // `broken` wins over `period_unreadable`: it is the more serious reading and
  // sends an operator to look for something real.
  if (reasons.length > 0) {
    return {
      kind: "unchained",
      reason: reasons.includes("broken") ? "broken" : "period_unreadable",
    };
  }
  return { kind: "ready", chains };
}
```

`statementsOfFamily` discriminates on a field only one family has (`previousBalancePence` for a card). ⚠️ Prefer a discriminator carried on the status from Task 7's `source_type` column over structural sniffing — sniffing would silently misfile a statement whose distinguishing field failed to parse. Wire the column through and use it.

- [ ] **Step 5: Update all five consumers**

Each reads `verdict.statements` today. Every one must move to `verdict.chains`:

1. `lib/bank-statements/pipeline.ts:685,716`
2. `lib/categorise-review/load.ts:71,112,125`
3. `lib/live-questions/case-proposals.ts:156,179`
4. `lib/admin/lead-detail.ts:176`
5. `lib/bank-statements/pipeline-steps.ts:64`

⚠️ `load.ts:125` passes `statements: verdict.statements` onward — follow it and fix its consumer's type too. ⚠️ `case-proposals.ts` shows a **customer** their totals, so a mistake here is customer-facing, not internal.

- [ ] **Step 6: Fix the stale docblock**

`parsed-status.ts` says "three surfaces must reach the same verdict" and names three. There are five (the automatic pipeline added two after that comment was written). Correct the count and the list, and keep the "exactly one copy" instruction — it is still right and now matters more.

Also correct line 5: "`assessBatchForGrouping` below stays bank-specific" is no longer true.

- [ ] **Step 7: Run everything**

Run: `npm test && npm run typecheck`
Expected: PASS. Typecheck is the real gate here — the verdict shape change should surface every consumer.

- [ ] **Step 8: Commit**

```bash
git add lib/
git commit -m "feat(bank-statements): assess one chain per statement source, so a card-only batch is groupable"
```

---

## Task 6: Aaron's first limb — exclude the card bill payment

**Files:**
- Create: `lib/expense-categorise/card-bill-payment.ts`
- Create: `lib/expense-categorise/card-bill-payment.test.ts`
- Modify: `lib/expense-categorise/categorise.ts`

**Interfaces:**
- Consumes: `MerchantGroup`.
- Produces: `matchCardBillPayment(group) → string | null`, matching `matchNeverAllowable`'s shape so `categorise.ts` treats them alike.

- [ ] **Step 1: Write the failing tests**

```ts
describe("matchCardBillPayment", () => {
  it.each([
    "BARCLAYCARD PAYMENT",
    "CARD PAYMENT TO MBNA",
    "AMEX PAYMENT",
    "CAPITAL ONE",
    "DD VANQUIS BANK",
  ])("recognises %s as settling a card", (narrative) => {
    expect(matchCardBillPayment(groupOf(narrative))).not.toBeNull();
  });

  it.each([
    "TRAVIS PERKINS",
    "SCREWFIX",
    "CARD FACTORY",        // a real high-street shop, not a card issuer
    "AMEX HOTELS LTD",     // a supplier whose name contains an issuer's
  ])("does NOT catch %s", (narrative) => {
    expect(matchCardBillPayment(groupOf(narrative))).toBeNull();
  });
});

describe("categoriseGroups with a card bill payment", () => {
  it("returns never_allowable, so it is STATED and not asked", () => {
    // Aaron ruled, 2026-09-04. `personal` would ASK the customer whether a
    // payment Aaron has already ruled on was a business cost, and invite a yes.
    const [proposal] = categoriseGroups([groupOf("BARCLAYCARD PAYMENT")], /* … */);
    expect(proposal?.outcome.kind).toBe("never_allowable");
  });

  it("costs no model call — it is decided before the classifier", () => {
    // Same property matchNeverAllowable has: a deny-list hit short-circuits.
  });
});
```

⚠️ **"CARD FACTORY" and "AMEX HOTELS LTD" are the tests that matter.** `NEVER_ALLOWABLE`'s own docblock warns that bare entries hit genuine suppliers, which is exactly why this is a dedicated matcher and not new strings in that list.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/expense-categorise/card-bill-payment.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```ts
/**
 * Recognise a bank-statement line that SETTLES a credit card.
 *
 * Aaron, 2026-09-04: "The repayment of the credit card is just settling the credit
 * card liability. Paying a credit card off shouldn't be an allowable expense, we
 * need to take them from the transactions on the credit card statement."
 *
 * ⚠️ A DEDICATED MATCHER RATHER THAN ENTRIES IN `NEVER_ALLOWABLE`, and that is a
 * considered choice. That list is substring-matched over the merchant key and every
 * line description, and its own documentation explains that entries are "specific
 * multi-word strings and the list is deliberately narrow" because a bare entry hits
 * genuine suppliers. Card issuers are open-ended, so the alternative was a growing
 * list of bare brand names inside a tax constant Aaron signed off — where
 * "CARD FACTORY" (a shop) and "AMEX HOTELS LTD" (a supplier) become false hits.
 *
 * It emits the same `never_allowable` outcome, so nothing changes for the customer.
 *
 * ⚠️ THIS ONLY MAKES SENSE ALONGSIDE CARD-STATEMENT INTAKE. Excluding the bill
 * payment without reading the card's transactions loses every card-bought material
 * and fuel purchase — turning a possible over-claim into a CERTAIN under-claim.
 * Aaron's position is that either both land or neither does. Never ship this alone.
 */
export function matchCardBillPayment(group: MerchantGroup): string | null {
  // … issuer recognition, requiring a settlement context rather than a bare
  // brand-name substring, so a supplier whose name contains an issuer's does not
  // match. Anchor on the narrative shapes UK banks actually print.
}
```

Then in `categorise.ts`, beside the `matchNeverAllowable` branch (~line 182), short-circuit to the same outcome kind before any model call.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run lib/expense-categorise/`
Expected: PASS.

- [ ] **Step 5: Add the double-count test, which proves the two limbs work together**

In `lib/recompute/expenses.test.ts` (or the nearest end-to-end expense test):

```ts
it("counts a card-bought expense ONCE, not twice", () => {
  // The bank statement shows a £500 payment to the card; the card statement
  // shows the £500 of purchases it settled. Total spend is £500.
  // This is the test that proves Aaron's two limbs work TOGETHER — the reason
  // neither may ship alone.
  // … bank chain with "BARCLAYCARD PAYMENT" £500, card chain with £500 purchases
  expect(total).toBe(50_000);
});
```

- [ ] **Step 6: Commit**

```bash
git add lib/expense-categorise/ lib/recompute/
git commit -m "feat(expense-categorise): never claim a credit-card bill payment as an expense"
```

---

## Task 7: Persist the source type

**Files:**
- Create: `supabase/migrations/20260908120000_parsed_statements_source_type.sql`
- Modify: `lib/bank-statements/parsed-store.ts` (write and read the column)
- Test: `lib/bank-statements/parsed-store.test.ts`

- [ ] **Step 1: Write the migration**

```sql
-- Which document family a parsed statement came from.
--
-- Credit-card statements share this table with bank statements rather than
-- getting their own (as CIS did) because card purchases feed the SAME expense
-- set as bank money-out lines. Two tables would mean two queries and two chances
-- for a later reader to forget one.
--
-- NOT NULL DEFAULT because parsed_statements is APPEND-ONLY: the
-- tg_parsed_statements_append_only trigger raises on UPDATE, so a backfill is
-- impossible by design. The default is what keeps every existing row valid.
alter table public.parsed_statements
  add column if not exists source_type text not null default 'bank'
    check (source_type in ('bank', 'credit_card'));

comment on column public.parsed_statements.source_type is
  'Document family: bank | credit_card. Decides which reconciliation identity was applied — a bank statement reconciles on opening + in - out = closing, a card on previous + purchases - payments = new. Never infer this from the payload.';
```

- [ ] **Step 2: Verify the migration is absent from both projects**

Before writing, confirm `20260908120000` is in neither quibo-test nor quibo-live via `list_migrations`. ⚠️ **Never apply it by hand to the shared quibo-test project** — develop's Deploy job owns applying it, and a hand-applied migration creates the history drift that fails the next deploy.

- [ ] **Step 3: Write, run, and pass the store tests**

Follow `lib/bank-statements/store.test.ts`'s `fakeClient(...)` pattern. Assert `source_type` is on the insert payload and that a read returns it. ⚠️ These tests pin a predicate string against a fake client and do **not** prove Postgres behaviour — the same accepted limit page 4 carries.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/ lib/bank-statements/
git commit -m "feat(bank-statements): record which document family a parsed statement came from"
```

---

## Task 8: Page 5 — the two drop zones and Rich's copy

**Files:**
- Modify: `components/bank-statements/StatementUploadForm.tsx`
- Create: `components/bank-statements/CardStatementZone.tsx`
- Modify: the bank-statement upload route (accept `sourceType`)
- Test: `components/bank-statements/StatementUploadForm.test.tsx`

- [ ] **Step 1: Write the failing tests**

⚠️ **jsdom: `input.files` is read-only.** Use `test/stubs/file-picker.ts` (`pdf`, `pick`, `fileInputIn`, `listedNames`) — never `fireEvent.change(input, { target: { files } })`, which cannot work. And prefer a specific matcher over `getByLabelText(/statements/i)`, which will now match **both** zones.

```tsx
it("states the tax year rather than asking the subbie to type dates", () => {
  render(<StatementUploadForm {...props} />);
  expect(screen.getByText(/6 April 2025/)).toBeInTheDocument();
  expect(screen.getByText(/5 April 2026/)).toBeInTheDocument();
});

it("frames the ask as whatever holds most of their work expenses", () => {
  // Rich, 2026-09-04: "we just need what ever has most of their work expenses".
  // A subbie with one useful account must not think they must send all of them.
  render(<StatementUploadForm {...props} />);
  expect(screen.getByText(/most of your work expenses/i)).toBeInTheDocument();
});

it("offers a credit-card zone, as well as or instead of bank", () => {
  render(<StatementUploadForm {...props} />);
  expect(screen.getByLabelText(/credit card statements/i)).toBeInTheDocument();
});

it("submits a card file tagged as credit_card", async () => {
  // The zone a file arrives in IS its source type — that is the whole reason
  // there are two zones rather than per-file tagging.
});

it("accepts a card-only submission", async () => {
  // Rich's "instead". The bank zone empty must not block submit.
});
```

- [ ] **Step 2: Run to verify they fail**, then implement, then re-run.

Copy to use, verbatim:
- Heading: the period, **6 April 2025 – 5 April 2026**, matching the page-4 CIS step.
- Body: *Send whichever accounts hold most of your work expenses — you don't need to send them all.*
- Card zone label: **Credit card statements** with helper text *As well as your bank, or instead of it, if that's where your work spending goes.*

The zone determines `sourceType`; the route builds its store input key by key so a client posting an unexpected field has it dropped, exactly as page 4's route does.

- [ ] **Step 3: Commit**

```bash
git add components/ app/api/
git commit -m "feat(upload): take credit-card statements alongside bank statements on page 5"
```

---

## Task 9: Documentation

**Files:** `CLAUDE.md`, `.claude/rules/document-intake.md`, `.claude/rules/expense-pipeline.md`

- [ ] **Step 1: Update the traps**

⚠️ **Grep before asserting anything.** CLAUDE.md's own corrections log opens with the trap of "repeating a built-but-not-mounted claim without grepping for the import".

Record, as tight **Trap → why it silently breaks → do instead** entries:
- **The inversion.** Mapping a card statement onto `moneyIn`/`moneyOut` reconciles perfectly and inverts every figure. Add it to the list at **`CLAUDE.md:228`**, which opens "⚠️ **Four traps, each producing a wrong tax return that reconciles perfectly:**" — and **change that count to five**. Verified as four on 2026-09-08.
- **The purchase-date rule** overriding the cash basis's usual "when paid".
- **`groupMoneyOut` is now `groupCandidates`** and no longer knows what a money-out column is.
- **A card bill payment is `never_allowable`**, and the exclusion must never ship without card intake.

⚠️ **DO NOT increment the upload-door count.** It is tempting and it is wrong: a
"door" is an entry point into document intake (the calculator's bank step, the
calculator's `"cis"` step, the tokenised `/upload/[token]` page, the signed-in
dashboard). Page 5's card zone is **the existing bank-statement door accepting a
second document family**, not a new way in — no new route, no new authorisation
path, no new ownership proof. CLAUDE.md's count of four stays four. What changes
is *what that door accepts*, and that is what the rule should say.

(This entry exists because the first draft of this plan got it wrong, in exactly
the shape CLAUDE.md's own corrections log warns about: incrementing a number in
prose instead of re-deriving what it counts.)

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md .claude/rules/
git commit -m "docs: record the credit-card family and the inversion trap"
```

---

## Self-Review

**Spec coverage.** §1 → Tasks 1–8. §3 architecture → Tasks 1, 4. §4.1 types → Task 1. §4.2 convergence → Task 4 (with the recorded correction). §4.3 storage → Task 7. §4.4 upload → Task 8. §5 copy → Task 8. §6 flow → Tasks 1–7. §7 Aaron's first limb → Task 6. §8 chains and coverage → Task 5. §9 refusals → Tasks 1, 3. §10 testing → distributed, with the inversion test in Task 1 and the double-count test in Task 6. §11 risk 3 (the unverified `categorise-review/build.ts` income path) → **covered by Task 5 step 7's typecheck plus the card-only test in Task 5 step 1; if that surface needs a change, it surfaces there.**

**Placeholder scan.** Two deliberate `…` bodies remain, both where mirroring an existing function verbatim is the instruction and copying 60 lines into the plan would invite drift from the original: `reconcileCardBatch` (Task 2 step 4, mirrors `reconcileBankBatch`) and `matchCardBillPayment` (Task 6 step 3, whose narrative shapes need reading real UK bank narratives). Both name the file and function to mirror and state the constraints. `CARD_RESPONSE_JSON_SCHEMA` likewise mirrors `BANK_RESPONSE_JSON_SCHEMA`.

**Type consistency.** `ParsedCardStatement` / `ParsedCardTransaction` / `CardReconCode` (Task 1) are used unchanged in Tasks 2–5. `reconcileCardBatch` (Task 2) is consumed by Task 5. `candidateLinesFromBank/FromCard` (Task 4) take `Reconciled<T>` and an optional index, matching Task 5's chains. `groupCandidates` takes `readonly CandidateLine[]` in both call sites. `matchCardBillPayment` matches `matchNeverAllowable`'s `(group) => string | null`.

**One ordering hazard.** Task 4 step 5 needs Task 5's chain shape. If executed in numeric order, write `candidateLinesForVerdict` against the shape Task 5 specifies and expect a typecheck failure until Task 5 lands — or run Task 5 before Task 4 step 5. Flagged rather than resequenced, because Tasks 1–4 are otherwise the natural build order.
