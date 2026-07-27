/**
 * POST /api/twilio/status — receive Twilio delivery-status callbacks for the
 * messages we sent, so an outbound row's `status` tracks reality instead of
 * staying frozen at the "queued" the send API returned. Failure statuses matter
 * most: they're how a UK SMS geo-permission block becomes visible (PHASE2.md).
 *
 * Deliberately a SEPARATE route from /api/twilio/incoming rather than a mode of
 * it. That route maps every payload to direction:"inbound" and upserts on
 * twilio_sid, so a delivery receipt arriving there would rewrite the outbound
 * message's own row as inbound and falsely reopen the 24h WhatsApp window.
 * Distinct URLs make that impossible; lib/whatsapp/incoming.ts also carries a
 * reject-list guard as defence in depth.
 *
 * Twilio is pointed here per-message, via the StatusCallback param that
 * lib/whatsapp/send.ts sets on every send — so no Twilio console configuration
 * is involved, and only messages this app sent generate traffic here.
 *
 * PUBLIC (Twilio calls it unauthenticated) and outside the admin middleware
 * matcher; security is the signature, verified the Workers-safe way. Gated only
 * on TWILIO_AUTH_TOKEN, like the inbound route.
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin/data";
import { readEnv } from "@/lib/env";
import { validateTwilioSignature } from "@/lib/whatsapp/incoming";
import { mapStatusCallback } from "@/lib/whatsapp/status";
import { twilioWebhookUrl } from "@/lib/whatsapp/webhook-url";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!authToken) {
    // Twilio unconfigured — nothing to verify against.
    return NextResponse.json(
      { ok: false, error: "Not configured." },
      { status: 503 },
    );
  }

  // URLSearchParams decodes values, which is what Twilio signed, so the same
  // map feeds both verification and mapping.
  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(await request.text())) params[k] = v;

  // Must be byte-identical to the StatusCallback URL send.ts handed Twilio —
  // hence the shared builder. Falls back to request.url in local dev.
  const signedUrl =
    twilioWebhookUrl(readEnv("BASE_URL"), "/api/twilio/status") ?? request.url;

  const signature = request.headers.get("x-twilio-signature");
  if (
    !(await validateTwilioSignature(authToken, signedUrl, params, signature))
  ) {
    console.error("[twilio] status callback signature verification failed");
    return new NextResponse(null, { status: 403 });
  }

  const update = mapStatusCallback(params);
  if (!update) return new NextResponse(null, { status: 200 });

  // UPDATE, never upsert: this must only ever move `status` on a row we already
  // wrote when sending. It must not create rows, and must not touch direction,
  // sent_at, lead_id or the numbers. An unknown SID (e.g. a message sent outside
  // this app) simply matches nothing.
  const { error } = await getAdminSupabase()
    .from("whatsapp_messages")
    .update({ status: update.status })
    .eq("twilio_sid", update.sid);

  if (error) {
    console.error("[twilio] status update failed", error.message);
    // 500 → Twilio retries; re-applying the same status is harmless.
    return new NextResponse(null, { status: 500 });
  }

  return new NextResponse(null, { status: 200 });
}
