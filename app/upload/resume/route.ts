/**
 * POST /upload/resume: send a returning browser back to its tokenised journey.
 *
 * A FORM POST, NOT A fetch. The browser must perform this as a document
 * navigation so the token travels only in the Location header: a fetch could not
 * follow the redirect as a navigation, and reading the destination in JavaScript
 * would put the credential exactly where resume-target.ts refuses to keep it. A
 * document navigation also discards any resident Meta Pixel, which is what keeps
 * /upload's consent suppression honest.
 *
 * 303, NEVER 307. A 307 preserves the method and would re-POST to the token page.
 * Same form as app/auth/signout/route.ts.
 *
 * THE DESTINATION IS BUILT HERE, FROM THE RESOLVED TOKEN. `to` selects between two
 * literals and nothing else; a client-supplied URL would be an open redirect.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveResumeTarget } from "@/lib/upload/resume-target";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const leadId = form?.get("leadId");
  // AN ALLOW-LIST, NEVER THE RAW VALUE. The destination below is built from
  // these three literals alone, so no client-supplied string can become an open
  // redirect. `bank` joined them on 14 Sep 2026 when the tokenised upload page
  // split into a CIS step and a bank step; it must stay in step with
  // `JourneyResumeTarget` in lib/journey/stations.ts, which is what the rail
  // sends.
  const raw = form?.get("to");
  const to =
    raw === "questions" ? "questions" : raw === "bank" ? "bank" : "page";

  const jar = await cookies();
  const token = await resolveResumeTarget({
    leadId: typeof leadId === "string" ? leadId : undefined,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });

  // Nothing to go back to, and nothing to say about why.
  if (!token) {
    return NextResponse.redirect(new URL("/", request.url), { status: 303 });
  }

  const base = `/upload/${encodeURIComponent(token)}`;
  const path =
    to === "questions"
      ? `${base}/questions`
      : to === "bank"
        ? `${base}/bank`
        : base;
  return NextResponse.redirect(new URL(path, request.url), { status: 303 });
}
