/**
 * POST /api/twilio/incoming — receive inbound WhatsApp/SMS from Twilio in real
 * time and record them in public.whatsapp_messages, so the admin inbox stays
 * current without re-running the backfill (scripts/backfill-whatsapp.mjs).
 *
 * This route is PUBLIC (Twilio calls it unauthenticated) and deliberately NOT
 * under the admin middleware matcher (/login, /admin, /dashboard, /api/admin/*),
 * so it is always reachable. Security is the Twilio signature, verified the
 * Workers-safe way (HMAC-SHA1 via SubtleCrypto; see lib/whatsapp/incoming.ts —
 * same reasoning as the Stripe webhook's createSubtleCryptoProvider). Gated only
 * on TWILIO_AUTH_TOKEN being configured, independent of ADMIN_DASHBOARD_ENABLED,
 * so ingestion never silently stops when the dashboard flag is toggled.
 *
 * Idempotent: upsert on twilio_sid, so Twilio retries and any overlap with a
 * later backfill never duplicate a row.
 *
 * IT ALSO HONOURS AN OPT-OUT. A customer replying STOP (or START) is the obvious way to
 * withdraw the WhatsApp permission recorded at capture, and until this existed the reply
 * was recorded and then ignored — we honoured a refusal given at capture but not the same
 * refusal given a day later, which is the asymmetry that made it a WhatsApp Business
 * Policy and PECR problem rather than a nicety. No Messaging Service is in use (sends go
 * against a bare `From`), so Twilio intercepts none of this: if this route does not act
 * on a STOP, nothing does.
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin/data";
import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import { applyOptOutKeyword } from "@/lib/whatsapp/apply-opt-out";
import {
  inboundCustomerNumber,
  mapInboundMessage,
  validateTwilioSignature,
} from "@/lib/whatsapp/incoming";
import {
  classifyOptOutKeyword,
  type OptOutKeyword,
} from "@/lib/whatsapp/opt-out";
import { senderE164, sendWhatsAppMessage } from "@/lib/whatsapp/send";
import { twilioWebhookUrl } from "@/lib/whatsapp/webhook-url";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

// Empty TwiML acknowledges receipt with no auto-reply.
const EMPTY_TWIML =
  '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

/** 200 → empty TwiML (Twilio-happy); other statuses → empty body. */
function reply(status: number): NextResponse {
  return status === 200
    ? new NextResponse(EMPTY_TWIML, {
        status,
        headers: { "Content-Type": "text/xml" },
      })
    : new NextResponse(null, { status });
}

