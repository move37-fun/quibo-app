/**
 * The single definition of "what proposals does this batch have", derived from the
 * append-only `categorize_proposals` rows.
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

import { expenseCategoryById } from "@/config/expense-categories";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import {
  asProposal,
  type ConfidenceBand,
  type MerchantGroup,
  type Proposal,
} from "@/lib/expense-categorize/types";
import { assessBatchForGrouping, type FileParseStatus } from "./parsed-status";
import type { ProposalRecord } from "./proposal-store";

/**
 * The three bands the classifier can emit. Checked at runtime for the same reason
 * `category` is checked against `expenseCategoryById` below: `confidence` reaches
 * here as an unchecked cast from a column with no CHECK constraint, so the type
 * alone is not a guarantee the stored string is actually one of these.
 */
const CONFIDENCE_BANDS: readonly ConfidenceBand[] = ["high", "medium", "low"];

export interface BatchProposalSummary {
  /** Re-branded proposals, one per merchant that has a usable row. */
  proposals: readonly Proposal[];
  /** Merchants in the live batch with no usable row — never silently dropped. */
  missingMerchantKeys: readonly string[];
  /** A fresh categorisation attempt, or valid reused coverage of all live groups. */
  attempted: boolean;
}

/** Whether this batch has a fresh attempt, including unusable stored outcomes.
 * Copied categories are checked against live groups by summarizeProposals.
 */
export function proposalsAttempted(rows: readonly ProposalRecord[]): boolean {
  // Copied rows are saved work, not an attempt to classify this batch's
  // changed groups. Fresh attempts retain the existing no-automatic-retry rule.
  return rows.some((row) => !row.reusedFromProposalId);
}

/** Rebuild a stored row's outcome, or null when its fields cannot form one. */
function outcomeFor(row: ProposalRecord): Proposal["outcome"] | null {
  if (row.outcome === "proposed") {
    // A proposed outcome needs all three, so a partial row is unusable rather
    // than coerced into a question with nothing in it.
    if (!row.category || !row.confidence || !row.reason) return null;
    // The stored id may be stale — e.g. `capital_item`, deleted when Aaron chose
    // the cash basis (7 Aug 2026) — or `confidence` may not be one of the three
    // known bands. Either way, drop rather than mint: the producer already fails
    // toward `unplaceable` for an unrecognised category (categorizeGroups), and a
    // STORED row is less trustworthy than a fresh model response, not more.
    // Downstream, an unknown category silently reads as
    // `needsCustomerApportionment: false` (questions.ts), which would skip the
    // private-use question and confirm the group at 100% business.
    if (expenseCategoryById(row.category) === undefined) return null;
    if (!CONFIDENCE_BANDS.includes(row.confidence)) return null;
    return {
      kind: "proposed",
      category: row.category,
      confidence: row.confidence,
      reason: row.reason,
    };
  }
  if (row.outcome === "unplaceable") {
    if (!row.reason) return null;
    return { kind: "unplaceable", reason: row.reason };
  }
  if (row.outcome === "personal") {
    // Both fields required, and DROPPED rather than coerced when either is
    // missing — the same rule as `proposed` above. An unexplained row would put
    // a merchant on the exclusion screen with nothing to justify it, and a
    // dropped row at least surfaces in missingMerchantKeys.
    if (!row.reason) return null;
    if (!row.confidence || !CONFIDENCE_BANDS.includes(row.confidence))
      return null;
    return {
      kind: "personal",
      confidence: row.confidence,
      reason: row.reason,
      ...(row.personalReason === "food_shopping" ||
      row.personalReason === "ordinary_clothing" ||
      row.personalReason === "other"
        ? { personalReason: row.personalReason }
        : {}),
    };
  }
  if (row.outcome === "never_allowable") {
    if (!row.matched) return null;
    // `matched` is deliberately NOT validated against the live NEVER_ALLOWABLE
    // list, which is the opposite decision to `category` and `confidence` above —
    // so it is stated rather than left to be read as an oversight. Those two are
    // re-checked because they are ASSERTIONS about the future: a stale category id
    // silently reads as "no apportionment needed" and would confirm a group at
    // 100% business. `matched` is a RECORD of what fired at the time, shown to the
    // customer as the reason a group is excluded, and the failure directions are
    // not symmetric — an exclusion under a phrase we have since reworded is a
    // safe (if slightly stale) under-claim, whereas dropping the row would move
    // that merchant into `missingMerchantKeys` and out of the excluded set, i.e.
    // remove a refusal Aaron's deny list made. Re-derivation, not validation, is
    // the fix if the wording ever needs to track the list: re-run categorise.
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
 *
 * PRECONDITION: `groups` is expected to be unique-keyed by `merchantKey` — the
 * caller (regrouping the batch's reconciled statements) guarantees this. A
 * duplicate key would collide on `questionId` downstream and double-count that
 * merchant's spend.
 */
export function summarizeProposals(
  groups: readonly MerchantGroup[],
  rows: readonly ProposalRecord[],
): BatchProposalSummary {
  // Self-sufficient rather than trusting the caller's ORDER BY: proposedAt is on
  // the record for exactly this decision. ISO-8601 UTC from timestamptz, so
  // lexicographic ordering is chronological. getProposalsForBatch already sorts
  // oldest-first, but that sort living in a sibling file is not a guarantee this
  // function can rely on — if it were ever flipped, every merchant would
  // silently revert to its OLDEST proposal (a stale category on a return) with
  // no test catching it.
  const latest = new Map<string, ProposalRecord>();
  for (const row of [...rows].sort(
    (a, b) =>
      a.proposedAt.localeCompare(b.proposedAt) || (a.seq ?? 0) - (b.seq ?? 0),
  ))
    latest.set(row.merchantKey, row);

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

  return {
    proposals,
    missingMerchantKeys,
    attempted:
      proposalsAttempted(rows) ||
      (rows.length > 0 && missingMerchantKeys.length === 0),
  };
}

/** Reused rows finish processing only when every live merchant is covered. */
export function batchCategorizationAttempted(
  statuses: readonly FileParseStatus[],
  rows: readonly ProposalRecord[],
): boolean {
  if (!rows.some((row) => row.reusedFromProposalId))
    return proposalsAttempted(rows);
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") return proposalsAttempted(rows);
  return summarizeProposals(
    groupCandidates(candidateLinesForVerdict(verdict)),
    rows,
  ).attempted;
}
