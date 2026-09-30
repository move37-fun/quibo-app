/**
 * ONE definition of "the figure a customer authorises".
 *
 * ⚠️ WHY THIS IS A MODULE AND NOT TWO COPIES. The assembly below — apply the
 * answers, refuse while anything is outstanding, build the recompute input,
 * recompute, run the second check — decides the number a subbie is shown, the
 * number they press a button to authorise, and the number
 * `return_authorizations` snapshots and a card is charged against. It was
 * written out twice: once in `app/dashboard/questions/page.tsx` (the screen)
 * and once in `POST /api/dashboard/authorize` (the commit). Stage 4 adds a
 * third and fourth caller on the tokenised journey, and a second hand-kept
 * copy of this pipeline would drift on the parts that decide money, while both
 * surfaces carried on rendering perfectly. Two copies of this particular
 * calculation is the one duplication this product cannot afford.
 *
 * PURE — no I/O, no session, no store, no flag. The caller reads the inputs,
 * decides what a failed read means, and decides what each outcome renders or
 * returns as an HTTP status. This function only derives.
 */
import { DEFAULT_TAX_REGION, type TaxRegion } from "@/config/tax-rates";
import type { Disposition } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import type { ScopedAnswerList } from "@/lib/expense-form/answer-scope";
import {
  manualCostsFromAnswers,
  manualVanEligible,
} from "@/lib/expense-form/manual-costs";
import { type AppliedAnswers, applyAnswers } from "@/lib/live-questions/apply";
import {
  type MethodLock,
  methodsFromAnswers,
  type Vehicle,
} from "@/lib/live-questions/method-lock";
import { recomputeInputFromAnswers } from "./from-answers";
import { recompute } from "./recompute";
import { runSecondCheck, type SecondCheckFlag } from "./second-check";
import type { RecomputeRefusal, RecomputeResult } from "./types";

export interface CaseFigureInput {
  proposals: readonly Proposal[];
  /**
   * ⚠️ THE SCOPED ANSWERS, NEVER THE RAW LIST — which is why this field is not
   * called `answers`. This is the figure the customer sees and then authorises,
   * so a stale answer applied here widens the claim into the authorisation
   * snapshot: a second statement upload adding lines to an already-answered
   * merchant group would let an old "All for work" silently cover spend the
   * customer has never seen, and every individual figure involved is real, so
   * it reconciles perfectly. Callers get this from `deriveReviewSurface`'s
   * `scopedAnswers`, or from `splitByScope` directly.
   *
   * ⛔ THE BRAND IS THE ENFORCEMENT; the field name is now only a reminder of
   * it. This function receives ONE list and so cannot tell at runtime which of
   * the two it was handed, which is why no test could ever close this gap: a
   * raw `readonly Answer[]` is a compile error here. See `ScopedAnswerList`.
   */
  scopedAnswers: ScopedAnswerList;
  /** Per PERSON: HMRC's method rule follows the vehicle across tax years. */
  locks: readonly MethodLock[];
  /** Per PERSON, for the same reason. */
  knownVehicles: readonly Vehicle[];
  taxYear: string;
  /**
   * The lead's OWN region, passed through unresolved. `null` means "captured
   * before the region question existed" and is resolved to `DEFAULT_TAX_REGION`
   * BELOW rather than at each call site: recompute refuses a region we hold no
   * signed-off bands for, and both the screen and the commit route have to
   * resolve an absent one identically or they would compute different returns
   * for the same case.
   */
  region: TaxRegion | null;
  /**
   * This lead's PER-LINE decisions, keyed by `dispositionKeys`.
   *
   * ⛔ THIS IS THE CALL SITE THAT MOVES MONEY. `applyAnswers` consults the map
   * to decide what each line of a merchant group actually claims, so a caller
   * that omits it gets the group-level figure while the customer's own screen
   * shows the corrected one — and this is the figure a subbie authorises, that
   * `return_authorizations` snapshots, and that a card is charged against. A
   * per-line correction that never reaches here is a control that writes a row
   * nobody reads.
   *
   * ⚠️ Optional, defaulting to empty, for the same reason as everywhere else in
   * this chain: a lead that has never been through the ledger passes an empty
   * map and computes exactly today's figure.
   *
   * ⛔ REQUIRED, NOT OPTIONAL, AND THAT IS THE POINT. An optional field lets a
   * future caller silently get the group-level figure with only a docblock
   * standing between it and a customer's per-line corrections vanishing from
   * their return. Passing `new Map()` has to be a decision someone wrote down.
   *
   * ⚠️ `listDispositions` returns `null` on a failed read; the caller must
   * REFUSE rather than pass an empty map, which would silently revert every
   * per-line correction to the group's own answer.
   */
  dispositions: ReadonlyMap<string, Disposition>;
}

/**
 * Four distinct facts about one case, deliberately not flattened.
 *
 * `missing_input` and `refused` are both "no figure", but they are different
 * things: the first is a question the customer can still answer (turnover),
 * the second is a case we hold no signed-off figures for (an unsupported year
 * or region). Callers that want to treat them alike may; callers that want to
 * report which one it was still can.
 */
export type CaseFigureOutcome =
  | {
      kind: "ready";
      applied: AppliedAnswers;
      result: RecomputeResult;
      flags: readonly SecondCheckFlag[];
      /**
       * The region the figure was actually computed under, after the null
       * fallback above. Carried so a caller that PERSISTS the figure records
       * the region it was computed with rather than re-deriving it.
       */
      region: TaxRegion;
    }
  | { kind: "outstanding"; applied: AppliedAnswers }
  | { kind: "missing_input"; missing: "turnover_declared" }
  | { kind: "refused"; refusal: RecomputeRefusal };

/**
 * The figure for one case, or the reason there isn't one.
 *
 * ⛔ NO FIGURE WHILE ANYTHING IS OUTSTANDING. A provisional total is a silent
 * under-claim: it omits whatever the unanswered question was about, the
 * customer cannot see that anything is missing, and it reconciles against every
 * other number on the screen. So the outstanding branch returns `applied` (the
 * caller may want to say what is still open) and no result at all.
 */
export function caseFigureFrom(input: CaseFigureInput): CaseFigureOutcome {
  if (
    manualCostsFromAnswers(input.scopedAnswers).some(
      (item) => item.group === "van",
    ) &&
    !manualVanEligible(
      input.knownVehicles,
      methodsFromAnswers(input.scopedAnswers),
    )
  ) {
    return { kind: "refused", refusal: "manual_van_cost_needs_correction" };
  }
  const applied = applyAnswers(
    input.proposals,
    input.scopedAnswers,
    input.locks,
    input.knownVehicles,
    input.dispositions,
  );

  if (applied.outstanding.length > 0) {
    return { kind: "outstanding", applied };
  }

  // Same assumption the calculator makes for an unanswered region, and the one
  // already live for every lead captured before the question existed.
  const region = input.region ?? DEFAULT_TAX_REGION;

  const built = recomputeInputFromAnswers({
    applied,
    answers: input.scopedAnswers,
    taxYear: input.taxYear,
    region,
  });
  if (!built.ok) return { kind: "missing_input", missing: built.missing };

  const outcome = recompute(built.input);
  if (!outcome.ok) return { kind: "refused", refusal: outcome.refusal };

  return {
    kind: "ready",
    applied,
    result: outcome.result,
    // Run HERE rather than by the caller: the screen and the commit route must
    // fire the same flags on the same case, since the screen asks the customer
    // to acknowledge exactly the set the route then re-derives and compares.
    flags: runSecondCheck(outcome.result, applied.confirmed),
    region,
  };
}