export async function POST(request: Request): Promise<NextResponse> {
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!authToken) {
    // Twilio unconfigured — nothing to verify against.
    return NextResponse.json(
      { ok: false, error: "Not configured." },
      { status: 503 },
    );
  }

  // Raw form body → params. URLSearchParams decodes values, which is exactly
  // what Twilio signs, so the same map feeds both verification and mapping.
  const rawBody = await request.text();
  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(rawBody)) params[k] = v;

  // Rebuild the exact URL Twilio signed from BASE_URL (not the proxied request
  // URL, which a CDN hop could alter). Falls back to request.url in local dev
  // when BASE_URL is unset.
  const signedUrl =
    twilioWebhookUrl(readEnv("BASE_URL"), "/api/twilio/incoming") ??
    request.url;

  const signature = request.headers.get("x-twilio-signature");
  if (
    !(await validateTwilioSignature(authToken, signedUrl, params, signature))
  ) {
    console.error("[twilio] inbound webhook signature verification failed");
    return reply(403);
  }

  const row = mapInboundMessage(params);
  if (!row) return reply(200); // not a message we record; acknowledge anyway

  const supabase = getAdminSupabase();

  // Match to a lead by the customer's E.164 — same rule as the backfill. Lead
  // mobiles are free-text, so we normalise in code rather than a SQL match.
  // Volume is tiny (First-20), so a full select is fine.
  let leadId: string | null = null;
  const custE164 = inboundCustomerNumber(params);
  if (custE164) {
    const { data: leads } = await supabase.from("leads").select("id, mobile");
    for (const lead of (leads ?? []) as {
      id: string;
      mobile: string | null;
    }[]) {
      if (normalizeE164(lead.mobile) === custE164) {
        leadId = lead.id;
        break;
      }
    }
  }

  // The inbound webhook carries no timestamp, so stamp receipt time. A later
  // backfill overwrites sent_at with Twilio's real dateSent (source of truth).
  const { error } = await supabase
    .from("whatsapp_messages")
    .upsert(
      { ...row, lead_id: leadId, sent_at: new Date().toISOString() },
      { onConflict: "twilio_sid" },
    );
  if (error) {
    console.error("[twilio] inbound upsert failed", error.message);
    // 500 → Twilio retries; the idempotent upsert makes retries safe.
    return reply(500);
  }

  // ---- Opt-out handling -------------------------------------------------
  //
  // Runs AFTER the upsert above, deliberately: whatever else happens, the message the
  // customer sent is in the thread. A STOP that vanished because a later step failed
  // would be invisible to staff as well as unhonoured.
  //
  // WHATSAPP ONLY. leads.whatsapp_opt_in governs WhatsApp, and the main consent
  // statement separately covers phone, text and email — so treating an SMS "STOP" as a
  // WhatsApp withdrawal would withdraw a permission the subbie never withdrew, and
  // treating it as an SMS withdrawal is a thing this column cannot express. A STOP over
  // SMS is therefore NOT honoured yet; that gap is tracked separately, and it is a real
  // one, not an oversight.
  const keyword =
    row.channel === "whatsapp" ? classifyOptOutKeyword(row.body) : null;
  if (!keyword || !custE164) return reply(200);

  const applied = await applyOptOutKeyword(
    supabase,
    keyword,
    custE164,
    row.twilio_sid,
  );
  if (applied.writeFailed) {
    // 500 → Twilio retries. The writes are idempotent, and a lost STOP is the one
    // outcome worth retrying for.
    console.error("[twilio] opt-out write failed", { keyword });
    return reply(500);
  }

  await acknowledgeOptOut(supabase, keyword, custE164, leadId);
  return reply(200);
}

/**
 * Confirm a STOP or START back to the sender, and record the reply in the thread.
 *
 * WHY SENDING TO SOMEONE WHO JUST SAID STOP IS RIGHT. Two reasons. The customer messaged
 * us moments ago, so the 24-hour customer-service window is open by definition and this
 * needs no approved template; and one final confirmation is the accepted convention on
 * every messaging channel — silently absorbing an opt-out leaves the person with no way
 * to tell whether it worked, so they either keep sending STOP or assume we ignored them.
 *
 * BEST-EFFORT ON PURPOSE. It runs after the permission is already written, and a failure
 * here is logged rather than surfaced: retrying the webhook to recover an acknowledgement
 * would risk sending a SECOND message to someone who has just asked us to stop.
 */
async function acknowledgeOptOut(
  supabase: ReturnType<typeof getAdminSupabase>,
  keyword: OptOutKeyword,
  contact: string,
  leadId: string | null,
): Promise<void> {
  const body =
    keyword === "stop"
      ? "You're unsubscribed from Quibo WhatsApp messages. We won't message you here again. Reply START if you change your mind, or email hello@quibo.co.uk."
      : "You're subscribed to Quibo WhatsApp messages again. Reply STOP at any time.";

  const result = await sendWhatsAppMessage(contact, body);
  if (!result.ok) {
    console.error("[twilio] opt-out acknowledgement failed", result.error);
    return;
  }

  // Store it like any other outbound so the admin thread shows what the customer saw.
  const { error } = await supabase.from("whatsapp_messages").insert({
    direction: "outbound",
    channel: "whatsapp",
    from_number: senderE164(),
    to_number: contact,
    body: result.body ?? body,
    twilio_sid: result.sid,
    status: result.status ?? "queued",
    lead_id: leadId,
    sent_at: new Date().toISOString(),
  });
  if (error) {
    console.error(
      "[twilio] opt-out acknowledgement not recorded",
      error.message,
    );
  }
}
