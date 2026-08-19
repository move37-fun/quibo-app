/**
 * Admin-only: mark a WhatsApp thread as needing no reply, or undo that. Guarded by
 * requireAdminApi.
 *
 * This is the second of the two ways a thread leaves the awaiting-reply badge, and the
 * only one available for a thread whose 24h window has closed — POST
 * /api/admin/whatsapp/send refuses those, and no approved-template flow exists
 * (PHASE2.md), so before this route those threads could never be cleared at all.
 *
 * The client sends a CONTACT, never a message id chosen unilaterally: setThreadHandled
 * resolves the newest inbound message server-side, so a stale tab cannot dismiss an older
 * message and leave a newer one counted. What the client DOES send is
 * `expectedMessageId` — the id of the newest message it actually rendered — and that is a
 * compare-and-swap, not a hint: if the server resolves a different row (a message arrived
 * after the staff member last looked, however briefly — AutoRefresh only polls every 15s),
 * `setThreadHandled` writes nothing and reports `stale`, which this route maps to 409. Its
 * own comment used to claim server-side resolution alone PREVENTS stamping a message the
 * staff member never saw; that was false — resolving fresh at write time is exactly what
 * lets the race happen. The CAS is what actually prevents it. See handled.ts's header.
 *
 * NOT fail-closed on audit, unlike file-url / login-link / cis-documents/link. Those three
 * withhold a CREDENTIAL when the trail fails; here the worst case is a badge that cleared
 * without a log line, and refusing the admin's action over a logging blip would be
 * disproportionate.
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
    expectedMessageId?: unknown;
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
  // REQUIRED, not optional: the only caller is our own UI, which always has a rendered
  // newest message to name. An optional field would be a bypass that reintroduces the
  // exact race the compare-and-swap exists to close.
  if (typeof body?.expectedMessageId !== "string" || !body.expectedMessageId) {
    return NextResponse.json(
      { error: "invalid_expected_message_id" },
      { status: 400 },
    );
  }

  const result = await setThreadHandled(
    contact,
    body.handled,
    profile.id,
    body.expectedMessageId,
  );
  if (!result.ok) {
    if (result.reason === "no_inbound") {
      return NextResponse.json({ error: "no_inbound" }, { status: 404 });
    }
    if (result.reason === "stale") {
      // A newer message arrived since the client rendered this thread. Nothing was
      // written — the client should refresh and re-decide, not silently retry.
      return NextResponse.json({ error: "thread_moved_on" }, { status: 409 });
    }
    return NextResponse.json({ error: result.reason }, { status: 502 });
  }

  // The message row, not the contact, is the subject: it is what was actually stamped.
  // leadId comes from the row setThreadHandled resolved, never the request body, so a
  // dismissal is attributed to the lead it actually happened on. No message body or
  // number in metadata — the PII rule in AuditEntry.metadata.
  const recorded = await logAdminAction({
    action: "thread_handled",
    actor: profile,
    subjectType: "message",
    subjectId: result.messageId,
    leadId: result.leadId,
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
