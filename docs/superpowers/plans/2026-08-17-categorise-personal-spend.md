# Categorise personal-spend outcome — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the expense classifier a way to say "this merchant is personal spending", so a gym membership and a streaming subscription stop arriving as an allowable expense the customer has to actively reject.

**Architecture:** A fourth `ProposalOutcome` (`personal`), emitted by `categoriseGroups` when the model returns the new `"personal"` classification, persisted through the existing append-only table with no migration, surfaced as a `personal_spend` question that defaults to excluded, and applied by `applyAnswers` into the existing `excluded` bucket. `personal` is deliberately **not** an `ExpenseCategoryId`, so it is structurally incapable of reaching box 20.

**Tech Stack:** TypeScript (strict), Vitest, React 19 / Next.js 16 App Router, Base UI + Tailwind v4, Supabase (service-role), Biome.

**Spec:** [docs/superpowers/specs/2026-08-17-categorise-personal-spend-design.md](../specs/2026-08-17-categorise-personal-spend-design.md)

## Global Constraints

- **British English** in all prose, comments, commit messages and customer copy — `categorise`, `behaviour`, `recognise`, `apportionment`. Never respell an external identifier.
- **Never touch `EXPENSE_CATEGORIES`, `NEVER_ALLOWABLE`, or `EXPENSE_TAXONOMY_SIGNED_OFF`.** These are Aaron's signed-off regulated content. This change adds no allowability rule.
- **`personal` must never be added to `EXPENSE_CATEGORIES`.** Its absence from that array is the entire safety argument — it keeps `personal` out of `ExpenseCategoryId` and therefore out of box 20.
- **No migration, no new feature flag.** `categorise_proposals.outcome` has no CHECK constraint by design.
- **Customer copy says "we've left this out", never "not allowable".** The latter would be a tax ruling we are not making.
- **The prompt must contain no `CATEGORISE_LEAK_MARKERS` substring** and no allowability or claiming language. Watch `"not allowable"` in particular — it is a substring check.
- **The deny list runs first.** `matchNeverAllowable` must keep winning over any model answer.
- **Never log or interpolate a `merchantKey`, description, or amount into an error string or audit row** — they are transcribed customer narrative.
- Run `npm test` and `npm run lint` before every commit. Never commit on `develop` or `main`.

---

## File Structure

| File | Change | Responsibility |
| --- | --- | --- |
| `lib/expense-categorise/protocol.ts` | Modify | Add `"personal"` to the response enum; define it and tighten `other` in the prompt |
| `lib/expense-categorise/types.ts` | Modify | Fourth `ProposalOutcome` variant |
| `lib/expense-categorise/categorise.ts` | Modify | Map the new classification; degrade low confidence to `unplaceable` |
| `lib/bank-statements/proposal-store.ts` | Modify | Widen `ProposalRow["outcome"]` |
| `lib/bank-statements/proposal-status.ts` | Modify | Rebuild a stored `personal` row |
| `lib/live-questions/types.ts` | Modify | `personal_spend` question and answer kinds |
| `lib/live-questions/effective-category.ts` | Modify | Route the deciding answer; return the override or null |
| `lib/live-questions/questions.ts` | Modify | Emit the question; run the shared apportionment tail on a rescue |
| `lib/live-questions/apply.ts` | Modify | Exclude on "leave it out"; claim on a rescue |
| `components/dashboard/QuestionRunner.tsx` | Modify | `PersonalSweep` + `PersonalSpendQuestion` + `buildSteps` + dispatch |
| `app/api/admin/bank-statements/[batchId]/categorise/route.ts` | Modify | Row branch + report count |
| `components/admin/CategoriseButton.tsx` | Modify | Report the new count |
| `.claude/rules/document-intake.md` | Modify | Document the outcome and the new question kind |

**Task order is dependency order.** Each task compiles and tests green on its own. Tasks 1–5 are pure library work; 6 is UI; 7 is the admin surface; 8 is docs.

---

### Task 1: The `personal` outcome and the classifier contract

**Files:**
- Modify: `lib/expense-categorise/types.ts` (the `ProposalOutcome` union)
- Modify: `lib/expense-categorise/protocol.ts` (`buildCategorisePrompt`, `CATEGORISE_RESPONSE_SCHEMA`)
- Modify: `lib/expense-categorise/categorise.ts` (`categoriseGroups`)
- Test: `lib/expense-categorise/categorise.test.ts`, `lib/expense-categorise/protocol.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `ProposalOutcome` variant `{ kind: "personal"; confidence: ConfidenceBand; reason: string }`. Every later task branches on `outcome.kind === "personal"`.

- [ ] **Step 1: Write the failing tests**

Append to `lib/expense-categorise/categorise.test.ts`, inside the existing `describe("categoriseGroups", ...)`:

```ts
it("returns a personal outcome when the model classifies a merchant as personal", () => {
  const result = categoriseGroups(
    [group("netflix com dd")],
    response([
      {
        merchantKey: "netflix com dd",
        category: "personal",
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
      },
    ]),
  );

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value[0].outcome).toEqual({
    kind: "personal",
    confidence: "medium",
    reason: "Streaming entertainment subscription.",
  });
});

// The model's weakest calls must still be ASKED, not quietly dropped. Same
// "fail toward asking" move the function already makes for an out-of-config
// category — a shaky "probably personal" that defaults to excluded is a silent
// under-claim on a screen designed to be skimmed.
it("degrades a low-confidence personal call to unplaceable", () => {
  const result = categoriseGroups(
    [group("amazon")],
    response([
      {
        merchantKey: "amazon",
        category: "personal",
        confidence: "low",
        reason: "General online retailer.",
      },
    ]),
  );

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value[0].outcome).toEqual({
    kind: "unplaceable",
    reason: "General online retailer.",
  });
});

