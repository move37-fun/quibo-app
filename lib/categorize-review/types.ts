/**
 * A statement batch as a REVIEWABLE LIST — every parsed line, the merchant group it
 * fell into, and what categorisation concluded about it.
 *
 * WHY THIS SHAPE. Before it, categorisation was a black box: the admin clicked
 * Categorize, got "12 merchants — 8 proposed, 1 personal, 0 unplaceable, 3 never
 * allowable" in a paragraph of transient component state, and that was the entire
 * surface. The counts were thrown away on navigation, nothing said which merchant was
 * which, and the four bucket names are internal vocabulary printed raw.
 *
 * ⚠️ BUILT FOR TWO AUDIENCES FROM THE START. Admin gets it now; the same view is
 * planned for the customer dashboard. So nothing here is admin-shaped: no staff-only
 * ids, no audit fields, no storage paths, and every label is written to be readable by
 * the subbie whose money it is. The one thing that differs by audience is whether an
 * override control is rendered, which is the caller's decision, not this model's.
 *
 * THE JOIN IS DONE IN CODE, NOT IN SQL, and it has to be. `categorize_proposals` holds
 * ONE ROW PER MERCHANT GROUP and stores no amount — deliberately, so the most sensitive
 * field is not duplicated. The amounts and the lines live in `parsed_statements.parsed`.
 * So a per-transaction view is the live parse regrouped by `normalizeNarrative`, joined
 * to the stored rows on `merchantKey` — exactly what `summarizeProposals` already does
 * for the customer's questions. Reusing that path is what stops admin and customer
 * disagreeing about a subbie's money.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { ConfidenceBand } from "@/lib/expense-categorize/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * What categorisation concluded about the merchant a line belongs to.
 *
 * Six states, not the four the report counts. The two extra ones are the states that
 * report cannot express and that a reviewer most needs to see:
 *
 *  - `not_categorised` — the merchant is in the batch but has no usable stored row.
 *    This is `missingMerchantKeys`: spend that is neither proposed nor excluded, so it
 *    silently vanishes from the tax year while nothing on screen looks wrong.
 *  - `income` — a money-IN line. `candidateLinesFromBank` skips these entirely before
 *    a line is even built, so a table claiming to show every row would simply lose
 *    them. Showing them as explicitly out of scope is honest; omitting them looks
 *    like a parse that missed lines.
 */
export type LineStatus =
  | {
      kind: "proposed";
      category: ExpenseCategoryId;
      confidence: ConfidenceBand;
      reason: string;
    }
  | { kind: "personal"; confidence: ConfidenceBand; reason: string }
  | { kind: "unplaceable"; reason: string }
  | { kind: "never_allowable"; matched: string }
  | { kind: "not_categorised" }
  | { kind: "income" };

/** One transaction, exactly as parsed, with what we concluded about it. */
export interface ReviewLine {
  /** ISO date as printed. */
  date: string;
  /** Narrative exactly as printed — never normalised for display. */
  description: string;
  /** Unsigned. `direction` says which way it went. */
  amountPence: Pence;
  direction: "in" | "out";
  /**
   * The normalised key this line grouped under, or null for money in.
   *
   * Exposed because it is the join key a reviewer needs to understand WHY two
   * differently-printed narratives share one category — the grouping is deterministic
   * and explaining it is most of what makes this view legible.
   */
  merchantKey: string | null;
  status: LineStatus;
  /**
   * Which file of the batch this line was transcribed from, as an index into that
   * batch's own file list, or null when the caller supplied no resolver.
   *
   * AN INDEX, NOT A STORAGE PATH — which is what keeps the file header's "no storage
   * paths" promise true, and what lets one model serve both audiences. Turning it into
   * a readable document is the surface's job, and the two surfaces do it differently
   * because their routes differ: `POST /api/admin/file-url` takes a path (a staff
   * member may legitimately read any lead's file, and the admin page already holds the
   * batch's file list), while `POST /api/dashboard/documents/file-url` takes the batch
   * id and this index and resolves the path itself — it REFUSES a client-supplied path,
   * because a customer may read only their own file.
   *
   * That asymmetry is exactly why the INDEX is what travels. A path would have been
   * admin-only by construction, and the customer's link would then have had to either
   * weaken that route or borrow the admin one, which authorises by staff role.
   */
  sourceFileIndex: number | null;
}

/** A merchant group: one decision, and the lines it covers. */
export interface ReviewGroup {
  merchantKey: string;
  /** The first raw narrative seen — what a human will recognise. */
  exampleDescription: string;
  totalPence: Pence;
  status: LineStatus;
  lines: readonly ReviewLine[];
  /** Who decided the CURRENT status, and whether it still differs from the model's. */
  provenance: Provenance;
  /**
   * What the MODEL originally concluded, when a stored row from it exists.
   *
   * Carried so the review surface can name what a revert would go back to, and hide
   * the offer when the current status already matches it. Null when the only rows for
   * this merchant are human ones — impossible today (a human row is always an
   * override of something) but not worth asserting away.
   */
  modelStatus: LineStatus | null;
  /** Stored model row to attach a positive review label to; absent on legacy fixtures. */
  modelProposalId?: string | null;
}

/**
 * Who decided a group's current category.
 *
 * DERIVED BY COMPARING the newest stored row to the MODEL'S OWN, never stored as a
 * label. That is the whole point: an admin who picks the model's original value back
 * out of the dropdown has *restored* it, not corrected it, and a stored label would
 * have to be set by whichever code path happened to run — so picking "Materials" for a
 * merchant the model already called Materials reported "Corrected by Gabriel", which
 * is how this was found. Deriving makes the answer right however the admin got there.
 *
 * `restored` is deliberately NOT collapsed into `model`. The category matches the
 * model's again, but a person still touched this row, and an audit trail that hides
 * that is worse than one that over-reports it.
 */
export type Provenance =
  /** The newest row is the model's — nobody has touched it. */
  | { kind: "model" }
  /** A human set a category the model did NOT propose. */
  | { kind: "corrected"; by: string }
  /** A human put it back to exactly what the model proposed. */
  | { kind: "restored"; by: string };

export interface CategorizeReview {
  groups: readonly ReviewGroup[];
  /**
   * Money-in lines, kept apart from the groups because they are not spend and must
   * never be totalled with it.
   */
  incomeLines: readonly ReviewLine[];
  /** Every money-out line, flattened — the "show me every row" view. */
  lines: readonly ReviewLine[];
  /** Exact sum of every money-out line, whatever its status. */
  totalOutPence: Pence;
  /**
   * Sum of the groups currently PROPOSED as claimable.
   *
   * ⚠️ PROVISIONAL, AND NOT A CLAIM. Nothing here has been confirmed by the customer,
   * and only their answer can mint a `Confirmed`. It is the ceiling of what box 20
   * could reach from this batch if they accepted every proposal unchanged — useful for
   * spotting an obviously wrong total, and wrong to present as a figure.
   */
  proposedTotalPence: Pence;
  /** Whether categorisation has ever been run against this batch. */
  attempted: boolean;
}
