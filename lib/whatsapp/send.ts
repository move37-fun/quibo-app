/**
 * Send a WhatsApp message via the Twilio REST API using fetch (no SDK, so it runs
 * on the Cloudflare Workers runtime — same reasoning as the Stripe client). Basic
 * auth with the account SID + auth token; `From` is TWILIO_WHATSAPP_FROM. Never
 * logs the token.
 */

import "server-only";
import { readEnv } from "@/lib/env";

export interface SendResult {
  ok: boolean;
  sid?: string;
  status?: string;
  error?: string;
}

/** Send `body` to `toE164` (a bare +E164 or a `whatsapp:` address) over WhatsApp. */
export async function sendWhatsAppMessage(
  toE164: string,
  body: string,
): Promise<SendResult> {
  const accountSid = readEnv("TWILIO_ACCOUNT_SID");
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  const from = readEnv("TWILIO_WHATSAPP_FROM");
  if (!accountSid || !authToken || !from) {
    return { ok: false, error: "WhatsApp sending is not configured." };
  }

  const to = toE164.startsWith("whatsapp:") ? toE164 : `whatsapp:${toE164}`;
  const form = new URLSearchParams({ From: from, To: to, Body: body });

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

/** Normalise TWILIO_WHATSAPP_FROM to a bare +E164 for storing on the outbound row. */
export function senderE164(): string | null {
  const from = readEnv("TWILIO_WHATSAPP_FROM");
  return from ? from.replace(/^whatsapp:/i, "") : null;
}
