/**
 * POST /api/internal/statement-pipeline/step — one hop of the statement pipeline.
 *
 * ⚠️ IT ANSWERS 202 BEFORE IT DOES ANYTHING. That is the mechanism, not an
 * optimisation. Each hop dispatches the next by POSTing here and awaiting the
 * response, so if this route ever performed its work before responding, hop N would
 * stay open for the whole of hop N+1 — every hop nesting inside its predecessor until
 * a twelve-file batch collapsed back into one ~100-second Cloudflare origin budget,
 * which is the 524 the per-file parse split exists to fix. A reversal leaves the
 * pipeline working for small batches and failing only for ones large enough to matter,
 * so route.test.ts's first test is what stands between that and production.
 *
 * `scheduleBackground` (ctx.waitUntil) is the only reason a response can outlive its
 * work; nothing here awaits `advancePipeline`.
 *
 * ---------------------------------------------------------------------------
 * IT OWNS ITS OWN AUTHENTICATION, ENTIRELY.
 * ---------------------------------------------------------------------------
 * `runParseFile`/`runCategorize` inherit their flag, credential and re-send guards to
 * every caller, but they deliberately do NOT decide who is entitled to run them — so
 * nothing below this line checks. Without the bearer check an unauthenticated caller
 * could drive a named customer's bank statement to a third-party AI model, so the
 * PIPELINE_TOKEN check is load-bearing rather than hygiene.
 *
 * Its OWN secret: never LEAD_FORM_TOKEN or CIS_OPS_TOKEN, so revoking one door never
 * closes another. UNSET ⇒ LOCKED, NOT OPEN (the from-lead-form precedent) — an unset
 * secret meaning "no auth required" would leave this world-writable in exactly the
 * environment nobody configured.
 *
 * ---------------------------------------------------------------------------
 * THE BODY CANNOT NAME THE STEP.
 * ---------------------------------------------------------------------------
 * It carries a batch id and a hop counter, and nothing else is read. The step and the
 * file index are derived server-side by `nextStep` from the batch's own state: if the
 * body could name them, a forged or replayed request could choose WHICH customer
 * document to re-transmit, and the hop counter — the belt-and-braces bound on a
 * mutating loop — would be a number the loop sets for itself.
 *
 * `chainDepth` joins it as the third and last field. It describes POSITION IN THIS
 * CHAIN, never which step to run, so the rule above is intact: the step is still
 * derived server-side by `nextStep`. It is not the same number as `hop` — `hop` is the
 * batch's claim-row count and survives a resume; `chainDepth` resets to 0 whenever a
 * fresh chain starts.
 *
 * Order: bearer (401) → AUTO_PIPELINE_ENABLED (404) → body (400) → schedule → 202.
 * Bearer first so the 404/401 pair can never be read as a flag oracle by someone with
 * no credential at all.
 */

import { NextResponse } from "next/server";
import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
} from "@/config/auto-pipeline";
import { isUuid } from "@/lib/admin/audit-fields";
import { advancePipeline } from "@/lib/bank-statements/pipeline-runner";
import { scheduleBackground } from "@/lib/bank-statements/pipeline-scheduler";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

function isAuthorized(request: Request): boolean {
  const expected = readEnv("PIPELINE_TOKEN");
  if (!expected) return false; // unset => locked, not open
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return presented.length > 0 && timingSafeEqual(presented, expected);
}

/**
 * Read the three fields this endpoint accepts.
 *
 * `hop` is a strict non-negative integer, never coerced: a string "0" that silently
 * became 0 would let `hop + 1` produce "01" further down the chain, and the ceiling
 * comparison that bounds a runaway loop would then compare a string to a number.
 *
 * `chainDepth` joins it as the third field, also a strict non-negative integer with
 * the same coercion guard. It is OPTIONAL and defaults to 0, unlike `hop` which is
 * required, and that is deliberate. During a deploy, a hop dispatched by the previous
 * version of the code arrives at the new route carrying no `chainDepth`, and refusing
 * it would break every in-flight batch at the moment of release. A value that IS
 * present is validated exactly as strictly, and never coerced.
 */
