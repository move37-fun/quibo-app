/**
 * The READS behind `caseFigureFrom`, in one place.
 *
 * `caseFigureFrom` is pure and deliberately so: it takes five already-loaded
 * inputs and derives. But assembling those five inputs is itself a recipe with
 * three ways to get it wrong, and every one of them is silent:
 *
 *  - the answers must be SCOPED (`splitByScope`) before anything is derived
 *    from them, or a stale answer widens the claim into the figure a subbie
 *    pays for;
 *  - a failed scopes read is "we cannot tell what these answers were about",
 *    NOT "they have no scope", so it must refuse rather than default;
 *  - the per-person artefacts (locks, vehicles) belong to the LEAD on a token
 *    surface, because a token proves the CASE and never the PERSON.
 *
 * `POST /api/dashboard/authorize` and `POST /api/upload/return-preview` each
 * write this recipe out by hand today. Stage 4 adds two more callers — the
 * close page and `POST /api/billing/setup-intent`, which must price a mandate
 * from the case's own figure rather than from a body field — and a fourth
 * hand-kept copy of a recipe that decides money is not something this product
 * can carry. Those two routes are candidates to migrate onto this; they are
 * deliberately left alone here so the money paths they already guard are not
 * rewritten in the same change that introduces this module.
 *
 * ⛔ BOTH PROOFS ARE SERVED, AND THE SUBJECT SAYS WHICH. This module doc used
 * to declare it lead-scoped only, while `POST /api/billing/setup-intent` called
 * it below its ownership switch, i.e. on both branches. That left a signed-in
 * customer's mandate priced from LEAD-scoped artefacts while the authorisation
 * they go on to give is derived from PROFILE-scoped ones, and
 * `promoteLeadArtefacts` MOVES vehicles off the lead the first time a verified
 * session adopts the case. It was harmless only by coincidence — today's
 * `buildQuestions` puts locks and vehicles into presentational fields and never
 * into `applied.outstanding` or the figure — and the coincidence is worth
 * nothing the day one of those artefacts becomes figure-affecting, because the
 * band it chooses is snapshotted into `payments.amount_pence` and billed
 * without re-derivation. A comment asserting a constraint the code does not
 * honour is worse than no comment, so the argument carries the fact instead.
 */

import "server-only";
import type { TaxRegion } from "@/config/tax-rates";
import {
  buildLedger,
  type LedgerRow,
  NO_LINE_EDITING,
} from "@/lib/dispositions/ledger";
import { getDispositionStore } from "@/lib/dispositions/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { getLeadStore } from "@/lib/leads/store";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import type { Answer } from "@/lib/live-questions/types";
import { type CaseFigureOutcome, caseFigureFrom } from "./case-figures";

/**
 * Three distinct facts about one case, matching what the authorise route
 * already distinguishes at the HTTP edge.
 *
 * `unreadable` and `awaiting_processing` are deliberately NOT collapsed:
 * the first is our own outage (retry), the second is a real state the case is
 * in and clears on its own once the categorise pass runs. A caller that shows
 * "something went wrong" for the second would be lying about the subbie's
 * case, and one that shows "we're still reading your statements" for the first
 * would tell them to wait for something that is never coming.
 */
export type LoadedCaseFigure =
  | {
      kind: "figure";
      figure: CaseFigureOutcome;
      taxYear: string;
      /** The same resolved lines the figure was derived from. */
      ledgerRows: readonly LedgerRow[];
      /** Only answers still in scope for this figure, for its calculation explanation. */
      scopedAnswers: readonly Answer[];
    }
  /** No tax year on the lead, a failed scopes read, or a failed proposals read. */
  | { kind: "unreadable" }
  /** Statements are in but have not become claims yet. */
  | { kind: "awaiting_processing" };

/**
 * WHO IS ASKING, which settles TWO things at once and must settle them together.
 *
 * Both vary with the proof, and they vary in lockstep, so they live on one
 * discriminant rather than on two independent arguments: that makes the
 * mismatched combination (profile-scoped artefacts read against the lead row's
 * tax context, or the reverse) unrepresentable rather than merely discouraged.
 *
 *  - WHICH ARTEFACTS. Method locks and vehicles are per PERSON. A token proves
 *    the CASE and never the person, so they are lead-scoped there; a verified
 *    session proves the person, and `promoteLeadArtefacts` has moved them onto
 *    the profile by then.
 *  - WHERE THE TAX CONTEXT COMES FROM. A token surface has only the lead row.
 *    A session caller has already resolved the adoptable case, which carries
 *    the year and region it was matched on, so re-reading the lead row would be
 *    a second source free to disagree with the one the authorise route uses.
 */
