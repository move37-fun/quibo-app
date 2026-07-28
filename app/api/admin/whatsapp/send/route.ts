/**
 * Admin-only: send a WhatsApp or SMS reply via Twilio. Guarded by requireAdminApi.
 * WhatsApp is additionally guarded by the 24h customer-service window (free-form
 * only within 24h of the last inbound; outside it Twilio requires an approved
 * template, which isn't built). SMS has no such window. On success the outbound
 * row is inserted with its channel so the thread updates immediately.
 *
 * Every exit after the guards writes an audit row, because this is the only place the
 * app speaks to a customer as a named member of staff: the window refusal is `denied`,
 * a Twilio rejection is `failed`, and a send is `success`. The row is what attributes an
 * outbound message to a person — whatsapp_messages has no author column.
 *
 * The `persisted: false` branch is the single most important row in the whole trail:
 * Twilio delivered a real message to a real customer and the whatsapp_messages insert
 * failed, so the audit row is the ONLY surviving evidence of the contact. That is the one
 * case where the recipient's number belongs in metadata (see sendAuditMetadata).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid, sendAuditMetadata } from "@/lib/admin/audit-fields";
import { getAdminSupabase } from "@/lib/admin/data";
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
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    to?: unknown;
    body?: unknown;
    leadId?: unknown;
    channel?: unknown;
  } | null;
  const to = typeof body?.to === "string" ? body.to.trim() : "";
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  // Must be uuid-shaped, not merely a string: this reaches two `uuid` columns, and a
  // malformed value would fail the whole INSERT with 22P02 — silently costing us the
  // message row here and the audit row below. Anything unparseable degrades to null.
  const leadId = isUuid(body?.leadId) ? body.leadId : null;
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
      // Worth recording: a blocked reply is why a subbie went unanswered.
      await logAdminAction({
        action: "message_sent",
        actor: profile,
        subjectType: "message",
        leadId,
        outcome: "denied",
        metadata: { channel, reason: "outside_24h_window" },
      });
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
    await logAdminAction({
      action: "message_sent",
      actor: profile,
      subjectType: "message",
      leadId,
      outcome: "failed",
      metadata: { channel, reason: result.error ?? "send_failed" },
    });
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

  // The send itself succeeded either way — `outcome` describes the send, not the insert,
  // and `metadata.persisted` records whether the message row survived. Subject is the
  // message row when we have one, else the Twilio SID, so the row always points at
  // something that identifies the message.
  const persisted = !error;
  const recorded = await logAdminAction({
    action: "message_sent",
    actor: profile,
    subjectType: "message",
    subjectId: persisted ? String(data?.id) : (result.sid ?? null),
    leadId,
    metadata: sendAuditMetadata({
      channel,
      to: contact,
      body: text,
      persisted,
      twilioSid: result.sid ?? null,
    }),
  });

  if (error) {
    // The message DID send; we just couldn't persist the row. Report so the UI can refresh.
    if (!recorded) {
      // Both writes failed: a customer was contacted and nothing in the database says
      // so. The Worker log is the last resort.
      console.error(
        "[audit] message sent but neither the message row nor the audit row persisted",
        { actor: profile.email, contact, sid: result.sid, channel },
      );
    }
    return NextResponse.json(
      { ok: true, persisted: false, sid: result.sid, sentAt },
      { status: 200 },
    );
  }
  return NextResponse.json({ ok: true, persisted: true, message: data });
}