// The deny list is Aaron's regulated content and outranks the model. A group
// that matches it must come back never_allowable even when the model says
// personal — both exclude, but only one records WHICH rule fired.
it("keeps the deny list ahead of a personal classification", () => {
  const key = normaliseNarrative("PARKING FINE NOTTINGHAM");
  const result = categoriseGroups(
    [group(key, "PARKING FINE NOTTINGHAM")],
    response([
      {
        merchantKey: key,
        category: "personal",
        confidence: "high",
        reason: "Municipal charge.",
      },
    ]),
  );

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value[0].outcome).toEqual({
    kind: "never_allowable",
    matched: "parking fine",
  });
});
```

Append to `lib/expense-categorise/protocol.test.ts`, inside the existing `describe("buildCategorisePrompt", ...)`:

```ts
it("offers a personal classification and restricts other to business costs", () => {
  const prompt = buildCategorisePrompt();
  expect(prompt).toContain("personal");
  // The model was previously forced into `other` for a merchant it knew was
  // personal, because `other`'s only description called it a business cost and
  // `unknown` means "I cannot tell". Both halves have to be present.
  expect(prompt).toMatch(/household/i);
});

// `personal` must stay OUT of the taxonomy: that is what keeps it out of
// ExpenseCategoryId and therefore out of box 20.
it("does not add personal to the signed-off category list", () => {
  expect(EXPENSE_CATEGORIES.map((c) => c.id)).not.toContain("personal");
  expect(expenseCategoryById("personal")).toBeUndefined();
});
```

Add the imports `EXPENSE_CATEGORIES` and `expenseCategoryById` from `@/config/expense-categories` to `protocol.test.ts` if not already present.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/expense-categorise/`
Expected: FAIL. The categorise tests fail because `category: "personal"` currently falls through `expenseCategoryById` as unrecognised and yields `{ kind: "unplaceable", reason: "The suggested category is not one we recognise." }`. The prompt test fails on the missing wording.

- [ ] **Step 3: Add the outcome variant**

In `lib/expense-categorise/types.ts`, extend `ProposalOutcome`. Place it after `unplaceable` and before `never_allowable`:

```ts
  | { kind: "unplaceable"; reason: string }
  /**
   * Spend the classifier recognised as PRIVATE OR HOUSEHOLD, not a trade cost.
   *
   * Exists because the classifier previously had nowhere to put a merchant it
   * knew was personal: `unknown` means "I cannot tell what this sells", and
   * every other option is a kind of business cost — so Netflix and a gym came
   * back as `other`, an allowable category, with reasons that argued the
   * opposite ("Gym membership, not a trade supply.").
   *
   * NOT A RULING THAT THE SPEND IS DISALLOWED. This is a proposal to EXCLUDE,
   * and the customer confirms it exactly as they confirm a proposal to include
   * — the `personal_spend` question defaults to leaving it out, with a route
   * back in. Contrast `never_allowable`, which is Aaron's signed-off deny list
   * and is stated to the customer rather than asked.
   *
   * `confidence` is carried for AUDIT, not for the claim: it is how the first
   * real batch gets reviewed for how often the classifier reaches for this. In
   * practice only `high` and `medium` ever reach here — `categoriseGroups`
   * degrades a `low` call to `unplaceable` so the weakest judgements are asked
   * about properly rather than skimmed past.
   */
  | { kind: "personal"; confidence: ConfidenceBand; reason: string }
```

- [ ] **Step 4: Add `personal` to the response schema and the prompt**

In `lib/expense-categorise/protocol.ts`, in `CATEGORISE_RESPONSE_SCHEMA`, change the `category` enum:

```ts
          category: {
            type: "string",
            // `personal` and `unknown` sit ALONGSIDE the taxonomy, never inside
            // it: neither is an ExpenseCategoryId, so neither can be resolved by
            // `expenseCategoryById` or filed as a claim. That is what makes a
            // personal classification structurally incapable of reaching box 20.
            enum: [
              ...EXPENSE_CATEGORIES.map((category) => category.id),
              "personal",
              "unknown",
            ],
          },
```

In `buildCategorisePrompt`, replace the single `unknown` paragraph with both escape hatches, and add the `other` rule. The `unknown` sentence is unchanged; the `personal` sentence is new:

```ts
    'If you cannot tell what a merchant sells, use "unknown". A merchant marked "unknown" is expected and useful; a confident-looking answer for a merchant you did not recognise is a serious error.',
    "",
    'If you can tell what a merchant sells and it is private or household spending — entertainment, streaming, gyms, holidays, personal shopping, ordinary groceries bought for home — use "personal". This is a different answer from "unknown": use it when you DO recognise the merchant and it simply has nothing to do with running a trade.',
    "",
    "Rules you must not break:",
    "- Return exactly one entry for every merchantKey you were given, using that exact string.",
    "- Do not invent a merchantKey, and do not merge or split the merchants you were given.",
    '- Use only the kind identifiers listed above, or "personal", or "unknown". Never invent a new one.',
    '- Judge only from the narrative in front of you. If it is ambiguous, that is "unknown".',
    '- Use "other" only for a cost that is genuinely for the business. If a merchant does not sell anything a trade would buy, it is "personal", never "other".',
    "- Set confidence to high only when the narrative names a merchant whose trade you recognise unambiguously.",
    "- Keep each reason to one short sentence describing what the merchant sells.",
    "- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.",
```

Also update the `buildCategorisePrompt` doc comment's second paragraph, which currently says the model is asked "one narrow question — what kind of spend is this merchant". Append:

```
 * That question now has one more legitimate answer than the taxonomy has
 * categories. `personal` is descriptive — it says what KIND of spend this is,
 * not whether it may be claimed — so it stays inside what this step is
 * qualified to decide, and no allowability wording enters the prompt.
```

- [ ] **Step 5: Map the classification in `categoriseGroups`**

In `lib/expense-categorise/categorise.ts`, insert this block immediately **after** the deny-list branch and **before** the `assignment.category === "unknown"` branch:

```ts
    // Ordered AFTER the deny list so Aaron's regulated list still wins, and
    // BEFORE the category lookup because `personal` is deliberately not an
    // ExpenseCategoryId and would otherwise fall through as unrecognised.
    if (assignment.category === "personal") {
      // Fail toward asking on the model's weakest calls. A shaky "probably
      // personal" that silently defaults to excluded is an under-claim the
      // customer cannot see, so it becomes a real question instead. Same move
      // this function already makes for an out-of-config category below.
      if (assignment.confidence === "low") {
        proposals.push(
          asProposal({
            group,
            outcome: { kind: "unplaceable", reason: assignment.reason },
          }),
        );
        continue;
      }
      proposals.push(
        asProposal({
          group,
          outcome: {
            kind: "personal",
            confidence: assignment.confidence,
            reason: assignment.reason,
          },
        }),
      );
      continue;
    }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/expense-categorise/`
