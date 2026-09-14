/**
 * POST /api/case/progress — which journey stations a case has reached, as
 * PRESENCE, never counts.
 *
 * WHY IT EXISTS. The calculator's done screen showed no case progress at all,
 * despite `CaseProgress` existing and already being mounted on `/upload/[token]`
 * and `/dashboard/questions`. A subbie who had just uploaded twenty-four
 * statements was told only that we would "come back with your number".
 *
 * SUPERSEDES the three-value `stage` this route used to return: the six-station
 * `JourneyRail` (lib/journey/stations.ts) needs to know which artefacts exist,
 * not a single coarse bucket, so the client can combine that with a step
 * position the server does not know via `furthestPosition`.
 *
 * ---------------------------------------------------------------------------
 * IT IS KEYED ON A LEAD ID FROM THE BODY, AND THAT IS DELIBERATE.
 * ---------------------------------------------------------------------------
 * The done screen is reached client-side, and the 90-day upload token that would
 * otherwise authenticate it is held in memory only — resume.ts keeps it out of
 * sessionStorage as a credential — so a reload loses it. `leadId` IS persisted, so
 * it is the one proof that survives the reload this panel most needs to survive.
 *
 * It is not a new trust boundary: /api/bank-statements/submit already reads
 * `leadId` from its body and BINDS A BATCH OF BANK STATEMENTS to it. This route
 * only reads presence.
 *
 * NO ENUMERATION, BY CONSTRUCTION rather than by a guard. An unknown lead id
 * counts zero artefacts, and zero artefacts is every presence flag `false` — byte
 * for byte what a real, brand-new lead returns. Nothing about a specific id's
 * existence is observable in the response.
 *
 * NO FIGURES, AND NO COUNTS. Presence alone crosses the wire: the rail's own rule
 * is that a surface reachable without an account says where the case is and never
 * what it is worth. The counts behind the presence stay server-side.
 *
 * NULL IS NOT A DEFAULT. `loadCaseArtefacts` returns null when the counts cannot be
 * read, and that comes back as `presence: null` so the client draws nothing.
 * Collapsing it to false values would render "we're waiting for your documents" at
 * someone who uploaded last week.
 *
 * `hasToken` (added for the rail's "resume this journey" link) answers a
 * DIFFERENT question from `presence`: not what artefacts exist, but whether
 * there is a live upload token this browser is entitled to resume. See the
 * inline comment at its call site for the security property it must hold.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/admin/audit-fields";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { resolveResumeTarget } from "@/lib/upload/resume-target";

// Per-lead live state — must never be cached.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;

  // A uuid, not merely a non-empty string: this value goes straight into a
  // Supabase `.eq()` filter, and rejecting the shape here keeps a malformed id
  // from becoming a query error that would read as "counts unavailable".
  if (!isUuid(body?.leadId)) {
    return NextResponse.json(
      { ok: false, error: "leadId must be a uuid" },
      { status: 400 },
    );
  }

  const artifacts = await loadCaseArtefacts(body.leadId);

  // WHETHER THERE IS A JOURNEY TO GO BACK TO, so the rail can offer a way there
  // rather than naming a station nobody can reach (the defect reported on 14
  // Sep 2026: "the progress bar says I am still in the Questions phase, with no
  // option to click it").
  //
  // ⛔ A BOOLEAN, NEVER THE TOKEN. Same contract as
  // /api/upload/resume-target: the browser receives the credential only as the
  // Location header of /upload/resume.
  //
  // This is STRICTLY NARROWER than what the route already answers. `presence`
  // above is returned for any well-formed lead uuid with no session check at
  // all, whereas `resolveResumeTarget` demands the `qb_sid` cookie stamped on
  // that lead at capture, so the new field discloses nothing the route did not
  // already.
  const jar = await cookies();
  const resumeToken = await resolveResumeTarget({
    leadId: body.leadId,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });

  return NextResponse.json({
    ok: true,
    presence: artifacts
      ? {
          cisDocumentsReceived: artifacts.cisDocumentsReceived,
          hasStatementBatch: artifacts.statementBatchCount > 0,
          hasParsedStatement: artifacts.parsedStatementCount > 0,
          hasAnswer: artifacts.answerCount > 0,
          hasDeclaration: artifacts.declarationCount > 0,
        }
      : null,
    hasToken: !!resumeToken,
  });
}
