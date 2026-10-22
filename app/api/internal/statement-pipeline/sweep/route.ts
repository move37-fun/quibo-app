/**
 * POST /api/internal/statement-pipeline/sweep — restart whatever has stalled.
 *
 * THE BACKSTOP FOR THE CASE WITH NOBODY WATCHING. A dropped hop ends a run
 * permanently (observed on staging, 9 Sep 2026: 14 of 24 files parsed, every one
 * reconciled, then silence), and a customer cannot tell that apart from "uploaded a
 * minute ago". This route is what covers the batches nobody is looking at.
 *
 * ---------------------------------------------------------------------------
 * IT DOES ITS WORK BEFORE RESPONDING — DELIBERATELY, AND UNLIKE ITS SIBLING.
 * ---------------------------------------------------------------------------
 * `../step/route.ts` answers 202 first and warns loudly that reversing that would
 * nest every hop inside its predecessor and collapse a twelve-file batch back into
 * one ~100-second origin budget. THAT ARGUMENT DOES NOT APPLY HERE, because a sweep
 * performs no model call: it awaits `dispatchNextHop`, which returns as soon as the
 * step route's 202 headers arrive. So nothing is nested inside this response but a
 * handful of round trips — and the scheduled caller gets counts it can act on, where
 * a green run that could not say whether anything was resumed would be exactly the
 * theatre .github/workflows/subprocessor-check.yml's own comments warn about.
 *
 * ---------------------------------------------------------------------------
 * ORDER: bearer (401) → AUTO_PIPELINE_ENABLED (404) → scan → resume → 200.
 * ---------------------------------------------------------------------------
 * Bearer FIRST so the 401/404 pair can never be read as a flag oracle by someone
 * with no credential — the step route's rule, for the step route's reason. Its OWN
 * secret (PIPELINE_TOKEN), never LEAD_FORM_TOKEN or CIS_OPS_TOKEN, so revoking one
 * door never closes another. UNSET ⇒ LOCKED, NOT OPEN.
 *
 * THE BODY IS NOT READ AT ALL. A sweep that could be told WHICH batch to resume
 * would let a forged request choose which customer's document to re-transmit; the
 * candidates come from the claim table and the step from `nextStep`, both
 * server-side. A test posts an attacker-chosen batch id and asserts it is ignored.
 *
 * NO CUSTOMER DATA IN THE RESPONSE — four integers. Not even a batch id: this body
 * is read by a CI log, and a batch id there is a storage-path prefix.
 */

import { NextResponse } from "next/server";
import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
  MAX_PIPELINE_RESUMES_PER_SWEEP,
} from "@/config/auto-pipeline";
import { listStalledPipelineBatches } from "@/lib/bank-statements/pipeline-lease";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";
import { recoverExpiredStatementWork } from "@/lib/pipeline/recovery";

// Never prerender / cache — this dispatches work.
export const dynamic = "force-dynamic";

function isAuthorized(request: Request): boolean {
  const expected = readEnv("PIPELINE_TOKEN");
  if (!expected) return false; // unset => locked, not open
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return presented.length > 0 && timingSafeEqual(presented, expected);
}

export async function POST(request: Request) {
  // The response shapes follow the three sibling bearer-secret routes rather than
  // the session-authenticated dashboard ones: `{ ok, error }`, and a bare-text 404
  // for the flag so it is indistinguishable from a route that is not deployed.
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  }

  // While automation is off the endpoint effectively does not exist — the same bare
  // 404 the step route answers, so a sweep pointed at an environment with automation
  // off is a clearly-reported no-op rather than a failure.
  if (!AUTO_PIPELINE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  if (isDurableStatementQueueEnabled()) {
    try {
      const result = await recoverExpiredStatementWork();
      return NextResponse.json({ ok: true, ...result });
    } catch (error) {
      console.error("[statement-queue] recovery failed", error);
      return NextResponse.json(
        { ok: false, error: "scan_failed" },
        { status: 503 },
      );
    }
  }

  const candidates = await listStalledPipelineBatches();
  if (candidates === null) {
    // NOT an empty sweep. A green run reporting zero candidates over an unreadable
    // table is the silence this route exists to remove.
    return NextResponse.json(
      { ok: false, error: "scan_failed" },
      { status: 503 },
    );
  }

  let resumed = 0;
  let idle = 0;
  let blocked = 0;

  // SEQUENTIAL, not Promise.all. Each iteration dispatches a hop that immediately
  // starts a model call on another invocation, and firing ten at once would put ten
  // concurrent opus calls in flight from one scheduled poke. The list is already
  // ordered most-recently-stalled first, so the cap serves the customer likeliest to
  // still be waiting.
  for (const batchId of candidates.slice(0, MAX_PIPELINE_RESUMES_PER_SWEEP)) {
    const outcome = await resumeBatch(batchId);
    if (outcome.kind === "dispatched") resumed += 1;
    else if (outcome.kind === "idle") idle += 1;
    else blocked += 1;
  }

  // `candidates` is what was FOUND, not what was attempted — otherwise a backlog
  // larger than the per-sweep ceiling would be invisible in the run's own output.
  return NextResponse.json({
    ok: true,
    candidates: candidates.length,
    resumed,
    idle,
    blocked,
  });
}
