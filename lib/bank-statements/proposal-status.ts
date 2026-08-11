/**
 * The single definition of "what proposals does this batch have", derived from the
 * append-only `categorise_proposals` rows.
 *
 * PURE: no database, no network. Three callers share it — the categorise route's
 * re-send guard, the customer questions page, and the admin lead detail — so they
 * agree by construction rather than by three matching comments. A second surface
 * with its own copy of these rules would drift, and the thing it would drift about
 * is whether to re-send a customer's transaction narratives to a third-party
 * processor.
 *
 * ⚠️ THE `Proposal` BRAND IS RE-MINTED HERE, and this is the only place that does
 * it. The brand cannot survive a round trip through the database, so a stored row
 * is plain JSON — `asProposal` is what turns it back into something the
 * live-questions flow will accept. Two consequences:
 *
 *  1. THE GROUP COMES FROM THE LIVE PARSE, NEVER FROM THE TABLE. The table stores
 *     no amount at all (see the migration header), so `groups` — regrouped from
 *     the reconciled statements — is the only source of the lines and totals a
 *     customer is shown. Joining on `merchantKey` is what makes that safe.
 *  2. A ROW THAT CANNOT FORM A VALID OUTCOME IS DROPPED, not coerced. A stored
 *     `proposed` row with a null category would otherwise mint a Proposal that
 *     asks the customer to confirm nothing.
 *
 * A merchant with no usable row is reported in `missingMerchantKeys` rather than
 * omitted silently: spend that is neither proposed nor excluded vanishes from the
 * tax year, and nothing on screen looks wrong.
 */

import {
  asProposal,
  type MerchantGroup,
  type Proposal,
} from "@/lib/expense-categorise/types";
import type { ProposalRecord } from "./proposal-store";

export interface BatchProposalSummary {
  /** Re-branded proposals, one per merchant that has a usable row. */
  proposals: readonly Proposal[];
  /** Merchants in the live batch with no usable row — never silently dropped. */
  missingMerchantKeys: readonly string[];
  /**
   * Whether ANY row exists for this batch. Distinct from `proposals.length > 0`:
   * the route's re-send guard must not read a batch whose rows all failed to
   * rebuild as a never-attempted one.
   */
  attempted: boolean;
}

/** Rebuild a stored row's outcome, or null when its fields cannot form one. */
function outcomeFor(row: ProposalRecord): Proposal["outcome"] | null {
  if (row.outcome === "proposed") {
    // A proposed outcome needs all three, so a partial row is unusable rather
    // than coerced into a question with nothing in it.
    if (!row.category || !row.confidence || row.reason === null) return null;
    return {
      kind: "proposed",
      category: row.category,
      confidence: row.confidence,
      reason: row.reason,
    };
  }
  if (row.outcome === "unplaceable") {
    if (row.reason === null) return null;
    return { kind: "unplaceable", reason: row.reason };
  }
  if (row.outcome === "never_allowable") {
    if (row.matched === null) return null;
    return { kind: "never_allowable", matched: row.matched };
  }
  // An outcome kind this build does not know. Fail closed: the vocabulary has no
  // CHECK constraint precisely so a drift cannot take the route down, which means
  // a reader must tolerate an unknown value without inventing a claim from it.
  return null;
}

/**
 * Summarise a batch's proposals against the merchant groups the live parse
 * produced.
 *
 * `groups` is authoritative. A stored row for a merchant that is no longer in the
 * batch is IGNORED — a re-parse can change how a narrative normalises, and an
 * orphaned row must not conjure a group (with no amounts) out of nothing.
 */
export function summariseProposals(
  groups: readonly MerchantGroup[],
  rows: readonly ProposalRecord[],
): BatchProposalSummary {
  // Rows arrive oldest-first (getProposalsForBatch), so the last `.set()` wins.
  const latest = new Map<string, ProposalRecord>();
  for (const row of rows) latest.set(row.merchantKey, row);

  const proposals: Proposal[] = [];
  const missingMerchantKeys: string[] = [];

  for (const group of groups) {
    const row = latest.get(group.merchantKey);
    const outcome = row ? outcomeFor(row) : null;
    if (!outcome) {
      missingMerchantKeys.push(group.merchantKey);
      continue;
    }
    proposals.push(asProposal({ group, outcome }));
  }

  return { proposals, missingMerchantKeys, attempted: rows.length > 0 };
}
