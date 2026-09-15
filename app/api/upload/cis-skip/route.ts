/**
 * "I have no CIS statements to send."
 *
 * ⛔ NON-ENUMERATING, the same contract as /api/upload/parse-status and
 * /api/upload/sign-in-link: `{ ok: true }` for a live token, an unknown one, an
 * expired one, a revoked one and a failed write alike. A response that varied
 * would turn this into an oracle for which tokens exist.
 *
 * ⛔ TAKES A TOKEN AND NOTHING ELSE. The lead is resolved from it inside the
 * store; a body-supplied lead id would let anyone mark a stranger's case skipped.
 *
 * The 400 on unparseable JSON is not an exception to the above: it distinguishes a
 * malformed request from a well-formed one, never one token from another.
 */

import { NextResponse } from "next/server";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export const runtime = "nodejs";

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** The one answer this route ever gives for a well-formed request. See the file header. */
const skipped = () => NextResponse.json({ ok: true }, { status: 200 });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;

  // Unparseable JSON is a client error, not a credential claim — it cannot
  // distinguish any lead from any other, so it stays a 400 rather than folding
  // into the non-enumerating answer below.
  if (body === null) {
    return NextResponse.json(
      { ok: false, error: "invalid JSON body" },
      { status: 400 },
    );
  }

  const token = isNonEmptyString(body.token) ? body.token.trim() : null;
  // A missing or blank token answers exactly like a well-formed one the store
  // cannot resolve — the caller already knows what they sent, so there is
  // nothing to gain by distinguishing it, and everything to lose by not.
  if (!token) return skipped();

  // recordCisSkip already collapses "unknown", "expired", "revoked" and "write
  // failed" into a single `false` — this route adds nothing on top of that, it
  // only refuses to let the boolean reach the response.
  await getCisDocumentStore().recordCisSkip(token);

  return skipped();
}
