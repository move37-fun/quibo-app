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
 * ---------------------------------------------------------------------------
 * TOKEN ONLY. Task 8 removed the `leadId` fallback this route used to accept.
 * ---------------------------------------------------------------------------
 * A lead id is not a credential. It used to survive in sessionStorage, which is
 * exactly how the calculator's now-deleted done screen stayed readable with no
 * token in the URL (finding 14) — but the calculator no longer reaches past
 * capture, so nothing legitimate sends a bare `leadId` here any more, and that
 * screen's absence is what makes removing the fallback safe rather than merely
 * tidy.
 *
 * A `leadId` in the body is refused EXACTLY LIKE an unknown, expired or revoked
 * token: the same `{ ok: true, progress: null }`, same status. Giving it a
 * distinct shape, status or message would itself be an enumeration channel — it
 * would tell a caller "that id parses as a lead id" even while refusing it.
 *
 * NO PII AND NO MONEY leave this route — see lib/upload/parse-progress.ts, which is
 * the boundary. Not even a batch id: it is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { proposalsAttempted } from "@/lib/bank-statements/proposal-status";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { loadCisArrival } from "@/lib/upload/cis-arrival";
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

  // UNPARSEABLE JSON IS A CLIENT ERROR, NOT A CREDENTIAL CLAIM — it cannot
  // distinguish any lead from any other, so it stays a 400 rather than folding
  // into the non-enumerating answer below.
  if (body === null) {
    return NextResponse.json(
      { ok: false, error: "invalid JSON body" },
      { status: 400 },
    );
  }

  const token = isNonEmptyString(body.token) ? body.token : null;

  // A PARSED BODY WITH NO USABLE TOKEN ANSWERS EXACTLY LIKE AN UNKNOWN ONE. Non-
  // enumeration constrains responses that vary with SERVER STATE: a missing
  // token, an empty one, or a lead id sent instead (the shape Task 8 removed)
  // must all answer identically whether or not they name a real case, because
  // the caller already knows what they sent — so no 400, no distinct message.
  if (!token) return noProgress();

  // `findLeadForUnexpiredToken` deliberately ignores `submitted_at`, so a
  // subbie who has already submitted their CIS identity still gets an answer —
  // they are the likeliest person to be watching.
  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  if (!leadId) return noProgress();

  const store = getBankStatementStore();
  // Read together: this endpoint is polled, so the CIS read rides alongside the batch
  // list rather than adding a second round trip to every tick.
  const [batchIds, cis] = await Promise.all([
    store.listBatchIdsForLead(leadId),
    loadCisArrival(leadId),
  ]);

  /**
   * The answer when the bank half has nothing to say, or could not be read.
   *
   * ⚠️ IT IS NOT ALWAYS `noProgress()` ANY MORE, and that is the change this route
   * carries. CIS statements arrive through their own doors and have no parse
   * pipeline behind them, so a subbie can legitimately have sent documents and have
   * no batch at all. Collapsing that to null is what showed somebody who had just
   * uploaded twelve statements a screen that said nothing.
   *
   * The no-enumeration contract is untouched: an unknown, expired or revoked token
   * resolves no lead, returns above this line, and never reaches a read.
   */
  const cisOnly = () =>
    cis
      ? NextResponse.json({
          ok: true,
          progress: {
            ...buildParseProgress([], [], null, cis),
            // Nothing was dispatched: there is no batch to resume, or it could not
            // be read. Claiming otherwise would promise work that is not coming.
            restarted: false,
          },
        })
      : noProgress();

  // null is a failed read and [] is a lead with nothing uploaded. Both answer the
  // same way, which is what makes the response non-distinguishing.
  const batchId = batchIds?.[0];
  if (!batchId) return cisOnly();

  // BEFORE the state is read, so `restarted` describes this request rather than the
  // one before it. It re-reads some of the same rows the projection below needs;
  // that duplication is accepted deliberately over threading state out of
  // `resumeBatch`, which would couple the resume decision to whatever this screen
  // happens to render.
  const resume = await resumeBatch(batchId);

  const batch = await store.getBatch(batchId);
  if (!batch) return cisOnly();

  const parsedRows = await getParsedStatementsForBatch(batchId);
  // null is never the empty array — see the null-is-never-zeros note above. The CIS
  // half is unaffected by an unreadable bank batch, so it still answers: dropping it
  // would let one table's failure hide a document we are holding.
  if (parsedRows === null) return cisOnly();

  const statuses = summariseParsedFiles(
    // Index-aligned, keeping a pathless file as null rather than dropping it: the
    // list rendered from this pairs a name with a state by index.
    batch.files.map((f) => f.path ?? null),
    parsedRows,
  );

  // A FAILED READ IS NOT "NOT CATEGORISED YET", so null is carried through as null
  // rather than flattened to false: `buildParseProgress` answers `unknown` and the
  // screen draws no categorise line. Flattening would tell a subbie whose payments
  // were sorted last week that nothing had started — the null-is-never-zeros rule
  // the parsed rows above follow, one table across.
  //
  // ⚠️ IT DEGRADES TO NO LINE, NEVER TO NO PROGRESS. Unlike the parse read, this
  // one does not gate the response: the per-file list is the point of the screen
  // and is still entirely trustworthy when only the proposal table is unreadable.
  const proposalRows = await getProposalsForBatch(batchId);
  const proposalsExist =
    proposalRows === null ? null : proposalsAttempted(proposalRows);

  return NextResponse.json({
    ok: true,
    progress: {
      ...buildParseProgress(batch.files, statuses, proposalsExist, cis),
      // TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED. The screen says "we've picked
      // it back up", so anything weaker would be a claim we cannot back: a resume
      // blocked at the hop ceiling means nothing automatic is coming (ops has been
      // alerted instead), an idle resume means nothing needed doing, and
      // `not_configured` means the dispatch would have been a silent no-op.
      restarted: resume.kind === "dispatched",
    },
  });
}
