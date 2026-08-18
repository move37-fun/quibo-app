# Giving the categoriser a way to say "this is personal" — design

Fixes the finding recorded in Things `AHZnxEhjTwS3skZJUvReyw`: on the first real
categorise run against quibo-test (14 Aug 2026), `NETFLIX.COM DD` and
`PUREGYM LEEDS CITY` were both proposed as category `other` — an allowable
expense category — at `medium` confidence, with reasons that contradicted the
proposal itself: *"Streaming entertainment subscription."* and *"Gym membership,
not a trade supply."*

It is go/no-go item 6 for the batch-of-ten restart (`UnqvrYCqjHQAJsSjacxXQD`),
and the first of the three reasons automatic triggering is dated after that batch
(`Ms9HbPrPEdxzNvthNek7fi`): the admin click is currently the only thing standing
between a bad proposal and the person who signs the return.

---

## 1. The premise in the task title is wrong, and that matters

The title says the categoriser proposes personal merchants as allowable *instead
of* `never_allowable`. It cannot do otherwise. **`never_allowable` is not
reachable by the model at all.**

It is produced solely by `matchNeverAllowable()`
([lib/expense-categorise/categorise.ts:103](../../../lib/expense-categorise/categorise.ts)),
a substring match over the thirteen entries in `NEVER_ALLOWABLE` — fines and
penalties, the trader's own drawings, their personal tax and NI. Aaron signed
that list off on 5 Aug 2026 and it is deliberately narrow, because `includes` is
blunt. Netflix and PureGym were never candidates for it. **"0 never allowable" in
the batch report is the design working, not the model failing to reach for an
outcome it was offered.**

So this is not a prompt-tuning problem and there is nothing to make "clearer".
It is a **missing option**.

## 2. What the model was actually given

`buildCategorisePrompt()`
([lib/expense-categorise/protocol.ts:74](../../../lib/expense-categorise/protocol.ts))
offers the nine `EXPENSE_CATEGORIES` plus `"unknown"`, and frames `unknown`
narrowly:

> If you cannot tell what a merchant sells, use "unknown".

That is an **epistemic** hatch — "I don't recognise this merchant". The model
knew perfectly well what Netflix sells, so `unknown` was closed to it by the
prompt's own wording. Every remaining slot is a *kind of business cost*, and
`other`'s hint says so outright: *"A business cost that clearly belongs on the
return but fits none of the categories above."*

The model had nowhere to put "I know exactly what this is, and it is not a
business cost." The contradictory reason strings are the model telling us so.
TESCO went `unplaceable` in the same run — the epistemic hatch works fine when
the question is genuinely epistemic.

**The taxonomy has no representation of personal spend.** That is the defect.

## 3. What is NOT changing, and why no sign-off is required

Decided 17 Aug 2026: this ships as ordinary engineering, with Aaron told
afterwards as a change of behaviour rather than asked as a question.

Untouched:

- `EXPENSE_CATEGORIES` — all nine, including every `rule` and `hint` string.
- `NEVER_ALLOWABLE` — all thirteen entries.
- The "wholly and exclusively for business purposes" test.
- `EXPENSE_TAXONOMY_SIGNED_OFF`, and every other gate.