export type CaseFigureSubject =
  /** Proved by an upload token: lead-scoped artefacts, tax context off the lead row. */
  | { kind: "lead"; leadId: string }
  /**
   * Proved by a verified magic-link session, with the adoptable case already
   * resolved. `taxYear` is nullable because the caller may not have refused a
   * lead with none yet; an absent year comes back `unreadable` below, never a
   * guess.
   */
  | {
      kind: "profile";
      leadId: string;
      profileId: string;
      taxYear: string | null;
      taxRegion: TaxRegion | null;
    };

/**
 * Load everything `caseFigureFrom` needs for one case and derive the figure.
 *
 * Never throws for an ordinary absence: an unknown lead has no tax context and
 * comes back `unreadable`, which every caller already has a refusal for.
 */
export async function loadCaseFigure(
  subject: CaseFigureSubject,
): Promise<LoadedCaseFigure> {
  // ⚠️ REFUSED, NEVER DEFAULTED. A subbie can be claiming four years back and
  // the year is never shown on screen, so guessing stamps the wrong year onto
  // the figure — and onto the authorisation snapshot taken from it.
  const context =
    subject.kind === "lead"
      ? await getLeadStore().taxContextFor(subject.leadId)
      : { taxYear: subject.taxYear, taxRegion: subject.taxRegion };
  if (!context?.taxYear) return { kind: "unreadable" };

  const leadId = subject.leadId;
  // Answers, proposals and scopes are per CASE and so are always lead-scoped.
  // Only the two per-person artefacts follow the subject.
  const owner: ArtefactOwner =
    subject.kind === "lead"
      ? { kind: "lead", leadId }
      : { kind: "profile", profileId: subject.profileId };

  const store = getLiveQuestionStore();
  const [
    storedAnswers,
    locks,
    knownVehicles,
    loaded,
    answerScopes,
    dispositions,
  ] = await Promise.all([
    store.listAnswers(leadId),
    store.listMethodLocks(owner),
    store.listVehicles(owner),
    loadCaseProposals(leadId),
    store.listAnswerScopes(leadId),
    // Per CASE, so lead-scoped like the answers — a token and a session must
    // see the identical set of per-line decisions.
    getDispositionStore().listDispositions(leadId),
  ]);

  // A figure computed with no proposals omits every bank-derived expense, which
  // RAISES taxable profit and LOWERS the refund, with nothing on screen to say
  // anything is missing. `none` does NOT refuse: a labour-only subbie who
  // uploaded nothing is entitled to a return with no bank-derived expenses.
  if (loaded.kind === "unavailable") return { kind: "unreadable" };
  if (loaded.kind === "awaiting_processing") {
    return { kind: "awaiting_processing" };
  }
  const proposals = loaded.kind === "ready" ? loaded.proposals : [];

  // `null` is "we could not read what these answers were about", which is NOT
  // "they have no scope": reading it as the latter applies every stored answer
  // as still current and re-asks nothing a later upload widened.
  if (answerScopes === null) return { kind: "unreadable" };

  // ⚠️ AND THE SAME REFUSAL FOR THE DISPOSITIONS READ. `null` is "we could not
  // read what this customer decided per line", which is NOT "they decided
  // nothing per line": carrying on with an empty map would silently revert
  // every ledger correction to the merchant group's own answer and compute a
  // figure the customer has never seen — the same shape of defect as the scopes
  // read above, arriving by the newer door. Our outage, so `unreadable`.
  if (dispositions === null) return { kind: "unreadable" };

  // Drop any answer a later upload has outgrown BEFORE anything is derived from
  // it. A re-asked group leaves its question outstanding, which `caseFigureFrom`
  // then reports as `outstanding` rather than folding into a total.
  const { inScope: scopedAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );

  const figure = caseFigureFrom({
    proposals,
    scopedAnswers,
    locks,
    knownVehicles,
    dispositions,
    taxYear: context.taxYear,
    // The lead's OWN region, passed through unresolved: the null fallback
    // lives inside `caseFigureFrom` so every caller resolves an absent region
    // identically rather than computing a different return for one case.
    region: context.taxRegion,
  });
  const editability =
    "applied" in figure && figure.applied ? figure.applied : NO_LINE_EDITING;

  return {
    kind: "figure",
    taxYear: context.taxYear,
    figure,
    scopedAnswers,
    ledgerRows: buildLedger(
      proposals.map((proposal) => proposal.group),
      new Map(
        proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
      ),
      dispositions,
      editability,
    ),
  };
}