Expected: PASS, including the pre-existing leak-marker test — the new wording contains no marker substring. If `"not allowable"` or `"never allowable"` crept in, that test fails; reword rather than editing the marker list.

- [ ] **Step 7: Typecheck, lint and commit**

```bash
npm run typecheck
npm run lint
git add lib/expense-categorise/
git commit -m "feat(categorise): let the classifier say a merchant is personal spending"
```

---

### Task 2: Persistence round-trip

**Files:**
- Modify: `lib/bank-statements/proposal-store.ts` (`ProposalRow`)
- Modify: `lib/bank-statements/proposal-status.ts` (`outcomeFor`)
- Test: `lib/bank-statements/proposal-status.test.ts`

**Interfaces:**
- Consumes: `ProposalOutcome` variant `{ kind: "personal"; confidence; reason }` from Task 1.
- Produces: `ProposalRow["outcome"]` now includes `"personal"`. Rows carry `category: null`, `confidence` set, `reason` set, `matched: null`.

- [ ] **Step 1: Write the failing tests**

Append to `lib/bank-statements/proposal-status.test.ts`, inside the existing `describe("summariseProposals", ...)`. The file already defines `group(merchantKey, totalPence?)` and `row(merchantKey, overrides?)` — use them as-is.

```ts
it("rebuilds a stored personal row", () => {
  const summary = summariseProposals(
    [group("netflix com dd")],
    [
      row("netflix com dd", {
        outcome: "personal",
        category: null,
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
      }),
    ],
  );

  expect(summary.missingMerchantKeys).toEqual([]);
  expect(summary.proposals[0].outcome).toEqual({
    kind: "personal",
    confidence: "medium",
    reason: "Streaming entertainment subscription.",
  });
});

// Symmetric with the `proposed` branch: a row that cannot form a valid outcome
// is DROPPED into missingMerchantKeys, never coerced. A personal row with no
// reason would otherwise put an unexplained merchant on the exclusion screen.
it("drops a personal row with no reason", () => {
  const summary = summariseProposals(
    [group("netflix com dd")],
    [row("netflix com dd", { outcome: "personal", category: null, reason: null })],
  );

  expect(summary.proposals).toEqual([]);
  expect(summary.missingMerchantKeys).toEqual(["netflix com dd"]);
});

it("drops a personal row whose confidence is not a known band", () => {
  const summary = summariseProposals(
    [group("netflix com dd")],
    [
      row("netflix com dd", {
        outcome: "personal",
        category: null,
        confidence: "certain" as never,
        reason: "Streaming entertainment subscription.",
      }),
    ],
  );

  expect(summary.proposals).toEqual([]);
  expect(summary.missingMerchantKeys).toEqual(["netflix com dd"]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/bank-statements/proposal-status.test.ts`
Expected: FAIL — `outcomeFor` returns `null` for the unrecognised `"personal"` string, so the first test finds the merchant in `missingMerchantKeys`.

- [ ] **Step 3: Widen the row type**

In `lib/bank-statements/proposal-store.ts`:

```ts
  outcome: "proposed" | "unplaceable" | "never_allowable" | "personal";
  /** Null unless `outcome` is "proposed". */
  category: ExpenseCategoryId | null;
  /** Set for "proposed" and "personal"; null otherwise. */
  confidence: ConfidenceBand | null;
  /** The model's customer-safe sentence. Null for never_allowable. */
  reason: string | null;
```

No migration: the `outcome` column has no CHECK constraint, deliberately.

- [ ] **Step 4: Add the rebuild branch**

In `lib/bank-statements/proposal-status.ts`, in `outcomeFor`, add after the `unplaceable` branch:

```ts
  if (row.outcome === "personal") {
    // Both fields required, and DROPPED rather than coerced when either is
    // missing — the same rule as `proposed` above. An unexplained row would put
    // a merchant on the exclusion screen with nothing to justify it, and a
    // dropped row at least surfaces in missingMerchantKeys.
    if (!row.reason) return null;
    if (!row.confidence || !CONFIDENCE_BANDS.includes(row.confidence))
      return null;
    return {
      kind: "personal",
      confidence: row.confidence,
      reason: row.reason,
    };
  }
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/bank-statements/`
Expected: PASS.

- [ ] **Step 6: Typecheck, lint and commit**

```bash
npm run typecheck
npm run lint
git add lib/bank-statements/
git commit -m "feat(categorise): persist and rebuild personal proposals"
```

---

### Task 3: The question and answer types

**Files:**
- Modify: `lib/live-questions/types.ts` (`QuestionKind`, `Question`, `Answer`)
- Modify: `lib/live-questions/effective-category.ts` (`decidingAnswer`, `effectiveCategory`)
- Test: `lib/live-questions/types.test.ts`

**Interfaces:**
- Consumes: the `personal` outcome from Task 1.
- Produces: `QuestionKind` value `"personal_spend"`; `Question` member `{ id; kind: "personal_spend"; group: MerchantGroup; reason: string }`; `Answer` member `{ questionId; kind: "personal_spend"; category: ExpenseCategoryId | null }`. Tasks 4, 5 and 6 all use these exact names.

- [ ] **Step 1: Write the failing test**

Append to `lib/live-questions/types.test.ts`:

```ts
// `null` here means "not a business cost" — the place_unknown reading, NOT the
// confirm_* reading where null means "no override". The kind is deliberately
// named outside the confirm_* family so the two cannot be confused.
it("treats a personal_spend answer's null category as no claim", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "Streaming entertainment subscription.",
  };
  expect(
    effectiveCategory(outcome, {
      questionId: questionId("personal_spend", "netflix com dd"),
      kind: "personal_spend",
      category: null,
    }),
  ).toBeNull();
});

it("files a rescued personal group under the category the customer named", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "General retailer.",
  };
  expect(
    effectiveCategory(outcome, {
      questionId: questionId("personal_spend", "amazon"),
      kind: "personal_spend",
      category: "tools_and_equipment",
    }),
  ).toBe("tools_and_equipment");
});

// Fails CLOSED: an unanswered personal proposal claims nothing. This is the
// opposite of the behaviour being fixed, where the default leaned toward
// including the spend.
it("claims nothing from an unanswered personal proposal", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "high" as const,
    reason: "Gym membership.",
  };
  expect(effectiveCategory(outcome, undefined)).toBeNull();
});
```

