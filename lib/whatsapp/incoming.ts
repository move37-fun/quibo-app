/**
 * Pure helpers for the Twilio inbound webhook (app/api/twilio/incoming):
 *  - validateTwilioSignature: verify the X-Twilio-Signature header the
 *    Workers-safe way (HMAC-SHA1 via SubtleCrypto). The Twilio SDK's
 *    validateRequest uses Node's crypto and won't run on the Cloudflare runtime,
 *    the same reason the Stripe webhook uses createSubtleCryptoProvider.
 *  - mapInboundMessage: map Twilio's form params to a whatsapp_messages row
 *    (minus lead_id, which the route resolves against the leads table).
 *
 * Kept framework-/DB-free so both are unit-testable, and the phone normalisation
 * is reused from lib/admin/phone.ts so matching stays identical to the backfill.
 */

import { customerNumber, normalizeE164 } from "@/lib/admin/phone";
import { isDeliveryStatus } from "@/lib/whatsapp/status";

/** The shape inserted into public.whatsapp_messages (lead_id/sent_at added by the caller). */
export interface InboundRow {
  direction: "inbound";
  channel: "whatsapp" | "sms";
  from_number: string;
  to_number: string;
  body: string | null;
  twilio_sid: string;
  status: string;
}

/** Twilio prefixes WhatsApp addresses with "whatsapp:"; a bare +E164 is SMS. */
function channelOf(from: string, to: string): "whatsapp" | "sms" {
  return /^whatsapp:/i.test(from) || /^whatsapp:/i.test(to)
    ? "whatsapp"
    : "sms";
}

/** Constant-time string compare — avoids leaking the signature via timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify a Twilio request signature. Twilio signs — with the account auth token
 * as the HMAC key — the exact public URL it called concatenated with every POST
 * param sorted by key (key immediately followed by value, no separators),
 * HMAC-SHA1, base64. `url` MUST be the exact URL configured in the Twilio
 * console (scheme + host + path, plus any query string); the route rebuilds it
 * from BASE_URL so a CDN hop can't change what we hash.
 */
export async function validateTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null,
): Promise<boolean> {
  if (!authToken || !signature) return false;
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(data),
  );
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return timingSafeEqual(expected, signature);
}

/**
 * Map Twilio's inbound-message form params to a whatsapp_messages row (without
 * lead_id/sent_at). Returns null when there's no message SID — i.e. not a
 * message webhook we can record — or when the payload is an outbound delivery
 * receipt rather than an incoming message.
 */
export function mapInboundMessage(
  params: Record<string, string>,
): InboundRow | null {
  const sid = params.MessageSid || params.SmsSid || params.SmsMessageSid || "";
  if (!sid) return null;
  const rawStatus = params.SmsStatus || params.MessageStatus || "";
  // Defence in depth. Delivery receipts have their own route
  // (app/api/twilio/status) and should never arrive here, but if one did, this
  // function would hand back direction:"inbound" and the caller would upsert on
  // twilio_sid — rewriting that outbound message's own row as inbound, swapping
  // its numbers, and (because isWindowOpen measures the newest inbound sent_at)
  // falsely holding the 24h WhatsApp window open, so the composer would attempt
  // free-form sends Twilio rejects. Drop them instead.
  if (isDeliveryStatus(rawStatus)) return null;
  const from = params.From ?? "";
  const to = params.To ?? "";
  const body = params.Body ?? "";
  return {
    direction: "inbound",
    channel: channelOf(from, to),
    // Fall back to the raw value when a number can't be parsed, so we never drop
    // the message — mirrors the backfill's `normalizeE164(x) ?? String(x)`.
    from_number: normalizeE164(from) ?? from,
    to_number: normalizeE164(to) ?? to,
    body: body.length > 0 ? body : null,
    twilio_sid: sid,
    status: params.SmsStatus || params.MessageStatus || "received",
  };
}

/** The customer's E.164 on an inbound message (the From), or null if unparseable. */
export function inboundCustomerNumber(
  params: Record<string, string>,
): string | null {
  return customerNumber("inbound", params.From ?? null, params.To ?? null);
}
