import { readCustomerProcessing } from "@/lib/bank-statements/customer-processing";
import { readPipelinePauses } from "@/lib/bank-statements/pipeline-queue";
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
 * EVERY BATCH, NEWEST FIRST — NOT THE NEWEST BATCH ALONE (changed 16 Sep 2026). One
 * submit posts one batch per bank account, so a subbie whose questions cover two
 * accounts used to watch only one being read here while `loadCaseProposals`
 * (lib/live-questions/case-proposals.ts) already merged both for the questions screen —
 * the two surfaces must agree about which documents exist. `listBatchIdsForLead` is
 * newest-first, and this route now loops it, handing `buildMergedParseProgress` one entry
 * PER BATCH, each keeping its own `files` and `statuses`.
 *
 * ⛔ IT DOES NOT CONCATENATE THE TWO ARRAYS INTO ONE PAIR, and an earlier draft of this
 * route did. `assessBatchForGrouping` chains every member of a document family as ONE
 * run, and two accounts' bank statements overlap in period by construction, so a
 * flattened list yields a chain that can never join: zero payments and zero merchants
 * beside files marked "Read and checked", no blocked-documents disclosure to explain it,
 * and a `categorised` of `pending` that stops the screen polling. Measured against the
 * real reconcilers in review. Summing each batch's derived counts instead is the other
 * wrong answer: that is a second derivation of figures the function already produces, and
 * the two would drift. A read failure
 * (`getBatch` or `getParsedStatementsForBatch`) on ANY batch answers `cisOnly()` for the
 * WHOLE response, exactly like a failure on the sole batch used to: a SHORT list is the
 * same lie as a zeroed one, so partially reporting the batches that did read is not an
 * improvement (see NULL IS NEVER ZEROS below). `categorised` is likewise ANDed across
 * batches and turns `unknown` if any one batch's proposal read failed — the screen
 * claims the payments have been sorted, and one uncategorised account makes that claim
 * false. The one read that stays non-gating, per batch as before, is
 * `getProposalsForBatch`: see its own note further down.
 *
 * ---------------------------------------------------------------------------
 * Verified session ownership or a private token. A bare lead id is refused.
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
 * NO PII, MONEY, BATCH ID OR STORAGE PATH leave this route — see
 * lib/upload/parse-progress.ts, which is the boundary. A file's opaque one-way
 * token-scoped reference is resolved to its batch, index and path server-side.
 */

import { NextResponse } from "next/server";
import { isDurableStatementQueueEnabled } from "@/config/auto-pipeline";
import { holdReference } from "@/lib/bank-statements/hold-reference";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { batchCategorizationAttempted } from "@/lib/bank-statements/proposal-status";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import {
  documentHasProcessingHold,
  listActiveProcessingHoldsForLead,
} from "@/lib/pipeline/processing-hold";
import { loadAutomaticRetryPaths } from "@/lib/upload/automatic-document-retry";
import { loadCisArrival } from "@/lib/upload/cis-arrival";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import {
  buildMergedParseProgress,
  isAiReviewComplete,
  type ParseProgressBatch,
} from "@/lib/upload/parse-progress";
import { resolveCaseRequest } from "@/lib/upload/resolve-case-request";

// Per-token live state — must never be cached.
export const dynamic = "force-dynamic";

