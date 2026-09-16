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
 * on screen stayed correct, which is exactly the bug a per-cluster sum cannot
 * produce: the clusters' totals always sum back to the group total, because
 * every decided-and-categorised line appears in exactly one cluster and every
 * other line contributed nothing to either the clusters or the group total's
 * own definition changing.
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
