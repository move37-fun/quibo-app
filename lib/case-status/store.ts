/**
 * Read the artefact counts behind a case's progress.
 *
 * COUNTS ONLY — `head: true` with an exact count, so no row, no file path and no
 * customer content is ever fetched. This feeds a page reachable from a link with
 * no account behind it, so the less it can return, the less a leaked link can
 * disclose: the most it will ever say is "documents exist".
 */
import "server-only";
import type { JourneyArtifacts } from "@/lib/journey/stations";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * What we hold for this lead, or null when the counts cannot be established.
 *
 * NULL RATHER THAN ZEROS on failure, and the caller must not paper over it: a
 * zeroed set renders as "we're waiting for your documents", which to someone who
 * uploaded last week reads as "you have lost my bank statements". Showing
 * nothing at all is strictly better than showing that.
 *
 * Returns `JourneyArtifacts` (lib/journey/stations.ts) rather than the narrower
 * `CaseArtefacts` it used to return: the six-station journey rail needs the
 * same counts plus two more (answers, declarations), and there is one artefact
 * shape in the codebase rather than two describing overlapping ground.
 */
export async function loadCaseArtefacts(
  leadId: string,
): Promise<JourneyArtifacts | null> {
  try {
    return await readCaseArtefacts(leadId);
  } catch (error) {
    console.error(
      "[case-status] artefact count threw",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}

async function readCaseArtefacts(
  leadId: string,
): Promise<JourneyArtifacts | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  const counted = (table: string) =>
    client.from(table).select("id", { count: "exact", head: true });

  const counts = await Promise.all([
    // A minted-but-unused row is a link we sent, not a document they returned — so
    // one of the two arrival markers must be set. `submitted_at` is the
    // identity-bearing submission; `statements_received_at` is the in-calculator
    // files-only step. Checking only the first would tell a subbie who had just
    // uploaded twelve statements that we were still awaiting their documents — this
    // query has checked both since it was written, so that never actually shipped.
    counted("cis_documents")
      .eq("lead_id", leadId)
      .or("submitted_at.not.is.null,statements_received_at.not.is.null"),
    counted("bank_statement_uploads").eq("lead_id", leadId),
    // ⛔ NOT `parsed_statements`. That table carries a row for a FAILED parse
    // too, so counting it advanced the `ai_review` station the moment a
    // document could not be read — reporting a subbie as past AI review while
    // their statements were still being processed and there was nothing to ask
    // them. `categorize_proposals` only gains a row once categorisation has
    // actually produced something, and it carries `lead_id` directly (albeit
    // denormalised, no FK — see its migration header), so no join through
    // `bank_statement_uploads` is needed.
    counted("categorize_proposals").eq("lead_id", leadId),
    // Append-only (lib/live-questions/store.ts only selects and inserts), so
    // this count is monotone like the other three.
    counted("live_question_answers").eq("lead_id", leadId),
    counted("return_declarations").eq("lead_id", leadId),
    // A sixth count, not a call to `CisDocumentStore.cisSkippedAt`: that method
    // opens a second client outside this batch for a value this same query can
    // read in the one parallel round trip everything else here already takes.
    // A `cis_skipped_at` on ANY of a lead's rows is enough — same "any row will
    // do" reading `cisDocumentsReceived` above already uses.
    counted("cis_documents")
      .eq("lead_id", leadId)
      .not("cis_skipped_at", "is", null),
    counted("statement_review_completions").eq("lead_id", leadId),
  ]);

  const [
    cis,
    batches,
    proposals,
    answers,
    declarations,
    skipped,
    reviewComplete,
  ] = counts;

  if (
    cis.error ||
    batches.error ||
    proposals.error ||
    answers.error ||
    declarations.error ||
    skipped.error ||
    reviewComplete.error
  ) {
    // Messages only — never the lead id, and never a row.
    console.error(
      "[case-status] artefact count failed",
      cis.error?.message ??
        batches.error?.message ??
        proposals.error?.message ??
        answers.error?.message ??
        declarations.error?.message ??
        skipped.error?.message ??
        reviewComplete.error?.message,
    );
    return null;
  }

  return {
    cisDocumentsReceived: (cis.count ?? 0) > 0,
    statementBatchCount: batches.count ?? 0,
    proposalCount: proposals.count ?? 0,
    answerCount: answers.count ?? 0,
    declarationCount: declarations.count ?? 0,
    // A failed read must leave this false, matching every other count above: a
    // defaulted-true skip would assert a decision we could not actually see, and
    // an unreadable count already sends the whole read to `null` before this
    // line is ever reached.
    cisSkipped: (skipped.count ?? 0) > 0,
    statementReviewCompleted: (reviewComplete.count ?? 0) > 0,
  };
}
