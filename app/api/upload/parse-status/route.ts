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
 * TWO CREDENTIALS: THE TOKEN, OR THE LEAD ID. THE TOKEN WINS.
 * ---------------------------------------------------------------------------
 * ⚠️ THIS ROUTE USED TO SAY the lead id was "resolved server-side and never read
 * from the body". That rule now holds for the TOKEN path only, and the change is
 * deliberate rather than an erosion — so it is stated here instead of quietly left
 * describing code that no longer does it.
 *
 * The calculator's done screen is the screen that most needs this list, and it
 * cannot produce a token: the token is a credential, so `resume.ts` keeps it out of
 * sessionStorage and a RELOAD LOSES IT (finding 14). `leadId` IS persisted, so it is
 * the one proof that survives the reload — the identical argument
 * /api/case/progress makes for the coarse stage, and /api/upload/sign-in-link for
 * the CTA beside it.
 *
 * WHAT THAT COSTS, STATED PLAINLY: a valid lead id that is not yours would show you
 * that lead's FILE NAMES and counts. Two things bound it. The id is an unguessable
 * v4 — enumeration is the attack this design refuses, and guessing is not
 * enumeration. And /api/bank-statements/submit ALREADY accepts `leadId` from a body
 * and BINDS A BATCH OF STATEMENTS to it, which is strictly more power than reading
 * names back out. What crosses the wire is unchanged and is the real protection:
 * see the boundary in lib/upload/parse-progress.ts.
 *
 * The token wins when both are sent — the stronger claim and the pre-existing
 * contract — and a test asserts a body-supplied lead id is ignored in that case,
 * which is the part of the old rule that still matters.
 *
 * NO PII AND NO MONEY leave this route — see lib/upload/parse-progress.ts, which is
 * the boundary. Not even a batch id: it is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import { isUuid } from "@/lib/admin/audit-fields";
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
    leadId?: unknown;
  } | null;

  const token = isNonEmptyString(body?.token) ? body.token : null;
  const claimedLeadId = body?.leadId;

  if (!token && claimedLeadId === undefined) {
    return NextResponse.json(
      { ok: false, error: "token or leadId is required" },
      { status: 400 },
    );
  }

  // A uuid, not merely a non-empty string, and REJECTED RATHER THAN IGNORED. This
  // value goes straight into a Supabase `.eq()` filter, and a malformed id would
  // come back as a query error — which this route answers as `progress: null`, i.e.
  // indistinguishable from "nothing uploaded yet". /api/case/progress 400s on the
  // same shape for the same reason. Only reached when no token was sent, so a
  // token-holder is never refused over a stray field.
  if (!token && !isUuid(claimedLeadId)) {
    return NextResponse.json(
      { ok: false, error: "leadId must be a uuid" },
      { status: 400 },
    );
  }

  // THE TOKEN WINS. When one is present the lead id is resolved SERVER-SIDE and the
  // body's own `leadId` is never consulted — the stronger claim, and the contract
  // this route shipped with. `findLeadForUnexpiredToken` deliberately ignores
  // `submitted_at`, so a subbie who has already submitted their CIS identity still
  // gets an answer — they are the likeliest person to be watching.
  const leadId = token
    ? await getCisDocumentStore().findLeadForUnexpiredToken(token)
    : (claimedLeadId as string);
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
