# Car Capital Allowances Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a subcontractor on ACTUAL COSTS the capital allowance on their car, in SA103S box 25, and fix the box-28 shortcut that populating box 25 breaks.

**Architecture:** A new regulated config module holds the CO2-banded rates keyed by tax year behind a per-year sign-off list. A new pure module in `lib/recompute/` turns three new per-vehicle answers into an allowance. The result hangs off `RecomputeResult` — never off `ExpenseComponents`, because a capital allowance is not a box-20 expense. `computeSa103sBoxes` gains box 25 and implements the form's real box-28 sum.

**Tech Stack:** TypeScript (strict), Vitest, Next 16 App Router, Supabase (service-role only), LibPDF via `@libpdf/core`.

**Spec:** `docs/superpowers/specs/2026-08-14-car-capital-allowances-design.md` — read it first. Sections 3.1, 3.3 and 5 carry reasoning this plan assumes.

## Global Constraints

- **British English** in all prose, comments, commit messages and our own identifiers (`categorise`, `apportionment`, `behaviour`, `licence` as noun). Never respell an external identifier.
- **Conventional Commits.** Never commit on `develop` or `main` — a PreToolUse hook blocks it.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **Never invent a tax figure.** Every number in this plan traces to Aaron's 2026-08-10 confirmation, quoted in the spec §2.
- **Money is `Pence`** (`import type { Pence } from "@/lib/statement-parse/money"`), an integer. `computeSa103sBoxes` is the one place pence become pounds.
- **`lib/filing/` and `lib/recompute/` are pure** — no `Date.now()`, no network, no clock. Same input, same bytes.
- **Withholding is not a nil claim.** A component we hold no signed-off figure for returns `null` and names itself; returning `0` asserts the claim is nil, which is a different and wrong statement.
- **`npm ci` in the worktree before `npm run build`** — Turbopack will not resolve from the parent checkout.

---

### Task 1: The regulated figures

**Files:**
- Create: `config/capital-allowances.ts`
- Test: `config/capital-allowances.test.ts`

**Interfaces:**
- Consumes: `Pence` from `@/lib/statement-parse/money`; `canonicalTaxYear` from `@/config/live-questions`.
- Produces: `Co2Band`, `CapitalAllowanceRates`, `co2Band(gramsPerKm): Co2Band | null`, `capitalAllowanceRateFor(band, taxYear): number | null`, `capitalAllowanceRatesSignedOff(taxYear): boolean`, `capitalAllowancePence(costPence, gramsPerKm, privateUsePercent, taxYear): Pence | null`.

- [ ] **Step 1: Write the failing test**

```ts
// config/capital-allowances.test.ts
import { describe, expect, it } from "vitest";
import {
  capitalAllowancePence,
  capitalAllowanceRateFor,
  capitalAllowanceRatesSignedOff,
  co2Band,
} from "./capital-allowances";

describe("co2Band — the boundaries are where a mix-up costs 3x", () => {
  it("bands 0 g/km as zero-emission", () => {
    expect(co2Band(0)).toBe("zero_emission");
  });

  it("bands 1 and 50 g/km as low-emission (main rate)", () => {
    expect(co2Band(1)).toBe("low_emission");
    expect(co2Band(50)).toBe("low_emission");
  });

  it("bands 51 g/km as high-emission (special rate)", () => {
    expect(co2Band(51)).toBe("high_emission");
  });

  it("refuses an unusable figure rather than banding it", () => {
    expect(co2Band(-1)).toBeNull();
    expect(co2Band(Number.NaN)).toBeNull();
  });
});

describe("capitalAllowanceRateFor — Aaron's rates, 2026-08-10", () => {
  it("gives 100% for a fully electric car", () => {
    expect(capitalAllowanceRateFor("zero_emission", "2025/26")).toBe(1);
  });

  it("gives the 18% main rate for 1-50 g/km in 2025/26", () => {
    expect(capitalAllowanceRateFor("low_emission", "2025/26")).toBe(0.18);
  });

  it("gives the 6% special rate above 50 g/km", () => {
    expect(capitalAllowanceRateFor("high_emission", "2025/26")).toBe(0.06);
  });

  // THE WHOLE POINT OF THE YEAR KEY. gov.uk now shows 14% as the main rate
  // because it changed on 6 April 2026, while a 2025/26 return needs 18%.
  it("holds NO figures for 2026/27, so 14% can never be applied by accident", () => {
    expect(capitalAllowanceRateFor("low_emission", "2026/27")).toBeNull();
  });

  it("accepts the dashed form-year notation as well as the slashed one", () => {
    expect(capitalAllowanceRateFor("low_emission", "2025-26")).toBe(0.18);
  });
});

describe("capitalAllowancePence — the gated door", () => {
  it("restricts the allowance by private use", () => {
    // £20,000 car, 6% special rate = £1,200; 25% private use leaves £900.
    expect(capitalAllowancePence(2_000_000, 120, 25, "2025/26")).toBe(90_000);
  });

  it("claims the whole 100% FYA on an electric car with no private use", () => {
    expect(capitalAllowancePence(3_000_000, 0, 0, "2025/26")).toBe(3_000_000);
  });

  it("returns 0 for wholly private use — a real nil, not a withholding", () => {
    expect(capitalAllowancePence(2_000_000, 120, 100, "2025/26")).toBe(0);
  });

  it("WITHHOLDS for a year we hold no signed-off rates for", () => {
    expect(capitalAllowancePence(2_000_000, 120, 0, "2024/25")).toBeNull();
  });

  it("withholds on an unusable CO2 figure rather than guessing a band", () => {
    expect(capitalAllowancePence(2_000_000, -1, 0, "2025/26")).toBeNull();
  });

  it("withholds on an out-of-range private-use share", () => {
    expect(capitalAllowancePence(2_000_000, 120, 101, "2025/26")).toBeNull();
  });
});

describe("the sign-off is per year, never global", () => {
  it("has 2025/26 signed off and nothing else", () => {
    expect(capitalAllowanceRatesSignedOff("2025/26")).toBe(true);
    expect(capitalAllowanceRatesSignedOff("2026/27")).toBe(false);
    expect(capitalAllowanceRatesSignedOff("2024/25")).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/capital-allowances.test.ts`
Expected: FAIL — "Failed to resolve import ./capital-allowances".

- [ ] **Step 3: Write the implementation**

```ts
// config/capital-allowances.ts
/**
 * ============================================================================
 *  CAPITAL ALLOWANCES ON A CAR — REGULATED FIGURES AND PER-YEAR SIGN-OFF
 * ============================================================================
 *
 *  THE ONLY CAPITAL-ALLOWANCE CASE THE CASH BASIS LEAVES ALIVE. Aaron ruled on
 *  7 August 2026 that every subbie is on the cash basis, which makes tools,
 *  plant and equipment ordinary expenses in the year they are paid — no
 *  threshold, no AIA, no floor cap. A CAR is the exception, because a car
 *  cannot be expensed under the cash basis at all.
 *
 *  Aaron, 7 Aug 2026 22:52: "if they're on actual costs the capital allowances
 *  on the car itself go in box 25 (not box 23 — cars don't qualify for AIA)."
 *
 *  Rates confirmed 2026-08-10 ("3. All rates agreed"), for a car bought from
 *  April 2021:
 *    - 0 g/km, fully electric — 100% first-year allowance
 *    - 1 to 50 g/km          — main-rate writing-down allowance
 *    - over 50 g/km          — special-rate writing-down allowance, 6%
 *
 *  ⚠️ THE YEAR KEY IS THE WHOLE POINT OF THIS SHAPE, exactly as it is for
 *  MILEAGE_RATE_TIERS_BY_TAX_YEAR. The main rate is 18% for 2025/26 and drops
 *  to 14% from 6 April 2026 for Income Tax. Quibo files 2025/26 returns DURING
 *  2026/27, so gov.uk's live page now displays 14% — and a flat, year-blind
 *  constant would invite a well-intentioned "correction" to 14% that is wrong
 *  on every return we actually produce, with nothing in the code or the tests
 *  to resist it. Requiring the year at the call site is the defence.
 *
 *  2026/27's figures are DELIBERATELY ABSENT rather than present-but-unsigned.
 *  We do not file that year, and an unconfirmed figure sitting in the table is
 *  a figure someone can switch on. The change is documented here in prose,
 *  where it warns without arming.
 *
 *  ⚠️ THE POOL RULE, RECORDED BEFORE IT IS BUILT. A writing-down allowance is a
 *  percentage of the WRITTEN-DOWN VALUE of the pool, not of the purchase price,
 *  and a car with private use sits in its own single-asset pool. The pool is
 *  reduced by the FULL allowance while only the business share is CLAIMED.
 *  Today we compute first-year acquisitions only, where the balance IS the
 *  cost, so the distinction does not yet bite. It is written here because the
 *  obvious later implementation — reducing the pool by the restricted amount —
 *  inflates every subsequent year's allowance, and would reconcile perfectly.
 */
import { canonicalTaxYear } from "@/config/live-questions";
import type { Pence } from "@/lib/statement-parse/money";

/** Which CO2 band a car falls in. Decides the rate, and nothing else. */
export type Co2Band = "zero_emission" | "low_emission" | "high_emission";

export interface CapitalAllowanceRates {
  /** 0 g/km — a 100% first-year allowance, so the whole cost in year one. */
  zeroEmission: number;
  /** 1–50 g/km — the MAIN-rate WDA. 18% for 2025/26; 14% from 6 April 2026. */
  lowEmission: number;
  /** over 50 g/km — the SPECIAL-rate WDA. */
  highEmission: number;
}

/**
 * The confirmed rates, BY TAX YEAR. See the header for why the key is not
 * optional and why 2026/27 is absent rather than present-and-unsigned.
 */
export const CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR: Readonly<
  Record<string, CapitalAllowanceRates>
> = {
  "2025/26": { zeroEmission: 1, lowEmission: 0.18, highEmission: 0.06 },
};

/**
 * The tax years whose capital-allowance rates Aaron has confirmed.
 *
 * SIGN-OFF IS PER YEAR, NEVER GLOBAL — the same discipline as
 * MILEAGE_RATES_SIGNED_OFF_TAX_YEARS. His 2026-08-10 reply ("3. All rates
 * agreed") was about 2025/26 and says nothing about any other year, so adding
 * a year here requires its own reply from him, not an inference from this one.
 */
export const CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS: readonly string[] = [
  "2025/26",
];

/**
 * The band for a CO2 figure, or null when the figure is unusable.
 *
 * Null rather than a fallback band: every band yields a claimable amount, so
 * guessing one for a negative or non-finite input would put a figure on a
 * return that nobody supplied. The 1–50 boundary is exact — 50 is main rate,
 * 51 is special rate, and confusing them costs three times the allowance.
 */
export function co2Band(gramsPerKm: number): Co2Band | null {
  if (!Number.isFinite(gramsPerKm) || gramsPerKm < 0) return null;
  if (gramsPerKm === 0) return "zero_emission";
  return gramsPerKm <= 50 ? "low_emission" : "high_emission";
}

/**
 * The rate for a band in a year, INDEPENDENT of the sign-off gate.
 *
 * Split from `capitalAllowancePence` so the arithmetic can be asserted
 * unconditionally while a year's gate is shut — see
 * config/expense-categories.test.ts on why an `if (FLAG) { expect(...) }` guard
 * asserts nothing for its whole useful life. Not for direct use by callers.
 */
export function capitalAllowanceRateFor(
  band: Co2Band,
  taxYear: string,
): number | null {
  const rates = CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR[canonicalTaxYear(taxYear)];
  if (rates === undefined) return null;
  if (band === "zero_emission") return rates.zeroEmission;
  return band === "low_emission" ? rates.lowEmission : rates.highEmission;
}

/** Whether Aaron has confirmed the capital-allowance rates for `taxYear`. */
export function capitalAllowanceRatesSignedOff(taxYear: string): boolean {
  return CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS.includes(
    canonicalTaxYear(taxYear),
  );
}

/**
 * The allowance claimable on a car, or `null` when no claim may be made.
 *
 * THE ONE DOOR an amount leaves by, the same role `mileageClaimPence` plays for
 * mileage: the per-year sign-off is checked HERE so re-opening a year can never
 * leave one surface claiming while another withholds.
 *
 * Null is NOT zero. Zero is a real answer — a wholly private car earns no
 * allowance, and that is a decided nil. Null says we are declining to place a
 * figure at all.
 *
 * FIRST-YEAR ACQUISITIONS ONLY is enforced by the CALLER, not here: this
 * function is given a cost, and in the year of acquisition the pool balance IS
 * the cost. See lib/recompute/capital-allowance.ts.
 */
export function capitalAllowancePence(
  costPence: Pence,
  gramsPerKm: number,
  privateUsePercent: number,
  taxYear: string,
): Pence | null {
  if (!capitalAllowanceRatesSignedOff(taxYear)) return null;
  if (!Number.isInteger(costPence) || costPence < 0) return null;
  if (
    !Number.isFinite(privateUsePercent) ||
    privateUsePercent < 0 ||
    privateUsePercent > 100
  ) {
    return null;
  }

  const band = co2Band(gramsPerKm);
  if (band === null) return null;

  const rate = capitalAllowanceRateFor(band, taxYear);
  if (rate === null) return null;

  // The FULL allowance reduces the pool; only the BUSINESS share is claimed.
  // Only the claimed half is returned today — see the header on why the
  // distinction is recorded before the pool exists.
  const full = Math.round(costPence * rate);
  return Math.round((full * (100 - privateUsePercent)) / 100);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run config/capital-allowances.test.ts`
