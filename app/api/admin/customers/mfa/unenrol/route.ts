/**
 * Admin-only: clear a CUSTOMER's MFA factor.
 *
 * WHY THIS EXISTS. Supabase returns no recovery codes, and customer sign-in is
 * magic-link only, so there is no password-reset path either. Without this route
 * a subbie who loses their phone is permanently locked out of their own tax
 * refund mid-claim — which would make shipping MFA worse than not shipping it.
 * The only self-service alternative is a second authenticator, offered at
 * enrolment and taken up by few.
 *
 * ---------------------------------------------------------------------------
 * Fail-closed on the audit row, like file-url, login-link, cis-documents/link
 * and the two bank-statement routes.
 * ---------------------------------------------------------------------------
 * This route is an MFA BYPASS: afterwards, an emailed magic link on its own
 * re-opens that person's claim. So the audit row is a precondition, not a side
 * effect — if it cannot be written, the factor is not cleared.
 *
 * ORDER INVERTS login-link's, deliberately. That route mints first, because a
 * withheld link costs nothing to re-mint. Here the action is DESTRUCTIVE and
 * cannot be undone (the customer must re-enrol from scratch), so we log first
 * and only then delete: a row describing a removal that was then blocked is
 * recoverable confusion, whereas a removal with no row is exactly the
 * untraceable bypass this policy exists to prevent.
 *
 * IDENTITY CHECKING IS NOT AUTOMATED, and is not meant to be. Confirming the
 * caller really is the account holder is a human step; what this route does is
 * record WHICH admin vouched for it, which is what makes that judgement
 * auditable instead of invisible.
 *
 * No rate limiting, consistent with every other /api/admin/* route: the caller
 * is an authenticated admin and every attempt lands in the trail.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest | Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    userId?: unknown;
    factorId?: unknown;
  } | null;

  // Read both out BEFORE the guard so isUuid's type predicate narrows them to
  // string — narrowing `body?.userId` in place would leave `body` possibly-null
  // as far as TypeScript is concerned.
  //
  // Guarded before any work is done: a non-uuid would fail the audit insert
  // with 22P02 and lose the row silently, which is the same reason login-link
  // checks up front rather than after.
  const userId = body?.userId;
  const factorId = body?.factorId;
  if (!isUuid(userId) || !isUuid(factorId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const svc = getServiceSupabase();
  if (!svc) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  // metadata carries the factor id and nothing else — never the customer's
  // email or any session material. The PII rule for this table.
  const recorded = await logAdminAction({
    action: "customer_mfa_unenrolled",
    actor: profile,
    subjectType: "profile",
    subjectId: userId,
    metadata: { factorId },
  });

  if (!recorded) {
    // Withhold the removal — but say so loudly. Refusing the action AND keeping
    // no trace of the attempt would destroy the very record this policy
    // guarantees, and the Worker log is the only place left to put it.
    console.error(
      "[audit] customer MFA unenrolment withheld — audit row could not be written",
      { actor: profile.email, target: userId },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const { error } = await svc.auth.admin.mfa.deleteFactor({
    id: factorId,
    userId,
  });
  if (error) {
    // Coarse on purpose: an unknown factor and a factor belonging to someone
    // else are the same answer, so this never confirms which.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({ removed: true });
}
