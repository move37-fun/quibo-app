# Car capital allowances — the one case the cash basis leaves alive

**Date:** 2026-08-14
**Task:** Things `6Jf1XGCsc6YuL7wAWAtKwN` — "Build capital allowances for the car-on-actuals case only (cash basis kills the rest)", project *Tax correctness (Aaron)*
**Status:** design approved, not yet planned

---

## 1. Why this exists, and why it is small

Aaron's cash-basis decision of 7 August 2026 ("we should use the cash basis for
everyone") collapsed capital allowances almost to nothing. Tools, plant and equipment
are ordinary expenses in the year they are paid, so there is no capital/revenue
threshold, no Annual Investment Allowance, and no £12,570 floor cap to build.

**A car is the only survivor, because a car cannot be expensed under the cash basis.**
Aaron, 7 August 2026 22:52:

> if the subbie claims mileage that covers the vehicle entirely and no motor costs or
> allowances are claimed anywhere, and if they're on actual costs the capital
> allowances on the car itself go in box 25 (not box 23 — cars don't qualify for AIA).

So the whole feature is: *a subbie on actual costs, for a car, gets a writing-down or
first-year allowance in SA103S box 25.* Everything else stays exactly as it is.

The figures were confirmed on 2026-08-10 ("3. All rates agreed"). This is a build
task, not a sign-off task.

---

## 2. The confirmed figures

For a car bought from April 2021:

| CO2 emissions | Allowance |
| --- | --- |
| 0 g/km (fully electric) | 100% first-year allowance |
| 1–50 g/km | main-rate writing-down allowance |
| over 50 g/km | special-rate writing-down allowance, 6% |

Main rate: **18% for 2025/26**, dropping to 14% from 6 April 2026 for Income Tax.

### 2.1 The year key is not optional

We are in 2026/27 while filing 2025/26. gov.uk therefore displays **14%** as the
current main rate, and a 2025/26 return needs **18%**. A flat percentage would invite
a well-intentioned "correction" to 14% that is wrong on every return we actually
produce, and neither the code nor the tests would resist it.

This is the identical hazard `MILEAGE_RATE_TIERS_BY_TAX_YEAR` was reshaped to survive,
and the shape is copied deliberately rather than reinvented:

- rates keyed by tax year;
- **2026/27 deliberately absent**, not present-but-unsigned — an unconfirmed figure
  sitting in the table is a figure someone can switch on;
- the 14% change recorded in the file header **in prose**, where it warns without
  arming;
- a per-year sign-off list, never a global boolean, because Aaron's confirmation was
  about 2025/26 and says nothing about any other year.

---

## 3. Scope decisions taken during design

Three questions were not settled by Aaron's replies and were decided at design time.
Each is recorded here with the reasoning, because each closes off a wrong-looking
build that would have reconciled perfectly.

### 3.1 First-year acquisitions only

A writing-down allowance is a percentage of the **written-down value of the pool**, not
of the purchase price. A car with private use sits in its own single-asset pool: the
WDA is computed on the pool balance, the full WDA reduces the pool, and only the
business-use share is claimed.

In the year of acquisition the balance **is** the cost — a figure the subbie certainly
knows. In every later year it is cost minus every prior allowance — a figure we do not
hold, and one the subbie may not hold either.

**Decision: compute an allowance only when the car was acquired during the filing
year.** Every other car is recorded, excluded from the figures, and named in a withheld
reason for a human to price — the same posture as
`mileage_motorcycle_not_supported`.

Two things fall out of this that are worth stating:

- The 100% first-year allowance for a 0 g/km car exists **only** in the year of
  acquisition, so that case is covered completely rather than partially.
- The method lock cuts in our favour here. A vehicle on actuals has been on actuals
  since first use, so a subbie who has been with us since they bought the car would
  have a pool we could carry. It is specifically the subbie arriving mid-life, with a
  car bought three years ago, whose balance we cannot derive.

**Not built, and deliberately so:** a persisted per-vehicle pool. The carry-forward
*rule* is written into the config header (the pool is reduced by the **full** allowance
while only the business share is claimed) so that a later pool build cannot reduce by
the restricted amount, which is the obvious and wrong implementation.

### 3.2 Box 25 is measured, and carries its own sign-off

Box 25 has never had comb coordinates measured from the template. Adding them under
`SA103S_PDF_LAYOUT_SIGNED_OFF`, which is already `true`, would ship a regulated
coordinate pre-signed-off by a sign-off that never looked at it.

**Decision: measure box 25's comb from `public/hmrc/SA103S-2026.pdf` the way the other
six were, and split the layout sign-off per box** so a newly added box carries its own
rather than inheriting the global flag.

### 3.3 One private-use percentage per vehicle, governing two things

Aaron:

> Need to ask client any personal usages any personal usage adjustments needs to apply
> to motor expenses and the capital allowance claim. If mileage claimed then no capital
> allowances anyway.

Half of this is already built: `motor_and_fuel` carries
`needsCustomerApportionment: true`, so bank-statement motor spend already collects a
private-use percentage per merchant group and `apply.ts` already reduces those claims.
Aaron approved that per-group model explicitly on 7 August 2026.

The half that is **not** built: `missing_vehicle_costs` — the cash fuel, tax, MOT and
insurance the statement never saw — is summed straight into box 20 at **100%**, with no
private-use reduction at all (`lib/recompute/expenses.ts:136`). On a car with private
use that is a live over-claim.

**Decision: ask one private-use percentage per actuals vehicle. It restricts the
capital allowance and apportions that vehicle's `missing_vehicle_costs`.
Bank-statement motor groups are untouched.**

The rejected alternative — one per-vehicle percentage superseding the per-group
apportionment as well — is conceptually cleaner (a car has one private-use fraction)
but breaks on a two-vehicle-both-on-actuals subbie: `methodsDisagree()` is `false`
there, so no attribution question is asked and motor groups cannot be assigned to a
car. It would also reopen a model Aaron has already approved.

His last sentence independently re-confirms the mileage/actuals exclusivity the method
lock already enforces, and gov.uk's "You cannot claim simplified expenses for a vehicle
you've already claimed capital allowances for" is the same rule from the other side.
Both are satisfied by hanging every question in this feature on the **actuals** set.

---

## 4. Architecture

### 4.1 Where the allowance lives, and where it must not

A new pure module `lib/recompute/capital-allowance.ts`, with its regulated figures in
`config/capital-allowances.ts`. Its result hangs off `RecomputeResult`.

**It must not hang off `ExpenseComponents`.** A capital allowance is not a box-20
expense, and `ExpenseComponents.withheld` documents that every entry there reduces box
20. Folding it in would make a withheld allowance read as a missing expense — the wrong
direction for a reader — and would leave it one careless `+` away from summing into box
20, where it would understate profit and reconcile against everything on the page.

This is the argument `withheldDisposalPence` already makes on the income side, applied
to relief. The precedent is followed rather than re-litigated.

### 4.2 Config — `config/capital-allowances.ts`

```ts
export type Co2Band = "zero_emission" | "low_emission" | "high_emission";

export interface CapitalAllowanceRates {
  /** 0 g/km — 100% first-year allowance. */
  zeroEmission: number;
  /** 1–50 g/km — main-rate WDA. 18% for 2025/26; 14% from 6 April 2026. */
  lowEmission: number;
  /** over 50 g/km — special-rate WDA. */
  highEmission: number;
}

export const CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR: Readonly<
  Record<string, CapitalAllowanceRates>
>;

export const CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS: readonly string[];

/**
 * The band for a CO2 figure. Pure, gate-independent, asserted unconditionally.
 * `null` for a negative or non-finite figure — refusing an unusable input rather
 * than banding it, since every band produces a claimable amount.
 */
export function co2Band(gramsPerKm: number): Co2Band | null;

/** The rate for a band in a year, or null when we hold none. Gate-independent. */
export function capitalAllowanceRateFor(band: Co2Band, taxYear: string): number | null;

/** THE ONE DOOR an amount leaves by — checks the per-year sign-off itself. */
export function capitalAllowancePence(
  costPence: Pence,
  gramsPerKm: number,
  privateUsePercent: number,
  taxYear: string,
): Pence | null;
```

The split between `capitalAllowanceRateFor` (arithmetic) and `capitalAllowancePence`
(gated) is the `tieredMileagePence` / `mileageClaimPence` split, for the reason
`config/expense-categories.test.ts` records: an `if (FLAG) { expect(...) }` guard
asserts nothing for its whole useful life. The arithmetic must be assertable while a
year's gate is shut.

`canonicalTaxYear` is reused from `config/live-questions.ts` rather than duplicated —
the `"2025/26"` vs `"2025-26"` notation trap has already produced one bug.

### 4.3 `VehicleKind` splits: `car | van | motorcycle`

`car_van` is the correct granularity for mileage — HMRC's 45p/25p covers cars and vans
identically — and is exactly wrong here. Under the cash basis a van's purchase is an
ordinary expense in the year paid; a car's cannot be expensed at all. That distinction
*is* this feature.

**Splitting at the roster** means one field answers both questions and they can never
contradict each other. The rejected alternative — keeping `car_van` and adding a
separate "is it a car?" question on the actuals branch — creates two overlapping facts
about one vehicle, which is precisely the divergence `effectiveCategory` was introduced
to end.

Migration cost is nil and this is **checked, not assumed**: `public.vehicles` holds
**0 rows on quibo-test and 0 rows on quibo-live**, verified 2026-08-14. So the check
constraint is rewritten with no backfill, exactly as `20260812130100` was able to do.

`DEFAULT_VEHICLE_KIND` is removed with the split. It exists only for rows recorded
before we asked, of which there are none, and a default here is how a car silently
becomes a van — the direction that loses the entire allowance.

### 4.4 Three new questions

All hung on `vehiclesOnMethod(caseMethods, "actuals")` — the set
`missing_vehicle_costs` already uses. A mileage-only subbie sees none of them, which
is Aaron's "If mileage claimed then no capital allowances anyway" enforced by the
question set rather than by a later filter.

| Kind | Asked for | Carries |
| --- | --- | --- |
| `vehicle_private_use` | every actuals vehicle | `vehicleId`, `privateUsePercent` |
| `vehicle_acquisition` | actuals **cars** only | `vehicleId`, `acquiredInTaxYear`, `costPence \| null` |
| `vehicle_co2` | only when acquisition is `true` | `vehicleId`, `co2GramsPerKm` |

`privateUsePercent` matches the existing `apportionment` answer's field name rather
than inverting to a business-use share, so the two cannot be confused at a call site.

`vehicle_co2` is conditional on `vehicle_acquisition` for the same reason
`use_of_home_months` is conditional on `use_of_home_hours`: below the threshold there is
no claim, so asking is pure friction on a question already answered "no". The precedent
and its asymmetry are documented in `questions.ts`.

`vehicle_acquisition` deliberately carries **both** the boolean and the cost in one
answer. A car not bought this year has no cost to give, and `costPence: null` says so;
splitting them would add a screen that exists only to be skipped.

### 4.5 The computation

```
band    = co2Band(co2GramsPerKm)
rate    = capitalAllowanceRateFor(band, taxYear)
full    = round(costPence × rate)
claimed = round(full × (100 − privateUsePercent) / 100)
```

`full` reduces the pool; `claimed` is what reaches box 25. Only `claimed` is computed
at runtime today — but the distinction is written into the config header because the
obvious later implementation (reduce the pool by `claimed`) is wrong and would inflate
every subsequent year's allowance.

Outcome type, per vehicle, so a two-car subbie is representable and a withheld car is
visible next to an allowed one:

```ts
export type CapitalAllowanceWithheldReason =
  | "capital_allowance_rates_not_signed_off"
  | "capital_allowance_not_first_year"
  | "capital_allowance_inputs_outstanding";

export type VehicleCapitalAllowance =
  | { vehicleId: string; kind: "allowed"; allowancePence: Pence; band: Co2Band }
  | { vehicleId: string; kind: "withheld"; reason: CapitalAllowanceWithheldReason };
```

`RecomputeResult` gains:

- `capitalAllowancePence: Pence` — the total reaching box 25; `0` when there is
  genuinely no car, which is a real nil, not a withholding;
- `capitalAllowances: readonly VehicleCapitalAllowance[]` — the per-vehicle detail,
  including withheld cars, so a customer can see what is not in their figure.

### 4.6 Private use reaches the motor expenses too

`missingVehiclePence` in `lib/recompute/expenses.ts` stops summing raw and is reduced by
that vehicle's `privateUsePercent`. This is the other half of Aaron's sentence and it
closes a live over-claim; it is severable into its own PR if the change set proves too
wide.

A vehicle with `missing_vehicle_costs` answered but `vehicle_private_use` outstanding
must **withhold** those costs rather than claim them at 100% — the same "absent is not
zero" rule as `use_of_home_months_not_answered`.

---

## 5. The box 28 trap

Box 25 is the one box whose population breaks the `box 28 = box 21` shortcut.

The form's real sums, printed on the form itself:

```
box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)
box 31 = box 28 + box 30 − box 29
```

`computeSa103sBoxes` currently hardcodes `box28 = box21` and `box31 = box28`. That is
correct only while boxes 22–25.2, 26, 27, 29 and 30 stay empty. A car on actuals puts a
figure in box 25, and box 28 would then **silently over-state profit while still
reconciling against box 21** — nothing on the page or in the existing tests would look
wrong.

`config/hmrc-boxes.ts:131` already names this task as the owner of the fix and
explicitly forbids the tempting half-measure:

> That case therefore breaks both this list and the box-28 shortcut in the same change,
> and must implement the real formula above rather than removing "25" from this array
> and leaving `computeSa103sBoxes` alone.

**The fix, in the same change:**

```ts
box25 = capitalAllowances > 0 ? roundCostUp(capitalAllowances) : null
box21 = box9 - box20
box28 = box21 - (box25 ?? 0)          // the real formula; every other term is 0 here
box31 = box28                          // box30 − box29 = 0 on this route
```

Both 28 and 31 keep the form's "complete if positive" rule.

`box25` is `null` rather than `0` when nil, so the comb stays untouched and the
existing "absent ⇒ skip" branch in the filler handles it. Writing a `0` there would be
a positive assertion the subbie never made.

`Sa103sFigures` gains a **required** `capitalAllowances` field. Required, not optional
with a default, so every one of the four call sites is a compile error until it
consciously decides — the same discipline as `valueByKey` in `prepareSa103sReturn`.

Rounding: box 25 is a relief, so it **rounds up** under HMRC's printed rule (a larger
allowance is a smaller profit, i.e. the taxpayer's favour). `roundCostUp`.

`"25"` comes off `SA103S_CASH_BASIS_EMPTY_BOXES`, with the header rewritten to explain
why it left and why 23, 24, 25.1, 25.2 and 26 stay. A test pins the remaining six so
the array cannot be quietly emptied.

---

## 6. Persistence and the printed form

The dashboard path reaches the PDF through a snapshot, not through a recompute: the
dashboard posts `authorisedCase: { leadId }`, `POST /api/prepared-return` reads
`AuthorisedFigures` from `return_authorisations`, and re-derives 21/28/31 through
`computeSa103sBoxes`.

So box 25 must travel through that snapshot. Otherwise the PDF loses the allowance
while box 28 still subtracts it — a return that does not reconcile, which is worse than
either extreme.

- `return_authorisations` gains a `box25` column (nullable — nil means no car).
- `AuthorisedFigures` gains `box25`, and `toRow` snapshots it.
- `Sa103sBoxKey` gains `capitalAllowances`, which makes the missing `SA103S_BOX_COMBS`
  entry a compile error rather than a silent gap.
- `SA103S_BOX_MAP` gains the box 25 row.

The **calculator** path passes `capitalAllowances: 0`, and that is a real nil rather
than a gap: the calculator produces a single-pass estimate from a trade-average expense
percentage and has no vehicle, no method and no acquisition — there is nothing there
that could yield an allowance. `deriveSa103sValues` does the same, for the same reason.
Making the field required is what forces each of those call sites to state that
explicitly instead of inheriting a default.

### 6.1 The per-box layout sign-off

`SA103S_PDF_LAYOUT_SIGNED_OFF` gains a companion:

```ts
export const SA103S_LAYOUT_SIGNED_OFF_BOXES: readonly Sa103sBoxKey[];
```

A box not in that list is **never drawn**. Adding one is a deliberate act rather than
an inheritance from an already-true global flag.

**The refusal must be all-or-nothing.** If a case carries an allowance whose box is not
printable, `prepareSa103sReturn` refuses outright — it must never print a box 28 reduced
by a figure the form does not show. Silently dropping box 25 would leave a return that
is internally inconsistent and looks complete.

Box 25 ships **inside** the signed list. The existing drift test in
`lib/filing/sa103s-pdf.test.ts` re-derives every printed `£` from the template and
asserts it falls outside every configured pound cell, which is mechanically stronger
evidence than the visual review the other six received. Aaron should still eyeball a
generated PDF with box 25 populated; if that review is wanted first, removing the key
from the list is a one-line change that makes **both** output formats refuse cleanly
instead of mis-filing — `prepareSa103sReturn`'s layout invariant is shared by the paper
route and the online handover (`?format=boxes`), which needs no coordinates at all but
shares the same refusal so it can never omit box 25 while box 28 still subtracts it. See
`config/hmrc-pdf-layout.ts`'s own comment on `SA103S_LAYOUT_SIGNED_OFF_BOXES` for the
full blast radius.

---

## 7. Testing

Test-driven throughout, per the repo's TDD rule.

- **Band arithmetic asserted unconditionally**, split from the sign-off gate. An
  `if (FLAG) { expect(...) }` guard asserts nothing for its whole useful life —
  `config/expense-categories.test.ts` records why.
- **Box 28 regression** that fails against today's `box28 = box21`. This is the test
  that proves the trap was real rather than described.
- **`co2Band` boundaries**: 0, 1, 50, 51 — the 1–50 band's edges are where a
  main-rate/special-rate mix-up costs three times the allowance.
- **Private use**: 0%, 100%, and a fractional rounding case; a vehicle whose
  `vehicle_private_use` is outstanding must withhold `missing_vehicle_costs` rather
  than claim it whole.
- **Not-first-year** produces a withheld reason and never a figure.
- **A car on mileage** produces no capital-allowance questions at all — the exclusivity
  rule, asserted through the question set.
- **A van on actuals** produces no capital-allowance questions — the `car_van` split
  earning its keep.
- **Two cars on actuals**, one allowed and one withheld, both visible.
- **PDF**: box 25 renders in its measured comb; the drift test still passes; a case
  with an allowance and box 25 outside the signed list refuses rather than printing.
- **The cash-basis invariant**: the remaining six forbidden boxes still throw.

---

## 8. Explicitly not built

- A persisted per-vehicle capital-allowance pool, and therefore any year after the year
  of acquisition. The carry-forward rule is documented, not implemented.
- Balancing charges and balancing allowances (box 26), which arise on disposal of a
  pooled car. Box 26 stays in `SA103S_CASH_BASIS_EMPTY_BOXES`.
- The Annual Investment Allowance (box 23) — cars do not qualify, and under the cash
  basis nothing else needs it.
- Structures and Buildings Allowance (boxes 25.1, 25.2).
- Motorcycle capital allowances. Aaron declined the motorcycle build on 2026-08-10 and
  the existing `mileage_motorcycle_not_supported` posture is unchanged.
- Any change to the bank-statement motor-group apportionment, which Aaron has approved
  as it stands.

---

## 9. Open questions, neither blocking

1. `7QzgMCVg2Vdz4GegbBgr8N` asks Aaron whether the 10,000-mile 45p threshold is per
   vehicle or per person. That is a mileage figure and this task is the actuals branch,
   so it does not block. The same reply is the natural place to settle gov.uk's "You
   cannot claim simplified expenses for a vehicle you've already claimed capital
   allowances for" — which **is** this task's rule, approached from the mileage side.
   It is satisfied structurally here (every question hangs on the actuals set), so a
   confirmation would be belt-and-braces rather than a change.
2. `PbbFUX1TiWgypa2mCEkrY8` deletes the `capital_item` categorisation outcome on the
   grounds that the cash basis makes capital spend ordinary. **Read the two together
   before acting on either.** The car case is the exception that keeps some
   capital-allowance machinery alive, so that deletion needs to leave a car-shaped hole
   rather than removing the concept outright. Nothing in this design depends on
   `capital_item` surviving — the car's cost is asked, never categorised, because a car
   purchase is not a merchant group the categoriser would ever see.