Expected: PASS, all cases.

- [ ] **Step 5: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: both clean.

- [ ] **Step 6: Commit**

```bash
git add config/capital-allowances.ts config/capital-allowances.test.ts
git commit -m "feat(config): add Aaron's car capital-allowance rates, keyed by tax year"
```

---

### Task 2: Split `VehicleKind` into car, van and motorcycle

**Files:**
- Modify: `lib/live-questions/method-lock.ts` (the `VehicleKind` union, `DEFAULT_VEHICLE_KIND`, `isVehicleKind`)
- Create: `supabase/migrations/20260814120000_vehicle_kind_car_van_split.sql`
- Modify: `app/api/dashboard/answers/route.ts` (roster validation — no logic change, but re-read the `isVehicleKind` call site)
- Modify: `components/dashboard/QuestionRunner.tsx` (the roster's kind options)
- Test: `lib/live-questions/method-lock.test.ts`, `lib/recompute/expenses.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `type VehicleKind = "car" | "van" | "motorcycle"`; `isVehicleKind` narrowing to it. `DEFAULT_VEHICLE_KIND` is **removed**.

**Why:** `car_van` is right for mileage (HMRC's 45p/25p covers both identically) and exactly wrong here — under the cash basis a van's purchase is an ordinary expense, a car's cannot be expensed at all. That distinction *is* this feature. Splitting at the roster means one field answers both questions and they can never contradict; a separate "is it a car?" question would create two overlapping facts about one vehicle, the divergence `effectiveCategory` exists to end.

**Zero rows, verified:** `public.vehicles` held **0 rows on quibo-test and 0 on quibo-live** on 2026-08-14, so there is no backfill. Re-verify before writing the migration — do not take this plan's word for it.

- [ ] **Step 1: Re-verify the row count is still zero**

Run, via the `supabase` MCP (test) and `supabase-live` MCP (live, read-only):

```sql
select count(*) as vehicles from public.vehicles;
```

Expected: `0` on both. **If either is non-zero, STOP** and report — a populated table needs a backfill decision (which existing rows are cars and which are vans is not knowable from the label), and that decision is Aaron's, not the implementer's.

- [ ] **Step 2: Write the failing test**

```ts
// lib/live-questions/method-lock.test.ts — add to the existing file
describe("VehicleKind — car and van are separate, and that is load-bearing", () => {
  it("accepts car, van and motorcycle", () => {
    expect(isVehicleKind("car")).toBe(true);
    expect(isVehicleKind("van")).toBe(true);
    expect(isVehicleKind("motorcycle")).toBe(true);
  });

  // The old fused value must not survive as a silent third state: a `car_van`
  // row reaching the allowance code could not be told apart from a car, and a
  // van has no capital allowance under the cash basis.
  it("rejects the old fused car_van value", () => {
    expect(isVehicleKind("car_van")).toBe(false);
  });

  it("rejects anything else", () => {
    expect(isVehicleKind("lorry")).toBe(false);
    expect(isVehicleKind(undefined)).toBe(false);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/method-lock.test.ts`
Expected: FAIL — `isVehicleKind("car")` returns `false`, and `isVehicleKind("car_van")` returns `true`.

- [ ] **Step 4: Change the union**

In `lib/live-questions/method-lock.ts`, replace the `VehicleKind` type, its doc block, `DEFAULT_VEHICLE_KIND` and `isVehicleKind`:

```ts
/**
 * What kind of vehicle this is. TWO rules depend on it, and they need
 * DIFFERENT cuts of the same question — which is why this union has three
 * members rather than two.
 *
 * MILEAGE cares about car-vs-motorcycle. HMRC's approved rates are 45p/25p for
 * cars AND VANS alike, but 24p for motorcycles, and
 * MILEAGE_RATE_TIERS_BY_TAX_YEAR holds the car-and-van table only. Applying it
 * to a motorcycle claims nearly double the approved rate on a figure the subbie
 * signs. Aaron ruled out building the motorcycle rate on 2026-08-10 ("extremely
 * rare… I don't think it's worth the build"), so a motorcycle is asked about
 * and routed to a human rather than to a rate we do not hold.
 *
 * CAPITAL ALLOWANCES care about car-vs-van, and this is why `car_van` had to be
 * split. Under the cash basis a VAN's purchase is an ordinary expense in the
 * year it is paid; a CAR cannot be expensed at all and earns a capital
 * allowance in box 25 instead (Aaron, 7 Aug 2026). Fusing the two would make a
 * van's cost eligible for an allowance it must never receive, and a car's cost
 * an ordinary expense it must never be — both wrong, in opposite directions,
 * and both reconciling perfectly against every other box.
 *
 * There is deliberately NO DEFAULT. `vehicles` was empty in every environment
 * when this split landed, so no row needed one, and a default here is precisely
 * how a car would silently become a van and lose its whole allowance. The
 * answers route refuses a roster entry without an explicit kind (a 400).
 */
export type VehicleKind = "car" | "van" | "motorcycle";

/** Narrow an untrusted string to a `VehicleKind`. */
export function isVehicleKind(value: unknown): value is VehicleKind {
  return value === "car" || value === "van" || value === "motorcycle";
}
```

Delete `DEFAULT_VEHICLE_KIND` entirely and fix every import the compiler flags.

- [ ] **Step 5: Fix the motorcycle checks that read the old value**

`lib/recompute/expenses.ts` already filters on `v.kind === "motorcycle"`, which is unchanged by the split. Search for any remaining `car_van` literal and replace it:

Run: `rtk proxy grep -rn "car_van" config lib components app supabase`
Expected after fixing: only the migration file (which names the old value in its `check` rewrite and its comment).

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run lib/live-questions lib/recompute`
Expected: PASS. Update any fixture using `"car_van"` to `"van"` where it is a mileage fixture (mileage treats car and van identically, so `"van"` preserves the original intent) and to `"car"` only where the test is about a car.

- [ ] **Step 7: Write the migration**

```sql
-- supabase/migrations/20260814120000_vehicle_kind_car_van_split.sql
-- Split vehicles.kind: car_van becomes car | van.
--
-- WHY THE FUSED VALUE HAD TO GO. 20260813100000 added `kind` for ONE reason —
-- HMRC's mileage rates are 45p/25p for cars and vans but 24p for motorcycles —
-- and for that reason `car_van` is exactly right, because the two share a rate.
--
-- Capital allowances need the opposite cut. Under Aaron's cash basis (7 Aug
-- 2026) a VAN's purchase is an ordinary expense in the year it is paid, while a
-- CAR cannot be expensed at all and earns a capital allowance in box 25
-- instead. A fused value cannot answer that: it would either grant a van an
-- allowance it must never receive, or deny a car one it is entitled to. Both
-- are wrong figures on a return the subbie signs, and both reconcile perfectly
-- against every other box.
--
-- NO BACKFILL, AND THAT IS CHECKED RATHER THAN ASSUMED. public.vehicles held 0
-- rows on quibo-test and 0 rows on quibo-live on 2026-08-14 — the same check
-- 20260812130100 ran before it made vehicle_id NOT NULL from the outset. So
-- there is no ambiguous `car_van` row to reclassify, which matters because
-- NOTHING could reclassify one correctly: the label is the customer's own words
-- ("White Transit"), and guessing from it is how a car silently becomes a van.
--
-- THE DEFAULT IS DROPPED, not re-pointed. 20260813100000 could safely default
-- to 'car_van' because every existing row predated the question and the default
-- recorded what was already assumed. There is no such safe value here: 'van'
-- would silently strip a car's allowance and 'car' would invent one for a van.
-- New rows always carry an explicit kind — the answers route refuses a roster
-- entry without one (a 400) rather than defaulting.

alter table public.vehicles
  alter column kind drop default;

alter table public.vehicles
  drop constraint if exists vehicles_kind_check;

alter table public.vehicles
  add constraint vehicles_kind_check check (kind in ('car', 'van', 'motorcycle'));

comment on column public.vehicles.kind is
  'car | van | motorcycle. Two rules read it: HMRC''s 45p/25p mileage table may be applied to a car or van but never a motorcycle (24p, which we do not compute); and under the cash basis only a CAR earns a capital allowance in box 25, a van''s purchase being an ordinary expense.';
```

- [ ] **Step 8: Verify the migration version prefix is unused**

Run: `ls supabase/migrations | rtk proxy grep 20260814`
Expected: only the new file. A duplicate 14-digit prefix breaks `db push` at deploy time with an error naming the history table — see `.claude/rules/migrations.md`.

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS.

- [ ] **Step 9: Update the roster UI options**

In `components/dashboard/QuestionRunner.tsx`, find the `vehicle_roster` branch's kind selector and replace the two options with three. Keep the customer-facing wording plain — this is the only place the distinction is explained to them:

```tsx
{[
  { value: "car" as const, label: "Car" },
  { value: "van" as const, label: "Van or pickup" },
  { value: "motorcycle" as const, label: "Motorcycle" },
].map((option) => (
  // ...existing radio markup, with option.value / option.label
))}
```

Nothing is pre-selected — the route refuses an entry with no kind, and pre-selecting is how a car becomes a van.

- [ ] **Step 10: Run the full suite**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all green.

- [ ] **Step 11: Commit**

```bash
git add lib/live-questions/method-lock.ts lib/live-questions/method-lock.test.ts \
  supabase/migrations/20260814120000_vehicle_kind_car_van_split.sql \
  components/dashboard/QuestionRunner.tsx
git add -u
git commit -m "feat(vehicles): split car from van, because only a car earns a capital allowance"
```

---

### Task 3: The three new questions

**Files:**
- Modify: `lib/live-questions/types.ts` (`QuestionKind`, `Question`, `Answer`)
- Modify: `lib/live-questions/questions.ts` (`buildQuestions`)
- Modify: `app/api/dashboard/answers/route.ts` (validation + the per-vehicle id list)
- Test: `lib/live-questions/questions.test.ts`, `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `vehiclesOnMethod` from `./method-lock`; `questionId` from `./types`.
- Produces: three `Question` members and three `Answer` members, keyed by `vehicleId`:
  - `vehicle_private_use` → `{ questionId, kind, vehicleId, privateUsePercent: number }`
  - `vehicle_acquisition` → `{ questionId, kind, vehicleId, acquiredInTaxYear: boolean, costPence: Pence | null }`
  - `vehicle_co2` → `{ questionId, kind, vehicleId, co2GramsPerKm: number }`

- [ ] **Step 1: Write the failing test**

```ts
// lib/live-questions/questions.test.ts — add to the existing file.
// Reuse the file's existing helpers for building proposals/answers; the
// fixtures below name only what this behaviour depends on.

describe("capital-allowance questions — actuals only, cars only", () => {
  it("asks private use for every ACTUALS vehicle", () => {
    const qs = buildQuestions(
      [motorProposal("shell")],
      [rosterAnswer([{ id: "v1", label: "Astra", kind: "car" }]),
       methodAnswer("v1", "actuals")],
    );
    expect(qs.map((q) => q.id)).toContain(questionId("vehicle_private_use", "v1"));
  });

  // Aaron: "If mileage claimed then no capital allowances anyway." Enforced by
  // the question set, not by a later filter.
  it("asks NOTHING capital-allowance-shaped for a mileage vehicle", () => {
    const qs = buildQuestions(
      [motorProposal("shell")],
      [rosterAnswer([{ id: "v1", label: "Astra", kind: "car" }]),
       methodAnswer("v1", "mileage")],
    );
    const ids = qs.map((q) => q.id);
    expect(ids).not.toContain(questionId("vehicle_private_use", "v1"));
    expect(ids).not.toContain(questionId("vehicle_acquisition", "v1"));
  });

  // A van's purchase is an ordinary expense under the cash basis, so it has no
  // allowance to compute — but it DOES still get the private-use question,
  // because that apportions its missing_vehicle_costs.
  it("asks a van for private use but never for acquisition", () => {
    const qs = buildQuestions(
      [motorProposal("shell")],
      [rosterAnswer([{ id: "v1", label: "Transit", kind: "van" }]),
       methodAnswer("v1", "actuals")],
    );
    const ids = qs.map((q) => q.id);
    expect(ids).toContain(questionId("vehicle_private_use", "v1"));
    expect(ids).not.toContain(questionId("vehicle_acquisition", "v1"));
  });

  it("asks CO2 only once acquisition says the car was bought this year", () => {
    const base = [
      rosterAnswer([{ id: "v1", label: "Astra", kind: "car" }]),
      methodAnswer("v1", "actuals"),
      privateUseAnswer("v1", 20),
    ];

    const notBought = buildQuestions(
      [motorProposal("shell")],
      [...base, acquisitionAnswer("v1", false, null)],
    );
    expect(notBought.map((q) => q.id)).not.toContain(
      questionId("vehicle_co2", "v1"),
    );

    const bought = buildQuestions(
      [motorProposal("shell")],
      [...base, acquisitionAnswer("v1", true, 2_000_000)],
    );
    expect(bought.map((q) => q.id)).toContain(questionId("vehicle_co2", "v1"));
  });

  it("asks each of two actuals cars separately", () => {
    const qs = buildQuestions(
      [motorProposal("shell")],
      [rosterAnswer([
        { id: "v1", label: "Astra", kind: "car" },
        { id: "v2", label: "Corsa", kind: "car" },
      ]),
       methodAnswer("v1", "actuals"),
       methodAnswer("v2", "actuals")],
    );
    const ids = qs.map((q) => q.id);
    expect(ids).toContain(questionId("vehicle_acquisition", "v1"));
    expect(ids).toContain(questionId("vehicle_acquisition", "v2"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/live-questions/questions.test.ts`
Expected: FAIL — the ids are absent, and the helper fixtures do not exist yet.

- [ ] **Step 3: Add the types**

In `lib/live-questions/types.ts`, add to `QuestionKind`:

```ts
  /**
   * What share of this vehicle is private, asked once per ACTUALS vehicle.
   *
   * Aaron, 2026-08-10: "any personal usage adjustments needs to apply to motor
   * expenses and the capital allowance claim." One percentage per vehicle
   * governs BOTH — the capital allowance on a car, and that vehicle's
   * missing_vehicle_costs, which until now were claimed whole.
   *
   * Asked for a VAN as well as a car. A van earns no allowance under the cash
   * basis, but its cash fuel and tax/MOT/insurance are just as apportionable.
   */
  | "vehicle_private_use"
  /**
   * Was this car bought during the tax year, and for how much.
   *
   * FIRST-YEAR ACQUISITIONS ONLY, and the boolean is what enforces it. A
   * writing-down allowance is a percentage of the written-down value of the
   * pool, which in the year of acquisition IS the cost — a figure the subbie
   * knows. In any later year it is cost minus every prior allowance, which we
   * do not hold and they may not either, so that case is withheld for a human
   * rather than estimated.
   */
  | "vehicle_acquisition"
  /**
   * The car's CO2 figure, which picks the band and therefore the rate.
   *
   * Asked ONLY when acquisition says the car was bought this year, the same
   * conditional shape as use_of_home_months on use_of_home_hours: if there is
   * no allowance to compute, asking is pure friction on a question already
   * answered "no".
   */
  | "vehicle_co2"
```

Add to the `Question` union:

```ts
  | { id: string; kind: "vehicle_private_use"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_acquisition"; vehicle: Vehicle }
  | { id: string; kind: "vehicle_co2"; vehicle: Vehicle }
```

Add to the `Answer` union:

```ts
  /**
   * PER VEHICLE. `privateUsePercent` rather than a business-use share, matching
   * the existing `apportionment` answer, so the two can never be confused at a
   * call site — inverting one of them silently claims the private share.
   */
  | {
      questionId: string;
      kind: "vehicle_private_use";
      vehicleId: string;
      privateUsePercent: number;
    }
  /**
   * `costPence` is null exactly when `acquiredInTaxYear` is false — a car not
   * bought this year has no cost to give. Carried in ONE answer rather than
   * two so the second screen does not exist only to be skipped.
   */
  | {
      questionId: string;
      kind: "vehicle_acquisition";
      vehicleId: string;
      acquiredInTaxYear: boolean;
      costPence: Pence | null;
    }
  | {
      questionId: string;
      kind: "vehicle_co2";
      vehicleId: string;
      co2GramsPerKm: number;
    }
```

- [ ] **Step 4: Generate the questions**

In `lib/live-questions/questions.ts`, extend the existing `if (motorSpend)` block at the end (the one that pushes `missing_vehicle_costs`) so it pushes the new questions from the same actuals loop:

```ts
  if (motorSpend) {
    for (const vehicleId of vehiclesOnMethod(caseMethods, "actuals")) {
      const vehicle = roster.find((v) => v.id === vehicleId);
      if (!vehicle) continue;

      const costsId = questionId("missing_vehicle_costs", vehicleId);
      if (!answered.has(costsId))
        questions.push({ id: costsId, kind: "missing_vehicle_costs", vehicle });

      // ONE private-use share per vehicle, car or van alike: it restricts a
      // car's capital allowance AND apportions this vehicle's missing costs,
      // which were previously claimed at 100%. Aaron required the adjustment on
      // both (2026-08-10).
      const privateUseId = questionId("vehicle_private_use", vehicleId);
      if (!answered.has(privateUseId))
        questions.push({ id: privateUseId, kind: "vehicle_private_use", vehicle });

      // CARS ONLY. Under the cash basis a van's purchase is an ordinary expense
      // in the year it is paid, so there is no allowance to compute and no
      // acquisition to ask about. This is the whole reason VehicleKind was
      // split — see method-lock.ts.
      if (vehicle.kind !== "car") continue;

      const acquisitionId = questionId("vehicle_acquisition", vehicleId);
      if (!answered.has(acquisitionId)) {
        questions.push({
          id: acquisitionId,
          kind: "vehicle_acquisition",
          vehicle,
        });
        // The CO2 question below is conditional on this answer, so there is
        // nothing to decide until it arrives.
        continue;
      }

      // CO2 only for a car actually bought this year. Conditional for the same
      // reason use_of_home_months is: with no allowance to compute, the
      // question is friction on one already answered "no".
      const acquisition = byId.get(acquisitionId);
      if (
        acquisition?.kind === "vehicle_acquisition" &&
        acquisition.acquiredInTaxYear
      ) {
        const co2Id = questionId("vehicle_co2", vehicleId);
        if (!answered.has(co2Id))
          questions.push({ id: co2Id, kind: "vehicle_co2", vehicle });
      }
    }
  }
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run lib/live-questions/questions.test.ts`
Expected: PASS.

- [ ] **Step 6: Validate the answers at the route**

In `app/api/dashboard/answers/route.ts`, add three cases to the validation switch (alongside the existing `apportionment` case, which is the model for the percentage bounds):

```ts
    case "vehicle_private_use":
      return (
        typeof v.vehicleId === "string" &&
        v.vehicleId.length > 0 &&
        typeof v.privateUsePercent === "number" &&
        Number.isFinite(v.privateUsePercent) &&
        v.privateUsePercent >= 0 &&
        v.privateUsePercent <= 100
      );
    case "vehicle_acquisition":
      return (
        typeof v.vehicleId === "string" &&
        v.vehicleId.length > 0 &&
        typeof v.acquiredInTaxYear === "boolean" &&
        // The cost is present EXACTLY when the car was bought this year. A cost
        // on a car bought earlier would be read as a pool balance it is not;
        // a missing cost on one bought this year has nothing to compute from.
        (v.acquiredInTaxYear
          ? isNonNegativeInteger(v.costPence)
          : v.costPence === null)
      );
    case "vehicle_co2":
      return (
        typeof v.vehicleId === "string" &&
        v.vehicleId.length > 0 &&
        typeof v.co2GramsPerKm === "number" &&
        Number.isFinite(v.co2GramsPerKm) &&
        v.co2GramsPerKm >= 0
      );
```

Then add the three kinds to the existing per-vehicle id list around line 382 (`answer.kind === "motor_method" || ... === "missing_vehicle_costs"`), so their `vehicleId` is checked against the caller's own roster the same way:

```ts
      (answer.kind === "motor_method" ||
        answer.kind === "vehicle_attribution" ||
        answer.kind === "missing_vehicle_costs" ||
        answer.kind === "vehicle_private_use" ||
        answer.kind === "vehicle_acquisition" ||
        answer.kind === "vehicle_co2") &&
```

- [ ] **Step 7: Write the route test**

```ts
// app/api/dashboard/answers/route.test.ts — add to the existing file
it("rejects a private-use share above 100", async () => {
  const res = await postAnswer({
    questionId: "vehicle_private_use:v1",
    kind: "vehicle_private_use",
    vehicleId: "v1",
    privateUsePercent: 101,
  });
  expect(res.status).toBe(400);
});

it("rejects an acquisition cost on a car NOT bought this year", async () => {
  const res = await postAnswer({
    questionId: "vehicle_acquisition:v1",
    kind: "vehicle_acquisition",
    vehicleId: "v1",
    acquiredInTaxYear: false,
    costPence: 2_000_000,
  });
  expect(res.status).toBe(400);
});

it("rejects a missing cost on a car bought this year", async () => {
  const res = await postAnswer({
    questionId: "vehicle_acquisition:v1",
    kind: "vehicle_acquisition",
    vehicleId: "v1",
    acquiredInTaxYear: true,
    costPence: null,
  });
  expect(res.status).toBe(400);
});

it("rejects a vehicleId that is not on the caller's roster", async () => {
  const res = await postAnswer({
    questionId: "vehicle_co2:someone-elses-car",
    kind: "vehicle_co2",
    vehicleId: "someone-elses-car",
    co2GramsPerKm: 120,
  });
  expect(res.status).toBe(400);
});
```

Use the file's existing request helper rather than the `postAnswer` shorthand above if its name differs — read the top of the test file first.

- [ ] **Step 8: Run tests, typecheck, lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all green.

- [ ] **Step 9: Commit**

```bash
git add lib/live-questions/types.ts lib/live-questions/questions.ts \
  lib/live-questions/questions.test.ts app/api/dashboard/answers/route.ts \
  app/api/dashboard/answers/route.test.ts
git commit -m "feat(live-questions): ask private use, acquisition and CO2 for an actuals car"
```

---

### Task 4: The allowance computation

**Files:**
- Create: `lib/recompute/capital-allowance.ts`
- Test: `lib/recompute/capital-allowance.test.ts`
- Modify: `lib/recompute/types.ts` (the outcome types)

**Interfaces:**
- Consumes: `capitalAllowancePence`, `co2Band`, `capitalAllowanceRatesSignedOff` from `@/config/capital-allowances`; `Answer` from `@/lib/live-questions/types`; `vehiclesOnMethod`, `methodsFromAnswers`, `Vehicle` from `@/lib/live-questions/method-lock`.
- Produces: `computeCapitalAllowances(answers, taxYear): CapitalAllowanceComponents`, plus `CapitalAllowanceWithheldReason`, `VehicleCapitalAllowance`, `CapitalAllowanceComponents`.

- [ ] **Step 1: Add the types**

In `lib/recompute/types.ts`:

```ts
/**
 * Why a car's allowance is not in the figures.
 *
 * DELIBERATELY NOT A `WithheldReason`. That list lives on `ExpenseComponents`
 * and every entry there reduces box 20; a capital allowance reaches box 25 and
 * reduces box 28 instead. Filing them together would read as an expense we left
 * out, which is a different statement about a different box — the same argument
 * `withheldDisposalPence` and `declaredCisMaterialsPence` already make.
 */
export type CapitalAllowanceWithheldReason =
  /** No signed-off rates for this tax year. Only 2025/26 exists. */
  | "capital_allowance_rates_not_signed_off"
  /**
   * The car was not bought this year, so its pool balance is cost minus every
   * prior allowance — a figure we do not hold. Recorded for a human to price
   * rather than estimated, because every estimate here reconciles perfectly.
   */
  | "capital_allowance_not_first_year"
  /** CO2 or private use still outstanding. Waiting on them, not a nil claim. */
  | "capital_allowance_inputs_outstanding";

/** One car's outcome. Withheld cars are carried so they are visible, not lost. */
export type VehicleCapitalAllowance =
  | {
      vehicleId: string;
      kind: "allowed";
      allowancePence: Pence;
      band: Co2Band;
    }
  | {
      vehicleId: string;
      kind: "withheld";
      reason: CapitalAllowanceWithheldReason;
    };

export interface CapitalAllowanceComponents {
  /**
   * The total reaching box 25. `0` when there is genuinely no car on actuals —
   * a real nil, not a withholding, so box 25 stays empty rather than blank-
   * because-we-declined.
   */
  totalPence: Pence;
  /** Per car, including withheld ones. Empty when no car is on actuals. */
  perVehicle: readonly VehicleCapitalAllowance[];
}
```

Import `Co2Band` from `@/config/capital-allowances` at the top of the file.

- [ ] **Step 2: Write the failing test**

```ts
// lib/recompute/capital-allowance.test.ts
import { describe, expect, it } from "vitest";
import type { Answer } from "@/lib/live-questions/types";
import { computeCapitalAllowances } from "./capital-allowance";

const roster = (
  vehicles: readonly { id: string; label: string; kind: "car" | "van" | "motorcycle" }[],
): Answer => ({ questionId: "vehicle_roster", kind: "vehicle_roster", vehicles });

const method = (vehicleId: string, m: "mileage" | "actuals"): Answer => ({
  questionId: `motor_method:${vehicleId}`,
  kind: "motor_method",
  vehicleId,
  method: m,
  businessMiles: null,
});

const privateUse = (vehicleId: string, privateUsePercent: number): Answer => ({
  questionId: `vehicle_private_use:${vehicleId}`,
  kind: "vehicle_private_use",
  vehicleId,
  privateUsePercent,
});

const acquisition = (
  vehicleId: string,
  acquiredInTaxYear: boolean,
  costPence: number | null,
): Answer => ({
  questionId: `vehicle_acquisition:${vehicleId}`,
  kind: "vehicle_acquisition",
  vehicleId,
  acquiredInTaxYear,
  costPence,
});

const co2 = (vehicleId: string, co2GramsPerKm: number): Answer => ({
  questionId: `vehicle_co2:${vehicleId}`,
  kind: "vehicle_co2",
  vehicleId,
  co2GramsPerKm,
});

const CAR = [{ id: "v1", label: "Astra", kind: "car" as const }];

describe("computeCapitalAllowances", () => {
  it("allows a first-year car at the special rate, restricted by private use", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 25),
        acquisition("v1", true, 2_000_000),
        co2("v1", 120),
      ],
      "2025/26",
    );
    // £20,000 x 6% = £1,200; 75% business = £900.
    expect(out.totalPence).toBe(90_000);
    expect(out.perVehicle).toEqual([
      { vehicleId: "v1", kind: "allowed", allowancePence: 90_000, band: "high_emission" },
    ]);
  });

  it("gives an electric car the whole 100% first-year allowance", () => {
    const out = computeCapitalAllowances(
      [roster(CAR), method("v1", "actuals"), privateUse("v1", 0),
       acquisition("v1", true, 3_000_000), co2("v1", 0)],
      "2025/26",
    );
    expect(out.totalPence).toBe(3_000_000);
  });

  // THE SCOPE BOUNDARY. Anything but the year of acquisition is withheld, never
  // estimated — the pool balance is cost minus every prior allowance and we
  // hold none of that.
  it("WITHHOLDS a car not bought this year", () => {
    const out = computeCapitalAllowances(
      [roster(CAR), method("v1", "actuals"), privateUse("v1", 25),
       acquisition("v1", false, null)],
      "2025/26",
    );
    expect(out.totalPence).toBe(0);
    expect(out.perVehicle).toEqual([
      { vehicleId: "v1", kind: "withheld", reason: "capital_allowance_not_first_year" },
    ]);
  });

  it("withholds while CO2 or private use is outstanding", () => {
    const out = computeCapitalAllowances(
      [roster(CAR), method("v1", "actuals"), acquisition("v1", true, 2_000_000)],
      "2025/26",
    );
    expect(out.perVehicle).toEqual([
      { vehicleId: "v1", kind: "withheld", reason: "capital_allowance_inputs_outstanding" },
    ]);
  });

  it("withholds for a tax year we hold no signed-off rates for", () => {
    const out = computeCapitalAllowances(
      [roster(CAR), method("v1", "actuals"), privateUse("v1", 0),
       acquisition("v1", true, 2_000_000), co2("v1", 120)],
      "2024/25",
    );
    expect(out.perVehicle).toEqual([
      { vehicleId: "v1", kind: "withheld", reason: "capital_allowance_rates_not_signed_off" },
    ]);
  });

  // Aaron: "If mileage claimed then no capital allowances anyway."
  it("returns nothing at all for a car on mileage", () => {
    const out = computeCapitalAllowances(
      [roster(CAR), method("v1", "mileage"), acquisition("v1", true, 2_000_000)],
      "2025/26",
    );
    expect(out.totalPence).toBe(0);
    expect(out.perVehicle).toEqual([]);
  });

  it("returns nothing for a VAN on actuals — its cost is an ordinary expense", () => {
    const out = computeCapitalAllowances(
      [roster([{ id: "v1", label: "Transit", kind: "van" }]),
       method("v1", "actuals"), privateUse("v1", 10)],
      "2025/26",
    );
    expect(out.perVehicle).toEqual([]);
  });

  it("sums two cars and keeps a withheld one visible beside an allowed one", () => {
    const out = computeCapitalAllowances(
      [
        roster([
          { id: "v1", label: "Astra", kind: "car" },
          { id: "v2", label: "Corsa", kind: "car" },
        ]),
        method("v1", "actuals"), method("v2", "actuals"),
        privateUse("v1", 0), acquisition("v1", true, 1_000_000), co2("v1", 120),
        privateUse("v2", 0), acquisition("v2", false, null),
      ],
      "2025/26",
    );
    expect(out.totalPence).toBe(60_000); // £10,000 x 6%
    expect(out.perVehicle).toHaveLength(2);
    expect(out.perVehicle[1]).toEqual({
      vehicleId: "v2", kind: "withheld", reason: "capital_allowance_not_first_year",
    });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/recompute/capital-allowance.test.ts`
Expected: FAIL — "Failed to resolve import ./capital-allowance".

- [ ] **Step 4: Write the implementation**

```ts
// lib/recompute/capital-allowance.ts
/**
 * The capital allowance on a car claimed on ACTUAL COSTS — the only
 * capital-allowance case Aaron's cash basis leaves alive.
 *
 * PURE. No network, no clock. Split from expenses.ts on purpose: this does NOT
 * reach box 20. A capital allowance goes in box 25 and reduces box 28, and
 * folding it into `ExpenseComponents` would put it one careless `+` away from
 * understating profit in a way that reconciles against every figure on the page.
 *
 * WITHHOLDS RATHER THAN ESTIMATES on all three of: a tax year we hold no
 * signed-off rates for, a car not bought this year (whose pool balance we
 * cannot know), and outstanding CO2 or private-use answers.
 */
import {
  capitalAllowancePence,
  capitalAllowanceRatesSignedOff,
  co2Band,
} from "@/config/capital-allowances";
import {
  methodsFromAnswers,
  vehiclesOnMethod,
} from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";
import type {
  CapitalAllowanceComponents,
  VehicleCapitalAllowance,
} from "./types";

/** The answer of `kind` for one vehicle, or undefined when unanswered. */
function vehicleAnswer(
  answers: readonly Answer[],
  kind: Answer["kind"],
  vehicleId: string,
): Answer | undefined {
  return answers.find(
    (a) => a.kind === kind && "vehicleId" in a && a.vehicleId === vehicleId,
  );
}

export function computeCapitalAllowances(
  answers: readonly Answer[],
  taxYear: string,
): CapitalAllowanceComponents {
  const roster = answers.find((a) => a.kind === "vehicle_roster");
  const vehicles = roster?.kind === "vehicle_roster" ? roster.vehicles : [];

  // ACTUALS ONLY. Aaron: "If mileage claimed then no capital allowances
  // anyway", which is also gov.uk's rule from the other side ("You cannot claim
  // simplified expenses for a vehicle you've already claimed capital allowances
  // for"). Restricted to the ROSTER so a stale answer for a vehicle the
  // customer has since removed cannot claim an allowance.
  const actuals = new Set(
    vehiclesOnMethod(methodsFromAnswers(answers), "actuals"),
  );

  const perVehicle: VehicleCapitalAllowance[] = [];

  for (const vehicle of vehicles) {
    if (!actuals.has(vehicle.id)) continue;
    // CARS ONLY — a van's purchase is an ordinary expense in the year it is
    // paid under the cash basis, so it has no allowance and no withholding
    // either. Nothing to report, so nothing is pushed.
    if (vehicle.kind !== "car") continue;

    if (!capitalAllowanceRatesSignedOff(taxYear)) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_rates_not_signed_off",
      });
      continue;
    }

    const acquisition = vehicleAnswer(answers, "vehicle_acquisition", vehicle.id);
    if (acquisition?.kind !== "vehicle_acquisition") {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    // NOT THE YEAR OF ACQUISITION. The balance is cost minus every prior
    // allowance, which nothing here holds — recorded for a human rather than
    // approximated, because an approximation reconciles perfectly.
    if (!acquisition.acquiredInTaxYear || acquisition.costPence === null) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_not_first_year",
      });
      continue;
    }

    const co2Answer = vehicleAnswer(answers, "vehicle_co2", vehicle.id);
    const privateUseAnswer = vehicleAnswer(
      answers,
      "vehicle_private_use",
      vehicle.id,
    );
    if (
      co2Answer?.kind !== "vehicle_co2" ||
      privateUseAnswer?.kind !== "vehicle_private_use"
    ) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    const band = co2Band(co2Answer.co2GramsPerKm);
    const allowancePence = capitalAllowancePence(
      acquisition.costPence,
      co2Answer.co2GramsPerKm,
      privateUseAnswer.privateUsePercent,
      taxYear,
    );
    // Both null-checks are the same condition in practice; keeping them
    // separate means a future band change cannot silently produce an allowance
    // with no band to name it.
    if (band === null || allowancePence === null) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    perVehicle.push({
      vehicleId: vehicle.id,
      kind: "allowed",
      allowancePence,
      band,
    });
  }

  const totalPence = perVehicle.reduce(
    (sum, v) => (v.kind === "allowed" ? sum + v.allowancePence : sum),
    0,
  );

  return { totalPence, perVehicle };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run lib/recompute/capital-allowance.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck, lint, commit**

Run: `npm run typecheck && npm run lint`

```bash
git add lib/recompute/capital-allowance.ts lib/recompute/capital-allowance.test.ts lib/recompute/types.ts
git commit -m "feat(recompute): compute a first-year car capital allowance, and withhold otherwise"
```

---

### Task 5: Box 25 and the real box-28 formula

**Files:**
- Modify: `config/hmrc-boxes.ts` (`Sa103sFigures`, `Sa103sBoxFigures`, `computeSa103sBoxes`, `deriveSa103sValues`, `SA103S_CASH_BASIS_EMPTY_BOXES` doc)
- Modify: `lib/recompute/recompute.ts`, `lib/filing/sa103s-return.ts`, `lib/filing/sample-return.ts`, `components/file-help/HmrcBoxGuide.tsx` (each must now pass `capitalAllowances`)
- Test: `config/hmrc-boxes.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `Sa103sFigures` gains a **required** `capitalAllowances: number` (pounds). `Sa103sBoxFigures` gains `box25: number | null`.

**Why this is the trap:** `config/hmrc-boxes.ts:131` names this task as the owner and forbids the half-measure — removing `"25"` from the empty-box list while leaving `computeSa103sBoxes` alone. Box 28 would then over-state profit while still reconciling against box 21, and nothing on the page or in the tests would look wrong.

- [ ] **Step 1: Write the failing test**

```ts
// config/hmrc-boxes.test.ts — add to the existing file
describe("computeSa103sBoxes — box 25 breaks the box-28 shortcut", () => {
  const base = { turnover: 40_000, totalAllowableExpenses: 10_000, cisDeducted: 8_000 };

  it("leaves box 25 EMPTY when there is no capital allowance", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 0 });
    expect(b.box25).toBeNull();
    expect(b.box28).toBe(30_000); // unchanged: box 21 with nothing to subtract
  });

  // THE REGRESSION. Against the old `box28 = box21` this returns 30,000 and
  // over-states profit by the whole allowance, while reconciling against box 21.
  it("subtracts box 25 from box 28, per the form's printed sum", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 1_200 });
    expect(b.box21).toBe(30_000);
    expect(b.box25).toBe(1_200);
    expect(b.box28).toBe(28_800);
    expect(b.box31).toBe(28_800);
  });

  it("rounds a capital allowance UP, in the taxpayer's favour", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 1_200.01 });
    expect(b.box25).toBe(1_201);
  });

  it("keeps boxes 28 and 31 blank when the allowance wipes out the profit", () => {
    const b = computeSa103sBoxes({ ...base, capitalAllowances: 30_000 });
    expect(b.box28).toBeNull();
    expect(b.box31).toBeNull();
  });
});

