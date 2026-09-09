/**
 * Where a subbie's case stands, for the subbie — PURE, and derived from
 * ARTEFACTS rather than from `leads.status`.
 *
 * That choice is the whole design. `leads.status` is maintained by hand and
 * lags reality: when the admin funnel was built, all 23 quibo-test leads sat at
 * `new` while five had uploaded statements and four had declared. A
 * status-derived screen would have told five people who had done the work that
 * we had not received anything — on the one page they return to specifically to
 * check we have not forgotten them. `lib/admin/funnel.ts` counts artefacts for
 * exactly this reason; this does the same.
 *
 * NO FIGURES HERE, EVER. Aaron's sign-off gates and the RATES rules apply to
 * anything that shows a subbie a number about their own money, and this surface
 * is reachable from a link with no account behind it. It says where the case is,
 * never what it is worth.
 */

/**
 * The stages, in order. Deliberately THREE and deliberately coarse: every one
 * has to be backed by an artefact we can point at, and a stage we cannot
 * evidence is a stage we would end up guessing.
 */
export type CaseStage =
  /** Nothing has arrived yet. */
  | "awaiting_documents"
  /** We hold at least one CIS submission or statement batch. */
  | "documents_received"
  /** Work has visibly started — a statement has been parsed. */
  | "checking";

export const CASE_STAGES: readonly CaseStage[] = [
  "awaiting_documents",
  "documents_received",
  "checking",
];

/** What we actually hold for this lead. Counts, never contents. */
export interface CaseArtefacts {
  /**
   * At least one CIS document has arrived — either marker: the identity-bearing
   * submission was claimed (`submitted_at` set) or a files-only batch arrived via
   * the in-calculator step (`statements_received_at` set). See `loadCaseArtefacts`
   * in lib/case-status/store.ts for the query that combines both.
   */
  cisDocumentsReceived: boolean;
  /** How many bank-statement batches have been uploaded. */
  statementBatchCount: number;
  /** How many statement files have been parsed — evidence work has begun. */
  parsedStatementCount: number;
}

/**
 * The stage a case is in.
 *
 * MONOTONE BY CONSTRUCTION: every input only ever accumulates (a submission is
 * claimed once, batches and parsed rows are append-only), so a subbie who
 * refreshes can never watch their case appear to go backwards. That property is
 * why this reads counts rather than any mutable status column.
 */
export function caseStageFrom(artefacts: CaseArtefacts): CaseStage {
  if (artefacts.parsedStatementCount > 0) return "checking";
  if (artefacts.cisDocumentsReceived || artefacts.statementBatchCount > 0) {
    return "documents_received";
  }
  return "awaiting_documents";
}

/** Customer-facing copy for one stage. */
export interface CaseStageCopy {
  /** Short label for the step marker. */
  label: string;
  /** What is true now. */
  title: string;
  /** What happens next — never a duration; see config/case-status.ts. */
  body: string;
}

/**
 * The wording, one entry per stage.
 *
 * A Record keyed on the union, so adding a `CaseStage` without writing its copy
 * is a compile error rather than a blank panel on a customer's screen — the same
 * guard `WITHHELD_TEXT` uses in AuthorisationSummary.
 *
 * None of these promises a timeframe. The duration, if we ever state one, is
 * appended from `CASE_RESPONSE_TIME` — which is null until Aaron sets it.
 */
export const CASE_STAGE_COPY: Record<CaseStage, CaseStageCopy> = {
  awaiting_documents: {
    label: "Your documents",
    title: "We're waiting for your documents",
    body: "Send your CIS statements and your bank statements using the forms below. You can come back to this link at any time — nothing is lost if you stop halfway.",
  },
  documents_received: {
    label: "Received",
    title: "We've got your documents",
    body: "They're safe with us and in the queue to be checked. You don't need to do anything else for now — we'll be in touch.",
  },
  checking: {
    label: "Checking",
    title: "We're going through your statements",
    body: "We're working out which payments count towards your refund. If anything needs a decision only you can make, we'll come and ask you.",
  },
};

/**
 * The "what happens next" line, with the turnaround appended only when one has
 * actually been agreed.
 *
 * Two separate sentences rather than an interpolated one: a null timeframe must
 * leave grammatical copy behind, not a dangling "we'll be back to you in ."
 */
export function nextStepLine(
  stage: CaseStage,
  responseTime: string | null,
): string {
  const { body } = CASE_STAGE_COPY[stage];
  if (!responseTime) return body;
  return `${body} We usually come back to you ${responseTime}.`;
}
