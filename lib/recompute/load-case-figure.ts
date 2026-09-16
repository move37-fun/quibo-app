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
 * ⛔ LEAD-SCOPED ARTEFACTS ONLY. This loader serves surfaces proved by an
 * upload token, where nobody's identity has been established. A signed-in
 * caller's artefacts are profile-scoped and its tax context comes off the
 * adoptable case rather than the lead row, so the session path is NOT served
 * here: it would need a second owner argument and a second context source, and
 * the branch would be the thing that drifts.
 */

import "server-only";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { getLeadStore } from "@/lib/leads/store";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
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
  | { kind: "figure"; figure: CaseFigureOutcome; taxYear: string }
  /** No tax year on the lead, a failed scopes read, or a failed proposals read. */
  | { kind: "unreadable" }
  /** Statements are in but have not become claims yet. */
  | { kind: "awaiting_processing" };

/**
 * Load everything `caseFigureFrom` needs for one lead and derive the figure.
 *
 * Never throws for an ordinary absence: an unknown lead has no tax context and
 * comes back `unreadable`, which every caller already has a refusal for.
 */
export async function loadCaseFigure(
  leadId: string,
): Promise<LoadedCaseFigure> {
  // ⚠️ REFUSED, NEVER DEFAULTED. A subbie can be claiming four years back and
  // the year is never shown on screen, so guessing stamps the wrong year onto
  // the figure — and onto the authorisation snapshot taken from it.
  const context = await getLeadStore().taxContextFor(leadId);
  if (!context?.taxYear) return { kind: "unreadable" };

  const store = getLiveQuestionStore();
  // ⛔ THE OWNER IS THE LEAD, not a profile. See the module doc.
  const [storedAnswers, locks, knownVehicles, loaded, answerScopes] =
    await Promise.all([
      store.listAnswers(leadId),
      store.listMethodLocks({ kind: "lead", leadId }),
      store.listVehicles({ kind: "lead", leadId }),
      loadCaseProposals(leadId),
      store.listAnswerScopes(leadId),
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

  // Drop any answer a later upload has outgrown BEFORE anything is derived from
  // it. A re-asked group leaves its question outstanding, which `caseFigureFrom`
  // then reports as `outstanding` rather than folding into a total.
  const { inScope: scopedAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );

  return {
    kind: "figure",
    taxYear: context.taxYear,
    figure: caseFigureFrom({
      proposals,
      scopedAnswers,
      locks,
      knownVehicles,
      taxYear: context.taxYear,
      // The lead's OWN region, passed through unresolved: the null fallback
      // lives inside `caseFigureFrom` so every caller resolves an absent region
      // identically rather than computing a different return for one case.
      region: context.taxRegion,
    }),
  };
}
