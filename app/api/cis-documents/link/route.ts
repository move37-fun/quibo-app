/**
 * POST /api/cis-documents/link — mint a tokenised upload link (OPS ONLY).
 *
 * Internal endpoint for the "first 20" manual flow: ops calls it with a lead_id and
 * gets back a single-use, expiring link to paste into WhatsApp. It is NOT public — it
 * mints a capability to upload tax-identity PII, so it is gated behind a shared secret
 * (CIS_OPS_TOKEN). Without the gate it would be an open token-minting oracle.
 *
 *   curl -X POST https://<host>/api/cis-documents/link \
 *     -H "Authorization: Bearer $CIS_OPS_TOKEN" \
 *     -H "Content-Type: application/json" \
 *     -d '{"lead_id":"<uuid>"}'
 */

import { NextResponse } from "next/server";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

/** Length-safe constant-time string compare (avoids timing oracles on the secret). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthorised(request: Request): boolean {
  const expected = readEnv("CIS_OPS_TOKEN");
  if (!expected) return false; // unset => locked, not open
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return presented.length > 0 && timingSafeEqual(presented, expected);
}

export async function POST(request: Request) {
  if (!isAuthorised(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  if (!isNonEmpty(body.lead_id)) {
    return NextResponse.json(
      { ok: false, error: "lead_id is required." },
      { status: 400 },
    );
  }

  const result = await getCisDocumentStore().createUploadLink(
    body.lead_id.trim(),
  );
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
