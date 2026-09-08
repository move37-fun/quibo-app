# Partial amounts on a transaction — recommendation

**Question (item 15 of the staging sign-off review):** should a subbie be able to say
that only part of a payment counts towards their return — £30 of a £100 Amazon order,
say — and treat the rest as personal? If so, how should it work in the UX and the data
model?

**Recommendation: yes, but not as an extension of apportionment, and not
per-transaction first.** Add a per-**group** *business-amount* declaration on the
categories that have no reduction mechanism today. Treat per-transaction splitting as a
second step, gated on evidence that the group-level version is not enough — it carries
one hard problem (a stable transaction key) that the group-level version does not.

Nothing here is built. This is the position to argue with before anyone writes code.

---

## What already exists, because it is easy to reinvent

There are **two** reduction mechanisms today, and **both are group-level**. There is no
per-transaction answer anywhere in the flow.

| Mechanism | Shape | Where it applies |
| --- | --- | --- |
| `apportionment` | a **private-use percentage** | categories with `needsCustomerApportionment` — exactly **two**: `motor_and_fuel` and `phone_and_internet` |
| `cash_withdrawal` | an **absolute amount** (`spentPence`) | ATM groups, where the question is "how much of this cash went on the business" |

`claimFrom` ([lib/live-questions/apply.ts](../lib/live-questions/apply.ts)) combines them:
the base is `declaredSpentPence ?? group.totalPence`, then the private-use percentage
comes off. `ClaimBasis` records the gross, the declared cash portion and the percentage
**separately**, so the authorisation screen can reconcile a claim header against the
gross payment lines beneath it.

So the product already accepts an absolute business amount from a customer
(`cash_withdrawal`) and already reduces a claim by a self-declared percentage
(`apportionment`). What item 15 asks for is neither new in kind nor available where it
is needed.

## Why the Amazon case is NOT apportionment

This is the part worth getting right, because reusing `privateUsePercent` for it would
be a category error that no test would catch.

- **Apportionment** answers: *one thing, used partly privately.* A phone contract, a
  van. The expenditure is entirely for that asset; the asset serves two purposes. A
  percentage is the natural unit, and it is exactly how it would be done by hand.
- **A mixed basket** answers something else: *one payment, two purchases.* £70 of
  Amazon was a household thing and £30 was a box of screws. There is no shared asset
  and no proportion of use — there are two items that happen to share a card
  transaction.

Aaron's own framing supports treating the second as allowable in principle: the `other`
category's rule is *"The governing test is whether the expense is wholly and exclusively
for business purposes. If it is, it is allowable; if it is not, apportion where
appropriate or disallow."* A mixed basket is the "apportion where appropriate" case. But
the **unit** is an amount, not a percentage — and the two must stay separate fields, or
the authorisation screen loses the ability to say which reduction produced a figure,
which is the property `ClaimBasis` exists to preserve.

## Eligibility — which claims may carry a business amount

Rule: **a claim may carry a declared business amount exactly where it has no other
reduction mechanism.** That makes the two mutually exclusive by construction rather
than by convention.

| Category | Today | May declare an amount? |
| --- | --- | --- |
| `materials` | none — "Fully allowable. Usually no adjustment." | **Yes** |
| `tools_and_equipment` | none | **Yes** |
| `protective_clothing` | none | **Yes** |
| `travel_and_subsistence` | none | **Yes** |
| `professional_fees` | none | **Yes** |
| `other` | none | **Yes** |
| `motor_and_fuel` | private-use % (on actuals); inside the mileage claim otherwise | **No** — would double-reduce, or double-claim |
| `phone_and_internet` | private-use % | **No** — same question, asked twice |
| `use_of_home` | HMRC hours-banded flat rate | **No** — no transaction to split |

The two "No" rows are not an implementation shortcut. On mileage every motor cost is
already inside the mileage claim, which is what the method lock exists to prevent
double-claiming; and offering both a percentage and an amount on phone spend invites a
customer to answer the same question twice and get a smaller number than either answer
alone.

**A declared amount can only ever reduce a claim** (it is capped at the group total), so
this whole feature is safe in the one direction that matters: it cannot manufacture an
over-claim.

## Amount, not percentage

Store **pence**, and derive a percentage only for display.

1. The customer knows the amount — it is on the receipt. A percentage of a single
   payment is a figure they would have to compute, and any figure a customer computes on
   our behalf is a figure we have made them get wrong.
2. `cash_withdrawal` already sets the precedent, and `ClaimBasis.declaredSpentPence`
   already carries an amount of exactly this shape.
3. Never store both. Two fields for one figure is two sources of truth, and the
   rounding in `afterPrivateUse` means they can disagree by a penny — on a screen whose
   entire purpose is that the figure reconciles.

## Data model

