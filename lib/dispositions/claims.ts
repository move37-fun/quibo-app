/**
 * Turn a group's resolved lines into claims.
 *
 * A merchant group used to be the unit of claim: one proposal, one category,
 * one figure. Per-line dispositions break that equivalence — a subbie can
 * correct ONE line in a group of otherwise-identical payments, so the group
 * can now disagree with itself about category AND work-use share. This module
 * is where that disagreement turns into MULTIPLE claims, one per
 * `(category, workUsePercent)` cluster, each priced from its own lines only.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import { afterPrivateUse } from "@/lib/live-questions/apply";
import {
  type Answer,
  asConfirmed,
  type ConfirmedClaim,
} from "@/lib/live-questions/types";
import type { ResolvedLine } from "./resolve";

/**
 * Build the group's claims from its resolved lines.
 *
 * Only `decided` lines can reach a return — a line still on "suggested" has no
 * disposition row and is outstanding, not accepted, so it is dropped here
 * rather than defaulted into a claim. A `null` category (the customer said
 * "not for the business", or the classifier never placed it) is dropped too:
 * there is nothing to file it under.
 *
 * The survivors are clustered by `(category, workUsePercent)` — the two facts
 * that decide what a claim looks like on a return — and EACH CLUSTER IS PRICED
 * FROM ITS OWN LINES, never from `group.totalPence`. Reaching for the group
 * total here would over-claim every split group while every individual figure
 * on screen stayed correct.
 *
 * ⚠️ THE CLUSTERS DO NOT SUM TO `group.totalPence`, and that is correct, not a
 * bug to reconcile away. They sum to the total of only the DECIDED lines with
 * a non-null category — an undecided ("suggested") line or one the customer
 * excluded contributes to `group.totalPence` (it is still a payment in the
 * group) but to no cluster at all (it is dropped by the `continue` above).
 * Building a check that expects the clusters to equal the group total will
 * fail on the very first group with an outstanding or excluded line.
 */
export function claimsFromResolvedLines(
  _group: MerchantGroup,
  proposal: Proposal,
  answer: Answer,
  lines: readonly ResolvedLine[],
): readonly ConfirmedClaim[] {
  // Cluster key encodes both facts a claim varies on. `category` is narrowed to
  // non-null before this map is built, so the key's category half is always a
  // real ExpenseCategoryId.
  const clusters = new Map<
    string,
    {
      category: ExpenseCategoryId;
      workUsePercent: number;
      grossPence: number;
      lineKeys: string[];
    }
  >();

  for (const resolved of lines) {
    if (!resolved.decided || resolved.category === null) continue;
    const key = `${resolved.category}::${resolved.workUsePercent}`;
    const existing = clusters.get(key);
    const grossPence =
      (existing?.grossPence ?? 0) + resolved.line.moneyOutPence;
    clusters.set(key, {
      category: resolved.category,
      workUsePercent: resolved.workUsePercent,
      grossPence,
      lineKeys: [...(existing?.lineKeys ?? []), resolved.lineKey],
    });
  }

  const confirmed = asConfirmed(proposal, answer);

  // What we read the merchant as, or null when the outcome was never
  // `proposed` at all (personal / unplaceable / never_allowable have no
  // reading of ours to agree or disagree with).
  const proposedCategory =
    proposal.outcome.kind === "proposed" ? proposal.outcome.category : null;

  return Array.from(clusters.values()).map((cluster) => {
    const privateUsePercent = 100 - cluster.workUsePercent;
    return {
      proposal: confirmed,
      category: cluster.category,
      claimablePence: afterPrivateUse(cluster.grossPence, privateUsePercent),
      ...(proposal.outcome.kind !== "proposed"
        ? { sourceLineKeys: cluster.lineKeys }
        : {}),
      // "document" when the cluster's category is what we read off the
      // merchant: the statement evidences the spend and the customer merely
      // confirmed our reading (matches lib/live-questions/apply.ts:520).
      // "customer_assertion" when it CONTRADICTS our reading, or when there
      // was no reading to agree with in the first place (`proposedCategory`
      // null) — the classification rests entirely on the customer's own say-so
      // even though a bank line exists, same reasoning as apply.ts:318's
      // "Not 'document', though a bank line exists. The CLASSIFICATION rests
      // entirely on the customer contradicting our reading of the merchant".
      // Apportionment (`workUsePercent`) never enters this decision on its
      // own — apply.ts:520 apportions and still says "document".
      //
      // ⚠️ KNOWN, DELIBERATE DIVERGENCE FROM apply.ts:520 — do not "align" the
      // two without a ruling. In apply.ts, a `proposed` group whose customer
      // overrode the category via `effectiveCategory` STILL emits "document"
      // at line 520; that function never compares the answered category back
      // to the proposed one. Here, the identical customer gesture — a line's
      // stored category disagreeing with the proposal — emits
      // "customer_assertion" instead, per apply.ts:318's reasoning above. The
      // two paths now disagree about the same fact pattern. Ruled (fix round
      // 2 of Task 5): apply.ts:520 is NOT changed here, because doing so would
      // silently change the `evidence` value of every existing group-keyed
      // claim, and both the backup pack and the second check key off this
      // field. If this divergence is ever revisited, apply.ts:520 is the side
      // to change, not this one.
      evidence:
        cluster.category === proposedCategory
          ? "document"
          : "customer_assertion",
      // Null at full work use, matching today's convention that a basis
      // explains only what needs explaining: the claim IS the cluster's gross
      // and there is nothing to reconcile.
      basis:
        cluster.workUsePercent === 100
          ? null
          : {
              grossPence: cluster.grossPence,
              declaredSpentPence: null,
              privateUsePercent,
            },
    };
  });
}
