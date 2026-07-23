/**
 * Admin-only: send a WhatsApp or SMS reply via Twilio. Guarded by the admin role.
 * WhatsApp is additionally guarded by the 24h customer-service window (free-form
 * only within 24h of the last inbound; outside it Twilio requires an approved
 * template, which isn't built). SMS has no such window. On success the outbound
 * row is inserted with its channel so the thread updates immediately.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { getAdminSupabase } from "@/lib/admin/data";
import { getCurrentProfile } from "@/lib/admin/session";
import {
  getAllMessages,
  isWindowOpen,
  threadFor,
} from "@/lib/whatsapp/conversations";
import {
  senderE164,
  sendSmsMessage,
  sendWhatsAppMessage,
  smsSenderE164,
} from "@/lib/whatsapp/send";

export async function POST(request: NextRequest) {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    to?: unknown;
    body?: unknown;
    leadId?: unknown;
    channel?: unknown;
  } | null;
  const to = typeof body?.to === "string" ? body.to.trim() : "";
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  const leadId = typeof body?.leadId === "string" ? body.leadId : null;
  // Channel defaults to WhatsApp for backwards compatibility.
  const channel = body?.channel === "sms" ? "sms" : "whatsapp";
  const contact = to.replace(/^whatsapp:/i, "");

  if (!/^\+\d{6,15}$/.test(contact)) {
    return NextResponse.json({ error: "invalid_to" }, { status: 400 });
  }
  if (!text) {
    return NextResponse.json({ error: "empty_body" }, { status: 400 });
  }

  // 24h window guard — WhatsApp only. SMS has no customer-service window.
  if (channel === "whatsapp") {
    const thread = threadFor(await getAllMessages(), contact);
    if (!isWindowOpen(thread, Date.now())) {
      return NextResponse.json(
        {
          error:
            "Outside the 24h window — a free-form reply can't be delivered; an approved template is required (not built).",
        },
        { status: 409 },
      );
    }
  }

  const result =
    channel === "sms"
      ? await sendSmsMessage(contact, text)
      : await sendWhatsAppMessage(contact, text);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error ?? "send_failed" },
      { status: 502 },
    );
  }

  const sentAt = new Date().toISOString();
  const { data, error } = await getAdminSupabase()
    .from("whatsapp_messages")
    .insert({
      lead_id: leadId,
      direction: "outbound",
      channel,
      from_number: channel === "sms" ? smsSenderE164() : senderE164(),
      to_number: contact,
      body: text,
      twilio_sid: result.sid ?? null,
      status: result.status ?? "queued",
      sent_at: sentAt,
    })
    .select(
      "id, direction, channel, from_number, to_number, body, status, sent_at",
    )
    .single();

  if (error) {
    // The message DID send; we just couldn't persist the row. Report so the UI can refresh.
    return NextResponse.json(
      { ok: true, persisted: false, sid: result.sid, sentAt },
      { status: 200 },
    );
  }
  return NextResponse.json({ ok: true, persisted: true, message: data });
}
