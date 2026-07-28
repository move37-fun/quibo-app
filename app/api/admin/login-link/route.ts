/**
 * Admin-only: mint a single-use sign-in link for an existing staff profile.
 *
 * Gated by requireAdminApi (dashboard flag, then the admin role). The target is a profile
 * UUID — never an email address, because generateLink creates the account when one doesn't
 * exist; see createLoginLink in lib/admin/admins.ts, which holds that invariant so a
 * second caller can't bypass it.
 *
 * ---------------------------------------------------------------------------
 * Fail-closed, like POST /api/admin/file-url. These are the app's only two.
 * ---------------------------------------------------------------------------
 * Both hand back a credential, so for both the audit row is a precondition rather than a
 * side effect. If anything, the case is stronger here: a signed file URL discloses one
 * document for 60 seconds, whereas this is a full session as another person. If the row
 * can't be written, the link is not returned.
 *
 * Order is mint → log → disclose, for the same reason file-url gives: a link we withhold
 * cost nothing (mint another), while a row asserting a disclosure that never happened
 * makes the whole trail less trustworthy than one missing an event that was blocked — the
 * blocked case self-reports, because the admin sees an error and retries.
 *
 * No rate limiting here, consistent with every other /api/admin/* route (see
 * lib/admin/api-guard.ts). Acceptable: the caller is an authenticated admin who could
 * already mint links all day, and every attempt lands in the trail.
 */

import { type NextRequest, NextResponse } from "next/server";
import { createLoginLink } from "@/lib/admin/admins";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    id?: unknown;
  } | null;
  const id = body?.id;
  // A non-uuid would fail the audit insert with 22P02 and lose the row silently, so guard
  // before doing any work rather than after.
  if (!isUuid(id)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const result = await createLoginLink(id);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.reason === "not_found" ? 404 : 400 },
    );
  }

  // metadata carries the target's role and nothing else: never the link, the token hash,
  // or the email. The trail records that a way in was created and for whom (subject_id) —
  // storing the credential itself would make the log a way in too.
  const recorded = await logAdminAction({
    action: "login_link_generated",
    actor: profile,
    subjectType: "profile",
    subjectId: id,
    metadata: { role: result.role },
  });

  if (!recorded) {
    // Withhold the link — but say so loudly. Refusing the disclosure AND keeping no trace
    // of the attempt would destroy the very record this policy exists to guarantee, and
    // the Worker log is the only place left to put it.
    console.error(
      "[audit] login link withheld — audit row could not be written",
      { actor: profile.email, target: id },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  // The email goes back so the admin can confirm who the link is for before sending it.
  return NextResponse.json({ link: result.link, email: result.email });
}
