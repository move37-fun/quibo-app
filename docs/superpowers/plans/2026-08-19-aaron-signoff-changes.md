# Acting on Aaron's 18 August Sign-Offs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Act on the six of Aaron's nine 18 August answers that require code, as five independently reviewable PRs, and draft the two reply emails carrying the questions his answers opened.

**Architecture:** One derived predicate (`allowanceTreatment`) decides a car's rate *and* its destination box, so Aaron's three car rulings become one change rather than three. Two new SA103S money boxes (24.1 and 10) are added to the existing generic comb/drift machinery, which already iterates every configured box. The second check keeps its rules-with-thresholds-passed-in shape; only Aaron's numbers, one rule deletion, and the block→re-confirm behaviour change.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, `@libpdf/core` for the flat-PDF overlay, Biome for lint/format.

**Spec:** `docs/superpowers/specs/2026-08-19-aaron-signoff-changes-design.md`

## Global Constraints

- **British English** in all prose, comments, commit messages and PR titles (`categorise`, `behaviour`, `signed off`). Never respell an external identifier.
- **Never invent an authoritative tax figure.** Every regulated figure is Aaron's, quoted with its date, or it sits behind a closed gate.
- **Conventional Commits.** PR title *is* the squashed commit message.
- **Branch off `develop`.** Never commit to `develop`/`main` (enforced by a PreToolUse hook).
- **`npm test`, `npm run typecheck`, `npm run lint` must pass before every commit.** `npm run build` before each PR.
- Measured PDF coordinates are **decimals, not rounded** to whole points.
- Verbatim quotes from Aaron keep his spelling and punctuation exactly, including curly apostrophes.

