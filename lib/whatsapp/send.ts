/**
 * Send a WhatsApp or SMS message via the Twilio REST API using fetch (no SDK, so
 * it runs on the Cloudflare Workers runtime — same reasoning as the Stripe
 * client). Basic auth with the account SID + auth token; the `From` is
 * TWILIO_WHATSAPP_FROM for WhatsApp and TWILIO_SMS_FROM for SMS. Never logs the
 * token.
 */

import "server-only";
import { readEnv } from "@/lib/env";
import { twilioWebhookUrl } from "@/lib/whatsapp/webhook-url";

export interface SendResult {
  ok: boolean;
  sid?: string;
  status?: string;
  error?: string;
}

/**
 * POST one message to Twilio's Messages API. Shared by the WhatsApp and SMS
 * senders — they differ only in the `From`/`To` addressing (WhatsApp uses a
 * `whatsapp:` prefix; SMS uses a bare +E164). Uses fetch (no SDK) for Workers.
 */
async function postTwilioMessage(
  from: string,
  to: string,
  body: string,
): Promise<SendResult> {
  const accountSid = readEnv("TWILIO_ACCOUNT_SID");
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!accountSid || !authToken) {
    return { ok: false, error: "Twilio is not configured." };
  }

  const form = new URLSearchParams({ From: from, To: to, Body: body });

  // Ask Twilio to report this message's delivery progress back to
  // app/api/twilio/status, so the stored row moves past the "queued" this call
  // returns. Set per-message rather than in the Twilio console, so it needs no
  // manual configuration and only covers messages this app sent. The route
  // rebuilds the same URL from BASE_URL to verify the signature, so both sides
  // must come from twilioWebhookUrl. Absent BASE_URL ⇒ omit it (sending still
  // works; the status just stays as-is).
  const statusCallback = twilioWebhookUrl(
    readEnv("BASE_URL"),
    "/api/twilio/status",
  );
  if (statusCallback) form.set("StatusCallback", statusCallback);
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    },
  );

  const json = (await res.json().catch(() => null)) as {
    sid?: string;
    status?: string;
    message?: string;
  } | null;
  if (!res.ok) {
    return { ok: false, error: json?.message ?? `Twilio error ${res.status}` };
  }
  return { ok: true, sid: json?.sid, status: json?.status };
}

/** Send `body` to `toE164` (a bare +E164 or a `whatsapp:` address) over WhatsApp. */
export async function sendWhatsAppMessage(
  toE164: string,
  body: string,
): Promise<SendResult> {
  const from = readEnv("TWILIO_WHATSAPP_FROM");
  if (!from) {
    return { ok: false, error: "WhatsApp sending is not configured." };
  }
  const to = toE164.startsWith("whatsapp:") ? toE164 : `whatsapp:${toE164}`;
  return postTwilioMessage(from, to, body);
}

/** Send `body` to `toE164` over SMS (plain +E164, no `whatsapp:` prefix). */
export async function sendSmsMessage(
  toE164: string,
  body: string,
): Promise<SendResult> {
  const from = readEnv("TWILIO_SMS_FROM");
  if (!from) {
    return { ok: false, error: "SMS sending is not configured." };
  }
  // Strip any WhatsApp prefix so both ends are bare +E164 for SMS.
  const to = toE164.replace(/^whatsapp:/i, "");
  return postTwilioMessage(from.replace(/^whatsapp:/i, ""), to, body);
}

/** Normalise TWILIO_WHATSAPP_FROM to a bare +E164 for storing on the outbound row. */
export function senderE164(): string | null {
  const from = readEnv("TWILIO_WHATSAPP_FROM");
  return from ? from.replace(/^whatsapp:/i, "") : null;
}

/** The bare +E164 SMS sender for storing on the outbound row (null if unset). */
export function smsSenderE164(): string | null {
  const from = readEnv("TWILIO_SMS_FROM");
  return from ? from.replace(/^whatsapp:/i, "") : null;
}

/** Whether an SMS sender is configured — drives the composer's SMS toggle. */
export function isSmsConfigured(): boolean {
  return Boolean(readEnv("TWILIO_SMS_FROM"));
}
