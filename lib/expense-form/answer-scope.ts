/**
 * THE READ SIDE OF THE ANSWER-SCOPE FIX, applied wherever a stored answer set
 * reaches a derivation.
 *
 * ⚠️ WHY THIS IS ITS OWN MODULE RATHER THAN A STEP INSIDE `buildExpenseForm`.
 * It lived there, which looked right — that is where the answers are assembled
 * for `buildQuestions` — and it was wrong, because `buildExpenseForm` is NOT
 * the only place a stored answer becomes a figure:
 *
 *  - `app/dashboard/questions/page.tsx` assembles its OWN answer list for
 *    `buildQuestions` (which decides whether the all-answered branch is taken
 *    at all) and for `applyAnswers` → `recompute` (which decides the figure
 *    the customer sees). The all-answered branch never calls
 *    `buildExpenseForm`, so a filter living inside it was skipped in exactly
 *    the state the mechanism exists for.
 *  - `POST /api/dashboard/authorize` calls `applyAnswers` and SNAPSHOTS the
 *    result into `return_authorizations`. A stale answer reaching there is a
 *    wrong tax return, not a wrong screen.
 *
 * The scenario, end to end: a subbie answers everything, then uploads another
 * statement that adds lines to an already-answered merchant group. Over
 * UNFILTERED answers that group still reads as answered, so nothing is
 * outstanding, so the page takes the all-answered branch, `applyAnswers`
 * applies the old "All for work" to the widened group, and the refund grows.
 * Every individual figure is real, so it reconciles perfectly.
 *
 * So the split happens ONCE per surface, at the point `listAnswers` feeds a
 * derivation, and `buildExpenseForm` takes an already-filtered list plus the
 * `stale` map (for its "you previously said…" suggestions).
 *
 * ⚠️ ONE SURFACE FILTERS FOR ONE OF ITS TWO DERIVATIONS AND NOT THE OTHER:
 * `POST /api/dashboard/answers`. Say which half, because the reason holds for
 * only one of them.
 *
 *  - Its `buildExpenseForm` call does NOT filter. That form is rebuilt purely
 *    to judge the JUST-POSTED answer's own visibility, so filtering would
 *    bucket that answer with the group's stale ones and drop it too — the
 *    field it needs would read as invisible and a legitimate answer would 400.
 *  - Its `outstanding` (`buildQuestions`) call DOES filter, through this
 *    function. That derivation has to match what `deriveReviewSurface`
 *    actually rendered the customer's screen against, and the screen renders
 *    against the filtered set — so reading unfiltered answers there let the
 *    route and the screen disagree about what was still outstanding, which
 *    stranded a customer on a question the route then refused.
 *
 * See that route's `answerScope` doc.
 */
import type { Proposal } from "@/lib/expense-categorize/types";
import type { Answer } from "@/lib/live-questions/types";
import { lineKeys, scopeStillCovers } from "./scope";

/**
 * The question KINDS that are keyed on a merchant group and therefore carry a
 * scope (see `fields.ts` — these are the only `questionId` calls that take a
 * `merchantKey`). Everything else (turnover, disposal, use-of-home, "anything
 * else", the vehicle roster, `vehicle_private_use`, ...) is case-level or
 * per-vehicle, has no group to go stale against, and must pass through this
 * filter untouched.
 *
 * ⚠️ `confirm_batch:` AND `confirm_group:` — BOTH, and the first was missing
 * until the whole-branch review. `buildQuestions` asks a HIGH-confidence
 * proposal's group under `confirm_batch:<key>` and every other one under
 * `confirm_group:<key>` (`confirmQuestionIdForOutcome`, build.ts), and high
 * confidence is the MAJORITY path. With only `confirm_group:` listed, a
 * high-confidence group's confirmation had a real scope digest stamped on save
 * and then never read here, so staleness could never fire for exactly the
 * groups it most applies to.
 *
 * ⚠️ `deny_list_correction:` is listed here while its sibling `personal_spend:`
 * is NOT — a deliberate, recorded asymmetry, not an oversight. Both are
 * merchant-keyed category answers, so both COULD age out when a later upload
 * widens the group; adding `personal_spend:` would change what already-stored
 * answers mean and needs its own decision. See the spec's §4.2.
 *
 * ⛔ MODULE-PRIVATE, AND DELIBERATELY SO. It was exported for the disposition
 * dual-write, which then reached the same fact through the
 * `groupScopedMerchantKey` accessor below instead — a better door, because it
 * hands a caller the merchant key rather than a list to re-derive it from, so
 * no caller can implement `startsWith` a second, subtly different way. Nothing
 * imports the array today. Export the ACCESSOR, never the list.
 */
