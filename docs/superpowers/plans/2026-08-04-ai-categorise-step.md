# AI Categorise Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a pure library that proposes an HMRC trade-expense category for each merchant a subbie spent money at, flagging anything it cannot place, so the live-questions step has something to ask about.

**Architecture:** A pure `lib/expense-categorise/` with no transport, route, table or flag — mirroring `lib/statement-parse/`, which is why that library could land before Anthropic was cleared as a sub-processor. The taxonomy lives in `config/expense-categories.ts` behind a sign-off gate. Three stages: normalise-and-group (pure), classify (one model call per batch of groups), validate-and-assemble (pure). Output is `Proposal` values that nothing can turn into a claim.

**Tech Stack:** TypeScript (strict), Vitest, zod (already a dependency), Biome. No new dependencies.

**Spec:** [2026-08-04-ai-categorise-step-design.md](../specs/2026-08-04-ai-categorise-step-design.md)

## Global Constraints

- **Money is integer pence, never floats.** Use `Pence` and `sumPence` from `lib/statement-parse/money.ts`. A float forces a tolerance onto an equality check, and a tolerance is what lets a genuinely-missing figure through.
- **No sampling parameter is ever named or exported.** `temperature`, `top_p` and `top_k` were removed from the Messages API: a request carrying one is rejected with a 400 on Opus 5, Opus 4.8/4.7 and Fable 5, and on Sonnet 5 any non-default value is rejected. See PR #200.
- **Never tell the model what a downstream check verifies.** A model told the rule satisfies the rule. This is the generalised reconciliation-leak lesson from `CLAUDE.md`.
- **No transport, route, table, migration or feature flag.** This plan adds two files under `lib/expense-categorise/`, one under `config/`, their tests, and a doc update. Nothing imports the library on merge.
- **`EXPENSE_TAXONOMY_SIGNED_OFF` stays `false`.** Aaron has not signed off, and the deny list does not exist yet.
- **Imports:** `@/`-prefixed across directories (`@/config/expense-categories`), relative within a directory (`./types`).
- **Every task ends green:** `npm test`, `npm run typecheck`, `npm run lint` all pass before the commit.
- **If Biome flags import order,** run `npx biome check --write .` and re-run the checks. The import order in this plan's code blocks is grouped for reading, not sorted to Biome's rule; that's a mechanical fix, not a design question.
- **Branch off `develop`; never commit to `develop` or `main`** (a PreToolUse hook enforces this).

## File Structure

| File | Responsibility |
| --- | --- |
| `config/expense-categories.ts` | The nine categories as data, Aaron's rules, the deny list, the sign-off gate. The rendered reference document owed to Aaron. |
| `config/expense-categories.test.ts` | Taxonomy shape + the gate that forbids signing off an empty deny list. |
| `lib/expense-categorise/types.ts` | Domain vocabulary and the `Proposal` / `Confirmed` brands. |
| `lib/expense-categorise/merchant.ts` | Narrative normalisation and money-out grouping. Pure, no model. |
| `lib/expense-categorise/merchant.test.ts` | Normalisation and grouping, including the adversarial fixtures. |
| `lib/expense-categorise/protocol.ts` | Prompt contract generated from config, plus the structured-output schema. |
| `lib/expense-categorise/protocol.test.ts` | Leak guards, config-drift guard, no-sampling-parameter guard. |
| `lib/expense-categorise/categorise.ts` | Response validation, deny-list override, proposal assembly. |
| `lib/expense-categorise/categorise.test.ts` | Validation failures, deny-list precedence, unplaceable handling. |

**One deliberate addition to the spec.** The spec says the config records "Aaron's allowability rule in his own words". Planning surfaced a problem with feeding that text to the classifier: Aaron's rules describe *claiming* practice ("in practice we claim for workwear e.g. cheap joggers"), and this step only *classifies*. Handing a classifier claim-practice language invites it to make claim decisions that belong to the customer. So each category carries two separate strings — `rule` (Aaron's words, for the reference document and downstream logic, **never** in the prompt) and `hint` (what kind of spend falls here, **for** the prompt). Task 4 asserts the split holds.

---

### Task 1: The taxonomy config behind a sign-off gate

**Files:**
- Create: `config/expense-categories.ts`
- Test: `config/expense-categories.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `ExpenseCategoryId` (union of nine string literals), `ExpenseCategory`, `EXPENSE_CATEGORIES: readonly ExpenseCategory[]`, `EXPENSE_TAXONOMY_SIGNED_OFF: boolean`, `NEVER_ALLOWABLE: readonly string[]`, `expenseCategoryById(id: string): ExpenseCategory | undefined`.

- [ ] **Step 1: Write the failing test**

Create `config/expense-categories.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_TAXONOMY_SIGNED_OFF,
  expenseCategoryById,
  NEVER_ALLOWABLE,
} from "./expense-categories";

describe("EXPENSE_CATEGORIES", () => {
  it("carries exactly the nine categories Aaron confirmed", () => {
    // He confirmed all nine on 31 Jul 2026 and added none. Adding a tenth is a
    // regulated-content change and needs his sign-off, not a code edit.
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).toEqual([
      "motor_and_fuel",
      "tools_and_equipment",
      "materials",
      "protective_clothing",
      "phone_and_internet",
      "use_of_home",
      "travel_and_subsistence",
      "professional_fees",
      "other",
    ]);
  });

  it("gives every category a rule and a separate classification hint", () => {
    // rule is Aaron's allowability wording and must never reach the prompt;
    // hint is what the classifier sees. Both must exist for every category.
    for (const category of EXPENSE_CATEGORIES) {
      expect(category.rule.length).toBeGreaterThan(0);
      expect(category.hint.length).toBeGreaterThan(0);
      expect(category.label.length).toBeGreaterThan(0);
    }
  });

  it("marks use of home as one we never calculate", () => {
    // Aaron, explicitly: "We don't want to get involved in calculating this."
    const useOfHome = expenseCategoryById("use_of_home");
    expect(useOfHome?.weCalculate).toBe(false);
  });

  it("marks motor and phone as needing a customer-supplied private-use share", () => {
    expect(expenseCategoryById("motor_and_fuel")?.needsCustomerApportionment).toBe(true);
    expect(expenseCategoryById("phone_and_internet")?.needsCustomerApportionment).toBe(true);
  });

  it("returns undefined for an unknown id rather than guessing", () => {
    expect(expenseCategoryById("entertainment")).toBeUndefined();
  });
});

