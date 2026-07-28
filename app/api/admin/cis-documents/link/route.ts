/**
 * Admin-only: mint a tokenised CIS upload link for one lead.
 *
 * The same mint the ops endpoint does (POST /api/cis-documents/link), reached from the
 * lead detail page instead of a terminal. Both call the one store method,
 * getCisDocumentStore().createUploadLink(), so the token shape, the 14-day TTL and the
 * BASE_URL-or-refuse rule can't drift between the two doors.
 *
 * The ops endpoint STAYS. It is gated by the shared CIS_OPS_TOKEN secret rather than a
 * session, so it still works when the dashboard is dark (ADMIN_DASHBOARD_ENABLED unset ⇒
 * requireAdminApi 404s here). This is a second, better-attributed door — not a replacement.
 *
 * ---------------------------------------------------------------------------
 * Fail-closed, like POST /api/admin/file-url and POST /api/admin/login-link.
 * ---------------------------------------------------------------------------
 * All three hand back a credential, so for all three the audit row is a precondition rather
 * than a side effect. What this link authorises is a subcontractor's UTR, NI number, date of
 * birth, address and statements — for 14 days, not 60 seconds. If the row can't be written,
 * the link is not returned.
 *
 * Order is mint → log → disclose, for the reason file-url gives: a link we withhold cost
 * nothing (mint another), while a row asserting a disclosure that never happened makes the
 * whole trail less trustworthy than one missing an event that was blocked — the blocked case
 * self-reports, because the admin sees an error and retries.
 *
 * No rate limiting, consistent with every other /api/admin/* route (see
 * lib/admin/api-guard.ts). Acceptable: the caller is an authenticated admin who could
 * already mint links all day through the ops endpoint, and every attempt lands in the trail.
 *
 * NOT built: revoking a minted link. Nothing dedupes unspent tokens, so each mint leaves
 * another live capability until it expires or is used. The UI surfaces the live count so the
 * choice is visible (see components/admin/UploadLinkButton.tsx) rather than papering over it.
 */

import { type NextRequest, NextResponse } from "next/server";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;
  const leadId = body?.leadId;
  // A non-uuid would fail the audit insert with 22P02 and lose the row silently, so guard
  // before doing any work rather than after.
  if (!isUuid(leadId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const result = await getCisDocumentStore().createUploadLink(leadId);
  if (!result.ok || !result.link) {
    // Branch on `reason`, never the human copy in `error` — see CreateLinkReason.
    const status =
      result.reason === "not_found"
        ? 404
        : result.reason === "not_configured"
          ? 503
          : 400;
    return NextResponse.json({ error: result.reason ?? "failed" }, { status });
  }

  // metadata carries the lifetime and nothing else: never the link or the token. The audit
  // log must not itself become a way in. The cis_documents row this mint just inserted
  // already carries created_at + token_expires_at, so a row can be correlated to a link
  // without the trail holding the credential.
  const recorded = await logAdminAction({
    action: "upload_link_generated",
    actor: profile,
    subjectType: "lead",
    subjectId: leadId,
    leadId,
    metadata: { ttlHours: UPLOAD_TOKEN_TTL_HOURS },
  });

  if (!recorded) {
    // Withhold the link — but say so loudly. Refusing the disclosure AND keeping no trace of
    // the attempt would destroy the very record this policy exists to guarantee, and the
    // Worker log is the only place left to put it.
    console.error(
      "[audit] upload link withheld — audit row could not be written",
      { actor: profile.email, lead: leadId },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  // 201: a cis_documents row was created, matching the ops endpoint that mints the same row.
  return NextResponse.json({ link: result.link }, { status: 201 });
}
