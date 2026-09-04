/**
 * POST /api/admin/bank-statements/[batchId]/parse — transcribe ONE file from a batch.
 *
 * A THIN WRAPPER, on purpose. Everything about *parsing* — the one-file-per-call
 * reasoning, the log-before-transmit ordering, the fail-closed audit row and the
 * refusal to re-send a file that already reconciled — lives in
 * lib/bank-statements/pipeline.ts `runParseFile`, because a background runner must
 * perform exactly the same parse. Two implementations of "transmit a customer's bank
 * statement to a third-party model" would drift, and one of them would eventually lose
 * a guard. The reasoning for each of those positions moved with the code; read that
 * header before changing any of them.
 *
 * What stays here is what is genuinely about being an ADMIN request: the dashboard gate
 * and role check (`requireAdminApi()`), body validation (`readIndex` / `readForce`),
 * and the mapping from a refusal code to an HTTP response. `runParseFile` is handed the
 * resolved `Profile` and does not know how identity was established.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { runParseFile } from "@/lib/bank-statements/pipeline";

export const dynamic = "force-dynamic";

// No `FileReport` re-export here. #476 made lib/admin/parse-view the one home for that
// shape — shared by this route, the CIS parse route and ParseRunner, and deliberately
// client-safe (no `server-only`). Re-exporting it from here as well would give the type
// two import paths and invite exactly the drift that module exists to prevent.

/**
 * Validate the request body's `index` field.
 *
 * Missing, non-integer and negative all fail identically (400, before the batch is
 * even read) — the caller asked for something that cannot select a file, independent
 * of which batch exists. Out-of-range is checked separately, once the batch's file
 * count is known.
 */
function readIndex(
  body: unknown,
): { ok: true; index: number } | { ok: false; error: string } {
  const index = (body as { index?: unknown } | null)?.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return { ok: false, error: "index must be a non-negative integer" };
  }
  return { ok: true, index };
}

/**
 * Validate the optional `force` flag: re-send a file that already reconciled.
 *
 * Strict boolean, never coerced — the FilingTradingPeriod precedent. A truthy string
 * silently meaning "yes" would turn a typo into a fresh disclosure of a customer's bank
 * statement to a third-party processor.
 */
function readForce(
  body: unknown,
): { ok: true; force: boolean } | { ok: false; error: string } {
  const force = (body as { force?: unknown } | null)?.force;
  if (force === undefined) return { ok: true, force: false };
  if (typeof force !== "boolean") {
    return { ok: false, error: "force must be a boolean" };
  }
  return { ok: true, force };
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  // The dashboard gate and the admin role, in one call.
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // The transport's own gate, separate from the dashboard's. While off, the endpoint
  // effectively does not exist, so no document can be transmitted however it is reached.
  //
  // Deliberately read HERE as well as inside runParseFile (which answers `disabled` for
  // a non-HTTP caller): reading it BEFORE the body is what makes this endpoint respond
  // identically to one that is not deployed. Dropping this and relying on the refusal
  // alone would 400 a malformed body while parsing is off, confirming the endpoint is
  // there. Both reads are of the same const, so they cannot disagree.
  if (!AI_PARSE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const parsedIndex = readIndex(body);
  if (!parsedIndex.ok) {
    return NextResponse.json({ error: parsedIndex.error }, { status: 400 });
  }
  const { index } = parsedIndex;

  const parsedForce = readForce(body);
  if (!parsedForce.ok) {
    return NextResponse.json({ error: parsedForce.error }, { status: 400 });
  }
  const { force } = parsedForce;

  const { batchId } = await context.params;
  const result = await runParseFile({ batchId, index, force, actor: profile });

  if (result.kind === "refused") {
    // The gate above normally answers first, so this branch is belt-and-braces — but
    // it must map to the SAME plain-text 404, because that is what tells the two 404s
    // apart. scripts/probe-anthropic-key.mjs proves a deployed ANTHROPIC_API_KEY
    // non-empty by asking for a batch that cannot exist and reading what comes back:
    // JSON `{"error":"not_found"}` means the credential check passed, a bare-text 404
    // means a flag is off. Giving the flag a JSON body would collapse that distinction.
    if (result.code === "disabled") {
      return new NextResponse("Not found", { status: 404 });
    }
    return NextResponse.json(
      {
        error: result.code,
        ...(result.message ? { message: result.message } : {}),
      },
      { status: result.status },
    );
  }

  return NextResponse.json(result.report);
}