describe("the cash-basis empty-box list after box 25 leaves it", () => {
  it("no longer forbids box 25", () => {
    expect(SA103S_CASH_BASIS_EMPTY_BOXES).not.toContain("25");
  });

  it("still forbids box 8 and the rest of the capital-allowance block", () => {
    for (const box of ["8", "23", "24", "25.1", "25.2", "26"]) {
      expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain(box);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/hmrc-boxes.test.ts`
Expected: FAIL — `capitalAllowances` is not a known property, and `box25` does not exist.

- [ ] **Step 3: Change the arithmetic**

In `config/hmrc-boxes.ts`, add to `Sa103sFigures`:

```ts
  /**
   * Capital allowances for box 25, in POUNDS. REQUIRED, never optional with a
   * default: every call site must state its figure, and `0` is a real nil (the
   * calculator estimate and the box guide have no vehicle at all, so they can
   * never yield one).
   */
  capitalAllowances: number;
```

Add to `Sa103sBoxFigures`:

```ts
  /**
   * Box 25 — other capital allowances. `null` when nil, so the comb stays
   * untouched rather than printing a 0 the subbie never asserted. Cars only:
   * they do not qualify for AIA (box 23), and under the cash basis nothing else
   * reaches a capital-allowance box at all.
   */
  box25: number | null;
```

Replace the box 28/31 block in `computeSa103sBoxes`:

```ts
  // BOX 25 — capital allowances on a car claimed on actual costs. The ONE
  // exception to the cash basis's otherwise-empty capital-allowance block:
  // a car cannot be expensed, so its relief comes this way instead (Aaron,
  // 7 Aug 2026). Null rather than 0 when nil, so the filler's "absent ⇒ skip"
  // branch leaves the cells alone — a printed 0 is an assertion nobody made.
  //
  // Rounds UP like every other cost: a larger allowance is a smaller profit,
  // which is the taxpayer's favour, and that is the rule printed on the form.
  const box25 =
    figures.capitalAllowances > 0
      ? roundCostUp(figures.capitalAllowances)
      : null;

  // Boxes 28 and 31 (Aaron, 3 Aug 2026). The form's printed formulas are
  //   box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)
  //   box 31 = box 28 + box 30 − box 29
  //
  // THIS USED TO COLLAPSE TO `box28 = box21`, and that was correct only while
  // every one of those boxes stayed empty. Box 25 can now carry a figure, so
  // the real subtraction is implemented. Getting this wrong is invisible: box
  // 28 would over-state profit by the whole allowance and still reconcile
  // against box 21, so neither the page nor the old tests would show it.
  //
  // Boxes 22–24, 25.1, 25.2, 26, 27, 29 and 30 remain structurally empty on the
  // cash basis (SA103S_CASH_BASIS_EMPTY_BOXES), which is why they are not terms
  // here — add one to the form and it must be added to this sum.
  const netForTax = box21 - (box25 ?? 0);

  // Both boxes are "complete if positive" on the form, so a nil or negative
  // figure leaves them BLANK rather than printing a 0 (or a minus sign).
  const box28 = netForTax > 0 ? netForTax : null;
  const box31 = box28;

  return { box9, box20, box21, box25, box28, box31, box38 };
```

- [ ] **Step 4: Update the cash-basis list and its doc**

Remove `"25"` from `SA103S_CASH_BASIS_EMPTY_BOXES`, and replace the "THE ONE FUTURE EXCEPTION" paragraph in its doc block with:

```
 * BOX 25 HAS LEFT THIS LIST, and the reason is the whole of the car-on-actuals
 * feature. A car cannot be expensed under the cash basis, so its relief is a
 * capital allowance in box 25 (Aaron, 7 Aug 2026). That is the ONLY box to have
 * left, and it left together with the box-28 fix in `computeSa103sBoxes` — the
 * two were never separable, because the shortcut `box 28 = box 21` is correct
 * only while boxes 22–25.2, 26, 27, 29 and 30 are empty. Boxes 23 (AIA — cars
 * do not qualify), 24, 25.1, 25.2 and 26 (balancing charges, which arise on
 * disposal of a pooled car and are not built) all remain forbidden.
```

Also update the `SA103S_ACCOUNTING_BASIS` doc block, which says the consequences are met "BY OMISSION" — that is no longer wholly true for box 25.

- [ ] **Step 5: Update every call site to pass a figure**

The compiler names them. Each passes `capitalAllowances: 0` **with a comment saying why**, except `recompute.ts`, which is wired properly in Task 6:

- `deriveSa103sValues` (same file): `capitalAllowances: 0` — the estimate has no vehicle, method or acquisition, so it can never yield an allowance.
- `lib/filing/sample-return.ts`: `capitalAllowances: 0`.
- `components/file-help/HmrcBoxGuide.tsx`: `capitalAllowances: 0`.
- `lib/recompute/recompute.ts`: `capitalAllowances: 0` for now, replaced in Task 6.
- `lib/filing/sa103s-return.ts`: takes `input.figures`, so it needs no change here — its `Sa103sReturnInput` inherits the new required field, and its callers are handled in Task 7.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run config/hmrc-boxes.test.ts && npm test`
Expected: PASS. Existing box tests keep passing because `capitalAllowances: 0` leaves `box28 = box21` exactly as before.

- [ ] **Step 7: Typecheck, lint, commit**

```bash
git add config/hmrc-boxes.ts config/hmrc-boxes.test.ts lib/recompute/recompute.ts \
  lib/filing/sample-return.ts components/file-help/HmrcBoxGuide.tsx
git commit -m "fix(filing): compute box 28 from the form's real sum, not box 21 alone"
```

---

### Task 6: Wire recompute, and apportion the missing vehicle costs

**Files:**
- Modify: `lib/recompute/recompute.ts`
- Modify: `lib/recompute/expenses.ts` (`missingVehiclePence`)
- Modify: `lib/recompute/types.ts` (`RecomputeResult`, `WithheldReason`)
- Test: `lib/recompute/recompute.test.ts`, `lib/recompute/expenses.test.ts`

**Interfaces:**
- Consumes: `computeCapitalAllowances` from `./capital-allowance`.
- Produces: `RecomputeResult` gains `capitalAllowancePence: Pence` and `capitalAllowances: readonly VehicleCapitalAllowance[]`. `WithheldReason` gains `vehicle_private_use_not_answered`.

- [ ] **Step 1: Write the failing test**

```ts
// lib/recompute/expenses.test.ts — add to the existing file
describe("missing vehicle costs are apportioned for private use", () => {
  it("claims only the business share", () => {
    const out = computeExpenseComponents(
      emptyApplied(),
      [
        rosterAnswer([{ id: "v1", label: "Transit", kind: "van" }]),
        methodAnswer("v1", "actuals"),
        missingCostsAnswer("v1", 100_000),
        privateUseAnswer("v1", 20),
      ],
      "2025/26",
      null,
    );
    expect(out.missingVehiclePence).toBe(80_000);
  });

  // ABSENT IS NOT ZERO. Claiming the costs whole while the share is outstanding
  // is the over-claim this change exists to close.
  it("WITHHOLDS the costs while the private-use share is unanswered", () => {
    const out = computeExpenseComponents(
      emptyApplied(),
      [
        rosterAnswer([{ id: "v1", label: "Transit", kind: "van" }]),
        methodAnswer("v1", "actuals"),
        missingCostsAnswer("v1", 100_000),
      ],
      "2025/26",
      null,
    );
    expect(out.missingVehiclePence).toBe(0);
    expect(out.withheld).toContain("vehicle_private_use_not_answered");
  });
});
```

```ts
// lib/recompute/recompute.test.ts — add to the existing file
it("puts the capital allowance in box 25 and reduces box 28 by it", () => {
  const out = recompute(inputWithFirstYearCar({ costPence: 2_000_000, co2: 120, privateUsePercent: 0 }));
  expect(out.ok).toBe(true);
  if (!out.ok) return;
  expect(out.result.capitalAllowancePence).toBe(120_000); // £20,000 x 6%
  expect(out.result.boxes.box25).toBe(1_200);
  expect(out.result.boxes.box28).toBe(out.result.boxes.box21 - 1_200);
});

it("keeps a withheld car visible without putting a figure in box 25", () => {
  const out = recompute(inputWithOlderCar());
  expect(out.ok).toBe(true);
  if (!out.ok) return;
  expect(out.result.boxes.box25).toBeNull();
  expect(out.result.capitalAllowances).toEqual([
    { vehicleId: "v1", kind: "withheld", reason: "capital_allowance_not_first_year" },
  ]);
});
```

Build `inputWithFirstYearCar` / `inputWithOlderCar` from the file's existing input helper, adding the four vehicle answers.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run lib/recompute`
Expected: FAIL — `capitalAllowancePence` does not exist; `missingVehiclePence` is 100,000.

- [ ] **Step 3: Apportion the missing costs**

In `lib/recompute/expenses.ts`, replace the `missingVehiclePence` block:

```ts
  // Vehicle costs the bank statement never saw (cash fuel, a cash repair).
  // ACTUALS ONLY and PER VEHICLE, as before — under mileage the flat rate
  // already covers that vehicle's running costs.
  //
  // NOW APPORTIONED FOR PRIVATE USE. Aaron, 2026-08-10: "any personal usage
  // adjustments needs to apply to motor expenses and the capital allowance
  // claim." These were previously summed WHOLE, so a van used 20% privately
  // claimed 100% of its tax, MOT and insurance — an over-claim that reconciled
  // against everything on the page. Bank-statement motor spend was already
  // apportioned per merchant group, so this was the only unapportioned motor
  // cost left.
  //
  // An UNANSWERED share withholds rather than claiming whole: absent is not
  // zero, the same rule as use_of_home_months_not_answered.
  const privateUseByVehicle = new Map(
    caseAnswers(answers, "vehicle_private_use").flatMap((a) =>
      a.kind === "vehicle_private_use"
        ? [[a.vehicleId, a.privateUsePercent] as const]
        : [],
    ),
  );

  let missingVehicleWithheld = false;
  const missingVehiclePence: Pence = sumPence(
    caseAnswers(answers, "missing_vehicle_costs").flatMap((a) => {
      if (
        a.kind !== "missing_vehicle_costs" ||
        a.additionalPence === null ||
        mileageVehicles.has(a.vehicleId)
      ) {
        return [];
      }
      const privateUsePercent = privateUseByVehicle.get(a.vehicleId);
      if (privateUsePercent === undefined) {
        missingVehicleWithheld = true;
        return [];
      }
      return [
        Math.round((a.additionalPence * (100 - privateUsePercent)) / 100),
      ];
    }),
  );
  if (missingVehicleWithheld) withheld.push("vehicle_private_use_not_answered");
```

Add to `WithheldReason` in `lib/recompute/types.ts`:

```ts
  /**
   * Vehicle costs given, but the private-use share for that vehicle is not.
   *
   * These costs used to be claimed WHOLE, which over-claimed for anyone with
   * any private use. Withholding rather than claiming at 100% is the same
   * "absent is not zero" rule as use_of_home_months_not_answered — and here it
   * errs toward under-claiming, which is the safe direction.
   */
  | "vehicle_private_use_not_answered"
```

- [ ] **Step 4: Wire the allowance into recompute**

In `lib/recompute/recompute.ts`, after `computeExpenseComponents`:

```ts
  // Capital allowances — box 25, NOT box 20. Computed separately from the
  // expense components for exactly that reason: this figure never reduces
  // box 20, it reduces box 28.
  const capital = computeCapitalAllowances(input.answers, input.taxYear);
```

Pass it into the boxes:

```ts
    capitalAllowances: penceToPounds(capital.totalPence),
```

And add to the returned result:

```ts
      capitalAllowancePence: capital.totalPence,
      capitalAllowances: capital.perVehicle,
```

Add both to `RecomputeResult` in `lib/recompute/types.ts`, with a doc block explaining that a capital allowance reaches box 25 and reduces box 28, and is therefore deliberately not part of `ExpenseComponents` — the same argument `withheldDisposalPence` and `declaredCisMaterialsPence` already carry.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run lib/recompute`
Expected: PASS. Existing tests that assert `missingVehiclePence` will need a `privateUseAnswer(..., 0)` added — that is the correct fix, not relaxing the assertion.

- [ ] **Step 6: Full suite, typecheck, lint, commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add lib/recompute/
git commit -m "feat(recompute): apply private use to vehicle costs and the car allowance"
```

---

### Task 7: Carry box 25 through the authorisation snapshot

**Files:**
- Create: `supabase/migrations/20260814130000_return_authorisations_box25.sql`
- Modify: `lib/recompute/authorisation-store.ts` (`AuthorisedFigures`, `toRow`, the read projection)
- Modify: `app/api/prepared-return/route.ts` (pass `capitalAllowances` from the authorised figures)
- Test: `lib/recompute/authorisation-store.test.ts`, `app/api/prepared-return/route.test.ts`

**Interfaces:**
- Consumes: `RecomputeResult.boxes.box25` from Task 5.
- Produces: `AuthorisedFigures` gains `box25: number | null`.

**Why:** the dashboard reaches the PDF by posting `authorisedCase: { leadId }`; the route reads the **snapshot** and re-derives 21/28/31. Without box 25 in the snapshot the PDF loses the allowance while box 28 still subtracts it — a return that does not reconcile, which is worse than either extreme.

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260814130000_return_authorisations_box25.sql
-- Snapshot box 25 alongside the other authorised figures.
--
-- WHY IT CANNOT BE RE-DERIVED ON READ. The prepared-return route builds a
-- dashboard case's PDF from this snapshot precisely so the money is not
-- client-supplied and cannot drift from what the customer authorised. Box 25
-- now feeds box 28 (the form's real sum, box 28 = box 21 − boxes 22 to 25.2),
-- so a snapshot without it would print a box 28 reduced by an allowance the
-- form does not show — a return that does not reconcile against itself.
--
-- NULLABLE, and null is not zero: null means this authorisation predates the
-- column or carried no car, and both mean box 25 stays EMPTY on the form.
-- A 0 would be an assertion of a nil allowance that nobody made.

alter table public.return_authorisations
  add column if not exists box25 integer;

comment on column public.return_authorisations.box25 is
  'SA103S box 25 — capital allowances on a car claimed on actual costs, whole pounds. Null means no car, and the box stays empty. Feeds the form''s box 28 = box 21 − (boxes 22 to 25.2) sum, so it must be snapshotted rather than re-derived.';
```

- [ ] **Step 2: Verify the version prefix is free**

Run: `ls supabase/migrations | rtk proxy grep 202608141` and `npx vitest run test/migrations.test.ts`
Expected: only the two new files; test PASS.

- [ ] **Step 3: Write the failing test**

```ts
// lib/recompute/authorisation-store.test.ts — add to the existing file
it("snapshots box 25 so the PDF cannot lose the allowance", async () => {
  const row = toRowForTest({ ...baseInput, result: resultWithBox25(1_200) });
  expect(row.box25).toBe(1_200);
});

it("carries a null box 25 through as null, never as zero", async () => {
  const row = toRowForTest({ ...baseInput, result: resultWithBox25(null) });
  expect(row.box25).toBeNull();
});
```

If `toRow` is not exported, export it for the test — it is already documented as "split out so both implementations build it identically".

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run lib/recompute/authorisation-store.test.ts`
Expected: FAIL — `row.box25` is `undefined`.

- [ ] **Step 5: Add the field**

In `lib/recompute/authorisation-store.ts`:

```ts
export interface AuthorisedFigures {
  // ...existing fields
  /**
   * Box 25 — capital allowances on a car on actual costs. Null means no car,
   * and the box stays empty on the form.
   *
   * Snapshotted rather than re-derived because it feeds box 28: printing a box
   * 28 reduced by an allowance the form does not show would be a return that
   * fails to reconcile against itself.
   */
  box25: number | null;
}
```

Add `box25: result.boxes.box25` to `toRow`, and `box25` to the read projection that builds `AuthorisedFigures`.

- [ ] **Step 6: Feed it to the box arithmetic**

In `app/api/prepared-return/route.ts`, alongside the existing `authorised ? authorised.box9 : asMoney(f.turnover)` pattern:

```ts
  // Capital allowances come ONLY from an authorised snapshot. The calculator
  // path has no vehicle, method or acquisition, so it can never produce one —
  // and accepting a client-supplied figure here would put an unaudited
  // deduction on a return the subbie signs.
  const capitalAllowances = authorised ? (authorised.box25 ?? 0) : 0;
```

Pass it into the `FilingFigures` / `Sa103sFigures` object.

- [ ] **Step 7: Run tests, typecheck, lint, commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add supabase/migrations/20260814130000_return_authorisations_box25.sql \
  lib/recompute/authorisation-store.ts lib/recompute/authorisation-store.test.ts \
  app/api/prepared-return/route.ts app/api/prepared-return/route.test.ts
git commit -m "feat(filing): snapshot box 25 so an authorised return keeps its allowance"
```

---

### Task 8: Print box 25 on the SA103S

**Files:**
- Modify: `config/hmrc-boxes.ts` (`Sa103sBoxKey`, `SA103S_BOX_MAP`)
- Modify: `config/hmrc-pdf-layout.ts` (`SA103S_BOX_COMBS`, new `SA103S_LAYOUT_SIGNED_OFF_BOXES`)
- Modify: `lib/filing/sa103s-return.ts` (`valueByKey`, the refusal)
- Modify: `lib/filing/online-handover.ts` (the box passes through the allow-list)
- Test: `lib/filing/sa103s-pdf.test.ts`, `lib/filing/sa103s-return.test.ts`

**Interfaces:**
- Consumes: `Sa103sBoxFigures.box25` from Task 5.
- Produces: `Sa103sBoxKey` gains `"capitalAllowances"`; `SA103S_LAYOUT_SIGNED_OFF_BOXES: readonly Sa103sBoxKey[]`.

- [ ] **Step 1: Measure box 25's comb from the template**

The coordinates are **not** in this plan, because inventing them would put a figure in the wrong place on a signed return. Measure them, using the machinery already in `lib/filing/sa103s-pdf.test.ts` (`pageRects`, `isCell`, `CELL_WIDTH`, `HMRC_CELL_BASELINE_DY`).

Write a temporary test that dumps every comb row on SES 1 (page index 0):

```ts
it.only("TEMPORARY — dump the SES1 comb grid", async () => {
  const doc = await loadSa103sTemplate(); // the file's existing loader
  const rects = pageRects(doc, 0).filter(isCell);
  const rows = new Map<number, number[]>();
  for (const r of rects) {
    const key = Math.round(r.bottom * 10) / 10;
    rows.set(key, [...(rows.get(key) ?? []), r.x].sort((a, b) => a - b));
  }
  for (const [bottom, xs] of [...rows].sort((a, b) => b[0] - a[0])) {
    console.log(bottom, xs.map((x) => x.toFixed(1)).join(" "));
  }
});
```

Run: `npx vitest run lib/filing/sa103s-pdf.test.ts`

Identify box 25's row by cross-referencing the printed form: box 25 ("Other capital allowances") sits in the capital-allowances block below box 24 and above box 25.1. Confirm by checking the row's neighbours against the already-measured combs — `totalAllowableExpenses` (box 20) and `netProfit` (box 21) are on the same page and give you the column x's, which box 25 shares.

**Three checks before trusting the numbers:**
1. `baselineY` = the row's `bottom` + `HMRC_CELL_BASELINE_DY`.
2. **Drop the leading `£` cell** — it is a 13.7pt cell like the others but holds HMRC's pre-printed `£`. Boxes 20/21/28/31/38 have **6** pound cells; box 25 should match.
3. The existing "no pound cell overlaps HMRC's pre-printed £" test will fail loudly if you keep it.

**Delete the temporary test** before committing.

- [ ] **Step 2: Write the failing test**

```ts
// lib/filing/sa103s-pdf.test.ts — add to the drift-proof describe block
it("box 25's comb matches the template's own cell grid", async () => {
  const doc = await loadSa103sTemplate();
  const rects = pageRects(doc, 0);
  expect(combMatchesTemplate(rects, SA103S_BOX_COMBS.capitalAllowances)).toBe(true);
});

it("box 25 has 6 pound cells, like every money box but turnover", () => {
  expect(SA103S_BOX_COMBS.capitalAllowances.cellXs).toHaveLength(6);
});
```

```ts
// lib/filing/sa103s-return.test.ts — add to the existing file
it("prints box 25 when a car carries an allowance", () => {
  const prepared = prepareSa103sReturn({
    ...baseInput,
    figures: { ...baseFigures, capitalAllowances: 1_200 },
  });
  expect(prepared.sa103s.find((b) => b.box === "25")?.value).toBe(1_200);
});

it("omits box 25 entirely when there is no allowance", () => {
  const prepared = prepareSa103sReturn({
    ...baseInput,
    figures: { ...baseFigures, capitalAllowances: 0 },
  });
  expect(prepared.sa103s.find((b) => b.box === "25")).toBeUndefined();
});

// ALL OR NOTHING. Printing a box 28 reduced by a figure the form does not show
// is a return that fails to reconcile against itself.
it("REFUSES rather than printing an allowance whose box is not signed off", () => {
  expect(() =>
    prepareSa103sReturn({
      ...baseInput,
      figures: { ...baseFigures, capitalAllowances: 1_200 },
      signedOffBoxes: [], // box 25 absent
    }),
  ).toThrow(/box 25/);
});
```

- [ ] **Step 3: Add the box key and map row**

In `config/hmrc-boxes.ts`, add `| "capitalAllowances" // box 25` to `Sa103sBoxKey`, and a row to `SA103S_BOX_MAP`:

```ts
  {
    key: "capitalAllowances",
    box: "25",
    label: "Other capital allowances",
  },
```

Match the surrounding entries' exact field names — read the neighbouring rows first.

- [ ] **Step 4: Add the measured comb and the per-box sign-off**

In `config/hmrc-pdf-layout.ts`, add the measured entry to `SA103S_BOX_COMBS` (the `Record<Sa103sBoxKey, …>` type made this a compile error the moment Step 3 landed), then add:

```ts
/**
 * The SA103S money boxes whose COORDINATES have been signed off.
 *
 * WHY THIS EXISTS BESIDE THE GLOBAL FLAG. `SA103S_PDF_LAYOUT_SIGNED_OFF` is
 * already `true`, so a newly added box would inherit a sign-off that never
 * looked at it — the coordinates would ship pre-approved by an approval given
 * for six other boxes in August 2026. A per-box list makes adding one a
 * deliberate act, and removing one a one-line rollback.
 *
 * A box NOT in this list is never drawn, and `prepareSa103sReturn` REFUSES to
 * prepare a return carrying a value for it. That refusal is the point: silently
 * omitting box 25 while box 28 still subtracts it produces a form that does not
 * reconcile against itself, which is worse than either printing it or refusing.
 */
export const SA103S_LAYOUT_SIGNED_OFF_BOXES: readonly Sa103sBoxKey[] = [
  "turnover",
  "totalAllowableExpenses",
  "netProfit",
  "netBusinessProfit",
  "totalTaxableProfits",
  "cisDeducted",
  "capitalAllowances",
];
```

- [ ] **Step 5: Wire the value and the refusal**

In `lib/filing/sa103s-return.ts`, add `capitalAllowances: boxes.box25` to `valueByKey`, and add the refusal after the existing cash-basis invariant:

```ts
  // THE LAYOUT INVARIANT. A box with no signed-off coordinates cannot be drawn,
  // and a return that quietly omits one while box 28 still subtracts it does
  // not reconcile against itself. Refuse loudly instead — the same reasoning as
  // the cash-basis throw above, and for the same reason a filter would be wrong.
  const unplaceable = sa103s.filter(
    (box) => !signedOffBoxKeys.has(keyForBox(box.box)),
  );
  if (unplaceable.length > 0) {
    throw new Error(
      `SA103S layout invariant violated: box(es) ${unplaceable
        .map((b) => b.box)
        .join(", ")} have no signed-off coordinates`,
    );
  }
```

Take the signed-off list as an optional input on `Sa103sReturnInput` defaulting to `SA103S_LAYOUT_SIGNED_OFF_BOXES`, so the test can pass `[]` without mutating module state.

- [ ] **Step 6: Let box 25 through the online handover**

`lib/filing/online-handover.ts:86` already anticipates this ("the planned box 25 for a car claimed on actual costs, say — and it appears here"). Read that comment and confirm the box flows through the PII allow-list; add it explicitly if the mapping is enumerated. Add a test asserting `?format=boxes` includes box 25 with its figure.

- [ ] **Step 7: Run the full suite**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all green — including the pre-existing "no pound cell overlaps HMRC's pre-printed £" test, which is the check that the `£` cell was correctly excluded.

- [ ] **Step 8: Commit**

```bash
git add config/hmrc-boxes.ts config/hmrc-pdf-layout.ts lib/filing/
git commit -m "feat(filing): print box 25, behind its own coordinate sign-off"
```

---

### Task 9: The question screens

**Files:**
- Modify: `components/dashboard/QuestionRunner.tsx`
- Test: `components/dashboard/QuestionRunner.test.tsx`

**Interfaces:**
- Consumes: the three `Question` members from Task 3.
- Produces: no new exports — three rendering branches.

- [ ] **Step 1: Write the failing test**

```tsx
// components/dashboard/QuestionRunner.test.tsx — add to the existing file
it("asks for the private-use share of a named vehicle", () => {
  render(<QuestionRunner {...props} questions={[{
    id: "vehicle_private_use:v1",
    kind: "vehicle_private_use",
    vehicle: { id: "v1", label: "White Transit", kind: "van" },
  }]} />);
  expect(screen.getByText(/White Transit/)).toBeInTheDocument();
});

it("asks for the cost only once the car was bought this year", async () => {
  render(<QuestionRunner {...props} questions={[{
    id: "vehicle_acquisition:v1",
    kind: "vehicle_acquisition",
    vehicle: { id: "v1", label: "Astra", kind: "car" },
  }]} />);
  expect(screen.queryByLabelText(/how much/i)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: /yes/i }));
  expect(screen.getByLabelText(/how much/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/dashboard/QuestionRunner.test.tsx`
Expected: FAIL — nothing renders for the new kinds.

- [ ] **Step 3: Add the three branches**

Follow the file's existing per-question rendering pattern exactly. Requirements:

- **`vehicle_private_use`** — a percentage input, labelled with `question.vehicle.label`. **No prefilled value.** The repo's rule on `PHONE_PRIVATE_USE_GUIDANCE` applies: prefilling a regulated typical value means the customer accepts a default and the apportionment becomes ours.
- **`vehicle_acquisition`** — a Yes/No with **nothing pre-selected**, and the cost field revealed only on Yes. Posts `costPence: null` on No.
- **`vehicle_co2`** — a number input in g/km, with a plain hint that the figure is on the V5C log book. No default.

- [ ] **Step 4: Run tests, typecheck, lint, commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add components/dashboard/QuestionRunner.tsx components/dashboard/QuestionRunner.test.tsx
git commit -m "feat(dashboard): ask the three car capital-allowance questions"
```

---

### Task 10: Documentation

**Files:**
- Modify: `CLAUDE.md` (the document-intake pipeline table's Recompute row)
- Modify: `.claude/rules/filing.md` (the box-28 trap entry)
- Modify: `.claude/rules/calculator.md` or `.claude/rules/rates.md` (wherever the sign-off gates are inventoried)

- [ ] **Step 1: Update the box-28 trap in `.claude/rules/filing.md`**

That entry currently reads as a future hazard ("Populate any of those boxes later… and the constant becomes a wrong figure"). It is now history. Rewrite it to say box 25 IS populated for a car on actuals, that `computeSa103sBoxes` implements the real sum, and that boxes 22–24, 25.1, 25.2, 26, 27, 29 and 30 remain empty — so adding any *other* one is still the same trap.

- [ ] **Step 2: Update the Recompute row in `CLAUDE.md`**

It lists the three inputs recompute REFUSES on. Add the capital-allowance withholdings, and note that a capital allowance reaches box 25 rather than box 20.

- [ ] **Step 3: Verify no stale claim remains**

Run: `rtk proxy grep -rn "box 25\|car_van\|DEFAULT_VEHICLE_KIND" CLAUDE.md .claude/rules/ docs/`
Expected: every hit either describes the new behaviour or is a historical note explicitly dated.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md .claude/rules/
git commit -m "docs(filing): record that box 25 is live and the box-28 shortcut is gone"
```

---

## Final verification

- [ ] `npm ci` (required in the worktree before a build — Turbopack will not resolve from the parent checkout)
- [ ] `npm test` — all green
- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm run build`
- [ ] `npm run preview` — the Cloudflare worker bundle, because `config/` and server routes changed
- [ ] Open the generated PDF for a case with a first-year car and **look at box 25 with your eyes**. The drift test proves the coordinates match a template cell; only a human can confirm it is the *right* cell.
- [ ] Confirm box 28 on that PDF equals box 21 minus box 25.