Add imports for `effectiveCategory` from `./effective-category` and `questionId` from `./types` if the file does not already have them.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/live-questions/types.test.ts`
Expected: FAIL — `"personal_spend"` is not a `QuestionKind`, so the answer literals do not typecheck and vitest reports a transform/type error.

- [ ] **Step 3: Add the question and answer kinds**

In `lib/live-questions/types.ts`, add to `QuestionKind` after `"cash_withdrawal"`:

```ts
  /**
   * A merchant the classifier recognised as private or household spending.
   *
   * NOT named `confirm_personal`, deliberately. On the `confirm_*` kinds a
   * `category: null` means "no override" and `effectiveCategory` falls back to
   * the stored proposal — a documented trap (.claude/rules/document-intake.md),
   * and no new row may be written that way. Here `null` means "not a business
   * cost", which is the `place_unknown` reading and the opposite conclusion.
   * Naming this into the confirm family would put two contradictory meanings on
   * one field that moves real money in both directions.
   *
   * The expected answer is `null` — the screen defaults to leaving the spend
   * out — with a category as the customer's route to say it really was for work.
   */
  | "personal_spend"
```

Add to the `Question` union, next to the `place_unknown | cash_withdrawal` member:

```ts
  | {
      id: string;
      kind: "personal_spend";
      group: MerchantGroup;
      /** The classifier's customer-safe sentence. Rendered, never regenerated. */
      reason: string;
    }
```

Add to the `Answer` union, next to the `place_unknown` member:

```ts
  /**
   * `null` = leave it out (the expected answer, and what an untouched screen
   * submits). A category = the customer overruled us and says it was for work.
   */
  | {
      questionId: string;
      kind: "personal_spend";
      category: ExpenseCategoryId | null;
    }
```

- [ ] **Step 4: Route it in `effective-category.ts`**

In `decidingAnswer`, add before the `proposed` branch:

```ts
  if (outcome.kind === "personal") {
    return byId.get(questionId("personal_spend", group.merchantKey));
  }
```

In `effectiveCategory`, add after the `place_unknown | cash_withdrawal` branch:

```ts
  if (answer?.kind === "personal_spend") {
    // Their answer decides outright: null excludes, a category rescues. There is
    // no proposed category behind a `personal` outcome to fall back to, which is
    // also why an UNANSWERED personal proposal returns null below and claims
    // nothing.
    return answer.category;
  }
```

Update `effectiveCategory`'s doc comment, whose closing list explains what `answer.category === null` means per kind. Add a third bullet:

```
 *  - on `personal_spend` it means "not a business cost", like place_unknown —
 *    the whole point of the question is that leaving it out is the default.
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run lib/live-questions/types.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck and commit**

`npm run typecheck` will now FAIL in `questions.ts`, `apply.ts` and `QuestionRunner.tsx` — the `personal` outcome and the new `QuestionKind` are unhandled, and `SingleQuestion`'s `never` exhaustiveness check catches the latter. **That is expected and is the next three tasks' starting point.** Commit the types anyway so the tasks stay reviewable:

```bash
npm run lint
git add lib/live-questions/types.ts lib/live-questions/effective-category.ts lib/live-questions/types.test.ts
git commit -m "feat(live-questions): add the personal_spend question and answer kinds"
```