const GROUP_SCOPED_QUESTION_ID_PREFIXES = [
  "confirm_batch:",
  "confirm_group:",
  "group_work_amount:",
  "apportionment:",
  "deny_list_correction:",
] as const;

function isGroupScopedQuestionId(id: string): boolean {
  return GROUP_SCOPED_QUESTION_ID_PREFIXES.some((prefix) =>
    id.startsWith(prefix),
  );
}

/**
 * `questionId` is `${kind}:${merchantKey}` (lib/live-questions/types.ts
 * `questionId`) — the merchant key is everything after the first colon.
 * Only ever called on an id that has already passed `isGroupScopedQuestionId`.
 */
function merchantKeyFromQuestionId(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

/**
 * The merchant group this question id is ABOUT, or null when it is not
 * group-scoped at all (case-level or per-vehicle).
 *
 * ⚠️ THE ONE EXPORTED DOOR ONTO THE PREFIX LIST, SO THE WRITE SIDE CANNOT
 * DISAGREE WITH THE READ SIDE. Whatever
 * `splitByScope` below will later compare a stored digest against is decided
 * by `GROUP_SCOPED_QUESTION_ID_PREFIXES`, and `POST /api/dashboard/answers`
 * has to stamp a scope for exactly that set — no wider (a digest nothing
 * compares is dead weight) and no narrower (an unstamped group-scoped answer
 * reads stale on the very next render and is re-asked for ever). A second
 * copy of this prefix list on the write side is how `confirm_batch:` came to
 * be missing from the read side once already; there is now one list.
 *
 * ⚠️ THIS IS NOT THE ROUTE'S REFUSAL SET. That set is narrower on purpose —
 * see `refusalMerchantKey` in that route. Stamping a scope and refusing an
 * answer are separate decisions and must stay separately derived.
 */
export function groupScopedMerchantKey(questionId: string): string | null {
  return isGroupScopedQuestionId(questionId)
    ? merchantKeyFromQuestionId(questionId)
    : null;
}

declare const scopedBrand: unique symbol;

/**
 * An answer list that has been through `splitByScope`.
 *
 * ⛔ THE POINT IS THE COMPILE ERROR. The figure a subbie authorises and is then
 * charged for must be computed from the scope-filtered answers: a stale answer
 * widens the claim into the authorisation snapshot, which is a wrong figure on
 * a real tax return. Before this brand the rule was enforced by a field NAME
 * and by review, and a reviewer proved the failure is reachable rather than
 * theoretical — a stale `deny_list_correction` generates no question at all
 * (`buildQuestions` asks nothing for an uncorrected `never_allowable` group,
 * and `applyAnswers` EXCLUDES it rather than leaving it outstanding), so the
 * page takes the all-answered branch and reaches the figure with the two lists
 * genuinely different, and no test fails.
 *
 * ⚠️ WHAT IT DOES AND DOES NOT PROMISE. It guarantees the list came THROUGH
 * `splitByScope`, not that anything was removed — the no-scopes early return
 * below mints one without filtering, correctly.
 *
 * Same idiom as `Reconciled<T>`, for the same reason: an invariant a caller can
 * forget is not an invariant.
 */
export type ScopedAnswerList = readonly Answer[] & {
  readonly [scopedBrand]: true;
};

/**
 * The ONLY mint for `ScopedAnswerList`, and it is deliberately not exported: a
 * brand has no runtime representation, so somewhere has to assert it, and the
 * whole protection is that the somewhere is this module rather than a call
 * site. Both uses are inside `splitByScope` below — the no-scopes early return
 * and the filtered result — and there is no third.
 */
function asScopedAnswerList(answers: readonly Answer[]): ScopedAnswerList {
  return answers as ScopedAnswerList;
}

export interface ScopedAnswers {
  /** What still counts. Feed this to `buildQuestions`/`applyAnswers`. */
  inScope: ScopedAnswerList;
  /** What a since-changed group's answers used to say, by question id. */
  stale: ReadonlyMap<string, Answer>;
}

/**
 * ⚠️ THE DEFECT THIS CLOSES (see lib/expense-form/scope.ts and the migration
 * it reads back). A second statement upload can add lines to a merchant group
 * that already has a confirm (`confirm_batch`/`confirm_group`),
 * `group_work_amount` or `apportionment` answer. The `question_id` is
 * unchanged, so the "already answered?" check would pass and an old "All for
 * work" would silently cover transactions the customer has never seen — the
 * claim grows with nothing on screen to say so.
 *
 * Splits `answers` into what still counts (`inScope`, which must feed BOTH the
 * question derivation and `applyAnswers` — see the callers) and what a
 * since-changed group's answers used to say (`stale`, offered back as a
 * `CardField.suggestion` rather than applied). Only a group-scoped question id
 * is ever filtered; everything else is copied into `inScope` unconditionally.
 *
 * ⚠️ STALENESS IS DECIDED ONCE PER MERCHANT GROUP, NEVER PER QUESTION. A
 * group's confirm/`group_work_amount`/`apportionment` answers are given
 * together about ONE line set, so a later upload must age them out together
 * too — deciding per question lets them go stale in different directions, and
 * one of those directions over-claims:
 *
 *   confirmation IN scope + group_work_amount OUT of scope (filtered alone)
 *   → `priorAnswersForGroup` sees `accepted: true` with NO amount answer,
 *     which is indistinguishable from the ALL state, so the card claims the
 *     group's FULL total instead of the smaller figure the subbie actually
 *     declared as work. Every individual figure involved is real, so this
 *     reconciles perfectly — it is exactly the class of error this whole
 *     mechanism exists to prevent, reintroduced by filtering too finely.
 *
 * (The reverse — confirmation stale, amount fresh — is harmless on its own,
 * since no confirmation means no claim at all. But a rule that is safe in
 * one direction and unsafe in the other is not a rule to keep; grouping
 * first makes both directions behave the same way: fully re-asked.)
 *
 * `answerScopes` absent, or missing an entry for a given question id, means
 * "no scope information available" for THAT answer and contributes nothing
 * toward the group's staleness — the pre-existing behaviour, and the
 * direction that cannot widen a claim on its own. A recorded `null` scope,
 * by contrast, is the "answer predates the scope columns" case, and
 * `scopeStillCovers` treats that as NOT covering (re-ask) — the safe
 * direction, since the alternative is assuming an unknown scope still
 * applies, which is exactly the silent widening this whole mechanism exists
 * to prevent.
 */
export function splitByScope(
  answers: readonly Answer[],
  proposals: readonly Proposal[],
  answerScopes: ReadonlyMap<string, string | null> | undefined,
): ScopedAnswers {
  // THE ONE LEGITIMATE MINT WITHOUT FILTERING: no scopes were read, so there is
  // nothing to compare a stored digest against and nothing to drop. That is why
  // the brand promises the list came THROUGH this function, not that anything
  // was removed from it — a stricter promise would be unkeepable here and would
  // only push callers into casting for themselves.
  if (!answerScopes) {
    return { inScope: asScopedAnswerList(answers), stale: new Map() };
  }

  // Every merchant group's CURRENT transaction-id set, so a stored digest can
  // be checked against what the group looks like now rather than when it was
  // answered. Built from every proposal (not only `proposed` ones) so a
  // group that has since been excluded still has a real scope to compare
  // against, rather than being silently treated as "unknown group".
  const currentLineKeysByMerchant = new Map<string, readonly string[]>(
    proposals.map((p) => [p.group.merchantKey, lineKeys(p.group.lines)]),
  );

  // Pass 1: bucket every group-scoped answer by merchant key. A merchant
  // group can carry up to three answers (its confirm_batch/confirm_group
  // confirmation, group_work_amount, apportionment) and they must be judged
  // together.
  const scopedByMerchant = new Map<string, Answer[]>();
  for (const answer of answers) {
    if (!isGroupScopedQuestionId(answer.questionId)) continue;
    const merchantKey = merchantKeyFromQuestionId(answer.questionId);
    const bucket = scopedByMerchant.get(merchantKey);
    if (bucket) bucket.push(answer);
    else scopedByMerchant.set(merchantKey, [answer]);
  }

  // Pass 2: decide staleness ONCE per merchant key — stale if ANY member's
  // own recorded scope fails to cover the group's current transaction set.
  const staleMerchantKeys = new Set<string>();
  for (const [merchantKey, groupAnswers] of scopedByMerchant) {
    const currentIds = currentLineKeysByMerchant.get(merchantKey);
    if (currentIds === undefined) continue; // group no longer known — nothing to compare, not stale

    const anyMemberStale = groupAnswers.some((answer) => {
      if (!answerScopes.has(answer.questionId)) return false;
      const storedDigest = answerScopes.get(answer.questionId) ?? null;
      return !scopeStillCovers(storedDigest, currentIds);
    });
    if (anyMemberStale) staleMerchantKeys.add(merchantKey);
  }

  // Pass 3: filter using the GROUP-level verdict, preserving the original
  // answer order in `inScope`.
  const stale = new Map<string, Answer>();
  const inScope = answers.filter((answer) => {
    if (!isGroupScopedQuestionId(answer.questionId)) return true;
    const merchantKey = merchantKeyFromQuestionId(answer.questionId);
    if (!staleMerchantKeys.has(merchantKey)) return true;

    stale.set(answer.questionId, answer);
    return false;
  });

  // The filtering mint. `Array.prototype.filter` cannot carry the brand, so the
  // assertion happens here, once, inside the function that did the filtering.
  return { inScope: asScopedAnswerList(inScope), stale };
}
