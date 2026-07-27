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
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin/data";
import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import {
  inboundCustomerNumber,
  mapInboundMessage,
  validateTwilioSignature,
} from "@/lib/whatsapp/incoming";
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

  return reply(200);
}