> If your workflow blocks a commit that does not typecheck (the repo's PostToolUse quality hook typechecks every `.ts` edit), fold Tasks 3–6 into a single commit at the end of Task 6 instead. Do not weaken the exhaustiveness check to get a green intermediate state.

---

### Task 4: Emit the question

**Files:**
- Modify: `lib/live-questions/questions.ts` (`buildQuestions`)
- Test: `lib/live-questions/questions.test.ts`

**Interfaces:**
- Consumes: `personal` outcome (Task 1), `personal_spend` question kind (Task 3).
- Produces: a `personal_spend` question per unanswered `personal` proposal; nothing once answered, unless a rescue needs apportionment or vehicle attribution.

- [ ] **Step 1: Write the failing tests**

Append to `lib/live-questions/questions.test.ts`. The file already defines `proposal(merchantKey, outcome)` and imports `questionId`.

```ts
it("asks about a personal merchant", () => {
  const questions = buildQuestions(
    [
      proposal("netflix com dd", {
        kind: "personal",
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
      }),
    ],
    [],
  );

  expect(questions.find((q) => q.kind === "personal_spend")).toMatchObject({
    kind: "personal_spend",
    reason: "Streaming entertainment subscription.",
  });
});

it("stops asking once the customer has left it out", () => {
  const questions = buildQuestions(
    [
      proposal("netflix com dd", {
        kind: "personal",
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
      }),
    ],
    [
      {
        questionId: questionId("personal_spend", "netflix com dd"),
        kind: "personal_spend",
        category: null,
      },
    ],
  );

  expect(questions.some((q) => q.kind === "personal_spend")).toBe(false);
  // And nothing follows it: leaving spend out asks nothing further.
  expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
});

// A rescued merchant is a claim like any other, so it inherits the same
// apportionment tail. Skipping it would confirm the group at 100% business.
it("asks for apportionment on a rescued personal merchant", () => {
  const questions = buildQuestions(
    [
      proposal("bt broadband", {
        kind: "personal",
        confidence: "medium",
        reason: "Household broadband.",
      }),
    ],
    [
      {
        questionId: questionId("personal_spend", "bt broadband"),
        kind: "personal_spend",
        category: "phone_and_internet",
      },
    ],
  );

  expect(
    questions.some(
      (q) => q.id === questionId("apportionment", "bt broadband"),
    ),
  ).toBe(true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/live-questions/questions.test.ts`
Expected: FAIL — `buildQuestions` has no `personal` branch, so it falls through to the `proposed` branch and reads `outcome.confidence`/`outcome.category` off a variant that has no `category`.

- [ ] **Step 3: Add the branch**

In `lib/live-questions/questions.ts`, inside the `for (const proposal of proposals)` loop, add immediately **after** the `never_allowable` guard and **before** the `unplaceable` branch:

```ts
    // A merchant the classifier read as private or household spending. Unlike
    // never_allowable — Aaron's deny list, which is stated and not negotiable —
    // this is a proposal to EXCLUDE that the customer confirms, so it is asked.
    if (outcome.kind === "personal") {
      const id = questionId("personal_spend", group.merchantKey);
      if (!answered.has(id)) {
        questions.push({ id, kind: "personal_spend", group, reason: outcome.reason });
        continue;
      }

      // Answered. `null` means they agreed to leave it out — nothing more to
      // ask. A category means they overruled us, and that claim needs exactly
      // the same follow-ups as a rescued cash withdrawal or unknown merchant.
      const category = effectiveCategory(
        outcome,
        decidingAnswer(proposal, byId),
      );
      if (category === null) continue;
      if (category === "motor_and_fuel") {
        const disposition = dispositionFor(group.merchantKey);
        if (disposition === "drop") continue;
        if (disposition === "unattributed") {
          pushAttribution(group);
          continue;
        }
      }
      pushApportionment(questions, answered, group, category);
      continue;
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/live-questions/questions.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add lib/live-questions/questions.ts lib/live-questions/questions.test.ts
git commit -m "feat(live-questions): ask about merchants read as personal spending"
```

---

### Task 5: Apply the answer

**Files:**
- Modify: `lib/live-questions/apply.ts` (`applyAnswers`)
- Test: `lib/live-questions/apply.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1, 3, 4.
- Produces: `excluded` entries with reason `"You told us this was personal spending."`; `ConfirmedClaim`s with `evidence: "customer_assertion"` on a rescue.

- [ ] **Step 1: Write the failing tests**

Append to `lib/live-questions/apply.test.ts`. The file defines `proposal(merchantKey, outcome, totalPence = 10_000)`; it does **not** currently import `questionId`, so add it to the existing `./types` import:

```ts
import { type Answer, questionId } from "./types";
```

```ts
it("excludes a personal merchant the customer left out", () => {
  const netflix = proposal("netflix com dd", {
    kind: "personal",
    confidence: "medium",
    reason: "Streaming entertainment subscription.",
  });
  const result = applyAnswers(
    [netflix],
    [
      {
        questionId: questionId("personal_spend", "netflix com dd"),
        kind: "personal_spend",
        category: null,
      },
    ],
  );

  expect(result.confirmed).toEqual([]);
  expect(result.excluded).toEqual([
    { group: netflix.group, reason: "You told us this was personal spending." },
  ]);
});

// Outstanding, NOT excluded. Collapsing the two would make an unasked question
// read as a declined claim — the three-bucket rule this file exists for.
it("leaves an unanswered personal merchant outstanding", () => {
  const result = applyAnswers(
    [
      proposal("netflix com dd", {
        kind: "personal",
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
      }),
    ],
    [],
  );

  expect(result.confirmed).toEqual([]);
  expect(result.excluded).toEqual([]);
  expect(result.outstanding.some((q) => q.kind === "personal_spend")).toBe(true);
});

// The classification rests on the customer contradicting our reading of the
// merchant, so it is an assertion even though a bank line exists.
it("claims a rescued personal merchant as a customer assertion", () => {
  const result = applyAnswers(
    [
      proposal("amazon", {
        kind: "personal",
        confidence: "medium",
        reason: "General online retailer.",
      }),
    ],
    [
      {
        questionId: questionId("personal_spend", "amazon"),
        kind: "personal_spend",
        category: "tools_and_equipment",
      },
    ],
  );

  expect(result.excluded).toEqual([]);
  expect(result.confirmed).toHaveLength(1);
  expect(result.confirmed[0]).toMatchObject({
    category: "tools_and_equipment",
    claimablePence: 10_000,
    evidence: "customer_assertion",
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/live-questions/apply.test.ts`
Expected: FAIL — no `personal` branch, so the proposal falls into the `proposed` tail and produces neither bucket.

- [ ] **Step 3: Add the branch**

In `lib/live-questions/apply.ts`, inside the `for (const proposal of proposals)` loop, add immediately **after** the `never_allowable` branch and **before** the `unplaceable` branch:

```ts
    if (outcome.kind === "personal") {
      const answer = decidingAnswer(proposal, byId);
      if (!answer) continue; // outstanding, not excluded
      if (answer.kind !== "personal_spend") continue;

      const category = effectiveCategory(outcome, answer);
      if (category === null) {
        // Attributed to the CUSTOMER, not asserted by us. We proposed the
        // exclusion; they confirmed it. The reason string is shown on screen and
        // lands in the HMRC-enquiry backup pack, so it has to read as an
        // explanation a subbie could follow.
        excluded.push({
          group,
          reason: "You told us this was personal spending.",
        });
        continue;
      }

      // Rescued into a real category — from here it is an ordinary claim and
      // takes the same guards as the unplaceable branch below.
      const disposition =
        category === "motor_and_fuel"
          ? dispositionFor(group.merchantKey)
          : "claim";
      if (disposition === "unattributed") continue;

      const refusal =
        refusalBeforeAsking(category, disposition) ??
        refusalAfterAnswering(category);
      if (refusal) {
        excluded.push({ group, reason: refusal });
        continue;
      }

      confirmed.push({
        proposal: asConfirmed(proposal, answer),
        category,
        claimablePence: claimableAfterApportionment(
          group.totalPence,
          category,
          group.merchantKey,
          byId,
        ),
        // Not "document", though a bank line exists. The CLASSIFICATION rests
        // entirely on the customer contradicting our reading of the merchant,
        // which is more of an assertion than place_unknown, not less — and the
        // backup pack and the second check both key off this field.
        evidence: "customer_assertion",
      });
      continue;
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/live-questions/`
Expected: PASS across the whole directory.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add lib/live-questions/apply.ts lib/live-questions/apply.test.ts
git commit -m "feat(live-questions): exclude or rescue a personal merchant on the customer's answer"
```

---

### Task 6: The screen

**Files:**
- Modify: `components/dashboard/QuestionRunner.tsx` (`buildSteps`, `QuestionRunner`, `SingleQuestion`, two new components)
- Test: `components/dashboard/QuestionRunner.test.tsx`

**Interfaces:**
- Consumes: `personal_spend` question/answer kinds (Task 3).
- Produces: `PersonalSweep` (bulk screen) and `PersonalSpendQuestion` (single-card fallback). No exports change — both are module-private, like every other question component in the file.

- [ ] **Step 1: Write the failing tests**

Append to `components/dashboard/QuestionRunner.test.tsx`. Note the file's conventions: it uses **`fireEvent`, not `userEvent`** (already imported), has no `globals`, and its fixtures reuse `threeLines`, whose amounts sum to `10_000` — GroupLines' contract is that the rows account for the whole total, so do not invent a fixture that breaks it.

```tsx
const personalQuestion: Question = {
  id: "personal_spend:netflix com dd",
  kind: "personal_spend",
  group: {
    merchantKey: "netflix com dd",
    exampleDescription: "NETFLIX.COM DD",
    lines: threeLines,
    totalPence: 10_000,
  },
  reason: "Streaming entertainment subscription.",
};

it("shows personal merchants on one screen, left out by default", async () => {
  const onAnswer = vi.fn().mockResolvedValue(true);
  render(<QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />);

  expect(screen.getByText("NETFLIX.COM DD")).toBeTruthy();

  // Untouched screen submits the exclusion — skimming is the safe direction,
  // and that is the entire point of this screen.
  fireEvent.click(screen.getByRole("button", { name: /continue/i }));

  expect(onAnswer).toHaveBeenCalledWith({
    questionId: personalQuestion.id,
    kind: "personal_spend",
    category: null,
  });
});

it("lets the customer rescue a merchant into a category", async () => {
  const onAnswer = vi.fn().mockResolvedValue(true);
  render(<QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />);

  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "tools_and_equipment" },
  });
  fireEvent.click(screen.getByRole("button", { name: /continue/i }));

  expect(onAnswer).toHaveBeenCalledWith({
    questionId: personalQuestion.id,
    kind: "personal_spend",
    category: "tools_and_equipment",
  });
});

// use_of_home is claimed from declared HOURS, never from a transaction, so it
// must not be offered here any more than on place_unknown — TRANSACTION_CATEGORIES
// is what enforces that, and this test is what stops a hand-rolled list creeping in.
it("does not offer use of home as a rescue category", () => {
  const onAnswer = vi.fn().mockResolvedValue(true);
  render(<QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />);

  expect(screen.queryByRole("option", { name: /use of home/i })).toBeNull();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/dashboard/QuestionRunner.test.tsx`
Expected: FAIL — `buildSteps` puts the question in a `single` step, `SingleQuestion` has no case for it, and the `never` exhaustiveness check is a compile error.

- [ ] **Step 3: Route the new kind into its own sweep**

In `components/dashboard/QuestionRunner.tsx`, replace `buildSteps` and its doc comment:

```tsx
/**
 * Split into TWO checklist steps — the `confirm_batch` sweep and the
 * `personal_spend` sweep — plus one step per remaining question.
 *
 * The confirm sweep is placed first because it is the fastest set to clear. The
 * personal sweep follows it and precedes the singles: it is the other screen a
 * customer can clear in one press, and putting both bulk screens up front
 * shortens the visible queue for everything needing individual attention.
 *
 * The two sweeps are deliberately NOT merged. They ask opposite questions —
 * "these are in, uncheck any that aren't" versus "these are out, pick any that
 * were for work" — and one screen carrying both defaults is how a customer
 * confirms the wrong direction.
 */
function buildSteps(questions: readonly Question[]): Step[] {
  const sweep = questions.filter((q) => q.kind === "confirm_batch");
  const personal = questions.filter((q) => q.kind === "personal_spend");
  const singles = questions.filter(
    (q) => q.kind !== "confirm_batch" && q.kind !== "personal_spend",
  );
  const steps: Step[] = singles.map((question) => ({
    kind: "single",
    question,
  }));
  if (personal.length > 0)
    steps.unshift({ kind: "personal_sweep", questions: personal });
  if (sweep.length > 0) steps.unshift({ kind: "sweep", questions: sweep });
  return steps;
}
```

Extend the `Step` type just above it:

```tsx
type Step =
  | { kind: "sweep"; questions: readonly Question[] }
  | { kind: "personal_sweep"; questions: readonly Question[] }
  | { kind: "single"; question: Question };
```

In `QuestionRunner`, add the render branch after the existing `step.kind === "sweep"` block:

```tsx
  if (step.kind === "personal_sweep") {
    return (
      <PersonalSweep
        questions={step.questions}
        onAnswer={onAnswer}
        onDone={advance}
      />
    );
  }
```

- [ ] **Step 4: Add the two components**

Add `PersonalSweep` next to `BatchSweep` at the end of the file:

```tsx
/**
 * The merchants we read as private or household spending, all on one screen.
 *
 * INVERTED FROM `BatchSweep`, deliberately. That screen defaults to accepted
 * because its rows are the classifier's high-confidence matches; this one
 * defaults to LEFT OUT, because these rows are spend we are proposing to
 * exclude. A skimmed screen therefore excludes — the safe direction, and the
 * whole reason this flow exists: the classifier used to offer a gym membership
 * as an allowable expense that a customer had to actively reject.
 *
 * ONE `<select>` per row rather than a checkbox that reveals a picker: it is a
 * single control, always in a submittable state, and its default IS the answer
 * we expect. Options come from the shared `TRANSACTION_CATEGORIES`, so
 * `use_of_home` is excluded here exactly as it is on `PlaceUnknownQuestion`.
 */
function PersonalSweep({
  questions,
  onAnswer,
  onDone,
}: {
  questions: readonly Question[];
  onAnswer: (answer: AnswerDraft) => Promise<boolean>;
  onDone: () => void;
}) {
  // Keyed by question id. `NOT_BUSINESS` is the default and means "leave it
  // out" — the answer an untouched screen submits.
  const [choice, setChoice] = useState<
    Record<string, ExpenseCategoryId | typeof NOT_BUSINESS>
  >(() => Object.fromEntries(questions.map((q) => [q.id, NOT_BUSINESS])));

  async function submit() {
    // ONE row per merchant group, never one for the whole screen — same rule as
    // BatchSweep, so question_id stays derivable per merchant for the backup pack.
    const saved = await Promise.all(
      questions
        .filter(
          (q): q is Question & { kind: "personal_spend" } =>
            q.kind === "personal_spend",
        )
        .map((q) => {
          const picked = choice[q.id] ?? NOT_BUSINESS;
          return onAnswer({
            questionId: q.id,
            kind: "personal_spend",
            category: picked === NOT_BUSINESS ? null : picked,
          });
        }),
    );
    // Same as BatchSweep: stay on screen if any row failed to save. The saved
    // ones drop out of the re-derived set, so only genuine failures are re-asked.
    if (saved.every(Boolean)) onDone();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {questions.length} we&apos;ve left out
        </CardTitle>
        <CardDescription>
          These look like personal spending rather than work costs, so we
          haven&apos;t claimed them. If any of them were for the business, pick
          what they were.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {questions.map((q) => {
          if (q.kind !== "personal_spend") return null;
          return (
            <div key={q.id} className="flex flex-col gap-1.5 text-sm">
              <div className="min-w-0">
                <span className="font-medium">
                  {q.group.exampleDescription}
                </span>{" "}
                — {formatPence(q.group.totalPence)}. {q.reason}
                {/* Per row: one press submits every row, so each needs its own
                    way to be inspected before that. */}
                {/* null: we are proposing NOT to classify this at all, so there
                    is no category to show — GroupLines renders "Not yet
                    classified" rather than a blank cell. */}
                <GroupLines group={q.group} category={null} />
              </div>
              <select
                className={nativeSelectClass}
                value={choice[q.id] ?? NOT_BUSINESS}
                onChange={(e) =>
                  setChoice((prev) => ({
                    ...prev,
                    [q.id]: e.target.value as
                      | ExpenseCategoryId
                      | typeof NOT_BUSINESS,
                  }))
                }
              >
                {/* No disabled placeholder, unlike CategoryOptions: the default
                    here is a real answer, not an empty state to be filled in. */}
                <option value={NOT_BUSINESS}>Leave it out</option>
                {TRANSACTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    Actually, this was {c.label.toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          onClick={() => {
            void submit();
          }}
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}
```

Add the single-card fallback next to `PlaceUnknownQuestion`:

```tsx
/**
 * One personal merchant on its own screen.
 *
 * `buildSteps` routes every `personal_spend` into `PersonalSweep`, so this is
 * not normally reached — it exists because `SingleQuestion`'s `default` case is
 * a `never` exhaustiveness check, and because a blank screen is the failure mode
 * that check exists to prevent. `confirm_batch` sets the same precedent: always
 * swept, and still individually renderable.
 */
function PersonalSpendQuestion({
  question,
  onAnswer,
}: {
  question: Question & { kind: "personal_spend" };
  onAnswer: (answer: AnswerDraft) => void;
}) {
  const [category, setCategory] = useState<
    ExpenseCategoryId | typeof NOT_BUSINESS
  >(NOT_BUSINESS);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{question.group.exampleDescription}</CardTitle>
        <CardDescription>
          {formatPence(question.group.totalPence)}. {question.reason} We
          haven&apos;t claimed this one — if it was for the business, tell us
          what it was.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <GroupLines group={question.group} category={null} />
        <select
          className={nativeSelectClass}
          value={category}
          onChange={(e) =>
            setCategory(
              e.target.value as ExpenseCategoryId | typeof NOT_BUSINESS,
            )
          }
        >
          <option value={NOT_BUSINESS}>Leave it out</option>
          {TRANSACTION_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              Actually, this was {c.label.toLowerCase()}
            </option>
          ))}
        </select>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          onClick={() =>
            onAnswer({
              questionId: question.id,
              kind: "personal_spend",
              category: category === NOT_BUSINESS ? null : category,
            })
          }
        >
          Continue
        </Button>
      </CardFooter>
    </Card>
  );
}
```

Add the dispatch case in `SingleQuestion`, after the `cash_withdrawal` case:

```tsx
    case "personal_spend":
      return (
        <PersonalSpendQuestion question={question} onAnswer={onAnswer} />
      );
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run components/dashboard/`
Expected: PASS. If React resolves to null with a `useContext` error, check for leftover directories under `.claude/worktrees/` — see the trap in CLAUDE.md.

- [ ] **Step 6: Typecheck, lint and commit**

```bash
npm run typecheck
npm run lint
git add components/dashboard/QuestionRunner.tsx components/dashboard/QuestionRunner.test.tsx
git commit -m "feat(dashboard): show personal merchants on one screen, left out by default"
```

---

### Task 7: The admin surface

**Files:**
- Modify: `app/api/admin/bank-statements/[batchId]/categorise/route.ts` (`CategoriseReport`, `rowsToStore`, the report)
- Modify: `components/admin/CategoriseButton.tsx` (report type + rendered line)
- Test: `app/api/admin/bank-statements/[batchId]/categorise/route.test.ts`

**Interfaces:**
- Consumes: the `personal` outcome (Task 1) and the widened `ProposalRow` (Task 2).
- Produces: `CategoriseReport.personal: number`.

- [ ] **Step 1: Write the failing test**

The route test mocks `categoriseGroups` wholesale, so this needs no model response — just a proposal fixture. Add it next to the existing `PROPOSED_PROPOSAL` (around line 175):

```ts
const PERSONAL_PROPOSAL = {
  group: GROUP,
  outcome: {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "Streaming entertainment subscription.",
  },
};
```

Then append inside the existing `describe("POST /api/admin/bank-statements/[batchId]/categorise", ...)`:

```ts
it("counts and stores a personal outcome", async () => {
  categoriseGroups.mockReturnValue({ ok: true, value: [PERSONAL_PROPOSAL] });

  const res = await callPost();
  const report = await res.json();

  expect(res.status).toBe(200);
  expect(report.personal).toBe(1);
  expect(report.proposed).toBe(0);
  expect(report.neverAllowable).toBe(0);
});

it("stores a personal row with its confidence and no deny-list entry", async () => {
  categoriseGroups.mockReturnValue({ ok: true, value: [PERSONAL_PROPOSAL] });

  await callPost();

  // `matched` belongs to never_allowable alone: a personal outcome is the
  // classifier's reading that the CUSTOMER confirms, not a rule that fired.
  // `category` is null because `personal` is deliberately not an
  // ExpenseCategoryId — nothing here may resolve to a claimable category.
  expect(recordProposals).toHaveBeenCalledWith([
    expect.objectContaining({
      merchantKey: "screwfix",
      outcome: "personal",
      category: null,
      confidence: "medium",
      reason: "Streaming entertainment subscription.",
      matched: null,
    }),
  ]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/categorise/route.test.ts"`
Expected: FAIL — `report.personal` is `undefined`.

- [ ] **Step 3: Add the row branch and the count**

In the route, add to `CategoriseReport` after `unplaceable`:

```ts
  /**
   * Merchants the classifier read as private or household spending. Reviewed
   * against the first real batch: this is the number that says whether the
   * classifier is reaching for the exclusion sensibly or over-eagerly.
   */
  personal: number;
```

In `rowsToStore`, add a branch **before** the final unguarded `return` (which maps `never_allowable`):

```ts
    if (outcome.kind === "personal") {
      return {
        ...common,
        outcome: "personal" as const,
        // No category: `personal` is deliberately not an ExpenseCategoryId.
        category: null,
        confidence: outcome.confidence,
        reason: outcome.reason,
        // No deny-list entry fired — this is the classifier's reading, and the
        // customer confirms it. `matched` belongs to never_allowable alone.
        matched: null,
      };
    }
```

> The trailing `return` after this is the `never_allowable` fallthrough. It must stay last, and every new outcome kind needs its own branch above it — `tsc` catches a missed one today only because `outcome.matched` does not exist on the other variants, which is luck rather than a guard.

Add to the report object:

```ts
    personal: proposals.filter((p) => p.outcome.kind === "personal").length,
```

- [ ] **Step 4: Update the button**

In `components/admin/CategoriseButton.tsx`, add `personal: number;` to the local report interface and extend the rendered line:

```tsx
          {state.report.merchants} merchant
          {state.report.merchants === 1 ? "" : "s"} — {state.report.proposed}{" "}
          proposed, {state.report.personal} personal,{" "}
          {state.report.unplaceable} unplaceable,{" "}
          {state.report.neverAllowable} never allowable.
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run app/api/admin components/admin`
Expected: PASS.

- [ ] **Step 6: Typecheck, lint and commit**

```bash
npm run typecheck
npm run lint
git add "app/api/admin/bank-statements/[batchId]/categorise/" components/admin/CategoriseButton.tsx
git commit -m "feat(admin): report how many merchants were read as personal spending"
```

---

### Task 8: Documentation and the full gauntlet

**Files:**
- Modify: `.claude/rules/document-intake.md`
- Test: the whole suite

- [ ] **Step 1: Update the categorisation section**

In `.claude/rules/document-intake.md`, in the **Expense categorisation** section, after the paragraph beginning "**Three stages.**", add:

```markdown
**A fourth outcome: `personal`.** The classifier can say a merchant is private or
household spending, which is neither a category nor an admission that it could not
tell. It exists because the first real run (14 Aug 2026) returned `NETFLIX.COM DD`
and `PUREGYM LEEDS CITY` as `other` — an allowable category — with reasons arguing
the opposite: the model knew what they were and had nowhere to put them, since
`unknown` means "I cannot tell what this sells" and every other option is a kind of
business cost. `personal` is deliberately **not** an `ExpenseCategoryId`, so
`expenseCategoryById` cannot resolve it and it cannot be filed into box 20. It is a
proposal to EXCLUDE that the customer confirms (the `personal_spend` question,
which defaults to leaving the spend out), never a ruling — contrast
`never_allowable`, which is Aaron's signed-off deny list, is stated rather than
asked, and still runs first. A `low`-confidence personal call degrades to
`unplaceable` so the model's weakest judgements are asked about properly.
```

In the **Live questions** table row for `types.ts`, change "twelve kinds" to "thirteen kinds".

- [ ] **Step 2: Add the trap**

In the same file's **Traps** section, append:

```markdown
- **Reading `personal_spend`'s `category: null` as "no override"** — it means
  **"not a business cost"**, the `place_unknown` reading. The `confirm_*` kinds use
  null for the opposite ("no override", falling back to the stored proposal), which
  is why this question is deliberately NOT named `confirm_personal`. Getting the two
  the wrong way round either claims spend the customer asked us to leave out, or
  drops spend they rescued — and both render perfectly.
```

- [ ] **Step 3: Run the full gauntlet**

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: all green. `npm run build` needs `npm ci` in a worktree — Turbopack will not resolve from the parent checkout even though test/typecheck/lint do.

- [ ] **Step 4: Commit**

```bash
git add .claude/rules/document-intake.md
git commit -m "docs(categorise): document the personal outcome and its null-category trap"
```

- [ ] **Step 5: Open the PR**

Use `/commit-push-pr`, or push the branch and open a PR into `develop` with a Conventional-Commit title:

```
feat(categorise): stop proposing plainly personal merchants as allowable
```

---

## Verification against the reported bug

After Task 8, re-run the admin categorise route against a quibo-test batch containing `NETFLIX.COM DD` and `PUREGYM LEEDS CITY`:

1. The report reads `… personal: 2 …` rather than `0 never allowable` with both merchants proposed.
2. `/dashboard/questions` shows them on one "we've left out" screen, defaulting to excluded.
3. Pressing Continue without touching the screen puts both in "What we left out" and neither in box 20.

The table is append-only and `summariseProposals` takes the latest row per merchant, so the 14 Aug rehearsal rows need no cleanup — the re-run supersedes them.

## What this does NOT do

It fixes the **default lean**, not classifier accuracy. Go/no-go item 6 for the batch of ten is satisfied by "personal spend now defaults to excluded", not by "the categoriser is right about every merchant". Review how often `personal` fires, and at what confidence, against the first real batch — that evidence is what decides whether the `low`-confidence fallback threshold in Task 1 needs moving.