/** The one non-distinguishing answer. See the no-enumeration note above. */
const noProgress = () => NextResponse.json({ ok: true, progress: null });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    ownership?: unknown;
    automaticRecovery?: unknown;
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

  const owned = await resolveCaseRequest(body);
  if (owned instanceof Response) return owned;
  if (!owned) return noProgress();
  const { leadId, referenceScope: token } = owned;

  const retryPaths =
    body.automaticRecovery === false
      ? new Set<string>()
      : await loadAutomaticRetryPaths(leadId);
  const store = getBankStatementStore();
  const holds = await listActiveProcessingHoldsForLead(leadId);
  if (!holds)
    return NextResponse.json(
      { ok: false, error: "status_unavailable" },
      { status: 503 },
    );
  // Read together: this endpoint is polled, so the CIS read rides alongside the batch
  // list rather than adding a second round trip to every tick.
  const [batchIds, cis] = await Promise.all([
    store.listBatchIdsForLead(leadId),
    loadCisArrival(leadId, token, retryPaths, holds),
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
            ...buildMergedParseProgress([], null, cis),
            reviewComplete: false,
            // ALWAYS false, which since the multi-batch loop is a deliberate
            // UNDER-claim rather than a statement of fact. A resume now runs per
            // batch and BEFORE that batch's read, so batch 1 can genuinely
            // dispatch a hop and batch 2 can then fail its read and land here.
            // Reporting `true` would promise work beside a screen showing no
            // progress at all, which is the more confusing of the two errors.
            restarted: false,
          },
        })
      : noProgress();

  // null is a failed read and [] is a lead with nothing uploaded. Both answer the
  // same way, which is what makes the response non-distinguishing.
  if (batchIds === null || batchIds.length === 0) return cisOnly();

  // Accumulated across every batch, newest first (the order `batchIds` is already
  // in), each keeping its OWN files and statuses.
  //
  // ⛔ NOT CONCATENATED INTO ONE PAIR. `buildMergedParseProgress` assesses each
  // batch's chain separately, because two accounts' bank statements in one chain
  // can never join (they overlap in period by construction) and the spend and
  // merchant counts would collapse to zero for exactly the multi-account subbie
  // this loop exists to serve. See `ParseProgressBatch`.
  const batches: ParseProgressBatch[] = [];
  let restarted = false;
  // `null` beats every boolean once seen: the proposal read failing on any one
  // batch means the categorise state cannot be claimed at all, and a later
  // batch's real boolean must not paper back over that.
  let proposalsUnreadable = false;
  let proposalsExist = true;

  for (const batchId of batchIds) {
    // BEFORE the state is read, so `restarted` describes this request rather than
    // the one before it. It re-reads some of the same rows the projection below
    // needs; that duplication is accepted deliberately over threading state out of
    // `resumeBatch`, which would couple the resume decision to whatever this
    // screen happens to render. Runs for every batch — a stalled second account
    // deserves the same free nudge as the first.
    if (!isDurableStatementQueueEnabled()) {
      const resume = await resumeBatch(batchId);
      if (resume.kind === "dispatched") restarted = true;
    }

    const batch = await store.getBatch(batchId);
    if (!batch) return cisOnly();

    const processing = await readCustomerProcessing(batchId);
    const parsedRows = await getParsedStatementsForBatch(batchId);
    // null is never the empty array — see the null-is-never-zeros note above. A
    // failure on ONE batch takes the WHOLE list down rather than reporting a
    // short one: a subbie watching two accounts must never be shown one. The CIS
    // half is unaffected by an unreadable bank batch, so it still answers: dropping
    // it would let one table's failure hide a document we are holding.
    if (parsedRows === null) return cisOnly();

    const statuses = summarizeParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it: the
      // list rendered from this pairs a name with a state by index.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );

    // Suppress the first failure before it reaches any warning or totals. The
    // opaque replacement handle still arms recovery when its family is collapsed.
    const automaticRetries = new Map<number, string>();
    statuses.forEach((status, index) => {
      const path = batch.files[index]?.path;
      if (status.kind === "failed" && path && retryPaths.has(path)) {
        automaticRetries.set(
          index,
          documentRemovalReference(token, leadId, path),
        );
        statuses[index] = { kind: "unparsed" };
      }
    });

    // A FAILED READ IS NOT "NOT CATEGORISED YET", so null is carried through
    // rather than flattened to false: `buildParseProgress` answers `unknown` and
    // the screen draws no categorise line. Flattening would tell a subbie whose
    // payments were sorted last week that nothing had started — the
    // null-is-never-zeros rule the parsed rows above follow, one table across.
    //
    // ⚠️ IT DEGRADES TO NO LINE, NEVER TO NO PROGRESS. Unlike the parse read, this
    // one does not gate the response: the per-file list is the point of the screen
    // and is still entirely trustworthy when only the proposal table is
    // unreadable for one batch.
    const proposalRows = await getProposalsForBatch(batchId);
    batches.push({
      processingKnown: processing !== null,
      processingActive: processing?.live,
      sortingActive: processing?.sortingActive,
      queueState: processing?.queueState,
      uploadedAt: batch.uploadedAt,
      accountLabel: batch.accountLabel,
      bankAccount: batch.bankAccount,
      cardAccount: batch.cardAccount,
      files: batch.files.map((file, fileIndex) => ({
        ...file,
        needsReview: documentHasProcessingHold(
          {
            id: file.id,
            family: file.sourceType ?? "bank",
            sha256: file.sha256,
          },
          holds,
        ),
        reading: processing?.readingIndices.includes(fileIndex) ?? false,
        ...(automaticRetries.has(fileIndex)
          ? { automaticRetryRef: automaticRetries.get(fileIndex) }
          : {}),
        ...(file.path &&
        (automaticRetries.has(fileIndex) ||
          statuses[fileIndex]?.kind === "failed")
          ? { reuploadRef: documentRemovalReference(token, leadId, file.path) }
          : {}),
        fileRef: holdReference(token, batchId, fileIndex),
        openRef: holdReference(token, batchId, fileIndex),
        removeRef: file.path
          ? documentRemovalReference(token, batchId, file.path)
          : undefined,
        retryRequested: processing?.retries.some(
          (retry) =>
            retry.file_index === fileIndex &&
            (!retry.claimed_at ||
              processing.readingIndices.includes(fileIndex)),
        ),
        ...(statuses[fileIndex]?.kind === "failed"
          ? { holdRef: holdReference(token, batchId, fileIndex) }
          : {}),
      })),
      statuses,
      // An unreadable proposal table must not produce sorting counts. The
      // `proposalsUnreadable` flag below also makes the stage itself unknown.
      proposals: proposalRows ?? undefined,
    });
    if (proposalRows === null) {
      proposalsUnreadable = true;
    } else {
      // ANDed across batches: the screen claims the payments have been sorted,
      // and one account still awaiting categorisation makes that claim false.
      // No `proposalsUnreadable` guard here: the null check at the point of USE
      // is what makes an unreadable read win, so a second guard would be inert
      // and would read as the protection rather than the ternary that provides it.
      proposalsExist =
        proposalsExist && batchCategorizationAttempted(statuses, proposalRows);
    }
  }

  const pauses = await readPipelinePauses(batchIds);
  const pausedIds = new Set(pauses?.map((pause) => pause.batchId) ?? []);
  const pausedRefs = new Set<string>();
  for (let index = 0; index < batchIds.length; index += 1) {
    if (pausedIds.has(batchIds[index])) {
      for (const file of batches[index].files) {
        if (file.openRef) pausedRefs.add(file.openRef);
      }
    }
  }
  const merged = buildMergedParseProgress(
    batches,
    proposalsUnreadable ? null : proposalsExist,
    cis,
  );
  const waitingRefs = new Set(
    merged.files
      .filter((file) => file.state === "waiting")
      .map((file) => file.openRef),
  );
  const visiblePauses = pauses?.filter(({ batchId }) => {
    const index = batchIds.indexOf(batchId);
    return (
      index >= 0 &&
      batches[index].files.some(
        (file) => file.openRef && waitingRefs.has(file.openRef),
      )
    );
  });
  const processingPauses = [
    ...(visiblePauses?.map(({ retryAt, reason }) => ({ retryAt, reason })) ??
      []),
    ...(cis?.processingPauses ?? []),
  ];
  const markPause = (file: (typeof merged.files)[number]) =>
    file.state === "waiting" && file.openRef && pausedRefs.has(file.openRef)
      ? { ...file, processingPaused: true }
      : file;
  return NextResponse.json({
    ok: true,
    progress: {
      ...merged,
      reviewComplete: isAiReviewComplete(merged, batches),
      files: merged.files.map(markPause),
      uploads: merged.uploads?.map((upload) => ({
        ...upload,
        files: upload.files.map(markPause),
      })),
      processingPauses: processingPauses.length ? processingPauses : undefined,
      // TRUE WHEN ANY BATCH ACTUALLY DISPATCHED A HOP. The screen says "we've
      // picked it back up", so anything weaker would be a claim we cannot back: a
      // resume blocked at the hop ceiling means nothing automatic is coming (ops
      // has been alerted instead), an idle resume means nothing needed doing, and
      // `not_configured` means the dispatch would have been a silent no-op.
      restarted,
    },
  });
}