We are not adding an allowability rule and we disallow nothing on our own
authority. The classifier gains a way to decline to place spend as a business
cost, and **the customer confirms the exclusion** — the same shape as
`unplaceable`, which was our design and which Aaron endorsed in the general
("if ai pulls it from bank statements we should be getting them to confirm
anyway"). Customer-facing copy says *"we've left this out"*, never *"not
allowable"*: the former is our decision to ask, the latter would be a tax ruling.

**No new feature flag.** The `RATES_SIGNED_OFF` pattern exists to keep a
*dangerous* path closed by default. Here the current behaviour is the dangerous
one — a gate defaulting closed would ship the include-leaning default into the
batch this change exists to protect.

## 4. Non-goals

- **Not a merchant blocklist.** Adding `"netflix"`, `"puregym"` and their
  successors to `NEVER_ALLOWABLE` would turn a precision-chosen list of
  thirteen regulated phrases into an unmaintainable roster of consumer brands,
  and it is Aaron's content, not ours.
- **Not a guarantee of correctness.** This fixes the *default lean*. It cannot
  make the classifier right about any particular merchant. Go/no-go item 6 is
  satisfied by "personal spend now defaults to excluded", not by "the
  categoriser is correct".
- **Not automatic triggering.** That stays with `Ms9HbPrPEdxzNvthNek7fi`, and
  this change is its stated prerequisite.
- **No second check.** `SECOND_CHECK_SIGNED_OFF` stays closed; nothing here
  depends on it.

## 5. Design

### 5.1 `personal` is not an `ExpenseCategoryId` — this is load-bearing

Add `"personal"` to the `category` enum in `CATEGORISE_RESPONSE_SCHEMA`
alongside `"unknown"`, and **not** to `EXPENSE_CATEGORIES`.

Consequence, and the reason it is done this way: `expenseCategoryById("personal")`
returns `undefined`, `ExpenseCategoryId` cannot hold the value, and no
`ConfirmedClaim` can therefore be filed under it. **A personal classification is
structurally incapable of reaching box 20.** The type system enforces it rather
than a reviewer noticing.

### 5.2 The prompt

`buildCategorisePrompt()` gains a descriptive definition of the new value and one
rule tightening `other`:

- `personal` — private or household spending, unconnected with running a trade.
- `other` is restricted to costs that are genuinely for the business.

Two constraints on the wording, both testable:

1. It must contain no substring in `CATEGORISE_LEAK_MARKERS` — in particular
   `"never allowable"` and `"not allowable"`. `protocol.test.ts` already asserts
   this against the exported list.
2. It must carry **no allowability or claiming language**, per the file's own
   doctrine ("These describe *claiming* practice … this step only *classifies*").
   The definition describes the **kind of spend**, which is the only question this
   step is qualified to ask. Whether something is claimable remains Aaron's rule
   set applied later in code.

`renderGroupsForPrompt` is untouched — still no amounts, and the two-function
cache-prefix split is preserved.

### 5.3 A fourth `ProposalOutcome`

```ts
| { kind: "personal"; confidence: ConfidenceBand; reason: string }
```

`reason` is the model's customer-safe sentence, already bounded to 200 chars and
a single line by `responseSchema`. `confidence` is carried for audit — it is what
lets the first batch be reviewed for how often the classifier reaches for this —
and it decides the fallback in §5.4.

### 5.4 Ordering in `categoriseGroups`, and the low-confidence fallback

New order: **deny list → personal → unknown → unrecognised category → proposed.**

The deny list stays first, unchanged, so Aaron's regulated list still outranks
anything the model says.

**A `low`-confidence `personal` degrades to `unplaceable`**, carrying the model's
reason. This is the same "fail toward asking" move the function already makes for
an out-of-config category, and it exists because the failure directions are not
symmetric: a shaky "probably personal" call that defaults to excluded is a silent
**under**-claim on a screen designed to be skimmed. Degrading it forces a real
question instead. In practice `personal` therefore only ever persists at `high`
or `medium`.

### 5.5 Persistence — no migration

`categorise_proposals.outcome` carries **no CHECK constraint**, deliberately
("a vocabulary drift here would take the categorise route down, and the TS union
… is the source of truth"), and `summariseProposals` already fails closed on an
outcome kind it does not recognise. So:

- `proposal-store` maps the new outcome to a row: `outcome: 'personal'`,
  `category` null, `confidence` and `reason` set, `matched` null.
- `outcomeFor` in `proposal-status.ts` gains a rebuild branch symmetric with
  `proposed`: it requires `reason` and a valid `confidence`, and **drops rather
  than coerces** a partial row, sending that merchant to `missingMerchantKeys`.

Nothing to migrate, and nothing to clean up: the table is append-only and
`summariseProposals` takes the latest row per merchant, so re-running categorise
supersedes the 14 Aug rehearsal rows.

### 5.6 The question

`QuestionKind` gains `personal_spend`.

```ts
// Question
| { id: string; kind: "personal_spend"; group: MerchantGroup; reason: string }

// Answer
| { questionId: string; kind: "personal_spend"; category: ExpenseCategoryId | null }
```

`category: null` means *leave it out* and is the expected answer; a category
means *this was for work, and it was X*. This mirrors `place_unknown` exactly, so
the `NOT_BUSINESS` sentinel and `TRANSACTION_CATEGORIES` already in
`QuestionRunner.tsx` carry straight over.

**It is deliberately NOT called `confirm_personal`.** The `confirm_*` family
carries a documented trap ([document-intake.md](../../../.claude/rules/document-intake.md)):
on `confirm_batch`/`confirm_group` a `category: null` means *"no override"* and
`effectiveCategory` falls back to the stored proposal — and no new row may be
written that way. Here `null` means *"not a business cost"*, which is
`place_unknown` semantics and the opposite reading. Naming this question into the
`confirm_*` family would invite exactly that confusion on a field where the two
meanings move real money in opposite directions.

In `effective-category.ts`:

- `decidingAnswer` looks up `questionId("personal_spend", merchantKey)` for a
  `personal` outcome.
- `effectiveCategory` returns `answer.category` for that answer kind, and
  `null` when the outcome is `personal` and nothing has been answered.

**An unanswered `personal` therefore claims nothing.** It fails closed, which is
the opposite of the behaviour being fixed.

### 5.7 The screen — a second sweep, not new machinery

`buildSteps` currently splits one checklist step (every `confirm_batch`) from the
per-question singles. It gains a **second sweep group** for `personal_spend`,
rendered by a `PersonalSweep` sibling of `BatchSweep`:

```
We've left these out
  ☐ NETFLIX.COM DD      £107.88   12 payments
  ☐ PUREGYM LEEDS CITY  £239.88   12 payments
  Tick anything that was actually for work.        [Continue]
```

Each row is a single `<select>` defaulting to **"Leave it out"**, over the shared
`TRANSACTION_CATEGORIES` list — one control rather than a checkbox that reveals a
second one, and always in a submittable state. Skimming this screen and pressing
Continue leaves everything excluded: the safe direction, and the point of the
whole change.

A **sibling** of `BatchSweep` rather than a parameterisation of it, decided after
reading the code: the two differ in default state (checked vs left out), copy,
answer shape, and the presence of a category picker. The shared part is the
`TRANSACTION_CATEGORIES` constant and `GroupLines`, both already extracted.

Aaron's condition on one-question-per-group still holds: the customer can expand
a group to see the individual payments before answering (`GroupLines`).

### 5.8 `apply.ts`

- Unanswered → `outstanding` (the question).
- Answered `null` → `excluded`, reason **"You told us this was personal
  spending."** Attributed to the customer, because that is what happened.
- Answered with a category → an ordinary `ConfirmedClaim` with evidence
  **`"customer_assertion"`**, picking up motor attribution and apportionment
  through the shared tail, exactly like a rescued cash withdrawal.

  Not `"document"`, though a real bank line exists. `Evidence` records where the
  *claim* comes from, and here the classification rests entirely on the customer
  contradicting our reading of the merchant — which is more of an assertion than
  `place_unknown`, not less. The backup pack and the second check both key off
  this field, and an overridden personal call is exactly the kind a reviewer
  should see marked as asserted.

`hasMotorSpend` already runs `effectiveCategory` over every proposal, so a
merchant rescued into `motor_and_fuel` correctly triggers the roster and method
questions with no change.

### 5.9 Admin surface

The batch report ("15 merchants — 14 proposed, 1 unplaceable, 0 never allowable")
gains a `personal` count, in the categorise route's summary and
`CategoriseButton`. This is the number the first batch gets reviewed on.

## 6. Traps carried into implementation

- **Do not add `personal` to `EXPENSE_CATEGORIES`.** It would become an
  `ExpenseCategoryId`, `expenseCategoryById` would resolve it, and it would be
  one careless `effectiveCategory` branch away from box 20. Its absence from that
  array is the entire safety argument of §5.1.
- **Do not put the new value in `NEVER_ALLOWABLE`'s code path.** The deny list
  must keep running first and unchanged; a `personal` outcome must never
  overwrite a deny-list match.
- **Watch the leak markers when wording the prompt.** `"not allowable"` is a
  substring — a phrase like "not allowable as a business cost" fails
  `protocol.test.ts`, and it would also be the exact claiming language the file
  forbids.
- **Keep the two-function prompt split.** Any edit that moves merchant data into
  `buildCategorisePrompt()` loses the cache prefix on every request and nothing
  looks wrong.
- **Do not name the question into the `confirm_*` family.** See §5.6 — `null`
  means the opposite thing there, and the repo already carries a trap entry about
  it.
- **The categorise route's `rowsToStore` ends in an unguarded fallthrough** that
  returns a `never_allowable` row. A fourth outcome must get its own branch
  *before* it; `tsc` catches this today only because `outcome.matched` does not
  exist on the new variant, which is luck rather than a guard.
- **`SingleQuestion`'s `default` case is a `never` exhaustiveness check**, so a
  new `QuestionKind` is a compile error until it has a case — even though
  `buildSteps` routes every `personal_spend` into the sweep. `confirm_batch` sets
  the precedent: it is always swept *and* has a single renderer.
- **`GroupLines` takes `category` as required-and-nullable.** Pass `null` on the
  personal rows — it renders "Not yet classified". Do not make the prop optional.
- **`QuestionRunner.tsx` is 1,869 lines.** The sweep change is still the piece
  most likely to grow.
- **Stale worktrees break the test run.** `.claude/worktrees/` currently holds
  several checkouts; `vitest.config.ts` excludes them, and if `exclude` is ever
  re-set it must spread `configDefaults.exclude`.

## 7. Open questions

None blocking. One to settle with evidence rather than now: **how often the
classifier reaches for `personal`, and at what confidence.** If the first batch
shows it reaching for it on genuine trade merchants, the fallback threshold in
§5.4 (currently `low`) is the dial to turn. Review it against the batch of ten,
not before.

## 8. Success criteria

1. A categorise run over a batch containing `NETFLIX.COM DD` and
   `PUREGYM LEEDS CITY` returns them as `personal`, not as `other`.
2. `personal` is absent from `EXPENSE_CATEGORIES`, and a test asserts
   `expenseCategoryById("personal") === undefined`.
3. A test asserts no `ConfirmedClaim` can be produced from a `personal` outcome
   that has not been answered.
4. A `low`-confidence `personal` assignment produces an `unplaceable` outcome.
5. The deny list still wins: a group matching `NEVER_ALLOWABLE` *and* classified
   `personal` comes back `never_allowable`.
6. A stored `personal` row round-trips through `summariseProposals`; a partial
   one lands in `missingMerchantKeys` rather than minting a proposal.
7. An unanswered `personal` group contributes nothing to box 20; answered
   "leave it out" it appears in `excluded`; answered with a category it becomes a
   normal claim and picks up apportionment where the category needs it.
8. The prompt contains no `CATEGORISE_LEAK_MARKERS` substring.
9. `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` are green.