describe("the sign-off gate", () => {
  it("is closed", () => {
    // Aaron has not signed off the taxonomy as implemented.
    expect(EXPENSE_TAXONOMY_SIGNED_OFF).toBe(false);
  });

  it("cannot be open while the never-allowable list is empty", () => {
    // THE LOAD-BEARING ASSERTION. Every other rule in this file says what IS
    // claimable; the deny list is the only thing that says what never is, and
    // Aaron could not name one ("Cant think of any off the top of my head").
    // Signing off while it is empty would ship a taxonomy with no backstop, so
    // a parking fine could be classified into a plausible category and carried
    // onto a return. Flipping the gate must be blocked until the list exists.
    //
    // Written as ONE UNCONDITIONAL assertion rather than the obvious
    // `if (EXPENSE_TAXONOMY_SIGNED_OFF) { expect(...) }`. A conditional body
    // asserts nothing while the flag is false — so the guard would report green
    // for its whole useful life and only begin doing work on the very commit
    // that needs it to already be trustworthy. This form always evaluates, and
    // fails exactly when the gate is open with no backstop behind it.
    const signedOffWithNoBackstop =
      EXPENSE_TAXONOMY_SIGNED_OFF && NEVER_ALLOWABLE.length === 0;
    expect(signedOffWithNoBackstop).toBe(false);
  });

  it("keeps deny-list entries lowercase so matching is predictable", () => {
    // Entries are matched case-insensitively against a normalised narrative,
    // which is lowercase. An uppercase entry would silently never match.
    for (const entry of NEVER_ALLOWABLE) {
      expect(entry).toBe(entry.toLowerCase());
      expect(entry.trim()).toBe(entry);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: FAIL — `Failed to resolve import "./expense-categories"`.

- [ ] **Step 3: Write the config**

Create `config/expense-categories.ts`:

```ts
/**
 * ============================================================================
 *  HMRC TRADE-EXPENSE TAXONOMY — SIGN-OFF GATE
 * ============================================================================
 *
 *  The nine expense categories the AI categorise step classifies a subbie's
 *  transactions into, with Aaron's allowability rules as data.
 *
 *  PROVENANCE: Aaron confirmed all nine categories on 31 Jul 2026 (Gmail thread
 *  "RE: The expense category list I need from you — for the automatic
 *  categoriser", after the 31 Jul call). He added none and removed none. Every
 *  `rule` below is his wording, condensed but not reinterpreted. This is
 *  regulated content: it is never invented, and a change needs his sign-off
 *  rather than a code edit.
 *
 *  THIS FILE, RENDERED, IS THE REFERENCE DOCUMENT HE IS OWED — promised in the
 *  30 Jul email ("I'll turn it into the configuration and send it back to you as
 *  a clean reference document for sign-off"). There is no separate write-up to
 *  keep in sync.
 *
 *  ----------------------------------------------------------------------------
 *  GOING LIVE (both steps, in this order):
 *    1. Fill NEVER_ALLOWABLE. The gate test refuses to let step 2 happen while
 *       it is empty.
 *    2. Flip EXPENSE_TAXONOMY_SIGNED_OFF to true.
 *  ----------------------------------------------------------------------------
 */

/** The nine categories. A string union so an unknown id is a compile error. */
export type ExpenseCategoryId =
  | "motor_and_fuel"
  | "tools_and_equipment"
  | "materials"
  | "protective_clothing"
  | "phone_and_internet"
  | "use_of_home"
  | "travel_and_subsistence"
  | "professional_fees"
  | "other";

export interface ExpenseCategory {
  id: ExpenseCategoryId;
  /** Customer-facing label. */
  label: string;
  /**
   * Aaron's allowability and apportionment rule, in his words.
   *
   * NEVER PUT THIS IN A PROMPT. These describe *claiming* practice ("in
   * practice we claim for workwear"), and this step only *classifies*. Handing
   * claim-practice language to a classifier invites it to make claim decisions
   * that belong to the customer. Use `hint` for the prompt.
   */
  rule: string;
  /**
   * What kind of spend falls in this category. This is the text the classifier
   * sees — descriptive, with no allowability or claiming language.
   */
  hint: string;
  /**
   * True when the claimable amount needs a private-use percentage that only the
   * customer can supply. Aaron will not supply one on their behalf.
   */
  needsCustomerApportionment: boolean;
  /**
   * False when we must never compute the amount ourselves. Only `use_of_home`:
   * Aaron, explicitly, "We don't want to get involved in calculating this."
   */
  weCalculate: boolean;
}

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  {
    id: "motor_and_fuel",
    label: "Motor & fuel",
    rule: "Business element allowable, personal element not. Claim all and reduce by a private-use percentage the customer supplies. For a full-year vehicle, tax, MOT and insurance should appear — clients forget to include them, so their absence is a question rather than a conclusion.",
    hint: "Fuel, vehicle repairs and servicing, vehicle tax, MOT, vehicle insurance, breakdown cover, parking for a job.",
    needsCustomerApportionment: true,
    weCalculate: true,
  },
  {
    id: "tools_and_equipment",
    label: "Tools & equipment",
    rule: "Fully allowable. Usually no adjustment.",
    hint: "Hand tools, power tools, equipment hire, blades and consumable tooling, tool storage.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "materials",
    label: "Materials",
    rule: "Fully allowable. Usually no adjustment.",
    hint: "Building and trade materials from merchants and suppliers — timber, pipe, cable, fixings, aggregate, paint.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "protective_clothing",
    label: "Protective clothing",
    rule: "Fully allowable for safety equipment, e.g. steel toecap boots. In practice we also claim workwear such as cheap joggers or overalls. Usually no adjustment unless someone is claiming designer brands to work in.",
    hint: "Safety boots, hard hats, gloves, hi-vis, goggles, ear defenders, overalls and workwear.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "phone_and_internet",
    label: "Phone & internet",
    rule: "Allowable. Apportion a small personal-use percentage — around 10% is typical — rather than claiming all of it.",
    hint: "Mobile contracts and top-ups, broadband, landline.",
    needsCustomerApportionment: true,
    weCalculate: true,
  },
  {
    id: "use_of_home",
    label: "Use of home",
    rule: "Allowable. Either the HMRC flat rate or the customer supplies the business element. We do not calculate this — the customer chooses the flat rate or gives us the figure.",
    hint: "Household costs where part of the home is used for the business — a share of energy, council tax, rent or insurance.",
    needsCustomerApportionment: true,
    weCalculate: false,
  },
  {
    id: "travel_and_subsistence",
    label: "Travel & subsistence",
    rule: "Allowable, and a grey area. Where it is derived from bank statements, include it and ask the customer to confirm.",
    hint: "Train, bus, tram and taxi fares, congestion and toll charges, overnight accommodation for a job, food while working away.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "professional_fees",
    label: "Professional fees",
    rule: "Allowable if business related.",
    hint: "Accountancy and bookkeeping, trade body membership, public liability and trade insurance, certification and licensing, legal fees for the business.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "other",
    label: "Other",
    rule: "The governing test is whether the expense is wholly and exclusively for business purposes. If it is, it is allowable; if it is not, apportion where appropriate or disallow.",
    hint: "A business cost that clearly belongs on the return but fits none of the categories above.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
];

/**
 * Global gate. While `false`, no figure derived from this taxonomy may reach a
 * customer surface or a return. Same shape as `RATES_SIGNED_OFF` in
 * config/trade-rates.ts and `BANK_FEED_ENABLED` in config/bank-feed.ts: the
 * dangerous path stays closed by default and opens as a deliberate, reviewable
 * one-line change.
 */
export const EXPENSE_TAXONOMY_SIGNED_OFF = false;

/**
 * Spend that is NEVER allowable, whatever the classifier thinks.
 *
 * EMPTY ON PURPOSE, AND THIS IS A KNOWN GAP. Asked for a never-allowable list
 * on 30 Jul (suggesting fines and entertaining as a start), Aaron replied
 * "Cant think of any off the top of my head." So the backstop does not exist
 * yet, and pretending otherwise would be worse than leaving it visibly empty.
 *
 * Why the general test is not enough on its own: Aaron gave us "wholly and
 * exclusively for business purposes", which is sufficient for a human applying
 * judgement and is NOT machine-checkable. A classifier reading a bank narrative
 * can check "a parking fine is never allowable"; it cannot check "wholly and
 * exclusively". The two do different jobs and only one of them is enforceable
 * here.
 *
 * Entries are lowercase substrings matched case-insensitively against the
 * normalised merchant key and each line's description. The gate test forbids
 * flipping EXPENSE_TAXONOMY_SIGNED_OFF while this is empty.
 *
 * Candidates to put to him (research from gov.uk first, then have him strike
 * through and add): fines and penalties, client entertaining, the trader's own
 * drawings or wages, their personal tax and National Insurance, ordinary
 * non-protective clothing, non-business food and drink, and anything capital
 * that belongs in the asset route rather than as an expense.
 */
export const NEVER_ALLOWABLE: readonly string[] = [];

/** The category with this id, or `undefined`. Never guesses a fallback. */
export function expenseCategoryById(id: string): ExpenseCategory | undefined {
  return EXPENSE_CATEGORIES.find((category) => category.id === id);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Run the full checks**

```bash
npm test && npm run typecheck && npm run lint
```
Expected: all pass. Test count rises by 7 from the 1171 baseline.

- [ ] **Step 6: Commit**

```bash
git add config/expense-categories.ts config/expense-categories.test.ts
git commit -m "feat(categorise): add Aaron's expense taxonomy behind a sign-off gate"
```

---

### Task 2: Domain types and the Proposal brand

**Files:**
- Create: `lib/expense-categorise/types.ts`
- Test: `lib/expense-categorise/types.test.ts`

**Interfaces:**
- Consumes: `ExpenseCategoryId` from `@/config/expense-categories`; `Pence` from `@/lib/statement-parse/money`.
- Produces: `ConfidenceBand`, `CandidateLine`, `MerchantGroup`, `ProposalOutcome`, `Proposal`, `Confirmed`, `asProposal(data)`.

- [ ] **Step 1: Write the failing test**

Create `lib/expense-categorise/types.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { asProposal } from "./types";
import type { MerchantGroup } from "./types";

const group: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT 1234",
  lines: [{ date: "2025-06-02", description: "SCREWFIX DIRECT 1234", moneyOutPence: 4599 }],
  totalPence: 4599,
};

describe("asProposal", () => {
  it("carries the group and outcome through unchanged", () => {
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Trade tool merchant.",
      },
    });

    expect(proposal.group.merchantKey).toBe("screwfix");
    expect(proposal.outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("adds no claimed or confirmed state of its own", () => {
    // The brand is type-level only. If a runtime "claimed"/"confirmed" field
    // ever appears here it would be readable by a caller that skipped the
    // confirmation step, which is exactly what the brand exists to prevent.
    const proposal = asProposal({
      group,
      outcome: { kind: "unplaceable", reason: "Could not tell what this is." },
    });

    expect(Object.keys(proposal).sort()).toEqual(["group", "outcome"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/expense-categorise/types.test.ts`
Expected: FAIL — `Failed to resolve import "./types"`.

- [ ] **Step 3: Write the types**

Create `lib/expense-categorise/types.ts`:

```ts
/**
 * Domain types for expense categorisation, and the brand that keeps a proposal
 * from being mistaken for a claim.
 *
 * Pure types plus one brand helper. No runtime behaviour beyond the brand.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * How sure the classifier is.
 *
 * Note what this does NOT do: it never decides whether something is claimed.
 * Aaron's position is that anything the AI pulled off a bank statement gets
 * confirmed by the customer regardless — on clothing, generalising to the whole
 * flow, "if ai pulls it from bank statements we should be getting them to
 * confirm anyway." So confidence only chooses how the question is asked: high
 * confidence can be batched into one bulk sweep, lower confidence gets asked
 * individually.
 */
export type ConfidenceBand = "high" | "medium" | "low";

/**
 * One money-out line, carried through to the proposal.
 *
 * Kept rather than reduced to a total because the backup pack has to show a
 * subbie (or HMRC) the individual transactions behind a figure, not just the
 * sum. `moneyOutPence` is unsigned, matching `ParsedBankTransaction`.
 */
export interface CandidateLine {
  /** ISO date as printed on the statement. */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /** Money out, unsigned, exact pence. */
  moneyOutPence: Pence;
}

/**
 * All the money-out lines sharing one normalised merchant key.
 *
 * The grouping unit, and therefore the classification unit. Grouping earns its
 * place three times over: it cuts model cost on a year of data, it guarantees
 * identical narratives get identical categories (inconsistency here produces
 * *contradictory questions*, which reads as broken software), and it matches
 * Aaron's apportionment model — "Shell is 80% business" is naturally a
 * per-merchant answer, not a per-transaction one.
 */
export interface MerchantGroup {
  /** Normalised key produced by `normaliseNarrative`. */
  merchantKey: string;
  /** The first raw narrative seen, so the customer sees something recognisable. */
  exampleDescription: string;
  lines: readonly CandidateLine[];
  /** Exact sum of the group's money-out lines. */
  totalPence: Pence;
}

/**
 * What we concluded about a group. Three outcomes, and only one of them is a
 * category.
 *
 * `unplaceable` is the load-bearing one, and it exists for the same reason
 * `UnreadableNote` does in lib/statement-parse: a classifier told to categorise
 * everything faces two contradictory instructions — be complete, and do not
 * guess — and completeness wins. Giving it a legitimate way to decline is what
 * makes "ask, don't guess" followable rather than aspirational. Aaron confirmed
 * that default explicitly: when the AI cannot tell, do not claim it, ask the
 * customer. "Agreed."
 */
export type ProposalOutcome =
  | {
      kind: "proposed";
      category: ExpenseCategoryId;
      confidence: ConfidenceBand;
      /** One short sentence, safe to show a customer. */
      reason: string;
    }
  | { kind: "unplaceable"; reason: string }
  | {
      kind: "never_allowable";
      /** The deny-list entry that matched. */
      matched: string;
    };

/** The data half of a proposal, before branding. */
export interface ProposalData {
  group: MerchantGroup;
  outcome: ProposalOutcome;
}

declare const proposalBrand: unique symbol;

/**
 * A categorisation PROPOSAL — never a claim.
 *
 * Same instinct as `Reconciled<T>` in lib/statement-parse/types.ts: make the
 * unsafe path unrepresentable rather than merely discouraged. Only `asProposal`
 * below produces one, and nothing in this library produces a `Confirmed`, so a
 * downstream signature that demands `Confirmed` cannot be handed raw
 * categoriser output. The categoriser proposes; the customer decides.
 */
export type Proposal = ProposalData & { readonly [proposalBrand]: true };

declare const confirmedBrand: unique symbol;

/**
 * A proposal the CUSTOMER has confirmed.
 *
 * Declared here so the contract is visible from the producing side, but
 * deliberately UNCONSTRUCTIBLE here — there is no function in this library that
 * returns one. The live-questions step owns the constructor, and the recompute
 * step should accept only this type. That is what makes "no AI-proposed
 * category reaches a return unconfirmed" a compile error rather than a rule
 * someone has to remember.
 */
export type Confirmed = Proposal & { readonly [confirmedBrand]: true };

/**
 * Brand a proposal. The only way to produce a `Proposal`.
 *
 * A cast, exactly as the `reconcile*` functions in lib/statement-parse do —
 * the value is unchanged at runtime and the brand is a compile-time token.
 */
export function asProposal(data: ProposalData): Proposal {
  return data as Proposal;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-categorise/types.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Run the full checks**

```bash
npm test && npm run typecheck && npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add lib/expense-categorise/types.ts lib/expense-categorise/types.test.ts
git commit -m "feat(categorise): add domain types and the Proposal brand"
```

---

### Task 3: Merchant normalisation and grouping

**Files:**
- Create: `lib/expense-categorise/merchant.ts`
- Test: `lib/expense-categorise/merchant.test.ts`

**Interfaces:**
- Consumes: `MerchantGroup`, `CandidateLine` from `./types`; `Reconciled`, `ParsedBankStatement` from `@/lib/statement-parse/types`; `sumPence` from `@/lib/statement-parse/money`.
- Produces: `normaliseNarrative(description: string): string`, `groupMoneyOut(statements: readonly Reconciled<ParsedBankStatement>[]): readonly MerchantGroup[]`.

- [ ] **Step 1: Write the failing test**

Create `lib/expense-categorise/merchant.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { ParsedBankStatement, Reconciled } from "@/lib/statement-parse/types";
import { groupMoneyOut, normaliseNarrative } from "./merchant";

/**
 * Build a reconciled statement for a test. The cast stands in for the gate:
 * these tests are about grouping, and reaching the real `reconcileBankStatement`
 * would mean hand-balancing a statement for every fixture.
 */
function reconciled(
  transactions: ParsedBankStatement["transactions"],
): Reconciled<ParsedBankStatement> {
  return {
    accountLabel: "Current Account",
    accountNumberLast4: "4321",
    periodStart: "2025-06-01",
    periodEnd: "2025-06-30",
    openingBalancePence: 0,
    closingBalancePence: 0,
    transactions,
    unreadable: [],
  } as Reconciled<ParsedBankStatement>;
}

function out(description: string, moneyOutPence: number) {
  return { date: "2025-06-02", description, moneyInPence: null, moneyOutPence };
}

describe("normaliseNarrative", () => {
  it("collapses the same merchant behind different card references", () => {
    // The case that motivates grouping at all: one merchant, many references.
    expect(normaliseNarrative("SHELL 1234")).toBe(normaliseNarrative("SHELL 5678"));
  });

  it("strips dates in the forms statements print them", () => {
    expect(normaliseNarrative("SCREWFIX ON 12/06/25")).toBe("screwfix");
    expect(normaliseNarrative("SCREWFIX 12-06-2025")).toBe("screwfix");
    expect(normaliseNarrative("SCREWFIX 12 JUN")).toBe("screwfix");
  });

  it("strips card masks and long reference numbers", () => {
    expect(normaliseNarrative("TOOLSTATION xxxx9012")).toBe("toolstation");
    expect(normaliseNarrative("TOOLSTATION REF 998877")).toBe("toolstation");
  });

  it("strips the payment-method prefixes banks prepend", () => {
    expect(normaliseNarrative("CARD PAYMENT TO WICKES")).toBe("wickes");
    expect(normaliseNarrative("DIRECT DEBIT VODAFONE")).toBe("vodafone");
  });

  it("keeps short numbers that are part of a name", () => {
    // Stripping every digit run would merge "APEX 1 LTD" with "APEX 2 LTD",
    // which are different companies. Only runs of 4+ digits are references.
    expect(normaliseNarrative("APEX 1 LTD")).not.toBe(normaliseNarrative("APEX 2 LTD"));
  });

  it("does not merge two genuinely different merchants", () => {
    expect(normaliseNarrative("TESCO STORES")).not.toBe(normaliseNarrative("TESCO PETROL"));
  });

  it("falls back to the trimmed original when normalisation empties the string", () => {
    // A narrative that is nothing but a reference must still group somewhere
    // rather than being silently dropped.
    expect(normaliseNarrative("99887766")).toBe("99887766");
  });
});

describe("groupMoneyOut", () => {
  it("groups money-out lines by merchant and totals them exactly", () => {
    const groups = groupMoneyOut([
      reconciled([out("SCREWFIX DIRECT 1234", 4599), out("SCREWFIX DIRECT 5678", 1250)]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].merchantKey).toBe("screwfix direct");
    expect(groups[0].totalPence).toBe(5849);
    expect(groups[0].lines).toHaveLength(2);
  });

  it("ignores money in — that is income, not an expense candidate", () => {
    const groups = groupMoneyOut([
      reconciled([
        { date: "2025-06-03", description: "BUILDER LTD", moneyInPence: 250000, moneyOutPence: null },
        out("SCREWFIX", 4599),
      ]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].merchantKey).toBe("screwfix");
  });

  it("groups the same merchant across separate statements", () => {
    const groups = groupMoneyOut([
      reconciled([out("SHELL 1111", 6000)]),
      reconciled([out("SHELL 2222", 4000)]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].totalPence).toBe(10000);
  });

  it("keeps the first raw narrative as the example", () => {
    const groups = groupMoneyOut([reconciled([out("SHELL 1111", 6000), out("SHELL 2222", 4000)])]);
    expect(groups[0].exampleDescription).toBe("SHELL 1111");
  });

  it("returns an empty list for a statement with no money out", () => {
    expect(groupMoneyOut([reconciled([])])).toEqual([]);
  });

  it("orders groups by total spend, largest first", () => {
    // Largest spend is where a wrong category costs the most, so it is what a
    // reviewer should see at the top of a question list.
    const groups = groupMoneyOut([
      reconciled([out("SMALL SHOP", 500), out("BIG MERCHANT", 90000)]),
    ]);

    expect(groups.map((g) => g.merchantKey)).toEqual(["big merchant", "small shop"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/expense-categorise/merchant.test.ts`
Expected: FAIL — `Failed to resolve import "./merchant"`.

- [ ] **Step 3: Write the implementation**

Create `lib/expense-categorise/merchant.ts`:

```ts
/**
 * Narrative normalisation and money-out grouping.
 *
 * PURE and model-free — this is the stage that decides what gets classified,
 * and doing it in code rather than asking a model is what makes the grouping
 * deterministic. Two runs over the same statements produce the same groups.
 */

import { sumPence } from "@/lib/statement-parse/money";
import type { ParsedBankStatement, Reconciled } from "@/lib/statement-parse/types";
import type { CandidateLine, MerchantGroup } from "./types";

/** Payment-method noise banks prepend. Matched only as a leading prefix. */
const LEADING_NOISE = [
  "card payment to",
  "card payment",
  "direct debit",
  "standing order",
  "faster payment",
  "bank transfer",
  "contactless",
  "payment to",
  "pos",
];

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

/**
 * Reduce a printed narrative to a stable merchant key.
 *
 * The judgement call here is how aggressive to be. Stripping every digit run
 * would merge "APEX 1 LTD" with "APEX 2 LTD" — different companies, one key,
 * and a private-use percentage answered for one silently applied to the other.
 * So only runs of FOUR OR MORE digits are treated as references; shorter ones
 * are assumed to be part of the name. That errs toward too many groups rather
 * than too few, which costs a few extra questions instead of mis-grouping spend.
 *
 * Returns the trimmed, lowercased original if normalisation would empty the
 * string, so a narrative that is nothing but a reference still groups somewhere
 * instead of vanishing.
 */
export function normaliseNarrative(description: string): string {
  const original = description.trim().toLowerCase();
  let text = original;

  for (const prefix of LEADING_NOISE) {
    if (text.startsWith(`${prefix} `)) {
      text = text.slice(prefix.length + 1);
      break;
    }
  }

  text = text
    // Dates: 12/06/25, 12-06-2025, 12/06
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, " ")
    // Day-month and month-day: "12 jun", "jun 12"
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS})\\b`, "g"), " ")
    .replace(new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2}\\b`, "g"), " ")
    // Card masks: xxxx1234, ****5678
    .replace(/\b[x*]{2,}\s*\d+\b/g, " ")
    // Explicit reference markers, with or without the number attached
    .replace(/\bref(?:erence)?\b\s*\d*/g, " ")
    // Long digit runs — card suffixes and transaction references
    .replace(/\b\d{4,}\b/g, " ")
    // Everything that is not a letter, digit or space becomes a separator
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return text.length > 0 ? text : original;
}

/**
 * Group every money-out line across a batch of reconciled statements.
 *
 * Money IN is skipped: it is income, and this step is about expenses. The two
 * arrive as separate unsigned fields on `ParsedBankTransaction` precisely so
 * nothing downstream has to guess a sign convention.
 *
 * Takes `Reconciled<ParsedBankStatement>` so unreconciled figures cannot reach
 * this stage — a compile error, not a convention.
 *
 * Groups come back ordered by total spend, largest first: that is where a wrong
 * category costs the most, so it is what belongs at the top of a question list.
 */
export function groupMoneyOut(
  statements: readonly Reconciled<ParsedBankStatement>[],
): readonly MerchantGroup[] {
  const byKey = new Map<string, { example: string; lines: CandidateLine[] }>();

  for (const statement of statements) {
    for (const transaction of statement.transactions) {
      if (transaction.moneyOutPence === null) continue;

      const key = normaliseNarrative(transaction.description);
      const existing = byKey.get(key);
      const line: CandidateLine = {
        date: transaction.date,
        description: transaction.description,
        moneyOutPence: transaction.moneyOutPence,
      };

      if (existing) existing.lines.push(line);
      else byKey.set(key, { example: transaction.description, lines: [line] });
    }
  }

  const groups: MerchantGroup[] = [];
  for (const [merchantKey, { example, lines }] of byKey) {
    groups.push({
      merchantKey,
      exampleDescription: example,
      lines,
      totalPence: sumPence(lines.map((line) => line.moneyOutPence)),
    });
  }

  // Largest spend first. Tie-break on the key so the order is fully determined
  // rather than depending on Map insertion order for equal totals.
  return groups.sort(
    (a, b) => b.totalPence - a.totalPence || a.merchantKey.localeCompare(b.merchantKey),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-categorise/merchant.test.ts`
Expected: PASS (13 tests).

If `normaliseNarrative("SCREWFIX ON 12/06/25")` returns `"screwfix on"`, the bare `on` survived — add `"on"` handling by appending `.replace(/\bon\b\s*$/, " ")` after the date strip, then re-run. Do not add `on` to `LEADING_NOISE`: it would corrupt names beginning with it.

- [ ] **Step 5: Run the full checks**

```bash
npm test && npm run typecheck && npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add lib/expense-categorise/merchant.ts lib/expense-categorise/merchant.test.ts
git commit -m "feat(categorise): normalise narratives and group money-out by merchant"
```

---

### Task 4: Prompt contract and response schema

**Files:**
- Create: `lib/expense-categorise/protocol.ts`
- Test: `lib/expense-categorise/protocol.test.ts`

**Interfaces:**
- Consumes: `EXPENSE_CATEGORIES` from `@/config/expense-categories`; `MerchantGroup` from `./types`.
- Produces: `CATEGORISE_LEAK_MARKERS: readonly string[]`, `buildCategorisePrompt(): string`, `renderGroupsForPrompt(groups: readonly MerchantGroup[]): string`, `CATEGORISE_RESPONSE_SCHEMA: object`.

- [ ] **Step 1: Write the failing test**

Create `lib/expense-categorise/protocol.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import * as protocol from "./protocol";
import {
  buildCategorisePrompt,
  CATEGORISE_LEAK_MARKERS,
  CATEGORISE_RESPONSE_SCHEMA,
  renderGroupsForPrompt,
} from "./protocol";

const prompt = buildCategorisePrompt();

describe("CATEGORISE_LEAK_MARKERS", () => {
  it("is non-empty", () => {
    // Meta-guard: the assertions below are all "contains none of these", which
    // would pass vacuously if the list were emptied. Same reasoning as
    // RECONCILIATION_LEAK_MARKERS in lib/statement-parse/protocol.ts.
    expect(CATEGORISE_LEAK_MARKERS.length).toBeGreaterThan(0);
  });
});

describe("buildCategorisePrompt", () => {
  it("is generated from the config, so a new category cannot be forgotten", () => {
    for (const category of EXPENSE_CATEGORIES) {
      expect(prompt).toContain(category.id);
      expect(prompt).toContain(category.hint);
    }
  });

  it("never contains Aaron's allowability rules", () => {
    // The rules describe CLAIMING practice ("in practice we claim for
    // workwear"). This step only classifies; a classifier fed claim-practice
    // language starts making claim decisions that belong to the customer.
    for (const category of EXPENSE_CATEGORIES) {
      expect(prompt).not.toContain(category.rule);
    }
    expect(prompt.toLowerCase()).not.toContain("allowable");
    expect(prompt.toLowerCase()).not.toContain("claim");
  });

  it("NEVER states what a downstream check will do", () => {
    // The generalised reconciliation-leak lesson. A model told that a deny list
    // will catch fines, or that a human confirms everything afterwards, can
    // lean on that instead of answering carefully — and the output still looks
    // like success.
    const lowered = prompt.toLowerCase();
    for (const marker of CATEGORISE_LEAK_MARKERS) {
      expect(lowered).not.toContain(marker);
    }
  });

  it("offers an explicit way to decline rather than forcing a guess", () => {
    // Same design as `unreadable` in the parse prompts: without a legitimate
    // escape hatch, "be complete" beats "do not guess" every time.
    expect(prompt).toContain("unknown");
  });

  it("asks for one entry per merchant key it was given", () => {
    expect(prompt).toContain("merchantKey");
  });
});

describe("the prompt-caching split", () => {
  it("builds the instruction without any per-request data", () => {
    // LOAD-BEARING SEPARATION, not a style choice. The instruction is the
    // cacheable prefix and the merchant batch goes after the cache breakpoint,
    // so many batches reuse one cached prefix. Merging these into a single
    // buildPrompt(groups) would put varying data in the prefix and destroy
    // caching on every request — with no test failing and nothing looking
    // wrong. This assertion is what makes that refactor fail loudly.
    expect(buildCategorisePrompt.length).toBe(0);
    expect(buildCategorisePrompt()).toBe(buildCategorisePrompt());
  });

  it("keeps merchant data out of the instruction", () => {
    expect(prompt).not.toContain("SCREWFIX");
    expect(prompt).not.toContain("merchantKey: ");
  });
});

describe("renderGroupsForPrompt", () => {
  it("sends the merchant key, an example narrative and the line count", () => {
    const rendered = renderGroupsForPrompt([
      {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT 1234",
        lines: [
          { date: "2025-06-02", description: "SCREWFIX DIRECT 1234", moneyOutPence: 4599 },
          { date: "2025-06-09", description: "SCREWFIX DIRECT 5678", moneyOutPence: 1250 },
        ],
        totalPence: 5849,
      },
    ]);

    expect(rendered).toContain("screwfix");
    expect(rendered).toContain("SCREWFIX DIRECT 1234");
    expect(rendered).toContain("2");
  });

  it("sends no amount", () => {
    // Data minimisation, and a nudge the model should not have: a big number is
    // not evidence about what a merchant sells, and every field named here is a
    // field sent to a third-party model (UK GDPR Art. 5(1)(c)).
    const rendered = renderGroupsForPrompt([
      {
        merchantKey: "shell",
        exampleDescription: "SHELL 1111",
        lines: [{ date: "2025-06-02", description: "SHELL 1111", moneyOutPence: 6000 }],
        totalPence: 6000,
      },
    ]);

    expect(rendered).not.toContain("6000");
    expect(rendered).not.toContain("60.00");
  });
});

describe("CATEGORISE_RESPONSE_SCHEMA", () => {
  it("constrains category to the nine ids plus unknown", () => {
    // Cast through `unknown`: the schema is `as const`, so a direct cast to a
    // mutable shape is rejected as a possible mistake.
    const schema = CATEGORISE_RESPONSE_SCHEMA as unknown as {
      properties: {
        assignments: {
          items: { properties: { category: { enum: string[] } } };
        };
      };
    };
    const allowed = schema.properties.assignments.items.properties.category.enum;

    expect(allowed).toEqual([...EXPENSE_CATEGORIES.map((c) => c.id), "unknown"]);
  });

  it("forbids extra properties so a stray field fails at the API rather than here", () => {
    expect(JSON.stringify(CATEGORISE_RESPONSE_SCHEMA)).toContain('"additionalProperties":false');
  });
});

describe("the module surface", () => {
  it("exports no sampling parameter", () => {
    // temperature/top_p/top_k were removed from the Messages API: a request
    // carrying one is rejected with a 400 (see PR #200, which removed
    // PARSE_TEMPERATURE for exactly this reason). An exported constant reads as
    // a setting the transport should pass, so keep the surface clean.
    const offenders = Object.keys(protocol).filter((name) =>
      /temperature|top_?p|top_?k/i.test(name),
    );
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/expense-categorise/protocol.test.ts`
Expected: FAIL — `Failed to resolve import "./protocol"`.

- [ ] **Step 3: Write the implementation**

Create `lib/expense-categorise/protocol.ts`:

```ts
/**
 * Prompt contract and response schema for expense categorisation.
 *
 * Provider-neutral and PURE: no network, no secrets, no `server-only`, so unit
 * tests and a future route handler can both import it. Mirrors the split in
 * lib/statement-parse/protocol.ts, where the pure protocol lives apart from the
 * transport that speaks to a vendor. Nothing here transmits anything.
 *
 * NO SAMPLING PARAMETER IS DEFINED OR SENT. `temperature`, `top_p` and `top_k`
 * were removed from the Messages API — a request carrying one is rejected with
 * a 400 (PR #200 removed `PARSE_TEMPERATURE` for exactly this reason). Shape
 * behaviour with the prompt and `output_config.effort` instead.
 *
 * THE TWO-FUNCTION SPLIT IS LOAD-BEARING. `buildCategorisePrompt()` takes no
 * arguments and `renderGroupsForPrompt()` is separate, because the instruction
 * is the CACHEABLE PREFIX and the merchant batch belongs after the cache
 * breakpoint. A year of transactions is many batches against one unchanging
 * taxonomy, so the prefix is read far more often than it is written. Collapsing
 * these into one `buildPrompt(groups)` would move varying data into the prefix
 * and lose the cache on every single request — and nothing would look wrong,
 * which is why protocol.test.ts asserts the split directly.
 */

import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import type { MerchantGroup } from "./types";

/**
 * Phrases that must NEVER appear in a categorise prompt.
 *
 * The reconciliation-leak lesson, generalised. In lib/statement-parse the model
 * is never told the balance identity, because a model that knows it will
 * SATISFY it by inventing the closing transaction. The same failure shape
 * applies here in two ways: a model told a deny list will catch fines can stop
 * being careful about fines, and a model told a human confirms everything
 * afterwards can stop being careful full stop. Both produce output that looks
 * exactly like success.
 *
 * Exported so the prompt test asserts against this list rather than an inline
 * copy, and so emptying the list fails its own non-empty test instead of
 * silently retiring every assertion.
 */
export const CATEGORISE_LEAK_MARKERS: readonly string[] = [
  "deny list",
  "denylist",
  "never allowable",
  "not allowable",
  "will be rejected",
  "will be checked",
  "will be confirmed",
  "the customer will confirm",
  "someone will review",
  "a human will",
  "downstream",
  "second pass",
];

/** The category menu, generated from config so a new category cannot be missed. */
function renderCategoryMenu(): string {
  return EXPENSE_CATEGORIES.map(
    (category) => `- ${category.id} — ${category.label}: ${category.hint}`,
  ).join("\n");
}

/**
 * The instruction sent with every categorise call.
 *
 * Note what is absent: any allowability or claiming language, and any statement
 * about what happens to the answer afterwards. The model is asked one narrow
 * question — what kind of spend is this merchant — because that is the only
 * part of the decision it is qualified to make. Whether the spend is claimable,
 * and in what proportion, is Aaron's rule set and the customer's private-use
 * percentage, applied later in code.
 */
export function buildCategorisePrompt(): string {
  return [
    "You are sorting a sole trader's business bank transactions by the kind of spend each merchant represents.",
    "",
    "You will be given a list of merchants. Each has a merchantKey, an example narrative as printed on the statement, and how many transactions it covers.",
    "",
    "Assign each merchant to exactly one of these kinds:",
    renderCategoryMenu(),
    "",
    'If you cannot tell what a merchant sells, use "unknown". A merchant marked "unknown" is expected and useful; a confident-looking answer for a merchant you did not recognise is a serious error.',
    "",
    "Rules you must not break:",
    "- Return exactly one entry for every merchantKey you were given, using that exact string.",
    "- Do not invent a merchantKey, and do not merge or split the merchants you were given.",
    '- Use only the kind identifiers listed above, or "unknown". Never invent a new one.',
    '- Judge only from the narrative in front of you. If it is ambiguous, that is "unknown".',
    "- Set confidence to high only when the narrative names a merchant whose trade you recognise unambiguously.",
    "- Keep each reason to one short sentence describing what the merchant sells.",
    "- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.",
  ].join("\n");
}

/**
 * Render the merchant list for the prompt.
 *
 * DELIBERATELY NO AMOUNTS. Two reasons. The spend total is not evidence about
 * what a merchant sells, so it adds nothing but does invite the model to reason
 * from size ("this is large, it must be materials"). And every field named here
 * is a field sent to a third-party model — sending less is the data-minimisation
 * position (UK GDPR Art. 5(1)(c)), the same argument that keeps UTR and NI out
 * of `ParsedCisStatement`.
 */
export function renderGroupsForPrompt(groups: readonly MerchantGroup[]): string {
  return groups
    .map(
      (group) =>
        `- merchantKey: ${group.merchantKey} | example: ${group.exampleDescription} | transactions: ${group.lines.length}`,
    )
    .join("\n");
}

/**
 * JSON Schema for `output_config.format`.
 *
 * Structured outputs rather than the hand-rolled extract-then-validate route
 * lib/statement-parse uses: the API enforces the shape and the model retries on
 * mismatch, which is strictly stronger than tolerating prose and hoping. The
 * schema is flat with no recursion and no numeric constraints, so it stays
 * inside what structured outputs support.
 *
 * `additionalProperties: false` throughout, and `unknown` is in the category
 * enum so declining is a valid answer rather than something the model has to
 * smuggle out in the reason field.
 */
export const CATEGORISE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    assignments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          merchantKey: { type: "string" },
          category: {
            type: "string",
            enum: [...EXPENSE_CATEGORIES.map((category) => category.id), "unknown"],
          },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          reason: { type: "string" },
        },
        required: ["merchantKey", "category", "confidence", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["assignments"],
  additionalProperties: false,
} as const;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-categorise/protocol.test.ts`
Expected: PASS (12 tests).

If the "never contains Aaron's allowability rules" test fails on `"claim"`, a hint in Task 1 used the word — reword that hint to describe the spend, not its treatment.

- [ ] **Step 5: Run the full checks**

```bash
npm test && npm run typecheck && npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add lib/expense-categorise/protocol.ts lib/expense-categorise/protocol.test.ts
git commit -m "feat(categorise): add the prompt contract and structured-output schema"
```

---

### Task 5: Response validation and proposal assembly

**Files:**
- Create: `lib/expense-categorise/categorise.ts`
- Test: `lib/expense-categorise/categorise.test.ts`

**Interfaces:**
- Consumes: `NEVER_ALLOWABLE`, `expenseCategoryById` from `@/config/expense-categories`; `extractJsonObject`, `describeSchemaError` from `@/lib/statement-parse/protocol`; `ParseResult` from `@/lib/statement-parse/types`; `asProposal`, `MerchantGroup`, `Proposal` from `./types`.
- Produces: `categoriseGroups(groups, rawResponse): ParseResult<readonly Proposal[]>`, `matchNeverAllowable(group): string | null`.

- [ ] **Step 1: Write the failing test**

Create `lib/expense-categorise/categorise.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { categoriseGroups, matchNeverAllowable } from "./categorise";
import type { MerchantGroup } from "./types";

function group(merchantKey: string, description = merchantKey.toUpperCase()): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: description,
    lines: [{ date: "2025-06-02", description, moneyOutPence: 4599 }],
    totalPence: 4599,
  };
}

function response(assignments: unknown) {
  return JSON.stringify({ assignments });
}

describe("categoriseGroups", () => {
  it("turns a well-formed response into proposals", () => {
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        {
          merchantKey: "screwfix",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "Trade tool merchant.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0].outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("accepts a fenced response", () => {
    const raw = `\`\`\`json\n${response([
      { merchantKey: "screwfix", category: "materials", confidence: "low", reason: "Builders' merchant." },
    ])}\n\`\`\``;

    expect(categoriseGroups([group("screwfix")], raw).ok).toBe(true);
  });

  it("maps unknown to unplaceable rather than guessing a category", () => {
    const result = categoriseGroups(
      [group("mystery ltd")],
      response([
        { merchantKey: "mystery ltd", category: "unknown", confidence: "low", reason: "Cannot tell." },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome.kind).toBe("unplaceable");
  });

  it("treats a category outside the config as unplaceable, never as other", () => {
    // Coercing to `other` would be a silent claim on the subbie's behalf. The
    // schema should stop this at the API, so reaching here means something is
    // already wrong — fail toward asking, not toward claiming.
    const result = categoriseGroups(
      [group("odd")],
      response([
        { merchantKey: "odd", category: "entertainment", confidence: "high", reason: "Nights out." },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome.kind).toBe("unplaceable");
  });

  it("rejects a response that omits a merchant it was given", () => {
    const result = categoriseGroups(
      [group("screwfix"), group("shell")],
      response([
        { merchantKey: "screwfix", category: "materials", confidence: "high", reason: "Merchant." },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("shell");
  });

  it("rejects a merchantKey that was never sent", () => {
    // An invented key means the model was not answering the question asked.
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        { merchantKey: "screwfix", category: "materials", confidence: "high", reason: "Merchant." },
        { merchantKey: "invented", category: "other", confidence: "low", reason: "?" },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("invented");
  });

  it("rejects a duplicate merchantKey", () => {
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        { merchantKey: "screwfix", category: "materials", confidence: "high", reason: "A." },
        { merchantKey: "screwfix", category: "tools_and_equipment", confidence: "high", reason: "B." },
      ]),
    );

    expect(result.ok).toBe(false);
  });

  it("fails closed on malformed JSON", () => {
    expect(categoriseGroups([group("screwfix")], "sorry, I cannot help").ok).toBe(false);
  });

  it("names only the field in a schema error, never the narrative", () => {
    // Error text can reach an operator surface or a log; a full dump would
    // carry transcribed financial data with it.
    const result = categoriseGroups(
      [group("screwfix", "SCREWFIX SECRET REF")],
      response([{ merchantKey: "screwfix", category: "materials", confidence: 9, reason: "x" }]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain("SECRET");
  });
});

describe("the deny list", () => {
  it("has no effect while it is empty", () => {
    // Documents today's reality rather than pretending: Aaron has not supplied
    // a list, so nothing is caught yet.
    expect(matchNeverAllowable(group("parking fine"))).toBeNull();
  });

  it("overrides the model when an entry matches", async () => {
    // Confidence must not be able to talk its way past the deny list, so this
    // stubs a populated list rather than waiting on Aaron.
    vi.resetModules();
    vi.doMock("@/config/expense-categories", async () => {
      const actual = await vi.importActual<
        typeof import("@/config/expense-categories")
      >("@/config/expense-categories");
      return { ...actual, NEVER_ALLOWABLE: ["parking fine"] };
    });

    const { categoriseGroups: withDenyList } = await import("./categorise");
    const result = withDenyList(
      [group("ncp parking fine", "NCP PARKING FINE")],
      response([
        {
          merchantKey: "ncp parking fine",
          category: "motor_and_fuel",
          confidence: "high",
          reason: "Parking for a job.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "never_allowable",
      matched: "parking fine",
    });

    vi.doUnmock("@/config/expense-categories");
    vi.resetModules();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/expense-categorise/categorise.test.ts`
Expected: FAIL — `Failed to resolve import "./categorise"`.

- [ ] **Step 3: Write the implementation**

Create `lib/expense-categorise/categorise.ts`:

```ts
/**
 * Validate a categorise response and assemble proposals.
 *
 * PURE: takes the raw response text, returns proposals or a message. Failure is
 * never a throw, matching `parseBankStatementResponse`.
 *
 * The ordering in here is the whole safety argument. The deny list is applied
 * BEFORE the model's answer is honoured, so no amount of confidence can talk
 * spend past it; and anything the model could not place, or placed outside the
 * config, becomes a question rather than a category.
 */

import { NEVER_ALLOWABLE, expenseCategoryById } from "@/config/expense-categories";
import { describeSchemaError, extractJsonObject } from "@/lib/statement-parse/protocol";
import type { ParseResult } from "@/lib/statement-parse/types";
import { z } from "zod";
import { asProposal } from "./types";
import type { MerchantGroup, Proposal } from "./types";

/**
 * zod rather than hand-rolled guards, for the same reason
 * lib/statement-parse/protocol.ts gives: this validates LANGUAGE-MODEL output,
 * where a hand-written guard's missed branch becomes a silent acceptance.
 *
 * `category` is a plain string here, not an enum: the config is the authority on
 * which ids exist, and checking it below lets an out-of-config value degrade to
 * "ask the customer" instead of failing the whole batch.
 */
const responseSchema = z.object({
  assignments: z.array(
    z.object({
      merchantKey: z.string(),
      category: z.string(),
      confidence: z.enum(["high", "medium", "low"]),
      reason: z.string(),
    }),
  ),
});

/**
 * The deny-list entry matching this group, or `null`.
 *
 * Checks the normalised key and every line's description, case-insensitively,
 * so an entry catches spend however the narrative was printed.
 *
 * Returns `null` for everything today because `NEVER_ALLOWABLE` is empty
 * pending Aaron — see the note on that constant.
 */
export function matchNeverAllowable(group: MerchantGroup): string | null {
  const haystacks = [
    group.merchantKey.toLowerCase(),
    ...group.lines.map((line) => line.description.toLowerCase()),
  ];

  for (const entry of NEVER_ALLOWABLE) {
    if (haystacks.some((text) => text.includes(entry))) return entry;
  }
  return null;
}

/**
 * Validate a raw model response against the groups it was asked about.
 *
 * Fails the whole batch on a structural problem — a missing merchant, an
 * invented one, a duplicate — because each means the model was not answering the
 * question asked, and a partially-answered batch silently drops spend. Degrades
 * a single unrecognised or out-of-config category to `unplaceable` instead,
 * because that is a legitimate answer about one merchant rather than a broken
 * response.
 */
export function categoriseGroups(
  groups: readonly MerchantGroup[],
  rawResponse: string,
): ParseResult<readonly Proposal[]> {
  const extracted = extractJsonObject(rawResponse);
  if (!extracted.ok) return extracted;

  const parsed = responseSchema.safeParse(extracted.value);
  if (!parsed.success) {
    return { ok: false, error: describeSchemaError(parsed.error) };
  }

  const byKey = new Map<string, (typeof parsed.data.assignments)[number]>();
  for (const assignment of parsed.data.assignments) {
    if (byKey.has(assignment.merchantKey)) {
      return { ok: false, error: `duplicate merchantKey: ${assignment.merchantKey}` };
    }
    byKey.set(assignment.merchantKey, assignment);
  }

  const asked = new Set(groups.map((group) => group.merchantKey));
  for (const key of byKey.keys()) {
    if (!asked.has(key)) {
      return { ok: false, error: `response named a merchantKey that was not sent: ${key}` };
    }
  }

  const proposals: Proposal[] = [];
  for (const group of groups) {
    const assignment = byKey.get(group.merchantKey);
    if (!assignment) {
      return { ok: false, error: `response omitted merchantKey: ${group.merchantKey}` };
    }

    // Deny list first, so confidence cannot override it.
    const denied = matchNeverAllowable(group);
    if (denied !== null) {
      proposals.push(asProposal({ group, outcome: { kind: "never_allowable", matched: denied } }));
      continue;
    }

    if (assignment.category === "unknown") {
      proposals.push(asProposal({ group, outcome: { kind: "unplaceable", reason: assignment.reason } }));
      continue;
    }

    const category = expenseCategoryById(assignment.category);
    if (category === undefined) {
      // The schema should have prevented this at the API. Reaching here means
      // something upstream is already wrong, so fail toward asking.
      proposals.push(
        asProposal({
          group,
          outcome: {
            kind: "unplaceable",
            reason: "The suggested category is not one we recognise.",
          },
        }),
      );
      continue;
    }

    proposals.push(
      asProposal({
        group,
        outcome: {
          kind: "proposed",
          category: category.id,
          confidence: assignment.confidence,
          reason: assignment.reason,
        },
      }),
    );
  }

  return { ok: true, value: proposals };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/expense-categorise/categorise.test.ts`
Expected: PASS (11 tests).

- [ ] **Step 5: Run the full checks**

```bash
npm test && npm run typecheck && npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add lib/expense-categorise/categorise.ts lib/expense-categorise/categorise.test.ts
git commit -m "feat(categorise): validate responses and assemble proposals"
```

---

### Task 6: Sync the documentation

**Files:**
- Modify: `CLAUDE.md` (the Document Intake section, "Still not built" line)
- Modify: `.claude/rules/document-intake.md`

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces: no code.

- [ ] **Step 1: Read the current wording**

```bash
rtk proxy grep -n "Still not built" CLAUDE.md .claude/rules/document-intake.md
```

`CLAUDE.md` currently reads: **"Still not built:** no categorise / recompute / second-check pass, and no export to Aaron." That is now wrong about categorise in the same specific way it was wrong about parse before PR #194 — the library exists, and nothing imports it.

- [ ] **Step 2: Update `CLAUDE.md`**

Replace the "Still not built" line in the Document Intake section with:

```markdown
**Categorisation exists as a pure library but is UNWIRED** — [lib/expense-categorise/](lib/expense-categorise/) proposes an HMRC trade-expense category per merchant, with the taxonomy in [config/expense-categories.ts](config/expense-categories.ts) behind `EXPENSE_TAXONOMY_SIGNED_OFF` (default **false**). Same posture as `lib/statement-parse/`: no transport, table, route or flag, so nothing is sent anywhere and no figure reaches a customer surface. It consumes `Reconciled<ParsedBankStatement>`, so unreconciled figures cannot reach it — a compile error, not a convention. It emits `Proposal` values and **never** a claim: only the (unbuilt) live-questions step can produce `Confirmed`, which is what stops an AI-suggested category landing on a return unconfirmed. The never-allowable deny list is **empty pending Aaron**, so there is currently no backstop against a fine or client entertaining.

**Still not built:** no recompute / second-check pass, no live-questions flow, and no export to Aaron.
```

- [ ] **Step 3: Add the taxonomy row to the "Where to put things" table**

In the Project Structure table in `CLAUDE.md`, after the `config/tax-rates.ts` row, add:

```markdown
| An expense category or allowability rule  | `config/expense-categories.ts` |
```

- [ ] **Step 4: Update `.claude/rules/document-intake.md`**

Apply the same correction there — it carries the detailed not-built scope that `CLAUDE.md` summarises. Keep the two consistent: `CLAUDE.md` gets the summary above, the rule file gets the detail (stage breakdown, the `Proposal`/`Confirmed` contract, and the empty deny list as a named gap).

- [ ] **Step 5: Verify the docs match the code**

```bash
rtk proxy grep -rn "categorise" CLAUDE.md .claude/rules/document-intake.md
ls lib/expense-categorise/ config/expense-categories.ts
```
Expected: every path named in the docs exists; no doc still claims categorisation is unbuilt.

- [ ] **Step 6: Run the full checks and commit**

```bash
npm test && npm run typecheck && npm run lint
git add CLAUDE.md .claude/rules/document-intake.md
git commit -m "docs(categorise): record the categorise library as built but unwired"
```

---

## Opening the PR

Use `/commit-push-pr`, which runs the pre-PR checks and refuses to open the PR if they fail. PR title (it becomes the squashed commit):

```
feat(categorise): propose HMRC expense categories from reconciled statements
```

The body should say plainly that the library is unwired, that `EXPENSE_TAXONOMY_SIGNED_OFF` is false, and that the deny list is empty pending Aaron — a reviewer should not have to discover that the backstop is missing.

## Deliberately not in this plan

Each of these is out of scope in the spec, and building any of them here would widen the change past one reviewable PR:

- **Apportionment arithmetic** — motor and phone private-use percentages, use of home. Aaron will not calculate the last one; the customer supplies the figures. Live-questions flow.
- **Mileage vs actual motor costs**, and the method lock across tax years. The customer's choice, recorded and carried forward. Live-questions flow.
- **The box-20 total**, and any recompute of tax or Class 4 NIC. Recompute step.
- **The deny list's contents** — blocked on Aaron. Task 1 ships the mechanism and the gate that stops sign-off without it.
- **The use-of-home rate** — blocked on Aaron, and on sourcing HMRC's banded monthly figures from gov.uk. His quoted £6/week is the employee homeworking allowance, not the self-employed rate.
- **Transport, route, table, migration, feature flag** — deliberately absent, as with parse.
- **CIS statement categorisation.** Bank statements only. The materials overlap between a CIS statement's `materialsPence` and bank spend at a builders' merchant is a **double-count risk** that belongs in recompute; Task 5 keeps each proposal's source lines so recompute can see it.