### Recommended first step: group-level, no new key

Reuse the existing shape. A new answer kind:

```ts
| {
    questionId: string;          // questionId("business_amount", merchantKey)
    kind: "business_amount";
    /** What of this group's spend was for the business. Capped at the group total. */
    businessPence: Pence;
  }
```

`claimFrom` already takes `declaredSpentPence` and folds it into `basePence`, and
`ClaimBasis` already renders it. So the change is: read this answer for eligible
categories, pass it as `declaredSpentPence`, and let the existing reconciliation copy
explain the difference. **No new key, no new table, no migration** — `live_question_answers`
is append-only read latest-per-question, so it is editable by the same back-navigation
that item 16 added.

### Second step, only if needed: per-transaction

The hard part is not the arithmetic, it is **naming a transaction durably**, and it
should be understood before anyone promises this.

A bank line has no id. `candidateLinesFromBank` builds `CandidateLine`s from the parsed
statements, and a merchant can legitimately bill the same amount on the same day twice —
which is why the React key in `GroupLines` is `date + amount + index` and is documented
as safe only because the list is never reordered or filtered. That reasoning does **not**
transfer to a *persisted* key: a re-parse of the same statement, or a re-upload, can
legitimately produce a different order, and a stored `(merchantKey, index)` would then
point at a different payment while looking perfectly valid.

Two workable options, both with a cost:

1. **`(merchantKey, date, amountPence, occurrence)`** — the occurrence counter
   disambiguates same-day duplicates. Stable across a re-parse that preserves content;
   breaks if a re-parse reads a different amount, which is exactly when it should break.
2. **Give parsed transactions ids at parse time**, stored in `parsed_statements.parsed`.
   Cleanest, and the biggest change: it makes the parse output an addressable record
   rather than a transcript, and `lib/privacy/erasure-map.ts` would want to know.

Do not reach for `(merchantKey, index)`.

## UX — an affordance, never a question

**Do not ask.** A year of statements is hundreds of lines; asking "was any of this
personal?" per group would add dozens of screens to a flow item 16 is already about
being too long, and would train people to click past it — the same alarm-fatigue
argument that is live on the materials second-check flag.

Instead, put it where the customer is already looking. `GroupLines` — the expanded
payment list behind every confirm question, which Aaron required so a group can be
inspected before it is answered, and which now links each payment to its source
statement — grows one quiet control:

> Screwfix Direct · 3 payments · £231.65
> ☐ Yes, all for work
> **Only part of this was for work →**

Opening it asks one thing: *"How much of the £231.65 was for the business?"* with the
payments listed above it and the remainder shown as personal as they type, so the
arithmetic is visible rather than asserted. Nobody is asked; anyone who needs it can
say so.

On the authorisation screen the reduction already has somewhere to appear:
`ClaimBasis` is rendered as the reconciliation between the claim header and the gross
lines, and this would add one more reason to that line.

## Consequences worth knowing before agreeing

- **The materials second-check flag will fire more often.** `minMaterialsClaimedRatio`
  is `1.0` — Aaron declined a tolerance on 21 Aug 2026 and set a zero one instead, so
  *any* shortfall between CIS-declared materials and claimed materials warns. A subbie
  splitting a materials payment down widens that shortfall by construction. That is the
  flag behaving as specified, but it makes it noisier, and the alarm-fatigue risk Aaron
  was warned about and overruled gets larger. If it proves noisy against real data that
  is a finding to take back to him — not a licence to invent a tolerance.
- **Evidence.** Aaron, 13 Aug 2026: *"the client should have proof of any expense
  claim."* A declared split has no proof beyond the customer's word — but neither does
  `cash_withdrawal`, which ships. Worth confirming he is content with the same standard
  here rather than assuming it.
- **Capital allowances are untouched.** A car's allowance runs through
  `computeCapitalAllowances` to box 24.1 or 25, not through box 20, so nothing here
  reaches it. Splitting a car purchase is not this feature.
- **It is editable for free.** Because it is an ordinary answer, item 16's
  back-navigation lets a customer change a declared amount with no extra work.

## What needs Aaron, and what does not

**Ours to decide:** the unit (amount, not percentage), where the control lives, the
mutual exclusion with apportionment, and the storage shape. These are product and
engineering calls with one defensible answer each.

**His to decide:** whether a self-declared split of a mixed payment is claimable on the
same evidence standard as a cash withdrawal. His `other` rule already says to apportion
where appropriate, so this is a confirmation rather than an open question — but it is a
regulated one, and the repo's rule is that a wrong answer here is worse than an open gap.

Put it to him as one question, not three: *"A subbie buys £100 of stuff from Amazon and
says £30 of it was for work. Can we claim the £30 on their word, the same way we already
take their word for how much of a cash withdrawal was business spend?"*
