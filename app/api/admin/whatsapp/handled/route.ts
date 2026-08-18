/**
 * Admin-only: mark a WhatsApp thread as needing no reply, or undo that. Guarded by
 * requireAdminApi.
 *
 * This is the second of the two ways a thread leaves the awaiting-reply badge, and the
 * only one available for a thread whose 24h window has closed — POST
 * /api/admin/whatsapp/send refuses those, and no approved-template flow exists
 * (PHASE2.md), so before this route those threads could never be cleared at all.
 *
 * The client sends a CONTACT, never a message id: setThreadHandled resolves the newest
 * inbound message server-side, so a stale tab cannot dismiss an older message and leave a
 * newer one counted. See its header.
 *
 * NOT fail-closed on audit, unlike file-url / login-link / cis-documents/link. Those three
 * withhold a CREDENTIAL when the trail fails; here the worst case is a badge that cleared
 * without a log line, and refusing the admin's action over a logging blip would be
 * disproportionate. The audit write is still awaited, and a failure is logged.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { setThreadHandled } from "@/lib/whatsapp/handled";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    contact?: unknown;
    handled?: unknown;
  } | null;
  const contact =
    typeof body?.contact === "string"
      ? body.contact.trim().replace(/^whatsapp:/i, "")
      : "";
  // Explicit boolean, no default: `handled` decides between dismissing a customer and
  // restoring them to the queue, and a typo'd field must not silently pick one.
  if (typeof body?.handled !== "boolean") {
    return NextResponse.json({ error: "invalid_handled" }, { status: 400 });
  }
  // Same shape the send route validates, so the two agree on what a contact is.
  if (!/^\+\d{6,15}$/.test(contact)) {
    return NextResponse.json({ error: "invalid_contact" }, { status: 400 });
  }

  const result = await setThreadHandled(contact, body.handled, profile.id);
  if (!result.ok) {
    if (result.reason === "no_inbound") {
      return NextResponse.json({ error: "no_inbound" }, { status: 404 });
    }
    return NextResponse.json({ error: result.reason }, { status: 502 });
  }

  // The message row, not the contact, is the subject: it is what was actually stamped.
  // No message body or number in metadata — the PII rule in AuditEntry.metadata.
  const recorded = await logAdminAction({
    action: "thread_handled",
    actor: profile,
    subjectType: "message",
    subjectId: result.messageId,
    metadata: { handled: body.handled },
  });
  if (!recorded) {
    console.error("[audit] thread_handled not recorded", {
      actor: profile.email,
      messageId: result.messageId,
    });
  }

  return NextResponse.json({ ok: true, handled: body.handled });
}