**Coordinates measured for this plan** (from `public/hmrc/SA103S-2026.pdf`, cross-referenced against printed labels, method reproduces box 25's known-good 542.1):

| Box | Page index | `baselineY` | `cellXs` | Pound cells |
| --- | --- | --- | --- | --- |
| 24.1 Zero-emission car allowance | 1 (SES 2) | `584.1` | `[81.5, 97.1, 112.7, 128.3, 143.9, 159.5]` | 6 |
| 10 Any other business income | 0 (SES 1) | `335.0` | `[340.4, 356, 371.6, 387.2, 402.8]` | 5 |

---

## PR 1 — `fix/tr2-hints-and-turnaway-copy`

### Task 1: Replace the seven hints Aaron reworded

**Files:**
- Modify: `config/tr2-hints.ts` (header drafting rules, and 7 of the 9 strings)
- Test: `config/tr2-hints.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: no signature change. `SA100_TR2_HINTS: Record<Sa100Tr2QuestionKey, string>` and `tr2HintFor(key): string | null` keep their shapes.

**Context an implementer needs:** three existing assertions encode editorial choices Aaron has now overruled, so they will fail and must be **replaced, not deleted quietly**:

| Existing assertion | Why it now fails |
| --- | --- |
| `expect(SA100_TR2_HINTS.capitalGains).toMatch(/van\|tools/i)` | His replacement says "business equipment", not van/tools, and he removed the categorical exclusion |
| `expect(SA100_TR2_HINTS.trusts).toMatch(/beneficiary/i)` | His replacement drops "beneficiary" |
| `expect(SA100_TR2_HINTS.residence).toMatch(/lived and worked in the uk/i)` | His replacement drops that phrase |

Hints 2 (`selfEmployment`) and 3 (`partnership`) are "happy with this as written" — **do not touch them**.

- [ ] **Step 1: Write the failing tests for the new rule**

Replace the three assertions above, and add one enforcing his general rule. In `config/tr2-hints.test.ts`:

```typescript
  it("never states a definitive No where an exception can exist", () => {
    // Aaron, 2026-08-18: "the hint should help the subcontractor recognise
    // whether something might apply, rather than make a definitive tax decision
    // for them where there can be exceptions. Where there's any doubt, 'likely
    // No' or 'ask us' is safer than stating categorically that the answer is No."
    //
    // This REPLACED three assertions that demanded the opposite — /van|tools/ on
    // capitalGains, /beneficiary/ on trusts, /lived and worked in the uk/ on
    // residence. Each pinned wording he overruled for being too absolute. They
    // are gone deliberately; do not restore them without a newer reply from him.
    const absolute = /\bit is No\b|\bdoes not count here\b|\bis not income\b/;
    for (const { key, label } of SA100_TR2_QUESTIONS) {
      expect(SA100_TR2_HINTS[key], `"${label}" states a flat No`).not.toMatch(
        absolute,
      );
    }
  });

  it("offers a route to ask us on the four questions he softened", () => {
    // ukProperty, foreign, trusts and residence each end in "ask us" in his
    // wording. That escape hatch IS the correction — without it the hint is the
    // definitive answer he objected to.
    for (const key of ["ukProperty", "foreign", "trusts", "residence"] as const) {
      expect(SA100_TR2_HINTS[key]).toMatch(/ask us/i);
    }
  });

  it("still corrects the CIS-is-a-job misread, which he kept", () => {
    // He changed only the last sentence of the employment hint, and his
    // replacement keeps the correction while dropping "CIS work is not a job".
    expect(SA100_TR2_HINTS.employment).toMatch(/p60|p45|payslip/i);
    expect(SA100_TR2_HINTS.employment).toMatch(/self-employment/i);
    expect(SA100_TR2_HINTS.employment).not.toMatch(/is not a job/i);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run config/tr2-hints.test.ts`
Expected: FAIL — the new assertions fail against the old strings, and the three replaced assertions no longer exist.

- [ ] **Step 3: Write the seven replacement strings**

In `config/tr2-hints.ts`, replace exactly these seven values. Aaron's wording, verbatim:

```typescript
  employment:
    "Yes if you also had a job with an employer at any point in the year — the kind with payslips and a P60 or P45. Your CIS subcontracting work goes under self-employment instead, even though tax was deducted from your payments.",

  ukProperty:
    "Yes if you received income from property or land in the UK — for example, from renting out a house, flat, room or other property. Simply living in your own home does not count. If you're unsure whether your property income needs to go on the return, ask us.",

  foreign:
    "Yes if you had foreign income — for example, income from working abroad, property in another country, an overseas pension or interest from a foreign bank account. There are some exceptions, so if you had any income from outside the UK and are unsure, ask us.",

  trusts:
    "Yes if you received income from a trust, settlement, or the estate of someone who has died. This is uncommon, so if none of those sound familiar it is likely to be No. If you're unsure, ask us.",

  capitalGains:
    "Yes if you sold, gave away or otherwise disposed of something that may have made a taxable gain — for example, a second property, shares or land. Selling your own home or business equipment does not automatically mean you need these pages. If you sold something valuable and are unsure, ask us.",

  residence:
    "Yes may apply if you were not UK resident for the whole tax year, moved to or from the UK, had recently become UK resident after living abroad, or may be eligible for the foreign income and gains (FIG) regime. If any of these apply, or you're unsure about your UK residence, ask us.",

  additionalInformation:
    "Yes if you have less common types of income, tax reliefs or other information that the main return does not cover — for example, certain lump sums, share schemes, losses from earlier years or some pension tax charges. Most subcontractors with straightforward CIS income will not need this section.",
```

- [ ] **Step 4: Update the header's drafting rules and the stale per-hint comments**

Two comments in the file now argue *for* wording he removed and must be rewritten, not left:

- The `capitalGains` comment ("Deliberately names the van and tools as NOT capital gains… a subbie who answers Yes here would be blocked from a return they are entitled to"). Aaron's objection: "I don't want us categorically saying that vans and tools do not count, as there can be exceptions depending on the circumstances." Record that the cash-basis reasoning does not license the absolute phrasing.
- The `trusts` comment ("The last sentence is the useful part: it gives a test they can actually apply"). That test is what he removed.

Add drafting rule 5 to the header block:

```
 *   5. NEVER state a definitive No where an exception can exist. Aaron,
 *      2026-08-18: the hint should help them "recognise whether something might
 *      apply, rather than make a definitive tax decision for them where there
 *      can be exceptions", and "'likely No' or 'ask us' is safer than stating
 *      categorically that the answer is No". This rule OVERRIDES the instinct
 *      behind rule 3's "typical case" where the typical case is not universal —
 *      it is why hints 4, 5, 6, 7 and 8 end in "ask us".
```

Also update the header's review status: he has now reviewed, 7 of 9 changed, and `TR2_HINTS_SIGNED_OFF` stays `false` because flipping it is task `XmrLU5WpvFNnERbo17ZsGR`.

- [ ] **Step 5: Run the full config suite**

Run: `npx vitest run config/tr2-hints.test.ts && npm run typecheck && npm run lint`
Expected: PASS. The first test in the file (`shows NOTHING until Aaron has reviewed the wording`) must still pass — the gate stays shut.

- [ ] **Step 6: Commit**

```bash
git add config/tr2-hints.ts config/tr2-hints.test.ts
git commit -m "fix(hints): take Aaron's rewording of seven TR2 hints

He reviewed all nine on 2026-08-18 and changed seven; only self-employment
and partnership stand as written. Every edit removes a definitive No where an
exception can exist, which becomes drafting rule 5.

Three assertions demanded the wording he overruled (/van|tools/, /beneficiary/,
/lived and worked in the uk/) and are replaced rather than dropped, so the
reason they went is in the suite instead of only in a thread.

The gate stays shut — flipping it is a separate task."
```

### Task 2: Aaron's turn-away wording, and what the refusals dashboard is for

**Files:**
- Modify: the TR2 refusal screen copy (locate with `rtk proxy grep -rn "Don't change your answers" components app`)
- Modify: `/admin/tr2-refusals` page copy (locate with `rtk proxy grep -rln "tr2-refusals" app`)
- Test: alongside the refusal component's existing test

**Interfaces:**
- Consumes: nothing.
- Produces: no exported signature change — copy only.

- [ ] **Step 1: Write the failing test**

```typescript
  it("offers Aaron's reviewed wording and promises nothing about price", () => {
    // His verbatim copy, 2026-08-18. It commits us to REVIEWING and confirming,
    // never to preparing, and says nothing about cost. His 10 Aug aside "we offer
    // to prepare for free" was a suggestion in passing, not reviewed copy — a free
    // preparation is a cost and a promise, so it is Rich's call, not his.
    expect(html).toContain("doesn't currently cover");
    expect(html).toContain("confirm whether we can help");
    expect(html).not.toMatch(/free|no charge|at no cost/i);
  });

  it("keeps the line that stops people editing their answers to get through", () => {
    // A softer refusal that dangles an offer is exactly the screen that teaches
    // people to answer No. This line predates the offer and outlives it.
    expect(html).toContain("they need to be true on the return you sign");
  });
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run <the refusal component test path>`
Expected: FAIL — the offer wording is absent.

- [ ] **Step 3: Add the copy**

Insert Aaron's paragraph verbatim, keeping the existing "don't change your answers" line above it:

```
Your tax return needs some additional information that our standard CIS service doesn't currently cover. We may still be able to help you complete your return manually. Send us your details and we'll review what's needed and confirm whether we can help
```

- [ ] **Step 4: Narrow what the refusals dashboard claims**

On `/admin/tr2-refusals`, the count by blocking question is documented as the build-priority signal. Aaron has now decided five of the eight regardless of volume, so add a line to that page's copy and to the store's header comment:

```
Aaron, 2026-08-18: permanent no on partnership, foreign, trusts, capital gains
and residence — a large count there means "say no confidently", not "build it".
Build on demand for employment and UK property. Additional information is
undecided, leaning no "to keep scalable". So this count is a build signal for
those three keys only.
```

- [ ] **Step 5: Run tests and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add -A
git commit -m "feat(refusals): offer Aaron's reviewed wording to subbies we turn away

His verbatim copy, which commits us to reviewing and confirming rather than to
preparing, and says nothing about price — deliberately, since a free
preparation is a cost and a promise and therefore Rich's call.

Also narrows what the refusals count claims: he has ruled five of the eight
blocking questions a permanent no, so volume there is not a build signal."
```

- [ ] **Step 6: Open PR 1**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git push -u origin fix/tr2-hints-and-turnaway-copy
gh pr create --base develop --title "fix(hints): take Aaron's rewording of seven TR2 hints and his turn-away copy" --body "<summary + the three replaced assertions + that no gate opens>"
```

---

## PR 2 — `feat/capital-allowance-treatment`

### Task 3: The `allowanceTreatment` predicate

**Files:**
- Modify: `config/capital-allowances.ts`
- Test: `config/capital-allowances.test.ts`

**Interfaces:**
- Produces:
  - `export type AllowanceTreatment = "first_year_zero_emission" | "main_pool" | "special_rate"`
  - `export function allowanceTreatment(gramsPerKm: number, newAndUnused: boolean): AllowanceTreatment | null`
  - `CapitalAllowanceRates.lowEmission` **renamed to** `mainRate` (same 0.18 value for 2025/26)
  - `capitalAllowanceRateFor(treatment: AllowanceTreatment, taxYear: string): number | null` — parameter type changes from `Co2Band` to `AllowanceTreatment`
  - `capitalAllowancePence(costPence, gramsPerKm, privateUsePercent, taxYear, newAndUnused)` — gains a fifth parameter
  - `co2Band` is **kept** and still exported; it remains the CO2 classifier, and `allowanceTreatment` is built on it.

- [ ] **Step 1: Write the failing boundary table test**

```typescript
describe("allowanceTreatment", () => {
  // The boundaries that cost real money. 50 vs 51 g/km is already 3x the
  // allowance; new vs used on a zero-emission car is 5.5x (100% against 18%).
  it.each([
    [0, true, "first_year_zero_emission"],
    [0, false, "main_pool"], // Aaron: "A second-hand electric car goes into the main pool at 18%"
    [1, true, "main_pool"],
    [1, false, "main_pool"],
    [50, true, "main_pool"],
    [50, false, "main_pool"],
    [51, true, "special_rate"],
    [51, false, "special_rate"],
    [200, true, "special_rate"],
  ])("%i g/km, new=%s -> %s", (co2, newAndUnused, expected) => {
    expect(allowanceTreatment(co2, newAndUnused)).toBe(expected);
  });

  it("only a ZERO-emission car can get the first-year 100%", () => {
    // New-and-unused is necessary but not sufficient. A brand-new 45 g/km hybrid
    // is main pool, not 100% — and that is the mistake this predicate exists to
    // make unrepresentable, because both routes reconcile on the page.
    expect(allowanceTreatment(45, true)).toBe("main_pool");
  });

  it("refuses an unusable CO2 figure rather than picking a band", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(allowanceTreatment(bad, true)).toBeNull();
    }
  });

  it("prices a used electric car at the main rate, not 100%", () => {
    // £30,000 used EV: Aaron's worked answer is £5,400, not £30,000.
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26", false)).toBe(540_000);
  });

  it("prices a new electric car at 100%", () => {
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26", true)).toBe(3_000_000);
  });

  it("still prices his 120 g/km worked example at 6%", () => {
    // The example he signed off on 2026-08-18: £20,000 at 120 g/km -> £1,200.
    expect(capitalAllowancePence(2_000_000, 120, 0, "2025/26", true)).toBe(120_000);
  });
});
```

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run config/capital-allowances.test.ts`
Expected: FAIL — `allowanceTreatment` is not exported; `capitalAllowancePence` takes four arguments.

- [ ] **Step 3: Implement**

```typescript
/**
 * How a car's cost is relieved — which decides BOTH the rate and the box.
 *
 * ONE predicate rather than a band plus a box rule, for the same reason
 * `isSupportedTaxRegion` is one predicate: two surfaces reading the same
 * question must not be able to disagree. A used electric car dropping to the
 * main rate and a new one moving to box 24.1 are the SAME change here, so
 * neither can be made without the other.
 */
export type AllowanceTreatment =
  | "first_year_zero_emission" // 100% FYA -> box 24.1
  | "main_pool" // 18% for 2025/26 -> box 25
  | "special_rate"; // 6% -> box 25

/**
 * The treatment for a car, or null when the CO2 figure is unusable.
 *
 * Aaron, 2026-08-18: "box 24.1 for the 100% zero-emission car allowance; box 25
 * for the normal writing-down allowances on cars", and "A second-hand electric
 * car goes into the main pool at 18% for this 2025/26 return."
 *
 * NEW-AND-UNUSED IS NECESSARY BUT NOT SUFFICIENT. Only a zero-emission car can
 * reach the first-year 100%; a brand-new 45 g/km hybrid is main pool. Both
 * routes produce a figure that reconciles against every other box, which is why
 * the condition is expressed once, here.
 */
export function allowanceTreatment(
  gramsPerKm: number,
  newAndUnused: boolean,
): AllowanceTreatment | null {
  const band = co2Band(gramsPerKm);
  if (band === null) return null;
  if (band === "zero_emission") {
    return newAndUnused ? "first_year_zero_emission" : "main_pool";
  }
  return band === "low_emission" ? "main_pool" : "special_rate";
}
```

Rename `lowEmission` to `mainRate` in `CapitalAllowanceRates` and in `CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR`, with a comment recording why:

```typescript
export interface CapitalAllowanceRates {
  /** 0 g/km, new and unused — a 100% first-year allowance. Box 24.1. */
  zeroEmission: number;
  /**
   * The MAIN-pool writing-down allowance. 18% for 2025/26; 14% from 6 April 2026.
   *
   * RENAMED from `lowEmission` on 2026-08-19. "Low emission" stopped describing
   * the field the moment a SECOND-HAND ZERO-emission car started reading it
   * (Aaron, 2026-08-18) — the main pool is one rate with two routes in, not a
   * coincidence to be preserved by duplicating the number.
   */
  mainRate: number;
  /** over 50 g/km — the SPECIAL-rate WDA. Box 25. */
  highEmission: number;
}
```

Re-point `capitalAllowanceRateFor` at `AllowanceTreatment`, and thread `newAndUnused` through `capitalAllowancePence`.

- [ ] **Step 4: Run and verify pass**

Run: `npx vitest run config/capital-allowances.test.ts && npm run typecheck`
Expected: PASS. `typecheck` will surface every `lowEmission` and every four-argument `capitalAllowancePence` call site — fix them all here.

- [ ] **Step 5: Commit**

```bash
git add config/capital-allowances.ts config/capital-allowances.test.ts
git commit -m "feat(allowances): one treatment predicate decides a car's rate and its box

Aaron, 2026-08-18: the 100% zero-emission allowance belongs in box 24.1, and a
second-hand electric car drops to the main pool at 18%. Both are the same
question — is this a new, unused, zero-emission car — so it is asked once.

Renames lowEmission to mainRate: the field is now read by a used zero-emission
car, so its old name described the wrong thing. No new regulated figure; 18%
was signed off on 2026-08-10."
```

### Task 4: Ask whether the car was new and unused

**Files:**
- Modify: `lib/live-questions/types.ts` (add to the `Answer` union and the question union)
- Modify: `lib/live-questions/questions.ts` (emit the question)
- Test: `config/live-questions.test.ts` and the questions test

**Interfaces:**
- Produces: `{ questionId: string; kind: "vehicle_new_and_unused"; vehicleId: string; newAndUnused: boolean }` on the `Answer` union, and `{ id: string; kind: "vehicle_new_and_unused"; vehicle: Vehicle }` on the question union.

- [ ] **Step 1: Write the failing test**

```typescript
  it("asks new-and-unused only where the 100% could actually apply", () => {
    // A zero-emission car on actuals can reach the first-year 100%; nothing else
    // can, so asking a 200 g/km diesel would be noise on a screen a customer
    // has to get through.
    const zero = questionsFor(answersWithCar({ co2: 0, method: "actuals" }));
    expect(zero.map((q) => q.kind)).toContain("vehicle_new_and_unused");

    const diesel = questionsFor(answersWithCar({ co2: 200, method: "actuals" }));
    expect(diesel.map((q) => q.kind)).not.toContain("vehicle_new_and_unused");
  });

  it("does not ask it for a car on mileage", () => {
    // Mileage and capital allowances are mutually exclusive (Aaron: "If mileage
    // claimed then no capital allowances anyway").
    const mileage = questionsFor(answersWithCar({ co2: 0, method: "mileage" }));
    expect(mileage.map((q) => q.kind)).not.toContain("vehicle_new_and_unused");
  });
```

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run lib/live-questions`
Expected: FAIL — the kind does not exist.

- [ ] **Step 3: Add the answer type, the question, and the emit condition**

Question copy:

> **Was the car new and unused when you bought it?**
> The full 100% allowance for an electric car is only for cars bought new and unused. A second-hand electric car still gets an allowance, just a smaller one.

- [ ] **Step 4: Run and verify pass**

Run: `npx vitest run lib/live-questions && npm run typecheck`

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions config/live-questions.test.ts
git commit -m "feat(questions): ask whether an electric car was new and unused

Aaron, 2026-08-18: 'The 100% allowance is for a qualifying new and unused
zero-emission/electric car.' Without the question a second-hand £30,000 EV
receives £30,000 of relief instead of £5,400.

Asked only where the 100% could apply — a zero-emission car on actual costs."
```

### Task 5: Split the allowance total by destination box

**Files:**
- Modify: `lib/recompute/types.ts` (`CapitalAllowanceComponents`, `VehicleCapitalAllowance`)
- Modify: `lib/recompute/capital-allowance.ts`
- Modify: `lib/recompute/recompute.ts` (consumer)
- Test: `lib/recompute/capital-allowance.test.ts`

**Interfaces:**
- Consumes: `allowanceTreatment`, `capitalAllowancePence` (Task 3); `vehicle_new_and_unused` (Task 4).
- Produces: `CapitalAllowanceComponents` becomes
  ```typescript
  {
    zeroEmissionPence: Pence;  // -> box 24.1
    otherPence: Pence;         // -> box 25
    perVehicle: readonly VehicleCapitalAllowance[];
  }
  ```
  `totalPence` is **removed**. `VehicleCapitalAllowance`'s allowed variant carries `treatment: AllowanceTreatment` in place of `band: Co2Band`.

**Why `totalPence` is removed rather than kept alongside:** a lingering total is one careless `+` away from adding the same allowance into both boxes, and box 28 subtracts the sum — which reconciles perfectly while double-relieving. Deleting it makes that unrepresentable.

- [ ] **Step 1: Write the failing tests**

```typescript
  it("routes a new electric car to box 24.1 and nothing to box 25", () => {
    const out = computeCapitalAllowances(
      answersFor({ co2: 0, newAndUnused: true, costPence: 3_000_000 }),
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(3_000_000);
    expect(out.otherPence).toBe(0);
  });

  it("routes a used electric car to box 25 at the main rate", () => {
    const out = computeCapitalAllowances(
      answersFor({ co2: 0, newAndUnused: false, costPence: 3_000_000 }),
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(0);
    expect(out.otherPence).toBe(540_000);
  });

  it("withholds when new-and-unused is unanswered on a zero-emission car", () => {
    // Must not default. True over-claims the 100%; false under-claims a real one.
    const out = computeCapitalAllowances(
      answersFor({ co2: 0, newAndUnused: undefined, costPence: 3_000_000 }),
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(0);
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle[0]).toMatchObject({
      kind: "withheld",
      reason: "capital_allowance_inputs_outstanding",
    });
  });

  it("does NOT require new-and-unused for a car that cannot get the 100%", () => {
    // A 120 g/km car is special rate whatever the answer, so a missing answer
    // must not withhold a claim it cannot affect.
    const out = computeCapitalAllowances(
      answersFor({ co2: 120, newAndUnused: undefined, costPence: 2_000_000 }),
      "2025/26",
    );
    expect(out.otherPence).toBe(120_000);
  });
```

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run lib/recompute/capital-allowance.test.ts`

- [ ] **Step 3: Implement the split and the conditional withhold**

In `computeCapitalAllowances`, after reading `co2Answer`: only require the new-and-unused answer when `co2Band(co2) === "zero_emission"`. Accumulate into two totals keyed off `treatment`.

- [ ] **Step 4: Run and verify pass, then fix consumers**

Run: `npx vitest run lib/recompute && npm run typecheck`
`typecheck` names every `totalPence` reader — update each.

- [ ] **Step 5: Commit**

```bash
git add lib/recompute config/capital-allowances.ts
git commit -m "feat(recompute): carry the two capital-allowance boxes separately

Box 24.1 and box 25 now both exist, so one total can no longer stand for both.
totalPence is REMOVED rather than kept alongside: box 28 subtracts the sum, so
a lingering total is one careless + away from relieving the same car twice, and
that reconciles perfectly on the page.

A missing new-and-unused answer withholds, but only for a zero-emission car —
it cannot change the outcome for anything else."
```

### Task 6: Box 24.1 on the form

**Files:**
- Modify: `config/hmrc-boxes.ts` (`Sa103sBoxKey`, `SA103S_BOX_MAP`, `Sa103sFigures`, `computeSa103sBoxes`, the `SA103S_CASH_BASIS_EMPTY_BOXES` doc block)
- Modify: `config/hmrc-pdf-layout.ts` (`SA103S_BOX_COMBS`, `SA103S_LAYOUT_SIGNED_OFF_BOXES`)
- Modify: `lib/filing/sa103s-return.ts` (pass the split figures through)
- Test: `config/hmrc-boxes.test.ts`, `lib/filing/sa103s-pdf.test.ts`

**Interfaces:**
- Consumes: the two-total `CapitalAllowanceComponents` (Task 5).
- Produces: `Sa103sBoxKey` gains `"zeroEmissionCarAllowance"` (box 24.1). `Sa103sFigures` gains `zeroEmissionCarAllowance: number`. `Sa103sBoxFigures` gains `box24_1: number | null`.

**The measured coordinates** (verified against printed labels; the same method reproduces box 25's existing 542.1):

```typescript
  // box 24.1 — zero-emission car allowance (SES 2, LEFT column, directly above box 25 in the
  // capital-allowances block): 6 pound cells (£ cell 65.9 excluded, pence 182.2/197.8);
  // measured cell bottom 579.7. Same left-column x-grid as boxes 21/25/28/31.
  //
  // IDENTIFIED BY CROSS-REFERENCE, like box 25. The printed label "24.1 Zero-emission car
  // allowance" sits at baseline 600.0 and its own pre-printed £ and 0 0 marks are on the row
  // at 584.1 — read out of the content stream, not counted. The same read reproduces box 25's
  // 542.1 exactly, which is the corroboration that the method is sound. Beware BOTH neighbours:
  // box 24 is 42pt above on the same x-grid and box 26 is 25pt above in the RIGHT column.
  zeroEmissionCarAllowance: {
    page: 1,
    baselineY: 584.1,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
```

- [ ] **Step 1: Write the failing arithmetic test**

```typescript
  it("subtracts BOTH capital-allowance boxes in box 28", () => {
    // The form prints box 28 = box 21 + box 26 + box 27 minus (boxes 22 to 25.2),
    // and "boxes 22 to 25.2" INCLUDES 24.1. Subtracting only box 25 would
    // over-state profit by the whole zero-emission allowance and still reconcile
    // against box 21.
    const boxes = computeSa103sBoxes({
      turnover: 48_000,
      totalAllowableExpenses: 12_000,
      cisDeducted: 9_600,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 30_000,
    });
    expect(boxes.box21).toBe(36_000);
    expect(boxes.box24_1).toBe(30_000);
    expect(boxes.box25).toBeNull();
    expect(boxes.box28).toBe(6_000);
  });

  it("keeps Aaron's signed-off worked example unchanged", () => {
    // £20,000 car at 120 g/km -> £1,200 in box 25, box 28 £34,800. He confirmed
    // this on 2026-08-18; it must not move when 24.1 arrives.
    const boxes = computeSa103sBoxes({
      turnover: 48_000,
      totalAllowableExpenses: 12_000,
      cisDeducted: 9_600,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 0,
    });
    expect(boxes.box25).toBe(1_200);
    expect(boxes.box24_1).toBeNull();
    expect(boxes.box28).toBe(34_800);
  });
```

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run config/hmrc-boxes.test.ts`

- [ ] **Step 3: Implement**

Add the key, the figure, `box24_1` (null when nil, `roundCostUp` when positive — a cost rounds up), and change:

```typescript
  const netForTax = box21 - (box24_1 ?? 0) - (box25 ?? 0);
```

Add the comb, and add `"zeroEmissionCarAllowance"` to `SA103S_LAYOUT_SIGNED_OFF_BOXES`.

Update the `SA103S_CASH_BASIS_EMPTY_BOXES` doc block: its prose says Aaron's "boxes 23 to 25.2 … stay empty", which textually includes 24.1. Record that 24.1 has now left that prose the way box 25 did, that it was never on the list itself (an unconsidered blank rather than a deliberate one), and that boxes 23, 24, 25.1, 25.2 and 26 remain forbidden.

- [ ] **Step 4: Run the drift test**

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`
Expected: PASS. The existing "comb placements match the template's own cell grid" suite iterates every configured comb, so box 24.1 is checked automatically. Add the cell-count assertion:

```typescript
    expect(SA103S_BOX_COMBS.zeroEmissionCarAllowance.cellXs).toHaveLength(6);
```

- [ ] **Step 5: Rasterise SES 2 and look at it — NOT automatable, do not skip**

Generate a return with a zero-emission allowance and render page index 1 to an image. Confirm by eye that the figure sits in the comb directly beneath the printed label "24.1 Zero-emission car allowance", that box 24's comb above it is empty, and that box 26's comb in the right-hand column is empty. Keep the image — it is the attachment for Draft A.

Expected: the digits share the pre-printed baseline and sit one row below box 24.

- [ ] **Step 6: Commit and open PR 2**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add -A
git commit -m "feat(filing): print the zero-emission car allowance in box 24.1

Aaron, 2026-08-18. Coordinates measured from the template's own cell rectangles
and cross-referenced against the printed label; the same read reproduces box
25's existing 542.1, which is the corroboration.

Box 28 now subtracts BOTH allowance boxes — the form's 'boxes 22 to 25.2'
includes 24.1, and subtracting only box 25 would over-state profit by the whole
allowance while still reconciling against box 21.

The rendered position is OURS, not his: he approved the box, not the placement."
git push -u origin feat/capital-allowance-treatment
```

---

## PR 3 — `feat/vehicle-finance-type`

### Task 7: Capture the finance type

**Files:**
- Modify: `lib/live-questions/types.ts`, `lib/live-questions/questions.ts`
- Test: the live-questions tests

**Interfaces:**
- Produces: `VehicleFinanceType = "outright" | "hire_purchase" | "pcp" | "lease" | "not_sure"`, and the answer `{ questionId: string; kind: "vehicle_finance_type"; vehicleId: string; financeType: VehicleFinanceType }`.

- [ ] **Step 1: Write the failing test**

```typescript
  it("offers all five of Aaron's finance options, including 'not sure'", () => {
    // He rejected "do you own it outright?" as too restrictive: "Hire purchase
    // can qualify for capital allowances even though legal ownership has not yet
    // passed." A yes/no cannot express that, so the question is five-way.
    const q = questionFor("vehicle_finance_type");
    expect(q.options.map((o) => o.value)).toEqual([
      "outright",
      "hire_purchase",
      "pcp",
      "lease",
      "not_sure",
    ]);
  });
```

- [ ] **Step 2: Run and verify failure.** Run: `npx vitest run lib/live-questions`

- [ ] **Step 3: Add the type and the question**

Question copy:

> **How did you pay for the car?**
> - I bought it outright
> - Hire purchase or a finance agreement where I will or may own it at the end
> - Personal Contract Purchase (PCP)
> - A lease or contract hire
> - I'm not sure

Reword the existing cost question for the HP case to ask for the **cash price** — Aaron: "we shouldn't include the finance/interest element as the cost of the car."

- [ ] **Step 4: Run and verify pass.** Run: `npx vitest run lib/live-questions && npm run typecheck`

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions
git commit -m "feat(questions): capture how the car was financed, five ways

Aaron, 2026-08-18, rejecting the fix put to him: 'I wouldn't make do you own it
outright? the test because that would be too restrictive. Hire purchase can
qualify for capital allowances even though legal ownership has not yet passed.'

The cost question now asks for the cash price, since the finance and interest
element is not part of the car's cost."
```

### Task 8: Route each finance type, and hold PCP for review

**Files:**
- Modify: `lib/recompute/capital-allowance.ts`, `lib/recompute/types.ts` (new withheld reason)
- Modify: `lib/recompute/expenses.ts` (lease payments to motor expenses)
- Test: `lib/recompute/capital-allowance.test.ts`, `lib/recompute/expenses.test.ts`

**Interfaces:**
- Consumes: `vehicle_finance_type` (Task 7), the two-total components (Task 5).
- Produces: `VehicleCapitalAllowance`'s withheld `reason` union gains `"capital_allowance_finance_type_for_review"`.

- [ ] **Step 1: Write the failing tests**

```typescript
  it("gives an outright purchase the normal calculation", () => {
    expect(
      computeCapitalAllowances(answersFor({ finance: "outright", co2: 120, costPence: 2_000_000 }), "2025/26")
        .otherPence,
    ).toBe(120_000);
  });

  it("gives qualifying hire purchase an allowance too", () => {
    // Aaron: HP "can also potentially get capital allowances". Refusing it would
    // be the over-restrictive test he rejected.
    expect(
      computeCapitalAllowances(answersFor({ finance: "hire_purchase", co2: 120, costPence: 2_000_000 }), "2025/26")
        .otherPence,
    ).toBe(120_000);
  });

  it("gives a lease NO capital allowance", () => {
    // Aaron: "A straightforward lease/contract hire should not generate a
    // capital allowance on the value of the car." The payments are an expense
    // instead, which is a redirect and not a refusal — see expenses.test.ts.
    const out = computeCapitalAllowances(answersFor({ finance: "lease", co2: 120, costPence: 2_000_000 }), "2025/26");
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle[0].kind).not.toBe("allowed");
  });

  it("HOLDS pcp and not_sure for review rather than deciding", () => {
    // Aaron: "I don't want us automatically treating every agreement the same
    // way based just on the customer calling it PCP. Capture those separately
    // for review." Held is not outstanding — it is answered and deliberately
    // not acted on, and the reason has to say so or staff cannot find them.
    for (const finance of ["pcp", "not_sure"] as const) {
      const out = computeCapitalAllowances(answersFor({ finance, co2: 120, costPence: 2_000_000 }), "2025/26");
      expect(out.otherPence).toBe(0);
      expect(out.perVehicle[0]).toMatchObject({
        kind: "withheld",
        reason: "capital_allowance_finance_type_for_review",
      });
    }
  });
```

- [ ] **Step 2: Run and verify failure.** Run: `npx vitest run lib/recompute`

- [ ] **Step 3: Implement the routing and the new reason**

- [ ] **Step 4: Route lease payments into motor expenses**

Write the test first: a leased car's payments reach the motor-and-fuel expense total rather than vanishing. Dropping the allowance without this silently under-claims.

- [ ] **Step 5: Run, verify pass, commit, open PR 3**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add -A
git commit -m "feat(allowances): route each car finance type, hold PCP for review

Outright and qualifying hire purchase get the allowance; a lease gets none and
its payments go to motor expenses instead, which is a redirect rather than a
refusal — dropping the allowance without it would silently under-claim.

PCP and 'not sure' are HELD under their own reason rather than reusing
inputs_outstanding: they are answered and deliberately not acted on, and Aaron's
condition for lifting the hold is a human judgement."
git push -u origin feat/vehicle-finance-type
```

---

## PR 4 — `fix/second-check-aarons-thresholds`

### Task 9: Aaron's numbers, and the rule he deleted

**Files:**
- Modify: `config/second-check.ts`, `lib/recompute/second-check.ts`
- Test: `config/second-check.test.ts`, `lib/recompute/second-check.test.ts`

**Interfaces:**
- Produces: `SecondCheckThresholds` **loses** `maxSingleCategoryRatio`; `minMaterialsClaimedRatio` becomes `number | null`. `SecondCheckCode` **loses** `"category_share_high"`. `SECOND_CHECK_SIGNED_OFF` becomes `true`.

- [ ] **Step 1: Write the failing tests**

```typescript
  it("carries Aaron's signed-off thresholds and no invented ones", () => {
    // Aaron, 2026-08-18: "a) Total expenses — 30% of turnover. b) Any single
    // expense category — Don't need this one. c) Any single payment/expense —
    // £5,000."
    expect(SECOND_CHECK_THRESHOLDS.maxExpenseRatio).toBe(0.3);
    expect(SECOND_CHECK_THRESHOLDS.maxSingleClaimPence).toBe(500_000);
    expect(SECOND_CHECK_THRESHOLDS).not.toHaveProperty("maxSingleCategoryRatio");
  });

  it("leaves the materials tolerance UNSET, because he was never asked for it", () => {
    // The RULE is his (2026-08-13) but the 0.5 was ours. Opening the gate with
    // an invented tolerance is the exact failure every gate here prevents.
    //
    // The cost is real and is why this is the first question in the reply: the
    // suppressed check is the one that points at money the customer is OWED, so
    // waiting errs against the customer rather than against HMRC.
    expect(SECOND_CHECK_THRESHOLDS.minMaterialsClaimedRatio).toBeNull();
  });

  it("is OPEN — his three decisions are live", () => {
    expect(SECOND_CHECK_SIGNED_OFF).toBe(true);
  });

  it("fires no materials flag while the tolerance is unset", () => {
    const flags = evaluateSecondCheck(resultWithMaterials({ declared: 500_000, claimed: 0 }), claims, {
      ...SECOND_CHECK_THRESHOLDS,
      minMaterialsClaimedRatio: null,
    });
    expect(flags.map((f) => f.code)).not.toContain("materials_claimed_low");
  });

  it("still fires it when a tolerance IS set, so the arithmetic stays asserted", () => {
    const flags = evaluateSecondCheck(resultWithMaterials({ declared: 500_000, claimed: 0 }), claims, {
      ...SECOND_CHECK_THRESHOLDS,
      minMaterialsClaimedRatio: 0.5,
    });
    expect(flags.map((f) => f.code)).toContain("materials_claimed_low");
  });

  it("flags expenses above 30% of turnover, not 60%", () => {
    // A case that passed under the placeholder and fails under his figure.
    const flags = evaluateSecondCheck(resultWith({ box9: 40_000, box20: 16_000 }), claims, SECOND_CHECK_THRESHOLDS);
    expect(flags.map((f) => f.code)).toContain("expense_ratio_high");
  });
```

- [ ] **Step 2: Run and verify failure.** Run: `npx vitest run config/second-check.test.ts lib/recompute/second-check.test.ts`

- [ ] **Step 3: Implement**

Delete `maxSingleCategoryRatio` and the `category_share_high` rule and code. Make `minMaterialsClaimedRatio: number | null` and skip on null. Set `maxExpenseRatio: 0.3`. Flip the gate. Quote in the header:

```
 *  SIGNED OFF 2026-08-18. Aaron: "Let's use the following as internal prompts
 *  for now: a) Total expenses — 30% of turnover. b) Any single expense category
 *  — Don't need this one. c) Any single payment/expense — £5,000. d) If one
 *  fires — yes, ask them to double-check and confirm it. These are review
 *  prompts only, not HMRC limits or an indication that anything below them is
 *  automatically correct."
 *
 *  ⚠️ "REVIEW PROMPTS ONLY, NOT HMRC LIMITS" IS PART OF THE SIGN-OFF, not a
 *  preamble. 30% is not a rule from HMRC and nothing below it is thereby
 *  correct. Customer-facing copy must not imply either.
```

- [ ] **Step 4: Update the capital-allowance caveat in the header**

The header already says no rule here sees a car's allowance. PR 2 makes that sharper — a 100% first-year allowance now reaches box 24.1 and can exceed the whole of box 20. Update the note rather than letting it age.

- [ ] **Step 5: Run, verify pass, commit**

```bash
git add config/second-check.ts lib/recompute/second-check.ts config/second-check.test.ts lib/recompute/second-check.test.ts
git commit -m "fix(second-check): take Aaron's thresholds and open the gate

30% of turnover (half the placeholder he was offered), £5,000 unchanged, and
the per-category rule DELETED from the interface at his request — deleted rather
than sentinelled, so reinstating a rule he declined is a visible type change.

The materials tolerance stays unset: the rule is his but the 0.5 was ours, and
opening the gate on an invented figure is what this gate exists to prevent. That
suppresses a check he asked for, in the direction that costs the customer, so it
is the first question in the reply."
```

### Task 10: Re-confirm instead of block

**Files:**
- Modify: `app/api/dashboard/authorise/route.ts`
- Modify: `lib/recompute/authorisation-store.ts` (snapshot the acknowledged codes)
- Modify: `components/dashboard/AuthorisationFlow.tsx`, `components/dashboard/AuthorisationSummary.tsx`
- Test: `app/api/dashboard/authorise/route.test.ts`

**Interfaces:**
- Consumes: `SecondCheckFlag`, `SecondCheckCode` (Task 9).
- Produces: the POST body accepts `acknowledgedFlagCodes?: readonly SecondCheckCode[]`; `saveAuthorisation` gains `acknowledgedFlagCodes: readonly SecondCheckCode[]`.

- [ ] **Step 1: Write the failing tests**

```typescript
  it("still 409s with the flags when nothing has been acknowledged", () => {
    state.secondCheckFlags = [flag("expense_ratio_high")];
    const res = await post({ /* no acknowledgedFlagCodes */ });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "second_check_flags" });
  });

  it("authorises when the acknowledgement matches the flags now firing", () => {
    state.secondCheckFlags = [flag("expense_ratio_high")];
    const res = await post({ acknowledgedFlagCodes: ["expense_ratio_high"] });
    expect(res.status).toBe(200);
  });

  it("REFUSES an acknowledgement that does not match the current flags", () => {
    // The bypass this guard exists for. A bare reconfirmed:true, or a stale set
    // from a previous screen, would let a direct POST commit figures the
    // customer never saw flagged — and Aaron's ruling is that they double-check
    // and confirm, which is worthless if the confirmation is not about THESE
    // figures.
    state.secondCheckFlags = [flag("expense_ratio_high"), flag("single_claim_large")];
    const res = await post({ acknowledgedFlagCodes: ["expense_ratio_high"] });
    expect(res.status).toBe(409);
  });

  it("records what was acknowledged on the authorisation row", () => {
    // A re-confirmation is evidence a specific warning was shown and accepted.
    // Unrecorded, it is not evidence of anything.
    state.secondCheckFlags = [flag("single_claim_large")];
    await post({ acknowledgedFlagCodes: ["single_claim_large"] });
    expect(state.saved?.acknowledgedFlagCodes).toEqual(["single_claim_large"]);
  });
```

- [ ] **Step 2: Run and verify failure.** Run: `npx vitest run app/api/dashboard/authorise`

- [ ] **Step 3: Implement**

Compare as sets, not arrays — order must not decide whether a tax return may be filed.

```typescript
  const flags = runSecondCheck(outcome.result, applied.confirmed);
  // Aaron, 2026-08-18: "If one fires — yes, ask them to double-check and confirm
  // it." So a flag is a re-confirmation step, not a wall (his option (a), not
  // (b) halt-for-a-human).
  //
  // VALIDATED AGAINST THE FLAGS RECOMPUTED ON THIS REQUEST, never trusted from
  // the body. A bare boolean would make the whole check bypassable by a direct
  // POST, and a stale set would confirm figures other than the ones being
  // committed.
  if (flags.length > 0 && !sameCodes(flags, body.acknowledgedFlagCodes)) {
    return NextResponse.json({ error: "second_check_flags", flags }, { status: 409 });
  }
```

- [ ] **Step 4: Keep the whole-return approval visible**

Add to `AuthorisationSummary` and assert it:

```typescript
  it("says they are approving the WHOLE return, not only what we flagged", () => {
    // Aaron has made this point twice — 2026-08-13 and again 2026-08-18: "so
    // long as that doesn't then imply the rest of the information doesn't need
    // their approval". It is the thing he cares most about here, and it is
    // exactly the framing that erodes as screens get tightened.
    expect(html).toMatch(/whole return/i);
  });
```

- [ ] **Step 5: Note the billing consequence in the route comment**

A flagged case previously could not authorise and therefore could not be charged; it now can. State it where `chargeFilingFee` is called so nobody discovers it later.

- [ ] **Step 6: Run, verify, commit, open PR 4**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add -A
git commit -m "fix(authorise): a second-check flag asks for re-confirmation, not a wall

Aaron, 2026-08-18: 'If one fires — yes, ask them to double-check and confirm
it.' That is option (a), so the hard 409 becomes a re-confirmation.

The acknowledgement names the flag codes and is checked against the flags
recomputed on the request, never trusted from the body — a bare boolean would
make the check bypassable by a direct POST. The codes are snapshotted onto the
append-only authorisation row, because an unrecorded confirmation is not
evidence.

Note the consequence: a flagged case can now reach a charge, since billing
fires at authorisation."
git push -u origin fix/second-check-aarons-thresholds
```

---

## PR 5 — `feat/disposal-other-business-income`

### Task 11: Disposal proceeds to box 10

**Files:**
- Modify: `config/disposal.ts`, `config/disposal.test.ts`
- Modify: `config/hmrc-boxes.ts` (`Sa103sBoxKey`, `Sa103sFigures`, `computeSa103sBoxes`, `SA103S_BOX_MAP`)
- Modify: `config/hmrc-pdf-layout.ts` (`SA103S_BOX_COMBS`, `SA103S_LAYOUT_SIGNED_OFF_BOXES`)
- Modify: `lib/recompute/recompute.ts` (move the addition off turnover)
- Test: `config/hmrc-boxes.test.ts`, `lib/recompute/recompute.test.ts`, `lib/filing/sa103s-pdf.test.ts`

**Interfaces:**
- Produces: `Sa103sBoxKey` gains `"otherBusinessIncome"` (box 10); `Sa103sFigures` gains `otherBusinessIncome: number`; `Sa103sBoxFigures` gains `box10: number | null`. `disposalProceedsToInclude` keeps its signature.

**The formula change that makes this more than a new cell.** The form prints:

> **21** Net profit – if your business income is more than your expenses (if **box 9 + box 10 minus box 20** is positive)

`computeSa103sBoxes` currently has `box21 = box9 - box20`. Leaving that alone while filling box 10 understates profit by exactly the proceeds.

- [ ] **Step 1: Write the failing tests**

```typescript
  it("includes box 10 in net profit, as the form's own formula does", () => {
    // The form: box 21 = box 9 + box 10 minus box 20. Filling box 10 without
    // this understates profit by exactly the proceeds.
    const boxes = computeSa103sBoxes({
      turnover: 48_000,
      otherBusinessIncome: 2_000,
      totalAllowableExpenses: 12_000,
      cisDeducted: 9_600,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
    });
    expect(boxes.box10).toBe(2_000);
    expect(boxes.box21).toBe(38_000);
    expect(boxes.box28).toBe(38_000);
  });

  it("leaves box 10 blank rather than printing a 0", () => {
    const boxes = computeSa103sBoxes({ turnover: 48_000, otherBusinessIncome: 0, /* … */ });
    expect(boxes.box10).toBeNull();
    expect(boxes.box21).toBe(36_000);
  });

  it("rounds box 10 DOWN, because it is income", () => {
    // roundIncomeDown, like box 9 — the taxpayer's favour, and the rule printed
    // on the form.
    const boxes = computeSa103sBoxes({ turnover: 48_000, otherBusinessIncome: 2_000.9, /* … */ });
    expect(boxes.box10).toBe(2_000);
  });

  it("keeps disposal proceeds OUT of turnover", () => {
    // Aaron, 2026-08-18: "Don't add it to the CIS sales/turnover figure."
    const out = recompute(inputWithDisposal({ turnover: 48_000, proceeds: 2_000 }));
    expect(out.result.boxes.box9).toBe(48_000);
    expect(out.result.boxes.box10).toBe(2_000);
  });
```

- [ ] **Step 2: Run and verify failure.** Run: `npx vitest run config/hmrc-boxes.test.ts lib/recompute`

- [ ] **Step 3: Implement**

Add the comb (measured, cross-referenced against the printed label "10 Any other business income not included in box 9" at baseline ~351, whose own `£` and `0 0` marks sit on the 335.0 row):

```typescript
  // box 10 — any other business income not included in box 9 (SES 1, RIGHT column, in the
  // "Business income" block beside box 9): 5 pound cells (£ cell 324.8 excluded, pence
  // 425.4/441); measured cell bottom 330.6. FIVE cells, not six — do not assume it matches
  // the boxes below it.
  //
  // IDENTIFIED BY CROSS-REFERENCE. The printed label "10 Any other business income not
  // included in box 9" sits at baseline ~351.5 and this row carries its own pre-printed £ and
  // 0 0. THE NEIGHBOUR THAT MATTERS is box 10.1 (trading income allowance) one row below at
  // 295.8 with only FOUR pound cells — and 10.1 changes box 28's formula, so a figure landing
  // there would silently rewrite the sum.
  otherBusinessIncome: {
    page: 0,
    baselineY: 335.0,
    cellXs: [340.4, 356, 371.6, 387.2, 402.8],
  },
```

Change `box21`:

```typescript
  const box10 = figures.otherBusinessIncome > 0 ? roundIncomeDown(figures.otherBusinessIncome) : null;
  // The form's own formula, printed on the page: box 21 = box 9 + box 10 − box 20.
  const box21 = box9 + (box10 ?? 0) - box20;
```

Flip `DISPOSAL_BOX_SIGNED_OFF` to `true`, quote him in the header, invert the assertion in `config/disposal.test.ts`, and point `disposalProceedsToInclude` at box 10.

- [ ] **Step 4: Record the box 10.1 branch we do not implement**

Add to `computeSa103sBoxes`:

```typescript
  // BOX 10.1 IS NOT WRITTEN BY ANYTHING HERE, and the form gives box 28 a second
  // formula when it is completed: "Or if you've completed box 10.1 (box 21 + box
  // 26 + box 27 minus box 10.1)". The trading income allowance is an alternative
  // to deducting expenses, so it cannot coexist with a box 20 figure. We never
  // populate it — but a customer filling it in by hand on a printed return would
  // put box 28 on the other formula, which is why the branch is named here
  // rather than left as an unexplained absence.
```

- [ ] **Step 5: Rasterise SES 1 and check box 10 by eye — do not skip**

Confirm the figure sits beneath "10 Any other business income not included in box 9", and that box 10.1's comb below it is empty. Keep the image for Draft B.

- [ ] **Step 6: Run, verify, commit, open PR 5**

```bash
npm test && npm run typecheck && npm run lint && npm run build
git add -A
git commit -m "feat(disposal): put sale proceeds in box 10, not turnover

Aaron, 2026-08-18: 'Put the proceeds into other business income rather than
turnover. Keep it separate from the normal CIS turnover figure.'

Box 21 changes with it — the form prints box 21 = box 9 + box 10 minus box 20,
so filling box 10 without changing the formula would understate profit by
exactly the proceeds.

THE BOX CHOICE IS OURS. SA103S carries box 10 and box 30, both labelled 'any
other business income'; his wording fits box 10 but does not exclude box 30, and
the two reach taxable profit by different routes while producing the same tax.
The reply says so and asks him to correct it."
git push -u origin feat/disposal-other-business-income
```

---

## Task 12: The two reply emails

**Files:** none in the repo — Gmail drafts via `mcp__claude_ai_Gmail__create_draft`.

Both are **drafts, not sends**, on the existing threads so his inline answers stay attached.

- [ ] **Step 1: Draft A — reply on thread `1a00fdc4b01e4df3` (box 25)**

Thanks him for the box 25 confirmation. Reports the three changes built from it. States plainly that box 24.1's position on the form is ours and not something he has seen, with the rasterised SES 2 image. One numbered question: does holding PCP for review mean a person reads the agreement, or would a further set of questions satisfy him — because that decides whether it scales.

- [ ] **Step 2: Draft B — reply on thread `1a000c4e77524c49` (the five)**

Confirms what is now live from each answer. Three numbered questions, in this order:

1. **The materials tolerance.** His rule, our number, currently suppressed — so a check he asked for is not firing, in the direction that costs the customer. Leads because it is the only one where waiting has a price.
2. **Box 10 or box 30**, quoting both printed labels, stating we have built box 10 and asking him to correct it.
3. Anything from Draft A not already covered — kept in one place, never both.

The turn-away price is **not** in either draft; it is Rich's call.

- [ ] **Step 3: Verify both exist as drafts and nothing was sent**

Run `mcp__claude_ai_Gmail__list_drafts` and confirm two drafts, both on the right threads.

---

## Self-Review

**Spec coverage:** hint rewrites → Task 1. Turn-away copy and build priority → Task 2. Box 24.1 → Tasks 3, 5, 6. Used-EV main pool → Tasks 3, 5. New/unused question → Task 4. Finance type and PCP hold → Tasks 7, 8. Second-check thresholds → Task 9. Re-confirm not block → Task 10. Disposal to box 10 → Task 11. Emails → Task 12. Turnaround time, turn-away price, `TR2_HINTS_SIGNED_OFF`, motor-spend gate, 2026/27 rates → all listed out of scope in the spec, no task, correct.

**Type consistency:** `zeroEmissionCarAllowance` is the box key in Tasks 6 and 11 and the comb key in Task 6. `otherBusinessIncome` likewise in Task 11. `zeroEmissionPence`/`otherPence` are introduced in Task 5 and consumed in Task 6. `AllowanceTreatment` is defined in Task 3 and consumed in Tasks 5 and 8. `mainRate` replaces `lowEmission` in Task 3 only. `acknowledgedFlagCodes` is the same name in the route, the store and the tests in Task 10.

**Known ordering constraint:** Task 6 and Task 11 both edit `computeSa103sBoxes` and `SA103S_BOX_COMBS`. PR 5 rebases on PR 2 — the `Sa103sFigures` literal in every test gains a field in each, so running them out of order produces conflicts in the test fixtures rather than in logic.
