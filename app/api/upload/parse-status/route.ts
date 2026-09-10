/**
 * POST /api/upload/parse-status — how far the reading of a subbie's statements has
 * got, for the holder of an upload token.
 *
 * WHAT IT IS FOR. The tokenised upload page could say only that documents had
 * arrived. This is the surface that carries the product's actual claim — we read
 * these files, found this many payments, grouped them into this many merchants —
 * back to the person who uploaded them.
 *
 * ---------------------------------------------------------------------------
 * IT IS ALSO `resumeBatch`'S SECOND CALL SITE, AND THAT IS THE POINT.
 * ---------------------------------------------------------------------------
 * The viewer becomes the trigger: while somebody is watching, a stalled batch is
 * picked back up within a poll instead of within the sweep's quarter of an hour. It
 * costs nothing, because everything that makes a resume safe was built with the
 * resume itself — the live-claim check ends it before a batch is even read, the
 * quiet period stops a refresh-hammering subbie dispatching twice, the hop ceiling
 * bounds the total, and the partial unique index makes a racing double dispatch a
 * silent no-op. Nothing here re-implements any of that.
 *
 * ---------------------------------------------------------------------------
 * NO ENUMERATION — the /api/upload/sign-in-link contract, verbatim.
 * ---------------------------------------------------------------------------
 * An unknown, expired or revoked token, a lead with no batches, an unreadable batch
 * and an unreadable parse state all return the SAME `{ ok: true, progress: null }`.
 * Nothing about a specific token's validity is observable in the response shape or
 * status. A token we will not vouch for also resumes nothing.
 *
 * NULL IS NEVER ZEROS. An unreadable state comes back as no progress at all, because
 * a zeroed file list renders as "nothing has happened yet" to someone whose
 * statements were read last week — the same rule `loadCaseArtefacts` states for the
 * coarse stage.
 *
 * THE NEWEST BATCH ONLY. `listBatchIdsForLead` is newest-first, and a re-upload
 * supersedes an earlier attempt: the categorise route already refuses an older batch
 * with `batch_superseded`, so reporting one here would show a subbie the progress of
 * work that will never be used.
 *
 * THE LEAD ID IS RESOLVED SERVER-SIDE and never read from the body — the rule that
 * keeps this route from becoming a case-enumeration door, and a test asserts a
 * body-supplied id is ignored.
 *
 * NO PII AND NO MONEY leave this route — see lib/upload/parse-progress.ts, which is
 * the boundary. Not even a batch id: it is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { buildParseProgress } from "@/lib/upload/parse-progress";

// Per-token live state — must never be cached.
export const dynamic = "force-dynamic";

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** The one non-distinguishing answer. See the no-enumeration note above. */
const noProgress = () => NextResponse.json({ ok: true, progress: null });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;

  if (!isNonEmptyString(body?.token)) {
    return NextResponse.json(
      { ok: false, error: "token is required" },
      { status: 400 },
    );
  }

  // SERVER-SIDE RESOLUTION. `findLeadForUnexpiredToken` deliberately ignores
  // `submitted_at`, so a subbie who has already submitted their CIS identity still
  // gets an answer — they are the likeliest person to be watching.
  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
    body.token,
  );
  if (!leadId) return noProgress();

  const store = getBankStatementStore();
  const batchIds = await store.listBatchIdsForLead(leadId);
  // null is a failed read and [] is a lead with nothing uploaded. Both answer the
  // same way, which is what makes the response non-distinguishing.
  const batchId = batchIds?.[0];
  if (!batchId) return noProgress();

  // BEFORE the state is read, so `restarted` describes this request rather than the
  // one before it. It re-reads some of the same rows the projection below needs;
  // that duplication is accepted deliberately over threading state out of
  // `resumeBatch`, which would couple the resume decision to whatever this screen
  // happens to render.
  const resume = await resumeBatch(batchId);

  const batch = await store.getBatch(batchId);
  if (!batch) return noProgress();

  const parsedRows = await getParsedStatementsForBatch(batchId);
  // null is never the empty array — see the null-is-never-zeros note above.
  if (parsedRows === null) return noProgress();

  const statuses = summariseParsedFiles(
    // Index-aligned, keeping a pathless file as null rather than dropping it: the
    // list rendered from this pairs a name with a state by index.
    batch.files.map((f) => f.path ?? null),
    parsedRows,
  );

  return NextResponse.json({
    ok: true,
    progress: {
      ...buildParseProgress(batch.files, statuses),
      // TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED. The screen says "we've picked
      // it back up", so anything weaker would be a claim we cannot back: a resume
      // blocked at the hop ceiling means nothing automatic is coming (ops has been
      // alerted instead), an idle resume means nothing needed doing, and
      // `not_configured` means the dispatch would have been a silent no-op.
      restarted: resume.kind === "dispatched",
    },
  });
}
