/**
 * Read the artefact counts behind a case's progress.
 *
 * COUNTS ONLY — `head: true` with an exact count, so no row, no file path and no
 * customer content is ever fetched. This feeds a page reachable from a link with
 * no account behind it, so the less it can return, the less a leaked link can
 * disclose: the most it will ever say is "documents exist".
 */
import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { JourneyArtifacts } from "@/lib/journey/stations";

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
  const client = getServiceSupabase();
  if (!client) return null;

  const counted = (table: string) =>
    client.from(table).select("id", { count: "exact", head: true });

  const [cis, batches, parsed, answers, declarations] = await Promise.all([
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
    counted("parsed_statements").eq("lead_id", leadId),
    // Append-only (lib/live-questions/store.ts only selects and inserts), so
    // this count is monotone like the other three.
    counted("live_question_answers").eq("lead_id", leadId),
    counted("return_declarations").eq("lead_id", leadId),
  ]);

  if (
    cis.error ||
    batches.error ||
    parsed.error ||
    answers.error ||
    declarations.error
  ) {
    // Messages only — never the lead id, and never a row.
    console.error(
      "[case-status] artefact count failed",
      cis.error?.message ??
        batches.error?.message ??
        parsed.error?.message ??
        answers.error?.message ??
        declarations.error?.message,
    );
    return null;
  }

  return {
    cisDocumentsReceived: (cis.count ?? 0) > 0,
    statementBatchCount: batches.count ?? 0,
    parsedStatementCount: parsed.count ?? 0,
    answerCount: answers.count ?? 0,
    declarationCount: declarations.count ?? 0,
  };
}
