/**
 * POST /api/upload/resume-target: "is there an upload page to send me back to?"
 *
 * Answers a BOOLEAN AND NOTHING ELSE. The token is a credential, so it never
 * crosses this wire; the browser gets it only as the Location header of
 * /upload/resume. This route exists so DoneStep knows which ending to draw
 * without triggering a navigation to find out.
 *
 * ALWAYS 200. Every failure (bad body, unknown lead, mismatched session, revoked
 * or expired token) is `{ hasToken: false }`, so nothing about a lead's existence
 * is observable. `true` reaches only a caller that already passed the pair check.
 *
 * `leadId` is read from the BODY, never a query string: a URL is read by the Meta
 * Pixel on load.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveResumeTarget } from "@/lib/upload/resume-target";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;

  const jar = await cookies();
  const token = await resolveResumeTarget({
    leadId: body?.leadId,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });

  // `!token` (not `token !== null`): an empty string is falsy but !== null, and the
  // two routes must agree on what "no token" means, since the redirect route treats
  // an empty string as unresolved too.
  return NextResponse.json({ hasToken: !!token }, { status: 200 });
}
