# Acting on Aaron's 5 August Replies — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Act on everything Aaron confirmed in his two 5 Aug 2026 replies — fill the expense
deny list and sign off the taxonomy, fill SA103S boxes 7 and 2, answer the TR2 questions, and add
the SA110 tax calculation summary — without changing the two things he flagged that are already
correct.

**Architecture:** Four independently-shippable PRs. PR A touches only the expense taxonomy and
its docs. PRs B, C and D all modify `config/hmrc-pdf-layout.ts`, `lib/filing/sa103s-pdf.ts` and
`lib/filing/sa103s-return.ts`, so they are **strictly sequential** — each branches off `develop`
only after its predecessor merges.

**Tech Stack:** TypeScript (strict), Next.js 16 App Router, Vitest, `@libpdf/core` for PDF
fill/overlay, Biome for lint+format, Zod for model-response validation.

**Spec:** [docs/superpowers/specs/2026-08-06-aaron-review-follow-up-design.md](../specs/2026-08-06-aaron-review-follow-up-design.md)

## Global Constraints

- **Never invent an authoritative tax figure.** Regulated figures live in config behind a
  sign-off flag, sourced from gov.uk with the source cited in a comment, never hardcoded in an
  engine.
- **Do not touch what is already correct.** TR1 identifiers (UTR/NINO/DOB/issue address) and TR6
  boxes 4–7 are verified working. No PR in this plan modifies them.
- **`lib/filing/*` stays pure:** no Supabase, no env, no network, no `Date.now()`. Deterministic —
  same input, same output bytes. Never build any part of the PDF with `PDF.create()`; add pages to
  a loaded template (`doc.addPage({ insertAt: 0 })`) so the fixed template metadata is inherited.
- **Coordinates are measured, never estimated.** Every placement is re-derived from the committed
  template in `lib/filing/sa103s-pdf.test.ts`. Match cells at the **expected** bottom edge derived
  from the config — never "the nearest matching row".
- **Never state the reconciliation rule** in any prompt under `lib/statement-parse/` or
  `lib/expense-categorise/`. `RECONCILIATION_LEAK_MARKERS` fails CI on such phrases.
- **Aaron's allowability `rule` text must never reach a prompt.** The classifier sees `hint` only.
- **Pre-PR gate, every PR:** `npm test`, `npm run typecheck`, `npm run build` must pass before
  opening. Never commit on `develop`/`main` (a PreToolUse hook blocks it). PR title is a
  Conventional Commit — it becomes the squashed commit.
- **Between PRs:** `git fetch --prune` and confirm the previous remote branch is gone before
  cutting the next. PRs here merge within minutes and the branch auto-deletes; pushing to a stale
  branch silently re-creates it instead of updating the PR.
- **Worktree note:** `npm run build` (Turbopack) requires `npm ci` inside the worktree. `npm test`,
  `typecheck` and `lint` resolve from the parent checkout. Do **not** run `npm run cf-typegen` — it
  regenerates `cloudflare-env.d.ts` and breaks the build at `PrepareReturnForm.tsx`.

---

# PR A — Expense taxonomy: fill the deny list and sign off

**Branch:** `feat/expense-taxonomy-signoff` off `develop`
**PR title:** `feat(categorise): fill the never-allowable deny list and sign off the taxonomy`

**Independent of B/C/D** except that both A and D edit `CLAUDE.md`; the sequencing handles it.

## File Structure

| File | Responsibility in this PR |
| --- | --- |
| `config/expense-categories.ts` | Deny-list entries; use-of-home bands + flags; flip the sign-off gate. The single source of truth. |
| `config/expense-categories.test.ts` | Invert the "gate is closed" assertion; add band and precision tests. |
| `lib/expense-categorise/types.ts` | Add the `capital_item` variant to `ProposalOutcome`. |
| `lib/expense-categorise/categorise.ts` | Update the stale "returns null for everything" comment; exhaustive handling of the new variant. |
| `lib/expense-categorise/categorise.test.ts` | Deny-list tests now have real entries to exercise. |
| `CLAUDE.md`, `.claude/rules/document-intake.md` | Remove the "deny list empty / flag false" claims, which become false. |

## Interfaces

- **Produces:** `NEVER_ALLOWABLE: readonly string[]` (non-empty),
  `USE_OF_HOME_FLAT_RATE_BANDS: readonly UseOfHomeBand[]`,
  `USE_OF_HOME_MIN_HOURS_PER_MONTH: 25`, `EXPENSE_TAXONOMY_SIGNED_OFF: true`, and the
  `ProposalOutcome` variant `{ kind: "capital_item"; reason: string }`.

---

### Task A1: Add the never-allowable deny-list entries

