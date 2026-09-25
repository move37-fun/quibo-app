import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getWaitlistStore } from "@/lib/waitlist/store";

const SENDING_REVIEW_DELAY_MS = 10 * 60 * 1000;

/** A human verifies uncertain Twilio sends before any retry can become pending. */
export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
    action?: unknown;
    sid?: unknown;
    confirmedNotSent?: unknown;
  } | null;
  if (!isUuid(body?.leadId))
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const action = body?.action;
  const sid = typeof body?.sid === "string" ? body.sid.trim() : "";
  if (
    (action !== "confirm_sent" && action !== "retry") ||
    (action === "confirm_sent" && !/^SM[a-fA-F0-9]{32}$/.test(sid)) ||
    (action === "retry" && body?.confirmedNotSent !== true)
  ) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const store = getWaitlistStore();
  try {
    const reviewCase = await store.reviewCase(body.leadId);
    if (!reviewCase)
      return NextResponse.json({ error: "not_reviewable" }, { status: 409 });
    if (
      reviewCase.status === "sending" &&
      (!reviewCase.claimedAt ||
        Date.now() - new Date(reviewCase.claimedAt).getTime() <
          SENDING_REVIEW_DELAY_MS)
    ) {
      return NextResponse.json({ error: "send_still_active" }, { status: 409 });
    }
    // Fail closed: a retry can cause another external message, so the intent must
    // be attributable before the record can be returned to the send queue.
    const audited = await logAdminAction({
      action: "waitlist_invite_reviewed",
      actor: gate.session.profile,
      subjectType: "lead",
      subjectId: body.leadId,
      leadId: body.leadId,
      metadata: {
        reviewAction: action,
        previousStatus: reviewCase.status,
        ...(action === "confirm_sent" ? { sid } : {}),
      },
    });
    if (!audited)
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
    const updated =
      action === "confirm_sent"
        ? await store.confirmSentAfterReview(body.leadId, sid, reviewCase)
        : await store.releaseForRetry(body.leadId, reviewCase);
    if (!updated)
      return NextResponse.json({ error: "not_reviewable" }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "review_failed" }, { status: 500 });
  }
}