function readStepBody(
  body: unknown,
):
  | { ok: true; batchId: string; hop: number; chainDepth: number }
  | { ok: false; error: string } {
  const raw = (body ?? {}) as {
    batchId?: unknown;
    hop?: unknown;
    chainDepth?: unknown;
  };
  if (!isUuid(raw.batchId)) {
    return { ok: false, error: "batchId must be a uuid" };
  }
  if (
    typeof raw.hop !== "number" ||
    !Number.isInteger(raw.hop) ||
    raw.hop < 0
  ) {
    return { ok: false, error: "hop must be a non-negative integer" };
  }
  // OPTIONAL, unlike `hop`: a hop dispatched by the previous deploy carries none, and
  // refusing it would break every in-flight batch at the moment of release. A value
  // that IS present is validated exactly as strictly, and never coerced — a string
  // "0" that silently became 0 would make `chainDepth + 1` produce "01" downstream.
  if (raw.chainDepth !== undefined) {
    if (
      typeof raw.chainDepth !== "number" ||
      !Number.isInteger(raw.chainDepth) ||
      raw.chainDepth < 0
    ) {
      return {
        ok: false,
        error: "chainDepth must be a non-negative integer",
      };
    }
  }
  return {
    ok: true,
    batchId: raw.batchId,
    hop: raw.hop,
    chainDepth: raw.chainDepth ?? 0,
  };
}

export async function POST(request: Request) {
  // The response shapes follow the three sibling bearer-secret routes
  // (bank-feed/link, cis-documents/link, leads/from-lead-form) rather than the
  // session-authenticated dashboard ones: `{ ok, error }`, and a bare-text 404 for
  // the flag so it is indistinguishable from a route that is not deployed.
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  }

  // While automation is off the endpoint effectively does not exist — the same bare
  // 404 the admin parse route answers behind AI_PARSE_ENABLED, so the admin click
  // stays the only way a document reaches a model.
  if (!AUTO_PIPELINE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_body" },
      { status: 400 },
    );
  }
  const parsed = readStepBody(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, error: parsed.error },
      { status: 400 },
    );
  }
  const { batchId, hop, chainDepth } = parsed;

  if (isDurableStatementQueueEnabled()) {
    const scheduled = await enqueueStatementWork({
      version: 1,
      kind: "bank_card_batch",
      batchId,
      hop,
    });
    return NextResponse.json(
      { ok: true, batchId, hop, scheduled },
      { status: scheduled ? 202 : 503 },
    );
  }

  // NOT AWAITED — see this file's header. The work runs after the response.
  const scheduled = scheduleBackground(() =>
    advancePipeline({ batchId, hop, chainDepth }),
  );
  if (!scheduled) {
    // No Cloudflare ctx (local dev, or a Node host). Still a 202, because the caller
    // has nothing to do differently about THIS request — but said plainly, so nobody
    // debugs a chain that was never going to run. It is also reported in the body
    // below, which is what lets the caller alert instead of assuming the hop ran.
    console.error("[pipeline] no background context; this hop will not run", {
      batchId,
      hop,
    });
  }

  // Echoes back only what was validated, so a curl can see which hop was accepted —
  // plus `scheduled`, which is the ONE thing a 202 cannot otherwise convey. The caller
  // has no other way to tell an accepted-and-running hop from an accepted-and-dropped
  // one, and a dropped hop kills the chain silently, mid-batch, with a customer
  // waiting; `dispatchNextHop` alerts ops on `scheduled: false`. It carries no
  // customer data — a batch uuid, an integer and a boolean.
  return NextResponse.json(
    { ok: true, batchId, hop, scheduled },
    { status: 202 },
  );
}