**Files:**
- Modify: `config/expense-categories.ts` (the `NEVER_ALLOWABLE` block, currently lines ~155–180)
- Test: `config/expense-categories.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `NEVER_ALLOWABLE: readonly string[]`, non-empty, all lowercase and trimmed.

- [ ] **Step 1: Write the failing tests**

Add to the `describe("the sign-off gate")` block in `config/expense-categories.test.ts`:

```ts
  it("carries the deny-list entries Aaron confirmed on 5 Aug 2026", () => {
    // "Never allowable list is correct" — his reply to the 5 Aug list. Only the
    // machine-checkable items are here; see the constant's own comment for the
    // three that no substring can decide.
    expect(NEVER_ALLOWABLE.length).toBeGreaterThan(0);
    for (const needed of [
      "parking fine",
      "penalty charge notice",
      "national insurance",
    ]) {
      expect(NEVER_ALLOWABLE).toContain(needed);
    }
  });

  it("uses no entry short or generic enough to hit an ordinary merchant", () => {
    // THE PRECISION ASSERTION. Entries are matched with `includes`, so a short
    // generic word denies legitimate spend: "fine" hits "Fine Foods", "pcn" hits
    // "Pcnwell Ltd", "drawings" hits the draughtsman supplier "Technical
    // Drawings Ltd". A false positive here under-claims — the safe direction, but
    // still a wrong return, and silent.
    for (const entry of NEVER_ALLOWABLE) {
      expect(entry.length).toBeGreaterThanOrEqual(8);
    }
    for (const banned of ["fine", "pcn", "drawings", "tax", "food"]) {
      expect(NEVER_ALLOWABLE).not.toContain(banned);
    }
  });

  it("never denies a charge that is itself allowable", () => {
    // The congestion charge is allowable travel; only its PENALTY is not. An
    // entry of "congestion charge" would deny the base charge too.
    expect(NEVER_ALLOWABLE).not.toContain("congestion charge");
    expect(NEVER_ALLOWABLE).toContain("congestion charge penalty");
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: FAIL — `NEVER_ALLOWABLE.length` is `0`, so the `toContain` assertions fail.

- [ ] **Step 3: Fill the constant**

Replace the `NEVER_ALLOWABLE` export and its doc comment in `config/expense-categories.ts`:

```ts
/**
 * Spend that is NEVER allowable, whatever the classifier thinks.
 *
 * PROVENANCE: put to Aaron on 5 Aug 2026 as a list to strike through and add to;
 * he replied "Never allowable list is correct" (5 Aug 2026, 20:21) and struck
 * nothing. Regulated content — a change needs his sign-off, not a code edit.
 *
 * Entries are lowercase substrings matched case-insensitively against the
 * normalised merchant key and each line's description (`matchNeverAllowable`
 * uses `text.includes(entry)`).
 *
 * CHOSEN FOR PRECISION, NOT COVERAGE, because `includes` is blunt. "fine" would
 * match "Fine Foods"; "drawings" would match the draughtsman supplier "Technical
 * Drawings Ltd"; "congestion charge" would deny the base charge, which IS
 * allowable travel — only its penalty is not. A false positive here UNDER-claims:
 * the safe direction, but still a wrong return, and nothing on screen looks off.
 * So entries are specific multi-word strings and the list is deliberately narrow.
 *
 * THREE OF AARON'S SEVEN ITEMS ARE NOT REACHABLE THIS WAY, and this comment says
 * so rather than letting the list imply otherwise:
 *  - Ordinary non-protective clothing and non-business food are judgements about
 *    what a transaction was FOR. They stay inside `protective_clothing` and
 *    `travel_and_subsistence`, both of which force customer confirmation of
 *    anything read off a statement — the control Aaron himself named.
 *  - CLIENT ENTERTAINING has no mechanism at all. A restaurant line is
 *    entertaining or subsistence depending on who was at the table, and no
 *    narrative distinguishes them. It is a confirmation question, full stop.
 *  - CAPITAL ITEMS ARE DELIBERATELY ABSENT. Denying them would discard a
 *    legitimate claim: Aaron's own caveat is "for assets we need to remember to
 *    claim capital allowances". They route to the AIA/WDA relief instead — see
 *    the `capital_item` outcome in lib/expense-categorise/types.ts.
 */
export const NEVER_ALLOWABLE: readonly string[] = [
  // Fines and penalties. Never allowable however the narrative is printed.
  "parking fine",
  "penalty charge notice",
  "fixed penalty",
  "late filing penalty",
  "speeding fine",
  "congestion charge penalty",
  // The trader's own drawings or wages — not a business expense, a withdrawal.
  // Qualified rather than bare "drawings", which hits genuine suppliers.
  "owner drawings",
  "proprietor drawings",
  // The trader's personal tax and National Insurance.
  "hmrc self assessment",
  "payment on account",
  "national insurance",
  "class 2 nic",
  "class 4 nic",
];
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: PASS on the three new tests. The existing "keeps deny-list entries lowercase" test now
does real work; it must also pass.

Also run the library's own suite, which stubs the constant but imports the module:
Run: `npx vitest run lib/expense-categorise/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add config/expense-categories.ts config/expense-categories.test.ts
git commit -m "feat(categorise): fill the never-allowable deny list from Aaron's 5 Aug sign-off"
```

---

### Task A2: Record use-of-home as hours-banded, with the gov.uk figures

**Files:**
- Modify: `config/expense-categories.ts` (the `use_of_home` entry; add the band constants and the
  `needsCustomerHours` field to `ExpenseCategory`)
- Test: `config/expense-categories.test.ts`

**Interfaces:**
- Consumes: `ExpenseCategory` from Task A1's file.
- Produces: `UseOfHomeBand` interface, `USE_OF_HOME_FLAT_RATE_BANDS`,
  `USE_OF_HOME_MIN_HOURS_PER_MONTH`, `useOfHomeMonthlyRate(hoursPerMonth: number): number | null`,
  and `ExpenseCategory.needsCustomerHours: boolean`.

- [ ] **Step 1: Write the failing tests**

Replace the existing `it("marks use of home as one we never calculate")` test — the meaning has
changed, so the test name changes with it — and add the band tests:

```ts
  it("applies HMRC's published table to declared hours, but never apportions bills", () => {
    // CHANGED MEANING, 5 Aug 2026. Aaron confirmed the hours-banded method
    // ("Use of home is based per hours as you suggested so go with that"), so we
    // do now derive the amount — from HMRC's published flat rate applied to hours
    // the customer declares. What he refused is still refused: we never apportion
    // household bills ("We don't want to get involved in calculating this").
    const useOfHome = expenseCategoryById("use_of_home");
    expect(useOfHome?.weCalculate).toBe(true);
    expect(useOfHome?.needsCustomerHours).toBe(true);
  });

  it("asks for hours only where hours are the input", () => {
    // No other category needs an hours figure; a stray true here would put an
    // irrelevant question in front of the customer.
    const others = EXPENSE_CATEGORIES.filter((c) => c.id !== "use_of_home");
    for (const category of others) {
      expect(category.needsCustomerHours).toBe(false);
    }
  });

describe("use-of-home flat rate", () => {
  it("carries HMRC's three published monthly bands", () => {
    expect(USE_OF_HOME_FLAT_RATE_BANDS).toEqual([
      { minHours: 25, maxHours: 50, monthlyRate: 10 },
      { minHours: 51, maxHours: 100, monthlyRate: 18 },
      { minHours: 101, maxHours: null, monthlyRate: 26 },
    ]);
  });

  it("allows no claim below the 25-hour monthly minimum", () => {
    // THE LOAD-BEARING ASSERTION. gov.uk: "You can only use simplified expenses
    // if you work for 25 hours or more a month from home." The bands are not a
    // continuous function — returning the bottom band's £10 for someone doing 10
    // hours a month would OVER-claim, for exactly the mostly-on-site subbie this
    // whole method was checked against.
    expect(useOfHomeMonthlyRate(0)).toBeNull();
    expect(useOfHomeMonthlyRate(24)).toBeNull();
    expect(useOfHomeMonthlyRate(25)).toBe(10);
  });

  it("picks the right band at every boundary", () => {
    expect(useOfHomeMonthlyRate(50)).toBe(10);
    expect(useOfHomeMonthlyRate(51)).toBe(18);
    expect(useOfHomeMonthlyRate(100)).toBe(18);
    expect(useOfHomeMonthlyRate(101)).toBe(26);
    expect(useOfHomeMonthlyRate(400)).toBe(26);
  });

  it("keeps phone and internet independently claimable", () => {
    // gov.uk: "The flat rate does not include telephone or internet expenses."
    // So taking the use-of-home flat rate must NOT suppress the phone category —
    // doing so would be a silent under-claim. Recorded as a test because the
    // opposite assumption ("the flat rate covers the house") is the natural one.
    const phone = expenseCategoryById("phone_and_internet");
    expect(phone?.weCalculate).toBe(true);
    expect(phone?.needsCustomerApportionment).toBe(true);
  });
});
```

Add `EXPENSE_CATEGORIES`, `USE_OF_HOME_FLAT_RATE_BANDS` and `useOfHomeMonthlyRate` to the import
at the top of the test file.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: FAIL — `useOfHomeMonthlyRate` is not exported, `needsCustomerHours` does not exist.

- [ ] **Step 3: Implement**

In `config/expense-categories.ts`, add to the `ExpenseCategory` interface:

```ts
  /**
   * True when the claimable amount is derived from HOURS the customer declares
   * rather than from any transaction. Only `use_of_home`: no bank line reveals
   * how many hours someone worked at their kitchen table, so this is a
   * live-questions input, not something a statement can answer.
   */
  needsCustomerHours: boolean;
```

Add `needsCustomerHours: false` to all eight other categories, and update `use_of_home`:

```ts
  {
    id: "use_of_home",
    label: "Use of home",
    rule: "Allowable, on HMRC's hours-banded simplified-expenses flat rate — Aaron, 5 Aug 2026: \"Use of home is based per hours as you suggested so go with that.\" We apply the published monthly rate to the hours the customer declares. We do NOT apportion household bills, which is the part he declined: \"We don't want to get involved in calculating this.\"",
    hint: "Household costs where part of the home is used for the business — a share of energy, council tax, rent or insurance.",
    needsCustomerApportionment: false,
    needsCustomerHours: true,
    weCalculate: true,
  },
```

Note `needsCustomerApportionment` flips to `false`: the flat rate needs an hours figure, not a
private-use percentage. Then add the bands:

```ts
/** One row of HMRC's simplified-expenses table. `maxHours` null means open-ended. */
export interface UseOfHomeBand {
  minHours: number;
  maxHours: number | null;
  /** Whole-pound flat rate per month. */
  monthlyRate: number;
}

/**
 * Fewest hours of business use per month that permit ANY simplified-expenses
 * claim. gov.uk: "You can only use simplified expenses if you work for 25 hours
 * or more a month from home."
 *
 * Below this there is no flat-rate claim at all — the bands are NOT a continuous
 * function, and treating them as one (returning £10 for 10 hours) over-claims for
 * precisely the mostly-on-site subbie the method was checked against.
 */
export const USE_OF_HOME_MIN_HOURS_PER_MONTH = 25;

/**
 * HMRC's flat rates for working from home under simplified expenses.
 *
 * METHOD signed off by Aaron on 5 Aug 2026 (hours-banded, not the £6/week
 * employee allowance he first quoted). FIGURES sourced from gov.uk, NOT from him
 * — his confirmation of the numbers is still outstanding:
 * https://www.gov.uk/simpler-income-tax-simplified-expenses/working-from-home
 * (retrieved 2026-08-06).
 *
 * The rate EXCLUDES telephone and internet, which are claimed separately on their
 * business-use proportion — hence the distinct `phone_and_internet` category.
 * Suppressing that category when this rate is used would be a silent under-claim.
 */
export const USE_OF_HOME_FLAT_RATE_BANDS: readonly UseOfHomeBand[] = [
  { minHours: 25, maxHours: 50, monthlyRate: 10 },
  { minHours: 51, maxHours: 100, monthlyRate: 18 },
  { minHours: 101, maxHours: null, monthlyRate: 26 },
];

/**
 * The monthly flat rate for `hoursPerMonth`, or `null` when no flat-rate claim is
 * permitted (below USE_OF_HOME_MIN_HOURS_PER_MONTH).
 *
 * Returns null rather than 0 for the same reason `computeSa103sBoxes` returns null
 * for boxes 28/31: zero is a positive assertion that the claim is nil, whereas null
 * says this method does not apply.
 */
export function useOfHomeMonthlyRate(hoursPerMonth: number): number | null {
  if (hoursPerMonth < USE_OF_HOME_MIN_HOURS_PER_MONTH) return null;
  const band = USE_OF_HOME_FLAT_RATE_BANDS.find(
    (b) => hoursPerMonth >= b.minHours && (b.maxHours === null || hoursPerMonth <= b.maxHours),
  );
  return band?.monthlyRate ?? null;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run config/expense-categories.test.ts && npx tsc --noEmit`
Expected: PASS, and no type error (adding a required interface field is a compile error at every
category literal until all nine carry it — that is intended).

- [ ] **Step 5: Commit**

```bash
git add config/expense-categories.ts config/expense-categories.test.ts
git commit -m "feat(categorise): record use of home as HMRC's hours-banded flat rate"
```

---

### Task A3: Add the `capital_item` outcome variant

**Files:**
- Modify: `lib/expense-categorise/types.ts`
- Test: `lib/expense-categorise/types.test.ts`

**Interfaces:**
- Consumes: `ProposalOutcome` from `lib/expense-categorise/types.ts`.
- Produces: the union variant `{ kind: "capital_item"; reason: string }`.

**Why it is declared but not constructed here.** The classifier is deliberately amount-blind —
`renderGroupsForPrompt` sends the merchant key, one example narrative and a transaction count, and
never an amount. Capital-versus-revenue is largely an amount question, and any threshold would be
a new regulated figure Aaron has not given. So this variant follows the exact idiom `Confirmed`
already uses in this file: declared so the contract is visible and every consumer must handle it,
deliberately unconstructible here, with the constructor owned by the AIA/WDA work.

- [ ] **Step 1: Write the failing test**

Add to `lib/expense-categorise/types.test.ts`:

```ts
  it("can express a capital item without claiming it as an expense", () => {
    // Aaron, 5 Aug 2026: "for assets we need to remember to claim capital
    // allowances". So capital spend must NOT go on the deny list — denying it
    // would silently discard a legitimate AIA/WDA claim, the mirror image of
    // over-claiming. It gets its own outcome instead.
    //
    // Distinct from `unplaceable` on purpose: that means "the classifier could
    // not tell", this means "we know what it is and it belongs in a different
    // relief". Collapsing them loses what the AIA/WDA route needs.
    const outcome: ProposalOutcome = {
      kind: "capital_item",
      reason: "An asset purchase — claimed through capital allowances, not as an expense.",
    };
    expect(outcome.kind).toBe("capital_item");
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/expense-categorise/types.test.ts`
Expected: FAIL — TypeScript rejects `"capital_item"`, which is not in the union.

- [ ] **Step 3: Add the variant**

In `lib/expense-categorise/types.ts`, extend `ProposalOutcome` and update its doc comment's
opening line from "Three outcomes" to "Four outcomes":

```ts
  | {
      kind: "capital_item";
      /** One short sentence, safe to show a customer. */
      reason: string;
    };
```

Append to the `ProposalOutcome` doc comment:

```
 * `capital_item` exists because of Aaron's 5 Aug 2026 caveat — "for assets we
 * need to remember to claim capital allowances". Capital spend is therefore kept
 * OFF the deny list: denying it would silently discard a legitimate AIA/WDA
 * claim, which is the mirror image of over-claiming and just as invisible.
 *
 * DELIBERATELY UNCONSTRUCTIBLE IN THIS LIBRARY, exactly like `Confirmed` below.
 * Nothing here returns one, and that is not an omission: the classifier is
 * amount-blind by design (`renderGroupsForPrompt` sends no amount), and
 * capital-versus-revenue turns on amount. Any threshold would be a new regulated
 * figure Aaron has not given. The AIA/WDA engine work owns the constructor — see
 * the Things task "Build Aaron's AIA/WDA asset-treatment rule into the engine",
 * which carries its own traps (no AIA on cars; the £12,570 floor cap).
 *
 * Declaring it here still earns its place: every consumer that switches on `kind`
 * is a compile error until it decides what a capital item means, which is how
 * this repo already forces `Reconciled<T>` and `Proposal`/`Confirmed` decisions.
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/expense-categorise/ && npx tsc --noEmit`
Expected: PASS. If `tsc` reports a non-exhaustive switch anywhere on `outcome.kind`, that is the
variant doing its job — handle it explicitly rather than adding a `default`.

- [ ] **Step 5: Commit**

```bash
git add lib/expense-categorise/types.ts lib/expense-categorise/types.test.ts
git commit -m "feat(categorise): add a capital_item outcome so assets route to capital allowances"
```

---

### Task A4: Flip the sign-off gate and correct the docs

**Files:**
- Modify: `config/expense-categories.ts` (`EXPENSE_TAXONOMY_SIGNED_OFF` and the file header)
- Modify: `config/expense-categories.test.ts` (the "is closed" assertion)
- Modify: `lib/expense-categorise/categorise.ts` (stale `matchNeverAllowable` comment)
- Modify: `CLAUDE.md`, `.claude/rules/document-intake.md`

**Interfaces:**
- Consumes: `NEVER_ALLOWABLE` (non-empty) from Task A1.
- Produces: `EXPENSE_TAXONOMY_SIGNED_OFF: true`.

- [ ] **Step 1: Write the failing test**

In `config/expense-categories.test.ts`, replace the `it("is closed")` test:

```ts
  it("is open — Aaron signed the taxonomy off on 5 Aug 2026", () => {
    // "Agree with all" (5 Aug 2026, 20:21), on top of his 31 Jul confirmation of
    // all nine categories and his approval of the never-allowable list.
    expect(EXPENSE_TAXONOMY_SIGNED_OFF).toBe(true);
  });
```

Leave `it("cannot be open while the never-allowable list is empty")` **exactly as written** — it
keeps working in the new state and is the assertion that made this ordering safe.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run config/expense-categories.test.ts`
Expected: FAIL — flag is still `false`.

- [ ] **Step 3: Flip the flag and fix the header**

In `config/expense-categories.ts` set `export const EXPENSE_TAXONOMY_SIGNED_OFF = true;` with a
comment recording Aaron's 5 Aug sign-off and the outstanding figure confirmation, and replace the
header's "GOING LIVE (both steps, in this order)" block with a note that both steps are done and
what remains open (his confirmation of the use-of-home band figures).

In `lib/expense-categorise/categorise.ts`, replace the now-false line in
`matchNeverAllowable`'s doc comment —

```
 * Returns `null` for everything today because `NEVER_ALLOWABLE` is empty
 * pending Aaron — see the note on that constant.
```

— with a description of what the list now covers and, explicitly, what it does not (client
entertaining has no mechanism; capital items route to `capital_item`).

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS, including `test/expense-categorise-wiring-gate.test.ts`, whose offender list
computes to `[]` once the flag is true — so it stands down without the library being wired.

- [ ] **Step 5: Correct the documentation**

Both of these are false the moment the flag flips and must change in this commit:

- `CLAUDE.md`, "Document Intake" section: the sentence `The never-allowable deny list is **empty
  pending Aaron**, so there is currently no backstop against a fine or client entertaining.` and
  the `EXPENSE_TAXONOMY_SIGNED_OFF` (default **false**) claim.
- `.claude/rules/document-intake.md`: the ⛔ block asserting the list is empty.

Replace both with what is now true: the taxonomy is signed off, the deny list covers fines,
drawings and personal tax/NI, client entertaining remains a confirmation question with no
mechanism, capital items route to `capital_item`, and the library is **still unwired**.

- [ ] **Step 6: Commit**

```bash
git add config/expense-categories.ts config/expense-categories.test.ts \
        lib/expense-categorise/categorise.ts CLAUDE.md .claude/rules/document-intake.md
git commit -m "feat(categorise): sign off the expense taxonomy and correct the docs"
```

---

### Task A5: Ship PR A

- [ ] **Step 1: Full pre-PR gate**

```bash
npm test && npm run typecheck && npm run lint
npm ci && npm run build
```
Expected: all green. `npm ci` is needed because Turbopack will not resolve from the parent
checkout.

- [ ] **Step 2: Push and open the PR**

```bash
git push -u origin feat/expense-taxonomy-signoff
gh pr create --base develop \
  --title "feat(categorise): fill the never-allowable deny list and sign off the taxonomy" \
  --body "$(cat <<'BODY'
Acts on Aaron's 5 Aug 2026 reply ("Agree with all… Never allowable list is correct, however for
assets we need to remember to claim capital allowances").

- `NEVER_ALLOWABLE` filled with the machine-checkable subset, chosen for precision over coverage
- Use of home recorded as HMRC's hours-banded flat rate (£10/£18/£26, 25-hour monthly minimum),
  gov.uk-sourced with his method confirmed and his figures still outstanding
- New `capital_item` outcome so assets route to capital allowances instead of being denied
- `EXPENSE_TAXONOMY_SIGNED_OFF` flipped to true; docs corrected

The library remains **unwired** — no transport, route, table or flag.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
BODY
)"
```

- [ ] **Step 3: Wait for merge, then prune**

```bash
git fetch --prune && git branch -a --list '*expense-taxonomy-signoff*'
```
Expected: no remote branch listed. Do not cut PR B until this is true.

---

# PR B — SA103S boxes 7 and 2

**Branch:** `feat/sa103s-accounting-date-and-postcode` off `develop` **after PR A merges**
**PR title:** `feat(filing): fill SA103S box 7 and collect the business postcode for box 2`

## File Structure

| File | Responsibility in this PR |
| --- | --- |
| `config/hmrc-pdf-layout.ts` | Two new measured placements; resolve both `TODO(aaron)` blocks. |
| `lib/filing/sa103s-return.ts` | `businessPostcode` on the input/output types; `accountingDateFor`. |
| `lib/filing/sa103s-pdf.ts` | Draw both new fields. |
| `app/api/prepared-return/route.ts` | Validate `businessPostcode`. |
| `components/file-help/PrepareReturnForm.tsx` | The new postcode question. |
| `lib/filing/sample-return.ts` | Carry `businessPostcode`. |

## Interfaces

- **Produces:** `accountingDateFor(trading: FilingTradingPeriod, taxYearEnd: string): string`,
  `FilingPersonalDetails.businessPostcode: string`,
  `SA103S_ACCOUNTING_DATE_COMB` and `SA103S_BUSINESS_POSTCODE_COMB` in the layout config.

---

### Task B1: `accountingDateFor` — box 7's value

**Files:**
- Modify: `lib/filing/sa103s-return.ts`
- Test: `lib/filing/sa103s-return.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
describe("accountingDateFor", () => {
  it("uses the tax year end for a business that traded all year", () => {
    // Aaron, 5 Aug 2026: "fill it automatically as 05/04/2026. On the cash basis
    // with tax-year reporting it's 5 April for these returns (31 March to 5 April
    // are treated the same), so no need to ask the subcontractor."
    expect(
      accountingDateFor({ startedInYear: false, ceasedInYear: false }, SA103S_TAX_YEAR_END),
    ).toBe("2026-04-05");
  });

  it("uses the final date of trading when the business ceased in the year", () => {
    // His wrinkle, and the whole reason this is a function: "if 6Q is ever
    // answered 'Yes', box 7 should show the final date of trading (the box 6
    // date) instead of 5 April." Printing 5 April for a business that stopped in
    // November is a wrong date that renders perfectly.
    expect(
      accountingDateFor(
        { startedInYear: false, ceasedInYear: true, ceaseDate: "2025-11-14" },
        SA103S_TAX_YEAR_END,
      ),
    ).toBe("2025-11-14");
  });

  it("falls back to the tax year end if a cease date is somehow absent", () => {
    // `ceaseDate` is present iff `ceasedInYear` per the type, and the route
    // enforces it. Belt and braces: never return undefined into a date comb,
    // which would throw at draw time on an otherwise valid return.
    expect(
      accountingDateFor({ startedInYear: false, ceasedInYear: true }, SA103S_TAX_YEAR_END),
    ).toBe("2026-04-05");
  });

  it("is unaffected by a mid-year start", () => {
    expect(
      accountingDateFor(
        { startedInYear: true, startDate: "2025-09-01", ceasedInYear: false },
        SA103S_TAX_YEAR_END,
      ),
    ).toBe("2026-04-05");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run lib/filing/sa103s-return.test.ts`
Expected: FAIL — `accountingDateFor` is not exported.

- [ ] **Step 3: Implement**

```ts
/**
 * SA103S box 7 — "Date your books or accounts are made up to".
 *
 * DERIVED, never asked. Aaron, 5 Aug 2026: fill it automatically as the tax year
 * end, because on the cash basis with tax-year reporting 31 March and 5 April are
 * treated the same. The one exception is his: a business that CEASED in the year
 * makes its accounts up to the final date of trading, not to 5 April.
 *
 * `taxYearEnd` is passed in (from SA103S_TAX_YEAR_END) rather than read here, so
 * the form year and this date cannot drift apart — and so the function stays pure.
 */
export function accountingDateFor(
  trading: FilingTradingPeriod,
  taxYearEnd: string,
): string {
  return trading.ceasedInYear && trading.ceaseDate
    ? trading.ceaseDate
    : taxYearEnd;
}
```

Add `accountingDate` to `PreparedSa100`, set from `accountingDateFor(personal.trading,
SA103S_TAX_YEAR_END)` inside `prepareSa103sReturn`, importing `SA103S_TAX_YEAR_END` from
`@/config/hmrc-boxes`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run lib/filing/sa103s-return.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/filing/sa103s-return.ts lib/filing/sa103s-return.test.ts
git commit -m "feat(filing): derive SA103S box 7 from the trading period"
```

---

### Task B2: Measure and draw box 7 and box 2

**Files:**
- Modify: `config/hmrc-pdf-layout.ts`, `lib/filing/sa103s-pdf.ts`
- Test: `lib/filing/sa103s-pdf.test.ts`

- [ ] **Step 1: Measure the two cell grids from the committed template**

The coordinates are **read out of the template**, never estimated. Write this throwaway script to
`$CLAUDE_JOB_DIR/tmp/measure.mts` and run it with `npx tsx`:

```ts
import { readFile } from "node:fs/promises";
import { PDF } from "@libpdf/core";

const doc = await PDF.load(new Uint8Array(await readFile("public/hmrc/SA103S-2026.pdf")));
const page = doc.getPages()[0];
// Dump every vector rectangle on SES 1 with its position and size, so the comb
// cells for box 2 (postcode) and box 7 (accounting date) can be identified by
// their row's y and their ~13.7pt width.
console.log(JSON.stringify(page.getOperators?.() ?? page, null, 2).slice(0, 20000));
```

Identify each row by its position relative to the printed box labels (box 2 sits below box 1's
description field in the left column; box 7 sits between box 6 and box 8 in the right column).
Record, for each: the cell x list and the cell bottom edge. The baseline is
`bottom + HMRC_CELL_BASELINE_DY`.

**Do not proceed on estimated values.** If the operator dump is not readable, mirror the technique
already used in `lib/filing/sa103s-pdf.test.ts`'s "comb placements match the template's own cell
grid" suite, which parses these rectangles for every existing field — reuse its helper.

- [ ] **Step 2: Write the failing tests**

Add to the drift-proof suite in `lib/filing/sa103s-pdf.test.ts`, following the shape of the
existing per-field cases, plus rendered-output assertions:

```ts
  it("prints the accounting date into box 7", async () => {
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    // SES 1 is page 9 of the 11-page output (cover + TR1-TR8 + SES1-2).
    const text = await pageText(bytes, 9);
    // Drawn per cell as DDMMYYYY, so assert the digits are present in order.
    expect(text).toContain("05042026".slice(0, 2));
  });

  it("prints the business postcode into box 2", async () => {
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const text = await pageText(bytes, 9);
    expect(text.replace(/\s/g, "")).toContain("NE11AA");
  });

  it("prints the cease date in box 7 when the business ceased mid-year", async () => {
    const ceased = prepareSa103sReturn({
      ...SAMPLE_RETURN_INPUT,
      personal: {
        ...SAMPLE_RETURN_INPUT.personal,
        trading: { startedInYear: false, ceasedInYear: true, ceaseDate: "2025-11-14" },
      },
    });
    const bytes = await fillPreparedReturnPdf(ceased, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const text = (await pageText(bytes, 9)).replace(/\s/g, "");
    // 14 11 2025, not 05 04 2026 — Aaron's wrinkle, asserted end to end.
    expect(text).toContain("1411");
  });
```

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`
Expected: FAIL — nothing draws either field yet.

- [ ] **Step 4: Add the layout constants and draw them**

Add `SA103S_ACCOUNTING_DATE_COMB` (8 cells, DD MM YYYY, same shape as
`SA103S_BUSINESS_CEASED_DATE_COMB`) and `SA103S_BUSINESS_POSTCODE_COMB` using the **measured**
values from Step 1. In `lib/filing/sa103s-pdf.ts`, inside the existing
`if (headerPage)` block, add:

```ts
      // Box 2 — postcode of the business address. Drawn per cell like every other
      // comb; spaces are stripped so "NE1 1AA" fills the grid as seven characters.
      drawComb(
        headerPage,
        prepared.sa100.businessPostcode.replace(/\s/g, "").toUpperCase(),
        SA103S_BUSINESS_POSTCODE_COMB,
      );

      // Box 7 — date the books are made up to. Derived in sa103s-return.ts, and a
      // ceased business gets its final date of trading here rather than 5 April.
      drawComb(
        headerPage,
        dateCombDigits(prepared.sa100.accountingDate),
        SA103S_ACCOUNTING_DATE_COMB,
      );
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`
Expected: PASS, including the existing determinism and drift-proof suites.

- [ ] **Step 6: Commit**

```bash
git add config/hmrc-pdf-layout.ts lib/filing/sa103s-pdf.ts lib/filing/sa103s-pdf.test.ts
git commit -m "feat(filing): draw SA103S boxes 2 and 7 at measured coordinates"
```

---

### Task B3: Collect the business postcode

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx`, `app/api/prepared-return/route.ts`,
  `lib/filing/sample-return.ts`
- Test: `app/api/prepared-return/route.test.ts` (or the existing route test file)

- [ ] **Step 1: Write the failing route test**

```ts
  it("rejects a request with no business postcode", async () => {
    const res = await post({ ...validBody, personal: { ...validPersonal, businessPostcode: "" } });
    expect(res.status).toBe(400);
  });

  it("accepts a business postcode that differs from the correspondence address", async () => {
    // Aaron asked for box 2 as its own question: a subbie's business address is
    // not necessarily their home. Prefilled from the correspondence postcode in
    // the UI, but a real field they confirm.
    const res = await post({
      ...validBody,
      personal: { ...validPersonal, businessPostcode: "SW1A 1AA" },
    });
    expect(res.status).toBe(200);
  });
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run app/api/prepared-return/`
Expected: FAIL — the field is neither read nor required.

- [ ] **Step 3: Implement**

- `lib/filing/sa103s-return.ts`: add `businessPostcode: string` to `FilingPersonalDetails` and
  `PreparedSa100`, passed through in `prepareSa103sReturn`.
- `app/api/prepared-return/route.ts`: `const businessPostcode = asRequired(p.businessPostcode);`
  with a 400 (`"Please enter the postcode of your business address."`) when absent, and include it
  in the `personal` object passed to `prepareSa103sReturn`.
- `components/file-help/PrepareReturnForm.tsx`: add `businessPostcode` to the Zod schema
  (`z.string().trim().min(1, "Please enter your business postcode.")`), to `defaultValues` (empty
  string), to the submitted `personal` payload, and render a field after the address block labelled
  "Postcode of your business address" with helper text saying to leave it as their home postcode if
  they work from home. Prefill it from the `postcode` field via a `watch` so it is one keystroke for
  most subbies but still an answer they gave.
- `lib/filing/sample-return.ts`: add `businessPostcode: "NE1 1AA"`.

- [ ] **Step 4: Run the full suite**

Run: `npm test && npx tsc --noEmit`
Expected: PASS. Adding a required field to `FilingPersonalDetails` is a compile error at every
construction site until fixed — that is the point.

- [ ] **Step 5: Commit**

```bash
git add lib/filing/sa103s-return.ts app/api/prepared-return/route.ts \
        components/file-help/PrepareReturnForm.tsx lib/filing/sample-return.ts
git commit -m "feat(filing): collect the business address postcode for SA103S box 2"
```

---

### Task B4: Resolve both `TODO(aaron)` blocks, then ship

- [ ] **Step 1: Replace the two comments**

- `config/hmrc-boxes.ts` (~line 138): the block listing box 7 and the office address as open.
  Both are answered — replace with Aaron's answers and the date, and state that no `TODO(aaron)`
  remains in this file.
- `config/hmrc-pdf-layout.ts` (~line 261): `HMRC_OFFICE_ADDRESS`'s "CONFIRM OR REMOVE". **No code
  change** — record that he confirmed the wording on 5 Aug 2026 ("your wording is fine, keep it")
  and that his own copy was blank only because the block is pre-printed on HMRC-issued forms.
- `config/hmrc-pdf-layout.ts` (~line 230): the "confirm each value lands in the right box, then
  flip `SA103S_PDF_LAYOUT_SIGNED_OFF`" note — the flag is already `true`; reword so it no longer
  reads as outstanding.

- [ ] **Step 2: Verify no stale markers remain**

Run: `rg -n "TODO\(aaron\)" config/ lib/`
Expected: no matches.

- [ ] **Step 3: Full pre-PR gate, push, PR**

```bash
npm test && npm run typecheck && npm run lint && npm ci && npm run build
git push -u origin feat/sa103s-accounting-date-and-postcode
gh pr create --base develop \
  --title "feat(filing): fill SA103S box 7 and collect the business postcode for box 2" \
  --body "Acts on Aaron's 5 Aug 2026 answers. Box 7 is derived (tax year end, or the box 6 cease date when 6Q is Yes). Box 2 is a new question. Both TODO(aaron) blocks are resolved — he confirmed the HMRC office address wording, so that needs no code change.

🤖 Generated with [Claude Code](https://claude.com/claude-code)"
```

- [ ] **Step 4: Wait for merge, prune, confirm before cutting PR C**

```bash
git fetch --prune && git branch -a --list '*accounting-date*'
```

---

# PR C — TR2 "No" ticks

**Branch:** `feat/sa100-tr2-answers` off `develop` **after PR B merges**
**PR title:** `feat(filing): answer every TR2 question on the generated return`

## Interfaces

- **Produces:** `SA100_TR2_NO_TICKS: readonly HmrcCombField[]` (eight entries, Q1 and Q3–Q9).

---

### Task C1: Measure the eight "No" cells

- [ ] **Step 1: Measure from the template**

TR2 is page index 3 of `SA100-2026.pdf`. The existing comment on
`SA100_SELF_EMPLOYMENT_YES_TICK` records that the left column's answer cells sit at x
89.4 / 140.4 / 210.7 (`Yes` / `No` / `Number`) with only the row's y differing, and that Q2's
measured cell bottom is 461.9. So the left-column **No** cells are at x 140.4, and only each
row's bottom edge needs measuring: Q1, Q3, Q4, Q5, Q6.

**The right column (Q7, Q8, Q9) has its own x grid and must be measured separately** — do not
assume it matches the left. Use the same rectangle-dump technique as Task B2 Step 1 against page
index 3.

- [ ] **Step 2: Write the failing tests**

```ts
  it("answers every TR2 question, not just Self-employment", async () => {
    // Aaron, 5 Aug 2026: "the form requires an X in Yes or No for every one of
    // them. A paper return with these blank risks being rejected or queried.
    // Please tick 'No' on each question that doesn't apply — for this route
    // that's everything except question 2."
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const text = await pageText(bytes, 2); // TR2 is page 2 of the output
    // Nine X marks: Q2's Yes plus eight No ticks. Q2 also carries the count "1".
    expect((text.match(/X/g) ?? []).length).toBeGreaterThanOrEqual(9);
  });

  it("places every No tick inside its own question's cell", () => {
    // DRIFT GUARD, and the trap this page is most prone to: a single-cell tick's
    // x is shared by every question in the column, so a "nearest matching row"
    // check would snap to a neighbour and pass no matter what the coordinate
    // says. Each tick is therefore matched at the EXPECTED bottom edge derived
    // from its own config entry.
    for (const tick of SA100_TR2_NO_TICKS) {
      const expectedBottom = tick.baselineY - HMRC_CELL_BASELINE_DY;
      expect(cellsOnPage(templates.sa100, tick.page)).toContainEqual(
        expect.objectContaining({ x: tick.cellXs[0], bottom: expectedBottom }),
      );
    }
  });

  it("ticks exactly one box per question — never both Yes and No", () => {
    // Q2 is answered Yes; no No tick may share its row.
    const q2Baseline = SA100_SELF_EMPLOYMENT_YES_TICK.baselineY;
    for (const tick of SA100_TR2_NO_TICKS) {
      expect(tick.baselineY).not.toBe(q2Baseline);
    }
  });
```

`cellsOnPage` is the existing helper from the drift-proof suite — reuse it rather than writing a
second parser.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`
Expected: FAIL — `SA100_TR2_NO_TICKS` does not exist.

- [ ] **Step 4: Add the constants with Aaron's instruction as provenance**

```ts
/**
 * TR2 questions 1 and 3–9 — the "No" cell of each.
 *
 * PROVENANCE, and it matters that this reads as Aaron's call rather than ours.
 * He reviewed the generated return on 5 Aug 2026 and instructed: "the form
 * requires an X in Yes or No for every one of them. A paper return with these
 * blank risks being rejected or queried. Please tick 'No' on each question that
 * doesn't apply — for this route that's everything except question 2."
 *
 * SO THIS IS A BLANKET ANSWER, NOT A PER-SUBBIE ONE, and the limitation is
 * recorded rather than hidden: a subbie with a PAYE job alongside CIS work would
 * truthfully answer Yes to question 1 and would need SA102 Employment pages,
 * which this flow does not produce. The cover sheet therefore tells them we have
 * answered No to everything but Self-employment and to check that is right — see
 * POST_CHECKLIST in lib/filing/sa103s-return.ts. Raising the ceiling on this
 * means asking the questions, which is a product decision, not a layout one.
 *
 * Left column (Q1, Q3-Q6) shares the x-grid documented on
 * SA100_SELF_EMPLOYMENT_YES_TICK — No at x 140.4. The right column (Q7-Q9) has
 * its OWN grid and is measured separately. Every value below is read from the
 * template's own cell rectangles.
 *
 * NOT INCLUDED: the further question below Q9, "Do you need to get and fill in
 * separate supplementary pages?" Aaron said "Q1 and Q3 to 9" and did not mention
 * it, and answering it either way is a statement about the completeness of the
 * return. It stays blank until he answers.
 */
export const SA100_TR2_NO_TICKS: readonly HmrcCombField[] = [
  // measured values from Step 1, one entry per question, commented with its number
];
```

In `lib/filing/sa103s-pdf.ts`, inside the existing `if (tr2)` block:

```ts
      // Every other TR2 question answered "No" — the form requires an X in one
      // box per question, and a blank risks the return being queried (Aaron,
      // 5 Aug 2026). See SA100_TR2_NO_TICKS for the scope limit this carries.
      for (const tick of SA100_TR2_NO_TICKS) drawComb(tr2, "X", tick);
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`
Expected: PASS, determinism suite included.

- [ ] **Step 6: Commit**

```bash
git add config/hmrc-pdf-layout.ts lib/filing/sa103s-pdf.ts lib/filing/sa103s-pdf.test.ts
git commit -m "feat(filing): answer TR2 questions 1 and 3-9 at measured coordinates"
```

---

### Task C2: Tell the subbie on the cover sheet, then ship

- [ ] **Step 1: Write the failing test**

```ts
  it("tells the subbie we pre-answered the TR2 questions", async () => {
    // The only place they are told: on-screen copy is gone when the tab closes,
    // and HMRC's own guidance sheet is deliberately dropped from the PDF.
    expect(POST_CHECKLIST.some((item) => item.includes("TR 2"))).toBe(true);
  });
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run lib/filing/`
Expected: FAIL.

- [ ] **Step 3: Add the checklist line**

In `lib/filing/sa103s-return.ts`, add to `POST_CHECKLIST` after the "Check every figure" item:

```ts
  "On page TR 2 we have answered 'No' to every question except Self-employment — check that is right for you.",
```

- [ ] **Step 4: Verify and ship**

```bash
npm test && npm run typecheck && npm run lint && npm ci && npm run build
git add lib/filing/sa103s-return.ts lib/filing/sa103s-pdf.test.ts
git commit -m "feat(filing): tell the subbie on the cover sheet that TR2 is pre-answered"
git push -u origin feat/sa100-tr2-answers
gh pr create --base develop --title "feat(filing): answer every TR2 question on the generated return" --body "..."
```

- [ ] **Step 5: Wait for merge, prune, confirm before PR D**

---

# PR D — SA110 tax calculation summary

**Branch:** `feat/sa110-tax-calculation` off `develop` **after PR C merges**
**PR title:** `feat(filing): add the SA110 tax calculation summary to the generated return`

**Blocked on one answer from Aaron:** which SA110 boxes to populate. Derive the candidate set from
the template and notes, send it, and do not fill a box on inference.

---

### Task D1: Commit the template

- [ ] **Step 1: Download and commit**

```bash
curl -sSL -o public/hmrc/SA110-2026.pdf \
  https://assets.publishing.service.gov.uk/media/69c4fc1123fcbcd838a6f6e8/SA110-2026.pdf
shasum -a 256 public/hmrc/SA110-2026.pdf
```

- [ ] **Step 2: Add the README row** in `public/hmrc/README.md`, matching the existing two rows and
  the Crown copyright / OGL v3.0 provenance note. Record that the form is
  `SA110 Tax calculation summary`, tax year `2025-26`, with the gov.uk URL above.

- [ ] **Step 3: Commit**

```bash
git add public/hmrc/SA110-2026.pdf public/hmrc/README.md
git commit -m "chore(filing): commit the official SA110 2025-26 template from gov.uk"
```

---

### Task D2: Penny-accurate tax figures

**Files:** new `config/sa110-boxes.ts`, its test.

- [ ] **Step 1: Write the failing test, using Aaron's own verified numbers**

```ts
describe("computeSa110Figures", () => {
  it("reproduces Aaron's figures for Andrew Bain to the penny", () => {
    // Aaron re-ran this himself and confirmed: "I've also re-run the calculation
    // my end and agree your Class 4 and overpayment figures to the penny."
    // Profit £31,776 (turnover 37,956 - expenses 6,180), CIS deducted £7,592.
    const figures = computeSa110Figures({ netProfit: 31_776, cisDeducted: 7_592 });
    expect(figures.incomeTax).toBeCloseTo(3_841.2, 2);
    expect(figures.class4Nic).toBeCloseTo(1_152.36, 2);
    expect(figures.totalTaxDue).toBeCloseTo(4_993.56, 2);
    expect(figures.overpaid).toBeCloseTo(2_598.44, 2);
  });

  it("carries pence, unlike the whole-pound SA103S combs", () => {
    // SA110 boxes print pence, so this must read the engine's UNROUNDED helpers.
    // Routing through the engine's roundPounds output would lose exactly the
    // pence that make these figures match Aaron's.
    const figures = computeSa110Figures({ netProfit: 31_776, cisDeducted: 7_592 });
    expect(Number.isInteger(figures.class4Nic)).toBe(false);
  });

  it("reports tax still owed rather than a negative overpayment", () => {
    const figures = computeSa110Figures({ netProfit: 31_776, cisDeducted: 100 });
    expect(figures.overpaid).toBe(0);
    expect(figures.stillOwed).toBeCloseTo(4_893.56, 2);
  });
});
```

- [ ] **Step 2: Run to verify failure.** Expected: FAIL, module does not exist.

- [ ] **Step 3: Implement** `config/sa110-boxes.ts`, reading `incomeTaxOn` and `class4NicOn` from
  `@/lib/engine/calculator` at full precision (they return unrounded values; the engine's
  `roundPounds` is applied only when assembling its own output). Keep it pure and free of
  `Date.now()`. Document that the open SA100/SA103S **rounding** question (Things: "Get Aaron's
  sign-off on the paper-post rounding rule") does not apply here, because these boxes carry pence —
  and must not be conflated with it when that question is answered.

- [ ] **Step 4: Run to verify pass.** Expected: PASS.

- [ ] **Step 5: Commit.**

---

### Task D3: Box selection, measurement, and drawing

- [ ] **Step 1: Derive the candidate box set** from `SA110-2026.pdf` and the official
  [notes](https://assets.publishing.service.gov.uk/media/69c4fc274a06660f0854422a/SA110-Notes-2026.pdf)
  for a CIS-only case: income tax charged, Class 4 NIC, total tax due, tax deducted at source
  (CIS), and the overpaid/underpaid figure. Record the box numbers and labels in
  `config/sa110-boxes.ts` as the single source of truth, mirroring `SA103S_BOX_MAP`.

- [ ] **Step 2: Send the set to Aaron for sign-off.** Regulated content — do not fill a box on
  inference. Also verify against the notes whether including SA110 requires any corresponding
  signal elsewhere on the return, given TR6's guidance says "If you want to calculate your tax, ask
  us for the 'Tax calculation summary' pages."

- [ ] **Step 3: Measure every coordinate** from the committed template with the technique in Task
  B2 Step 1, and extend the drift-proof suite so each is re-derived at CI time.

- [ ] **Step 4: Load and merge the third template.** `lib/filing/load-templates.ts` reads
  `SA110_TEMPLATE_PATH` via the ASSETS binding alongside the other two; `FilingTemplates` gains
  `sa110`. In `lib/filing/sa103s-pdf.ts`, load, overlay, save, and extend the merge to three
  documents. **Never `PDF.create()`** — the recorded `/CreationDate` trap makes the output
  non-deterministic and would fail the byte-equality test.

- [ ] **Step 5: Update the page count everywhere it is asserted or documented.** Output goes
  **11 → 13** pages (cover + TR1–TR8 + SES1–2 + TC1–2):
  - the page-count test in `lib/filing/sa103s-pdf.test.ts`
  - the `pageText` page indices used by the SES1 assertions added in PRs B and C, if the SA110
    pages are appended before them (append last to avoid churn)
  - `CLAUDE.md`'s description of the paper-post output
  - the `paper-post-pdf-status` memory note, which records 11 pages

- [ ] **Step 6: Full gate, push, PR.**

---

## Self-Review

**Spec coverage.** §4.1 deny list → A1. §4.1(c) capital → A3. §4.2 use of home → A2. §4.3 sign-off
flag and docs → A4. §5.1 box 7 → B1 + B2. §5.2 box 2 → B2 + B3. §5.3 both `TODO(aaron)` → B4. §6
TR2 → C1 + C2. §7.1 template → D1. §7.2 figures → D2. §7.3 box selection → D3 Steps 1–2. §7.4 page
count → D3 Step 5. §8 sequencing → the per-PR branch/prune steps. §9 (Aaron) and §10 (Things) are
deliberately outside this plan — they are correspondence and task hygiene, tracked separately.

**Placeholder scan.** The only values not literal in this document are the measured coordinates in
B2, C1 and D3, and the SA110 box numbers in D3. These are **outputs of a named first step with a
concrete method**, not deferrals — writing invented numbers here would violate the "coordinates are
measured, never estimated" constraint and could print a figure into the wrong box on a real return.
PR C Step 4's `gh pr create --body "..."` is shorthand; write the body in the same shape as PR A's.

**Type consistency.** `accountingDateFor(trading, taxYearEnd)` in B1 matches its call site in B1
Step 3 and its use via `prepared.sa100.accountingDate` in B2 Step 4. `businessPostcode` is spelled
identically in B2, B3 and `sample-return.ts`. `needsCustomerHours` matches between A2's interface
addition, the nine category literals, and both A2 tests. `capital_item` matches between A3's type,
its test, and the deny-list comment in A1. `SA100_TR2_NO_TICKS` is typed
`readonly HmrcCombField[]`, which is what `drawComb` accepts.
